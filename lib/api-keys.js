'use strict';

const crypto = require('crypto');
const { API_KEY_DEFAULT_RPM, API_KEY_MAX_RPM } = require('./rate-limits');
const { BAN_TTL_MS, ipOf } = require('./ip-bans');
const { SESSION_CACHE_TTL_MS } = require('./cache-invalidation');

const API_KEY_PREFIX = 'wsk';
const API_KEY_SCOPES = { read: 'Чтение данных', write: 'Изменение данных' };
const API_KEY_TOUCH_MS = 5 * 60 * 1000;
const API_KEY_MAX_NAME = 150;

function hashApiKey(raw) {
  return crypto.createHash('sha256').update(String(raw), 'utf8').digest('hex');
}

function apiKeyFromRequest(req) {
  const header = req.headers['x-api-key'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const m = auth.match(/^Bearer\s+(\S+)$/i);
    if (m) return m[1];
  }
  return '';
}

function normalizeApiScopes(v) {
  const list = Array.isArray(v) ? v : (v === undefined || v === null ? [] : [v]);
  const out = [...new Set(list.map(x => String(x).trim().toLowerCase()).filter(x => Object.prototype.hasOwnProperty.call(API_KEY_SCOPES, x)))];
  return out.length ? out : ['read'];
}

function apiKeyPublic(row) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes || ['read'],
    branch_ids: row.branch_ids || [],
    rate_limit_per_min: row.rate_limit_per_min,
    created_at: row.created_at,
    last_used_at: row.last_used_at,
    last_used_ip: row.last_used_ip,
    expires_at: row.expires_at,
    revoked_at: row.revoked_at,
    user_id: row.user_id,
    username: row.username || undefined,
    user_name: row.user_name || undefined,
  };
}

function apiKeyUser(row, branchScope) {
  const owner = {
    id: row.user_id,
    username: row.username,
    name: row.user_name,
    role: row.role,
    is_active: true,
    branch_ids: row.owner_branch_ids || [],
  };
  const limit = (row.branch_ids || []).map(Number).filter(Boolean);
  if (!limit.length) return owner;
  const ownerScope = branchScope(owner);
  const allowed = ownerScope.admin ? limit : limit.filter(id => ownerScope.ids.includes(id));
  return { ...owner, role: 'tutor', branch_ids: allowed };
}

function apiKeyOwnerScope(req) {
  if (req.user.role === 'admin') return { where: '', params: [] };
  return { where: ' AND k.user_id = $1', params: [req.user.id] };
}

function apiKeyExpiry(value) {
  if (value === null || value === undefined || value === '') return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return undefined;
  return d;
}

function apiKeyRateValue(value) {
  if (value === null || value === undefined || value === '') return { ok: true, value: null };
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > API_KEY_MAX_RPM) return { ok: false, value: null };
  return { ok: true, value: n };
}

