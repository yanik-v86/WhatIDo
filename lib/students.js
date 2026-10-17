'use strict';

function setupStudentsRoutes(app, { pool, cache, requireAuth, makeRequireAdmin, upload, safeUnlink, invalidateStudents }) {
  const requireAdmin = makeRequireAdmin;

  app.get('/api/students', async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT * FROM students WHERE deleted_at IS NULL ORDER BY name');
      res.json(rows);
    } catch (e) {
      console.error('GET /api/students:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/students', requireAuth, async (req, res) => {
    try {
      const { name, group_id, branch_id } = req.body;
      const { rows } = await pool.query(
        'INSERT INTO students (name, group_id, branch_id, created_at) VALUES ($1, $2, $3, now()) RETURNING *',
        [name, group_id, branch_id]
      );
      invalidateStudents();
      res.json(rows[0]);
    } catch (e) {
      console.error('POST /api/students:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/students/:id', requireAuth, async (req, res) => {
    try {
      const { name, group_id, branch_id } = req.body;
      const { rowCount } = await pool.query(
        'UPDATE students SET name = $1, group_id = $2, branch_id = $3, updated_at = now() WHERE id = $4',
        [name, group_id, branch_id, req.params.id]
      );
      if (!rowCount) return res.status(404).json({ error: 'Не найден' });
      invalidateStudents();
      res.json({ ok: true });
    } catch (e) {
      console.error('PUT /api/students/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/students/:id', requireAuth, async (req, res) => {
    try {
      await pool.query('UPDATE students SET deleted_at = now() WHERE id = $1', [req.params.id]);
      invalidateStudents();
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/students/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupStudentsRoutes };