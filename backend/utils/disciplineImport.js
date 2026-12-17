const XLSX=require('xlsx');
const {businessError}=require('./playerRules');
const headers=['球队','身份','姓名','球衣号码','操作','黄牌','红牌','剩余停赛','原因'];
function parseDiscipline(buffer){
  let book;
  try{book=XLSX.read(buffer,{type:'buffer',sheets:0,sheetRows:1002});}
  catch{throw businessError('无法读取 Excel，请使用纪律调整模板');}
  const sheet=book.Sheets[book.SheetNames[0]];
  if(!sheet?.['!ref'])throw businessError('首张工作表为空');
  const range=XLSX.utils.decode_range(sheet['!fullref']||sheet['!ref']);
  if(range.e.r>1000||range.e.c!==headers.length-1)throw businessError('请保留模板的9列，每次最多1000行数据');
  const cell=(row,col)=>sheet[XLSX.utils.encode_cell({r:row,c:col})];
  if(headers.some((h,i)=>cell(0,i)?.v!==h))throw businessError('列名或顺序有误，请下载纪律调整模板');
  const rows=[];
  for(let r=1;r<=range.e.r;r++){
    const cells=headers.map((_,i)=>cell(r,i));
    if(cells.some(c=>c?.f))throw businessError('第 '+(r+1)+' 行含公式，请粘贴为值');
    const values=cells.map(c=>String(c?.v??'').trim());
    if(values.every(v=>!v))continue;
    const [team,role,name,number,mode,yellow,red,remaining,reason]=values;
    const count=v=>v===''?null:/^\d+$/.test(v)?Number(v):NaN;
    rows.push({line:r+1,team,role,name,number,mode,yellow:count(yellow),red:count(red),remaining:count(remaining),reason});
  }
  return rows;
}
module.exports={parseDiscipline};
