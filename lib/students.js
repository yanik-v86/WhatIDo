const STUDENT_STATUSES = ['active', 'paused', 'left'];

function normalizeStudentStatus(value) {
  if (value === undefined) return undefined;
  const status = String(value ?? '').trim();
  return STUDENT_STATUSES.includes(status) ? status : null;
}

async function ensureStudentsTable(pool) {
  await pool.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active'`);
  const { rows } = await pool.query(
    `SELECT 1 FROM pg_constraint WHERE conname = 'students_status_check' AND conrelid = 'students'::regclass`
  );
  if (!rows.length) {
    await pool.query(
      `ALTER TABLE students ADD CONSTRAINT students_status_check CHECK (status IN ('active','paused','left')) NOT VALID`
    );
  }
  await pool.query(`ALTER TABLE students VALIDATE CONSTRAINT students_status_check`);
}

module.exports = { STUDENT_STATUSES, normalizeStudentStatus, ensureStudentsTable };
