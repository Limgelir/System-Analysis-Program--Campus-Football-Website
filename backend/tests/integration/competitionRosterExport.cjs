const assert = require('node:assert/strict');
const xlsx = require('xlsx');
module.exports = async ({ t, pool, state, request, expectStatus }) => {
  const f = await require('../../scripts/seedCompetitionRosterExport')(pool, { active: true });
  const token = state.tokens.admin;
  const url = `/api/season/${f.seasonId}/competition-roster/export?league_type=${encodeURIComponent('大联赛')}`;
  const records = result => {
    expectStatus(result, 200, '赛事队员导出');
    assert.match(result.headers.get('content-type'), /text\/csv/);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    const book = xlsx.read(result.data, { type: 'string', raw: true });
    return xlsx.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { defval: '' });
  };
  await t.test('赛事导出仅管理员可用，非法或缺失范围不能扩大导出', async () => {
    expectStatus(await request(url), 401, '匿名');
    const jwt = require('jsonwebtoken');
    for (const [role, id] of [['referee', f.refs[0].id], ['player', f.playerId]]) {
      const other = jwt.sign({ id, role, tokenVersion: 0 }, process.env.JWT_SECRET);
      expectStatus(await request(url, { token: other }), 403, role);
    }
    for (const suffix of ['', '?league_type=', '?league_type[]=大联赛', '?league_type=不存在']) expectStatus(await request(`/api/season/${f.seasonId}/competition-roster/export${suffix}`, { token }), 400, '缺失或非法赛事');
    expectStatus(await request('/api/season/invalid/competition-roster/export?league_type=大联赛', { token }), 400, '非法赛季');
    expectStatus(await request('/api/season/2147483647/competition-roster/export?league_type=大联赛', { token }), 404, '不存在赛季');
  });
  await t.test('仅导出全部队伍当前生效名单、完整标签、当前资料、导入学号及CSV转义', async () => {
    const rows = records(await request(url, { token }));
    assert.equal(rows.length, 4);
    assert.equal(new Set(rows.map(p => p['队伍'])).size, 2);
    assert.ok(rows.every(p => p['名单版本'] === '2' && p['比赛类型'] === '大联赛'));
    const player = rows.find(p => p['姓名'] === '全标签队员');
    assert.equal(player['学院'], '土木工程学院'); assert.equal(player['学号'], f.refs[0].student_id + '-001');
    assert.equal(player['担任职务及标签'], '负责人、队长、守门员、外援、运训、足球特长生');
    assert.equal(player['备注'], '\'=SUM(1,2)\n含"引号",备注');
    assert.equal(rows.find(p => p['姓名'] === '导入队员')['学号'], '00123456789012345678');
    assert.equal(rows.find(p => p['姓名'] === '旧格式无学号队员')['学号'], '');
    assert.deepEqual(rows.filter(p => p['队伍'] === player['队伍']).map(p => p['号码']), ['2', '10', '99']);
    const other = records(await request(url.replace(encodeURIComponent('大联赛'), encodeURIComponent('足协杯')), { token }));
    assert.equal(other.length, 2); assert.ok(other.every(p => p['比赛类型'] === '足协杯'));
  });
  await t.test('标签开关、最新队长、撤销报名和停用历史赛季均读取正确', async () => {
    await pool.execute('UPDATE season_competitions SET enable_sports_training=0,enable_football_specialty=0 WHERE season_id=? AND league_type=?', [f.seasonId, '大联赛']);
    await pool.execute('UPDATE team SET captain_player_id=NULL WHERE id=?', [f.teams[0].id]);
    await pool.execute('UPDATE team SET registration_revoked=1 WHERE id=?', [f.teams[1].id]);
    const rows = records(await request(url, { token }));
    assert.equal(rows.length, 3);
    for (const row of rows) { assert.ok(!Object.hasOwn(row, '运训')); assert.ok(!Object.hasOwn(row, '足球特长生')); assert.doesNotMatch(row['担任职务及标签'], /运训|足球特长生|队长/); }
    await pool.execute('UPDATE seasons SET is_active=0 WHERE id=?', [f.seasonId]);
    const historical = records(await request(url, { token })).find(p => p['姓名'] === '全标签队员快照');
    assert.equal(historical['学院'], '快照学院'); assert.equal(historical['学号'], '00001234');
    await pool.execute('UPDATE seasons SET is_active=1 WHERE id=?', [f.seasonId]);
  });
  await t.test('跨页完整导出、跨赛季隔离、空名单提示且读取不改数据', async () => {
    for (let n = 100; n < 126; n++) await pool.execute("INSERT INTO team_player(roster_batch_id,team_id,jersey_number,player_name) VALUES (?,?,?,'批量队员')", [f.batchId, f.teams[0].id, String(n)]);
    const [before] = await pool.query('SELECT * FROM team_player ORDER BY id');
    assert.equal(records(await request(url + '&page=2&page_size=1', { token })).length, 29);
    assert.deepEqual((await pool.query('SELECT * FROM team_player ORDER BY id'))[0], before);
    const empty = (await pool.execute("INSERT INTO seasons(season_code,season_name,start_date,end_date) VALUES ('ROSTER-EMPTY','空赛季','2026-01-01','2099-12-31')"))[0].insertId;
    await pool.execute("INSERT INTO season_competitions(season_id,league_type,is_enabled) VALUES (?,'大联赛',1)", [empty]);
    const r = await request(url.replace('/' + f.seasonId + '/', '/' + empty + '/'), { token });
    expectStatus(r, 400, '空名单'); assert.match(r.data.message, /暂无当前生效/);
  });
  await t.test('报名裁判学院使用当前资料、缺失回退当季快照、无资料保留空值', async () => {
    const result = await request(`/api/match-signups/assignment-board?view=all&season_id=${f.seasonId}`, { token });
    expectStatus(result, 200, '选派看板');
    const day = result.data.data.groups.find(g => g.match_type === '大联赛').days.find(d => d.match_date === f.nextDate);
    assert.equal(day.registrants.find(r => r.id === f.refs[0].id).college, '建筑与城市规划学院');
    assert.equal(day.registrants.find(r => r.id === f.refs[1].id).college, '土木工程学院');
    assert.equal(day.registrants.find(r => r.id === f.refs[2].id).college, '');
  });
};
