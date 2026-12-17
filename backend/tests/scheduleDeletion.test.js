const test=require('node:test');
const assert=require('node:assert/strict');
const {kickoffTime,kickoffReached}=require('../utils/scheduleDeletion');

test('赛程替换仍按中国标准时间区分是否开球',()=>{
  const match={match_date:'2026-09-24',match_time:'17:35:00'};
  assert.equal(kickoffTime(match),'2026-09-24 17:35:00');
  assert.equal(kickoffReached(match,'2026-09-24 17:34:59'),false);
  assert.equal(kickoffReached(match,'2026-09-24 17:35:00'),true);
  assert.equal(kickoffReached(match,'2026-09-24 17:35:01'),true);
});

test('管理员可随时删除，不受开球时间、报告状态、赛季状态和时钟限制',()=>{
  const {decision}=require('../utils/scheduleDeletion');
  const schedule={id:1,match_date:'2026-09-24',match_time:'17:35',main_referee_id:2,signup_count:3,report_main_status:'submitted'};
  for(const time of [undefined,'2026-09-24 17:34:59','2026-09-24 17:35:00','2026-10-25 12:00:00']){
    const result=decision(schedule,time);
    assert.equal(result.can_delete,true);assert.equal(result.rule,'admin-any-time');assert.equal(result.reason_code,null);
  }
  assert.equal(decision({...schedule,match_time:null,is_active:0}).can_delete,true);
  assert.equal(decision({id:1,match_date:null,match_time:null}).can_delete,true);
  assert.equal(decision({}).reason_code,'SCHEDULE_NOT_FOUND');
});

test('跨日和午夜开球不会被浏览器或进程时区改变',()=>{
  const match={match_date:'2026-09-25',match_time:'00:00'};
  assert.equal(kickoffReached(match,'2026-09-24 23:59:59'),false);
  assert.equal(kickoffReached(match,'2026-09-25 00:00:00'),true);
  assert.equal(kickoffReached(match,'2026-09-26 00:00:00'),true);
  assert.equal(kickoffReached({match_date:'2026-09-25',match_time:null},'2026-09-24 12:00:00'),null);
});
