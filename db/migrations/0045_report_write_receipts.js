module.exports = {
  version: '0045', name: 'report_write_receipts', description: '报告请求的提交回执与超时回查',
  rollback: '回退应用后保留回执表。',
  async up(c) {
    await c.query(`CREATE TABLE IF NOT EXISTS report_write_receipts (
      schedule_id INT NOT NULL, actor_role ENUM('admin','referee') NOT NULL, actor_id INT NOT NULL,
      request_id CHAR(36) CHARACTER SET ascii NOT NULL, outcome ENUM('save','submit','revise-images','cancelled') NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(schedule_id,actor_role,actor_id,request_id),
      FOREIGN KEY(schedule_id) REFERENCES match_schedules(id) ON DELETE CASCADE
    ) ENGINE=InnoDB`);
  }
};
