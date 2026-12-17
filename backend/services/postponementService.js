const crypto = require('node:crypto');
const pool = require('../db');
const schedules = require('./scheduleService');
const signups = require('./matchSignupService');
const officials = require('../utils/officialAssignments');
const { transaction } = require('../utils/playerWorkflow');
const { createBusinessError } = require('../utils/scheduleValidator');
const { checkScheduleRevision } = require('../utils/matchSignup');
const { date } = require('../utils/listQuery');
const { readMatchTime, parseMatchTime, displayMatchTime } = require('../utils/matchTime');
const { validateVenue, displayVenue } = require('../utils/matchVenue');
const { warnings, overlaps } = require('./assignmentWarningService');

function snapshot(row) {
  return { postponement_status:row.postponement_status, match_date:row.match_date,
    match_time:readMatchTime(row.match_time), match_end_time:readMatchTime(row.match_end_time),
    venue:row.venue, venue_detail:row.venue_detail };
}

function revisedTime(body, before) {
  if (body.mode === 'pending') {
    if (before.postponement_status === 'pending') throw createBusinessError('本场已在延期待安排名单中');
    return {...before, postponement_status:'pending', match_date:null, match_time:null, match_end_time:null};
  }
  if (body.mode !== 'rescheduled') throw createBusinessError('请选择延期方式');
  const match_date = date(body.match_date, '补赛日期');
  const time = parseMatchTime(body.match_time, body.match_end_time);
  if (!match_date || !time) throw createBusinessError('请填写有效的补赛日期和开球时间，结束时间须晚于开球时间');
  const venue = validateVenue(Object.hasOwn(body,'venue') ? body : before, {allowUnknown: !before.venue});
  if (before.match_date === match_date && before.match_time === time.match_time && before.match_end_time === time.match_end_time) {
    throw createBusinessError('新排期与原时间相同，请核对后再登记');
  }
  return {postponement_status:'rescheduled', match_date, ...time, ...venue};
}

async function conflicts(c, schedule, next) {
  if (!next.match_date) return [];
  // Lock the target date while checking and moving the match. A conflicting
  // confirmation must still refer to the same matches and times at commit.
  const [day] = await c.execute(`SELECT id,schedule_revision,match_type,field_order,team_a_id,team_b_id,
    team_a_name_snapshot,team_b_name_snapshot,match_time,match_end_time,venue,venue_detail
    FROM match_schedules WHERE match_date=? AND id<>? ORDER BY id FOR UPDATE`, [next.match_date,schedule.id]);
  const result = [];
  for (const row of day.filter(row => overlaps(next,row))) {
    const reasons = [];
    if ([row.team_a_id,row.team_b_id].some(id=>id===schedule.team_a_id || id===schedule.team_b_id)) reasons.push('球队');
    if (next.venue && next.venue === row.venue && (next.venue!=='其它' || next.venue_detail===row.venue_detail)) reasons.push('场地');
    if (reasons.length) result.push({schedule_id:row.id, revision:row.schedule_revision,
      message:`${reasons.join('、')}冲突：${row.match_type} ${row.field_order} · ${row.team_a_name_snapshot} vs ${row.team_b_name_snapshot} · ${displayMatchTime(row.match_time,row.match_end_time)} · ${displayVenue(row)}`});
  }
  const selections = Object.fromEntries(officials.ROLES.map(role=>[role.field,officials.selectionFor(schedule,role)]));
  return result.concat(await warnings(c, {...schedule,...next}, selections, {lock:true}));
}

