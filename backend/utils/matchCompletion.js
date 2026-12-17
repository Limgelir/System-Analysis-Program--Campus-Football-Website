const {ensureNonNegativeInteger, MAX_MATCH_SCORE} = require('./reportValidator');
const {createBusinessError} = require('./scheduleValidator');
const {parseJson} = require('./reportHistory');

function normalizeManualScore(score) {
  if (!score || typeof score !== 'object' || Array.isArray(score)) throw createBusinessError('请逐场登记比分');
  const side = score.forfeit_side ?? 'none';
  if (!['none', 'home', 'away', 'both'].includes(side)) throw createBusinessError('弃权方无效');
  const integer = (value, label) => {
    if (!['number','string'].includes(typeof value)) throw createBusinessError(label+'必须填写 0 至 '+MAX_MATCH_SCORE+' 的整数');
    return ensureNonNegativeInteger(value, label, {max: MAX_MATCH_SCORE});
  };
  const result = {forfeit_side: side, home_score: integer(score.home_score,'主队比分'), away_score: integer(score.away_score,'客队比分'),
    home_penalty_score: 0, away_penalty_score: 0};
  if (score.home_penalty_score != null || score.away_penalty_score != null) {
    if (side !== 'none') throw createBusinessError('弃权比赛不能登记点球大战');
    result.home_penalty_score = integer(score.home_penalty_score,'主队点球比分');
    result.away_penalty_score = integer(score.away_penalty_score,'客队点球比分');
    if (result.home_penalty_score === result.away_penalty_score) throw createBusinessError('点球大战须分出胜负，普通平局请选择无点球大战');
  }
  return result;
}

// Only the most recent confirmation is effective until revoked. Older events remain in the audit log.
function manualScoreSql(alias) {
  return `IF(${alias}.completion_confirmed_at IS NULL,NULL,(SELECT ce.score_snapshot FROM schedule_completion_events ce
    WHERE ce.schedule_id=${alias}.id AND ce.confirmed=1 ORDER BY ce.schedule_revision DESC LIMIT 1))`;
}

// All consumers use the same predicates, including the count before pagination.
const joins = `LEFT JOIN match_publications result ON result.report_id=mr.id
  LEFT JOIN report_section_states main_section ON main_section.report_id=mr.id AND main_section.section='main'
  LEFT JOIN report_section_states supervisor_section ON supervisor_section.report_id=mr.id AND supervisor_section.section='supervisor'`;
const mainProof = "(mr.main_report_status IN ('submitted','returned') OR mr.main_report_submitted_at IS NOT NULL OR main_section.original_submission IS NOT NULL)";
const supervisorProof = "(mr.supervisor_review_status IN ('submitted','returned') OR mr.supervisor_review_submitted_at IS NOT NULL OR supervisor_section.original_submission IS NOT NULL)";
const submittedHistory = "EXISTS(SELECT 1 FROM report_section_history h WHERE h.report_id=mr.id AND h.operation='submit')";
const submittedEvent = "EXISTS(SELECT 1 FROM report_actor_events e WHERE e.report_id=mr.id AND e.operation IN ('submit_main','submit_supervisor'))";
const reportProof = `(${mainProof} OR ${supervisorProof} OR ${submittedHistory} OR ${submittedEvent})`;
const proof = `(result.report_id IS NOT NULL OR ${reportProof})`;
const dated = "s.match_date IS NOT NULL AND s.postponement_status<>'pending'";
const finished = `(${dated} AND (s.completion_confirmed_at IS NOT NULL OR COALESCE(${proof},0)))`;
// China-standard wall clock, regardless of the MySQL session's time zone.
const due = `IF(s.match_time IS NULL, s.match_date<DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR),
  TIMESTAMP(s.match_date,COALESCE(s.match_end_time,s.match_time))<=UTC_TIMESTAMP()+INTERVAL 8 HOUR)`;
const waiting = `(${dated} AND NOT ${finished} AND ${due})`;
const mainMissing = "COALESCE(mr.main_report_status,'draft')<>'submitted'";
const mainStarted = `(mr.main_report_started_at IS NOT NULL OR NULLIF(mr.fourth_official_image_path,'') IS NOT NULL
    OR COALESCE(JSON_LENGTH(mr.fourth_official_image_paths),0)>0 OR
    EXISTS(SELECT 1 FROM report_section_history h WHERE h.report_id=mr.id AND h.section='main' AND h.operation IN ('save','baseline','upload_image')))`;
const supervisorMissing = "s.supervisor_required=1 AND COALESCE(mr.supervisor_review_status,'draft')<>'submitted'";
const filters = {
  confirmed:finished, verify:waiting,
  missing:`(${finished} AND (${mainMissing} OR (${supervisorMissing})))`,
  main:`(${finished} AND ${mainMissing})`, supervisor:`(${finished} AND ${supervisorMissing})`
};
const columns = `(SELECT CONCAT(f.stage_name,IF(f.group_key IS NULL,'',CONCAT(' · ',f.group_key))) FROM edition_fixture_tags f WHERE f.schedule_id=s.id) edition_stage, ${manualScoreSql('s')} completion_score, EXISTS(SELECT 1 FROM schedule_completion_events ce WHERE ce.schedule_id=s.id) completion_has_history,
  CASE WHEN NOT (${dated}) THEN 'pending'
  WHEN ${finished} THEN 'confirmed' WHEN ${due} THEN 'verify' ELSE 'upcoming' END completion_state,
  CASE WHEN result.report_id IS NOT NULL THEN 'result' WHEN ${reportProof} THEN 'report'
       WHEN s.completion_confirmed_at IS NOT NULL THEN 'manual' END completion_source,
  COALESCE(DATE_FORMAT(COALESCE(result.published_at,mr.main_report_submitted_at,mr.supervisor_review_submitted_at,
    (SELECT MIN(h.created_at) FROM report_section_history h WHERE h.report_id=mr.id AND h.operation='submit'),
    (SELECT MIN(e.created_at) FROM report_actor_events e WHERE e.report_id=mr.id AND e.operation IN ('submit_main','submit_supervisor'))), '%Y-%m-%d'),
    LEFT(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(main_section.original_submission,'$.submitted_at')),'null'),10),
    LEFT(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(supervisor_section.original_submission,'$.submitted_at')),'null'),10),
    DATE_FORMAT(s.completion_confirmed_at+INTERVAL 8 HOUR,'%Y-%m-%d')) completion_record_date,
  ${mainStarted} completion_main_started,
  (mr.supervisor_review_started_at IS NOT NULL OR EXISTS(SELECT 1 FROM report_section_history h
    WHERE h.report_id=mr.id AND h.section='supervisor' AND h.operation IN ('save','baseline'))) completion_supervisor_started`;

function reportState(status, started) {
  if (status === 'submitted' || status === 'returned') return status;
  return started ? 'draft' : 'unsubmitted';
}
function describe(row) {
  if (!row.completion_state) return undefined;
  return {
    state:row.completion_state, source:row.completion_source || null, score:parseJson(row.completion_score) || null,
    has_history:Boolean(row.completion_has_history), manual:Boolean(row.completion_confirmed_at), recorded_date:row.completion_record_date || null,
    main:reportState(row.report_main_status,row.completion_main_started),
    supervisor:row.supervisor_required ? reportState(row.report_supervisor_status,row.completion_supervisor_started) : null
  };
}
module.exports = {joins, columns, filters, describe, manualScoreSql, normalizeManualScore, mainStarted, mainMissing};
