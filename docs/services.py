"""Document write paths. Called inside a short transaction after workspace authorization."""
import base64
import hashlib
import json
import uuid
from urllib.parse import urlsplit, unquote

import pycrdt
from django.db import transaction
from django.utils import timezone
from markdown_it import MarkdownIt

from .models import Checkout, Comment, Document, Membership, Receipt, SharedState


class Problem(Exception):
    def __init__(self, message, status=400):
        self.status = status
        super().__init__(message)


def require(condition, message, status=400):
    if not condition:
        raise Problem(message, status)


def field(value, label, limit, *, blank=False, strip=False):
    require(isinstance(value, str), f"请填写{label}")
    if strip:
        value = value.strip()
    require(blank or value.strip(), f"{label}不能为空")
    require(len(value) <= limit, f"{label}最多 {limit:,} 个字符")
    require("\x00" not in value, f"{label}包含无效字符")
    try:
        value.encode()
    except UnicodeError:
        raise Problem(f"{label}包含无效字符")
    return value


def body(value):
    return field(value, "正文", 100000, blank=True)


def title(value):
    return field(value, "标题", 120, strip=True)


def identifier(value):
    try:
        result = uuid.UUID(str(value))
        require(str(result) == str(value).lower(), "请求标识格式错误")
        return result
    except (ValueError, TypeError):
        raise Problem("请求标识格式错误")


def member_for(user, wid):
    member = Membership.objects.select_related("workspace").filter(
        user=user, workspace_id=wid, active=True, workspace__active=True,
    ).first()
    require(member, "工作空间不可访问，请检查成员资格", 403)
    return member


def lookup(member, did):
    doc = Document.objects.filter(pk=did, workspace=member.workspace).first()
    require(doc, "未找到文档", 404)
    return doc


def name(user):
    return user.first_name or user.username


def active(doc):
    return Checkout.objects.select_related("holder").filter(document=doc, status="ACTIVE").first()


def summary(doc, user, *, detail=False):
    info = dict(id=doc.pk, mode=doc.mode, title=doc.title, revision=doc.revision,
                author=name(doc.updated_by), updated=doc.updated_at.isoformat(), checkout=None)
    if doc.mode == Document.EXCLUSIVE:
        lock = active(doc)
        if lock:
            info["checkout"] = dict(id=str(lock.pk), holder=name(lock.holder),
                                    mine=lock.holder_id == user.pk, opened=lock.opened_at.isoformat(),
                                    base=lock.base_revision)
    else:
        info["sync_seq"] = doc.sharedstate.sync_seq
    if detail:
        info.update(body=doc.body, html=render(doc.body))
    return info


def safe_url(url):
    # Reject ambiguous paths even if the parser percent-encoded them.
    try:
        decoded = unquote(url)
        if any(ord(ch) < 32 or ch == "\\" for ch in decoded) or decoded.startswith("//"):
            return False
        parts = urlsplit(decoded)
        if parts.scheme:
            return parts.scheme.lower() in {"http", "https"} and bool(parts.hostname)
        return url.startswith("/") and not parts.netloc and ".." not in parts.path.split("/")
    except ValueError:
        return False


def render(source):
    parser = MarkdownIt("js-default", {"html": False, "linkify": False}).disable("image")
    parser.validateLink = safe_url
    return parser.render(body(source))


def create_document(member, payload):
    mode = payload.get("mode")
    require(mode in (Document.EXCLUSIVE, Document.SHARED), "请选择一种协作模式")
    doc = Document.objects.create(
        mode=mode, workspace=member.workspace, title=title(payload.get("title")),
        body=body(payload.get("body", "")), revision=1 if mode == Document.EXCLUSIVE else None,
        created_by=member.user, updated_by=member.user,
    )
    if mode == Document.SHARED:
        ydoc = pycrdt.Doc({"body": pycrdt.Text(doc.body)})
        SharedState.objects.create(document=doc, crdt_state=ydoc.get_update())
    return doc


def exact_lock(doc, actor, payload, *, owner_override=False):
    cid = identifier(payload.get("checkout_id"))
    lock = active(doc)
    require(lock and lock.pk == cid, "编辑权已失效，请重新查看最新版本", 409)
    require(owner_override or lock.holder_id == actor.pk, "只有当前持有人可以执行此操作", 403)
    return lock


