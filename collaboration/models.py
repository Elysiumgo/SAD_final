from django.conf import settings
from django.db import models
from django.db.models import Q

User = settings.AUTH_USER_MODEL


class Message(models.Model):
    # Each workspace is its own unique channel, including before the first message.
    workspace = models.ForeignKey("docs.Workspace", on_delete=models.PROTECT)
    sender = models.ForeignKey(User, on_delete=models.PROTECT)
    client_submission_id = models.UUIDField()
    content = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["workspace", "id"], name="chat_cursor")]
        constraints = [
            models.UniqueConstraint(fields=["workspace", "sender", "client_submission_id"],
                                    name="unique_chat_submission"),
        ]


class Task(models.Model):
    class Status(models.TextChoices):
        TODO = "TODO", "待处理"
        IN_PROGRESS = "IN_PROGRESS", "进行中"
        DONE = "DONE", "已完成"

    workspace = models.ForeignKey("docs.Workspace", on_delete=models.PROTECT)
    title = models.CharField(max_length=120)
    description = models.TextField(blank=True)
    assignee = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    due_date = models.DateField()
    status = models.CharField(max_length=12, choices=Status, default=Status.TODO)
    message = models.ForeignKey(Message, on_delete=models.PROTECT, null=True)
    source_document = models.ForeignKey("docs.Document", on_delete=models.PROTECT, null=True)
    source_meeting_id = models.CharField(max_length=128, null=True)
    external_url = models.URLField(max_length=500, blank=True)
    version = models.PositiveIntegerField(default=1)
    created_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    deleted_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["due_date", "id"]
        indexes = [models.Index(fields=["workspace", "assignee", "status", "due_date"],
                                name="personal_task_list")]
        constraints = [
            models.CheckConstraint(condition=Q(source_document__isnull=True)
                                   | Q(source_meeting_id__isnull=True), name="one_task_source"),
            models.CheckConstraint(condition=Q(version__gte=1), name="positive_task_version"),
            models.CheckConstraint(condition=Q(status__in=["TODO", "IN_PROGRESS", "DONE"]),
                                   name="valid_task_status"),
        ]
