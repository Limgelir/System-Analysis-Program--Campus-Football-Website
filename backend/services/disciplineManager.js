const {playerKey} = require('../utils/disciplineEngine');

// Resolve the manager from the roster's metadata, including subsequent approved role changes.
async function manager(c, teamId, batch, asOf, {historicalManagerOnly=false}={}) {
  const meta = typeof batch?.metadata_snapshot === 'string' ? JSON.parse(batch.metadata_snapshot) : batch?.metadata_snapshot;
  let identity = meta;
  if (!meta || !Object.hasOwn(meta, 'manager_player_id')) {
    if (historicalManagerOnly) return null;
    [[identity]] = await c.execute('SELECT manager_player_id,manager_import_person_id FROM team WHERE id=?',[teamId]);
  }
  let account = identity?.manager_player_id, imported = identity?.manager_import_person_id;
  if (asOf && batch?.approved_at && meta && Object.hasOwn(meta, 'manager_player_id')) {
    const [[change]] = await c.execute("SELECT new_player_id FROM team_role_change_requests WHERE team_id=? AND role='manager' AND status='approved' AND reviewed_at>=? AND reviewed_at<=? ORDER BY reviewed_at DESC,id DESC LIMIT 1",[teamId,batch.approved_at,asOf]);
    if (change) account = change.new_player_id;
  }
  if (!account && !imported) return null;
  const [[p]] = account
    ? await c.execute('SELECT id AS player_id,name FROM player_accounts WHERE id=?',[account])
    : await c.execute('SELECT player_id,name FROM imported_player_identities WHERE id=?',[imported]);
  return p ? {key:playerKey(teamId,p.player_id,null,imported),team_id:teamId,player_id:p.player_id,
    player_name:p.name,jersey_number:null,is_manager:true} : null;
}
module.exports = { manager };
