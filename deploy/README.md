# Ubuntu 24.04 单机部署

## 阶段5、6当前入口

新增域名HTTPS、裁判别名、空库初始化、发布检查、配套备份/恢复、日志及监控准备。**当前请按 [PRODUCTION.md](PRODUCTION.md) 执行**，本地验证见[阶段5、6准备验收](../docs/phase56-preparation-verification.md)。以下是历史HTTP部署记录，不再作为新服务器正式上线命令；历史 `npm run backup` 在生产环境需改用新停服包装器。未连接服务器，未申请证书，本轮未提交推送。

## 当前部署入口（2026-09-18）

当前数据库版本为0019，用户已决定换新服务器、使用空库且不迁移旧数据。阶段4已完成本地综合验收，尚未操作服务器；请以[新服务器发布与回退准备](../docs/phase4-release-readiness.md)为当前执行规划。双站点采用 `nginx/tj-refweb-dual-http.conf` 和同一后端，构建及发布两个前端。下方0017、阶段8等段落是历史基线，不代表本次目标版本或已经执行的部署。

## 球员双前端更新准备（2026-09-10）

已准备 `nginx/tj-refweb-dual-http.conf`：原管理员／裁判站点80、球员站点8080，共用回环3000的同一后端。替换旧启用配置时不要同时加载两份80默认站点配置。球员静态产物目录为 `/var/www/tj-player`，两个前端以空 `VITE_API_BASE_URL`构建。此次仅完成本地Nginx及真实业务接口验证，尚未操作服务器；实际部署、8080放行及公网验收仍待执行。

本次数据库版本仍是0017，两个前端和后端必须配套更新。新增的 `seed:players:plan` / `seed:players:append`支持独立未启用测试赛季、24或500名虚构球员，在production另需明确开关，保留旧数据。参见 [生成器约定](../docs/player-demo-generator.md) 和 [发布准备、备份及回退约束](../docs/player-release-readiness.md)。以下为原单站点基线，更新球员系统时以上述双站点配置为准。

本目录适用于一台 Ubuntu 24.04 云服务器同时运行 Nginx、Node.js 后端和 MySQL 8。公网只开放 80；22 仅用于管理；3000 和 3306 不对公网开放。

当前 `nginx/tj-refweb-http.conf` 是“公网 IP + HTTP”的临时演示配置。HTTP 不加密登录密码和 JWT，只能使用测试账号、测试密码和非敏感数据。正式使用前必须绑定域名并切换 HTTPS。

## 固定目录

```text
/opt/tj-refweb                 Git 代码
/var/www/tj-refweb             前端构建产物
/var/lib/tj-refweb/uploads     用户上传文件
/var/backups/tj-refweb         本机备份
/etc/tj-refweb/backend.env     生产环境密钥
```

生产环境文件及目录不放进 Git。`backend.env` 权限必须为 600，上传和备份目录由专用 `refweb` 用户持有。

## 发布前顺序

### 阶段 8 更新提示（已通过本地验收）

- 负责人已验收并授权提交；确认推送成功后按 [保留数据的逐条更新指南](../docs/phase8-server-update.md) 部署。本阶段前后端与 `0011_report_revision_history` 必须一起更新；若云端还未应用阶段 6/7，迁移工具会按顺序补齐 `0009`/`0010`，不跳号。
- 停止业务写入，完整备份现有数据库和上传目录，再更新代码、安装锁定依赖、执行增量迁移、检查与审计，构建并发布前端，最后启动后端。原账号、密码、赛季、比赛和申请数据保留；不导入 `final_schema.sql`、不执行演示重置、也不重新初始化管理员。
- 无新增必需环境变量。所有报告写入现在携带分区 `If-Match` 修订号；同时发布新版前端，并提醒用户刷新旧页面。409 表示旧表单过期，必须核对最新内容后重试，不能自动覆盖或删掉版本校验。
- 验证原账号和旧报告、管理员修订后仍锁定、单独退回/重提、前后版本、图片移除后的历史读取、评分权限及双页面冲突。详见 `docs/phase8-verification.md`；其中测试账号与比赛 ID 仅适用于本机，不复制到公网。
- 报告图片替换/移除后，旧文件仍受历史引用保护。备份必须包含两张新历史/状态表及完整上传目录；不得按当前图片列清理“旧文件”。业务接口没有历史修改/删除能力，独立演示重置工具是整库破坏性操作，不是升级步骤。
- MySQL DDL 不能整体事务回滚。若迁移失败，先保留日志和备份并停止写入，检查后前向修复或采用确认过的恢复方案；不要直接切回不认识 returned/版本校验的旧后端，不能通过删除迁移记录绕过检查。

