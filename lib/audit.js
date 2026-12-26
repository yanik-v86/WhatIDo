'use strict';

function createAuditTools(pool) {
  async function logAudit(req, action, target) {
    try {
      await pool.query(
        'INSERT INTO audit_log (user_id, action, target, ip) VALUES ($1, $2, $3, $4)',
        [req?.user?.id || null, action, target ?? null, req?.ip?.slice(0, 45) || null]
      );
    } catch (e) {
      console.error('audit log failed:', e);
    }
  }

  function apiAudit(req, action, target) {
    const merged = { ...(target || {}), via_api_key: req.apiKey ? req.apiKey.id : null };
    return logAudit(req, action, merged);
  }

  async function ensureAuditTable() {
    await pool.query(`CREATE TABLE IF NOT EXISTS audit_log (
      id SERIAL PRIMARY KEY,
      action VARCHAR(100) NOT NULL,
      target JSONB,
      ip VARCHAR(45),
      created_at TIMESTAMPTZ DEFAULT now()
    )`);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log(created_at DESC)');
    await pool.query('ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS user_id INT REFERENCES users(id) ON DELETE SET NULL');
  }

  return { logAudit, apiAudit, ensureAuditTable };
}

module.exports = { createAuditTools };
