module.exports = {
  version: '0038', name: 'schedule_postponements',
  description: '赛程可延期至新时间或待安排，记录每次改期和原选派',
  rollback: '待定场次没有比赛日期，回退前须安排这些场次或恢复配套备份。',
  async up(c) {
    const [columns] = await c.query("SHOW COLUMNS FROM match_schedules LIKE 'postponement_status'");
    if (!columns.length) {
      await c.query(`ALTER TABLE match_schedules MODIFY match_date DATE NULL,
        ADD postponement_status ENUM('scheduled','pending','rescheduled') NOT NULL DEFAULT 'scheduled',
        ADD CONSTRAINT chk_postponement_date CHECK (
          (postponement_status='pending' AND match_date IS NULL AND match_time IS NULL AND match_end_time IS NULL)
          OR (postponement_status<>'pending' AND match_date IS NOT NULL))`);
    }
    await c.query(`CREATE TABLE IF NOT EXISTS schedule_postponements (
      id INT PRIMARY KEY AUTO_INCREMENT, schedule_id INT NOT NULL, schedule_revision INT UNSIGNED NOT NULL,
      admin_id INT NOT NULL, changed_at DATETIME(3) NOT NULL, before_schedule JSON NOT NULL,
      after_schedule JSON NOT NULL, previous_officials JSON NOT NULL, invalidated_signups INT UNSIGNED NOT NULL,
      UNIQUE KEY uq_postponement_revision(schedule_id,schedule_revision),
      FOREIGN KEY (schedule_id) REFERENCES match_schedules(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await c.query("ALTER TABLE referee_match_signups MODIFY status ENUM('active','withdrawn','postponed') NOT NULL");
    await c.query("ALTER TABLE referee_match_signup_events MODIFY operation ENUM('signup','update','withdraw','reapply','format_change','postpone') NOT NULL");
  }
};
