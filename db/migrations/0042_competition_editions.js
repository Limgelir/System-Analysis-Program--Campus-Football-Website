module.exports={
  version:'0042',name:'competition_editions',description:'跨学期赛事届次、球队对应、赛制版本和已有场次阶段',
  rollback:'保留赛程、签表及规则版本，通过前向修复回退。',
  async up(c){
    const [status]=await c.query("SHOW COLUMNS FROM season_competitions LIKE 'competition_status'");
    if(!status.length)await c.query("ALTER TABLE season_competitions ADD COLUMN competition_status ENUM('unverified','ongoing','ended') NOT NULL DEFAULT 'unverified',ADD COLUMN status_basis VARCHAR(500) DEFAULT NULL");
    await c.query(`CREATE TABLE IF NOT EXISTS competition_editions(
      id INT AUTO_INCREMENT PRIMARY KEY,title VARCHAR(100) NOT NULL,revision INT UNSIGNED NOT NULL DEFAULT 0,
      draft JSON NOT NULL,published_version INT DEFAULT NULL
    ) ENGINE=InnoDB`);
    await c.query(`CREATE TABLE IF NOT EXISTS edition_terms(
      competition_id INT PRIMARY KEY,edition_id INT NOT NULL,season_id INT NOT NULL,
      UNIQUE(edition_id,season_id),FOREIGN KEY(competition_id) REFERENCES season_competitions(id),
      FOREIGN KEY(edition_id) REFERENCES competition_editions(id),FOREIGN KEY(season_id) REFERENCES seasons(id)
    ) ENGINE=InnoDB`);
    await c.query(`CREATE TABLE IF NOT EXISTS edition_team_links(
      team_id INT PRIMARY KEY,edition_id INT NOT NULL,season_id INT NOT NULL,identity_team_id INT NOT NULL,
      UNIQUE(edition_id,season_id,identity_team_id),FOREIGN KEY(team_id) REFERENCES team(id) ON DELETE CASCADE,
      FOREIGN KEY(edition_id) REFERENCES competition_editions(id),FOREIGN KEY(identity_team_id) REFERENCES team(id)
    ) ENGINE=InnoDB`);
    await c.query(`CREATE TABLE IF NOT EXISTS edition_fixture_tags(
      schedule_id INT PRIMARY KEY, edition_id INT NOT NULL,stage_key VARCHAR(40) NOT NULL,stage_name VARCHAR(100) NOT NULL,
      group_key VARCHAR(40) DEFAULT NULL,tie_key VARCHAR(40) DEFAULT NULL,leg TINYINT DEFAULT NULL,
      UNIQUE(edition_id,stage_key,tie_key,leg),FOREIGN KEY(schedule_id) REFERENCES match_schedules(id) ON DELETE CASCADE,
      FOREIGN KEY(edition_id) REFERENCES competition_editions(id)
    ) ENGINE=InnoDB`);
    await c.query(`CREATE TABLE IF NOT EXISTS edition_versions(
      edition_id INT NOT NULL,version_no INT NOT NULL,configuration JSON NOT NULL,reason VARCHAR(500) NOT NULL,
      actor_admin_id INT NOT NULL,created_at DATETIME(3) NOT NULL,PRIMARY KEY(edition_id,version_no),
      FOREIGN KEY(edition_id) REFERENCES competition_editions(id),FOREIGN KEY(actor_admin_id) REFERENCES admin(id)
    ) ENGINE=InnoDB`);
  }
};
