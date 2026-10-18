'use strict';

const LESSON_REPORT_TEXT_MAX = 5000;
const LESSON_REPORT_TOPIC_MAX = 300;
const LESSON_REPORT_LIST_TTL_MS = 30 * 1000;
const LESSON_AI_VERSION_LIMIT = 50;

function scopeKey(user) {
  const s = (user.role === 'admin') ? { admin: true, ids: null } : { admin: false, ids: user.branch_ids || [] };
  return s.admin ? 'admin' : (s.ids.join(',') || 'nobranch');
}

function setupLessonsRoutes(app, {
  pool, cache, requireAuth, requireAdmin,
  branchScope, branchWhere, groupBelongsToBranches,
  invalidateLessonReports, invalidateStats, logAudit, getSetting,
}) {
  async function lessonReportById(user, id) {
    const { rows } = await pool.query(
      `SELECT lr.*, g.name AS group_name, g.branch_id FROM lesson_reports lr JOIN groups g ON g.id = lr.group_id WHERE lr.id = $1`,
      [id]
    );
    if (!rows.length) return { error: 'Не найдено', code: 404 };
    const report = rows[0];
    if (user.role !== 'admin') {
      const bs = branchScope(user);
      if (!bs.admin) {
        if (!bs.ids.includes(report.branch_id)) return { error: 'Нет доступа', code: 403 };
      }
    }
    return { report };
  }

  async function saveLessonReportVersion(reportId, text, source, authorId) {
    await pool.query(
      'INSERT INTO lesson_report_versions (lesson_report_id, text, source, author_id) VALUES ($1, $2, $3, $4)',
      [reportId, text, source, authorId]
    );
    await pool.query(
      `DELETE FROM lesson_report_versions WHERE lesson_report_id = $1 AND id NOT IN (
        SELECT id FROM lesson_report_versions WHERE lesson_report_id = $1 ORDER BY id DESC LIMIT $2
      )`,
      [reportId, LESSON_AI_VERSION_LIMIT]
    );
  }

  app.get('/api/lesson-reports', requireAuth, async (req, res) => {
    try {
      const { date_from, date_to, group_id, search, limit, offset } = req.query;
      const conditions = [];
      const params = [];
      if (group_id) { params.push(group_id); conditions.push(`lr.group_id = $${params.length}`); }
      if (date_from) { params.push(date_from); conditions.push(`lr.lesson_date >= $${params.length}::date`); }
      if (date_to) { params.push(date_to); conditions.push(`lr.lesson_date <= $${params.length}::date`); }
      if (search?.trim()) { params.push(`%${search.trim()}%`); conditions.push(`lr.text ILIKE $${params.length}`); }
      const s = branchScope(req.user);
      if (!s.admin) {
        if (!s.ids.length) conditions.push('1 = 0');
        else conditions.push(`g.branch_id IN (${s.ids.map(id => `$${params.push(id)}`).join(',')})`);
      }
      const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
      const from = `FROM lesson_reports lr JOIN groups g ON g.id = lr.group_id LEFT JOIN users u ON u.id = lr.author_id${where}`;
      const { rows: crows } = await pool.query(`SELECT count(*)::int AS n ${from}`, params);
      const total = crows[0].n;
      const key = ['lessons:list:', scopeKey(req.user), date_from || '', date_to || '', group_id || '', search || '', limit || '', offset || ''].join(':');
      const cached = await cache.get(key);
      let rows;
      if (cached !== undefined) {
        rows = cached;
      } else {
        const qparams = params.slice();
        let q = `SELECT lr.id, lr.group_id, lr.lesson_date, lr.lesson_time, lr.topic, lr.text, lr.author_id,
                        lr.text_original, lr.text_ai, lr.ai_status, lr.ai_checked_at, lr.ai_error,
                        lr.created_at, lr.updated_at, g.name AS group_name,
                        u.name AS author_name, u.username AS author_username
                 ${from}
                 ORDER BY lr.lesson_date DESC, lr.lesson_time DESC NULLS LAST, lr.id DESC`;
        const lim = parseInt(limit, 10);
        if (lim > 0) q += ` LIMIT $${qparams.push(lim)}`;
        const off = parseInt(offset, 10);
        if (off > 0) q += ` OFFSET $${qparams.push(off)}`;
        const r = await pool.query(q, qparams);
        rows = r.rows;
        await cache.set(key, rows, LESSON_REPORT_LIST_TTL_MS);
      }
      res.json({ items: rows, total });
    } catch (e) {
      console.error('GET /api/lesson-reports:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/lesson-reports/topics', requireAuth, async (req, res) => {
    try {
      const bw = branchWhere(req.user, 'g');
      const { rows } = await pool.query(
        `SELECT DISTINCT lr.topic FROM lesson_reports lr
         JOIN groups g ON g.id = lr.group_id
         WHERE lr.topic IS NOT NULL AND lr.topic <> ''${bw.where}
         ORDER BY lr.topic`,
        bw.params
      );
      res.json(rows.map(r => r.topic));
    } catch (e) {
      console.error('GET /api/lesson-reports/topics:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/lesson-reports/by-topic', requireAuth, async (req, res) => {
    try {
      const topic = typeof req.query.topic === 'string' ? req.query.topic.trim() : '';
      if (!topic) return res.status(400).json({ error: 'Укажите тему' });
      const cond = ['lr.topic = $1'];
      const params = [topic];
      const s = branchScope(req.user);
      if (!s.admin) {
        if (!s.ids.length) cond.push('1 = 0');
        else { params.push(s.ids); cond.push(`g.branch_id = ANY($${params.length}::int[])`); }
      }
      const { rows } = await pool.query(
        `SELECT lr.id, lr.group_id, lr.lesson_date, lr.topic, lr.text, g.name AS group_name
         FROM lesson_reports lr
         JOIN groups g ON g.id = lr.group_id
         WHERE ${cond.join(' AND ')}
         ORDER BY lr.lesson_date DESC, lr.id DESC
         LIMIT 1`,
        params
      );
      res.json({ report: rows.length ? rows[0] : null });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/lesson-reports/:id', requireAuth, async (req, res) => {
    try {
      const { report, error, code } = await lessonReportById(req.user, req.params.id);
      if (!report) return res.status(code || 404).json({ error });
      res.json(report);
    } catch (e) {
      console.error('GET /api/lesson-reports/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/lesson-reports', requireAuth, async (req, res) => {
    try {
      const { group_id, lesson_date, lesson_time, topic, text, ai_check } = req.body;
      if (!group_id) return res.status(400).json({ error: 'Нужен group_id' });
      if (req.user.role !== 'admin' && !(await groupBelongsToBranches(pool, req.user, group_id))) {
        return res.status(403).json({ error: 'Нет доступа к этой группе' });
      }
      const g = await pool.query('SELECT branch_id FROM groups WHERE id = $1', [group_id]);
      if (!g.rows.length) return res.status(400).json({ error: 'Группа не найдена' });
      const branchId = g.rows[0].branch_id;
      await pool.query('BEGIN');
      const { rows } = await pool.query(
        `INSERT INTO lesson_reports (group_id, lesson_date, lesson_time, topic, text, text_original, ai_status, author_id, branch_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), now()) RETURNING *`,
        [group_id, lesson_date, lesson_time, topic || '', text || '', text || '', ai_check ? 'pending' : 'none', req.user.id, branchId]
      );
      await pool.query('COMMIT');
      await logAudit(req, 'lesson_report.create', { id: rows[0].id, group_id, ai_check: !!ai_check });
      invalidateLessonReports();
      res.status(201).json(rows[0]);
    } catch (e) {
      await pool.query('ROLLBACK').catch(() => {});
      console.error('POST /api/lesson-reports:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/lesson-reports/:id', requireAuth, async (req, res) => {
    try {
      const { report, error, code } = await lessonReportById(req.user, req.params.id);
      if (!report) return res.status(code || 404).json({ error });
      const { lesson_date, lesson_time, topic, text, ai_check } = req.body;
      await pool.query('BEGIN');
      const { rows } = await pool.query(
        `UPDATE lesson_reports SET lesson_date = COALESCE($1, lesson_date), lesson_time = COALESCE($2, lesson_time),
          topic = COALESCE($3, topic), text = COALESCE($4, text), updated_at = now()
         WHERE id = $5 RETURNING *`,
        [lesson_date, lesson_time, topic, text, report.id]
      );
      await pool.query('COMMIT');
      await logAudit(req, 'lesson_report.update', { id: report.id, ai_check: !!ai_check });
      invalidateLessonReports();
      res.json(rows[0]);
    } catch (e) {
      await pool.query('ROLLBACK').catch(() => {});
      console.error('PUT /api/lesson-reports/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/lesson-reports/:id/versions', requireAuth, async (req, res) => {
    try {
      const { report, error, code } = await lessonReportById(req.user, req.params.id);
      if (!report) return res.status(code || 404).json({ error });
      const limit = parseInt(req.query.limit, 10) || LESSON_AI_VERSION_LIMIT;
      const { rows } = await pool.query(
        'SELECT * FROM lesson_report_versions WHERE lesson_report_id = $1 ORDER BY id DESC LIMIT $2',
        [report.id, limit]
      );
      res.json({ items: rows, current: report.text });
    } catch (e) {
      console.error('GET /api/lesson-reports/:id/versions:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/lesson-reports/:id/versions/:versionId/restore', requireAuth, async (req, res) => {
    try {
      const { report, error, code } = await lessonReportById(req.user, req.params.id);
      if (!report) return res.status(code || 404).json({ error });
      const vid = Number(req.params.versionId);
      if (!Number.isInteger(vid) || vid < 1) return res.status(400).json({ error: 'Некорректный идентификатор версии' });
      const { rows: vrows } = await pool.query(
        'SELECT * FROM lesson_report_versions WHERE id = $1 AND lesson_report_id = $2',
        [vid, report.id]
      );
      if (!vrows.length) return res.status(404).json({ error: 'Версия не найдена' });
      const version = vrows[0];
      const { rows } = await pool.query(
        `UPDATE lesson_reports SET text = $1, text_ai = NULL, ai_status = 'reverted', ai_error = NULL,
           ai_checked_at = now(), updated_at = now()
         WHERE id = $2 RETURNING *`,
        [version.text, report.id]
      );
      await saveLessonReportVersion(report.id, version.text, 'restore', req.user.id);
      await logAudit(req, 'lesson_report.version.restore', { id: report.id });
      invalidateLessonReports();
      res.json(rows[0]);
    } catch (e) {
      console.error('POST /api/lesson-reports/:id/versions/:versionId/restore:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/lesson-reports/:id/ai/revert', requireAuth, async (req, res) => {
    try {
      const { report, error, code } = await lessonReportById(req.user, req.params.id);
      if (!report) return res.status(code || 404).json({ error });
      if (!report.text_original) return res.status(400).json({ error: 'Оригинал текста недоступен' });
      const { rows } = await pool.query(
        `UPDATE lesson_reports SET text = text_original, text_ai = NULL, ai_status = 'reverted',
           ai_error = NULL, ai_checked_at = now(), updated_at = now()
         WHERE id = $1 RETURNING *`,
        [report.id]
      );
      await saveLessonReportVersion(report.id, rows[0].text, 'restore', req.user.id);
      await logAudit(req, 'lesson_report.ai.revert', { id: report.id });
      invalidateLessonReports();
      res.json(rows[0]);
    } catch (e) {
      console.error('POST /api/lesson-reports/:id/ai/revert:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/lesson-reports/:id', requireAdmin, async (req, res) => {
    try {
      const { report, error, code } = await lessonReportById(req.user, req.params.id);
      if (!report) return res.status(code || 404).json({ error });
      await pool.query('DELETE FROM lesson_reports WHERE id = $1', [report.id]);
      await logAudit(req, 'lesson_report.delete', { id: report.id, group_id: report.group_id, lesson_date: report.lesson_date });
      invalidateLessonReports();
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/lesson-reports/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupLessonsRoutes };
