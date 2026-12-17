// Fictional data for the isolated API, browser and local preview runners only.
module.exports = async function seed(c, { active = false } = {}) {
  const f = await require('./seedAssignmentExport')(c, { active, seasonName: '赛事队员导出与裁判学院验收' });
  await c.execute('UPDATE season_competitions SET is_enabled=1,enable_sports_training=1,enable_football_specialty=1 WHERE season_id=?', [f.seasonId]);
  const [[admin]] = await c.query('SELECT id FROM admin ORDER BY id LIMIT 1');
  const [teams] = await c.execute('SELECT id,league_type FROM team WHERE season_id=? ORDER BY id', [f.seasonId]);
  f.teams = teams;
  const prefix = f.refs[0].student_id;
  f.playerId = (await c.execute("INSERT INTO player_accounts(student_id,name,college,gender,password_hash) VALUES (?,'全标签队员','土木工程学院','male','unused')", [prefix + '-001']))[0].insertId;
  const importId = (await c.execute("INSERT INTO imported_player_identities(season_id,student_id,name,created_by_admin_id,created_at) VALUES (?,'00123456789012345678','导入队员',?,NOW())", [f.seasonId, admin.id]))[0].insertId;
  for (const [index, team] of teams.entries()) {
    for (const [version, date, name] of [[1, '2020-01-01', '旧名单不导出'], [2, '2020-01-02', index === 0 ? '全标签队员快照' : '其他队队员'], [3, '2099-01-01', '未来名单不导出']]) {
      const batch = (await c.execute('INSERT INTO team_roster_batches(team_id,season_id,version_no,effective_from) VALUES (?,?,?,?)', [team.id, f.seasonId, version, date]))[0].insertId;
      const currentFirst = index === 0 && version === 2;
      await c.execute(`INSERT INTO team_player(roster_batch_id,team_id,jersey_number,player_name,player_account_id,profile_snapshot,is_captain,is_goalkeeper,is_foreign,is_sports_training,is_football_specialty,remark)
        VALUES (?,?,10,?,?,?,?,1,1,1,1,?)`, [batch, team.id, name, currentFirst ? f.playerId : null, JSON.stringify({ student_id: '00001234', college: '快照学院' }), 0, '=SUM(1,2)\n含"引号",备注']);
      if (currentFirst) {
        f.batchId = batch;
        await c.execute('UPDATE team SET captain_player_id=?,manager_player_id=? WHERE id=?', [f.playerId, f.playerId, team.id]);
        await c.execute("INSERT INTO team_player(roster_batch_id,team_id,jersey_number,player_name,import_person_id,is_captain,profile_snapshot) VALUES (?,?,2,'导入队员',?,0,?)", [batch, team.id, importId, JSON.stringify({college:'导入学院'})]);
        await c.execute("INSERT INTO team_player(roster_batch_id,team_id,jersey_number,player_name) VALUES (?,?,99,'旧格式无学号队员')", [batch, team.id]);
      }
    }
  }
  // Current profile, snapshot fallback, and entirely missing college.
  await c.execute("INSERT INTO referee_profile(referee_id,college) VALUES (?,'建筑与城市规划学院')", [f.refs[0].id]);
  await c.execute("UPDATE referee_season_registrations SET college_snapshot='' WHERE referee_id=? AND season_id=?", [f.refs[2].id, f.seasonId]);
  for (const ref of f.refs.slice(0, 3)) {
    await c.execute(`INSERT INTO referee_match_signups(schedule_id,referee_id,status,intentions,revision,match_date_snapshot,match_time_snapshot,venue_snapshot,created_at,updated_at)
      VALUES (?,?,'active','["main"]',1,?,'15:00','其它',NOW(),NOW())`, [f.matches.A05, ref.id, f.nextDate]);
  }
  return f;
};
