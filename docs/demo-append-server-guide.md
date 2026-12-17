# 保留原账号和数据：追加阶段 9—11 测试样例

更新时间：2026-09-06。适用已完成阶段 9—11 的 Ubuntu / MySQL 8 / Node 22 / Nginx 演示服务器。新工具是 `backend/scripts/demoAppend.js`；旧 `demoSeed.js seed/clear` 会清空业务数据，**本指南绝不使用它**。

## 1. 本次更新和新增范围

本次只更新命令行生成器、测试及文档，不改网页或接口，不新增数据库迁移。已完成阶段 9—11 的服务器不用再次构建/覆盖前端，不必更新 Nginx、systemd 或环境文件，数据库最新版本仍为 `0012`。

每个全新批次固定追加：

| 内容 | 数量及用途 |
| --- | --- |
| 裁判账号 | 30 个，各有独立随机 16 位初始密码 |
| 当前赛季申请 | 29 份；已通过 26（含停用 1）、待审核 1、驳回 1、退回 1，另有 1 个账号未注册 |
| 可选派系统裁判 | 25 个；首次改密要求与赛季资格分别处理 |
| 强制首次改密 | R001、R002、R003、R028 共 4 个；其他账号已准备好直接测试 |
| 非系统裁判 | 4 名；无登录账号，仅四个非监督岗位可选派 |
| 队伍 | 当前赛季 12 支 + 本批独立历史赛季 2 支；每份名单 23 人 |
| 赛程 | 当前赛季 30 场 + 本批历史赛季 1 场 |
| 历史样例 | 1 个不启用的历史赛季、5 份历史注册；一支当前测试队有 v1/v2 两份名单 |

三种赛事各含十种场景：未选派、系统裁判待填写、仅主裁提交、仅监督提交、双方提交后管理员修订、主裁退回、非系统主裁待代填、代填完成后监督退回、选派后账号停用、选派后赛季资格退回。临近比赛日期按**数据库当天**生成；它们会增加工作台待办，这是测试数据的预期影响。样例日期不代表真实比赛排期。

报告包含合规比分/进球、黄牌、执法统计、四岗监督评分、提交版本、修订前后快照和退回原因。当前级别/目标级别包含预备国家级，足协注册是/否均有样例；R024/R025 及第四名非系统裁判同名但为不同记录，可验证同名确认。

所有账号、队伍和非系统姓名带批次标识。生成的审核/报告历史明确用于演示，关联指定管理员，不代表该管理员实际人工审核/提交。不会伪造登录失败、制造账号锁或发送消息。图片仍由测试者手动上传，生成器不读写/删除原上传图片。

## 2. 安全保证和边界

- 不修改任何原账号的姓名、密码、启停、令牌版本或注册；不修改原队伍、比赛、报告和历史。
- 不启用/关闭/切换现有赛季，只向指定的当前启用赛季追加本批对象；额外历史赛季始终不启用。
- 同批次的 30 个账号全部已存在：返回 `skipped`，新增 0，不重置密码或恢复初始状态。
- 部分账号冲突或批次历史赛季已存在：报错停止，不猜测、不补写；已人工改过学号的批次也可能触发此保护。
- 同批次并发只生成一次。所有新业务数据在单个事务内；失败整批回滚。服务暂停期间执行，避免日常写入和切季竞争。
- 私有凭据使用排他创建，不覆盖已有文件。先保存密码文件再提交数据库；若数据库提交结果不确定，保留文件并要求核对，不自动重置。
- 重复执行不等于密码恢复。凭据文件是初始值快照；改密后以新密码为准。若凭据丢失，不重新生成同批次，使用管理页面对明确的测试账号单独重置。
- 账号生成没有“清理/回退批次”命令。本工具执行一次只增加账号，第二次同批次不变；人工在网站删改仍遵守业务规则。

## 3. 云端操作前检查

以下均在腾讯云 **Ubuntu 终端**执行，不是在 Windows PowerShell 或 `mysql>`。按块执行，任何意外报错先停下来。先确认本轮推送成功且对应 GitHub Actions 检查通过。

```bash
cd /opt/tj-refweb
pwd
git status --short
git branch --show-current
git log -1 --oneline
sudo systemctl is-active mysql nginx tj-refweb
df -h /
sudo grep -E '^(DB_NAME|UPLOAD_DIR|BACKUP_DIR)=' /etc/tj-refweb/backend.env
```