def exclusive(doc, member, operation, data):
    actor = member.user
    if operation == "checkout":
        require(not active(doc), "文档已被占用，请稍后再试", 423)
        lock = Checkout.objects.create(document=doc, holder=actor, base_revision=doc.revision)
    else:
        revoke = operation == "revoke"
        require(not revoke or member.owner, "只有空间所有者可以回收编辑权", 403)
        lock = exact_lock(doc, actor, data, owner_override=revoke)
        if operation == "checkin":
            base = data.get("base_revision")
            require(type(base) is int and base >= 1, "基准版本无效")
            require(base == lock.base_revision == doc.revision, "基准版本已变化", 409)
            changed = Document.objects.filter(pk=doc.pk, revision=base).update(
                title=title(data.get("title")), body=body(data.get("body")), revision=base + 1,
                updated_by=actor, updated_at=timezone.now(),
            )
            require(changed == 1, "版本已变化，请重新查看正文", 409)
            doc.refresh_from_db()
        reason = field(data.get("reason"), "回收理由", 500, strip=True) if revoke else ""
        status = {"revoke": "REVOKED", "revert": "REVERTED", "checkin": "SUBMITTED"}[operation]
        changed = Checkout.objects.filter(pk=lock.pk, status="ACTIVE").update(
            status=status, closed_at=timezone.now(), closed_by=actor, reason=reason)
        require(changed == 1, "编辑权已变化", 409)
    return dict(checkout_id=str(lock.pk), revision=doc.revision)


def merge(doc, actor, payload):
    state = doc.sharedstate
    encoded = payload.get("update")
    require(isinstance(encoded, str) and 0 < len(encoded) <= 1500000, "无效或过大的同步批次")
    ydoc = pycrdt.Doc()
    ydoc.apply_update(state.crdt_state)
    try:
        ydoc.apply_update(base64.b64decode(encoded, validate=True))
        require(set(ydoc.keys()) <= {"body"}, "仅支持同步正文")
        shared_text = ydoc.get("body", type=pycrdt.Text)
        require(all(isinstance(chunk, str) and not attrs for chunk, attrs in shared_text.diff()),
                "仅支持纯文本 Markdown")
        doc.body = body(str(shared_text))
    except (ValueError, TypeError, RuntimeError, OverflowError):
        raise Problem("无法读取同步数据，请保留文本并重新载入")
    state.crdt_state = ydoc.get_update()
    state.sync_seq += 1
    state.save()
    doc.updated_by = actor
    doc.save(update_fields=["body", "updated_by", "updated_at"])
    return dict(sync_seq=state.sync_seq)


def command(doc, member, operation, payload):
    expected = Document.SHARED if operation == "sync" else Document.EXCLUSIVE
    require(doc.mode == expected, "此操作不适用于当前协作模式", 409)
    rid = identifier(payload.get("request_id"))
    key = dict(actor=member.user, document=doc, request_id=rid)
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    prior = Receipt.objects.filter(**key).first()
    if prior:
        require(prior.operation == operation and prior.payload_digest == digest,
                "请求标识已用于其他内容", 409)
        return prior.result
    result = (merge(doc, member.user, payload) if operation == "sync"
              else exclusive(doc, member, operation, payload))
    result.update(operation=operation, request_id=str(rid))
    Receipt.objects.create(**key, operation=operation, payload_digest=digest, result=result)
    return result


def comments(doc, actor, payload=None):
    if payload is not None:
        content = field(payload.get("content"), "评论", 2000)
        comment, _ = Comment.objects.get_or_create(
            document=doc, author=actor, submission_id=identifier(payload.get("submission_id")),
            defaults={"content": content})
        require(content == comment.content, "请勿使用相同标识提交不同评论", 409)
    rows = Comment.objects.filter(document=doc).select_related("author").order_by("id")
    return [dict(id=c.pk, author=name(c.author), created=c.created_at.isoformat(),
                 content=c.content, mine=c.author_id == actor.pk) for c in rows]


@transaction.atomic
def end_membership(member, actor):
    """Entry point for workspace lifecycle after the task hand-off succeeds."""
    require(actor == member.user or member_for(actor, member.workspace_id).owner, '没有移除成员的权限', 403)
    require(not member.owner, "请先转让空间所有权", 409)
    Checkout.objects.filter(document__workspace=member.workspace, status="ACTIVE",
                            holder=member.user).update(status="REVOKED", closed_by=actor,
                                                       closed_at=timezone.now(), reason="成员退出")
    member.active = False
    member.save(update_fields=["active"])


@transaction.atomic
def archive(workspace, actor):
    require(member_for(actor, workspace.pk).owner, "仅所有者可归档", 403)
    Checkout.objects.filter(document__workspace=workspace, status="ACTIVE").update(
        status="REVOKED", closed_by=actor, closed_at=timezone.now(), reason="空间归档")
    workspace.active = False
    workspace.save(update_fields=["active"])
