const POST_LESSON_STEP_KEYS = ['report', 'shorts', 'feedback'];

function parseTaskKey(key) {
  const idx = key.lastIndexOf('|');
  if (idx <= 0) return null;
  const groupId = parseInt(key.slice(0, idx), 10);
  const lessonDate = key.slice(idx + 1);
  if (!groupId || !/^\d{4}-\d{2}-\d{2}$/.test(lessonDate)) return null;
  return { groupId, lessonDate };
}

async function getTaskStates(pool, userId, groupIds, dateList) {
  if (!groupIds.length || !dateList.length) return new Map();
  const { rows } = await pool.query(
    `SELECT group_id, lesson_date::text AS d, step_key, is_done, reason
     FROM post_lesson_task_states
     WHERE user_id = $1 AND group_id = ANY($2::int[]) AND lesson_date = ANY($3::date[])`,
    [userId, groupIds, dateList]
  );
  const map = new Map();
  for (const r of rows) {
    const key = r.group_id + '|' + r.d;
    if (!map.has(key)) map.set(key, {});
    map.get(key)[r.step_key] = { is_done: !!r.is_done, reason: r.reason || '' };
  }
  return map;
}

async function getClosures(pool, userId, groupIds, dateList) {
  if (!groupIds.length || !dateList.length) return { keys: new Set(), reasons: new Map() };
  const { rows } = await pool.query(
    `SELECT group_id, lesson_date::text AS d, close_reason
     FROM post_lesson_task_closures
     WHERE user_id = $1 AND group_id = ANY($2::int[]) AND lesson_date = ANY($3::date[])`,
    [userId, groupIds, dateList]
  );
  const keys = new Set();
  const reasons = new Map();
  for (const r of rows) {
    const key = r.group_id + '|' + r.d;
    keys.add(key);
    reasons.set(key, r.close_reason || '');
  }
  return { keys, reasons };
}

async function saveStepState(pool, { userId, groupId, lessonDate, stepKey, isDone, reason }) {
  if (!POST_LESSON_STEP_KEYS.includes(stepKey)) throw new Error('unknown step key');
  await pool.query(
    `INSERT INTO post_lesson_task_states (user_id, group_id, lesson_date, step_key, is_done, reason, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (user_id, group_id, lesson_date, step_key)
     DO UPDATE SET is_done = EXCLUDED.is_done, reason = EXCLUDED.reason, updated_at = now()`,
    [userId, groupId, lessonDate, stepKey, !!isDone, reason || '']
  );
}

async function closeTask(pool, { userId, groupId, lessonDate, closeReason }) {
  await pool.query(
    `INSERT INTO post_lesson_task_closures (user_id, group_id, lesson_date, closed_at, close_reason)
     VALUES ($1, $2, $3, now(), $4)
     ON CONFLICT (user_id, group_id, lesson_date)
     DO UPDATE SET closed_at = now(), close_reason = EXCLUDED.close_reason`,
    [userId, groupId, lessonDate, closeReason || '']
  );
}

async function reopenTask(pool, { userId, groupId, lessonDate }) {
  await pool.query(
    `DELETE FROM post_lesson_task_closures WHERE user_id = $1 AND group_id = $2 AND lesson_date = $3`,
    [userId, groupId, lessonDate]
  );
}

async function ensurePostLessonTaskTables(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS post_lesson_task_states (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      group_id INT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      lesson_date DATE NOT NULL,
      step_key VARCHAR(50) NOT NULL,
      is_done BOOLEAN NOT NULL DEFAULT false,
      reason TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (user_id, group_id, lesson_date, step_key)
    );
    CREATE INDEX IF NOT EXISTS idx_post_lesson_task_states_user ON post_lesson_task_states(user_id);
    CREATE INDEX IF NOT EXISTS idx_post_lesson_task_states_group_date ON post_lesson_task_states(group_id, lesson_date);

    CREATE TABLE IF NOT EXISTS post_lesson_task_closures (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      group_id INT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      lesson_date DATE NOT NULL,
      closed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      close_reason TEXT NOT NULL DEFAULT '',
      UNIQUE (user_id, group_id, lesson_date)
    );
    CREATE INDEX IF NOT EXISTS idx_post_lesson_task_closures_user ON post_lesson_task_closures(user_id);
    CREATE INDEX IF NOT EXISTS idx_post_lesson_task_closures_group_date ON post_lesson_task_closures(group_id, lesson_date);
  `);
}

module.exports = {
  parseTaskKey,
  POST_LESSON_STEP_KEYS,
  getTaskStates,
  getClosures,
  saveStepState,
  closeTask,
  reopenTask,
  ensurePostLessonTaskTables,
};
