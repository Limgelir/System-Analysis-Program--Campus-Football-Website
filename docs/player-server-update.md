# 球员系统服务器更新与追加测试数据（保留旧裁判账号）

> 历史升级指南：2026-09-18已改为新服务器空库部署，旧服务器数据不迁移。本文保留作历史参考，不适用于当前部署；最新方案见[阶段4发布与回退准备](phase4-release-readiness.md)、[TODO](../TODO.md)。

已核对服务器：旧提交 `d045d69`；代码 `/opt/tj-refweb`；服务 `tj-refweb`、用户 `refweb`；数据库 `referee_system`；环境文件 `/etc/tj-refweb/backend.env`；上传 `/var/lib/tj-refweb/uploads`；备份 `/var/backups/tj-refweb`。原 Nginx 启用链接指向 `/etc/nginx/sites-available/tj-refweb`，80和回环3000正在监听，8080空闲。

目标版本：`60f3d5f8bcb61f769a26762f1d5923bdb389784c`，其 [GitHub完整检查已通过](https://github.com/Limgelir/TJ-RefWeb/actions/runs/34433193206)。本文件是操作指南，尚未在服务器执行。按编号逐块在 **Ubuntu服务器终端** 执行，不是在本机PowerShell或 `mysql>` 中；任一步报错就停止并保留输出。

保留原裁判/管理员账号和密码、赛季、球队、赛程、报告及图片。升级采用0013—0017增量迁移；这五份迁移不更新裁判和管理员账号表。仅使用 `playerDemo.js plan/append` 追加虚构样例；不运行 `seed:demo`、`seed:demo:clear`、`admin:bootstrap`，不导入 `final_schema.sql`，不覆盖生产环境文件，不执行清库或Git强制重置。

## 1. 维护前检查

```bash
cd /opt/tj-refweb
git status --short
git log -1 --oneline
/usr/bin/node -v
npm -v
sudo systemctl is-active mysql nginx tj-refweb
sudo nginx -t
df -h /
```

应无未提交改动；Node应为22.12或更新的22版本；三个服务正常；Nginx检查通过；磁盘可容纳SQL、上传文件、旧静态文件和依赖的额外副本。其他Node主版本先核对。安排维护时间，暂时不让用户保存、上传或改密码。

## 2. 停止后端写入并完整备份

```bash
sudo systemctl stop tj-refweb
sudo systemctl is-active tj-refweb
```

应显示 `inactive`；此检查在停止状态返回非零属正常。MySQL和Nginx保持运行。维护期间接口暂时502属预期。

```bash
cd /opt/tj-refweb/backend
refweb_release_backup="/var/backups/tj-refweb/player-$(date +%Y%m%d-%H%M%S)"
sudo env BACKUP_DIR="$refweb_release_backup" /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/backup.js
```

必须看到“数据库与上传文件备份完成”。同一终端继续：

```bash
: "${refweb_release_backup:?请先设置并确认本次备份目录}"
sudo cp -a /var/www/tj-refweb/. "$refweb_release_backup/frontend"
sudo cp -a /etc/nginx "$refweb_release_backup/nginx"
sudo cp -p /etc/tj-refweb/backend.env "$refweb_release_backup/backend.env"
git rev-parse HEAD | sudo tee "$refweb_release_backup/previous-commit.txt" >/dev/null
sudo find "$refweb_release_backup" -maxdepth 2 -name database.sql -printf '%p  %s bytes\n'
sudo ls -lh "$refweb_release_backup"
```

记录完整备份路径。SQL应非空，其旁有 `manifest.json` 和完整 `uploads/`。备份根目录700，含密码的环境副本保持私有；另存一份到私有存储。终端断开后变量会丢失，重新设置为已核对的实际路径后才能继续引用。

## 3. 保存旧账号核对基线

下面小脚本只读数据库，为每个旧账号的ID、登录名、姓名、密码哈希生成摘要，不输出密码或密码哈希。脚本和基线只放私有备份目录，不进入网站或Git。

```bash
: "${refweb_release_backup:?备份目录未设置}"
sudo tee "$refweb_release_backup/account-guard.cjs" >/dev/null <<'NODE'
const fs = require('node:fs');
const crypto = require('node:crypto');
const pool = require('/opt/tj-refweb/backend/db');
const [mode, file] = process.argv.slice(2);
(async () => {
  if (!['capture', 'check'].includes(mode) || !file) throw Error('参数不正确');
  const current = {};
  const queries = {
    referee: 'SELECT id,student_id,name,password_hash FROM referee ORDER BY id',
    admin: 'SELECT id,username,password_hash FROM admin ORDER BY id'
  };
  for (const [table, sql] of Object.entries(queries)) {
    const [rows] = await pool.query(sql);
    current[table] = Object.fromEntries(rows.map(row => [row.id,
      crypto.createHash('sha256').update(JSON.stringify(row)).digest('hex')]));
  }
  if (mode === 'capture') {
    fs.writeFileSync(file, JSON.stringify(current), {flag: 'wx', mode: 0o600});
    console.log('已保存旧账号摘要基线');
  } else {
    const before = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const table of Object.keys(queries)) {
      for (const [id, digest] of Object.entries(before[table])) {
        if (current[table][id] !== digest) throw Error(table + ' 原账号发生变化或缺失，ID=' + id);
      }
      console.log(table + ' 原账号全部一致；旧数量=' + Object.keys(before[table]).length +
        '，当前数量=' + Object.keys(current[table]).length);
    }
  }
})().catch(e => {console.error(e.message); process.exitCode = 1;}).finally(() => pool.end());
NODE
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env "$refweb_release_backup/account-guard.cjs" capture "$refweb_release_backup/accounts-before.json"
```

必须成功。后续始终使用这份基线；检查失败不要重新capture覆盖证据。

## 4. 拉取已通过检查的代码

```bash
cd /opt/tj-refweb
git pull --ff-only origin main
git log -1 --oneline
git status --short
git rev-parse HEAD
```

应为 `60f3d5f8bcb61f769a26762f1d5923bdb389784c`，工作区干净。如果远端有更新、发生冲突或Git认证失败，先核对，不强制覆盖。沿用原服务器Git认证方式。

## 5. 安装依赖并增量迁移

```bash
cd /opt/tj-refweb/backend
npm ci --omit=dev
```

```bash
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/migrate.js status
```

通常0013—0017为pending。若更早版本尚未执行，先核对实际旧库状态。然后分别执行：

```bash
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/migrate.js up
```

```bash
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/migrate.js check
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/audit.js
```

应到0017且全部applied，40项审计 `issue_count` 均为0，上传引用无缺失。孤立文件需核对，不直接删除。MySQL权限不足时先停下；sudo不会改变环境文件中的数据库用户。服务器不运行完整 `npm test`、集成测试或E2E；这些已经在GitHub隔离环境通过。

再次核对旧账号：

```bash
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env "$refweb_release_backup/account-guard.cjs" check "$refweb_release_backup/accounts-before.json"
```

旧账号应全部一致，两个表数量均不增加。数据库只是新增球员系统结构和历史结果回填；原账号沿用原密码。

## 6. 构建、发布两个前端

```bash
cd /opt/tj-refweb/frontend
npm ci --include=dev
VITE_API_BASE_URL='' npm run build
```

```bash
cd /opt/tj-refweb/player-frontend
npm ci --include=dev
VITE_API_BASE_URL='' npm run build
```

两次都成功后再发布，先资源后入口，保留旧哈希资源：

```bash
cd /opt/tj-refweb
sudo install -d -o root -g root -m 0755 /var/www/tj-refweb/assets /var/www/tj-player/assets
sudo cp -a frontend/dist/assets/. /var/www/tj-refweb/assets/
sudo install -o root -g root -m 0644 frontend/dist/brand-logo.png /var/www/tj-refweb/brand-logo.png
sudo install -o root -g root -m 0644 frontend/dist/index.html /var/www/tj-refweb/index.html
sudo cp -a player-frontend/dist/assets/. /var/www/tj-player/assets/
sudo install -o root -g root -m 0644 player-frontend/dist/brand-logo.png /var/www/tj-player/brand-logo.png
sudo install -o root -g root -m 0644 player-frontend/dist/index.html /var/www/tj-player/index.html
# 学院选择与截图示例版本同时发布此新增静态文件
sudo install -o root -g root -m 0644 'player-frontend/dist/学籍信息截图示例.png' '/var/www/tj-player/学籍信息截图示例.png'
```

## 7. 更新已确认的原站Nginx配置

原链接已确认，直接替换其目标文件，继续用同一启用链接；不要额外再启用一份80默认站点。

```bash
cd /opt/tj-refweb
sudo install -o root -g root -m 0644 deploy/nginx/tj-refweb-dual-http.conf /etc/nginx/sites-available/tj-refweb
sudo nginx -t
```

只有看到 `syntax is ok` 和 `test is successful`，才执行：

```bash
sudo systemctl reload nginx
sudo ss -lntp | grep -E ':(80|8080)\b'
```

80、8080应由Nginx监听。若检查失败，别reload；原已加载配置仍在，保留错误核对。此模板按已确认的IPv4公网端口方案配置。

## 8. 启动新版并验证旧账号

```bash
sudo install -d -o refweb -g refweb -m 0700 /var/lib/tj-refweb/uploads/player-academic
sudo -u refweb test -w /var/lib/tj-refweb/uploads/reports && echo 'reports writable'
sudo -u refweb test -w /var/lib/tj-refweb/uploads/player-academic && echo 'academic writable'
sudo systemctl start tj-refweb
sudo systemctl status tj-refweb --no-pager -l
```

```bash
curl -fsS http://127.0.0.1:3000/health
curl -fsS http://127.0.0.1/health
curl -fsS http://127.0.0.1:8080/health
```

三次应返回 `status: ok`，database/migrations均ok。浏览器强制刷新原网址，先用一个原管理员和原裁判的真实现有密码登录；查看原赛季、赛程、报告与旧图片。生成样例前先确认这一关。

## 9. 腾讯云与Ubuntu放行8080

腾讯云CVM控制台 → 本实例 → 已绑定安全组 → 入站规则 → 添加规则：类型自定义，来源 `0.0.0.0/0`，协议端口 `TCP:8080`，策略允许，备注“球员端HTTP测试”。这是供手机及测试者公网访问的IPv4入口；只向固定测试IP开放时可填对应IP/CIDR。保留原80和SSH规则，不开放3000/3306。步骤依据 [腾讯云添加安全组规则](https://cloud.tencent.com/document/product/213/112614//)。

Ubuntu先检查：

```bash
sudo ufw status verbose
```

若active，再执行下面两行；若inactive，跳过，不为本次测试启用整套防火墙：

```bash
sudo ufw allow 8080/tcp comment 'TJ player HTTP test'
sudo ufw status
```

电脑/手机浏览器打开原公网IP：原站 `http://原IP/admin-login`，裁判 `http://原IP/referee-login`，球员 `http://原IP:8080/login`，公开页 `http://原IP:8080/public`。替换“原IP”为你现在访问旧站的IP；不用本机5180/5181。手机可用移动网络验证公网，而不只测服务器自身curl。

## 10. 服务器生成24人测试样例

确认旧账号正常后，短暂再次停止后端；沿用前面备份及账号基线，期间不进行其他写入：

```bash
sudo systemctl stop tj-refweb
cd /opt/tj-refweb/backend
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env -e 'const p=require("./db");p.query("SELECT id,username FROM admin ORDER BY id").then(([r])=>console.table(r)).catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>p.end())'
```

输入上面查到的管理员ID（仅用于关联合成历史，不创建/重置管理员）：

```bash
read -r -p '请输入用于关联样例的管理员数字ID: ' refweb_demo_admin
refweb_demo_batch='srv-p67-01'
refweb_demo_size='small'
refweb_demo_file="/var/lib/tj-refweb/demo-private/${refweb_demo_batch}.seed"
sudo install -d -o refweb -g refweb -m 0700 /var/lib/tj-refweb/demo-private
```

用一次性systemd任务读取现有环境文件，并以网站用户refweb执行；避免root生成600权限图片后网站用户读不到。使用 `--wait --pipe --collect` 等待结果并清理临时任务，不会增加常驻服务。原理见 [systemd官方说明](https://github.com/systemd/systemd/blob/v255/man/systemd-run.xml)。

只读预览（不追加数据）：

```bash
sudo systemd-run --wait --pipe --collect \
  -p User=refweb -p Group=refweb -p UMask=0077 \
  -p WorkingDirectory=/opt/tj-refweb/backend \
  -p EnvironmentFile=/etc/tj-refweb/backend.env \
  --setenv="PLAYER_DEMO_OUTPUT=$refweb_demo_file" \
  /usr/bin/node scripts/playerDemo.js plan \
  "--batch=$refweb_demo_batch" "--size=$refweb_demo_size" "--admin-id=$refweb_demo_admin"
```

输出应为 `status: plan`、数据库 `referee_system`、24球员/5裁判/6正式队/3其他申请/3比赛/1未启用赛季。正确后正式追加：

```bash
sudo systemd-run --wait --pipe --collect \
  -p User=refweb -p Group=refweb -p UMask=0077 \
  -p WorkingDirectory=/opt/tj-refweb/backend \
  -p EnvironmentFile=/etc/tj-refweb/backend.env \
  --setenv=PLAYER_DEMO_CONFIRM=APPEND_referee_system \
  --setenv=PLAYER_DEMO_ALLOW_PRODUCTION=true \
  --setenv="PLAYER_DEMO_OUTPUT=$refweb_demo_file" \
  /usr/bin/node scripts/playerDemo.js append \
  "--batch=$refweb_demo_batch" "--size=$refweb_demo_size" "--admin-id=$refweb_demo_admin"
```

等待完成，不中途关终端；应 `status: appended`。记下返回的赛季、球队、申请和比赛ID，云端ID与本机11/61/79不同。若skipped表示同批次已经存在，不重置状态/密码；若失败或提交结果不确定，保留输出和文件先核对，不删数据、不换批次盲重试。

## 11. 检查样例和旧账号，重新启动

```bash
cd /opt/tj-refweb/backend
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env scripts/audit.js
sudo /usr/bin/node --env-file=/etc/tj-refweb/backend.env "$refweb_release_backup/account-guard.cjs" check "$refweb_release_backup/accounts-before.json"
sudo stat -c '%U %G %a %n' "$refweb_demo_file"
```

旧账号应全部一致；裁判数量比最初多5，管理员数量不变；凭据所有者refweb、权限600。审计无异常后：

```bash
sudo systemctl start tj-refweb
curl -fsS http://127.0.0.1/health
curl -fsS http://127.0.0.1:8080/health
```

在自己终端查看私有凭据文件（含初始密码，不发到群聊或公开页面）：

```bash
sudo less "$refweb_demo_file"
```

按q退出。文件JSON中的players/referees含新账号密码，teams/applications/matches含云端实际ID。旧账号继续用原密码，不在新文件里。

生成的赛季“球员测试-srv-p67-01”默认未启用。先在公开页选择它查看；需要注册/审核/名单修改时，由管理员启用此赛季。账号尾号001是非参赛负责人，002是首队队长（初始进球3），003是外援+运训双标记普通球员；020待审、021退回、022撤销、023撤回、024未申请。R1是系统主裁样例，公开1:0而内部退回草稿0:0；正式重提后才公开0:0，002进球降为2。

原裁判账号仍能登录；启用测试赛季不会自动把原赛季资格复制过来。若让旧裁判参加新测试赛季，需要在网站完成该赛季注册审核。只有一个启用赛季，所以切换会影响原站当前赛季视图；原赛季与历史不删除，测试完可切回。暂时停测用停用，不要点击不可逆的“结束赛季并清理截图”。

## 12. 如需500人样例

24人验收通过后再生成第二个独立批次。重新进入维护时间并执行配套备份，设置全新批次如 `srv-p67-500` 和 `refweb_demo_size='large'`，更新 `refweb_demo_file`，重复第10—11步。会追加500球员、5裁判、48队、3其他申请、3比赛、1未启用赛季；原24人批次仍保留。不能用原批次名改规模；不能把它当作清理或重置工具。

## 出错时如何定位

```bash
sudo systemctl status tj-refweb --no-pager -l
sudo journalctl -u tj-refweb -n 80 --no-pager
sudo nginx -t
sudo ss -lntp | grep -E ':(80|8080|3000)\b'
```

- 服务器本地8080健康检查成功、公网打不开：检查绑定的安全组、规则优先级及UFW是否允许8080。
- 80/8080均502：检查后端服务、迁移状态和3000健康检查。
- 图片403/找不到：先查登录身份、文件所有者及上传配置，不改777，不公开上传目录。
- 迁移或账号核对失败：保持停止写入，保留本次备份、错误与当前状态；不要删迁移记录、导入初始化SQL或重置账号。
- 迁移成功后不能只切回旧Git版本来回退。需要保留故障时新数据，在隔离环境验证完整SQL和上传文件恢复，再决定恢复时点。现有指南不宣称服务器恢复演练已完成。

完成后提供三个非敏感结果即可核对：`git log -1 --oneline`、两个站点health结果、生成器不含密码的appended摘要。不要发送环境文件、私有seed或数据库备份。
