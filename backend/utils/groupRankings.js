function teamRow(id, name) {
  return {id, name, played:0, wins:0, draws:0, losses:0, shootoutWins:0, shootoutLosses:0,
    goals:0, against:0, difference:0, points:0, reds:0, yellows:0, cardsKnown:true};
}

function addResult(row, match, home, rules) {
  const {score, cards} = match;
  const own = home ? score.home_score : score.away_score;
  const against = home ? score.away_score : score.home_score;
  const side = home ? 'home' : 'away';
  row.played++;
  if (score.forfeit_side !== 'both') {
    row.goals += own;
    row.against += against;
    row.difference = row.goals - row.against;
    const forfeit = ['home','away'].includes(score.forfeit_side);
    const outcome = forfeit ? (score.forfeit_side === side ? -1 : 1) : Math.sign(own-against);
    if (outcome > 0) { row.wins++; row.points += forfeit ? rules.forfeitWin : rules.win; }
    else if (outcome < 0) { row.losses++; row.points += forfeit ? rules.forfeitLoss : rules.loss; }
    else {
      row.draws++;
      if (rules.penaltyWin == null) row.points += rules.draw;
      else {
        const homeWon = score.home_penalty_score > score.away_penalty_score;
        if (homeWon === home) { row.shootoutWins++; row.points += rules.penaltyWin; }
        else { row.shootoutLosses++; row.points += rules.penaltyLoss; }
      }
    }
  }
  if (cards == null) row.cardsKnown = false;
  else {
    const rawId = home ? match.team_a_id : match.team_b_id;
    for (const card of cards.filter(c => c.team_id === rawId)) {
      if (card.card_type === 'red') row.reds++;
      if (card.card_type === 'yellow') row.yellows++;
    }
  }
}

function metric(row, key) {
  if (['yellow_fewer','red_fewer','red_more'].includes(key) && !row.cardsKnown) return null;
  const values = {points:row.points, wins:row.wins, difference:row.difference, goals:row.goals,
    red_fewer:-row.reds, red_more:row.reds, yellow_fewer:-row.yellows};
  return values[key] ?? null;
}

// Each bucket stays tied until a published rule resolves it. Names only order display within a tie.
function partition(rows, value) {
  const bins = new Map();
  for (const row of rows) {
    const n = value(row);
    if (n == null) return null;
    if (!bins.has(n)) bins.set(n, []);
    bins.get(n).push(row);
  }
  return [...bins.keys()].sort((a,b)=>b-a).map(n=>bins.get(n));
}
function flattenRanks(bins) {
  let offset = 0;
  return bins.flatMap(({rows, reason}) => {
    const rank = offset+1;
    offset += rows.length;
    return rows.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN')||a.id-b.id)
      .map(r=>({...r,rank,tied:rows.length>1,reason:reason||''}));
  });
}

function orderGroup(teams, matches, stage, unresolvedLeagueRules) {
  const rankRules = ['points', ...(stage.tiebreak||[])];
  const firstHead = rankRules.findIndex(r=>r.startsWith('head_'));
  function solve(rows, i, headTable, headSize, reapply) {
    if (rows.length<2) return [{rows}];
    const key = rankRules[i];
    if (!key || key==='draw' || key==='extra_game') return [{rows,reason:'名次待组委会裁定'}];
    const head = key.startsWith('head_');
    if (head && !headTable) {
      headTable = new Map(rows.map(r=>[r.id,teamRow(r.id,r.name)]));
      headSize = rows.length;
      for (const match of matches) {
        if (headTable.has(match.homeId) && headTable.has(match.awayId)) {
          addResult(headTable.get(match.homeId),match,true,stage.points);
          addResult(headTable.get(match.awayId),match,false,stage.points);
        }
      }
    }
    if (!head && headTable && headSize>rows.length && reapply) return solve(rows,firstHead,null,0,reapply);
    const bins=partition(rows, r=>head ? metric(headTable.get(r.id),key.slice(5)) : metric(r,key));
    if (!bins) return [{rows,reason:'同分所需数据待核'}];
    if (unresolvedLeagueRules && ['red_fewer','red_more'].includes(key) && bins.length>1)
      return [{rows,reason:'联赛红牌排序方向待裁定'}];
    return bins.flatMap(bin=>solve(bin,i+1,head?headTable:null,headSize,reapply));
  }
  if (!unresolvedLeagueRules) return flattenRanks(solve(teams,0,null,0,stage.reapply));
  // Old league templates preselected reapplication. Only rely on it if both interpretations agree.
  return flattenRanks(partition(teams,r=>r.points).flatMap(peers=>{
    const a=solve(peers,1,null,0,true), b=solve(peers,1,null,0,false);
    const signature=bins=>JSON.stringify(bins.map(x=>x.rows.map(r=>r.id).sort((m,n)=>m-n)));
    return signature(a)===signature(b) ? a : [{rows:peers,reason:'多人同分重比方式待裁定'}];
  }));
}

function crossRanks(candidates, stage) {
  const uneven = new Set(stage.groups.map(g=>g.size)).size>1;
  function compare(rows,i) {
    if (rows.length<2) return [{rows}];
    const key=stage.crossRanking?.[i];
    if (!key || ['extra_game','draw'].includes(key)) return [{rows,reason:'跨组同分待裁定'}];
    if (uneven && stage.unequalGroups!=='per_game') return [{rows,reason:'不同组规模的可比场次待核'}];
    const bins=partition(rows,r=>{
      const value=metric(r,key);
      return uneven && value!=null ? (r.played ? value/r.played : null) : value;
    });
    return bins ? bins.flatMap(bin=>compare(bin,i+1)) : [{rows,reason:'跨组比较所需数据待核'}];
  }
  return flattenRanks(compare(candidates,0));
}
module.exports={teamRow,addResult,orderGroup,crossRanks};
