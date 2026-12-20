import base64
import json
import time
from contextlib import nullcontext

from django.contrib.auth.decorators import login_required
from django.db import OperationalError, transaction
from django.http import HttpResponse, JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.cache import never_cache

from . import services as svc
from .models import Document, Membership, Receipt
from .services import Problem, require


def csrf_failure(request, reason=""):
    return JsonResponse({"error": "会话校验失效，请复制未保存的内容并重新登录"}, status=403)


@login_required
def home(request):
    member = Membership.objects.filter(user=request.user, active=True, workspace__active=True).first()
    if member:
        return redirect(f"/w/{member.workspace_id}/")
    return render(request, "denied.html", status=403)


@never_cache
@login_required
def page(request, wid, did=None):
    try:
        member = svc.member_for(request.user, wid)
        if did:
            svc.lookup(member, did)
    except Problem as error:
        return render(request, "denied.html", status=error.status)
    return render(request, "app.html", {
        "member": member, "did": did, "display": svc.name(request.user),
    })


@never_cache
def api(request, **route):
    try:
        require(request.user.is_authenticated, "请先登录", 401)
        require(request.method in ("GET", "POST"), "不支持的操作", 405)
        actor = request.headers.get("X-TeamFlow-Actor")
        require(not actor or actor == str(request.user.pk), "登录账号已变化，请重新载入", 403)
        write = request.method == "POST"
        data = {}
        if write:
            try:
                data = json.loads(request.body)
            except (ValueError, UnicodeError):
                raise Problem("请求格式错误")
            require(type(data) is dict, "请求格式错误")
        for attempt in range(2):
            try:
                with transaction.atomic() if write and route.get('op') != 'preview' else nullcontext():
                    response = dispatch(request, data=data, write=write, **route)
                return response
            except OperationalError as exc:
                if "locked" not in str(exc).lower() and "busy" not in str(exc).lower():
                    raise
                if attempt:
                    raise Problem("写入繁忙，请稍后重试", 503)
                time.sleep(0.06)
    except Problem as error:
        return JsonResponse({"error": str(error)}, status=error.status)


def dispatch(request, wid, write, data, did=None, op=None, rid=None):
    user = request.user
    member = svc.member_for(user, wid)
    if did is None and not op:
        if write:
            doc = svc.create_document(member, data)
            return JsonResponse(svc.summary(doc, user, detail=True), status=201)
        docs = Document.objects.filter(workspace=member.workspace).select_related(
            "updated_by", "sharedstate").defer("body", "sharedstate__crdt_state")
        return JsonResponse({"documents": [svc.summary(doc, user) for doc in docs]})

    doc = svc.lookup(member, did) if did else None
    if write:
        require(not any(k in data for k in ("mode", "revision", "holder", "holder_id", "actor_id")),
                "不能更改模式、版本或持有人", 409)
    if op == "preview":
        require(write, "请选择预览内容", 405)
        if doc and doc.mode == Document.EXCLUSIVE:
            svc.exact_lock(doc, user, data)
        return JsonResponse({"html": svc.render(data.get("body"))})
    if not op:
        require(not write, "请使用专用写作入口", 405)
        return JsonResponse(svc.summary(doc, user, detail=True))
    if op == "comments":
        return JsonResponse({"comments": svc.comments(doc, user, data if write else None)})
    if op == "receipt":
        require(not write and rid, "无效的查询", 405)
        receipt = Receipt.objects.filter(document=doc, actor=user, request_id=rid).first()
        return JsonResponse({"result": receipt.result if receipt else None,
                             "current": svc.summary(doc, user, detail=True)})
    if op == "sync" and not write:
        require(doc.mode == Document.SHARED, "独占文档不支持共编", 409)
        state = doc.sharedstate
        after = request.GET.get("after")
        if after is not None:
            require(after.isascii() and after.isdigit() and len(after) <= 19, "同步序号无效")
            if int(after) == state.sync_seq:
                return HttpResponse(status=204)
            require(int(after) < state.sync_seq, "服务器状态已回退，请复制本地内容并重新载入", 409)
        return JsonResponse({"sync_seq": state.sync_seq,
                             "state": base64.b64encode(state.crdt_state).decode("ascii")})
    require(op in {"checkout", "checkin", "revert", "revoke", "sync"}, "无此操作", 404)
    require(write, "该操作需要 POST", 405)
    result = svc.command(doc, member, op, data)
    if op == "sync":
        return JsonResponse(result)
    return JsonResponse({"result": result, "current": svc.summary(doc, user, detail=True)})
