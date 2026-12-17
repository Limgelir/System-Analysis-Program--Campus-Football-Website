module.exports={
  version:'0043',name:'account_lifecycle',description:'按角色记录学号关联、历史身份和休眠提醒',
  rollback:'保留身份关联和操作历史，使用前向迁移修复。',
  async up(c){
    for(const table of ['referee','player_accounts']){
      const [col]=await c.query(`SHOW COLUMNS FROM ${table} LIKE 'dormant_at'`);
      if(!col.length)await c.query(`ALTER TABLE ${table} ADD COLUMN dormant_at DATETIME(3) NULL,ADD COLUMN inactivity_warned_at DATETIME(3) NULL`);
    }
    const [carry]=await c.query("SHOW COLUMNS FROM referee_season_registrations LIKE 'carried_from_id'");
    if(!carry.length)await c.query('ALTER TABLE referee_season_registrations ADD COLUMN carried_from_id INT NULL, ADD FOREIGN KEY(carried_from_id) REFERENCES referee_season_registrations(id)');
    await c.query(`CREATE TABLE IF NOT EXISTS account_identity_links(
      role ENUM('player','referee') NOT NULL,history_id INT NOT NULL,primary_id INT NOT NULL,verified_by INT NOT NULL,
      verified_at DATETIME(3) NOT NULL,reason VARCHAR(500) NOT NULL,PRIMARY KEY(role,history_id),KEY(role,primary_id),
      CHECK(history_id<>primary_id),FOREIGN KEY(verified_by) REFERENCES admin(id)
    ) ENGINE=InnoDB`);
    await c.query(`CREATE TABLE IF NOT EXISTS account_identity_requests(
      id INT AUTO_INCREMENT PRIMARY KEY,role ENUM('player','referee') NOT NULL,primary_id INT NOT NULL,
      old_student_id VARCHAR(50) NOT NULL,history_id INT DEFAULT NULL,status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      pending_account INT GENERATED ALWAYS AS (IF(status='pending',primary_id,NULL)) STORED,UNIQUE(role,pending_account),
      created_at DATETIME(3) NOT NULL,reviewed_at DATETIME(3) DEFAULT NULL,reviewed_by INT DEFAULT NULL,
      reason VARCHAR(500) DEFAULT NULL,FOREIGN KEY(reviewed_by) REFERENCES admin(id)
    ) ENGINE=InnoDB`);
    await c.query(`CREATE TABLE IF NOT EXISTS account_lifecycle_events(
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,role ENUM('player','referee') NOT NULL,account_id INT NOT NULL,
      operation VARCHAR(32) NOT NULL,detail JSON NULL,created_at DATETIME(3) NOT NULL,KEY(role,account_id,id)
    ) ENGINE=InnoDB`);
    await c.query(`CREATE TABLE IF NOT EXISTS account_lifecycle_policy(
      id TINYINT PRIMARY KEY,grace_days INT NOT NULL DEFAULT 30,installed_at DATETIME(3) NOT NULL,last_run_month CHAR(7) NULL
    ) ENGINE=InnoDB`);
    await c.query('INSERT IGNORE INTO account_lifecycle_policy(id,installed_at) VALUES (1,NOW(3))');
  }
};
