'use strict';

const FEEDBACK_TEXT_MAX = 10000;
const FEEDBACK_RESIDENT_MAX = 200;
const FEEDBACK_TOPIC_MAX = 300;
const FEEDBACK_LIST_TTL_MS = 30 * 1000;

function scopeKey(user) {
  const s = (user.role === 'admin') ? { admin: true, ids: null } : { admin: false, ids: user.branch_ids || [] };
  return s.admin ? 'admin' : (s.ids.join(',') || 'nobranch');
}

function parseFeedbackDate(v) {
  if (!v || typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return null;
  return v;
}

function setupFeedbacksRoutes(app, {
  pool, cache, requireAuth, requireAdmin,
  branchScope, groupBelongsToBranches,
  bindTz, tzDayStart, tzDayEnd, appTimezone,
  invalidateFeedbacks, invalidateShorts, invalidateStats,
  logAudit, getSetting,
}) {
  const FEEDBACK_LIMIT_TTL_MS = 30 * 1000;

  app.get('/api/feedbacks/last', requireAuth, async (req, res) => {
    try {
      const resident = typeof req.query.resident === 'string' ? req.query.resident.trim() : '';
      if (!resident) return res.status(400).json({ error: 'Нужен резидент' });
      const key = ['feedbacks:last:', scopeKey(req.user), resident.toLowerCase()].join(':');
      const payload = await (async () => {
        const cached = await cache.get(key);
        if (cached !== undefined) return cached;
        const bs = branchScope(req.user);
        if (bs.ids && !bs.ids.length) return null;
        const params = [`%${resident}%`];
        let cond = 'f.deleted_at IS NULL AND f.sent_at IS NOT NULL AND f.resident ILIKE $1';
        if (bs.ids) { params.push(bs.ids); cond += ` AND f.branch_id = ANY($${params.length}::int[])`; }
        const { rows } = await pool.query(
          `SELECT f.id, f.feedback_date, f.group_id, f.resident, f.topic, f.past_review, f.text, f.ai_status, f.sent_at, f.branch_id, f.deleted_at, g.name AS group_name
           FROM feedbacks f
           LEFT JOIN groups g ON g.id = f.group_id
           WHERE ${cond}
           ORDER BY f.feedback_date DESC NULLS LAST, f.id DESC
           LIMIT 1`,
          params
        );
        const val = rows[0] || null;
        await cache.set(key, val, FEEDBACK_LIST_TTL_MS);
        return val;
      })();
      res.json(payload);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Internal error' });
    }
  });

  app.get('/api/feedbacks/prev-date', requireAuth, async (req, res) => {
    try {
      const resident = typeof req.query.resident === 'string' ? req.query.resident.trim() : '';
      if (!resident) return res.status(400).json({ error: 'Нужен резидент' });
      const before = parseFeedbackDate(req.query.before) || await appTimezone(getSetting).then(() => {
        return pool.query("SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD') AS d", [getSetting ? 'Europe/Moscow' : 'Europe/Moscow']);
      }).then(r => r.rows[0].d);
      const exclude = parseInt(req.query.exclude, 10) || 0;
      const bs = branchScope(req.user);
      if (bs.ids && !bs.ids.length) return res.json({ date: null });
      const params = [resident, before, exclude];
      let cond = `f.deleted_at IS NULL AND f.sent_at IS NOT NULL
        AND lower(regexp_replace(trim(f.resident), '\\s+', ' ', 'g')) = lower(regexp_replace(trim($1), '\\s+', ' ', 'g'))
        AND f.feedback_date < $2 AND f.id <> $3`;
      if (bs.ids) { params.push(bs.ids); cond += ` AND f.branch_id = ANY($${params.length}::int[])`; }
      const { rows } = await pool.query(
        `SELECT max(f.feedback_date) AS prev_date FROM feedbacks f WHERE ${cond}`,
        params
      );
      res.json({ date: rows[0] && rows[0].prev_date || null });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Internal error' });
    }
  });

  app.get('/api/feedbacks', requireAuth, async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit, 10) || 20, 100);
      const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
      const dateFrom = parseFeedbackDate(req.query.date_from);
      const dateTo = parseFeedbackDate(req.query.date_to);
      const groupId = parseInt(req.query.group_id, 10);
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const deleted = req.query.deleted === '1';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const resident = typeof req.query.resident === 'string' ? req.query.resident.trim() : '';
      const key = ['feedbacks:list:', scopeKey(req.user), dateFrom || '', dateTo || '', groupId || '', status || '', deleted ? '1' : '', search || '', resident || '', limit || '', offset || ''].join(':');
      const cached = await cache.get(key);
      if (cached !== undefined) return res.json(cached);
      const params = [];
      const conds = [];
      conds.push(`f.deleted_at ${deleted ? 'IS NOT' : 'IS'} NULL`);
      if (dateFrom) { params.push(dateFrom); conds.push(`f.feedback_date >= $${params.length}`); }
      if (dateTo) { params.push(dateTo); conds.push(`f.feedback_date <= $${params.length}`); }
      if (groupId) { params.push(groupId); conds.push(`f.group_id = $${params.length}`); }
      if (status) { params.push(status); conds.push(`f.ai_status = $${params.length}`); }
      if (search) { params.push(`%${search}%`); conds.push(`(f.resident ILIKE $${params.length} OR f.text ILIKE $${params.length})`); }
      if (resident) { params.push(`%${resident}%`); conds.push(`f.resident ILIKE $${params.length}`); }
      const bs = branchScope(req.user);
      if (!bs.admin) {
        if (!bs.ids.length) {
          conds.push('1 = 0');
        } else {
          params.push(bs.ids);
          conds.push(`f.branch_id = ANY($${params.length}::int[])`);
        }
      }
      const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
      const { rows: crows } = await pool.query(
        `SELECT count(*)::int AS n FROM feedbacks f${where}`,
        params
      );
      const total = crows[0].n;
      let q = `SELECT f.*, g.name AS group_name FROM feedbacks f LEFT JOIN groups g ON g.id = f.group_id${where} ORDER BY f.feedback_date DESC NULLS LAST, f.id DESC`;
      const qparams = params.slice();
      if (limit > 0) { qparams.push(limit); q += ` LIMIT $${qparams.length}`; }
      if (offset > 0) { qparams.push(offset); q += ` OFFSET $${qparams.length}`; }
      const { rows } = await pool.query(q, qparams);
      const payload = { items: rows, total };
      await cache.set(key, payload, FEEDBACK_LIST_TTL_MS);
      res.json(payload);
    } catch (err) {
      console.error('GET /api/feedbacks:', err);
      res.status(500).json({ error: 'Internal error' });
    }
  });

  app.get('/api/feedbacks/:id', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Неверный id' });
      const { rows } = await pool.query(
        `SELECT f.*, g.name AS group_name FROM feedbacks f LEFT JOIN groups g ON g.id = f.group_id WHERE f.id = $1`,
        [id]
      );
      if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
      const fb = rows[0];
      if (req.user.role !== 'admin') {
        const bs = branchScope(req.user);
        if (!bs.admin) {
          if (!bs.ids.includes(fb.branch_id)) return res.status(403).json({ error: 'Нет доступа' });
        }
      }
      res.json(fb);
    } catch (err) {
      console.error('GET /api/feedbacks/:id:', err);
      res.status(500).json({ error: 'Internal error' });
    }
  });

  app.post('/api/feedbacks', requireAuth, async (req, res) => {
    try {
      const feedbackDate = parseFeedbackDate(req.body?.feedback_date);
      if (!feedbackDate) return res.status(400).json({ error: 'Некорректная дата' });
      const resident = (typeof req.body?.resident === 'string' ? req.body.resident.trim() : '');
      if (!resident) return res.status(400).json({ error: 'Нужен резидент' });
      const topic = (typeof req.body?.topic === 'string' ? req.body.topic.trim() : '') || null;
      const text = (typeof req.body?.text === 'string' ? req.body.text.trim() : '') || '';
      const groupId = parseInt(req.body?.group_id, 10);
      if (!Number.isInteger(groupId) || groupId < 1) return res.status(400).json({ error: 'Некорректная группа' });
      const pastReview = (typeof req.body?.past_review === 'string' ? req.body.past_review.trim() : '') || null;
      let shortIds = Array.isArray(req.body?.short_message_ids) ? req.body.short_message_ids.map(Number).filter(v => Number.isInteger(v) && v > 0) : [];
      shortIds = [...new Set(shortIds)];
      const aiCheck = !!req.body?.ai_check;
      const aiProfile = (typeof req.body?.ai_profile === 'string' ? req.body.ai_profile.trim() : '') || null;
      if (req.user.role !== 'admin') {
        const ok = await groupBelongsToBranches(pool, req.user, groupId);
        if (!ok) return res.status(403).json({ error: 'Нет доступа к этой группе' });
      }
      const g = await pool.query('SELECT branch_id FROM groups WHERE id = $1', [groupId]);
      if (!g.rows.length) return res.status(400).json({ error: 'Группа не найдена' });
      const branchId = g.rows[0].branch_id;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const insert = await client.query(
          `INSERT INTO feedbacks (feedback_date, group_id, resident, topic, past_review, short_message_ids, text, ai_status, ai_profile, author_id, branch_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
          [feedbackDate, groupId, resident, topic, pastReview, shortIds, text, aiCheck ? 'pending' : 'none', aiProfile, req.user.id, branchId]
        );
        const fb = insert.rows[0];
        await client.query('COMMIT');
        await logAudit(req, 'feedback.create', { id: fb.id, group_id: groupId, resident, ai_check: aiCheck, ai_profile: aiProfile, ai_status: fb.ai_status, short_count: shortIds.length });
        invalidateFeedbacks();
        if (aiCheck) {
          // wake feedback worker - implemented in server.js
        }
        res.status(201).json(fb);
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    } catch (e) {
      console.error('POST /api/feedbacks:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/feedbacks/:id', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Неверный id' });
      const { rows } = await pool.query('SELECT * FROM feedbacks WHERE id = $1', [id]);
      if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
      const fb = rows[0];
      if (req.user.role !== 'admin') {
        const bs = branchScope(req.user);
        if (!bs.admin) {
          if (!bs.ids.includes(fb.branch_id)) return res.status(403).json({ error: 'Нет доступа' });
        }
      }
      const { feedback_date, group_id, resident, topic, past_review, text, ai_check, ai_profile } = req.body;
      await pool.query('BEGIN');
      await pool.query(
        `UPDATE feedbacks SET feedback_date = COALESCE($1, feedback_date), group_id = COALESCE($2, group_id), resident = COALESCE($3, resident), topic = COALESCE($4, topic), past_review = COALESCE($5, past_review), text = COALESCE($6, text), ai_status = $7, ai_profile = COALESCE($8, ai_profile), updated_at = now() WHERE id = $9`,
        [feedback_date, group_id, resident, topic, past_review, text, ai_check ? 'pending' : fb.ai_status, ai_profile, id]
      );
      await pool.query('COMMIT');
      await logAudit(req, 'feedback.update', { id, ai_check, ai_profile });
      invalidateFeedbacks();
      res.json({ ok: true });
    } catch (e) {
      await pool.query('ROLLBACK').catch(() => {});
      console.error('PUT /api/feedbacks/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/feedbacks/:id', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const { rowCount } = await pool.query('UPDATE feedbacks SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL', [id]);
      if (!rowCount) return res.status(404).json({ error: 'Не найдено' });
      invalidateFeedbacks();
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/feedbacks/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/feedbacks/work-marks', requireAuth, async (req, res) => {
    try {
      const bs = branchScope(req.user);
      let branchCond = '';
      let params = [];
      if (!bs.admin) {
        if (!bs.ids.length) {
          return res.json({ items: [] });
        }
        params.push(bs.ids);
        branchCond = ` AND s.group_id IS NULL OR g.branch_id = ANY($${params.length}::int[])`;
      }
      const { rows } = await pool.query(
        `SELECT s.name, COALESCE(SUM(m.delta), 0) AS total, COALESCE(json_agg(m.*) FILTER (WHERE m.id IS NOT NULL), '[]') AS marks
         FROM students s
         LEFT JOIN student_work_marks m ON m.student_id = s.id
         LEFT JOIN groups g ON g.id = s.group_id
         WHERE s.deleted_at IS NULL ${branchCond}
         GROUP BY s.id, s.name ORDER BY s.id`,
        params
      );
      res.json({ items: rows });
    } catch (e) {
      console.error('GET /api/feedbacks/work-marks:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupFeedbacksRoutes };
