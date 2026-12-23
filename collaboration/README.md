# TeamFlow D 后端

D 使用项目已有 Django、SQLite 和会话登录。离线版仍直接打开 workspace_ui/index.html，浏览器数据不会自动导入 Django。D 未提供单独的在线前端。

## 本地运行

在仓库根目录用 Python 3.12 的虚拟环境执行以下命令。已有环境可跳过安装。

```sh
python -m pip install -r requirements.txt
python manage.py migrate
python manage.py seed_demo
python manage.py runserver 127.0.0.1:8765
```

用仓库演示账号登录 /login/。打开文档工作区后，从 /w/数字/ 取得空间编号。下面的请求均以 /workspaces/空间编号/ 开头，保留尾部斜杠。写请求使用 application/json、会话 Cookie 和 X-CSRFToken。可按 B 的约定传 X-TeamFlow-Actor 指定当前用户编号，发现账号变化时返回 403。

| 路径 | 方法 | 内容 |
| --- | --- | --- |
| chat/messages/ | GET | 最新 30 条，limit 为 1 到 100。before_id 向前翻页，after_id 向后增量读取，不能同时传。均按 ID 升序，has_more 表示该方向还有数据 |
| chat/messages/ | POST | content 限 1 到 2000 字符，client_submission_id 为 UUID。同一人同一空间重试保留 UUID 和正文，首次 201，重复 200，内容不同 409 |
| tasks/ | GET | 按 assignee_id、status、q 组合查询，返回 tasks 及当前 members。用户编号与离线演示下标无关 |
| tasks/ | POST | 创建任务，返回 201。支持从 message_id 生成标题 |
| tasks/编号/ | GET、POST | 详情、局部更新。提交 expected_version 和变更字段，过期返回 409 |
| tasks/编号/ | DELETE | JSON 仅传 expected_version。仅创建人或空间所有者能软删除，保留数据库记录 |
| tasks/编号/source/ | GET | 重新授权读取原消息、已提交文档和评论。占用信息仅含 holder、opened |
| tasks/handoff/ | GET | 默认本人，空间所有者可指定 user_id，列出全部未完成任务 |
| tasks/handoff/ | POST | user_id、target_id 和 versions。仅本人或空间所有者可操作，任务清单或版本变化返回 409，整批不写入 |
| overview/ | GET | 当前空间内本人的三状态统计、按上海日期分组的未完成任务、最近四篇文档和会议数据 |

每个空间用自己的 ID 标识唯一聊天频道。接入在线 UI 时，前台可每 5 秒传最后一条消息 ID 轮询，has_more 为真则继续补取。不要把历史分页的最小 ID 用作增量游标。

创建示例中，编号需要替换为当前空间中真实存在的用户、消息和文档编号。

```json
{
  "title": "整理周会反馈",
  "description": "补充测试结果",
  "assignee_id": 2,
  "due_date": "2026-12-28",
  "status": "TODO",
  "message_id": 1,
  "source_document_id": 1,
  "external_url": "https://github.com/Elysiumgo/SAD_final/pull/2"
}
```

必填负责人和日期。标题最多 120 字，提供消息编号可省略标题。说明最多 2000 字。状态为 TODO、IN_PROGRESS、DONE。GitHub 链接仅校验格式，不联网。原消息独立保留，文档和会议最多选一项，切换来源时将旧字段置为 null。任意当前成员可更新本空间任务。已完成任务可保留离开成员，重新开启时须指定有效成员。

## A 和 C 联调

A 可替换 integrations.member_for 和 members。目前沿用 docs.Workspace 和 docs.Membership，人员标识为用户主键。未接管成员退出、移除或编辑权释放。若 A 将模型迁出 docs，需要同步调整外键和迁移。

A 的退出确认页先读 services.pending_tasks(actor, wid, user_id)。确认后在 A 的同一 transaction.atomic 内重新鉴权、调用 services.handoff(actor, wid, user_id, target_id, versions)、复查没有未完成任务，再由 A 协调 B 的 end_membership。无任务可跳过移交但仍需复查。异常应退出事务，禁止先清除文档占用。versions 是完整的任务 ID 字符串到整数版本的映射，例如 {"12": 1, "19": 3}。单独发送 HTTP 移交请求只变更负责人，不能与另一请求中的退出组成原子事务。

C 实现 integrations.meeting_source(member, meeting_id) 和 upcoming_meetings(member)。前者验证同空间和可见性，返回授权摘要，未接入时绑定会议返回 501。会议编号暂按字符串保留。后者仅返回用户组织或待回复、已接受的未取消近期会议。当前 meetings 为 null，接入后无会议返回空数组。

## 回归检查

```sh
python manage.py check
python manage.py makemigrations --check --dry-run
python manage.py test collaboration docs
```
