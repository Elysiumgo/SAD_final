"""D operations. HTTP writes run inside the transaction in views.api."""
import re
from datetime import date

from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone

from docs.services import Problem, field, identifier, lookup, name, require

from . import integrations
from .models import Message, Task

MAX_ID = 2**63 - 1
GITHUB = re.compile(r"https://github\.com/([\w.-]+)/([\w.-]+)/(issues|pull)/([1-9][0-9]*)/?(?:[?#][^\s]*)?", re.ASCII)


def positive(value):
    require(type(value) is int and 0 < value <= MAX_ID, "无效的编号或版本")
    return value


def number(value):
    require(isinstance(value, str) and re.fullmatch(r"[0-9]{1,19}", value), "数字参数无效")
    return positive(int(value))


def message_info(message):
    return dict(id=message.pk, sender_id=message.sender_id, sender=name(message.sender),
                content=message.content, created_at=message.created_at,
                client_submission_id=message.client_submission_id)


def send(member, data):
    require(set(data) == {"content", "client_submission_id"}, "请提供消息内容及提交标识")
    content = field(data["content"], "消息", 2000)
    message, created = Message.objects.get_or_create(
        workspace=member.workspace, sender=member.user,
        client_submission_id=identifier(data["client_submission_id"]),
        defaults={"content": content})
    require(message.content == content, "相同提交标识不能用于不同消息", 409)
    return message_info(message), 201 if created else 200


def history(member, params):
    require(not ("before_id" in params and "after_id" in params), "只能指定一个方向")
    limit = number(params.get("limit", "30"))
    require(limit <= 100, "最多读取 100 条消息")
    rows = Message.objects.filter(workspace=member.workspace).select_related("sender")
    forward = "after_id" in params
    if forward:
        cursor = params["after_id"]
        rows = rows.filter(pk__gt=0 if cursor == "0" else number(cursor))
    elif "before_id" in params:
        rows = rows.filter(pk__lt=number(params["before_id"]))
    items = list(rows.order_by("id" if forward else "-id")[:limit + 1])
    more = len(items) > limit
    items = items[:limit]
    if not forward:
        items.reverse()
    return dict(messages=[message_info(m) for m in items], has_more=more)


def tasks(member):
    return Task.objects.filter(workspace=member.workspace, deleted_at=None).select_related("assignee")


def get_task(member, tid):
    task = tasks(member).filter(pk=positive(tid)).first()
    require(task, "未找到任务", 404)
    return task


def task_info(task):
    return dict(id=task.pk, title=task.title, description=task.description,
                status=task.status, due_date=task.due_date, assignee_id=task.assignee_id,
                assignee=name(task.assignee), version=task.version, message_id=task.message_id,
                source_document_id=task.source_document_id, source_meeting_id=task.source_meeting_id,
                external_url=task.external_url, created_by_id=task.created_by_id,
                created_at=task.created_at, updated_at=task.updated_at)


def task_list(member, params):
    rows = tasks(member)
    if "assignee_id" in params:
        rows = rows.filter(assignee_id=number(params["assignee_id"]))
    if "status" in params:
        require(params["status"] in Task.Status.values, "任务状态无效")
        rows = rows.filter(status=params["status"])
    if "q" in params:
        q = field(params["q"], "关键词", 120, strip=True)
        rows = rows.filter(Q(title__icontains=q) | Q(description__icontains=q))
    return [task_info(t) for t in rows]


def assignee(wid, user_id):
    require(integrations.members(wid).select_for_update().filter(user_id=positive(user_id)).exists(),
            "负责人必须是本空间的有效成员", 409)


