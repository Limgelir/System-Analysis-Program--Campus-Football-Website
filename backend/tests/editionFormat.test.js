const {test}=require('node:test');
const assert=require('node:assert/strict');
const {template,stage}=require('../utils/editionFormat');
const {validate}=require('../utils/editionValidation');
function fill(spec){
  let next=1;const ids=[];
  for(const s of spec.stages){
    for(const g of s.groups){g.teams=Array.from({length:g.size},()=>next++);ids.push(...g.teams);}
    if(s.groups.length){s.reapply=true;s.crossRanking=['points','difference','goals','draw'];}
  }
  spec.pending=[];return ids;
}
test('三种规程的循环场数、席位及主客场可以分别配置，女子赛制保留待定事项',()=>{
  for(const [key,counts] of [['friendship',[28]],['campus',[36,20]],['cup',Array(7).fill(6)]]){
    const spec=template(key);assert.ok(validate(spec).length);
    assert.deepEqual(spec.stages[0].groups.map(g=>g.size*(g.size-1)*g.cycles/2),counts);
    assert.deepEqual(validate(spec,fill(spec)),[]);
  }
  const women=template('women');assert.deepEqual(women.stages.map(s=>s.id),['league','semi','final']);fill(women);
  assert.ok(validate(women).some(issue=>issue.includes('积分规则')));
});
test('不同组直接出线数、最好第三席位以及半决赛重新抽签，拒绝多取和循环依赖',()=>{
  const spec=template('cup'),ids=fill(spec);
  const [groups,round,,semi]=spec.stages;
  const sideA=round.drawPools[0],sideB=round.drawPools[1];
  groups.groups[0].qualify=3;groups.extraPlaces[0].count=1;
  // A组第三直接晋级，其余六组竞争一个最好第三。
  sideB.slots=sideB.slots.map(slot=>slot==='best.3.2'?'A.3':slot);
  semi.draw=true;semi.drawPools=[{id:'winners',slots:['win.Q1','win.Q2','win.Q3','win.Q4']}];
  semi.ties=[{id:'S1',home:'draw.winners.1',away:'draw.winners.2'},{id:'S2',home:'draw.winners.3',away:'draw.winners.4'}];
  assert.deepEqual(validate(spec,ids),[]);
  sideA.slots[0]='best.3.5';assert.ok(validate(spec,ids).some(m=>m.includes('来源无效')));
  sideA.slots[0]='win.F1';assert.ok(validate(spec,ids).some(m=>m.includes('来源无效')));
  spec.stages.push(stage('semi','第二个半决赛','knockout'));assert.throws(()=>validate(spec,ids),/唯一/);
});
