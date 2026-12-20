import base64
import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch

import pycrdt
from django.contrib.auth import get_user_model
from django.db import connections
from django.test import Client, TestCase, TransactionTestCase

from . import services
from .models import Checkout, Comment, Document, Membership, Receipt, SharedState, Workspace


def uid():
    return str(uuid.uuid4())


def post(client, path, **data):
    return client.post(path, data=data, content_type="application/json")


def fixtures(case):
    users = get_user_model().objects
    case.space = Workspace.objects.create(name="group")
    case.other = Workspace.objects.create(name="outside")
    case.owner, case.member, outsider = [users.create_user(username=u) for u in ("A", "B", "C")]
    case.a, case.b, case.c = Client(), Client(), Client()
    for client, user in zip([case.a, case.b, case.c], [case.owner, case.member, outsider]):
        client.force_login(user)
    case.ma = Membership.objects.create(workspace=case.space, user=case.owner, owner=True)
    case.mb = Membership.objects.create(workspace=case.space, user=case.member)
    case.root = f"/workspaces/{case.space.pk}/documents/"
    case.x = services.create_document(case.ma, dict(mode="EXCLUSIVE", title="定稿", body="v1"))
    case.s = services.create_document(case.ma, dict(mode="SHARED", title="共编", body="起点😀"))
    case.xurl = f"{case.root}{case.x.pk}/"
    case.surl = f"{case.root}{case.s.pk}/"


