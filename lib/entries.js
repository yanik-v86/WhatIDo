'use strict';

function setupEntriesRoutes(app, {
  pool, cache, requireAuth, requireAdmin, optionalAuth,
  entryAccessible, groupBelongsToBranches, branchScope,
  bindTz, tzDayStart, tzDayEnd, appTimezone,
  invalidateEntries, invalidateStats, invalidateShare,
  logAudit,
  safeUnlink, storage,
}) {
  const entryLimiter = require('express-rate-limit')({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Слишком много записей' },
  });

  app.get('/api/entries', requireAuth, entryLimiter, async (req, res) => {
    try {
      const { group_id, module_id, date_from, date_to, student_name, search, limit, offset, deleted } = req.query;
      const conditions = [];
      const params = [];
      if (deleted === '1') conditions.push('e.deleted_at IS NOT NULL');
      else conditions.push('e.deleted_at IS NULL');
      if (group_id) { params.push(group_id); conditions.push(`e.group_id = $${params.length}`); }
      if (module_id) { params.push(module_id); conditions.push(`e.module_id = $${params.length}`); }
      if (date_from) { params.push(date_from); conditions.push(`e.created_at >= ${tzDayStart(params.length)}`); }
      if (date_to) { params.push(date_to); conditions.push(`e.created_at < ${tzDayEnd(params.length)}`); }
      if (student_name) { params.push(student_name); conditions.push(`e.student_name = $${params.length}`); }
      if (search) { params.push(`%${search}%`); conditions.push(`(e.student_name ILIKE $${params.length} OR e.description ILIKE $${params.length})`); }
      if (req.user.role !== 'admin') {
        if (group_id && !(await groupBelongsToBranches(pool, req.user, group_id))) {
          return res.status(403).json({ error: 'Нет доступа к этой группе' });
        }
        const s = branchScope(req.user);
        if (!s.ids.length) {
          conditions.push('1 = 0');
        } else {
          const ph = s.ids.map(id => `$${params.push(id)}`).join(',');
          conditions.push(`g.branch_id IN (${ph})`);
        }
      }
      const tz = await appTimezone(getSetting);
      const where = conditions.length ? ' WHERE ' + bindTz(conditions.join(' AND '), params, tz).sql : '';
      const { rows: crows } = await pool.query(
        `SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id${where}`,
        params
      );
      const total = crows[0].n;
      let q = `SELECT e.*, g.name AS group_name, m.name AS module_name FROM entries e
               JOIN groups g ON g.id = e.group_id
               LEFT JOIN modules m ON m.id = e.module_id${where} ORDER BY e.created_at DESC`;
      const qparams = params.slice();
      const lim = parseInt(limit, 10);
      if (lim > 0) { qparams.push(lim); q += ` LIMIT $${qparams.length}`; }
      const off = parseInt(offset, 10);
      if (off > 0) { qparams.push(off); q += ` OFFSET $${qparams.length}`; }
      const { rows } = await pool.query(q, qparams);
      let files;
      if (rows.length) {
        const ids = rows.map(r => r.id);
        const fRes = await pool.query(
          'SELECT id, entry_id, token, name FROM project_files WHERE entry_id = ANY($1) ORDER BY id',
          [ids]
        );
        files = {};
        fRes.rows.forEach(f => { (files[f.entry_id] = files[f.entry_id] || []).push(f); });
      } else {
        files = {};
      }
      rows.forEach(r => { r.files = files[r.id] || []; });
      if (rows.length) {
        const ids = rows.map(r => r.id);
        const pRes = await pool.query(
          'SELECT id, entry_id, photo_path, caption, sort_order FROM entry_photos WHERE entry_id = ANY($1) ORDER BY sort_order, id',
          [ids]
        );
        const photos = {};
        pRes.rows.forEach(p => { (photos[p.entry_id] = photos[p.entry_id] || []).push(p); });
        rows.forEach(r => { r.photos = photos[r.id] || []; });
      } else {
        rows.forEach(r => { r.photos = []; });
      }
      res.json({ entries: rows, total });
    } catch (e) {
      console.error('GET /api/entries:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/entries/:id', requireAuth, async (req, res) => {
    try {
      if (req.user.role !== 'admin') {
        const acc = await entryAccessible(pool, req.user, req.params.id);
        if (!acc.found) return res.status(404).json({ error: 'Not found' });
        if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
      }
      const { rows } = await pool.query(
        `SELECT e.*, g.name AS group_name, m.name AS module_name FROM entries e
         JOIN groups g ON g.id = e.group_id
         LEFT JOIN modules m ON m.id = e.module_id
         WHERE e.id = $1`,
        [req.params.id]
      );
      if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
      const e = rows[0];
      const fRes = await pool.query(
        'SELECT id, entry_id, token, name FROM project_files WHERE entry_id = $1 ORDER BY id',
        [e.id]
      );
      e.files = fRes.rows;
      const pRes = await pool.query(
        'SELECT id, entry_id, photo_path, caption, sort_order FROM entry_photos WHERE entry_id = $1 ORDER BY sort_order, id',
        [e.id]
      );
      e.photos = pRes.rows;
      res.json(e);
    } catch (e) {
      console.error('GET /api/entries/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/entries', requireAuth, async (req, res) => {
    try {
      const { group_id, module_id, student_name, lesson_date, lesson_time, description, photo_path, ai_check } = req.body;
      if (!group_id) return res.status(400).json({ error: 'Нужен group_id' });
      if (req.user.role !== 'admin' && !(await groupBelongsToBranches(pool, req.user, group_id))) {
        return res.status(403).json({ error: 'Нет доступа к этой группе' });
      }
      await pool.query('BEGIN');
      const { rows } = await pool.query(
        `INSERT INTO entries (group_id, module_id, student_name, lesson_date, lesson_time, description, photo_path, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now()) RETURNING id`,
        [group_id, module_id, student_name, lesson_date, lesson_time, description, photo_path || null]
      );
      const id = rows[0].id;
      await pool.query('COMMIT');
      invalidateEntries();
      invalidateStats();
      cache.publish('whatido:events', { type: 'entries_changed' }).catch(() => {});
      res.json({ id });
    } catch (e) {
      await pool.query('ROLLBACK').catch(() => {});
      console.error('POST /api/entries:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/entries/:id', requireAuth, async (req, res) => {
    try {
      if (req.user.role !== 'admin') {
        const acc = await entryAccessible(pool, req.user, req.params.id);
        if (!acc.found) return res.status(404).json({ error: 'Not found' });
        if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
      }
      const { group_id, module_id, student_name, lesson_date, lesson_time, description, photo_path } = req.body;
      const { rowCount } = await pool.query(
        `UPDATE entries SET group_id = $1, module_id = $2, student_name = $3, lesson_date = $4, lesson_time = $5, description = $6, photo_path = $7, updated_at = now() WHERE id = $8`,
        [group_id, module_id, student_name, lesson_date, lesson_time, description, photo_path || null, req.params.id]
      );
      if (!rowCount) return res.status(404).json({ error: 'Не найдено' });
      invalidateEntries();
      invalidateStats();
      cache.publish('whatido:events', { type: 'entries_changed' }).catch(() => {});
      res.json({ ok: true });
    } catch (e) {
      console.error('PUT /api/entries/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/entries/:id', requireAuth, async (req, res) => {
    try {
      if (req.user.role !== 'admin') {
        const acc = await entryAccessible(pool, req.user, req.params.id);
        if (!acc.found) return res.status(404).json({ error: 'Not found' });
        if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
      }
      const { rows } = await pool.query(
        'UPDATE entries SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id',
        [req.params.id]
      );
      if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
      invalidateEntries();
      invalidateStats();
      cache.publish('whatido:events', { type: 'entries_changed' }).catch(() => {});
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/entries/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/entries/:id/files', requireAuth, async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT * FROM project_files WHERE entry_id = $1 ORDER BY id', [req.params.id]);
      res.json({ files: rows, total: rows.length });
    } catch (e) {
      console.error('GET /api/entries/:id/files:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/entries/:id/files', requireAuth, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/entries/:id/ai/recheck', requireAuth, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupEntriesRoutes };
