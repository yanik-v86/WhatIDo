'use strict';

const { branchScope, SESSION_CACHE_TTL_MS } = require('./auth');

const SETTINGS_TTL_MS = 30 * 1000;
const PUBLIC_TTL_MS = 60 * 1000;
const SHARE_TTL_MS = 60 * 1000;
const STATS_TTL_MS = 15 * 1000;
const SYSTEM_TTL_MS = 30 * 1000;

function scopeKey(user) {
  if (!user) return 'anon';
  const s = branchScope(user);
  if (s.admin) return 'all';
  return s.ids.length ? s.ids.slice().sort((a, b) => a - b).join('-') : 'none';
}

function createCacheInvalidation({ cache, broadcastLessonChanged, broadcastFeedbackChanged, broadcastShortsChanged }) {
  async function cacheGet(key) {
    return cache.get(key);
  }

  async function cacheSet(key, value, ttlMs) {
    return cache.set(key, value, ttlMs);
  }

  function cacheDrop(keyPrefix) {
    cache.dropPrefix(keyPrefix).catch(err => console.error('Cache drop failed:', err.message));
  }

  async function cacheWrap(key, ttlMs, fn) {
    return cache.wrap(key, ttlMs, fn);
  }

  function invalidateSettings() { cacheDrop('setting:'); cacheDrop('share:payload:'); cacheDrop('public-settings'); }
  function invalidateStudents() { cacheDrop('students:'); }
  function invalidateGroups() { cacheDrop('groups:'); cacheDrop('students:'); cacheDrop('share:payload:'); }
  function invalidateEntries() { cacheDrop('entries:'); cacheDrop('students:'); cacheDrop('share:payload:'); }
  function invalidateLessonReports() {
    cacheDrop('lessons:'); cacheDrop('stats:'); cacheDrop('dashboard:');
    broadcastLessonChanged();
  }
  function invalidateFeedbacks() {
    cacheDrop('feedbacks:');
    broadcastFeedbackChanged();
  }
  function invalidateShorts() {
    cacheDrop('shorts:');
    broadcastShortsChanged();
  }
  function invalidateSessions() { cacheDrop('session:'); }
  function invalidateApiKeys() { cacheDrop('apikey:'); cacheDrop('rl:apikey'); }
  function invalidateShare() { cacheDrop('share:payload:'); }
  function invalidateStats() { cacheDrop('stats:'); cacheDrop('dashboard:'); cacheDrop('system-info'); }
  function invalidateAll() { cache.clear().catch(err => console.error('Cache clear failed:', err.message)); }

  return {
    cacheGet,
    cacheSet,
    cacheDrop,
    cacheWrap,
    invalidateSettings,
    invalidateStudents,
    invalidateGroups,
    invalidateEntries,
    invalidateLessonReports,
    invalidateFeedbacks,
    invalidateShorts,
    invalidateSessions,
    invalidateApiKeys,
    invalidateShare,
    invalidateStats,
    invalidateAll,
  };
}

module.exports = {
  createCacheInvalidation,
  scopeKey,
  SETTINGS_TTL_MS,
  PUBLIC_TTL_MS,
  SHARE_TTL_MS,
  STATS_TTL_MS,
  SYSTEM_TTL_MS,
  SESSION_CACHE_TTL_MS,
};
