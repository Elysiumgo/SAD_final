"""Workspace access, committed document reads and future meeting integration."""
from docs import services as documents
from docs.models import Document, Membership
from docs.services import Problem


def member_for(user, wid):
    return documents.member_for(user, wid)


def members(wid):
    return Membership.objects.filter(workspace_id=wid, workspace__active=True,
                                     active=True, user__is_active=True)


def document_info(member, doc, *, detail=False):
    result = documents.summary(doc, member.user, detail=detail)
    if result["checkout"]:
        result["checkout"] = {k: result["checkout"][k] for k in ("holder", "opened")}
    return result


def recent_documents(member):
    rows = Document.objects.filter(workspace=member.workspace).select_related(
        "updated_by", "sharedstate").defer("body", "sharedstate__crdt_state")
    return [document_info(member, doc) for doc in rows[:4]]


def document_preview(member, did):
    doc = documents.lookup(member, did)
    result = document_info(member, doc, detail=True)
    result["comments"] = documents.comments(doc, member.user)
    return result


def meeting_source(member, meeting_id):
    """C must check workspace and viewer access before returning meeting details."""
    raise Problem("会议服务尚未接入", 501)


def upcoming_meetings(member):
    """None means unavailable. C will return an authorized list, possibly empty."""
    return None
