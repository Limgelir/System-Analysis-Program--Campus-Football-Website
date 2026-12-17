# 阶段5、6：新服务器部署与运维

当前代码基线为 `1ab604cb88104a4b12ef19e18bd3ed83f73d3bda`，已推送且[完整CI通过](https://github.com/Limgelir/TJ-RefWeb/actions/runs/35369067628)。用户已购买香港服务器并确认是无其它业务的新空主机，授权推进阶段5、6。**尚未取得SSH连接信息，没有连接服务器、修改DNS、申请真实证书或发送外部告警**。不自动购买其它资源，不迁移旧服务器数据，不清空本地数据库。

面向首次上线的执行顺序、双方分工和验收记录见[上线执行清单](../docs/phase56-deployment-checklist.md)。本文提供对应技术步骤；服务器上的实际执行结果以清单记录为准。

## 入口和目录

以下域名及 `sites.example.json` 中的地址仅作示例。部署前请替换为自己管理的域名，并使用匹配的 DNS 记录与证书。

| 用途 | 计划入口 |
| --- | --- |
| 裁判、管理员 | `https://referee.example.org` |
| 裁判简写入口 | `https://ref.example.org`，308跳转主入口，保留路径和查询 |
| 球员、公开查询 | `https://player.example.org` |

三个 DNS A 记录指向同一个服务器公网 IPv4。域名根地址暂不托管，不能误认为 `example.org` 也已提供首页；无 IPv6 服务时不添加 AAAA。HTTPS证书覆盖全部三个域名。同源 `/api` 代理到回环3000，JWT仍各前端独立，别名跳转避免裁判登录状态分散。

采用 Ubuntu 24.04、Node 22（至少22.12，部署时安装仍受支持且最新修补的22.x）、MySQL 8、Nginx、Certbot、Restic。宿主机和网络实际性能仍需验证。

| 路径 | 用途/权限 |
| --- | --- |
| `/opt/tj-refweb` | 专用普通部署账号拥有的Git代码；root不运行npm安装脚本 |
| `/var/www/tj-refweb`、`/var/www/tj-player` | 两个静态目录，目录755/文件644，仅发布时修改 |
| `/etc/tj-refweb` | 默认 root:root、0700；启用按账号外观时为 root:refweb、0710，仅允许服务组穿过；环境文件、站点配置仍 root:root 0600，只有外观名单 root:refweb 0640，不放Git |
| `/var/lib/tj-refweb/uploads` | refweb:refweb、0700；仅由鉴权API读取 |
| `/var/lib/tj-refweb/acme` | 755，仅放公开的证书验证文件 |
| `/var/backups/tj-refweb` | root:root、0700；数据库、上传和部署配置配套备份 |
| `/var/lib/tj-refweb/ops` | root:root、0700；备份状态、告警去重状态 |
| `/var/log/tj-refweb` | root:root、0700；Nginx与systemd在降权前打开日志 |

固定目录便于审查权限。若将数据存到另一块磁盘，优先将其挂载到上述对应目录；更改路径时必须同步修改systemd授权、发布及备份脚本，不能只改环境变量。

## 1. 主机准备（有服务器后执行）

先确认主机无其它业务、Ubuntu版本、Node安装路径、SSH端口、磁盘挂载，以及部署提交的完整SHA。普通部署账号检出已验收的同一提交，目录为 `/opt/tj-refweb`。不要把本机 `.env`、`.seed`、上传资料或测试库复制过去。不要在生产主机运行 `npm test`、E2E或样例生成器。

安装所需系统工具（Node从可信安装源安装到 `/usr/bin/node`，不直接使用Ubuntu可能过旧的默认Node包）：

```bash
sudo apt-get update
sudo apt-get install -y git ca-certificates gnupg openssl nginx mysql-server mysql-client rsync curl certbot restic ufw logrotate
node --version
mysql --version
sudo bash /opt/tj-refweb/deploy/prepare-host.sh
```

准备脚本只创建目录、模板和unit，不初始化库、不启动网站、不调整防火墙。重复执行保留现有环境配置，但会更新本项目systemd模板，因此仅在约定发布窗口使用。

服务器安全组、UFW放行80/443；SSH只放行管理员来源，先确认实际SSH端口和另一个有效会话，再启用防火墙，避免锁住自己。**3000、3306、8080不向公网开放**。MySQL的 `bind-address` 使用127.0.0.1；另检查MySQL X协议33060无公网入口。仅使用IPv4时不要配置未验证的AAAA记录。

`deploy/mysql.cnf`提供回环监听、utf8mb4、UTC+8与适合4GB内存起步的512MB缓冲池模板；人工核对后安装到MySQL配置目录，先用 `mysqld --validate-config` 检查再重启。它不由准备脚本自动覆盖。后端模板同时指定 `TZ=Asia/Shanghai`，业务日期逻辑仍沿用现有显式中国标准时间处理。

编辑 `/etc/tj-refweb/backend.env`：专用数据库账号、随机数据库密码、随机JWT密钥、默认回环监听、绝对上传/备份目录、空CORS。JWT可用 `openssl rand -hex 32` 本机生成并直接填入私有文件，不发聊天。`ops.env` 的异机存储、告警地址稍后填写。`sites.json`含三个计划域名，可以统一修改。

生产模板按校园出口预留每IP每15分钟12000次API请求、120次失败登录、每小时1000次注册（球员/裁判注册限流器分开）。已有账号/IP组合与账号级失败锁定仍保持原规则。这是初始配置，不是并发能力承诺，跨网压测后再收紧或调整。

## 2. 先安装依赖，再初始化独立空库和管理员

在运行任何需要数据库驱动的Node脚本前，先由普通部署账号安装锁文件依赖并构建两端。不能跳过这一步，也不要用root运行npm安装脚本：

```bash
cd /opt/tj-refweb
node deploy/buildProduction.js --install
```

此步骤不连接业务库，完成后保留 `.cache/production-build.json`，后续发布会核对其中的提交和产物。若后续未更改提交或源码，无需重复构建。

通过服务器本机MySQL管理员会话创建 `tj_refweb`（utf8mb4/utf8mb4_unicode_ci）和专用 `refweb_app@127.0.0.1`，仅授予该库权限，不授予全局权限。不要使用root作为网站账号。确认专用账号能通过127.0.0.1连接；已有同名库时先检查，不自动删除重建。

下面脚本会校验库为空，去掉初始化SQL中的固定库名，执行全部迁移到0019。非空库直接拒绝。初始化失败后若留下部分表，保留现场排查，不能用清库强行重跑。

```bash
cd /opt/tj-refweb
sudo env INIT_CONFIRM=INIT_EMPTY_tj_refweb INIT_DB_SOCKET=/var/run/mysqld/mysqld.sock node --env-file=/etc/tj-refweb/backend.env backend/scripts/initDatabase.js
sudo node --env-file=/etc/tj-refweb/backend.env backend/scripts/migrate.js check
sudo node --env-file=/etc/tj-refweb/backend.env backend/scripts/audit.js
```

使用 `sudoedit /etc/tj-refweb/bootstrap.env` 暂存 `ADMIN_BOOTSTRAP_USERNAME` 和 `ADMIN_BOOTSTRAP_PASSWORD`（至少12位且至少三类字符），设置文件0600。密码不要作为命令行参数或写在仓库中。

```bash
sudo node --env-file=/etc/tj-refweb/backend.env --env-file=/etc/tj-refweb/bootstrap.env backend/scripts/bootstrapAdmin.js
sudo rm -- /etc/tj-refweb/bootstrap.env
```

管理员引导脚本也能重置管理员，后续升级不重复执行。首次备份前清除临时密码文件。

`INIT_DB_SOCKET` 仅允许 Linux root 显式使用本机 MySQL socket 完成首次建表。Ubuntu 开启 binlog 时，普通应用账户可能无法创建触发器；该方式无需全局启用 `log_bin_trust_function_creators`，也不向网站账户授予 SUPER。初始化生成的触发器仍以本库应用账户为 DEFINER 执行。日常服务和后续迁移继续使用专用账户。

## 3. DNS和HTTPS

在DNSPod添加 `referee`、`ref`、`player` 三个A记录，值是新服务器实际IP；确认实名认证状态与解析生效。主机尚未确认时不要填写猜测的IP。

核对 `/etc/nginx/sites-enabled`。首次安装的默认站点与旧双端口站点必须退出启用列表；脚本不会替你删除可能属于其它业务的配置。只启用本项目生成的一份域名配置。

```bash
cd /opt/tj-refweb
sudo bash deploy/configure-https.sh bootstrap
# 检查三个域名在公网都能访问 /.well-known/acme-challenge/ 下的测试文件。
# 其它HTTP请求此时返回503，不开放密码登录。
sudo env CERTBOT_EMAIL=替换为你的真实通知邮箱 bash deploy/configure-https.sh certificate
sudo bash deploy/configure-https.sh activate
sudo bash deploy/configure-https.sh renew-test
sudo systemctl list-timers certbot.timer
```

`certificate`只通过webroot签发，不让Certbot改写Nginx；`activate`先做 `nginx -t` 再reload，失败恢复原配置。默认申请名 `tj-refweb`，证书路径见sites.json。续期成功hook先检验Nginx再reload；`renew-test`用ACME测试环境演练续期及hook。[Certbot官方说明](https://eff-certbot.readthedocs.io/en/stable/using.html)

启用后HTTP使用固定域名308跳转；未知Host/SNI拒绝；HSTS先使用一天、不启用includeSubDomains或preload，避免影响还未部署的其它子域名。正式运行后可另评估延长期限。

## 4. 构建和发布

普通部署账号执行：

```bash
cd /opt/tj-refweb
node deploy/buildProduction.js --install
```

脚本用锁文件安装依赖，强制两个前端的API基址为空，检查构建资源无本机API地址，记录Git SHA、源码是否干净及产物校验清单。本地未提交版本可以构建验证，但发布检查会拒绝它。

root执行以下发布命令，完整SHA换为已审核、CI通过的实际提交：

```bash
sudo bash deploy/release.sh 替换为完整40位提交SHA
```

发布前校验目标提交、干净工作区、生产配置和产物清单；持有与备份共用的维护锁，停后端、先备份、迁移/检查/审计、发布两套静态文件、启动并执行HTTPS冒烟。首次发布也备份。**任何迁移失败保持现场，不自动恢复旧代码或删迁移记录。** 所有脚本仍需在目标Ubuntu执行首次验收。

后续升级时先在旧提交上停止备份timer与后端、留一份旧版本配套备份，再由普通部署账号检出新提交、构建，最后运行发布脚本；成功后恢复timer。不要一边服务运行一边 `git pull` 或 `npm ci`。备份的 `deployment/config/release.json`记录上一次成功部署SHA；根manifest的revision是执行备份工具的代码SHA，两者可能不同。

Git迁移历史检查等仓库操作也应由目录所属部署账号执行，例如 `sudo -u tj-deploy env MIGRATION_BASE_REF=旧提交完整SHA node backend/scripts/checkMigrationHistory.js`。维护脚本以root读取仓库状态时先设置 `export GIT_OPTIONAL_LOCKS=0`，避免 `git status` 在严格umask下刷新索引为root专属文件，导致后续普通账号构建失败；不要通过全局关闭Git目录所有者检查解决。

## 5. 定时备份和异机保留

本次已选定个人 Windows PC 方案：`OFFSITE_BACKUP=pc-pull`，服务器03:30备份，PC登录后及每小时将最新完整备份拉入 `D:\RefWebBackups` 的加密仓库，48小时未同步告警。安装、任务与恢复详见 [PC备份手册](PC-BACKUP.md)。下方 `restic` 模式是另一种服务器主动推送方案；两者选一，不要同时配置。

用户已确认每天**中国标准时间03:30短暂停服**。本机数据库导出、完整上传和部署配置复制/校验在停服区间完成；最多等待10分钟，失败也尝试恢复服务。若进程被systemd中断，ExecStopPost按本次resume标记恢复，原本就停服的站点不会被备份任务意外启动。健康探测识别这一短维护窗口，超过窗口或备份失败仍告警。

每份v2备份含SQL、uploads、两个静态目录、私有配置、迁移版本和逐文件SHA-256；发布为完整目录前先校验。配置中包含密钥，整个备份只能root读取，不能放网站目录或公开对象存储。校验能发现意外损坏，不能替代独立可信的防篡改存证。

默认本机保留7天、至少两份校验有效的备份，只清理本脚本生成的受管目录；未知、老v1或损坏备份保留人工排查。清理不会删除在线上传材料。磁盘使用达到80%告警，实际空间要覆盖完整文件的多份副本。

异机存储未选定前 `OFFSITE_BACKUP=disabled`，仍可本机备份，但不能将其视为灾备完成。选定私有S3兼容存储或另一台机器后，配置RESTIC_REPOSITORY、独立密码文件和必要凭据，再改成 `restic`。密码另外保存到可信密码管理器，不能只有服务器上的一份。

```bash
sudo node --env-file=/etc/tj-refweb/ops.env deploy/restic.js init
sudo systemctl start tj-refweb-backup.service
sudo systemctl status tj-refweb-backup.service
sudo node --env-file=/etc/tj-refweb/ops.env deploy/restic.js snapshots
sudo node --env-file=/etc/tj-refweb/ops.env deploy/restic.js check
sudo systemctl enable --now tj-refweb-backup.timer
```

Restic在网站恢复后加密传输，默认限速200KiB/s；正常业务流量仍与它共享公网带宽。远端按本项目tag/host保留30个日备份和8个周备份，失败时不清理本机旧备份。整轮任务最多6小时；大数据量需结合主机带宽与备份窗口调整。上线前实际确认仓库保留策略与空间成本。[Restic保留规则](https://restic.readthedocs.io/en/stable/060_forget.html)

## 6. 恢复演练和回退

先运行 `node backend/scripts/backupMaintenance.js verify 备份绝对路径`，确认v2清单完整。v1历史备份不自动恢复或删除，另行人工核查。

异机恢复先用 `deploy/restic.js snapshots`确定具体快照ID，然后恢复到一个不存在的独立目录：

```bash
sudo node --env-file=/etc/tj-refweb/ops.env deploy/restic.js restore 快照ID /var/lib/tj-refweb/restore-download-日期
```

从解包目录找到含manifest的那份配套备份。另建一个空库（例如 `tj_refweb_restore_日期`），临时授予恢复账号该库权限。创建私有 `/etc/tj-refweb/restore.env`，仅填写以下覆盖值：

```dotenv
RESTORE_DB_NAME=tj_refweb_restore_日期
RESTORE_UPLOAD_DIR=/var/lib/tj-refweb/restore-日期/uploads
RESTORE_CONFIRM=RESTORE_tj_refweb_restore_日期
RESTORE_DB_SOCKET=/var/run/mysqld/mysqld.sock
```

实际库名只能用字母、数字、下划线；上面的“日期”换成数字。父目录可准备好，但最终uploads目录必须不存在。当前DB_NAME/UPLOAD_DIR仍指向正在使用的业务库/目录，让脚本知道哪些目标禁止覆盖。

Ubuntu 的隔离恢复使用 `RESTORE_DB_SOCKET` 让本机root导入含触发器的备份，仍严格拒绝业务库、源库和已有目标。恢复过程不修改 MySQL 全局安全设置；私有恢复配置不要用于启动网站。

```bash
sudo node --env-file=/etc/tj-refweb/backend.env --env-file=/etc/tj-refweb/restore.env backend/scripts/restoreBackup.js 备份绝对路径
```

脚本拒绝源库、当前业务库、非空目标库、已存在/重叠上传目录、损坏清单及无停写保证的备份。不会切换生产配置，不会自动恢复密钥、Nginx配置或管理员密码。中途失败可能留下部分隔离数据，保留排查，不覆盖重跑。

用另一份私有环境文件将DB_NAME和UPLOAD_DIR指向恢复副本，运行 `migrate.js check`、`audit.js`，再在受控测试入口检查登录、审核历史、名单、岗位快照、报告及图片、报名/撤回历史、已清理材料状态。以源备份对应提交运行，不能随便用更旧的代码读取新库。

真正回退前停止写入、记录新产生数据，确认恢复点后再切换数据库与配套上传/静态产物/配置；恢复目录所有权与systemd授权须同步修正。不要仅切Git分支。回退属于实际服务器操作，本轮没有执行或授权自动实施。

## 7. 日志和监控

- `access.log`：Nginx JSON日志，只保留站点、方法、状态、耗时、字节数和请求ID，不记录URI/查询、Referer、Cookie、Authorization或正文。边缘日志格式依据[Nginx官方说明](https://nginx.org/en/docs/http/ngx_http_log_module.html)。
- `application.log`：后端请求（channel=request）与操作结果（channel=operation）；操作包含已认证角色/数字ID和数字目标ID，路由使用模板，不记录姓名、学号、密码、JWT、上传材料。
- `error.log`：脱敏错误码和请求ID；预期4xx不记录异常堆栈。Nginx原生错误日志仅crit级别，仍作为私有诊断文件处理，不对用户开放。
- `backup.log`、`monitor.log`：备份周期与健康检查；logrotate按日轮转，保留14份并压缩。copytruncate存在极短运行日志丢失窗口，不能替代数据库业务历史。

业务历史继续由原事务表维护：security_events记录登录/账号操作；referee_season_registration_events和player_registration_events记录资格审核；referee_match_signup_events记录报名/撤回；report_actor_events及report_section_history记录代填/退回/修订与图片快照。选派和上传的请求结果由新operation日志关联，实际数据仍在对应业务表；这不是新的永久全字段选派版本系统，也不具备防DB管理员篡改能力。

监控每5分钟复用 `/health/live` 和 `/health`，检查两站HTTPS、三个域名的证书、磁盘、本机/异机备份状态；证书不足21天、备份超过30小时触发告警。告警去重，持续故障每6小时提醒，恢复时通知，发送失败下次重试。

`ALERT_WEBHOOK_URL`需要一个HTTPS接收端，接受通用JSON `{source,time,status,checks}`，以HTTP 2xx确认接收。不要直接填企业微信/钉钉地址并假定协议兼容。未设置接收人时只写本地故障记录，并明确报告“未配置”，不能标记告警验收完成。接入与发送真实测试消息需在用户确定渠道后进行。

本次使用 `ALERT_TRANSPORT=smtp`：在私有 `ops.env` 设置 `SMTP_HOST=smtp.qq.com`、`SMTP_PORT=465`、`SMTP_USER`、`SMTP_FROM` 和 `ALERT_EMAIL_TO`。SMTP授权码只保存在 `SMTP_PASSWORD_FILE` 指向的 root:root 0600 文件中，不能使用QQ登录密码或写入命令行。只支持TLS465或强制STARTTLS587，验证服务器证书。运行 `sudo node --env-file=/etc/tj-refweb/ops.env deploy/testAlert.js --send` 后人工核对收到测试邮件；告警仅包含检查代码与时间。PC备份按源备份时间和确认时间同时检查48小时，重复确认旧快照不能掩盖漏备份。

```bash
sudo systemctl start tj-refweb-monitor.service
sudo systemctl status tj-refweb-monitor.service
sudo systemctl enable --now tj-refweb-monitor.timer
```

上线前亲自验证一次故障到达和恢复通知，并从独立网络设置外部HTTPS探测。单机脚本不能在整机断电、全机网络故障时发出告警，外部监控接入仍为待办。

## 8. 上线验收门槛

1. 确认最终提交CI、0019、空库初始化与管理员安全设置；无本地测试账号/资料。
2. 三个DNS记录和证书覆盖正确，HTTP/别名跳转正常；两端刷新、登录、私有文件读取正常。
3. 从校园网及手机流量走通裁判注册/审核/报名/选派/报告，球员注册/学籍/建队/名单/公开结果；旧待定赛程展示正确。
4. 同一校园出口多账号注册和登录无异常429；实际压测核对CPU、内存、数据库和带宽。
5. 重启后MySQL、Nginx、后端和定时器恢复；3000/3306/33060不公开；证书续期dry-run通过。
6. 本机备份完整，异机加密备份可读，在独立库和目录恢复成功；备份失败不使网站永久停服。
7. 磁盘/数据库/服务/证书/备份的故障告警能到达指定接收人，外部探测能发现整机故障。

这些全部有实际运行记录后，才能勾选阶段5、6整体完成。本地测试范围和复验方式见[本轮验收记录](../docs/phase56-preparation-verification.md)。
