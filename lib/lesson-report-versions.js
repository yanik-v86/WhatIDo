const { textDiff } = require('../diff');

const LESSON_VERSION_LIMIT = 50;

const LESSON_VERSION_FIELD_LABELS = {
  group_id: 'Группа',
  lesson_date: 'Дата занятия',
  lesson_time: 'Время занятия',
  topic: 'Тема занятия',
  text: 'Текст отчёта',
};

const LESSON_VERSION_SIMPLE_FIELDS = ['group_id', 'lesson_date', 'lesson_time', 'topic'];

const LESSON_VERSION_FIELD_VALUE_MAX = 500;

function lessonVersionFieldValue(field, value) {
  if (value === null || value === undefined) return '';
  if (field === 'lesson_date') {
    return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  }
  if (field === 'lesson_time') return String(value).slice(0, 5);
  if (field === 'group_id') return String(Number(value));
  return String(value).trim();
}

function lessonReportChanges(before, after) {
  const prev = before || {};
  const next = after || {};
  const changes = [];
  for (const field of LESSON_VERSION_SIMPLE_FIELDS) {
    const a = lessonVersionFieldValue(field, prev[field]);
    const b = lessonVersionFieldValue(field, next[field]);
    if (a === b) continue;
    changes.push({
      field,
      label: LESSON_VERSION_FIELD_LABELS[field],
      before: a.slice(0, LESSON_VERSION_FIELD_VALUE_MAX),
      after: b.slice(0, LESSON_VERSION_FIELD_VALUE_MAX),
    });
  }
  const prevText = typeof prev.text === 'string' ? prev.text : '';
  const nextText = typeof next.text === 'string' ? next.text : '';
  if (prevText !== nextText) {
    const d = textDiff(prevText, nextText);
    changes.push({ field: 'text', label: LESSON_VERSION_FIELD_LABELS.text, stats: d.stats });
  }
  return changes;
}

function lessonReportTextChange(stats) {
  return [{ field: 'text', label: LESSON_VERSION_FIELD_LABELS.text, stats }];
}

async function saveLessonReportVersion(pool, reportId, opts = {}) {
  const { text, source = 'manual', userId = null, changes = [], limit = LESSON_VERSION_LIMIT } = opts;
  const body = typeof text === 'string' ? text : '';
  if (!body.trim()) return null;
  const list = Array.isArray(changes) ? changes.filter(c => c && c.field) : [];
  const payload = JSON.stringify(list);
  const { rows } = await pool.query(
    `INSERT INTO lesson_report_versions (lesson_report_id, text, source, author_id, changes)
     SELECT $1, $2, $3, $4, $5::jsonb
     WHERE $5::jsonb <> '[]'::jsonb
        OR NOT EXISTS (SELECT 1 FROM lesson_report_versions WHERE lesson_report_id = $1)
     RETURNING *`,
    [reportId, body, source, userId || null, payload]
  );
  if (!rows.length) return null;
  await pool.query(
    `DELETE FROM lesson_report_versions WHERE lesson_report_id = $1 AND id NOT IN (
       SELECT id FROM lesson_report_versions WHERE lesson_report_id = $1 ORDER BY id DESC LIMIT $2
     )`,
    [reportId, limit]
  );
  return rows[0];
}

module.exports = {
  LESSON_VERSION_LIMIT,
  LESSON_VERSION_FIELD_LABELS,
  lessonReportChanges,
  lessonReportTextChange,
  saveLessonReportVersion,
};
