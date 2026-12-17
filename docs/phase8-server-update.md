# 阶段 8 云端更新：保留原账号与全部业务数据

适用现有 Ubuntu 24.04 / MySQL 8 / Node.js 22 / Nginx 单机部署。阶段8已通过负责人本地验收；只有确认 Git 推送成功后才执行本指南。本文不会自动操作云服务器。

本次采用增量迁移，不新建数据库、不导入本地数据、不重置账号或密码。原裁判与管理员、赛季申请、队伍、名单、赛程、比赛报告和已上传图片均应保留。数据库增加报告历史表，并为存量报告保留升级基线；已有记录不伪造更早的提交人或版本。

## 0. 操作前注意

- 所有以下命令都在腾讯云的 **Ubuntu 服务器终端** 执行，以 `ubuntu` 登录；不是本地 VS Code / PowerShell，也不是 `mysql>` 提示符。
- 按编号逐块执行，确认结果正确后再继续；任一步报错就停止，不要把整篇一次性粘贴。
- 安排一个短暂维护时段，让测试者暂时不要保存或上传。只暂停 `tj-refweb` 后端，不停 MySQL，不关服务器。
- 现有代码目录 `/opt/tj-refweb`，服务名 `tj-refweb`，环境文件 `/etc/tj-refweb/backend.env`，上传目录 `/var/lib/tj-refweb/uploads`，前端发布目录 `/var/www/tj-refweb`。若实际不同，先核对，不套用目录。
- 不执行 `seed:demo`、`seed:demo:clear`、`demoSeed.js seed/clear`、`admin:bootstrap`、`DROP DATABASE` 或导入 `db/final_schema.sql`。不覆盖生产 `backend.env`、不复制本地 `.env` / `.seed` / 数据库备份到服务器数据库。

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
refweb_release_backup="/var/backups/tj-refweb/phase8-$(date +%Y%m%d-%H%M%S)"
sudo env BACKUP_DIR="$refweb_release_backup" /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/backup.js
```

必须看到“数据库与上传文件备份完成”。记录输出中的完整备份路径；若失败，不继续。脚本会在本次目录下建立 `refweb-时间/`，含 `database.sql`、完整 `uploads/` 和 `manifest.json`。

同一终端继续，保留旧网页和原环境文件副本：

```bash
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

本次预期49项通过、0失败。不要给单元测试加生产 `--env-file`；也不要在生产数据库上运行集成测试或生成样例。

先查看待执行迁移：

```bash
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/migrate.js status
```

若服务器已经完成阶段6/7，一般只有 `0011_report_revision_history` 待执行；如果停在更早阶段，会列出更多待执行版本。不要跳号或修改已执行迁移文件。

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

应显示迁移状态正常，版本到0011，27项审计的 `issue_count` 全为0。若发现问题，保持停服，先查明；不要通过删业务数据或删迁移记录让检查变绿。`orphan_upload_count` 如非0也需核查，不代表可以直接删图片，历史图片必须保留。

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

1. 将示例 IP `192.0.2.10` 换成自己的服务器地址。在你电脑的浏览器打开 `http://192.0.2.10/`、`http://192.0.2.10/admin-login`，用 `Ctrl+F5` 强制刷新，测试者也应刷新旧页面。
2. 使用原管理员账号和原裁判账号登录；密码不用改。原账号/赛季申请/队伍/赛程/报告/图片仍在。
3. 找一场云端已有的测试比赛：管理员修订主裁跑动数据，填写原因，保存后仍已提交且版本增加；历史可看修改前后内容。
4. 仅退回主裁区，原系统主裁可见原因并重提；监督区仍锁定，赛程和五个岗位不能改。再测试监督分区同样的流程。
5. 选非敏感测试图，验证图片修订、当前图片移除和历史原图读取；非系统主裁不能退回给无账号人员。
6. 两个管理员页面同时进入同一区修订，A先保存，B后保存应提示冲突而不是覆盖A。
7. 旧报告可能显示“升级基线”或“旧记录实际提交人未知”，这是保留已有证据，不是数据丢失；从本次升级起记录完整新操作历史。

原来的云端测试密码文件 `/var/lib/tj-refweb/demo-credentials.seed` 不会被更新或删除，仍可用 `sudo less /var/lib/tj-refweb/demo-credentials.seed` 查看；按 `q` 退出。文件是生成时的初始密码记录，若用户后来改过密码，以实际密码为准。此次本地71—74号验收比赛与 local67 账号不会自动上传到云端，不要照抄本地 ID。

用户旧页面写入若返回409，先刷新核对，不能绕过版本检查。公网验收通过后再通知大家恢复使用；你退出SSH/关闭云终端不会停止由systemd管理的网站。

## 遇错如何处理

- 备份、依赖、构建、迁移、审计有任一步失败就停在该步，保留完整报错（隐去密码和JWT）再排查。
- MySQL DDL不能保证整批迁移原子回滚。开始迁移后，不要直接切回旧代码、删除0011、伪造迁移记录或强制恢复旧库。
- 数据库/图片备份和旧前端/配置都在第3步目录。需要回退时先停止写入，根据实际执行到的步骤确定前向修复或配套恢复；直接恢复旧备份会丢失备份之后的新数据，必须另行确认。
- 保留至少这次发布备份和一份异机副本。历史图片以后可能不再出现在当前报告里，但仍受历史引用保护，不随意清理。
