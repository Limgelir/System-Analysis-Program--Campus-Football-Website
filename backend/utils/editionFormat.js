const {businessError}=require('./playerRules');
const kinds=['league','groups','playoff','knockout'];
const tieRules=['points','head_points','head_wins','head_difference','head_goals','difference','goals','wins','red_fewer','red_more','yellow_fewer','draw','extra_game'];
const ranking=['head_points','head_difference','head_goals','difference','goals','red_fewer','yellow_fewer','draw'];
const group=(id,size,cycles,qualify)=>({id,name:id,size,cycles,qualify,teams:[]});
const stage=(id,name,kind,options={})=>({id,name,kind,groups:[],ties:[],extraPlaces:[],drawPools:[],drawResults:[],legs:1,
  draw:false,awayGoals:false,rulings:{bothForfeit:'organizer',withdrawal:'organizer',cancelled:'exclude',note:''},decision:'penalties',numbering:null,counts:{standings:kind==='league'||kind==='groups',scorers:true,cleanSheets:true},...options});
const tie=(id,home,away)=>({id,home,away});
const sequence=(prefix,start=1)=>({prefix,start});
const rules=shootout=>({points:{win:3,draw:1,loss:0,penaltyWin:shootout?2:null,penaltyLoss:shootout?1:null,
  forfeitWin:3,forfeitLoss:0,doubleForfeit:0},tiebreak:[...ranking],reapply:null,crossRanking:[],unequalGroups:null});
function template(key='blank'){
  const result={schema:1,numbering:sequence(''),stages:[],pending:[],discipline:{clearResidualYellowBefore:[]}};
  result.scorerTiebreak=['friendship','campus'].includes(key)?'league':'shared';
  if(key==='blank') return result;
  const league=stage('league','循环赛','league',{...rules(true)});
  if(key==='friendship'){
    result.numbering=sequence('Y');league.groups=[group('A',8,1,0)];result.stages=[league];
    result.pending=['确认红牌排序方向','确认多队同分后的重比方式'];
  } else if(key==='campus'){
    league.groups=[{...group('A',9,1,4),numbering:sequence('SD')},{...group('B',5,2,3),numbering:sequence('JD')}];
    result.stages=[league,stage('playoff','出线附加赛','playoff',{legs:2,homeOrder:'draw',ties:[tie('P1','A.5','B.4')]}),
      stage('quarter','四分之一决赛','knockout',{legs:2,homeOrder:'higher_rank_away_first',ties:[
        tie('Q1','A.1','win.P1'),tie('Q2','B.1','A.4'),tie('Q3','A.2','B.3'),tie('Q4','B.2','A.3')]}),
      stage('semi','半决赛','knockout',{legs:2,homeOrder:'higher_rank_away_first',ties:[tie('S1','win.Q1','win.Q2'),tie('S2','win.Q3','win.Q4')]}),
      stage('third','三四名赛','knockout',{ties:[tie('T1','lose.S1','lose.S2')]}),
      stage('final','决赛','knockout',{ties:[tie('F1','win.S1','win.S2')]})];
    result.discipline.clearResidualYellowBefore=['quarter'];
    result.pending=['确认红牌排序、多队同分及后续签表','确认附加赛及淘汰赛场序'];
  } else if(key==='cup'){
    result.numbering=sequence('SZ');const groups='ABCDEFG'.split('');const first=stage('groups','小组赛','groups',{...rules(false),groups:groups.map(id=>group(id,4,1,2)),extraPlaces:[{rank:3,count:2}]});
    first.rulings.bothForfeit='void_zero';first.decision='draw';first.tiebreak[0]='head_wins';first.tiebreak[first.tiebreak.length-1]='draw';
    const round=stage('last16','十六强','knockout',{draw:true,drawPools:[
      {id:'seed',slots:[...groups.map(g=>g+'.1'),'best.2.1']},
      {id:'other',slots:[...Array.from({length:6},(_,i)=>'best.2.'+(i+2)),'best.3.1','best.3.2']}],
      ties:Array.from({length:8},(_,i)=>tie('R'+(i+1),'draw.seed.'+(i+1),'draw.other.'+(i+1)))});
    const next=(id,name,previous,prefix,n)=>stage(id,name,'knockout',{ties:Array.from({length:n},(_,i)=>tie(prefix+(i+1),'win.'+previous+(2*i+1),'win.'+previous+(2*i+2)))});
    result.stages=[first,round,next('quarter','四分之一决赛','R','Q',4),next('semi','半决赛','Q','S',2),
      stage('third','三四名赛','knockout',{ties:[tie('T1','lose.S1','lose.S2')]}),next('final','决赛','S','F',1)];
    result.pending=['确认最好第二及最好第三的跨组排序','确认同分末项、迟到弃权规定及实际签表'];
  } else if(key==='women'){
    league.groups=[group('A',4,2,4)];result.numbering=sequence('N');result.stages=[league,
      stage('semi','交叉半决赛','knockout',{ties:[tie('S1','A.1','A.4'),tie('S2','A.2','A.3')]}),
      stage('final','决赛','knockout',{ties:[tie('F1','win.S1','win.S2')]})];
    league.points=null;league.tiebreak=[];for(const s of result.stages)s.decision=null;result.pending=['确认小组计分、同分排序和淘汰赛平局处理'];
  } else throw businessError('未知赛制模板');
  return result;
}
const templates=[['blank','空白赛制'],['friendship','友谊杯八人制'],['campus','校园组十一人制'],['cup','秋季足协杯'],['women','校园组女子五人制']];
module.exports={template,templates,kinds,tieRules,group,stage};
