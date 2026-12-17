const { readMatchTime } = require('./matchTime');

// Dates and times are China-standard wall-clock values from the database.
function kickoffTime(schedule = {}) {
  const date = schedule.match_date;
  const time = readMatchTime(schedule.match_time);
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !time) return null;
  return `${date} ${time}:00`;
}

function kickoffReached(schedule, serverTime) {
  const kickoff = kickoffTime(schedule);
  if (!kickoff || typeof serverTime !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(serverTime)) return null;
  return serverTime >= kickoff;
}

async function clearMatchSignups(connection, scheduleId) {
  // The caller holds the schedule row lock shared by signup and assignment writes.
  await connection.execute(`DELETE e FROM referee_match_signup_events e
    INNER JOIN referee_match_signups s ON s.id=e.signup_id WHERE s.schedule_id=?`, [scheduleId]);
  await connection.execute('DELETE FROM referee_match_signups WHERE schedule_id=?', [scheduleId]);
}

function decision(schedule = {}, serverTime = schedule.delete_checked_at) {
  const kickoff = kickoffTime(schedule);
  const code = !schedule.id ? 'SCHEDULE_NOT_FOUND' : null;
  return {can_delete:!code,rule:'admin-any-time',reason_code:code,reason_message:code?'赛程不存在':null,
    kickoff_at:kickoff?kickoff.replace(' ','T')+'+08:00':null,
    checked_at:serverTime?serverTime.replace(' ','T')+'+08:00':null};
}

async function clearReport(connection, reportId) {
  if (!reportId) return [];
  const [reports] = await connection.execute('SELECT fourth_official_image_path,fourth_official_image_paths FROM match_reports WHERE id=?',[reportId]);
  const [snapshots] = await connection.execute("SELECT JSON_EXTRACT(before_snapshot,'$.data') AS old_data,JSON_EXTRACT(after_snapshot,'$.data') AS new_data FROM report_section_history WHERE report_id=?",[reportId]);
  const {reportImagePaths}=require('./reportUpload');
  const {parseJson}=require('./reportHistory');
  const paths=reports.flatMap(reportImagePaths);
  for(const row of snapshots)for(const data of [row.old_data,row.new_data])paths.push(...reportImagePaths(parseJson(data)));
  // Explicit ordering preserves the existing RESTRICT keys for all other workflows.
  for (const table of ['competition_discipline_events','match_publications','report_actor_events','report_section_states','report_section_history','match_referee_stats','match_referee_reviews','match_cards','match_goals']) {
    await connection.execute(`DELETE FROM ${table} WHERE report_id=?`,[reportId]);
  }
  await connection.execute('DELETE FROM match_reports WHERE id=?',[reportId]);
  return [...new Set(paths.filter(p=>typeof p==='string'&&/^\/uploads\/reports\/[^/\\]+\.(?:png|jpe?g)$/i.test(p)))];
}

async function clearUnreferencedImages(connection, paths) {
  // Run only after commit: rollback must never remove a report's live attachments.
  for (const file of paths) {
    const [[row]]=await connection.execute(`SELECT
      (SELECT COUNT(*) FROM match_reports WHERE fourth_official_image_path=? OR JSON_CONTAINS(fourth_official_image_paths,JSON_QUOTE(?))) +
      (SELECT COUNT(*) FROM report_section_history WHERE JSON_UNQUOTE(JSON_EXTRACT(before_snapshot,'$.data.fourth_official_image_path'))=? OR JSON_UNQUOTE(JSON_EXTRACT(after_snapshot,'$.data.fourth_official_image_path'))=? OR JSON_CONTAINS(before_snapshot,JSON_QUOTE(?),'$.data.fourth_official_image_paths') OR JSON_CONTAINS(after_snapshot,JSON_QUOTE(?),'$.data.fourth_official_image_paths')) AS n`,Array(6).fill(file));
    if (!Number(row.n)) await require('./reportUpload').removeManagedReportUpload(file);
  }
}

module.exports = { kickoffTime, kickoffReached, decision, clearMatchSignups, clearReport, clearUnreferencedImages };
