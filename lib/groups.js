'use strict';

function setupGroupsRoutes(app, { pool, cache, requireAuth, requireAdmin, branchWhere, groupBelongsToBranches, invalidateGroups, invalidateEntries, invalidateStats, logAudit }) {
  app.get('/api/groups', async (req, res) => {
    try {
      const bs = branchScopeLocal(req.user || { role: 'admin', branch_ids: [] });
      let where = '';
      let params = [];
      if (!bs.admin) {
        if (!bs.ids.length) where = 'WHERE 1 = 0';
        else { where = 'WHERE branch_id = ANY($1::int[])'; params = [bs.ids]; }
      }
      const { rows } = await pool.query(
        `SELECT g.*, COUNT(e.id)::int AS entries_count
         FROM groups g
         LEFT JOIN entries e ON e.group_id = g.id
         ${where}
         GROUP BY g.id
         ORDER BY g.name`,
        params
      );
      res.json(rows);
    } catch (e) {
      console.error('GET /api/groups:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/groups/active', async (_, res) => {
    try {
      const { rows } = await pool.query(
        `SELECT g.id, g.name, g.branch_id
         FROM groups g
         WHERE g.deleted_at IS NULL
         ORDER BY g.name`
      );
      res.json(rows);
    } catch (e) {
      console.error('GET /api/groups/active:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/groups', requireAuth, async (req, res) => {
    try {
      const { name, branch_id } = req.body;
      const { rows } = await pool.query(
        'INSERT INTO groups (name, branch_id, created_at) VALUES ($1, $2, now()) RETURNING *',
        [name, branch_id]
      );
      invalidateGroups();
      res.json(rows[0]);
    } catch (e) {
      console.error('POST /api/groups:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/groups/:id', requireAuth, async (req, res) => {
    try {
      const { name, branch_id } = req.body;
      const { rowCount } = await pool.query(
        'UPDATE groups SET name = $1, branch_id = $2, updated_at = now() WHERE id = $3',
        [name, branch_id, req.params.id]
      );
      if (!rowCount) return res.status(404).json({ error: 'Не найдено' });
      invalidateGroups();
      res.json({ ok: true });
    } catch (e) {
      console.error('PUT /api/groups/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/groups/:id', requireAuth, async (req, res) => {
    try {
      await pool.query('UPDATE groups SET deleted_at = now() WHERE id = $1', [req.params.id]);
      invalidateGroups();
      invalidateEntries();
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/groups/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/groups/:id/restore', requireAuth, async (req, res) => {
    try {
      const { rowCount } = await pool.query('UPDATE groups SET deleted_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL', [req.params.id]);
      if (!rowCount) return res.status(400).json({ error: 'Не удалена' });
      invalidateGroups();
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/groups/:id/permanent', requireAuth, async (req, res) => {
    try {
      await pool.query('DELETE FROM groups WHERE id = $1', [req.params.id]);
      invalidateGroups();
      invalidateEntries();
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/groups/:id/unschedule', requireAuth, async (req, res) => {
    try {
      const { rowCount } = await pool.query('UPDATE groups SET purge_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL', [req.params.id]);
      if (!rowCount) return res.status(400).json({ error: 'Не удалена' });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/branches', requireAuth, async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT * FROM branches ORDER BY name');
      res.json(rows);
    } catch (e) {
      console.error('GET /api/branches:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/branches', requireAdmin, async (req, res) => {
    try {
      const { name } = req.body;
      const { rows } = await pool.query('INSERT INTO branches (name) VALUES ($1) RETURNING *', [name]);
      res.json(rows[0]);
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/branches/:id', requireAdmin, async (req, res) => {
    try {
      const { name } = req.body;
      await pool.query('UPDATE branches SET name = $1 WHERE id = $2', [name, req.params.id]);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/branches/:id', requireAdmin, async (req, res) => {
    try {
      await pool.query('DELETE FROM branches WHERE id = $1', [req.params.id]);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

function branchScopeLocal(user) {
  if (user.role === 'admin') return { admin: true, ids: null };
  return { admin: false, ids: user.branch_ids || [] };
}

module.exports = { setupGroupsRoutes };
