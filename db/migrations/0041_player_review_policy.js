module.exports = {
  version:'0041', name:'player_review_policy',
  description:'保存学期的学籍审核策略、可用来源和沿用依据',
  rollback:'通过前向迁移修复，保留已有学籍资格和审核历史。',
  async up(c) {
    const [policy]=await c.query("SHOW COLUMNS FROM seasons LIKE 'player_review_policy'");
    if (!policy.length) await c.query("ALTER TABLE seasons ADD COLUMN player_review_policy ENUM('review','inherit') NOT NULL DEFAULT 'review'");
    const [marker]=await c.query("SHOW COLUMNS FROM seasons LIKE 'is_acceptance'");
    if (!marker.length) await c.query('ALTER TABLE seasons ADD COLUMN is_acceptance TINYINT(1) NOT NULL DEFAULT 0');
    await c.query(`CREATE TABLE IF NOT EXISTS season_review_sources (
      season_id INT NOT NULL, source_season_id INT NOT NULL,
      PRIMARY KEY (season_id,source_season_id), CHECK (season_id<>source_season_id),
      FOREIGN KEY(season_id) REFERENCES seasons(id) ON DELETE CASCADE,
      FOREIGN KEY(source_season_id) REFERENCES seasons(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    const [source]=await c.query("SHOW COLUMNS FROM player_season_registrations LIKE 'inherited_from_id'");
    if (!source.length) await c.query(`ALTER TABLE player_season_registrations
      ADD COLUMN inherited_from_id INT DEFAULT NULL, ADD COLUMN inherited_from_revision INT UNSIGNED DEFAULT NULL, ADD COLUMN inherited_via_id INT DEFAULT NULL,
      ADD FOREIGN KEY(inherited_via_id) REFERENCES player_season_registrations(id),
      ADD FOREIGN KEY(inherited_from_id) REFERENCES player_season_registrations(id)`);
  }
};