function createApiKeyService({ pool, cache, recordFailure, branchScope, logAudit }) {
  async function loadApiKey(raw) {
    if (!raw || raw.length < 32 || raw.length > 200) return null;
    const key = 'apikey:' + hashApiKey(raw);
    const cached = await cache.get(key);
    if (cached !== undefined) return cached;
    const { rows } = await pool.query(
      `SELECT k.id, k.user_id, k.name, k.prefix, k.scopes, k.branch_ids, k.rate_limit_per_min,
              k.expires_at, k.revoked_at,
              u.username, u.name AS user_name, u.role, u.is_active,
              COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS owner_branch_ids
       FROM api_keys k
       JOIN users u ON u.id = k.user_id
       LEFT JOIN user_branches ub ON ub.user_id = u.id
       WHERE k.key_hash = $1
       GROUP BY k.id, u.id`,
      [hashApiKey(raw)]
    );
    if (!rows.length) return null;
    const row = rows[0];
    if (row.revoked_at || !row.is_active) return null;
    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return null;
    const value = { id: row.id, name: row.name, scopes: row.scopes || ['read'], user: apiKeyUser(row, branchScope), rpm: row.rate_limit_per_min };
    await cache.set(key, value, SESSION_CACHE_TTL_MS);
    return value;
  }

  async function touchApiKey(id, ip) {
    try {
      const marker = 'apikey:touch:' + id;
      const last = await cache.get(marker);
      if (last !== undefined && Date.now() - Number(last) < API_KEY_TOUCH_MS) return;
      await cache.set(marker, Date.now(), API_KEY_TOUCH_MS);
      await pool.query('UPDATE api_keys SET last_used_at = now(), last_used_ip = $1 WHERE id = $2', [ip, id]);
    } catch (e) {
      console.error('api key touch:', e.message);
    }
  }

  function requireApiKey(scope) {
    return async (req, res, next) => {
      let apiKey = null;
      try {
        const raw = apiKeyFromRequest(req);
        apiKey = await loadApiKey(raw);
        if (!apiKey) {
          if (raw) await recordFailure(req, 'apikey-bruteforce', 30, BAN_TTL_MS);
          return res.status(401).json({ error: 'Invalid or expired API key' });
        }
        if (scope && !apiKey.scopes.includes(scope)) {
          return res.status(403).json({ error: `API key lacks scope: ${scope}` });
        }
        req.apiKey = apiKey;
        req.user = apiKey.user;
        touchApiKey(apiKey.id, ipOf(req));
      } catch (e) {
        console.error('requireApiKey:', e);
        return res.status(500).json({ error: 'Internal server error' });
      }
      next();
    };
  }

  function apiWrite(scope) {
    return (req, res, next) => {
      if (!req.apiKey || !req.apiKey.scopes.includes(scope)) {
        return res.status(403).json({ error: `API key lacks scope: ${scope}` });
      }
      next();
    };
  }

  async function allowedBranches(user, value) {
    const ids = [...new Set((Array.isArray(value) ? value : []).map(Number).filter(Boolean))];
    if (!ids.length) return [];
    const s = branchScope(user);
    const allowed = s.admin ? ids : ids.filter(id => s.ids.includes(id));
    if (allowed.length !== ids.length) return null;
    const { rows } = await pool.query('SELECT id FROM branches WHERE id = ANY($1::int[])', [allowed]);
    return rows.length === allowed.length ? allowed : null;
  }

  async function list(req) {
    const scope = apiKeyOwnerScope(req);
    const { rows } = await pool.query(
      `SELECT k.*, u.username, u.name AS user_name FROM api_keys k
       JOIN users u ON u.id = k.user_id
       WHERE 1=1${scope.where}
       ORDER BY k.id DESC`,
      scope.params
    );
    return rows.map(apiKeyPublic);
  }

  async function findOwned(req, id) {
    const current = await pool.query('SELECT * FROM api_keys WHERE id = $1', [id]);
    if (!current.rows.length) return { error: 'Ключ не найден', code: 404 };
    if (req.user.role !== 'admin' && current.rows[0].user_id !== req.user.id) {
      return { error: 'Forbidden', code: 403 };
    }
    return { row: current.rows[0] };
  }

  async function createKey(req, { name, scopes, branchIds, rateValue, expiresAt }) {
    const secret = crypto.randomBytes(32).toString('hex');
    const raw = `${API_KEY_PREFIX}_${secret}`;
    const expiresIso = expiresAt ? new Date(expiresAt).toISOString() : null;
    const { rows } = await pool.query(
      `INSERT INTO api_keys (user_id, name, prefix, key_hash, scopes, branch_ids, rate_limit_per_min, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [req.user.id, name, raw.slice(0, 12), hashApiKey(raw), scopes, branchIds, rateValue, expiresIso]
    );
    await logAudit(req, 'api_key.create', { id: rows[0].id, name, scopes, branch_ids: branchIds, expires_at: rows[0].expires_at });
    return { row: rows[0], raw };
  }

  async function updateKey(req, id, { name, scopes, branchIds, rateValue, expiresAt }) {
    const expiresIso = expiresAt ? new Date(expiresAt).toISOString() : null;
    const { rows } = await pool.query(
      `UPDATE api_keys SET name = $1, scopes = $2, branch_ids = $3, rate_limit_per_min = $4, expires_at = $5
       WHERE id = $6 RETURNING *`,
      [name, scopes, branchIds, rateValue, expiresIso, id]
    );
    await logAudit(req, 'api_key.update', { id: rows[0].id, name, scopes, branch_ids: branchIds, expires_at: expiresIso });
    return rows[0];
  }

  async function deleteKey(req, id, name) {
    await pool.query('DELETE FROM api_keys WHERE id = $1', [id]);
    await logAudit(req, 'api_key.delete', { id, name });
  }

  async function rotateKey(req, id) {
    const secret = crypto.randomBytes(32).toString('hex');
    const raw = `${API_KEY_PREFIX}_${secret}`;
    const { rows } = await pool.query(
      'UPDATE api_keys SET prefix = $1, key_hash = $2, revoked_at = NULL, last_used_at = NULL WHERE id = $3 RETURNING *',
      [raw.slice(0, 12), hashApiKey(raw), id]
    );
    await logAudit(req, 'api_key.rotate', { id: rows[0].id, name: rows[0].name });
    return { row: rows[0], raw };
  }

  return {
    loadApiKey,
    touchApiKey,
    requireApiKey,
    apiWrite,
    allowedBranches,
    list,
    findOwned,
    createKey,
    updateKey,
    deleteKey,
    rotateKey,
  };
}

function registerApiKeyRoutes({ app, apiKeys, requireAuth, requireAdmin, reqStr, invalidateApiKeys }) {
  app.get('/api/api-keys/meta', requireAdmin, async (_, res) => {
    res.json({ scopes: API_KEY_SCOPES, default_rpm: API_KEY_DEFAULT_RPM });
  });

  app.get('/api/api-keys', requireAuth, requireAdmin, async (req, res) => {
    const items = await apiKeys.list(req);
    res.json(items);
  });

  app.post('/api/api-keys', requireAuth, requireAdmin, async (req, res) => {
    let name;
    try {
      name = reqStr(req.body?.name, API_KEY_MAX_NAME);
    } catch {
      return res.status(400).json({ error: 'Некорректное название ключа' });
    }
    const scopes = normalizeApiScopes(req.body?.scopes);
    const expiresAt = apiKeyExpiry(req.body?.expires_at);
    if (expiresAt === undefined) return res.status(400).json({ error: 'Некорректная дата окончания' });
    const branchIds = await apiKeys.allowedBranches(req.user, req.body?.branch_ids);
    if (!branchIds) return res.status(400).json({ error: 'Недопустимый список филиалов' });
    const rate = apiKeyRateValue(req.body?.rate_limit_per_min);
    if (!rate.ok) return res.status(400).json({ error: 'Некорректный лимит запросов' });
    const { row, raw } = await apiKeys.createKey(req, { name, scopes, branchIds, rateValue: rate.value, expiresAt });
    invalidateApiKeys();
    res.status(201).json({ ...apiKeyPublic(row), key: raw });
  });

  app.put('/api/api-keys/:id', requireAuth, requireAdmin, async (req, res) => {
    const found = await apiKeys.findOwned(req, req.params.id);
    if (!found.row) return res.status(found.code).json({ error: found.error });
    const target = found.row;
    let name = target.name;
    if (req.body?.name !== undefined) {
      try {
        name = reqStr(req.body.name, API_KEY_MAX_NAME);
      } catch {
        return res.status(400).json({ error: 'Некорректное название ключа' });
      }
    }
    const scopes = req.body?.scopes !== undefined ? normalizeApiScopes(req.body.scopes) : target.scopes;
    let branchIds = target.branch_ids || [];
    if (req.body?.branch_ids !== undefined) {
      const allowed = await apiKeys.allowedBranches(req.user, req.body.branch_ids);
      if (!allowed) return res.status(400).json({ error: 'Недопустимый список филиалов' });
      branchIds = allowed;
    }
    let expiresAt = target.expires_at;
    if (req.body?.expires_at !== undefined) {
      const parsed = apiKeyExpiry(req.body.expires_at);
      if (parsed === undefined) return res.status(400).json({ error: 'Некорректная дата окончания' });
      expiresAt = parsed;
    }
    let rateValue = target.rate_limit_per_min;
    if (req.body?.rate_limit_per_min !== undefined) {
      const rate = apiKeyRateValue(req.body.rate_limit_per_min);
      if (!rate.ok) return res.status(400).json({ error: 'Некорректный лимит запросов' });
      rateValue = rate.value;
    }
    const row = await apiKeys.updateKey(req, req.params.id, { name, scopes, branchIds, rateValue, expiresAt });
    invalidateApiKeys();
    res.json(apiKeyPublic(row));
  });

  app.delete('/api/api-keys/:id', requireAuth, requireAdmin, async (req, res) => {
    const found = await apiKeys.findOwned(req, req.params.id);
    if (!found.row) return res.status(found.code).json({ error: found.error });
    await apiKeys.deleteKey(req, req.params.id, found.row.name);
    invalidateApiKeys();
    res.json({ ok: true });
  });

  app.post('/api/api-keys/:id/rotate', requireAuth, requireAdmin, async (req, res) => {
    const found = await apiKeys.findOwned(req, req.params.id);
    if (!found.row) return res.status(found.code).json({ error: found.error });
    const { row, raw } = await apiKeys.rotateKey(req, req.params.id);
    invalidateApiKeys();
    res.json({ ...apiKeyPublic(row), key: raw });
  });
}

async function ensureApiKeysTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS api_keys (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    prefix VARCHAR(16) NOT NULL,
    key_hash VARCHAR(64) NOT NULL UNIQUE,
    scopes TEXT[] NOT NULL DEFAULT ARRAY['read']::TEXT[],
    branch_ids INT[] NOT NULL DEFAULT ARRAY[]::INT[],
    rate_limit_per_min INT,
    created_at TIMESTAMPTZ DEFAULT now(),
    last_used_at TIMESTAMPTZ,
    last_used_ip VARCHAR(45),
    expires_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_api_keys_key_hash ON api_keys(key_hash)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_api_keys_user_id ON api_keys(user_id)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_api_keys_revoked_at ON api_keys(revoked_at)');
}

module.exports = {
  API_KEY_PREFIX,
  API_KEY_SCOPES,
  API_KEY_TOUCH_MS,
  API_KEY_MAX_NAME,
  hashApiKey,
  apiKeyFromRequest,
  normalizeApiScopes,
  apiKeyPublic,
  apiKeyUser,
  apiKeyOwnerScope,
  apiKeyExpiry,
  apiKeyRateValue,
  createApiKeyService,
  registerApiKeyRoutes,
  ensureApiKeysTable,
};
