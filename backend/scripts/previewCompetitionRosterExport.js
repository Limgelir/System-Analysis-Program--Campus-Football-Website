const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const { loadTestConnectionEnvironment, executeSqlScript } = require('./runApiIntegrationTests');
const { runPendingMigrations } = require('../utils/migrationRunner');
const root = path.resolve(__dirname, '../..');
async function main() {
  const options = loadTestConnectionEnvironment();
  const database = `refweb_roster_export_${crypto.randomBytes(6).toString('hex')}_test`;
  const c = await mysql.createConnection(options.connection);
  const uploads = fs.mkdtempSync(path.join(os.tmpdir(), 'refweb-roster-export-'));
  let owned = false, server, pool;
  try {
    await c.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`); owned = true;
    const schema = fs.readFileSync(path.join(root, 'db/final_schema.sql'), 'utf8').replace(/CREATE DATABASE IF NOT EXISTS\s+referee_system/i, `CREATE DATABASE IF NOT EXISTS \`${database}\``).replace(/USE\s+referee_system\s*;/i, `USE \`${database}\`;`);
    await executeSqlScript(c, schema); await runPendingMigrations(c);
    const password = 'Local!' + crypto.randomBytes(12).toString('base64url');
    await c.execute('INSERT INTO admin(username,password_hash,must_change_password,password_changed_at) VALUES (?,?,0,NOW())', ['export-admin', await bcrypt.hash(password, 10)]);
    const fixture = await require('./seedCompetitionRosterExport')(c, { active: true });
    Object.assign(process.env, { NODE_ENV: 'test', HOST: '127.0.0.1', DB_NAME: database, UPLOAD_DIR: uploads, CORS_ORIGIN: '', TRUST_PROXY: 'false', JWT_SECRET: crypto.randomBytes(48).toString('base64url'), API_RATE_LIMIT_MAX: '5000', LOGIN_RATE_LIMIT_MAX: '200' });
    const app = require('../server'); pool = require('../db'); require('../utils/uploadPaths').ensureUploadDirectories();
    const site = require('../utils/previewSite')(app, path.join(root, 'frontend/dist'));
    server = await new Promise((resolve, reject) => { const s = site.listen(5240, '127.0.0.1', () => resolve(s)); s.once('error', reject); });
    const base = 'http://127.0.0.1:5240';
    fs.mkdirSync(path.join(root, '.cache'), { recursive: true });
    fs.writeFileSync(path.join(root, '.cache/competition-roster-export-preview.seed'), JSON.stringify({ url: base, admin: { username: 'export-admin', password }, fixture }, null, 2));
    fs.writeFileSync(path.join(root, '.cache/competition-roster-export-local-acceptance.txt'), `入口：${base}/admin-login\n账号：export-admin\n密码：${password}\n\n全部为隔离测试库中的虚构数据。\n1. 赛季管理 → 球员注册与球队报名设置 → 赛事队员信息导出。大联赛CSV应有两队共4人，足协杯应有2人。\n2. 全标签队员兼具负责人、队长、守门员、外援、运训、足球特长生。导入队员有前导零和长学号，旧格式无学号队员留空；不包含旧名单和未来名单。\n3. 关闭标签并保存后再次导出，对应列和汇总标签应隐藏；只勾选但未保存不会改变导出。\n4. 裁判选派 → 大联赛 ${fixture.nextDate}（场序A05）：张裁判显示建筑与城市规划学院，李助理显示土木工程学院，王助理显示未填写。\n停止：在 .cache 中创建 competition-roster-export-preview.stop 文件。\n`);
    console.log(`赛事队员导出与裁判学院本地验收就绪：${base}；账号见 .cache/competition-roster-export-local-acceptance.txt`);
    const stop = path.join(root, '.cache/competition-roster-export-preview.stop'); if (fs.existsSync(stop)) fs.unlinkSync(stop);
    await new Promise(resolve => {
      const done = () => { clearInterval(timer); resolve(); };
      const timer = setInterval(() => { if (fs.existsSync(stop)) { fs.unlinkSync(stop); done(); } }, 1000);
      process.once('SIGINT', done); process.once('SIGTERM', done);
    });
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (pool) await pool.end();
    if (owned) await c.query(`DROP DATABASE \`${database}\``);
    await c.end();
    if (path.dirname(uploads) === os.tmpdir() && path.basename(uploads).startsWith('refweb-roster-export-')) fs.rmSync(uploads, { recursive: true, force: true });
  }
}
main().catch(error => { console.error('本地验收启动失败：', error.message); process.exitCode = 1; });
