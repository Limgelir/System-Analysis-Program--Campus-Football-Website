# 赛事队员 CSV 与报名裁判学院：本地验收

2026-10-28，本地修改与验收记录。用户后续已确认验收并授权发布；[生产上线结果](competition-roster-export-production-verification-20261028.md)另行记录。无需数据库迁移。

## 功能与确认口径

- 裁判选派 → 比赛日已报名裁判员：新增“学院”。优先读取裁判当前账号资料，缺失时回退该赛季注册学院；均为空显示“未填写”。
- 赛季管理（侧栏“赛季设置”）→ 球员注册与球队报名设置 → 选择配置赛季 → 赛事队员信息导出。每个已保存赛事旁有“导出队员 CSV”，停用赛事和历史赛季也可导出。
- 按用户确认，只取该赛事各队当前生效的正式名单，排除待审核申请、已撤销报名队伍、旧批次及未来才生效的批次。按队伍、球衣号码排序，每名队员在其队伍中一行，不受分页影响。
- 字段：赛季、比赛类型、队伍、名单版本、号码、姓名、学号、学院、担任职务及标签、各职务标签独立列、备注。包含队长、守门员、外援、运训、足球特长生，队员兼任负责人时也标出；同一人兼具多个标签会全部保留。
- 按用户确认，运训及足球特长生遵循该赛事已保存的标签开关，关闭后不输出对应列和汇总标记；表单尚未保存的改动不影响下载。
- 姓名、学院遵循现有名单页面：启用赛季取当前账号资料，历史赛季取名单快照。学号优先采用对应当前账号或历史快照，兼容未关联账号的导入身份；旧数据没有学号、学院时留空，不推断。
- 下载仅管理员可用；范围必填且严格校验。名单为空显示提示并可重试。UTF-8 BOM、逗号/引号/换行转义和公式文本保护沿用已有 CSV 规则。CSV 保存原始学号文本；Excel 如自动把学号转成数字，应通过“从文本/CSV”导入并把学号列设为文本。

## 本地入口

- 管理员登录：<http://127.0.0.1:5240/admin-login>
- 账号、密码和验收步骤：本机 `.cache/competition-roster-export-local-acceptance.txt`，不纳入 Git。
- 样例赛季“赛事队员导出与裁判学院验收”，大联赛两队共4名当前队员，足协杯2名。
- 大联赛“全标签队员”带全部标签；另有未关联账号的导入队员（前导零和长学号）、无学号的旧格式队员、被替换名单和未来名单。
- 大联赛次日A05有三名报名裁判，分别验证当前学院、回退学院、未填写。
- 使用127.0.0.1:3343的独立MySQL实例、新建随机测试数据库和临时上传目录，不写日常数据库或线上数据。

## 验证命令

```powershell
npm --prefix frontend run build
npm --prefix frontend test
npm --prefix backend run test:unit
npm --prefix backend run test:competition-roster-export
npm --prefix backend run test:e2e:competition-roster-export
npm --prefix backend run test:integration
```

上述数据库测试须配置本机MySQL连接；测试运行器创建随机隔离库，结束后清理。专项已接入完整API回归。预览命令 `npm --prefix backend run preview:competition-roster-export`，每次启动创建独立样例与随机密码；停止预览可在 `.cache` 创建 `competition-roster-export-preview.stop`。

前端构建、前端50项单元、后端157项单元、新旧导出专项API的9组场景（含父测试共10项）及桌面/390px手机浏览器2项通过。浏览器检查真实CSV下载、BOM、文件名、全部标签、长学号、未保存设置、失败提示与重试、学院展示及刷新，无页面横向溢出和浏览器运行错误。

完整API回归的231个既有业务场景通过，首次运行在新增样例初始化时因复用旧样例赛季名称而中断。已为共用样例生成器增加独立赛季名参数，并在同一隔离库连续运行新旧两类导出专项确认修复，10项全部通过；未重复整套完整回归。测试日志在 `.cache/competition-roster-{api,e2e,unit,integration}.log`。

截图在本机 `frontend/test-results/competition-roster-desktop.png`、`competition-roster-mobile.png`、`assignment-college-desktop.png`、`assignment-college-mobile.png`。

## 发布前安全补丁

用户已确认本地验收通过并授权Git推送、服务器停服更新。功能提交 `cfcb031` 的[首次CI](https://github.com/Limgelir/TJ-RefWeb/actions/runs/40652924116)中，完整业务与备份恢复、双前端、桌面/手机、部署检查均通过，仅后端安全审计失败；生产尚未停服。

根据[GHSA-6pq8-jhm2-2vcw](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw)，将后端现有 `qs` override 从6.16.0定向升级到修复版6.16.1。只更新一个依赖及其锁文件版本、地址和校验值；Express主版本、其他依赖及数据库结构不变。本地后端安全审计已恢复0项问题，最终版本须重新通过完整CI后发布。
