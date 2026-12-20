import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q

User = settings.AUTH_USER_MODEL


class Workspace(models.Model):
    name = models.CharField(max_length=100, unique=True)
    active = models.BooleanField(default=True)


class Membership(models.Model):
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE)
    user = models.ForeignKey(User, on_delete=models.PROTECT)
    active = models.BooleanField(default=True)
    owner = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["workspace", "user"], name="one_membership"),
            models.UniqueConstraint(fields=["workspace"], condition=Q(owner=True, active=True),
                                    name="one_active_owner"),
        ]


class Document(models.Model):
    EXCLUSIVE = "EXCLUSIVE"
    SHARED = "SHARED"
    workspace = models.ForeignKey(Workspace, on_delete=models.PROTECT)
    title = models.CharField(max_length=120)
    body = models.TextField(blank=True)
    mode = models.CharField(max_length=12, editable=False)
    revision = models.PositiveIntegerField(null=True)
    created_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    updated_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at", "-id"]
        constraints = [
            models.CheckConstraint(
                condition=(Q(mode="SHARED", revision__isnull=True)
                           | Q(mode="EXCLUSIVE", revision__isnull=False, revision__gte=1)),
                name="revision_matches_mode",
            ),
        ]


class Checkout(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    document = models.ForeignKey(Document, on_delete=models.PROTECT)
    holder = models.ForeignKey(User, on_delete=models.PROTECT)
    base_revision = models.PositiveIntegerField()
    status = models.CharField(max_length=12, default="ACTIVE")
    opened_at = models.DateTimeField(auto_now_add=True)
    closed_at = models.DateTimeField(null=True)
    closed_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+", null=True)
    reason = models.TextField(blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["document"], condition=Q(status="ACTIVE"),
                                    name="one_active_checkout"),
        ]


class SharedState(models.Model):
    document = models.OneToOneField(Document, on_delete=models.PROTECT, primary_key=True)
    crdt_state = models.BinaryField()
    sync_seq = models.PositiveBigIntegerField(default=0)


class Receipt(models.Model):
    document = models.ForeignKey(Document, on_delete=models.PROTECT)
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    request_id = models.UUIDField()
    operation = models.CharField(max_length=16)
    payload_digest = models.CharField(max_length=64)
    result = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["document", "actor", "request_id"],
                                    name="one_command_result"),
        ]


class Comment(models.Model):
    document = models.ForeignKey(Document, on_delete=models.PROTECT)
    author = models.ForeignKey(User, on_delete=models.PROTECT)
    submission_id = models.UUIDField()
    content = models.TextField(max_length=2000)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["document", "author", "submission_id"],
                                    name="one_comment_submission"),
        ]
