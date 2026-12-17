module.exports = {
  version: '0039', name: 'match_completion',
  description: '记录人工完赛确认及操作人，保留历史赛程和报告原件',
  rollback: '如需回退，保留本次新增的确认记录，使用迁移前备份恢复或前向修复。',
  async up(c) {
    const [columns] = await c.query("SHOW COLUMNS FROM match_schedules LIKE 'completion_confirmed_at'");
    if (!columns.length) await c.query('ALTER TABLE match_schedules ADD COLUMN completion_confirmed_at DATETIME(3) DEFAULT NULL');
    await c.query(`CREATE TABLE IF NOT EXISTS schedule_completion_events (
      id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
      schedule_id INT NOT NULL,
      schedule_revision INT UNSIGNED NOT NULL,
      confirmed TINYINT(1) NOT NULL,
      actor_role ENUM('admin','referee') NOT NULL,
      actor_id INT NOT NULL,
      reason VARCHAR(500) DEFAULT NULL,
      changed_at DATETIME(3) NOT NULL,
      UNIQUE KEY uq_completion_event_revision (schedule_id,schedule_revision),
      FOREIGN KEY (schedule_id) REFERENCES match_schedules(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  }
};
