'use strict';

const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const { ipOf } = require('./ip-bans');

const FILE_LIMIT_MAX = Math.max(1, parseInt(process.env.FILE_LIMIT_MAX || '1200', 10) || 1200);
const API_KEY_DEFAULT_RPM = 120;
const API_KEY_MAX_RPM = 10000;

function createRateLimits({ cache }) {
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore('api', 15 * 60 * 1000),
    message: { error: 'Слишком много запросов. Попробуйте позже.' },
  });

  const entryLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore('entry', 15 * 60 * 1000),
    message: { error: 'Слишком много запросов. Подождите немного.' },
  });

  const fileLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: FILE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore('file', 15 * 60 * 1000),
    message: { error: 'Слишком много запросов. Попробуйте позже.' },
  });

  const chatLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore('chat', 60 * 1000),
    message: { error: 'Слишком много сообщений. Подождите минуту.' },
  });

  const aiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore('ai', 60 * 1000),
    message: { error: 'Слишком много запросов к ИИ. Подождите минуту.' },
  });

  const apiKeyLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: (req) => {
      const rpm = req.apiKey && req.apiKey.rpm;
      return Number.isInteger(rpm) && rpm > 0 ? Math.min(rpm, API_KEY_MAX_RPM) : API_KEY_DEFAULT_RPM;
    },
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore('apikey', 60 * 1000),
    keyGenerator: (req) => (req.apiKey ? 'k' + req.apiKey.id : 'ip' + ipKeyGenerator(ipOf(req))),
    message: { error: 'Превышен лимит запросов для API-ключа' },
  });

  return { apiLimiter, entryLimiter, fileLimiter, apiKeyLimiter, chatLimiter, aiLimiter };
}

module.exports = {
  FILE_LIMIT_MAX,
  API_KEY_DEFAULT_RPM,
  API_KEY_MAX_RPM,
  createRateLimits,
};