class DocumentTests(TestCase):
    def setUp(self):
        fixtures(self)

    def checkout(self):
        response = post(self.b, self.xurl+"checkout", request_id=uid())
        self.assertEqual(response.status_code, 200)
        return response.json()["result"]["checkout_id"]

    def test_create_read_and_boundaries(self):
        r = post(self.a, self.root, title="  "+"🍀"*120+" ", mode="EXCLUSIVE", body="a"*100000)
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.json()["revision"], 1)
        self.assertEqual(len(r.json()["title"]), 120)
        for title, mode, body in [(" ", "SHARED", ""), ("a"*121, "SHARED", ""),
                                  ("ok", "EXCLUSIVE", "a"*100001), ("x", None, ""), ("x", "bogus", "")]:
            self.assertEqual(post(self.b, self.root, title=title, mode=mode, body=body).status_code, 400)
        d = post(self.a, self.root, title="a", mode="SHARED", body="").json()
        self.assertIsNone(d["revision"])
        self.assertEqual(d["sync_seq"], 0)
        self.assertEqual(len(self.a.get(self.root).json()["documents"]), 4)

    def test_permissions(self):
        self.assertEqual(Client().get(self.xurl).status_code, 401)
        self.assertEqual(self.c.get(self.surl+"sync").status_code, 403)
        self.assertEqual(self.c.get(self.xurl+"comments").status_code, 403)
        Membership.objects.create(user=self.member, workspace=self.other)
        self.assertEqual(self.b.get(f"/workspaces/{self.other.pk}/documents/{self.s.pk}/").status_code, 404)
        self.assertEqual(post(self.a, self.xurl+"sync").status_code, 409)
        self.assertEqual(post(self.a, self.surl+"checkout").status_code, 409)
        self.assertEqual(post(self.a, self.surl, mode="EXCLUSIVE").status_code, 409)
        self.assertEqual(post(self.a, self.xurl+"save", body="unsafe").status_code, 404)
        csrf = Client(enforce_csrf_checks=True)
        csrf.force_login(self.owner)
        self.assertEqual(post(csrf, self.xurl+"checkout", request_id=uid()).status_code, 403)
        self.assertFalse(Receipt.objects.exists())

    def test_owner_reclaim_and_stale_tab(self):
        cid = self.checkout()
        self.assertEqual(post(self.a, self.xurl+"checkout", request_id=uid()).status_code, 423)
        self.assertEqual(post(self.a, self.xurl+"preview", body="draft", checkout_id=cid).status_code, 403)
        for actor, reason, status in [(self.b, "test", 403), (self.a, " ", 400), (self.a, "unused", 200)]:
            self.assertEqual(post(actor, self.xurl+"revoke", reason=reason,
                                  checkout_id=cid, request_id=uid()).status_code, status)
        new = self.checkout()
        self.assertNotEqual(new, cid)
        for cmd in ["checkin", "revert"]:
            self.assertEqual(post(self.b, self.xurl+cmd, checkout_id=cid, request_id=uid(),
                                  title="x", body="bad", base_revision=1).status_code, 409)
        self.assertEqual(str(services.active(self.x).pk), new)
        self.assertEqual(self.a.get(self.xurl).json()["body"], "v1")
        self.assertEqual(post(self.b, self.xurl+"revert", checkout_id=new, request_id=uid()).status_code, 200)
        self.assertEqual(self.b.get(self.xurl).json()["revision"], 1)

    def test_request_replay_and_publication(self):
        rid, submit = uid(), uid()
        old = post(self.b, self.xurl+"checkout", request_id=rid).json()["result"]
        cid = old["checkout_id"]
        path = self.xurl+"receipts/"+submit
        self.assertIsNone(self.b.get(path).json()["result"])
        payload = dict(request_id=submit, checkout_id=cid, title="新版", body="第二版", base_revision=1)
        for base, code in [(0, 400), (True, 400), (2, 409)]:
            self.assertEqual(post(self.b, self.xurl+"checkin", **{**payload,"base_revision":base}).status_code, code)
        for _ in range(2):
            r = post(self.b, self.xurl+"checkin", **payload).json()
            self.assertEqual(r["result"]["revision"], 2)
            self.assertIsNone(r["current"]["checkout"])
        self.assertEqual(post(self.a, self.xurl+"revoke", checkout_id=cid, reason="late", request_id=uid()).status_code, 409)
        self.assertEqual(self.b.get(path).json()["result"]["revision"], 2)
        self.assertIsNone(self.a.get(path).json()["result"])
        replay = post(self.b, self.xurl+"checkout", request_id=rid).json()
        self.assertEqual(replay["result"], old)
        self.assertIsNone(replay["current"]["checkout"])
        payload["body"] += "new"
        self.assertEqual(post(self.b, self.xurl+"checkin", **payload).status_code, 409)
        self.assertEqual(Receipt.objects.count(), 2)

    def test_rollback_if_receipt_write_fails(self):
        cid = self.checkout()
        with patch.object(Receipt.objects, "create", side_effect=RuntimeError), self.assertRaises(RuntimeError):
            post(self.b, self.xurl+"checkin", checkout_id=cid, request_id=uid(),
                 title="修改", body="changed", base_revision=1)
        self.x.refresh_from_db()
        self.assertEqual((self.x.revision, self.x.body), (1, "v1"))
        self.assertEqual(str(services.active(self.x).pk), cid)
        self.assertEqual(Receipt.objects.count(), 1)

    def test_comments_deduplicate_while_checked_out(self):
        self.checkout()
        submission_id = uid()
        for _ in range(2):
            self.assertEqual(post(self.a, self.xurl+"comments", content="<hi>",
                                  submission_id=submission_id).status_code, 200)
        self.assertEqual(post(self.a, self.xurl+"comments", content="other",
                              submission_id=submission_id).status_code, 409)
        for s in [" \n", "a"*2001]:
            self.assertEqual(post(self.b, self.xurl+"comments", content=s, submission_id=uid()).status_code, 400)
        self.assertEqual(Comment.objects.count(), 1)
        self.assertEqual(self.b.get(self.xurl).json()["revision"], 1)

    def test_markdown_rendering_and_no_preview_write(self):
        cid = self.checkout()
        inputs = ["<script>test</script>", "<span onclick='test'>ok</span>",
                  "[x](javascript:foo)", "[x](//example.org)", "![x](https://example.org/a)",
                  "## 标题\n**正文**"]
        for url in [self.xurl, self.surl]:
            for source in inputs:
                html = post(self.b, url+"preview", body=source, checkout_id=cid).json()["html"]
                self.assertNotIn("<script",html)
                self.assertNotIn("<span",html)
                self.assertNotIn("<img",html)
                if source.startswith("["):
                    self.assertNotIn("href=",html)
            self.assertIn("<strong>正文</strong>",html)
        self.assertEqual(self.b.get(self.xurl).json()["body"], "v1")

    def test_two_clients_merge_and_replay(self):
        path = self.surl+"sync"
        initial = self.a.get(path).json()
        self.assertEqual(self.b.get(path+"?after=0").status_code, 204)
        for index, (client, text) in enumerate(((self.a,"甲"), (self.b,"乙")), 1):
            y = pycrdt.Doc()
            y.apply_update(base64.b64decode(initial["state"]))
            base = y.get_state()
            y.get("body", type=pycrdt.Text).insert(0, text)
            update = base64.b64encode(y.get_update(base)).decode()
            rid = uid()
            for _ in range(2):
                ack = post(client, path, update=update, request_id=rid).json()
                self.assertEqual(ack["sync_seq"], index)
            self.assertEqual(post(client, path, update=update+"AA", request_id=rid).status_code, 409)
        final = self.b.get(self.surl).json()
        self.assertEqual(final["sync_seq"], 2)
        self.assertCountEqual(final["body"], "甲乙起点😀")
        self.assertEqual(self.a.get(path+"?after=2").status_code, 204)
        for bad in ["", "!", "AQ=="]:
            self.assertEqual(post(self.a, path, request_id=uid(), update=bad).status_code, 400)
        self.assertEqual(SharedState.objects.get().sync_seq, 2)

    def test_membership_loss_and_archive(self):
        self.checkout()
        services.end_membership(self.mb, self.owner)
        self.assertIsNone(services.active(self.x))
        self.assertEqual(post(self.b, self.surl+"sync", request_id=uid()).status_code, 403)
        services.archive(self.space, self.owner)
        self.assertEqual(post(self.a,self.root, mode="SHARED", title="x").status_code, 403)
        self.assertEqual(self.a.get(self.xurl).status_code, 403)


class ConcurrentTests(TransactionTestCase):
    def test_twenty_races(self):
        fixtures(self)
        def acquire(client):
            try:
                barrier.wait(timeout=8)
                return post(client, self.xurl+"checkout", request_id=uid()).status_code
            finally:
                connections.close_all()
        with ThreadPoolExecutor(2) as pool:
            for i in range(20):
                barrier = Barrier(2)
                self.assertCountEqual(list(pool.map(acquire, [self.a,self.b])), [200,423])
                lock = Checkout.objects.get(status="ACTIVE")
                actor = self.a if lock.holder == self.owner else self.b
                self.assertEqual(post(actor,self.xurl+"revert", request_id=uid(),
                                      checkout_id=str(lock.pk)).status_code,200)
                self.x.refresh_from_db()
                self.assertEqual((self.x.body,self.x.revision),("v1",1))
                self.assertEqual(Receipt.objects.count(),(i+1)*2)
