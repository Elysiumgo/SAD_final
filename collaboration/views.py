import json
from contextlib import nullcontext

from django.db import OperationalError, transaction
from django.http import JsonResponse
from django.views.decorators.cache import never_cache

from docs.services import Problem, name, require

from . import integrations, services as svc
from .models import Task


@never_cache
def api(request, wid, op, tid=None):
    try:
        require(request.user.is_authenticated, "请先登录", 401)
        actor = request.headers.get("X-TeamFlow-Actor")
        require(not actor or actor == str(request.user.pk), "登录账号已变化，请重新载入", 403)
        require(request.method in ("GET", "POST", "DELETE"), "不支持的操作", 405)
        require(request.method != "DELETE" or op == "task", "不支持的操作", 405)
        write = request.method != "GET"
        params = request.GET
        if write:
            require(op not in ("source", "overview"), "只读接口", 405)
            require(request.content_type == "application/json", "需要 JSON 请求", 415)
            try:
                params = json.loads(request.body)
            except (ValueError, RecursionError):
                raise Problem("请求格式错误")
            require(isinstance(params, dict), "请求格式错误")
        with transaction.atomic() if write else nullcontext():
            member = integrations.member_for(request.user, svc.positive(wid))
            result, code = dispatch(member, op, tid, request.method, params)
            return JsonResponse(result, status=code)
    except Problem as error:
        return JsonResponse({"error": str(error)}, status=error.status)
    except OperationalError as error:
        if "locked" not in str(error).lower() and "busy" not in str(error).lower():
            raise
        return JsonResponse({"error": "写入繁忙，请稍后重试"}, status=503)


def dispatch(member, op, tid, method, params):
    read = method == "GET"
    if op == "chat":
        return (svc.history(member, params), 200) if read else svc.send(member, params)
    if op == "tasks":
        if read:
            people = integrations.members(member.workspace_id).select_related("user")
            return {"tasks": svc.task_list(member, params),
                    "members": [{"id": m.user_id, "name": name(m.user)} for m in people]}, 200
        task = Task.objects.create(workspace=member.workspace, created_by=member.user,
                                   **svc.fields(member, params))
        return svc.task_info(task), 201
    if op == "overview":
        return svc.overview(member), 200
    if op == "handoff":
        if read:
            uid = svc.number(params.get("user_id", str(member.user_id)))
            rows = svc.pending_tasks(member.user, member.workspace_id, uid)
            return {"tasks": [svc.task_info(t) for t in rows]}, 200
        require(set(params) == {"user_id", "target_id", "versions"}, "移交字段无效")
        count = svc.handoff(member.user, member.workspace_id, **params)
        return {"transferred": count}, 200
    task = svc.get_task(member, tid)
    if op == "source":
        return svc.source(member, task), 200
    if read:
        return svc.task_info(task), 200
    return svc.change(member, task, params, delete=method == "DELETE"), 200