async function change(id, body, admin) {
  return transaction(async c => {
    const row = await schedules.getScheduleByIdForWrite(c,id);
    if (!row) throw createBusinessError('赛程不存在',{statusCode:404});
    checkScheduleRevision(body.schedule_revision,row.schedule_revision);
    if (row.completion_confirmed_at) throw createBusinessError('本场已人工确认完赛，请先由管理员撤销确认再登记延期',{statusCode:409,code:'MATCH_COMPLETION_LOCKED'});
    // Legacy reports may contain a result or attachment without a start timestamp.
    const [[report]] = await c.execute(`SELECT
      (r.main_report_status<>'draft' OR r.supervisor_review_status<>'draft' OR
       r.main_report_submitted_at IS NOT NULL OR r.supervisor_review_submitted_at IS NOT NULL OR
       r.forfeit_side<>'none' OR r.home_score+r.away_score+r.home_penalty_score+r.away_penalty_score>0 OR
       NULLIF(r.fourth_official_image_path,'') IS NOT NULL OR JSON_LENGTH(r.fourth_official_image_paths)>0 OR
       EXISTS(SELECT 1 FROM match_publications WHERE report_id=r.id) OR
       EXISTS(SELECT 1 FROM report_section_states WHERE report_id=r.id AND original_submission IS NOT NULL) OR
       EXISTS(SELECT 1 FROM match_cards WHERE report_id=r.id) OR
       EXISTS(SELECT 1 FROM match_goals WHERE report_id=r.id) OR
       EXISTS(SELECT 1 FROM match_referee_stats WHERE report_id=r.id) OR
       EXISTS(SELECT 1 FROM match_referee_reviews WHERE report_id=r.id) OR
       EXISTS(SELECT 1 FROM report_actor_events WHERE report_id=r.id) OR
       EXISTS(SELECT 1 FROM report_section_history WHERE report_id=r.id)) AS has_content
       FROM match_reports r WHERE r.schedule_id=?`, [id]);
    if (schedules.isReportStarted(row) || report?.has_content) {
      throw createBusinessError('本场已有报告填写记录或正式赛果，赛程已锁定，不能延期',{statusCode:409,code:'SCHEDULE_CORE_LOCKED'});
    }
    const before = snapshot(row);
    const after = revisedTime(body,before);
    const collisions = await conflicts(c,row,after);
    if (collisions.length) {
      const token = crypto.createHash('sha256').update(JSON.stringify([id,row.schedule_revision,after,collisions])).digest('hex');
      if (body.confirm_conflicts !== token) {
        throw Object.assign(createBusinessError('新排期存在冲突，请逐项核对后确认',{statusCode:409,code:'POSTPONEMENT_CONFLICTS'}),
          {details:{conflicts:collisions,confirmation:token}});
      }
    }
    const previousOfficials = row.officials.map(({role,source_type,referee_id,external_referee_id,name_snapshot}) =>
      ({role,source_type,referee_id,external_referee_id,name_snapshot}));
    const count = await signups.invalidateForPostponement(c,id);
    const cleared = await officials.prepare(c,row.season_id,row,{}, {full:true});
    await officials.persist(c,id,cleared,admin);
    await c.execute(`UPDATE match_schedules SET postponement_status=?,match_date=?,match_time=?,match_end_time=?,
      venue=?,venue_detail=?,schedule_revision=schedule_revision+1 WHERE id=?`,
    [after.postponement_status,after.match_date,after.match_time,after.match_end_time,after.venue,after.venue_detail,id]);
    await c.execute(`INSERT INTO schedule_postponements
      (schedule_id,schedule_revision,admin_id,changed_at,before_schedule,after_schedule,previous_officials,invalidated_signups)
      VALUES (?,?,?,UTC_TIMESTAMP(3),?,?,?,?)`,
    [id,Number(row.schedule_revision)+1,admin.id,JSON.stringify(before),JSON.stringify(after),JSON.stringify(previousOfficials),count]);
    // Saved selections remain locked. Unbound rosters resolve against the new match date.
    return schedules.queryScheduleDetail(c,id);
  });
}

async function history(id) {
  const [rows] = await pool.execute(`SELECT schedule_revision,before_schedule,after_schedule,previous_officials,invalidated_signups,
    CONCAT(DATE_FORMAT(changed_at,'%Y-%m-%dT%H:%i:%s.%f'),'Z') changed_at
    FROM schedule_postponements WHERE schedule_id=? ORDER BY schedule_revision DESC`,[id]);
  return rows;
}

async function refereeChanges(refereeId) {
  const [rows] = await pool.execute(`SELECT s.id,s.match_type,s.field_order,s.team_a_name_snapshot,s.team_b_name_snapshot,
    s.postponement_status,s.match_date,TIME_FORMAT(s.match_time,'%H:%i') match_time,TIME_FORMAT(s.match_end_time,'%H:%i') match_end_time
    FROM match_schedules s JOIN seasons se ON se.id=s.season_id AND se.is_active=1
    WHERE EXISTS (SELECT 1 FROM schedule_postponements h WHERE h.schedule_id=s.id
      AND JSON_CONTAINS(h.previous_officials,JSON_OBJECT('referee_id',CAST(? AS UNSIGNED),'source_type','system')))
    AND NOT EXISTS (SELECT 1 FROM match_official_assignments a WHERE a.schedule_id=s.id AND a.referee_id=?)
    AND (s.match_date IS NULL OR s.match_date>=DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR))
    ORDER BY s.match_date,s.field_order_sort,s.id`,[refereeId,refereeId]);
  return rows;
}

module.exports = { change, history, refereeChanges };
