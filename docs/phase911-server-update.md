# 阶段 9—11 云端更新：保留原账号与全部业务数据

适用现有 Ubuntu 24.04 / MySQL 8 / Node.js 22 / Nginx 单机部署。阶段 9—11 已通过负责人本地验收并获 Git 发布授权；确认推送成功、对应提交的 GitHub Actions 检查通过后再执行本指南。本文不会自动操作云服务器。

本次采用增量迁移，不新建数据库、不导入本地数据、不重置账号或密码。原裁判与管理员、赛季申请、队伍、名单、赛程、比赛报告和已上传图片均应保留。本轮新增迁移 `0012_login_security_events` 只创建登录保护和安全事件两张表，不更改旧账号、密码或业务记录。若服务器尚未完成阶段 8，还会按序补齐之前的待执行迁移。

## 0. 操作前注意

- 所有以下命令都在腾讯云的 **Ubuntu 服务器终端** 执行，以 `ubuntu` 登录；不是本地 VS Code / PowerShell，也不是 `mysql>` 提示符。
- 按编号逐块执行，确认结果正确后再继续；任一步报错就停止，不要把整篇一次性粘贴。
- 安排一个短暂维护时段，让测试者暂时不要保存或上传。只暂停 `tj-refweb` 后端，不停 MySQL，不关服务器。
- 现有代码目录 `/opt/tj-refweb`，服务名 `tj-refweb`，环境文件 `/etc/tj-refweb/backend.env`，上传目录 `/var/lib/tj-refweb/uploads`，前端发布目录 `/var/www/tj-refweb`。若实际不同，先核对，不套用目录。
- 不执行 `seed:demo`、`seed:demo:clear`、`demoSeed.js seed/clear`、`admin:bootstrap`、`DROP DATABASE` 或导入 `db/final_schema.sql`。不覆盖生产 `backend.env`、不复制本地 `.env` / `.seed` / 数据库备份到服务器数据库。

本次不需要重新创建测试账号或初始化管理员，不需要新增必填环境变量。已有账号沿用实际密码；管理员以后新建 / 重置裁判账号才会交付一次性展示的随机临时密码。阶段 11 的 CI 仅检查代码，不会连接或部署这台服务器。

## 1. 确认服务器现状

在云控制台登录这台服务器，进入终端：

```bash
cd /opt/tj-refweb
pwd
git status --short
git branch --show-current
git log -1 --oneline
```

`pwd` 应为 `/opt/tj-refweb`，分支应为 `main`。`git status --short` 正常没有输出；若有输出，先保留并反馈，不运行 `reset --hard`、强制覆盖或删除文件。记下当前提交号。

```bash
node -v
npm -v
sudo systemctl is-active mysql nginx tj-refweb
df -h /
```

正常三个服务均为 `active`，磁盘应有足够空间容纳数据库、图片和旧前端的额外备份。检查部署目录，不打印密码：

```bash
sudo systemctl show tj-refweb --property=WorkingDirectory --property=User
sudo grep -E '^(DB_NAME|UPLOAD_DIR|BACKUP_DIR)=' /etc/tj-refweb/backend.env
readlink -f /var/www/tj-refweb
```

预期用户 `refweb`、工作目录 `/opt/tj-refweb/backend`、数据库 `referee_system`、上传目录 `/var/lib/tj-refweb/uploads`、前端路径 `/var/www/tj-refweb`。如果不是这些值，先调整方案。不要发送完整环境文件或密码截图。

## 2. 暂停写入，记录数据数量

```bash
sudo systemctl stop tj-refweb
sudo systemctl is-active tj-refweb
```

应显示 `inactive`。这个检查在服务已停止时返回非零退出码是正常现象，不是停服失败。若仍是 active，不继续迁移。维护期间可能还能打开旧页面，但接口会暂时不可用/502。

```bash
sudo mysql -e "USE referee_system; SELECT 'admin' AS item, COUNT(*) AS total FROM admin UNION ALL SELECT 'referee', COUNT(*) FROM referee UNION ALL SELECT 'seasons', COUNT(*) FROM seasons UNION ALL SELECT 'team', COUNT(*) FROM team UNION ALL SELECT 'match_schedules', COUNT(*) FROM match_schedules UNION ALL SELECT 'match_reports', COUNT(*) FROM match_reports;"
```

保存这六个数量，后续再对比。这只是快速核对，不替代完整备份。

## 3. 备份现有数据库、图片和配置

**先备份，再拉取新版代码。** 以下临时变量只用于这次发布备份，不改服务器环境文件：

```bash
cd /opt/tj-refweb/backend
refweb_release_backup="/var/backups/tj-refweb/phase911-$(date +%Y%m%d-%H%M%S)"
sudo env BACKUP_DIR="$refweb_release_backup" /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/backup.js
```