应为 `/opt/tj-refweb`、`main`、Git 没有本地修改。数据库 `referee_system`、上传目录 `/var/lib/tj-refweb/uploads`、备份 `/var/backups/tj-refweb`；实际路径不同先核对，不套用。记下旧提交号，确保磁盘空间能容纳配套备份。不发送完整环境文件。

## 4. 停写并备份原数据库和图片

通知测试者暂停保存/上传，停止后端（MySQL 和 Nginx 不停）：

```bash
sudo systemctl stop tj-refweb
sudo systemctl is-active tj-refweb
```

应为 `inactive`；这里非零退出码表示已停止，是预期结果。记录原数量：

```bash
sudo mysql -e "USE referee_system; SELECT 'admin' AS item, COUNT(*) AS total FROM admin UNION ALL SELECT 'referee', COUNT(*) FROM referee UNION ALL SELECT 'team', COUNT(*) FROM team UNION ALL SELECT 'match_schedules', COUNT(*) FROM match_schedules UNION ALL SELECT 'seasons', COUNT(*) FROM seasons;"
```

先用现有版本的备份脚本备份：

```bash
cd /opt/tj-refweb/backend
refweb_append_backup="/var/backups/tj-refweb/before-append-$(date +%Y%m%d-%H%M%S)"
sudo env BACKUP_DIR="$refweb_append_backup" /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/backup.js
```

必须看到“数据库与上传文件备份完成”，记下完整输出路径。再保留原配置，检查 SQL 非空：

```bash
: "${refweb_append_backup:?请先设置并确认备份目录}"
sudo cp -p /etc/tj-refweb/backend.env "$refweb_append_backup/backend.env"
sudo find "$refweb_append_backup" -maxdepth 2 -name database.sql -type f -printf '%p  %s bytes\n'
```

不得把含密码的备份放到 `/var/www`。建议异机另存；本次没有替换前端，无需重新备份/发布网页。若终端重连，临时变量消失但文件仍在，先查明备份目录再继续。

## 5. 更新代码并检查

```bash
cd /opt/tj-refweb
git pull --ff-only origin main
git log -1 --oneline
git status --short
```

核对提交号与本次助手确认的发布 SHA 一致。不同则先核对，不部署未确认新版本；不要强制覆盖、重置 Git 或重新克隆项目。

依赖版本没变，可沿用已安装的依赖。执行单元测试与原库只读检查：

```bash
cd /opt/tj-refweb/backend
/usr/bin/node --test tests/*.test.js
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/migrate.js check
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/audit.js
```

本次单元测试 60 项通过，迁移 `0012` 状态正常、无待执行迁移，数据审计无问题再继续。若出现缺少模块，可执行 `npm ci --omit=dev` 后重试。这里不运行完整集成/E2E，不导入 SQL、不运行 RESET，也不运行管理员初始化。

## 6. 确定 ID 与批次，先只读预览

查当前启用赛季和关联管理员的 ID：

```bash
sudo mysql -e "USE referee_system; SELECT id,season_code,season_name FROM seasons WHERE is_active=1; SELECT id,username FROM admin ORDER BY id;"
```

记下两项 ID。没有启用赛季时停止：生成器不会擅自启用新赛季。

同一终端执行以下输入提示，输入刚才查询出的数字：

```bash
read -r -p '请输入当前启用赛季 id: ' refweb_demo_season
read -r -p '请输入用于关联样例操作的管理员 id: ' refweb_demo_admin
refweb_demo_batch="p911-260906"
refweb_demo_file="/var/lib/tj-refweb/demo-append-${refweb_demo_batch}.seed"
```

此批账号为 `DEMO-p911-260906-R001` 到 `DEMO-p911-260906-R030`，与原 `TEST-R...` 等账号区分。后续真的需要再加 30 个账号才换新批次，例如 `p911-260907`；重试同一批任务不要换批次。

只读预览：

```bash
sudo env DEMO_APPEND_OUTPUT="$refweb_demo_file" /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/demoAppend.js plan "--batch=$refweb_demo_batch" "--season-id=$refweb_demo_season" "--admin-id=$refweb_demo_admin"
```

应显示 `status: plan`、正确的数据库/赛季和新增数量，不创建账号或密码文件。输出若为 `skipped`，表示同批次账号已在，不要期待再次增加。

## 7. 正式追加一次

确认预览正确，执行独立的 APPEND 授权（只对这一条命令生效，不写入环境文件）：

