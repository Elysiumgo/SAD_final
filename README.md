# TeamFlow 文档工作区

可独立运行的课程原型。一个本地 Django 服务提供登录、双模式 Markdown 文档、预览、整篇评论与持久化。浏览器端资源由本地提供。无需注册第三方服务。

## 快速启动

在 Windows 上安装 Python 3.12 并确保 `python` 可用。解压到普通可写目录，双击 [start.cmd](./start.cmd)，或者在本目录执行 `.\start.cmd`。首次运行会创建隔离环境、安装 Python 依赖并初始化数据库。打开 [本地工作区](http://127.0.0.1:8765/)，保持终端运行，按 Ctrl+C 停止。首次安装需要网络，源码压缩包已附带编译后的前端，修改前端或从无构建产物的源码运行才需要 Node.js。

| 演示账号 | 身份 | 可操作范围 |
|---|---|---|
| `owner` | 林夏，所有者 | 产品设计组全部文档，可填写理由回收指定编辑权 |
| `member` | 陈屿，成员 | 读写、抢占、提交、放弃、实时共编与评论 |
| `guest` | 顾言，另一空间成员 | 仅可访问自己的访客空间，用于验证隔离 |

三个本机演示账号初始密码均为 `teamflow-demo`。登录页提供前两位的快捷填入按钮。请只用于本地演示。两个同一浏览器普通标签页共享登录状态，双人演示请使用 Edge 和 Chrome，或普通窗口与隐私窗口。

## 两分钟演示

1. **共同编辑**　两个账号打开《项目周会记录》，在不同位置分别输入“周五验收”和“整理录屏”。确认双方都看到两段内容，等两端显示“已保存”后刷新。写作、分栏与预览可切换，Ctrl+S 可立即请求同步。同步序号只表示已拉取的服务器状态。
2. **独占编辑**　陈屿打开《产品发布计划》，点击“获取编辑权”，修改标题或正文。林夏刷新后仍只能读已发布内容，可在右侧评论。陈屿“提交并释放”后林夏可以接手。放弃编辑不增加版本。
3. **回收与恢复**　陈屿再次获取编辑权并写入一段文字。林夏刷新后回收并填写原因。陈屿重新聚焦页面，选择“重新申请”再“比较与恢复”，对比两份文字后确认基准。提交时网络断开，可查询回执或原样重试。
4. **新建**　创建时必须选择一种模式，之后不可切换。共编只同步正文，标题创建后固定。Ctrl+K 搜索标题。星标按浏览器、工作空间及用户保存在本机。复制链接不授予其他人权限。

离开未确认的编辑页面可能丢失草稿。独占权不会因关页自动释放。重启沿用 `teamflow.sqlite3`，重复执行 `seed_demo` 不重置已有文档或账号。勿将演示库、会话、`.local-key` 或本地虚拟环境提交到仓库。

## 开发与验证

已验证 Windows、Python 3.12、Node.js 24。以下命令在项目目录的 PowerShell 中执行，初始化和构建时需要联网获取依赖。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm.cmd ci
npm.cmd run build
.\.venv\Scripts\python.exe manage.py migrate
.\.venv\Scripts\python.exe manage.py seed_demo
.\.venv\Scripts\python.exe manage.py runserver 127.0.0.1:8765 --noreload
```

修改 `frontend/` 后重新执行 `npm.cmd run build` 并刷新浏览器，Python 代码改动后重启服务。以下测试使用独立数据库，不会重置演示文档。

```powershell
.\.venv\Scripts\python.exe manage.py test docs -v 2
npm.cmd test
node tests/browser.mjs --full
```

- Django 测试覆盖事务、回执、权限、Markdown、并发抢占和同步。浏览器测试需要安装 Edge 与 Chrome，默认在 8776 端口临时启动服务。可用 `TEST_PORT`、`BROWSER_A` 和 `BROWSER_B` 覆盖。两个浏览器通道可以相同，但会启动独立实例。
- `npm.cmd test` 验证两种流程、回收比较、丢失响应、断线和重启。`--full` 增加 20 轮同时输入、双向延迟和 3 分钟持续写入。原始结果位于 `test-results/run-*/results.json`。测试数据库也在该目录，仅供本地调试。
- [PoC 记录](./POC.md) 区分实测结果、抽查项和延期项目。

## 模块边界

- `docs/models.py` 与 `docs/migrations/` 定义数据与唯一约束。`docs/services.py` 处理授权、命令、回执、渲染及 CRDT 合并。`docs/views.py` 在每次写入的短事务内重新授权。`teamflow/urls.py` 注册页面和 JSON 接口。
- `/w/{wid}/` 和 `/w/{wid}/{id}/` 是浏览器页面。JSON 前缀为 `/workspaces/{wid}/documents/`，按原设计提供列表、创建、详情、预览、checkout、checkin、revert、revoke、receipts、sync、comments。写入使用同源会话、JSON 与 CSRF。登录账号变化需重载当前页面。
- `frontend/app.js` 管理工作区、创建、搜索、收藏和请求。`frontend/document.js` 管理 CodeMirror、预览、评论和独占交接。`frontend/shared.js` 管理 Yjs 与增量队列，约 250 ms 合批上传、500 ms 前台检查变更，序号变化时拉取完整 CRDT 状态。
- 接入团队工程时，将 Workspace、Membership 与账号替换为 A 模块实体。已提供 `end_membership` 与 `archive` 事务入口。退出前的任务交接需由团队工作空间服务先行检查。会议、任务模块只能按权限读取文档。
- 此构建使用 SQLite、Django 开发服务器和演示凭据，仅绑定本机。尚未提供生产部署、离线跨刷新恢复、在线光标、版本历史、动态模式切换或 PostgreSQL 多进程验收。
