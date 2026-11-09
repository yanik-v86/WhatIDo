const FEEDBACK_VERSIONS_LIMIT = 15;

async function saveFeedbackVersion(pool, feedbackId, text, source, userId, limit) {
  if (!text || !text.trim()) return null;
  const cap = Number.isFinite(limit) && limit > 0 ? limit : FEEDBACK_VERSIONS_LIMIT;
  const last = await pool.query(
    `SELECT text FROM feedback_versions WHERE feedback_id = $1 ORDER BY id DESC LIMIT 1`,
    [feedbackId]
  );
  if (last.rows[0] && last.rows[0].text === text) return null;
  const { rows } = await pool.query(
    `INSERT INTO feedback_versions (feedback_id, text, source, author_id)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [feedbackId, text, source, userId || null]
  );
  await pool.query(
    `DELETE FROM feedback_versions WHERE feedback_id = $1 AND id NOT IN (
       SELECT id FROM feedback_versions WHERE feedback_id = $1 ORDER BY id DESC LIMIT $2
     )`,
    [feedbackId, cap]
  );
  return rows[0];
}

module.exports = { FEEDBACK_VERSIONS_LIMIT, saveFeedbackVersion };
