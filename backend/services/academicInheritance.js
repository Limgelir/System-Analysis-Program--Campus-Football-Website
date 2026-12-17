const workflow = require('../utils/playerWorkflow');
const {businessError} = require('../utils/playerRules');

async function saveSources(connection, season, ids) {
  if (!Array.isArray(ids) || !ids.length || !ids.every(id=>Number.isSafeInteger(id) && id>0) || new Set(ids).size!==ids.length) {
    throw businessError('请选择有效且不重复的来源赛季');
  }
  const [rows]=await connection.query('SELECT id FROM seasons WHERE id IN (?) AND is_acceptance=0 AND start_date < ? FOR SHARE',[ids,season.start_date]);
  if (rows.length!==ids.length) throw businessError('来源须为早于新赛季的正式赛季');
  await connection.query('INSERT INTO season_review_sources(season_id,source_season_id) VALUES ?',[ids.map(id=>[season.id,id])]);
}

async function grant(connection, seasonId, adminId) {
  const [rows]=await workflow.sql(connection,`WITH candidates AS (
    SELECT COALESCE(link.primary_id,r.player_id) player_id,r.id via_id,origin.id source_id, origin.revision source_revision,
      s.season_name, ROW_NUMBER() OVER (PARTITION BY COALESCE(link.primary_id,r.player_id) ORDER BY origin.reviewed_at DESC,origin.id DESC) choice
    FROM season_review_sources allowed
    JOIN player_season_registrations r ON r.season_id=allowed.source_season_id AND r.status='approved'
    JOIN player_season_registrations origin ON origin.id=COALESCE(r.inherited_from_id,r.id) AND origin.status='approved'
    LEFT JOIN account_identity_links link ON link.role='player' AND link.history_id=r.player_id
    JOIN seasons s ON s.id=origin.season_id AND s.is_acceptance=0
    JOIN seasons allowed_term ON allowed_term.id=r.season_id AND allowed_term.is_acceptance=0
    JOIN seasons target ON target.id=allowed.season_id
    WHERE allowed.season_id=? AND NOT EXISTS (
      SELECT 1 FROM player_season_registrations rr JOIN seasons rs ON rs.id=rr.season_id
      LEFT JOIN player_registration_events e ON e.registration_id=rr.id AND e.operation='revoked'
      LEFT JOIN account_identity_links revoked_link ON revoked_link.role='player' AND revoked_link.history_id=rr.player_id
      WHERE COALESCE(revoked_link.primary_id,rr.player_id)=COALESCE(link.primary_id,r.player_id) AND rs.is_acceptance=0 AND rs.start_date<target.start_date AND
      (e.created_at>=origin.reviewed_at OR (rr.status='revoked' AND rr.reviewed_at>=origin.reviewed_at)))
  )
  SELECT a.id,a.student_id,a.name,a.college,a.gender,v.source_id,v.source_revision,v.via_id,v.season_name
  FROM candidates v JOIN player_accounts a ON a.id=v.player_id
  WHERE v.choice=1 AND NOT EXISTS(SELECT 1 FROM player_season_registrations existing WHERE existing.season_id=? AND existing.player_id=v.player_id)
  ORDER BY a.id`,[seasonId,seasonId]);
  for(const p of rows)await recordGrant(connection,seasonId,adminId,p,'inherited');
}
async function recordGrant(c,seasonId,adminId,p,operation){
  const now=workflow.chinaSql(),profile=workflow.accountSnapshot(p);
  const [insert]=await c.execute(`INSERT INTO player_season_registrations
    (player_id,season_id,status,revision,profile_snapshot,review_profile_snapshot,submitted_at,reviewed_at,inherited_from_id,inherited_from_revision,inherited_via_id)
    VALUES (?,?,'approved',1,?,?,?,?,?,?,?)`,[p.id,seasonId,JSON.stringify(profile),JSON.stringify(profile),now,now,p.source_id,p.source_revision,p.via_id]);
  const after={status:'approved',profile_snapshot:profile,inherited_from_id:p.source_id,inherited_from_revision:p.source_revision,inherited_via_id:p.via_id};
  await c.execute(`INSERT INTO player_registration_events(registration_id,revision,operation,actor_admin_id,reason,after_snapshot,created_at)
    VALUES (?,1,?,?,?,?,?)`,[insert.insertId,operation,adminId,(operation==='identity_carry'?'承接同一球员本季资格：':'沿用学籍：')+p.season_name,JSON.stringify(after),now]);
}
async function carryCurrent(c,primaryId,historyId,adminId){
  const [[p]]=await c.execute(`SELECT a.id,a.student_id,a.name,a.college,a.gender,s.id season_id,s.season_name,r.id via_id,
    COALESCE(r.inherited_from_id,r.id) source_id,COALESCE(r.inherited_from_revision,r.revision) source_revision
    FROM player_accounts a JOIN seasons s ON s.is_active=1 JOIN player_season_registrations r ON r.season_id=s.id
    WHERE a.id=? AND r.player_id=? AND r.status='approved' AND NOT EXISTS
    (SELECT 1 FROM player_season_registrations current_reg WHERE current_reg.player_id=a.id AND current_reg.season_id=s.id) FOR UPDATE`,[primaryId,historyId]);
  if(p)await recordGrant(c,p.season_id,adminId,p,'identity_carry');
}
module.exports={saveSources,grant,carryCurrent};
