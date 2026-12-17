module.exports = {
  version: '0037', name: 'discipline_and_report_images',
  description: '纪律调整、非球员领队记牌和多张记录单图片',
  rollback: '旧图片路径及名单记录保留；恢复升级前备份或前向修复。',
  async up(c) {
    async function add(table, column, type) {
      const [found] = await c.query('SHOW COLUMNS FROM ' + table + ' LIKE ?', [column]);
      if (!found.length) await c.query('ALTER TABLE ' + table + ' ADD ' + column + ' ' + type);
    }
    await add('match_reports','fourth_official_image_paths','JSON DEFAULT NULL');
    await add('match_cards','manager_key','VARCHAR(64) DEFAULT NULL');
    await add('match_cards','manager_name','VARCHAR(100) DEFAULT NULL');
    await c.query('ALTER TABLE match_cards MODIFY team_player_id INT DEFAULT NULL');
    await c.query("ALTER TABLE competition_discipline_events MODIFY operation ENUM('report','reset','adjust','edit') NOT NULL");
  }
};
