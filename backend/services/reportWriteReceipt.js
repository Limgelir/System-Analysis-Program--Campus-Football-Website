const pool = require('../db');
const {createBusinessError} = require('../utils/scheduleValidator');

function key(scheduleId, viewer, requestId) {
  if (typeof requestId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestId)) {
    throw createBusinessError('报告请求编号无效');
  }
  return [scheduleId, viewer.role, viewer.id, requestId];
}
async function record(c, scheduleId, viewer, requestId, outcome) {
  try {
    await c.execute('INSERT INTO report_write_receipts(schedule_id,actor_role,actor_id,request_id,outcome) VALUES(?,?,?,?,?)',
      [...key(scheduleId,viewer,requestId),outcome]);
  } catch (e) {
    if (e.code !== 'ER_DUP_ENTRY') throw e;
    throw createBusinessError('本次请求已经处理或超时终止，请核对回执',{statusCode:409});
  }
}

// The unique key waits for an in-flight commit. A lookup that wins the race
// fences the late upload so that “unsaved” is a definitive answer.
async function resolve(scheduleId, viewer, requestId) {
  const params = key(scheduleId,viewer,requestId);
  await require('./reportService').getReportByScheduleId(scheduleId,viewer);
  await pool.execute(`INSERT INTO report_write_receipts(schedule_id,actor_role,actor_id,request_id,outcome)
    VALUES(?,?,?,?,'cancelled') ON DUPLICATE KEY UPDATE request_id=VALUES(request_id)`, params);
  const [[row]] = await pool.execute('SELECT outcome FROM report_write_receipts WHERE schedule_id=? AND actor_role=? AND actor_id=? AND request_id=?', params);
  return row;
}
module.exports = {record,resolve};