必须看到“数据库与上传文件备份完成”。记录输出中的完整备份路径；若失败，不继续。脚本会在本次目录下建立 `refweb-时间/`，含 `database.sql`、完整 `uploads/` 和 `manifest.json`。

同一终端继续，保留旧网页和原环境文件副本：

```bash
: "${refweb_release_backup:?请先设置并确认本次备份目录}"
sudo cp -a /var/www/tj-refweb "$refweb_release_backup/frontend"
sudo cp -p /etc/tj-refweb/backend.env "$refweb_release_backup/backend.env"
sudo ls -lh "$refweb_release_backup"
sudo find "$refweb_release_backup" -maxdepth 2 -type f -name database.sql -printf '%p  %s bytes\n'
```

SQL 大小必须大于0，命令均成功。备份根目录由脚本限制为700权限，环境副本保留原权限；不要把这份含密码的备份放到 `/var/www`。建议另存一份到本机或私有存储。

如终端断开，临时变量会丢失，文件仍在；重新进入后先用 `sudo ls -lt /var/backups/tj-refweb` 找到并核对刚才的目录，不要盲目执行引用空变量的复制命令。

## 4. 拉取 Git 新版

```bash
cd /opt/tj-refweb
git pull --ff-only origin main
git log -1 --oneline
git status --short
```

提交号应与本轮助手确认推送的提交一致；若远端后来又更新，先核对，不部署未确认的新版本。`git status --short` 应无输出。

这是更新现有目录，不重新 `git clone`。如果 Git 要求密码或提示权限失败，先停止；此前配置的服务器部署密钥应继续使用，不要输入 GitHub 网页登录密码或改成包含令牌的 URL。

## 5. 安装后端依赖并增量迁移

```bash
cd /opt/tj-refweb/backend
npm ci --omit=dev
```

这里删除并重装的是 `node_modules` 依赖，不是数据库、上传文件或账号。安装失败就停止，不运行 `npm audit fix --force`。

可先执行不读取生产密钥的单元测试：

```bash
/usr/bin/node --test tests/*.test.js
```

本次预期 55 项通过、0 失败。不要给单元测试加生产 `--env-file`。服务器不要运行完整 `npm test`、`test:integration` 或 `test:e2e`，不安装 Chromium，不生成或清理样例；完整集成 / 浏览器测试由开发机与 CI 的隔离数据库承担。

先查看待执行迁移：

```bash
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/migrate.js status
```

若服务器已经完成阶段 8，一般只有 `0012_login_security_events` 待执行；如果停在更早阶段，会列出更多待执行版本。`up` 会按序只执行尚未应用的迁移，不重置原数据。不要跳号或修改已执行迁移文件。

```bash
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/migrate.js up
```

执行成功后，分别检查：

```bash
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/migrate.js check
```

```bash
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/audit.js
```

应显示迁移状态正常，版本到0012，27项审计的 `issue_count` 全为0。若发现问题，保持停服，先查明；不要通过删业务数据或删迁移记录让检查变绿。`orphan_upload_count` 如非0也需核查，不代表可以直接删图片，历史图片必须保留。

如果迁移提示 CREATE 权限不足，先停下核对数据库迁移用户权限；`sudo` 只提升 Linux 文件读取权限，不会自动改变环境文件里的 MySQL 用户。不要为了测试给网站运行账号授予全局建删库权限。新表的业务运行需要 SELECT / INSERT / UPDATE 权限，原有针对 `referee_system.*` 的授权通常已覆盖。

## 6. 重新构建并发布前端

```bash
cd /opt/tj-refweb/frontend
npm ci --include=dev
```

```bash
npm run build
```

看到构建成功后，再发布。先复制带哈希的资源、再替换入口，保留旧资源，不使用 `--delete`：

```bash
sudo install -d -o root -g root -m 0755 /var/www/tj-refweb/assets
sudo cp -a dist/assets/. /var/www/tj-refweb/assets/
sudo install -o root -g root -m 0644 dist/brand-logo.png /var/www/tj-refweb/brand-logo.png
sudo install -o root -g root -m 0644 dist/index.html /var/www/tj-refweb/index.html
```

只更新专用静态网页目录，不触碰数据库、上传文件、环境配置或系统服务文件。这次不用替换 Nginx/systemd 配置，也不用重启 MySQL。

## 7. 核对文件权限与数据，启动新版

仅对预先核实的上传目录恢复后端用户归属，避免备份准备目录等 root 操作造成权限不一致：

```bash
sudo chown -R refweb:refweb /var/lib/tj-refweb/uploads
sudo -u refweb test -w /var/lib/tj-refweb/uploads/reports && echo 'uploads writable'
```

应显示 `uploads writable`；不用777权限。环境文件继续沿用原文件，不替换DB_PASSWORD、JWT_SECRET或管理员密码。

在允许其他人继续操作前，重复第2步的数量查询，六个数量应一致：