### 阶段 6/7 联合更新提示

- 仅在负责人授权并推送后更新云端。阶段 6/7 必须连同前后端、`0009`/`0010` 两条迁移一起发布。
- 现有服务器先停止应用写入，备份原数据库及上传目录，再更新代码、安装锁定依赖并执行增量迁移、检查和审计，最后构建/发布前端、启动后端并检查健康状态。
- `0009` 保留旧系统账号列和姓名快照，增加统一选派及统计/评分关联；`0010` 记录未来报告真实操作人。不重置账号、密码、赛季、报告或上海足协标记。
- 不导入 `db/final_schema.sql`、不运行演示重置/清理、不重新初始化管理员；沿用服务器环境文件，无新增必需环境变量。不要把本地 `.seed`、备份或验收账号复制到公网。
- 上线后检查：原账号登录和历史报告、同季资格搜索/非系统监督拦截、非系统主裁代填与系统监督评分、提交锁定、私有图片、真实操作者和计数。详见 `docs/phase67-verification.md`，其中账号和比赛ID只适用于本机。
- 已产生非系统选派/报告后，不要直接切回旧代码：旧代码不理解新来源。需要回退时停止写入，按备份与迁移说明处理，避免丢失升级后的数据。

### 全新服务器初始化

1. 在本地完成后端测试和前端生产构建；
2. 检查 `.gitignore` 与 Git 差异，确认没有 `.env`、数据库导出、上传文件或备份；
3. 服务器安装 Node.js 22、MySQL 8、Nginx 和 `mysqldump`；
4. 创建不可登录的 `refweb` 系统用户以及专用 MySQL 用户；
5. 将已确认版本检出到 `/opt/tj-refweb`，使用 `npm ci` 安装锁定依赖；
6. 把 `deploy/backend.env.example` 复制到 `/etc/tj-refweb/backend.env`，填写随机密码和至少32位随机 JWT 密钥；
7. 导入新数据库结构或恢复经过确认的备份，然后执行 `npm run migrate`、`npm run migrate:check` 和 `npm run audit`；
8. 通过 `npm run admin:bootstrap` 创建或安全重置管理员，随后立即清除临时管理员密码变量；
9. 构建前端，将 `frontend/dist` 同步到 `/var/www/tj-refweb`；
10. 安装并启用 systemd 服务、备份定时器和 Nginx 配置；
11. 检查 `/health`、登录限流、角色隔离、私有图片访问和备份输出。

## 必须保持的边界

- 后端 `HOST=127.0.0.1`，只能由本机 Nginx 访问；
- MySQL 只监听本机，应用不得使用 MySQL root 账号；
- Nginx 不直接暴露 `/uploads`，图片统一通过带 JWT 权限检查的 `/api/files` 接口读取；
- 腾讯云安全组和 UFW 都只开放必要端口；
- 每次数据库迁移前先执行数据库与上传文件的配套备份；
- 本机备份不是最终灾备，仍需定期复制到另一台机器或私有对象存储；
- 生产后端由 systemd 运行，不使用 `npm start`、`nohup`、Vite 开发服务器或宝塔面板常驻。

服务器上的逐条命令应在实际部署时结合“新建空数据库”或“导入本地数据”的选择执行，避免误覆盖已有数据。

## 可重置演示服务器的批量测试数据

### 阶段 5B 的普通升级（不重建数据）

仅在负责人确认并推送版本后执行云端升级；本地完成不等于云端已部署。

