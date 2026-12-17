# Windows PC 加密备份

用户确认方案：服务器每天北京时间03:30短暂停服生成配套备份；PC登录后及每小时拉取最新完整备份。PC目录默认 `D:\RefWebBackups`，保留30个日快照和8个周快照，重叠快照只占一份。48小时没有同步新备份由服务器发邮件。PC关机期间不能同步，也不能替代全天在线的外部故障监控。

## 安装

在实际Windows用户的PowerShell运行（不是服务/Sandbox用户）：

```powershell
.\deploy\install-pc-backup.ps1 -Server 服务器IP -KnownHostsFile 已核对指纹的known_hosts绝对路径 -Destination D:\RefWebBackups
```

安装程序只接受不存在的新目录，设置仅当前用户、SYSTEM和管理员可访问的ACL。Restic0.19.1来自官方GitHub，安装前比对官方SHA256SUMS；生成独立备份SSH密钥和随机仓库密码，不输出秘密。仓库由Restic加密，不把数据库SQL先落入PC明文临时目录。

安装后的私有文件：`private/config.json`、`private/id_ed25519`、`private/known_hosts`、`private/restic-password.txt`。将仓库密码另存自己的密码管理器或离线介质；PC硬盘和密码同时丢失就不能解密。不能提交Git，也不要放公开网盘。部署用的通用SSH密钥不复制到此目录。

服务器在 `/root/.ssh/authorized_keys` 另添一行，只放安装程序生成的 `private/id_ed25519.pub` 的公钥：

```text
restrict,command="/bin/bash /opt/tj-refweb/deploy/serve-pc-backup.sh" ssh-ed25519 此处替换公钥 tj-refweb-pc-backup-restricted
```

必须保留 `restrict,command=...`，不能把该公钥作为普通root登录密钥安装。入口只允许 `latest`、带清单摘要的 `download` 和 `ack`；不能开shell、SFTP、端口转发或任选路径。它持有维护锁避免导出时被清理，200KiB/s限速，最长6小时。恢复和部署仍使用人工维护通道。

在服务器私有 `ops.env` 设置：

```dotenv
OFFSITE_BACKUP=pc-pull
PC_BACKUP_MAX_AGE_HOURS=48
PC_BACKUP_DOWNLOAD_KIB=200
```

先运行一次服务器备份，再从PC执行：

```powershell
& 'D:\RefWebBackups\bin\run-backup.ps1'
Get-Content 'D:\RefWebBackups\logs\backup-日期.log'
```

客户端通过SSH读取源清单，Restic使用 `--stdin-from-command` 直接接收完整tar流。SSH/tar非零退出时不生成快照；仓库检查通过才回报快照ID。已有相同清单快照不重复下载，但仍检查仓库。失败不刷新服务器成功时间，48小时判断同时使用源备份生成时间和PC确认时间。

完成下述恢复演练后安装计划任务：

```powershell
.\deploy\register-pc-backup-task.ps1 -Destination D:\RefWebBackups
Get-ScheduledTask -TaskName 'TJ RefWeb encrypted backup'
Get-ScheduledTaskInfo -TaskName 'TJ RefWeb encrypted backup'
```

以当前用户登录态、普通权限后台运行，登录触发并每小时检查，允许错过时间后补跑，不并发启动多个任务，失败10分钟后重试最多两次。电脑休眠、关机、未登录或网络中断时不能承诺执行。升级备份客户端时核对Git版本，复制已测试的 `deploy/pcBackup.js` 到PC的 `bin` 目录。

启动脚本显式使用UTF-8追加JSON日志，保证Windows PowerShell5计划任务与PowerShell7手动运行可以写同一天的日志。升级旧启动脚本时，先保留旧日志副本，再由新脚本写新日志，避免继续混合UTF-16与UTF-8；不要重新执行只接受新目录的安装程序。

## 完整性检查与恢复

在私有PowerShell会话设置Restic参数；不把密码本身写入命令：

```powershell
$env:RESTIC_REPOSITORY='D:\RefWebBackups\repository'
$env:RESTIC_PASSWORD_FILE='D:\RefWebBackups\private\restic-password.txt'
$backupRestic='D:\RefWebBackups\bin\restic_0.19.1_windows_amd64.exe'
& $backupRestic snapshots
& $backupRestic check --read-data
& $backupRestic restore 完整快照ID --target 'D:\RefWebBackups\restore-日期'
```

恢复目录包含 `tj-refweb-backup.tar`；其中有生产配置和密钥，只能保存于上述受限目录。传入服务器私有隔离目录后解包，运行 `backupMaintenance.js verify`，再按 [生产手册](PRODUCTION.md) 使用独立新数据库和新上传目录恢复。逐表比较全部行及上传文件SHA256，不能仅看到“恢复完成”就结束验收。恢复不自动切换业务库，不覆盖生产数据。

普通每小时检查只检查Restic结构；定期手工运行 `check --read-data` 才会读取所有加密数据块。Restic客户端 [stdin备份机制](https://restic.readthedocs.io/en/stable/040_backup.html) 和 [保留规则](https://restic.readthedocs.io/en/stable/060_forget.html) 见官方说明。服务器停机/断网告警需要另外的外部HTTPS监控。
