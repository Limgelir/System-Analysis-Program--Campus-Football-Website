const {transaction} = require('../utils/playerWorkflow');
const {createBusinessError} = require('../utils/scheduleValidator');
const {checkScheduleRevision} = require('../utils/matchSignup');
const {normalizeManualScore} = require('../utils/matchCompletion');
const {parseJson} = require('../utils/reportHistory');
const schedules = require('./scheduleService');

function validate(body, viewer) {
  const {action, matches} = body;
  if (!['confirm','undo'].includes(action) || !Array.isArray(matches) || !matches.length || matches.length>100) {
    throw createBusinessError('请选择 1 至 100 场比赛和有效的完赛操作');
  }
  if (viewer.role !== 'admin' && (viewer.role !== 'referee' || action !== 'confirm' || matches.length!==1)) {
    throw createBusinessError('只有管理员可以批量确认或撤销完赛确认',{statusCode:403});
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (action==='undo' && (!reason || reason.length>500)) throw createBusinessError('请填写 1 至 500 字的撤销原因');
  const ids=new Set();
  for (const match of matches) {
    if (!Number.isSafeInteger(match?.id) || match.id<1 || ids.has(match.id)) throw createBusinessError('场次编号无效或重复');
    ids.add(match.id);
  }
  return {confirm:action==='confirm',reason:action==='undo'?reason:null,matches:[...matches].sort((a,b)=>a.id-b.id)};
}

async function change(body, viewer) {
  const {matches,confirm,reason} = validate(body,viewer);
  return transaction(async c => {
    for (const {id,schedule_revision,score} of matches) {
      // Lock in a stable order shared with report writes, reassignment and postponement.
      const row = await schedules.getScheduleByIdForWrite(c,id);
      if (!row) throw createBusinessError('所选比赛已不存在，请刷新清单',{statusCode:409});
      if (viewer.role==='referee' && !row.officials.some(a=>a.role==='main' && a.source_type==='system' && a.referee_id===viewer.id)) {
        throw createBusinessError('只有本场现任选派的主裁或管理员可以确认完赛',{statusCode:403});
      }
      checkScheduleRevision(schedule_revision,row.schedule_revision);
      const {completion} = await schedules.queryScheduleDetail(c,id);
      if (confirm && completion.state!=='verify') {
        throw createBusinessError(`场序 ${row.field_order} 当前不在待核完赛清单，请刷新核对`,{statusCode:409});
      }
      if (!confirm && !completion.manual) throw createBusinessError(`场序 ${row.field_order} 没有可撤销的人工确认`,{statusCode:409});
      const snapshot = confirm ? normalizeManualScore(score) : completion.score;
      await c.execute(`UPDATE match_schedules SET completion_confirmed_at=IF(?,UTC_TIMESTAMP(3),NULL),
        schedule_revision=schedule_revision+1 WHERE id=?`,[confirm,id]);
      await c.execute(`INSERT INTO schedule_completion_events
        (schedule_id,schedule_revision,confirmed,actor_role,actor_id,reason,score_snapshot,changed_at)
        VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP(3))`,[id,schedule_revision+1,confirm,viewer.role,viewer.id,reason,snapshot ? JSON.stringify(snapshot) : null]);
    }
    return {count:matches.length};
  }, {readCommitted:true});
}
async function history(id) {
  const [rows]=await require('../db').execute(`SELECT e.confirmed,e.actor_role,e.actor_id,e.reason,e.score_snapshot,
    COALESCE(a.username,r.name) actor_name,
    DATE_FORMAT(e.changed_at+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i:%s') changed_at_china
    FROM schedule_completion_events e
    LEFT JOIN admin a ON e.actor_role='admin' AND a.id=e.actor_id
    LEFT JOIN referee r ON e.actor_role='referee' AND r.id=e.actor_id
    WHERE e.schedule_id=? ORDER BY e.schedule_revision DESC`,[id]);
  return rows.map(({score_snapshot,...event}) => ({...event,score:parseJson(score_snapshot)}));
}
module.exports={change,history};