```bash
sudo env DEMO_APPEND_CONFIRM=APPEND_referee_system DEMO_APPEND_ALLOW_PRODUCTION=true DEMO_APPEND_OUTPUT="$refweb_demo_file" /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/demoAppend.js append "--batch=$refweb_demo_batch" "--season-id=$refweb_demo_season" "--admin-id=$refweb_demo_admin"
```

生成每个密码都进行哈希，可能需要十几秒到一分钟，期间不要 Ctrl+C 或关闭终端。成功时打印 `status: appended`、新增数量和凭据文件路径；不打印密码。

如果报错：停止并保留报错，不运行旧 `demoSeed.js`；不要通过删除账号、历史、批次文件或更换批次来盲目重试。数据库提交结果不确定时先核对同批次账号与凭据文件。

## 8. 验证数量、审计并恢复服务

```bash
sudo mysql -e "USE referee_system; SELECT 'admin' AS item, COUNT(*) AS total FROM admin UNION ALL SELECT 'referee', COUNT(*) FROM referee UNION ALL SELECT 'team', COUNT(*) FROM team UNION ALL SELECT 'match_schedules', COUNT(*) FROM match_schedules UNION ALL SELECT 'seasons', COUNT(*) FROM seasons; SELECT id,season_code,season_name FROM seasons WHERE is_active=1;"
```

首次生成成功应为：管理员不变；裁判原数量 +30、队伍 +14、赛程 +31、赛季 +1，原启用赛季 ID 不变。如果本批已存在并跳过，所有数量不变。

```bash
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/audit.js
sudo -u refweb test -w /var/lib/tj-refweb/uploads/reports && echo 'uploads writable'
```

审计各项应为 0 问题，上传目录可写；不使用 777 权限。确认成功后：

```bash
sudo systemctl start tj-refweb
sudo systemctl status tj-refweb --no-pager -l
curl -fsS http://127.0.0.1:3000/health
curl -fsS http://127.0.0.1/health
```

服务为 active，两次健康检查返回数据库及迁移 ok。失败先看 `sudo journalctl -u tj-refweb -n 80 --no-pager`，不重置数据库。

建议生成成功后再执行一次 `scripts/backup.js`，并将新 `.seed` 凭据文件另存到私有存储：常规备份脚本只备份 SQL/上传图片，不会自动收集这份独立密码文件。

## 9. 查看测试账号和验收

```bash
sudo less /var/lib/tj-refweb/demo-append-p911-260906.seed
```

按 `q` 退出；不要把文件发送到公开群、Git 或截图展示整份密码。旧 `/var/lib/tj-refweb/demo-credentials.seed` 不受影响。

- 先用原管理员与一个原裁判账号登录，确认原密码、原比赛/报告/历史图片仍正常。
- 管理员裁判账号页搜索 `p911-260906`：应看到新增 30 个账号，可测试分页/CSV、预备国家级与足协是/否列。
- R001—R003：首次登录先改密，再进入比赛报告；R004—R025：可直接进行常规选派/报告测试。R024/R025 同名但学号不同，选派需确认是不同人。
- R026 待审核、R027 已驳回、R028 未注册且先改密、R029 已停用无法登录、R030 资格已退回可重新申请。只改这批测试账号，不重置真人账号。
- 赛季注册页当前赛季查看本批 26 通过/1待审核/1驳回/1退回，账号总数和可选派人数应分开；切换 `测试p911-260906` 查看历史样例。
- 按凭据文件 `schedule_assignments` 的真实比赛 ID 和场序找到场景，不照抄本地数据库 ID。非系统主裁只能管理员代填，监督始终是系统裁判。
- 双方已提交的样例可查看修订前 9000m / 修订后 9200m，仍为已提交锁定；主裁退回只开放主裁区，监督退回只开放监督区。报告开始后五岗继续锁定。
- 工作台会出现本批缺岗、停用和资格退回提示；处理前后观察计数。三类待核查每类 3 场，共新增 9 场，随日期变化或人工修复而变化。
- 选择本批第一支足协杯队查看两版名单，历史默认折叠；手机查看报告和提示。图片上传/替换/历史读取在本批专用报告上手动验证。
- 所有测试顺序会改变本批状态，以上数量是生成时的初始值。重复生成不会恢复初始值；需要全新一轮用新批次号，原批次仍保留。

当前 HTTP 演示只使用虚构账号和非敏感内容。阶段 12 的可信 HTTPS、备份恢复与监控仍需继续完成。此指南不自动部署、不清理原数据、不修改原管理员密码。
