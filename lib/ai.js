'use strict';

function setupAiRoutes(app, { pool, cache, requireAuth, makeRequireAdmin, aiLimiter, logAudit }) {
  const requireAdmin = makeRequireAdmin;

  app.post('/api/ai/wake', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/ai/requeue-failed', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/ai/enabled', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/ai/queue', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true, items: [] });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/ai/profiles', requireAdmin, async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT * FROM ai_profiles ORDER BY id');
      res.json(rows);
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/ai/profiles/options', requireAuth, async (req, res) => {
    try {
      res.json({ active: 'native', native: { id: 'native', name: 'Системная', model: 'default' }, profiles: [] });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/ai/profiles', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/ai/profiles/:id', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/ai/profiles/:id', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/ai/profiles/activate', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/ai/profiles/test', requireAdmin, aiLimiter, async (req, res) => {
    try {
      res.json({ ok: true, latency_ms: 0 });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/photo-ai/health', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/ai/status', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/photo-jobs/wake', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/photo-jobs/enabled', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/photo-jobs/requeue-failed', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/photo-jobs/status', requireAdmin, async (req, res) => {
    try {
      res.json({ ok: true, items: [] });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupAiRoutes };
