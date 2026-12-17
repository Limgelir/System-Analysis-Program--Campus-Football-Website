import assert from 'node:assert/strict'
import {test} from 'node:test'
import {parseGroupReport,teamOrder,scoresFor,matchDate,eventRows,buildEvent,rosterChoices,splitGroupReports} from '../src/utils/groupReport.js'
const s={team_a_id:3,team_b_id:4,team_a_name_snapshot:'云杉学院',team_b_name_snapshot:'晴川学院',match_date:'2026-04-12'}
const body=score=>['比赛报告','场序76#友谊杯','日期与时间：','4月12日16:20-17:20','对阵双方及比分：',score,'裁判员：主裁甲','第一助理裁判：助理乙','第四官员：四官丙'].join('\n')
test('P03按实际日期和球队反向匹配，PK、群报场序与缺省监督',()=>{
  const p=parseGroupReport(body('晴川学院1:0云杉学院')+'\n进球：\n晴川学院：\n7号球员甲 16‘ p\n纪律处罚：无')
  assert.equal(p.order,'76');assert.equal(matchDate(p,s),true);assert.equal(teamOrder(p,s),1)
  assert.equal(scoresFor(p.score,1).away_score,1);assert.equal(p.officials.supervisor,undefined);assert.equal(p.sections.cards,'none')
  const rosters={4:[{id:31,player_name:'球员甲',jersey_number:7}]}
  const [r]=eventRows(p,s,1,rosters,{})
  assert.equal(r.selected,true);assert.equal(buildEvent(r,s,rosterChoices(rosters)).goal_type,'penalty')
})
test('两种点球写法、常规时间进球与补时、对方乌龙和名单冲突',()=>{
  for(const score of ['晴川学院 1（2）:1（3）云杉学院','晴川学院 1:1(2:3) 云杉学院','晴川学院1:1云杉学院 (2:3)']){
    const p=parseGroupReport(body(score));assert.deepEqual(p.score.penalties,[2,3]);assert.equal(scoresFor(p.score,1).home_penalty_score,3)
  }
  const p=parseGroupReport(body('晴川学院0:2云杉学院')+'\n进球：\n晴川学院：\n7号 球员甲 35’+2’（OG）\n云杉学院：\n9号 球员乙 42′\n纪律处罚：\n云杉学院：\n9号 球员乙 47′ YC（SPA）')
  const rosters={4:[{id:1,jersey_number:7,player_name:'球员甲'}],3:[{id:2,jersey_number:9,player_name:'球员丙'}]}
  const rows=eventRows(p,s,1,rosters,{})
  assert.deepEqual([rows[0].minute_base,rows[0].minute_extra],[35,2])
  assert.equal(buildEvent(rows[0],s,rosterChoices(rosters)).credited_team_id,3)
  assert.equal(rows[1].selected,false);assert.equal(rows[2].type,'yellow');assert.equal(rows[2].description,'SPA')
})
test('弃权、漏填、多个进球及重复版本',()=>{
  const p=parseGroupReport(body('云杉学院 6:1青禾学院(弃权)')+"\n进球：\n云杉学院：\n10号 球员丁 8' 12' 14' 17'")
  assert.equal(scoresFor(p.score,0).forfeit_side,'away');assert.equal(p.sections.cards,undefined)
  assert.deepEqual(p.events.map(e=>e.minute_base),[8,12,14,17])
  assert.throws(()=>parseGroupReport(body('a1:0b')+'\n'+body('b2:1a')),/一个版本/)
})
test('管理员批量识别保留报告内空行，分开不同版本和微信时间戳',()=>{
  const a=body('云杉学院 0:0 晴川学院')+'\n\n进球：无\n\n纪律处罚：无'
  const parts=splitGroupReports(a+'\n\n主裁乙\n2026年04月12日 20:38\n'+a.replace('76#','77#'))
  assert.deepEqual(parts.map(p=>parseGroupReport(p).order),['76','77'])
  assert.equal(parseGroupReport(parts[0]).warnings.length,0)
})