1. 停止应用写入、按正常流程备份数据库和上传文件，确认备份有效。
2. 更新已确认代码，在后端安装锁定依赖，使用服务器的 `/etc/tj-refweb/backend.env` 执行迁移及检查、数据审计。
3. 本次新增 `0007_reserve_national_grade`（三个级别 ENUM 扩展）与 `0008_shanghai_fa_registration`（旧账号默认否）。不修改已执行的 `0001`-`0006` 校验和，不重写历史申请或报告。MySQL DDL 不能保证跨多条语句整体回滚，失败时保持停服并检查，不要手动伪造迁移记录。
4. 重新构建前端并发布 `dist`，恢复 systemd 后端，核实健康检查；让测试者强制刷新页面。
5. 冒烟测试注册新级别、本人足协标记双向保存、管理员新列、赛季审核/选派和历史报告。无需新增环境变量、重新初始化管理员或修改原有账号密码。

已有数据库**不要重新导入** `db/final_schema.sql`。该文件只用于全新空库。普通升级不运行下面的 `seed:demo`；只有明确允许清空全部演示业务数据时才重建样例。

新版样例包含预备国家级以及足协注册是/否，私有凭据文件记录每个账号的级别和标记。若不重建样例，旧样例按存量规则默认否，可直接在本人设置中修改。

### 已有数据的服务器：优先使用追加样例

阶段 9—11 上线后，如需保留已有账号、密码、比赛和图片，只运行 `demoAppend.js plan/append`。完整命令见 [追加测试样例服务器指南](../docs/demo-append-server-guide.md)。每批新增 30 个账号，不覆盖同批次或旧凭据；无需新迁移或重新部署前端。以下 RESET 操作不是追加方式，不能用于此场景。

### 明确授权后重置演示数据（保留原数据时禁止）

以下命令会清空 `referee_system` 中除管理员和迁移记录外的全部业务数据，并删除受管上传目录中的旧文件。只允许在已经确认可以随时重置的演示服务器执行。它不是增量添加账号命令，也不是每次发布的必做步骤；普通 `git pull` 或启动后端不会重新生成账号。

先按正常发布流程更新到已确认的代码版本、执行 `npm ci` 并构建/部署新前端。确认允许重置演示数据后，逐步操作；任一步报错立即停止，解决后再继续。暂停后端避免他人在生成期间写入，先备份再应用迁移（包括赛季注册及姓名快照迁移）：

```bash
cd /opt/tj-refweb/backend
sudo systemctl stop tj-refweb
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/backup.js
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/migrate.js up
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/migrate.js check
```

生成 medium 流程测试数据（20 名裁判、12 支队伍、每队 23 人、18 场已选派赛程）：

```bash
cd /opt/tj-refweb/backend
sudo env \
  DEMO_SEED_CONFIRM=RESET_referee_system \
  DEMO_SEED_ALLOW_PRODUCTION=true \
  DEMO_SEED_OUTPUT=/var/lib/tj-refweb/demo-credentials.seed \
  /usr/bin/node --env-file=/etc/tj-refweb/backend.env \
  scripts/demoSeed.js seed --size=medium --scenario=workflow
```

生成完成后执行审计、确保上传目录仍归后端专用用户持有，再恢复服务：

```bash
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/audit.js
sudo chown -R refweb:refweb /var/lib/tj-refweb/uploads
sudo systemctl start tj-refweb
sudo systemctl is-active tj-refweb
```

账号清单由 root 以 `600` 权限保存，可使用 `sudo less /var/lib/tj-refweb/demo-credentials.seed` 查看。不要截图或公开其中的共享演示密码。

默认 `workflow` 场景中，2026 年生成的 medium 账号安排如下（账号中的年份随生成时年份变化）：

