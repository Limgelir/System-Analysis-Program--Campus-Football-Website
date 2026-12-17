module.exports = {
  version: '0044', name: 'edition_rankings', description: '赛事榜单公开设置与逐场统计裁定',
  rollback: '可在管理端关闭三个榜单。保留逐场统计裁定。',
  async up(c) {
    const [columns] = await c.query("SHOW COLUMNS FROM competition_editions LIKE 'ranking_visibility'");
    if (!columns.length) await c.query('ALTER TABLE competition_editions ADD COLUMN ranking_visibility JSON NULL');
    await c.query(`CREATE TABLE IF NOT EXISTS edition_match_rulings (
      edition_id INT NOT NULL, schedule_id INT NOT NULL, kind ENUM('played','awarded','void') NOT NULL,
      scorer_policy ENUM('review','exclude','retain') NOT NULL DEFAULT 'review',
      scorer_source VARCHAR(80) NULL, scorer_version INT UNSIGNED NULL, scorer_result JSON NULL,
      reason VARCHAR(500) NOT NULL, admin_id INT NOT NULL, PRIMARY KEY(edition_id,schedule_id),
      FOREIGN KEY(edition_id) REFERENCES competition_editions(id),
      FOREIGN KEY(schedule_id) REFERENCES match_schedules(id) ON DELETE CASCADE,
      FOREIGN KEY(admin_id) REFERENCES admin(id)
    ) ENGINE=InnoDB`);
  }
};