```bash
sudo mysql -e "USE referee_system; SELECT 'admin' AS item, COUNT(*) AS total FROM admin UNION ALL SELECT 'referee', COUNT(*) FROM referee UNION ALL SELECT 'seasons', COUNT(*) FROM seasons UNION ALL SELECT 'team', COUNT(*) FROM team UNION ALL SELECT 'match_schedules', COUNT(*) FROM match_schedules UNION ALL SELECT 'match_reports', COUNT(*) FROM match_reports;"
```

然后启动：

```bash
sudo systemctl start tj-refweb
sudo systemctl status tj-refweb --no-pager -l
```

应显示 `active (running)`。继续检查后端与Nginx转发：

```bash
curl -fsS http://127.0.0.1:3000/health
```

```bash
curl -fsS http://127.0.0.1/health
```

两次都应返回：

```json
{"status":"ok","checks":{"database":"ok","migrations":"ok"}}
```

若失败，先查看日志，不反复初始化或重置数据库：

```bash
sudo journalctl -u tj-refweb -n 80 --no-pager
sudo nginx -t
```

## 8. 公网验收与恢复使用

1. 将示例 IP `192.0.2.10` 换成自己的服务器地址。在你电脑浏览器打开 `http://192.0.2.10/`、`http://192.0.2.10/admin-login`，用 `Ctrl+F5` 强制刷新，测试者也刷新旧页面。
2. 先用原管理员账号和原裁判账号登录，检查原账号、队伍、赛季注册、比赛、报告和历史图片。原密码继续有效；本轮不会批量重置旧账号。旧赛季比赛需在赛程列表选择对应旧赛季，默认只显示当前赛季不代表数据丢失。
3. 账号管理：试姓名 / 学号 / 状态搜索、分页、清空筛选和 CSV 导出。导出应是整个筛选结果，不仅当前页，也不能包含密码或令牌。
4. 赛季注册：切换历史赛季，按状态 / 级别 / 比赛类型筛选；导出已通过名单，对照页面总数与姓名。
5. 赛程管理：选择赛季与赛事类型，再测试日期、岗位来源、报告状态和分页；导出应保留系统 / 非系统裁判姓名与来源。详情返回列表目前保留赛季与赛事类型，其余新筛选的往返保留已列后续待办。
6. 工作台：检查主裁 / 监督待提交、已退回、管理员代填以及未来 7 天的选派待核查提示；点击后能进入对应赛程 / 报告。历史岗位不应被系统自动替换。
7. 仅新建一个专用测试裁判账号，保存创建时一次性显示的临时密码；用它登录应先要求改密，再进入正常页面。用此专用账号验证管理员重置、旧会话失效、停用后不能登录。**不要拿真实人员或唯一管理员账号做重置 / 停用 / 暴力登录测试。**
8. 若要验证“先建后派”，只新建一场未来 7 天内的专用空赛程，确认工作台提示待核查，再补齐五岗。队伍页检查历史批次默认折叠；手机宽度检查报告和提示框正常。
9. 在专用测试比赛上确认阶段 8 的报告已提交锁定、管理员修订、分区退回与历史图片仍正常，不为验证而改动真实历史报告。

新的登录保护是短时锁定且存入数据库；重启后端不会清零。若误输触发提示，按提示等待，勿反复猜密码或清空安全表。详细本地功能验收见 [阶段 9—11 验收指南](phase911-verification.md)，其中本地账号和比赛 ID 不适用于云端。

原来的云端测试密码文件 `/var/lib/tj-refweb/demo-credentials.seed` 不会被更新或删除，仍可用 `sudo less /var/lib/tj-refweb/demo-credentials.seed` 查看，按 `q` 退出。它是生成时的初始密码记录；如果本人已经改密或管理员重置，以新密码为准，不重新生成整批样例。

用户旧页面写入若返回409，先刷新核对，不能绕过版本检查。公网验收通过后再通知大家恢复使用；输入 `exit` 退出 SSH / 关闭云终端不会停止由 systemd 管理的网站。当前公网 HTTP 演示仍只用非敏感测试数据；可信 HTTPS、备份恢复与运行监控留在阶段 12。

## 遇错如何处理

- 备份、依赖、构建、迁移、审计有任一步失败就停在该步，保留完整报错（隐去密码和JWT）再排查。
- MySQL DDL不能保证整批迁移原子回滚。开始迁移后，不要直接切回旧代码、删除0012、伪造迁移记录或强制恢复旧库。
- 数据库/图片备份和旧前端/配置都在第3步目录。需要回退时先停止写入，根据实际执行到的步骤确定前向修复或配套恢复；直接恢复旧备份会丢失备份之后的新数据，必须另行确认。
- 保留至少这次发布备份和一份异机副本。历史图片以后可能不再出现在当前报告里，但仍受历史引用保护，不随意清理。
