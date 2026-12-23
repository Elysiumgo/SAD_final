import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import connections, transaction
from django.test import Client, TestCase, TransactionTestCase
from django.utils import timezone

from docs import services as docs
from docs.models import Checkout, Membership, Workspace

from . import services
from .models import Message, Task


class CollaborationTests(TestCase):
    def setUp(self):
        self.space = Workspace.objects.create(name="Team")
        self.other = Workspace.objects.create(name="Other")
        self.root = f"/workspaces/{self.space.pk}/"
        self.owner, self.user, self.guest = [
            get_user_model().objects.create_user(username=n) for n in ("owner", "user", "guest")]
        self.ma = Membership.objects.create(user=self.owner, workspace=self.space, owner=True)
        self.mb = Membership.objects.create(user=self.user, workspace=self.space)
        self.mc = Membership.objects.create(user=self.guest, workspace=self.other, owner=True)
        self.client.force_login(self.owner)
        self.today = timezone.localdate()

    def post(self, path, **data):
        return self.client.post(self.root + path, data, content_type="application/json")

    def task(self, **fields):
        data = dict(title="发布", assignee_id=self.user.pk, due_date=str(self.today))
        response = self.post("tasks/", **(data | fields))
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()

    def test_access(self):
        self.assertEqual(Client().get(self.root + "overview/").status_code, 401)
        self.assertEqual(self.client.get(self.root + "overview/", HTTP_X_TEAMFLOW_ACTOR="0").status_code, 403)
        csrf = Client(enforce_csrf_checks=True)
        csrf.force_login(self.owner)
        self.assertEqual(csrf.post(self.root + "tasks/", {}, content_type="application/json").status_code, 403)
        self.client.force_login(self.guest)
        for path in ("chat/messages/", "overview/", "tasks/", "tasks/handoff/"):
            self.assertEqual(self.client.get(self.root + path).status_code, 403)
        self.client.force_login(self.user)
        self.mb.active = False
        self.mb.save()
        self.assertEqual(self.post("tasks/").status_code, 403)
        self.client.force_login(self.owner)
        self.space.active = False
        self.space.save()
        self.assertEqual(self.post("chat/messages/").status_code, 403)

    def test_chat_retry(self):
        data = dict(content="会议安排", client_submission_id=str(uuid.uuid4()))
        first = self.post("chat/messages/", **data)
        retry = self.post("chat/messages/", **data)
        self.assertEqual((first.status_code, retry.status_code), (201, 200))
        self.assertEqual(first.json(), retry.json())
        data["content"] = "变更"
        self.assertEqual(self.post("chat/messages/", **data).status_code, 409)
        self.assertEqual(Message.objects.count(), 1)
        self.client.force_login(self.user)
        self.assertEqual(self.post("chat/messages/", **data).status_code, 201)

    def test_cursors(self):
        path = "chat/messages/"
        ids = [self.post(path, content=str(i), client_submission_id=str(uuid.uuid4())).json()["id"]
               for i in range(5)]
        def read(query):
            response = self.client.get(self.root + path + "?limit=2" + query).json()
            return [m["id"] for m in response["messages"]], response["has_more"]
        self.assertEqual(read(""), (ids[-2:], True))
        self.assertEqual(read(f"&before_id={ids[2]}"), (ids[:2], False))
        self.assertEqual(read(f"&after_id={ids[1]}"), (ids[2:4], True))
        self.assertEqual(read("&after_id=0"), (ids[:2], True))
        for query in ("before_id=1&after_id=1", "limit=0", "limit=101", "after_id=-2"):
            self.assertEqual(self.client.get(self.root + path + "?" + query).status_code, 400)

    def test_message_to_task_and_document(self):
        document = docs.create_document(self.ma, dict(mode="EXCLUSIVE", title="报告", body="已提交"))
        Checkout.objects.create(document=document, holder=self.owner, base_revision=document.revision)
        docs.comments(document, self.owner, dict(content="评论", submission_id=str(uuid.uuid4())))
        msg = self.post("chat/messages/", content="复核", client_submission_id=str(uuid.uuid4())).json()
        response = self.post("tasks/", message_id=msg["id"], assignee_id=self.user.pk,
                             due_date=str(self.today), source_document_id=document.pk)
        task = response.json()
        self.assertEqual(task["title"], "复核")
        self.client.force_login(self.user)
        source = self.client.get(self.root + f"tasks/{task['id']}/source/").json()
        self.assertEqual(source["message"]["content"], "复核")
        doc = source["document"]
        self.assertEqual(doc["body"], "已提交")
        self.assertEqual(doc["comments"][0]["content"], "评论")
        self.assertEqual(set(doc["checkout"]), {"holder", "opened"})

        overview = self.client.get(self.root + "overview/").json()
        summary = overview["tasks"]["today"][0]["document"]
        self.assertEqual(summary["checkout"], doc["checkout"])
        self.assertNotIn("body", summary)
        self.assertEqual(overview["recent_documents"], [summary])

    def test_invalid_sources(self):
        msg = Message.objects.create(workspace=self.other, sender=self.guest, content="其他",
                                     client_submission_id=uuid.uuid4())
        doc = docs.create_document(self.mc, dict(mode="EXCLUSIVE", title="其他", body=""))
        path = "tasks/%s/" % self.task()["id"]
        for fields, status in [
            (dict(source_document_id=doc.pk), 404), (dict(message_id=msg.pk), 404),
            (dict(source_document_id=1, source_meeting_id="weekly"), 400),
            (dict(source_meeting_id="weekly"), 501), (dict(assignee_id=self.guest.pk), 409),
            (dict(status="INVALID"), 400), (dict(due_date="2026-02-30"), 400),
            (dict(title=" "), 400), (dict(version=7), 400), (dict(assignee_id=True), 400),
            (dict(external_url="https://example.org/repo/issues/3"), 400),
        ]:
            with self.subTest(fields=fields):
                self.assertEqual(self.post(path, expected_version=1, **fields).status_code, status)
        self.assertEqual(Task.objects.get().version, 1)

    def test_edit_filter_and_delete(self):
        task = self.task(external_url="https://github.com/demo/app/pull/12")
        path = "tasks/%s/" % task["id"]
        changed = self.post(path, expected_version=1, status="IN_PROGRESS", description="复核")
        self.assertEqual(changed.json()["version"], 2)
        self.assertEqual(self.post(path, expected_version=1, title="覆盖").status_code, 409)
        query = dict(assignee_id=self.user.pk, q="复核", status="IN_PROGRESS")
        self.assertEqual(self.client.get(self.root + "tasks/", query).json()["tasks"], [changed.json()])
        def delete(version):
            return self.client.delete(self.root + path, {"expected_version": version},
                                      content_type="application/json").status_code
        self.client.force_login(self.user)
        self.assertEqual(delete(2), 403)
        self.client.force_login(self.owner)
        self.assertEqual(delete(1), 409)
        self.assertEqual(delete(2), 200)
        self.assertEqual(self.client.get(self.root + path).status_code, 404)
        self.assertIsNotNone(Task.objects.get().deleted_at)

    def test_personal_overview(self):
        for offset in (-1, 0, 2):
            self.task(due_date=str(self.today + timedelta(days=offset)))
        self.task(status="DONE")
        self.task(assignee_id=self.owner.pk)
        self.client.force_login(self.user)
        result = self.client.get(self.root + "overview/").json()
        self.assertEqual(result["counts"], {"TODO": 3, "IN_PROGRESS": 0, "DONE": 1})
        self.assertEqual({k: len(v) for k, v in result["tasks"].items()},
                         {"overdue": 1, "today": 1, "upcoming": 1})
        self.assertIsNone(result["meetings"])

    def test_meeting_adapter(self):
        with patch("collaboration.integrations.meeting_source", return_value={"title": "周会"}):
            task = self.task(source_meeting_id="weekly")
            result = self.client.get(self.root + f"tasks/{task['id']}/source/").json()
            self.assertEqual(result["meeting"]["title"], "周会")

    def test_handoff(self):
        a, b = self.task(), self.task(status="IN_PROGRESS")
        self.task(status="DONE")
        payload = dict(user_id=self.user.pk, target_id=self.owner.pk, versions={str(a["id"]): 1})
        self.assertEqual(self.post("tasks/handoff/", **payload).status_code, 409)
        self.assertEqual(Task.objects.filter(assignee=self.owner).count(), 0)
        payload["versions"][str(b["id"])] = 1
        self.assertEqual(self.post("tasks/handoff/", **payload).json(), {"transferred": 2})
        self.assertEqual(Task.objects.filter(assignee=self.owner, version=2).count(), 2)
        self.assertEqual(Task.objects.get(assignee=self.user).status, "DONE")
        self.client.force_login(self.user)
        self.assertEqual(self.client.get(self.root + "tasks/handoff/", {"user_id": self.owner.pk}).status_code, 403)

    def test_handoff_joins_caller_transaction(self):
        task = self.task()
        with self.assertRaises(RuntimeError), transaction.atomic():
            services.handoff(self.user, self.space.pk, self.user.pk, self.owner.pk, {str(task["id"]): 1})
            docs.end_membership(self.mb, self.user)
            raise RuntimeError("退出失败")
        self.mb.refresh_from_db()
        self.assertTrue(self.mb.active)
        self.assertEqual(Task.objects.get().assignee_id, self.user.pk)

    def test_history_after_departure(self):
        task = self.task(status="DONE")
        docs.end_membership(self.mb, self.user)
        path = f"tasks/{task['id']}/"
        self.assertEqual(self.post(path, status="TODO", expected_version=1).status_code, 409)
        response = self.post(path, status="TODO", expected_version=1, assignee_id=self.owner.pk)
        self.assertEqual(response.status_code, 200)

    def test_invalid_payloads(self):
        for content in ("  ", "字" * 2001, None):
            response = self.post("chat/messages/", client_submission_id=str(uuid.uuid4()), content=content)
            self.assertEqual(response.status_code, 400)
        self.assertEqual(self.post("tasks/", title="无日期", assignee_id=self.user.pk).status_code, 400)
        self.assertEqual(self.post("tasks/", title=" ", assignee_id=self.user.pk,
                                   due_date=str(self.today)).status_code, 400)
        self.assertEqual(self.post("overview/").status_code, 405)


class ConcurrentUpdateTests(TransactionTestCase):
    def test_same_version(self):
        user = get_user_model().objects.create_user(username="editor")
        space = Workspace.objects.create(name="Group")
        Membership.objects.create(user=user, workspace=space)
        task = Task.objects.create(workspace=space, title="原始", created_by=user,
                                   assignee=user, due_date=timezone.localdate())
        clients = [Client(), Client()]
        for client in clients:
            client.force_login(user)
        barrier = Barrier(2)

        def edit(index):
            try:
                barrier.wait(timeout=8)
                response = clients[index].post(f"/workspaces/{space.pk}/tasks/{task.pk}/",
                                               {"title": str(index), "expected_version": 1},
                                               content_type="application/json")
                return response.status_code
            finally:
                connections.close_all()

        with ThreadPoolExecutor(2) as pool:
            codes = list(pool.map(edit, range(2)))
        self.assertCountEqual(codes, [200, 409])
        task.refresh_from_db()
        self.assertEqual((task.title, task.version), (str(codes.index(200)), 2))
