import uuid
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand
from django.db import transaction

from docs.models import Membership, Workspace, Document
from docs.services import create_document, comments


SAMPLES = [
    ("产品发布计划", "EXCLUSIVE", """## 发布目标

让每一位新成员在第一次使用时，就能完成从创建文档到邀请协作的全过程。

## 里程碑

| 阶段 | 交付内容 | 负责人 |
| --- | --- | --- |
| 01 · 设计 | 确认导航与编辑器交互 | 林夏 |
| 02 · 开发 | 完成双模式写作与权限校验 | 陈屿 |
| 03 · 验收 | 整理演示脚本与测试记录 | 全组 |

## 上线前检查

- 核对发布文案和界面提示
- 在两台设备上验证保存与交接
- 准备发布说明和演示视频

> 定稿前，请在右侧评论区补充需要确认的事项。"""),
    ("项目周会记录", "SHARED", """## 本周进展

- 文档工作区已完成第一轮设计评审
- 成员权限和编辑流程已对齐

## 待讨论

1. 新成员初次进入时，如何解释两种编辑模式？
2. 演示时选择哪一份文档进行交接？

## 行动项

- 林夏：整理本周决策
- 陈屿：补充测试样例
"""),
    ("用户访谈提纲", "SHARED", """## 访谈目标

了解小型团队如何共同整理资料、进行评审并确认最终版本。

## 开放问题

- 请描述最近一次和同事一起写文档的经历。
- 你是怎样确认修改已经保存的？
- 哪些内容需要一个人负责定稿？"""),
    ("团队协作规范", "EXCLUSIVE", """## 文档命名

使用清晰的主题和必要的日期，避免在标题里手写版本号。

## 协作约定

讨论中的内容使用 **共同编辑**。需要一人把关的成果使用 **独占编辑**。

结束编辑时，请及时提交或放弃，让下一位同事可以接手。"""),
]


class Command(BaseCommand):
    help = "为本机演示创建账号和样例，重复执行不覆盖已有内容"

    @transaction.atomic
    def handle(self, *args, **kwargs):
        users = []
        for login, display in [("owner", "林夏"), ("member", "陈屿"), ("guest", "顾言")]:
            user, new = get_user_model().objects.get_or_create(username=login, defaults={"first_name": display})
            if new:
                user.set_password("teamflow-demo")
                user.save()
            users.append(user)
        space, created = Workspace.objects.get_or_create(name="产品设计组")
        other, _ = Workspace.objects.get_or_create(name="访客空间")
        Membership.objects.get_or_create(user=users[2], workspace=other, defaults={"owner": True})
        members = [Membership.objects.get_or_create(user=u, workspace=space, defaults={"owner": i == 0})[0]
                   for i, u in enumerate(users[:2])]
        if created:
            for i, (title, mode, body) in reversed(list(enumerate(SAMPLES))):
                doc = create_document(members[i % 2], dict(title=title, body=body, mode=mode))
                if i == 0:
                    comments(doc, users[1], dict(submission_id=str(uuid.uuid4()), content="建议在验收阶段增加一次双人交接演练。"))
                    comments(doc, users[0], dict(submission_id=str(uuid.uuid4()), content="已加入上线前检查，周五一起过一遍。"))
        self.stdout.write("示例空间已就绪 · owner / member / guest")
