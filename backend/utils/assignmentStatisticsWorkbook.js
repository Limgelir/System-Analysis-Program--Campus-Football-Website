const writeExcelFile = require('write-excel-file/node');
const { ROLES } = require('./officialAssignments');

const roleHeaders = ROLES.map(r => r.code === 'main' ? '主裁判' : r.label.replace('助理裁判员', '助理裁判'));
const ink = '#243E50', divider = '#AEC1CC';

function sheet(data, {name, headers, widths, rows, note, summary=false}) {
  const heading = [...headers, ...roleHeaders];
  const columnWidths = [...widths,...roleHeaders.map(() => 20)];
  const title = {value:data.season+'　/　'+(data.matchType || '全部赛事'), columnSpan:heading.length,
    fontWeight:'bold', fontSize:14, textColor:ink, bottomBorderColor:divider, height:28};
  const subtitle = {value:'截至 '+data.generated+'（北京时间） · 已确认完赛　｜　'+note,
    columnSpan:heading.length, textColor:'#586E79', height:23};
  const contents = [[], [null,title], [null,{value:name,fontWeight:'bold'}], [], [null,subtitle],
    [null,...heading.map(value => ({value,fontWeight:'bold',backgroundColor:ink,textColor:'#FFFFFF',
      align:'center',alignVertical:'center',height:25}))]];
  let group = 0;
  rows.forEach((row,index) => {
    const first = summary ? row[1] !== null : index === 0 || row[0] !== rows[index-1][0];
    if (first) group++;
    // Long event and referee names must remain readable when adjacent roles are filled.
    const lines = Math.max(1,...row.map((value,col) => typeof value === 'string'
      ? Math.ceil(value.replace(/[^\x00-\xff]/gu,'xx').length / (columnWidths[col]-2)) : 1));
    contents.push([null,...row.map((value,col) => ({
      value, height:20*lines, wrap:true, alignVertical:'center', align:col===0 || (summary && col===2) ? 'left' : 'center',
      ...(group%2===0 ? {backgroundColor:'#F3F6F7'} : {}),
      ...(first ? {topBorderColor:divider} : {}),
      ...(summary && first && col<2 ? {fontWeight:'bold'} : {}),
      ...(summary && first && col===1 ? {backgroundColor:'#EAF1F4'} : {})
    }))]);
  });
  return {sheet:name, data:contents, showGridLines:false, stickyRowsCount:6,
    dateFormat:'yyyy-mm-dd', orientation:'landscape',
    columns:[3,...columnWidths].map(width => ({width}))};
}

function workbook(data) {
  const details = sheet(data, {name:'场次明细', headers:['比赛类型','场序','比赛日期','比赛时间'],
    widths:[34,14,16,18], rows:data.details, note:'每行一场。横线表示本场不设该岗位。'});
  const stats = sheet(data, {name:'裁判执法统计', headers:['裁判姓名','执法总次数','比赛类型','赛事小计'],
    widths:[26,15,34,14], rows:data.summary, summary:true, note:'每个岗位记 1 次，同场兼任累计。个人总数列在该姓名首行。'});
  return writeExcelFile([details,stats], {fontFamily:'Microsoft YaHei',fontSize:10}).toBuffer();
}
module.exports = {workbook};
