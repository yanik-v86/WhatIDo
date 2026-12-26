'use strict';

const { SETTINGS_TTL_MS } = require('./cache-invalidation');

function createSettingsService({ pool, cache }) {
  async function getSetting(key, def) {
    const cached = await cache.get('setting:' + key);
    if (cached !== undefined) return cached;
    const { rows } = await pool.query('SELECT value FROM settings WHERE key = $1', [key]);
    const value = rows.length ? rows[0].value : def;
    await cache.set('setting:' + key, value, SETTINGS_TTL_MS);
    return value;
  }

  async function trashPurgeDays() {
    const v = parseInt(await getSetting('trash_purge_days', '30'), 10);
    return Number.isFinite(v) && v >= 1 && v <= 3650 ? v : 30;
  }

  return { getSetting, trashPurgeDays };
}

module.exports = { createSettingsService };
