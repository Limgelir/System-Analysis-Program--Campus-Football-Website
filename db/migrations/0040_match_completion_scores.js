module.exports = {
  version: '0040', name: 'match_completion_scores',
  description: '逐场保存人工确认时登记的比分、点球和弃权裁定',
  rollback: '回退应用时保留历史登记的比分。',
  async up(connection) {
    const [columns] = await connection.query("SHOW COLUMNS FROM schedule_completion_events LIKE 'score_snapshot'");
    if (!columns.length) await connection.query('ALTER TABLE schedule_completion_events ADD COLUMN score_snapshot JSON DEFAULT NULL');
  }
};