def fields(member, data, task=None):
    values = dict(data)
    allowed = {"title", "description", "status", "due_date", "assignee_id", "message_id",
               "source_document_id", "source_meeting_id", "external_url"}
    require(values and values.keys() <= allowed, "任务字段无效")
    if not task:
        require({"assignee_id", "due_date"} <= values.keys(), "请填写负责人和截止日期")
    if "message_id" in values and values["message_id"] is not None:
        msg = Message.objects.filter(workspace=member.workspace, pk=positive(values["message_id"])).first()
        require(msg, "消息不存在", 404)
        if not task:
            values.setdefault("title", msg.content.strip()[:120])
    if not task or "title" in values:
        values["title"] = field(values.get("title"), "标题", 120, strip=True)
    if "description" in values:
        values["description"] = field(values["description"], "说明", 2000, blank=True)
    if "due_date" in values:
        raw = values["due_date"]
        try:
            due = date.fromisoformat(raw)
        except (ValueError, TypeError):
            raise Problem("截止日期无效")
        require(due.isoformat() == raw, "日期格式应为 YYYY-MM-DD")
        values["due_date"] = due
    status = values.get("status", task.status if task else Task.Status.TODO)
    require(status in Task.Status.values, "任务状态无效")
    target = values["assignee_id"] if not task else values.get("assignee_id", task.assignee_id)
    if not task or status != Task.Status.DONE or positive(target) != task.assignee_id:
        assignee(member.workspace_id, target)
    did = values.get("source_document_id", task.source_document_id if task else None)
    mid = values.get("source_meeting_id", task.source_meeting_id if task else None)
    require(did is None or mid is None, "文档和会议来源只能选择一个")
    if did is not None:
        lookup(member, positive(did))
    if mid is not None and "source_meeting_id" in values:
        integrations.meeting_source(member, field(mid, "会议编号", 128))
    if "external_url" in values:
        url = field(values["external_url"], "链接", 500, strip=True, blank=True)
        match = GITHUB.fullmatch(url)
        require(not url or match and all(x not in (".", "..") for x in match.groups()[:2]),
                "请填写 GitHub Issue 或 PR 链接")
        values["external_url"] = url
    return values


def change(member, task, payload, delete=False):
    data = dict(payload)
    expected = positive(data.pop("expected_version", None))
    require(task.version == expected, "任务已变更，请刷新", 409)
    if delete:
        require(not data, "删除只需版本号")
        require(member.owner or member.user_id == task.created_by_id, "无权删除任务", 403)
        values = {"deleted_at": timezone.now()}
    else:
        values = fields(member, data, task)
    count = tasks(member).filter(pk=task.pk, version=expected).update(
        **values, updated_at=timezone.now(), version=F("version") + 1)
    require(count, "任务已变更，请刷新", 409)
    return {"deleted": True} if delete else task_info(get_task(member, task.pk))


def source(member, task):
    result = {}
    if task.message_id:
        message = Message.objects.filter(workspace=member.workspace, pk=task.message_id).first()
        require(message, "消息不存在", 404)
        result["message"] = message_info(message)
    if task.source_document_id:
        result["document"] = integrations.document_preview(member, task.source_document_id)
    if task.source_meeting_id:
        result["meeting"] = integrations.meeting_source(member, task.source_meeting_id)
    return result


def overview(member):
    today = timezone.localdate()
    groups = {"overdue": [], "today": [], "upcoming": []}
    counts = dict.fromkeys(Task.Status.values, 0)
    recent = integrations.recent_documents(member)
    documents = {doc["id"]: doc for doc in recent}
    for task in tasks(member).filter(assignee=member.user):
        counts[task.status] += 1
        if task.status != Task.Status.DONE:
            key = "overdue" if task.due_date < today else "today" if task.due_date == today else "upcoming"
            item = task_info(task)
            did = task.source_document_id
            if did:
                if did not in documents:
                    documents[did] = integrations.document_info(member, lookup(member, did))
                item["document"] = documents[did]
            groups[key].append(item)
    return dict(date=today, tasks=groups, counts=counts, recent_documents=recent,
                meetings=integrations.upcoming_meetings(member))


def pending_tasks(actor, wid, user_id):
    member = integrations.member_for(actor, wid)
    require(member.owner or actor.pk == positive(user_id), "无权代办移交", 403)
    return tasks(member).filter(assignee_id=positive(user_id)).exclude(status=Task.Status.DONE)


@transaction.atomic
def handoff(actor, wid, user_id, target_id, versions):
    """A can call this within its own atomic block, before ending membership."""
    rows = pending_tasks(actor, wid, user_id)
    require(user_id != target_id, "请选择其他成员")
    assignee(wid, target_id)
    require(isinstance(versions, dict), "请提交完整的任务版本表")
    expected = {number(k): positive(v) for k, v in versions.items()}
    current = dict(rows.select_for_update().values_list("id", "version"))
    require(len(versions) == len(expected) and current == expected, "待移交任务已变化", 409)
    count = rows.filter(pk__in=current).update(assignee_id=target_id, updated_at=timezone.now(),
                                              version=F("version") + 1)
    require(count == len(current), "移交失败，请刷新", 409)
    return count