| 账号 | 初始状态 | 主要测试 |
| --- | --- | --- |
| `TEST-R2026001`～`TEST-R2026015` | 已通过且启用 | 搜索选派、五岗位去重、按角色填写报告、管理员退回 |
| `TEST-R2026016` | 已通过但账号停用 | 无法登录、无法新选派；管理员重新启用 |
| `TEST-R2026017` | 审核中 | 管理员比较资料、通过或驳回；裁判端申请锁定 |
| `TEST-R2026018` | 已驳回 | 原因展示、修改后重新提交 |
| `TEST-R2026019` | 已退回 | 原因展示、修改后重新提交；历史中先通过再退回 |
| `TEST-R2026020` | 未注册 | 首次注册 → 审核中 → 通过，完整测试流程 |

初始概览应为：账号 20、启用 19、停用 1、未注册 1、审核中 1、已通过 16、驳回 1、退回 1、可选派 15。样例脚本不自动新增非系统裁判，初始计数为 0；可在独立名单页添加。已通过数量包含停用账号，因此不等于可选派人数。审核中/驳回/退回样例的赛季身高与账号资料相差 1 cm，便于检查差异高亮。

凭据文件包含每个账号的测试用途、状态、可选派标志和 `expected_summary` 初始统计，以及各场赛程的岗位账号。已注册样例提交后锁定；管理员退回后可重新提交。未注册、审核中、驳回、退回、停用账号都不会被脚本新选派到比赛中。随机测试密码每次重建都会改变，管理员账号和密码不变。

如只想批量测试比赛报告，可将生成命令改为 `--scenario=all-approved`，让所有账号均为审核通过且启用。`small`/`large` 也支持两个场景；默认 workflow 场景分别可选派 5/95 人，适合少量流程测试或搜索分页测试。

只清空演示业务数据（同样需要先停止后端并备份，完成后修正上传目录所有权并恢复服务）：

```bash
cd /opt/tj-refweb/backend
sudo env \
  DEMO_SEED_CONFIRM=RESET_referee_system \
  DEMO_SEED_ALLOW_PRODUCTION=true \
  DEMO_SEED_OUTPUT=/var/lib/tj-refweb/demo-credentials.seed \
  /usr/bin/node --env-file=/etc/tj-refweb/backend.env \
  scripts/demoSeed.js clear
```

三种规模：`small` 为 10 名裁判、6 支队伍、3 场赛程；`medium` 为 20 名裁判、12 支队伍、18 场赛程；`large` 为 100 名裁判、30 支队伍、90 场赛程。


## 阶段 9—11 发布提示（已验收并授权 Git 发布，云端待更新）

- 负责人已完成 [本地验收](../docs/phase911-verification.md) 并授权提交 / 推送；检查对应提交 GitHub Actions 最终成功后，按 [保留原账号和数据的服务器更新指南](../docs/phase911-server-update.md) 部署。
- 本次前后端与新增 `0012_login_security_events` 一起更新。沿用现有 systemd、Nginx 和环境文件架构；先停写并备份 SQL + 完整上传目录，拉取已验收版本、安装依赖、迁移/检查/审计、前端构建，再发布和重启服务。
- 不重新导入 `final_schema.sql`，不运行 `seed:demo`、`seed:demo:clear` 或清库命令。原数据库、账号密码、审核、赛程、报告、图片历史均保留。新安全事件表也纳入后续整库备份。
- 后端运行账号新增表需要 SELECT / INSERT / UPDATE 权限（现有按业务库授权通常已覆盖）；迁移仍由专用具备 DDL 权限的连接执行。不要给网站运行账号授予全局建删库权限来运行测试。
- `npm run test:e2e` 与 `npm test` 只在开发机 / CI 的本机 MySQL 上执行，生产环境会被测试入口拒绝。小型演示服务器不安装浏览器或承载完整 E2E 测试。
- 登录锁为短时策略，数据库持久化；重启后端不会清零。异常新 IP 仅记风险信号，无自动短信/邮件告警。CSV 最多 5000 条，超出须缩小筛选范围。
- CI 仅测试、不自动部署。工作流使用临时 MySQL 和随机测试账号，不添加云端密钥；远端运行结果须待实际推送验证。HTTP 演示不等同于安全正式上线，可信 HTTPS / 备份恢复 / 运行监控仍在阶段 12。
