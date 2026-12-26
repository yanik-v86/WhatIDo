'use strict';

const bcrypt = require('bcrypt');
const crypto = require('crypto');
const { SESSION_TTL_MS } = require('./auth');
const { BAN_TTL_MS } = require('./ip-bans');
const { safeUser } = require('./users');

function registerAuthRoutes(deps) {
  const {
    app,
    pool,
    cache,
    apiLimiter,
    requireAuth,
    recordFailure,
    logAudit,
  } = deps;

  app.post('/api/auth/login', apiLimiter, async (req, res) => {
    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const password = String(req.body?.password || '');
    if (typeof req.body?.website === 'string' && req.body.website) {
      await recordFailure(req, 'honeypot', 1, BAN_TTL_MS);
      return res.status(401).json({ error: 'Неверный логин или пароль' });
    }
    if (!rawUsername || rawUsername.length > 100 || !password) {
      return res.status(401).json({ error: 'Неверный логин или пароль' });
    }
    const username = rawUsername;
    const { rows } = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
    const user = rows[0];
    if (!user || !user.is_active) {
      await recordFailure(req, 'login-bruteforce', 10, BAN_TTL_MS);
      return res.status(401).json({ error: 'Неверный логин или пароль' });
    }
    const valid = await bcrypt.compare(password, user.password_hash || '');
    if (!valid) {
      await recordFailure(req, 'login-bruteforce', 10, BAN_TTL_MS);
      return res.status(401).json({ error: 'Неверный логин или пароль' });
    }
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await pool.query('INSERT INTO sessions (user_id, token, expires_at) VALUES ($1, $2, $3)', [user.id, token, expiresAt.toISOString()]);
    await logAudit({ ip: req.ip, user: { id: user.id } }, 'auth.login', { username: user.username });
    res.json({ token, expires_at: expiresAt.toISOString() });
  });

  app.post('/api/auth/logout', requireAuth, async (req, res) => {
    await pool.query('DELETE FROM sessions WHERE token = $1', [req.authToken]);
    await cache.del('session:' + req.authToken);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, async (req, res) => {
    res.json(safeUser(req.user));
  });
}

module.exports = { registerAuthRoutes };
