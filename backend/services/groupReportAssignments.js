const officials = require('../utils/officialAssignments');
const history = require('../utils/reportHistory');
const {createBusinessError} = require('../utils/scheduleValidator');
const {transaction} = require('../utils/playerWorkflow');
const schedules = require('./scheduleService');

function checkMain(schedule, viewer) {
  if (viewer.role!=='admin' && !(viewer.role==='referee' && schedule?.officials?.some(a=>a.role==='main' && a.referee_id===viewer.id)
      && (schedule.report?.main_report_status ?? schedule.main_report_status)!=='submitted'))
    throw createBusinessError('仅管理员或本场可填写报告的现任主裁可以操作',{statusCode:403});
}
function validateAssignments(data) {
  const fields = [...officials.ROLES.map(r=>r.field),'supervisor_required','fourth_required','confirm_distinct_people'];
  if (!data || typeof data!=='object' || Array.isArray(data) || Object.keys(data).some(k=>!fields.includes(k)))
    throw createBusinessError('岗位变更内容无效');
}
async function apply(c, schedule, assignments, viewer) {
  validateAssignments(assignments);
  const prepared = await officials.prepare(c,schedule.season_id,schedule,assignments);
  if (prepared.changed) {
    await officials.persist(c,schedule.id,prepared,viewer,{keepRoleData:true});
    await c.execute('UPDATE match_schedules SET schedule_revision=schedule_revision+1 WHERE id=?',[schedule.id]);
  }
  return prepared.changed;
}
async function candidates(id,viewer,names) {
  return transaction(async c=>{
    const match = await schedules.queryScheduleDetail(c,id);
    if (!match) throw createBusinessError('场次不存在',{statusCode:404});
    checkMain(match,viewer);
    if (!Array.isArray(names)||!names.length||names.length>10||names.some(n=>typeof n!=='string'||!n.trim()||n.length>80))
      throw createBusinessError('请提供要核对的裁判姓名');
    const [rows]=await c.query(`SELECT CONCAT('system:',r.id) selection,rs.name_snapshot name FROM referee r
      JOIN referee_season_registrations rs ON rs.referee_id=r.id WHERE r.is_active=1 AND rs.season_id=?
      AND rs.status='approved' AND rs.name_snapshot IN (?) AND NOT EXISTS(SELECT 1 FROM account_identity_links l WHERE l.role='referee' AND l.history_id=r.id)
      UNION ALL SELECT CONCAT('external:',id),name FROM external_referees WHERE is_active=1 AND name IN (?)`,[match.season_id,names,names]);
    return rows;
  });
}
async function correct(id,viewer,body) {
  return transaction(async c=>{
    const match=await schedules.getScheduleByIdForWrite(c,id);
    if (!match) throw createBusinessError('场次不存在',{statusCode:404});
    checkMain(match,viewer);
    if (match.postponement_status==='pending') throw createBusinessError('延期场次请先补排');
    history.checkRevision(body.schedule_revision,match.schedule_revision);
    for (const section of ['main','supervisor']) {
      const state=await history.readSectionState(c,match.report_id,section,true);
      history.checkRevision(section==='main'?viewer.expected_revision:body.supervisor_revision,state.revision);
    }
    await apply(c,match,body.assignments,viewer);
    const updated=await schedules.queryScheduleDetail(c,id);
    const transferred=!updated.officials.some(a=>a.role==='main'&&a.referee_id===viewer.id);
    if (transferred) return {transferred:true};
    return {transferred:false,detail:await require('./reportService').getReportByScheduleId(id,viewer,c)};
  });
}
module.exports={apply,candidates,correct,validateAssignments};
