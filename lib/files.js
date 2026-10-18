'use strict';

function setupFilesRoutes(app, { pool, cache, requireAuth, requireAdmin, storage, safeUnlink, fileLimiter, invalidateEntries, invalidateShare, logAudit }) {
  function isImageName(name) {
    const ext = (require('path').extname(name || '') || '').toLowerCase();
    return ['.jpg','.jpeg','.png','.gif','.webp','.bmp','.avif','.ico','.heic','.heif','.jfif'].includes(ext);
  }
  function isPlayableVideoName(name) {
    const ext = (require('path').extname(name || '') || '').toLowerCase();
    return ['.mp4','.m4v','.webm','.ogv'].includes(ext);
  }

  app.get('/api/files', requireAuth, async (req, res) => {
    try {
      const { search, student_name, group_id, date_from, date_to, limit, offset } = req.query;
      const conditions = ['e.deleted_at IS NULL'];
      const params = [];
      if (search) { params.push(`%${search}%`); conditions.push(`pf.name ILIKE $${params.length}`); }
      if (student_name) { params.push(student_name); conditions.push(`e.student_name = $${params.length}`); }
      if (group_id) { params.push(group_id); conditions.push(`e.group_id = $${params.length}`); }
      if (date_from) { params.push(date_from); conditions.push(`e.created_at >= $${params.length}`); }
      if (date_to) { params.push(date_to); conditions.push(`e.created_at < $${params.length}`); }
      if (req.user.role !== 'admin') {
        if (group_id) {
          const { rows } = await pool.query('SELECT branch_id FROM groups WHERE id = $1', [group_id]);
          if (!rows.length || !(req.user.branch_ids || []).includes(rows[0].branch_id)) {
            return res.status(403).json({ error: 'Нет доступа к этой группе' });
          }
        }
        const ids = req.user.branch_ids || [];
        if (!ids.length) conditions.push('1 = 0');
        else { params.push(ids); conditions.push(`g.branch_id = ANY($${params.length}::int[])`); }
      }
      const where = ' WHERE ' + conditions.join(' AND ');
      const { rows: crows } = await pool.query(
        `SELECT count(*)::int AS n FROM project_files pf JOIN entries e ON e.id = pf.entry_id JOIN groups g ON g.id = e.group_id${where}`,
        params
      );
      const total = crows[0].n;
      let q = `SELECT pf.id, pf.token, pf.name, pf.path, e.student_name, e.created_at, g.name AS group_name
               FROM project_files pf
               JOIN entries e ON e.id = pf.entry_id
               JOIN groups g ON g.id = e.group_id${where}
               ORDER BY pf.id DESC`;
      const qparams = params.slice();
      const lim = parseInt(limit, 10);
      if (lim > 0) { qparams.push(lim); q += ` LIMIT $${qparams.length}`; }
      const off = parseInt(offset, 10);
      if (off > 0) { qparams.push(off); q += ` OFFSET $${qparams.length}`; }
      const { rows } = await pool.query(q, qparams);
      const files = await Promise.all(rows.map(async r => {
        const size = await storage.sizeOf(r.path).catch(() => 0);
        return { id: r.id, token: r.token, name: r.name, student_name: r.student_name, group_name: r.group_name, created_at: r.created_at, size };
      }));
      res.json({ files, total });
    } catch (e) {
      console.error('GET /api/files:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/files/detached', requireAdmin, async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT * FROM project_files WHERE entry_id IS NULL ORDER BY id DESC');
      res.json({ files: rows, total: rows.length });
    } catch (e) {
      console.error('GET /api/files/detached:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/files/:id/detach', requireAuth, async (req, res) => {
    try {
      if (req.user.role !== 'admin') {
        const { rows } = await pool.query(
          `SELECT pf.entry_id, e.group_id FROM project_files pf LEFT JOIN entries e ON e.id = pf.entry_id WHERE pf.id = $1`,
          [req.params.id]
        );
        if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
        const { entry_id, group_id } = rows[0];
        if (!entry_id) return res.status(403).json({ error: 'Нет доступа к этому файлу' });
        const g = await pool.query('SELECT branch_id FROM groups WHERE id = $1', [group_id]);
        if (!g.rows.length || !(req.user.branch_ids || []).includes(g.rows[0].branch_id)) {
          return res.status(403).json({ error: 'Нет доступа к этому файлу' });
        }
      }
      const { rows } = await pool.query(
        'UPDATE project_files SET entry_id = NULL, detached_at = now() WHERE id = $1 RETURNING *',
        [req.params.id]
      );
      if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
      invalidateShare();
      invalidateEntries();
      res.json({ ok: true });
    } catch (e) {
      console.error('POST /api/files/:id/detach:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/files/:id', requireAuth, async (req, res) => {
    try {
      if (req.user.role !== 'admin') {
        const { rows } = await pool.query(
          `SELECT pf.entry_id, e.group_id FROM project_files pf LEFT JOIN entries e ON e.id = pf.entry_id WHERE pf.id = $1`,
          [req.params.id]
        );
        if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
        const { entry_id, group_id } = rows[0];
        if (!entry_id) return res.status(403).json({ error: 'Нет доступа к этому файлу' });
        const g = await pool.query('SELECT branch_id FROM groups WHERE id = $1', [group_id]);
        if (!g.rows.length || !(req.user.branch_ids || []).includes(g.rows[0].branch_id)) {
          return res.status(403).json({ error: 'Нет доступа к этому файлу' });
        }
      }
      const { rows } = await pool.query('SELECT path FROM project_files WHERE id = $1', [req.params.id]);
      if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
      safeUnlink(rows[0].path);
      await pool.query('DELETE FROM project_files WHERE id = $1', [req.params.id]);
      invalidateShare();
      invalidateEntries();
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/files/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/files/:token', fileLimiter, async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT path, name FROM project_files WHERE token = $1', [req.params.token]);
      if (!rows.length) return res.status(404).json({ error: 'Not found' });
      const r = rows[0];
      const key = storage.keyFromPath ? storage.keyFromPath(r.path) : r.path;
      if (!key) return res.status(404).json({ error: 'File missing' });
      if (isImageName(r.name)) {
        if (req.query.thumb) {
          // thumb handled by /uploads/thumb route
        }
        if (req.query.download) {
          const ok = await storage.streamTo(res, key, { download: true, name: r.name });
          if (!ok && !res.headersSent) return res.status(404).json({ error: 'File missing' });
          return;
        }
        const ok = await storage.streamTo(res, key, { cacheControl: 'public, max-age=31536000, immutable' });
        if (!ok && !res.headersSent) return res.status(404).json({ error: 'File missing' });
        return;
      }
      if (isPlayableVideoName(r.name) && req.query.play) {
        const size = await storage.sizeOf(key);
        if (!size) return res.status(404).json({ error: 'File missing' });
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Length', String(size));
        const ok = await storage.streamTo(res, key, { cacheControl: 'private, max-age=3600' });
        if (!ok && !res.headersSent) return res.status(404).json({ error: 'File missing' });
        return;
      }
      const ok = await storage.streamTo(res, key, { download: true, name: r.name });
      if (!ok && !res.headersSent) return res.status(404).json({ error: 'File missing' });
    } catch (e) {
      console.error('GET /api/files/:token:', e);
      if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupFilesRoutes };
