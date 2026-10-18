'use strict';

function setupStudentsRoutes(app, {
  pool, cache, requireAuth, requireAdmin,
  branchScope, groupBelongsToBranches,
  invalidateStudents, invalidateStats, logAudit,
  safeUnlink, storage,
}) {
  app.get('/api/students', async (req, res) => {
    try {
      const bs = branchScope(req.user || { role: 'admin', branch_ids: [] });
      let where = '';
      let params = [];
      if (!bs.admin) {
        if (!bs.ids.length) where = 'WHERE 1 = 0';
        else { where = 'WHERE branch_id = ANY($1::int[])'; params = [bs.ids]; }
      }
      const { rows } = await pool.query(
        `SELECT * FROM students WHERE deleted_at IS NULL ${where} ORDER BY name`,
        params
      );
      res.json(rows);
    } catch (e) {
      console.error('GET /api/students:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/students/:id', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Неверный id' });
      const { rows } = await pool.query('SELECT * FROM students WHERE id = $1 AND deleted_at IS NULL', [id]);
      if (!rows.length) return res.status(404).json({ error: 'Не найден' });
      if (req.user.role !== 'admin') {
        const g = await pool.query('SELECT g.branch_id FROM students s LEFT JOIN groups g ON g.id = s.group_id WHERE s.id = $1', [id]);
        if (!g.rows.length || (g.rows[0].branch_id && !(req.user.branch_ids || []).includes(g.rows[0].branch_id))) {
          return res.status(403).json({ error: 'Нет доступа' });
        }
      }
      res.json(rows[0]);
    } catch (e) {
      console.error('GET /api/students/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/students', requireAuth, async (req, res) => {
    try {
      const { name, group_id } = req.body;
      if (!name?.trim()) return res.status(400).json({ error: 'Name required' });
      const gid = group_id ? Number(group_id) : null;
      if (req.user.role !== 'admin' && gid && !(await groupBelongsToBranches(pool, req.user, gid))) {
        return res.status(403).json({ error: 'Нет доступа к этой группе' });
      }
      try {
        const { rows } = await pool.query(
          'INSERT INTO students (name, group_id) VALUES ($1, $2) RETURNING *',
          [name.trim(), gid]
        );
        await logAudit(req, 'student.create', { id: rows[0].id, name: name.trim() });
        invalidateStudents();
        invalidateStats();
        return res.status(201).json(rows[0]);
      } catch (e) {
        if (e.code === '23505') {
          const { rows: revived } = await pool.query(
            'UPDATE students SET deleted_at = NULL, purge_at = NULL, group_id = $2 WHERE name = $1 AND deleted_at IS NOT NULL RETURNING *',
            [name.trim(), gid]
          );
          if (revived.length) {
            await logAudit(req, 'student.create', { id: revived[0].id, name: name.trim(), restored: true });
            invalidateStudents();
            invalidateStats();
            return res.status(201).json(revived[0]);
          }
          return res.status(409).json({ error: 'Duplicate' });
        }
        throw e;
      }
    } catch (e) {
      console.error('POST /api/students:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/students/:id', requireAuth, async (req, res) => {
    try {
      const { name, group_id } = req.body;
      if (!name?.trim()) return res.status(400).json({ error: 'Name required' });
      const newGid = group_id === undefined || group_id === null || group_id === '' ? null : Number(group_id);
      if (req.user.role !== 'admin') {
        const { rows: cur } = await pool.query(
          `SELECT s.group_id FROM students s WHERE s.id = $1 AND s.deleted_at IS NULL`,
          [req.params.id]
        );
        if (!cur.length) return res.status(404).json({ error: 'Not found' });
        const curGid = cur[0].group_id;
        if (curGid && !(await groupBelongsToBranches(pool, req.user, curGid))) {
          return res.status(403).json({ error: 'Нет доступа к этому ученику' });
        }
        if (newGid && !(await groupBelongsToBranches(pool, req.user, newGid))) {
          return res.status(403).json({ error: 'Нет доступа к этой группе' });
        }
      }
      try {
        const { rows } = await pool.query(
          `UPDATE students SET name = $1, group_id = $2 WHERE id = $3 AND deleted_at IS NULL RETURNING *`,
          [name.trim(), newGid, req.params.id]
        );
        if (!rows.length) return res.status(404).json({ error: 'Not found' });
        await logAudit(req, 'student.update', { id: req.params.id, name: name.trim() });
        invalidateStudents();
        return res.json(rows[0]);
      } catch (e) {
        if (e.code === '23505') return res.status(409).json({ error: 'Duplicate' });
        throw e;
      }
    } catch (e) {
      console.error('PUT /api/students/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/students/:id', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (req.user.role !== 'admin') {
        const { rows: cur } = await pool.query(
          'SELECT s.group_id FROM students s WHERE s.id = $1 AND s.deleted_at IS NULL', [id]
        );
        if (!cur.length) return res.status(404).json({ error: 'Not found' });
        const gid = cur[0].group_id;
        if (gid && !(await groupBelongsToBranches(pool, req.user, gid))) {
          return res.status(403).json({ error: 'Нет доступа к этому ученику' });
        }
      }
      await pool.query('UPDATE students SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL', [id]);
      await logAudit(req, 'student.delete', { id });
      invalidateStudents();
      invalidateStats();
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/students/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/students/:id/restore', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (req.user.role !== 'admin') {
        const { rows: cur } = await pool.query(
          'SELECT s.group_id FROM students s WHERE s.id = $1 AND s.deleted_at IS NOT NULL', [id]
        );
        if (!cur.length) return res.status(404).json({ error: 'Not found' });
        const gid = cur[0].group_id;
        if (!(await groupBelongsToBranches(pool, req.user, gid))) {
          return res.status(403).json({ error: 'Нет доступа к этому ученику' });
        }
      }
      const result = await pool.query(
        'UPDATE students SET deleted_at = NULL, purge_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL', [id]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Ученик не найден или не в корзине' });
      }
      await logAudit(req, 'student.restore', { id });
      invalidateStudents();
      invalidateStats();
      res.json({ ok: true });
    } catch (e) {
      console.error('PUT /api/students/:id/restore:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/students/:id/permanent', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (req.user.role !== 'admin') {
        const { rows: cur } = await pool.query(
          'SELECT s.group_id FROM students s WHERE s.id = $1 AND s.deleted_at IS NOT NULL', [id]
        );
        if (!cur.length) return res.status(404).json({ error: 'Not found' });
        const gid = cur[0].group_id;
        if (!(await groupBelongsToBranches(pool, req.user, gid))) {
          return res.status(403).json({ error: 'Нет доступа к этому ученику' });
        }
      }
      await pool.query(`UPDATE students SET purge_at = now() + ($2 || ' days')::interval WHERE id = $1 AND deleted_at IS NOT NULL AND purge_at IS NULL`, [id, await (async () => {
        const v = parseInt(await (async () => {
          const { rows } = await pool.query("SELECT value FROM settings WHERE key = 'trash_purge_days'");
          return rows.length ? rows[0].value : '30';
        })(), 10);
        return Number.isFinite(v) && v >= 1 && v <= 3650 ? v : 30;
      })()]);
      await logAudit(req, 'student.schedule-delete', { id });
      invalidateStudents();
      invalidateStats();
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/students/:id/permanent:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/students/:id/unschedule', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (req.user.role !== 'admin') {
        const { rows: cur } = await pool.query(
          'SELECT s.group_id FROM students s WHERE s.id = $1 AND s.purge_at IS NOT NULL', [id]
        );
        if (!cur.length) return res.status(404).json({ error: 'Not found' });
        const gid = cur[0].group_id;
        if (!(await groupBelongsToBranches(pool, req.user, gid))) {
          return res.status(403).json({ error: 'Нет доступа к этому ученику' });
        }
      }
      const result = await pool.query(
        'UPDATE students SET purge_at = NULL WHERE id = $1 AND purge_at IS NOT NULL', [id]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Ученик не найден или не помечен на удаление' });
      }
      await logAudit(req, 'student.unschedule', { id });
      invalidateStudents();
      res.json({ ok: true });
    } catch (e) {
      console.error('PUT /api/students/:id/unschedule:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/students/:id/profile', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Неверный id ученика' });
      const { rows } = await pool.query('SELECT * FROM students WHERE id = $1 AND deleted_at IS NULL', [id]);
      if (!rows.length) return res.status(404).json({ error: 'Не найден' });
      res.json(rows[0].profile || {});
    } catch (e) {
      console.error('GET /api/students/:id/profile:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/students/:id/profile', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const { rows } = await pool.query('SELECT * FROM students WHERE id = $1 AND deleted_at IS NULL', [id]);
      if (!rows.length) return res.status(404).json({ error: 'Не найден' });
      await pool.query('UPDATE students SET profile = $2 WHERE id = $1', [id, req.body || {}]);
      invalidateStudents();
      res.json({ ok: true });
    } catch (e) {
      console.error('PUT /api/students/:id/profile:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/students/:id/photos', requireAuth, async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT * FROM student_photos WHERE student_id = $1 ORDER BY id', [req.params.id]);
      res.json(rows);
    } catch (e) {
      console.error('GET /api/students/:id/photos:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/students/:id/overview', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const { rows: srows } = await pool.query(
        `SELECT s.*, g.name AS group_name FROM students s LEFT JOIN groups g ON g.id = s.group_id WHERE s.id = $1 AND s.deleted_at IS NULL`,
        [id]
      );
      if (!srows.length) return res.status(404).json({ error: 'Не найден' });
      const student = srows[0];
      const entries = await pool.query(
        'SELECT * FROM entries WHERE student_name = $1 ORDER BY created_at DESC LIMIT 200', [student.name]
      );
      const feedbacks = await pool.query(
        'SELECT * FROM feedbacks WHERE resident = $1 ORDER BY feedback_date DESC LIMIT 200', [student.name]
      );
      res.json({ student, entries: { items: entries.rows, total: entries.rowCount }, feedbacks: { items: feedbacks.rows, total: feedbacks.rowCount } });
    } catch (e) {
      console.error('GET /api/students/:id/overview:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/students/batch-group', requireAuth, async (req, res) => {
    try {
      const { group_id, student_ids } = req.body;
      if (!group_id || !Array.isArray(student_ids) || !student_ids.length) {
        return res.status(400).json({ error: 'group_id and student_ids required' });
      }
      if (req.user.role !== 'admin' && !(await groupBelongsToBranches(pool, req.user, group_id))) {
        return res.status(403).json({ error: 'Нет доступа к этой группе' });
      }
      const ids = [...new Set(student_ids.map(Number).filter(Boolean))];
      if (!ids.length) return res.status(400).json({ error: 'No valid students' });
      await pool.query(
        `UPDATE students SET group_id = $1 WHERE id = ANY($2)`,
        [group_id, ids]
      );
      invalidateStudents();
      invalidateStats();
      res.json({ ok: true });
    } catch (e) {
      console.error('POST /api/students/batch-group:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupStudentsRoutes };
