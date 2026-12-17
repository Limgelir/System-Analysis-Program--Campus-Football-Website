const { transaction } = require('../utils/playerWorkflow');
const { resolveSeasonScope } = require('../utils/seasonScope');
const { text, invalid } = require('../utils/listQuery');
const { ROLES, hydrate } = require('../utils/officialAssignments');
const { isFutsal, roleRequired } = require('../utils/officialRequirements');
const { displayMatchTime } = require('../utils/matchTime');
const completion = require('../utils/matchCompletion');

async function read(options) {
  if (options.season_id === undefined) throw invalid('请选择要导出的赛季');
  const matchType = text(options.match_type, '比赛类型', 50);
  if (options.match_type !== undefined && !matchType) throw invalid('请选择有效的比赛类型');
  return transaction(async c => {
    const { selected_season: season } = await resolveSeasonScope(c, options.season_id);
    const [[clock]] = await c.query("SELECT DATE_FORMAT(UTC_TIMESTAMP()+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i') AS generated_at");
    const [matches] = await c.execute(`SELECT s.id, s.match_type, s.field_order, s.match_date, s.match_time,
      s.match_end_time, s.futsal, s.fourth_required, s.supervisor_required,
      ${ROLES.map(role => 's.'+role.field+', s.'+role.name+'_snapshot').join(', ')}
      FROM match_schedules s LEFT JOIN match_reports mr ON mr.schedule_id=s.id ${completion.joins}
      WHERE s.season_id=? ${matchType ? 'AND s.match_type=?' : ''} AND ${completion.filters.confirmed}
      ORDER BY s.match_type, s.match_date, s.match_time IS NULL, s.match_time, s.field_order_sort, s.field_order, s.id`,
    matchType ? [season.id, matchType] : [season.id]);
    await hydrate(c, matches);
    const ids = [...new Set(matches.flatMap(m => ROLES.map(r => m[r.field])).filter(Boolean))];
    const [refs] = ids.length ? await c.query(`SELECT r.id, r.name, COALESCE(l.primary_id,r.id) person_id,
      COALESCE(p.name,r.name) person_name FROM referee r
      LEFT JOIN account_identity_links l ON l.role='referee' AND l.history_id=r.id
      LEFT JOIN referee p ON p.id=l.primary_id WHERE r.id IN (?)`, [ids]) : [[]];
    return { season: season.season_name, matchType, generated: clock.generated_at,
      ...tables(matches, new Map(refs.map(ref => [ref.id, ref]))) };
  });
}

// The two tables are built from the same effective slots, including legacy schedules
// that still carry an assigned system referee in a role column.
function tables(matches, systemRefs) {
  const people = new Map(), formats = new Map(), details = [];
  for (const match of matches) {
    const type = match.match_type;
    if (!formats.has(type)) formats.set(type, new Set());
    const officials = new Map(match.officials.map(a => [a.role, a]));
    const names = ROLES.map(role => {
      const futsalOnly = role.code === 'second' || role.code === 'timekeeper';
      if (role.code !== 'main' && role.code !== 'supervisor' && futsalOnly !== isFutsal(match)) return '—';
      formats.get(type).add(role.code);
      if (!roleRequired(match, role.code)) return role.code === 'fourth' ? '无需第四官员' : '无需监督';
      const assignment = officials.get(role.code);
      const external = assignment?.source_type === 'external';
      const refId = assignment?.referee_id ?? match[role.field];
      const id = external ? assignment.external_referee_id : refId;
      if (!id) return '未选派';
      const ref = external ? null : systemRefs.get(id);
      const key = external ? 'external:'+id : 'system:'+(ref?.person_id ?? id);
      const name = assignment?.name_snapshot || match[role.name+'_snapshot'] || ref?.name;
      if (!people.has(key)) people.set(key, {name: ref?.person_name || name, total: 0, types: new Map()});
      const person = people.get(key);
      if (!person.types.has(type)) person.types.set(type, new Map());
      const counts = person.types.get(type);
      counts.set(role.code, (counts.get(role.code) || 0) + 1);
      person.total++;
      return name;
    });
    details.push([type, match.field_order, new Date(match.match_date+'T00:00:00Z'),
      displayMatchTime(match.match_time, match.match_end_time), ...names]);
  }
  const summary = [];
  const collator = new Intl.Collator('zh-CN', {numeric:true});
  for (const person of [...people.values()].sort((a,b) => collator.compare(a.name,b.name))) {
    let first = true;
    for (const [type, counts] of person.types) {
      const subtotal = [...counts.values()].reduce((sum, n) => sum+n, 0);
      summary.push([person.name, first ? person.total : null, type, subtotal,
        ...ROLES.map(r => formats.get(type).has(r.code) ? counts.get(r.code) || 0 : '—')]);
      first = false;
    }
  }
  return {details, summary};
}

module.exports = { read };
