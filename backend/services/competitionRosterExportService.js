const pool = require('../db');
const rules = require('../utils/playerRules');
const { businessDate } = require('../utils/competitionTime');
const { requireCompetition } = require('./competitionService');
const { TAGS, enabled } = require('../utils/teamTags');

async function exportRoster(seasonId, leagueType) {
  const id = rules.id(seasonId);
  const c = await pool.getConnection();
  try {
    // Keep the configuration and all teams' rosters in one consistent snapshot.
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await c.beginTransaction();
    const [[season]] = await c.execute('SELECT id,season_name,is_active FROM seasons WHERE id=?', [id]);
    if (!season) throw rules.businessError('赛季不存在', 404);
    const config = await requireCompetition(c, id, leagueType);
    const flags = [
      { flag: 'is_manager', label: '负责人' },
      { flag: 'is_captain', label: '队长' },
      { flag: 'is_goalkeeper', label: '守门员' },
      ...TAGS.filter(tag => enabled(config, tag.key))
    ];
    const [players] = await c.execute(`SELECT t.team_name,b.version_no,p.jersey_number,
      COALESCE(a.name,p.player_name) player_name,
      COALESCE(a.student_id,NULLIF(JSON_UNQUOTE(JSON_EXTRACT(p.profile_snapshot,'$.student_id')),'null'),i.student_id,h.student_id) student_id,
      COALESCE(a.college,NULLIF(JSON_UNQUOTE(JSON_EXTRACT(p.profile_snapshot,'$.college')),'null')) college,
      CASE WHEN p.player_account_id IS NULL THEN p.is_captain ELSE p.player_account_id=t.captain_player_id END is_captain,
      (p.player_account_id=t.manager_player_id OR p.import_person_id=t.manager_import_person_id) is_manager,
      p.is_goalkeeper,p.is_foreign,p.is_sports_training,p.is_football_specialty,p.remark
      FROM team t
      JOIN team_roster_batches b ON b.team_id=t.id AND b.id=(
        SELECT rb.id FROM team_roster_batches rb WHERE rb.team_id=t.id AND (rb.effective_from IS NULL OR rb.effective_from<=?)
        ORDER BY rb.effective_from DESC,rb.version_no DESC,rb.id DESC LIMIT 1)
      JOIN team_player p ON p.team_id=t.id AND p.roster_batch_id=b.id
      LEFT JOIN player_accounts a ON a.id=p.player_account_id AND ?=1
      LEFT JOIN player_accounts h ON h.id=p.player_account_id
      LEFT JOIN imported_player_identities i ON i.id=p.import_person_id
      WHERE t.season_id=? AND t.league_type=? AND t.registration_revoked=0
      ORDER BY t.team_name,t.id,CASE WHEN p.jersey_number REGEXP '^[0-9]+$' THEN CAST(p.jersey_number AS UNSIGNED) ELSE 99999 END,p.jersey_number,p.id`,
    [businessDate(), season.is_active, id, config.league_type]);
    if (!players.length) throw rules.businessError('该赛事暂无当前生效的正式队员名单');
    await c.commit();
    return {
      headers: ['赛季', '比赛类型', '队伍', '名单版本', '号码', '姓名', '学号', '学院', '担任职务及标签', ...flags.map(f => f.label), '备注'],
      rows: players.map(p => [season.season_name, config.league_type, p.team_name, p.version_no, p.jersey_number, p.player_name,
        p.student_id, p.college, flags.filter(f => p[f.flag]).map(f => f.label).join('、'), ...flags.map(f => p[f.flag] ? '是' : '否'), p.remark])
    };
  } catch (e) { await c.rollback(); throw e; }
  finally { c.release(); }
}

module.exports = { exportRoster };
