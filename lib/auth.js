'use strict';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function safeUser(u) {
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    email: u.email || null,
    phone: u.phone || null,
    avatar: u.avatar || null,
    role: u.role,
    is_active: u.is_active,
    created_at: u.created_at || null,
    branch_ids: u.branch_ids || [],
  };
}

async function loadUserByToken({ pool, cache, token }) {
  if (!token || typeof token !== 'string') return null;
  const key = 'session:' + token;
  const cached = await cache.get(key);
  if (cached !== undefined) return cached;
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.name, u.role, u.is_active,
            COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN user_branches ub ON ub.user_id = u.id
     WHERE s.token = $1 AND s.expires_at > now()
     GROUP BY u.id`,
    [token]
  );
  if (!rows.length) return null;
  const user = safeUser(rows[0]);
  await cache.set(key, user, 30 * 1000);
  return user;
}

function makeRequireAuth({ pool, cache }) {
  return async (req, res, next) => {
    try {
      const token = req.headers['x-auth-token'];
      const user = await loadUserByToken({ pool, cache, token });
      if (!user || !user.is_active) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      req.user = user;
      req.authToken = token;
      next();
    } catch (e) {
      console.error('requireAuth error:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  };
}

function makeRequireAdmin({ pool, cache }) {
  return (req, res, next) => {
    if (req.user) {
      if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Forbidden: требуется роль администратора' });
      }
      return next();
    }
    const mw = makeRequireAuth({ pool, cache });
    mw(req, res, () => {
      if (req.user?.role !== 'admin') {
        return res.status(403).json({ error: 'Forbidden: требуется роль администратора' });
      }
      next();
    });
  };
}

function branchScope(user) {
  if (user.role === 'admin') return { admin: true, ids: null };
  return { admin: false, ids: user.branch_ids || [] };
}

function makeOptionalAuth({ pool, cache }) {
  return async (req, res, next) => {
    try {
      const token = req.headers['x-auth-token'];
      if (token && typeof token === 'string') {
        const user = await loadUserByToken({ pool, cache, token });
        if (user?.is_active) {
          req.user = user;
          req.authToken = token;
        }
      }
    } catch {}
    next();
  };
}

function setupAuthRoutes(app, { pool, cache, bcrypt, ADMIN_USERNAME, ADMIN_PASSWORD, apiLimiter }) {
  const requireAuth = makeRequireAuth({ pool, cache });

  app.post('/api/auth/login', apiLimiter, async (req, res) => {
    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const password = String(req.body?.password || '');
    if (!rawUsername || !password) {
      return res.status(400).json({ error: 'Введите логин и пароль' });
    }
    const { rows } = await pool.query(
      'SELECT id, username, password_hash, name, role, is_active FROM users WHERE username = $1',
      [rawUsername]
    );
    if (!rows.length) {
      return res.status(401).json({ error: 'Неверный логин или пароль' });
    }
    const u = rows[0];
    if (!u.is_active) {
      return res.status(401).json({ error: 'Пользователь деактивирован' });
    }
    const ok = await bcrypt.compare(password, u.password_hash);
    if (!ok) {
      return res.status(401).json({ error: 'Неверный логин или пароль' });
    }
    const token = require('crypto').randomBytes(32).toString('hex');
    await pool.query(
      'INSERT INTO sessions (user_id, token, expires_at) VALUES ($1, $2, now() + $3 * interval \'1 millisecond\')',
      [u.id, token, SESSION_TTL_MS]
    );
    await cache.del('session:' + token);
    res.json({ token, user: { id: u.id, username: u.username, name: u.name, role: u.role } });
  });

  app.post('/api/auth/logout', requireAuth, async (req, res) => {
    await pool.query('DELETE FROM sessions WHERE token = $1', [req.authToken]);
    await cache.del('session:' + req.authToken);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, async (req, res) => {
    res.json(req.user);
  });
}

module.exports = {
  SESSION_TTL_MS,
  safeUser,
  loadUserByToken,
  makeRequireAuth,
  makeRequireAdmin,
  branchScope,
  makeOptionalAuth,
  setupAuthRoutes,
};

