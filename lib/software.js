const multer = require('multer');
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const net = require('net');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const SOFTWARE_TITLE_MAX = 200;
const SOFTWARE_DESC_MAX = 2000;
const SOFTWARE_FILE_NAME_MAX = 255;
const SOFTWARE_FILE_LIMIT_MB = Math.max(1, parseInt(process.env.SOFTWARE_FILE_LIMIT_MB || '100', 10) || 100);
const SOFTWARE_FILE_LIMIT_BYTES = SOFTWARE_FILE_LIMIT_MB * 1024 * 1024;
const SOFTWARE_FILE_TOO_LARGE = `Файл слишком большой (макс. ${SOFTWARE_FILE_LIMIT_MB} МБ)`;
const SOFTWARE_IMAGE_MAX_BYTES = 6 * 1024 * 1024;
const SOFTWARE_META_MAX_BYTES = 512 * 1024;
const SOFTWARE_META_TIMEOUT_MS = 9000;
const SOFTWARE_IMAGE_TIMEOUT_MS = 12000;
const SOFTWARE_AI_TIMEOUT_MS = 120000;

const SOFTWARE_FILE_ALLOWED_EXT = new Set([
  '.exe', '.msi', '.msix', '.appx', '.dmg', '.pkg', '.deb', '.rpm', '.apk', '.appimage',
  '.zip', '.rar', '.7z', '.tar', '.gz', '.tgz', '.bz2', '.xz',
  '.iso', '.img', '.jar', '.bat', '.cmd', '.ps1', '.sh', '.py',
  '.json', '.xml', '.txt', '.md', '.csv', '.pdf', '.rtf',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp',
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.ico',
]);

const SOFTWARE_SELECT = `s.id, s.title, s.url, s.description, s.photo_path, s.image_mode, s.file_path,
  s.file_name, s.is_active, s.sort_order, s.author_id, s.created_at, s.updated_at,
  u.name AS author_name, u.username AS author_username, u.avatar AS author_avatar`;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function fixFilename(str) {
  try {
    return Buffer.from(str, 'latin1').toString('utf8');
  } catch {
    return str;
  }
}

function parseSoftwareBool(v, label) {
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  throw new HttpError(400, `Поле ${label} должно быть true или false`);
}

function uploadedSoftwareName(file) {
  const original = path.basename(String(file.originalname || file.filename || 'file').replace(/\\/g, '/').replace(/[\x00-\x1f\x7f]/g, ''));
  return original.slice(0, SOFTWARE_FILE_NAME_MAX) || file.filename;
}

const softwareFileUpload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync('uploads', { recursive: true });
      cb(null, 'uploads');
    },
    filename: (_, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: SOFTWARE_FILE_LIMIT_BYTES },
  fileFilter: (_, file, cb) => {
    file.originalname = fixFilename(file.originalname || '');
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ext || !SOFTWARE_FILE_ALLOWED_EXT.has(ext)) {
      return cb(new Error('Not allowed extension'));
    }
    cb(null, true);
  },
});

async function ensureSoftwareTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS software (
    id SERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    url VARCHAR(500) NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    photo_path TEXT,
    image_mode VARCHAR(10) NOT NULL DEFAULT 'cover',
    file_path TEXT,
    file_name VARCHAR(255),
    is_active BOOLEAN NOT NULL DEFAULT true,
    sort_order INT NOT NULL DEFAULT 0,
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query("ALTER TABLE software ADD COLUMN IF NOT EXISTS url VARCHAR(500) NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE software ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''");
  await pool.query('ALTER TABLE software ADD COLUMN IF NOT EXISTS photo_path TEXT');
  await pool.query("ALTER TABLE software ADD COLUMN IF NOT EXISTS image_mode VARCHAR(10) NOT NULL DEFAULT 'cover'");
  await pool.query('ALTER TABLE software ADD COLUMN IF NOT EXISTS file_path TEXT');
  await pool.query('ALTER TABLE software ADD COLUMN IF NOT EXISTS file_name VARCHAR(255)');
  await pool.query('ALTER TABLE software ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true');
  await pool.query('ALTER TABLE software ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0');
  await pool.query('ALTER TABLE software ADD COLUMN IF NOT EXISTS author_id INT REFERENCES users(id) ON DELETE SET NULL');
  await pool.query('ALTER TABLE software ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT now()');
  await pool.query('ALTER TABLE software ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now()');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_software_sort ON software(sort_order, id)');
}

function softwareTitle(v) {
  if (typeof v !== 'string') throw new HttpError(400, 'Название обязательно');
  const s = v.trim();
  if (!s) throw new HttpError(400, 'Название обязательно');
  if (s.length > SOFTWARE_TITLE_MAX) throw new HttpError(400, `Название слишком длинное (макс. ${SOFTWARE_TITLE_MAX} символов)`);
  return s;
}

function softwareDescription(v) {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'string') throw new HttpError(400, 'Неверное описание');
  const s = v.trim();
  if (s.length > SOFTWARE_DESC_MAX) throw new HttpError(400, `Описание слишком длинное (макс. ${SOFTWARE_DESC_MAX} символов)`);
  return s;
}

function softwareImageMode(v) {
  return v === 'logo' ? 'logo' : 'cover';
}

function parsePublicUrl(v, label, parseShareLinkUrl) {
  const raw = typeof v === 'string' ? v.trim() : '';
  if (!raw) return '';
  try {
    return parseShareLinkUrl(raw) || '';
  } catch (e) {
    throw new HttpError(400, label ? `${label}: ${e.message}` : e.message);
  }
}

function softwareUrl(v, parseShareLinkUrl) {
  return parsePublicUrl(v, '', parseShareLinkUrl);
}

function parseIdParam(req, message) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(400, message || 'Некорректный идентификатор');
  return id;
}

function isPrivateIp(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    if (p[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const s = ip.toLowerCase();
    if (s === '::' || s === '::1') return true;
    if (s.startsWith('fc') || s.startsWith('fd')) return true;
    if (/^fe[89ab]/.test(s)) return true;
    if (s.startsWith('::ffff:')) return isPrivateIp(s.slice(7));
    return false;
  }
  return true;
}

async function resolvePublicAddress(u) {
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new Error('Некорректная ссылка');
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Внутренние адреса запрещены');
    return { address: host, family: net.isIPv6(host) ? 6 : 4 };
  }
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error('Внутренние адреса запрещены');
  const pick = addrs[0];
  return { address: pick.address, family: pick.family };
}

async function resolvePublicUrl(urlString) {
  let u;
  try {
    u = new URL(urlString);
  } catch {
    throw new Error('Некорректная ссылка');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Только http:// или https://');
  if (u.username || u.password) throw new Error('Ссылка с логином и паролем не поддерживается');
  const resolved = await resolvePublicAddress(u);
  return { url: u, address: resolved.address, family: resolved.family };
}

async function assertPublicUrl(urlString) {
  return (await resolvePublicUrl(urlString)).url;
}

function requestPublicOnce(u, resolved, opts, maxBytes, signal) {
  return new Promise((resolve, reject) => {
    const transport = u.protocol === 'https:' ? https : http;
    const hostname = u.hostname.replace(/^\[|\]$/g, '');
    const req = transport.request({
      protocol: u.protocol,
      hostname,
      port: u.port || undefined,
      path: `${u.pathname || '/'}${u.search || ''}`,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; WhatIDoSoftwareCatalog/1.0)',
        Accept: opts.accept || '*/*',
        'Accept-Encoding': 'identity',
      },
      signal,
      lookup: (host, options, cb) => {
        const all = !!(options && options.all);
        if (all) return cb(null, [{ address: resolved.address, family: resolved.family }]);
        cb(null, resolved.address, resolved.family);
      },
    }, (res) => {
      const status = res.statusCode || 0;
      const contentType = String(res.headers['content-type'] || '').toLowerCase();
      if ([301, 302, 303, 307, 308].includes(status)) {
        const redirect = res.headers.location || '';
        res.resume();
        return resolve({ status, contentType, redirect });
      }
      if (status < 200 || status >= 300) {
        res.resume();
        return resolve({ status, contentType, buffer: Buffer.alloc(0) });
      }
      if (opts.contentType && contentType && !opts.contentType.test(contentType)) {
        res.resume();
        return resolve({ status, contentType, skipped: true, buffer: Buffer.alloc(0) });
      }
      const len = parseInt(res.headers['content-length'] || '', 10);
      if (Number.isFinite(len) && len > maxBytes) {
        res.destroy();
        return reject(new Error('Ответ слишком большой'));
      }
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          res.destroy();
          reject(new Error('Ответ слишком большой'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ status, contentType, buffer: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

async function fetchPublic(urlString, opts = {}) {
  const maxBytes = opts.maxBytes || SOFTWARE_META_MAX_BYTES;
  const timeoutMs = opts.timeoutMs || SOFTWARE_META_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let current = urlString;
    for (let i = 0; i < 5; i++) {
      const target = await resolvePublicUrl(current);
      const u = target.url;
      const r = await requestPublicOnce(u, target, opts, maxBytes, controller.signal);
      if ([301, 302, 303, 307, 308].includes(r.status)) {
        if (!r.redirect) throw new Error('Некорректный редирект');
        current = new URL(r.redirect, u.href).href;
        continue;
      }
      if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`);
      if (r.skipped) {
        if (opts.skipOnMismatch) return { skipped: true, contentType: r.contentType, finalUrl: u.href };
        throw new Error('Неподходящий тип содержимого');
      }
      return { buffer: r.buffer, contentType: r.contentType, finalUrl: u.href };
    }
    throw new Error('Слишком много редиректов');
  } finally {
    clearTimeout(timer);
  }
}

function decodeHtml(buf, contentType) {
  let charset = (String(contentType || '').match(/charset\s*=\s*["']?([\w-]+)/i) || [])[1];
  if (!charset) {
    const head = buf.slice(0, 4096).toString('latin1');
    const m = head.match(/charset\s*=\s*["']?([\w-]+)/i);
    if (m) charset = m[1];
  }
  const normalized = String(charset || '').trim().toLowerCase();
  if (normalized && normalized !== 'utf-8' && normalized !== 'utf8') {
    try { return new TextDecoder(normalized).decode(buf); } catch {}
  }
  return buf.toString('utf8');
}

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ''; } });
}

function tagAttr(tag, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tag.match(re);
  return m ? decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '') : '';
}

function cleanText(s, max) {
  return decodeHtmlEntities(String(s || '')).replace(/\s+/g, ' ').trim().slice(0, max || 500);
}

function absoluteHttpUrl(src, base) {
  if (!src) return null;
  try {
    const u = new URL(src, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

function extractPageMeta(html, baseUrl) {
  const meta = { title: '', description: '', imageUrl: '' };
  const tm = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (tm) meta.title = cleanText(tm[1], 250);
  const metas = html.match(/<meta\b[^>]*>/gi) || [];
  let ogDesc = '';
  let namedDesc = '';
  let ogImage = '';
  let twitterImage = '';
  let ogTitle = '';
  for (const tag of metas) {
    const key = (tagAttr(tag, 'property') || tagAttr(tag, 'name') || tagAttr(tag, 'itemprop')).toLowerCase();
    const content = tagAttr(tag, 'content');
    if (!key || !content) continue;
    if (key === 'og:title' && !ogTitle) ogTitle = cleanText(content, 250);
    if ((key === 'og:description' || key === 'twitter:description') && !ogDesc) ogDesc = cleanText(content, 1000);
    if (key === 'description' && !namedDesc) namedDesc = cleanText(content, 1000);
    if (key === 'og:image' || key === 'og:image:url' || key === 'og:image:secure_url') {
      if (!ogImage) ogImage = absoluteHttpUrl(content, baseUrl) || '';
    }
    if (key === 'twitter:image' || key === 'twitter:image:src') {
      if (!twitterImage) twitterImage = absoluteHttpUrl(content, baseUrl) || '';
    }
  }
  if (!meta.title && ogTitle) meta.title = ogTitle;
  meta.description = ogDesc || namedDesc;
  let icon = '';
  let appleIcon = '';
  const links = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of links) {
    const rel = tagAttr(tag, 'rel').toLowerCase();
    const href = tagAttr(tag, 'href');
    if (!href) continue;
    if (/\bapple-touch-icon\b/.test(rel) && !appleIcon) appleIcon = absoluteHttpUrl(href, baseUrl) || '';
    if (/(^|\s)(shortcut\s+)?icon(\s|$)/.test(rel) && !icon) icon = absoluteHttpUrl(href, baseUrl) || '';
  }
  meta.imageUrl = ogImage || twitterImage || appleIcon || icon || '';
  return meta;
}

async function fetchSoftwareMetadata(url) {
  if (!url) return {};
  try {
    const r = await fetchPublic(url, {
      maxBytes: SOFTWARE_META_MAX_BYTES,
      timeoutMs: SOFTWARE_META_TIMEOUT_MS,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      contentType: /^(text\/html|application\/xhtml\+xml|text\/xml|application\/xml)/i,
      skipOnMismatch: true,
    });
    if (r.skipped || !r.buffer || !r.buffer.length) return {};
    const html = decodeHtml(r.buffer, r.contentType);
    if (!/<(?:!doctype|html|head|meta|title|body)/i.test(html.slice(0, 8192))) return {};
    return extractPageMeta(html, r.finalUrl);
  } catch {
    return {};
  }
}

function imageExtFromMime(mime) {
  const m = String(mime || '').split(';')[0].trim().toLowerCase();
  if (m === 'image/jpeg' || m === 'image/jpg' || m === 'image/pjpeg') return '.jpg';
  if (m === 'image/png') return '.png';
  if (m === 'image/gif') return '.gif';
  if (m === 'image/webp') return '.webp';
  if (m === 'image/avif') return '.avif';
  if (m === 'image/bmp' || m === 'image/x-ms-bmp') return '.bmp';
  return '';
}

function mimeFromImageExt(ext) {
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.avif') return 'image/avif';
  if (ext === '.bmp') return 'image/bmp';
  return 'application/octet-stream';
}

function looksLikeSupportedImage(buf, ext) {
  if (!buf || buf.length < 12) return false;
  if (ext === '.jpg') return buf[0] === 0xff && buf[1] === 0xd8;
  if (ext === '.png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (ext === '.gif') return buf.toString('ascii', 0, 3) === 'GIF';
  if (ext === '.webp') return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  if (ext === '.bmp') return buf[0] === 0x42 && buf[1] === 0x4d;
  if (ext === '.avif') return buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp';
  return false;
}

async function fetchSoftwareImageData(imageUrl, parseShareLinkUrl) {
  const url = parseShareLinkUrl(String(imageUrl || '').trim());
  if (!url) throw new Error('Пустая ссылка на картинку');
  const r = await fetchPublic(url, {
    maxBytes: SOFTWARE_IMAGE_MAX_BYTES,
    timeoutMs: SOFTWARE_IMAGE_TIMEOUT_MS,
    accept: 'image/avif,image/webp,image/*,*/*;q=0.5',
    contentType: /^image\//i,
  });
  const buf = r.buffer;
  if (!buf || !buf.length) throw new Error('Пустая картинка');
  let ext = imageExtFromMime(r.contentType);
  if (!ext) {
    const m = new URL(r.finalUrl).pathname.match(/\.(jpe?g|png|gif|webp|avif|bmp)$/i);
    if (m) ext = '.' + m[1].toLowerCase().replace('jpeg', 'jpg');
  }
  if (!ext || !looksLikeSupportedImage(buf, ext)) throw new Error('Ссылка не ведёт на поддерживаемое изображение');
  return { buffer: buf, ext, contentType: mimeFromImageExt(ext) };
}

async function downloadSoftwareImage(imageUrl, storage, parseShareLinkUrl) {
  const img = await fetchSoftwareImageData(imageUrl, parseShareLinkUrl);
  const name = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${img.ext}`;
  const ok = await storage.put(name, img.buffer, { contentType: img.contentType });
  if (!ok) throw new Error('Не удалось сохранить картинку');
  return `/uploads/${name}`;
}

function cleanAiDescription(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^```(?:markdown|text|md)?\s*/i, '').replace(/\s*```$/i, '').trim();
  s = s.replace(/^описание\s*:\s*/i, '').trim();
  s = s.replace(/^["'«»]+|["'«»]+$/g, '').trim();
  s = s.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n');
  if (s.length > SOFTWARE_DESC_MAX) s = s.slice(0, SOFTWARE_DESC_MAX).trim();
  return s;
}

function aiDescriptionSystemPrompt() {
  return [
    'Ты помогаешь тьютору учебного центра заполнить карточку программы в каталоге софта.',
    'Напиши краткое и полезное описание на русском языке: что это за программа, для каких задач используется и чем может помочь.',
    'Опирайся на название, ссылку, имя файла и данные страницы. Если информации мало, не выдумывай точные факты — напиши общие, но аккуратные сведения.',
    'Формат: 2–4 предложения обычным текстом, до 700 символов. Без заголовка, списка, markdown и кавычек.',
  ].join(' ');
}

async function isSoftwareFilePath(pool, filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  const { rowCount } = await pool.query('SELECT 1 FROM software WHERE file_path = $1 LIMIT 1', [filePath]);
  return rowCount > 0;
}

function registerSoftwareRoutes(app, deps) {
  const {
    pool, storage, upload, apiLimiter, fileLimiter, aiLimiter,
    requireAuth, requireAdmin, loadUserByToken,
    safeUnlink, thumbUnlinkFor, convertPhoto, removeUpload,
    parseShareLinkUrl, logAudit, resolveUserAiProfile, aiComplete,
  } = deps;
  const softwarePhotoUpload = upload.single('photo');
  const softwareFileSingle = softwareFileUpload.single('file');

  function optionalSoftwareFileUpload(req, res, next) {
    if (!req.is('multipart/form-data')) return next();
    softwareFileSingle(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: SOFTWARE_FILE_TOO_LARGE });
        if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
        return res.status(400).json({ error: 'Недопустимый файл' });
      }
      next();
    });
  }

  async function getSoftwareItem(id) {
    const { rows } = await pool.query(
      `SELECT ${SOFTWARE_SELECT}
         FROM software s
         LEFT JOIN users u ON u.id = s.author_id
        WHERE s.id = $1`,
      [id]
    );
    return rows[0] || null;
  }

  async function loadSoftwareRow(id) {
    const { rows } = await pool.query('SELECT * FROM software WHERE id = $1', [id]);
    return rows[0] || null;
  }

  function canManageSoftware(user, row) {
    return !!user && (user.role === 'admin' || (row.author_id != null && Number(row.author_id) === Number(user.id)));
  }

  async function removeSoftwareProgramFile(filePath) {
    if (!filePath) return;
    const key = storage.keyFromPath(filePath);
    if (!key) return;
    await storage.del(key);
  }

  function handleError(res, e, fallback) {
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
    if (e && ['Invalid string', 'Invalid string length', 'Invalid integer'].includes(e.message)) {
      return res.status(400).json({ error: 'Неверная длина поля' });
    }
    const known = ['Некорректная ссылка', 'Ссылка слишком длинная (макс. 500 символов)', 'Ссылка должна начинаться с http:// или https://'];
    if (e && known.includes(e.message)) return res.status(400).json({ error: e.message });
    console.error(fallback + ':', e);
    res.status(500).json({ error: fallback });
  }

  app.get('/api/software', apiLimiter, requireAuth, async (req, res) => {
    try {
      const admin = req.user.role === 'admin';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const params = [];
      let where = 'WHERE 1 = 1';
      if (!admin) {
        params.push(req.user.id);
        where += ` AND (s.is_active = true OR s.author_id = $${params.length})`;
      }
      if (search) {
        const ph = `$${params.push(`%${search}%`)}`;
        where += ` AND (s.title ILIKE ${ph} OR s.description ILIKE ${ph} OR s.url ILIKE ${ph} OR COALESCE(s.file_name, '') ILIKE ${ph})`;
      }
      const { rows } = await pool.query(
        `SELECT ${SOFTWARE_SELECT}
           FROM software s
           LEFT JOIN users u ON u.id = s.author_id
           ${where}
          ORDER BY s.sort_order ASC, s.id ASC`,
        params
      );
      res.json({ items: rows });
    } catch (e) {
      console.error('software list:', e);
      res.status(500).json({ error: 'Не удалось получить каталог софта' });
    }
  });

  app.post('/api/software/ai-describe', requireAuth, aiLimiter, async (req, res) => {
    try {
      const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const title = rawTitle ? rawTitle.slice(0, SOFTWARE_TITLE_MAX) : '';
      const fileName = typeof req.body?.file_name === 'string' ? req.body.file_name.trim().slice(0, SOFTWARE_FILE_NAME_MAX) : '';
      const url = softwareUrl(req.body?.url, parseShareLinkUrl);
      if (!title && !url && !fileName) return res.status(400).json({ error: 'Укажите название или ссылку' });
      const profileId = req.body?.profile ? String(req.body.profile) : null;
      const profile = await resolveUserAiProfile(profileId, req.user.id);
      if (profileId && profileId !== 'native' && !profile) return res.status(400).json({ error: 'Профиль ИИ не найден' });
      const meta = url ? await fetchSoftwareMetadata(url) : {};
      const contextLines = [
        title ? `Название: ${title}` : '',
        url ? `Ссылка: ${url}` : '',
        fileName ? `Имя файла: ${fileName}` : '',
        meta.title ? `Заголовок страницы: ${meta.title}` : '',
        meta.description ? `Описание страницы: ${meta.description}` : '',
      ].filter(Boolean);
      const raw = await aiComplete(aiDescriptionSystemPrompt(), contextLines.join('\n'), 700, profileId === 'native' ? false : profile, SOFTWARE_AI_TIMEOUT_MS);
      const description = cleanAiDescription(raw);
      if (!description) return res.status(502).json({ error: 'Модель не вернула описание' });
      await logAudit(req, 'software.ai.describe', {
        title: title || null,
        url: url || null,
        profile: profileId || 'native',
        image_url: meta.imageUrl || null,
      });
      res.json({
        description,
        image_url: meta.imageUrl || null,
        page_title: meta.title || '',
        page_description: meta.description || '',
      });
    } catch (e) {
      if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
      if (e && ['Некорректная ссылка', 'Ссылка слишком длинная (макс. 500 символов)', 'Ссылка должна начинаться с http:// или https://'].includes(e.message)) {
        return res.status(400).json({ error: e.message });
      }
      console.error('software ai describe:', e);
      res.status(502).json({ error: 'Сервис ИИ недоступен: ' + e.message });
    }
  });

  app.post('/api/software', requireAuth, optionalSoftwareFileUpload, async (req, res) => {
    let fileKept = false;
    try {
      const title = softwareTitle(req.body?.title);
      const url = softwareUrl(req.body?.url, parseShareLinkUrl);
      const description = softwareDescription(req.body?.description);
      const imageMode = softwareImageMode(req.body?.image_mode);
      const imageUrl = parsePublicUrl(req.body?.image_url, 'Картинка', parseShareLinkUrl);
      const isActive = req.body?.is_active === undefined ? true : parseSoftwareBool(req.body.is_active, 'is_active');
      const filePath = req.file ? `/uploads/${req.file.filename}` : null;
      const fileName = req.file ? uploadedSoftwareName(req.file) : null;
      if (!url && !filePath) throw new HttpError(400, 'Укажите ссылку или загрузите файл программы');
      const { rows } = await pool.query(
        `INSERT INTO software (title, url, description, image_mode, file_path, file_name, author_id, sort_order, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE((SELECT MIN(sort_order) FROM software), 1) - 1, $8)
         RETURNING id`,
        [title, url, description, imageMode, filePath, fileName, req.user.id, isActive]
      );
      const id = rows[0].id;
      fileKept = !!req.file;
      let imageError = null;
      if (imageUrl) {
        try {
          const photoPath = await downloadSoftwareImage(imageUrl, storage, parseShareLinkUrl);
          await pool.query('UPDATE software SET photo_path = $1 WHERE id = $2', [photoPath, id]);
        } catch (e) {
          imageError = e.message;
        }
      }
      await logAudit(req, 'software.create', { id, title, url: url || null, file_name: fileName });
      const item = await getSoftwareItem(id);
      res.json(imageError ? { item, image_error: imageError } : { item });
    } catch (e) {
      if (req.file && !fileKept) removeUpload(req.file);
      if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
      handleError(res, e, 'Не удалось создать запись софта');
    }
  });

  app.put('/api/software/reorder', requireAdmin, async (req, res) => {
    try {
      const raw = Array.isArray(req.body?.ids) ? req.body.ids : null;
      if (!raw || raw.some(id => !Number.isInteger(Number(id)))) {
        return res.status(400).json({ error: 'Некорректный порядок софта' });
      }
      const ids = raw.map(id => Number(id));
      if (ids.some(id => id < 1)) return res.status(400).json({ error: 'Некорректный порядок софта' });
      if (new Set(ids).size !== ids.length) {
        return res.status(400).json({ error: 'Порядок софта содержит дубликаты' });
      }
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existing = await client.query('SELECT id FROM software');
        const existingIds = new Set(existing.rows.map(r => Number(r.id)));
        if (existingIds.size !== ids.length || ids.some(id => !existingIds.has(id))) {
          throw { http: 400, message: 'Порядок должен содержать все записи софта' };
        }
        for (let i = 0; i < ids.length; i++) {
          const { rowCount } = await client.query('UPDATE software SET sort_order = $1 WHERE id = $2', [i + 1, ids[i]]);
          if (!rowCount) throw { http: 404, message: 'Запись софта не найдена' };
        }
        await client.query('COMMIT');
        await logAudit(req, 'software.reorder', { order: ids });
        res.json({ ok: true });
      } catch (e) {
        await client.query('ROLLBACK');
        if (e.http) return res.status(e.http).json({ error: e.message });
        throw e;
      } finally {
        client.release();
      }
    } catch (e) {
      console.error('software reorder:', e);
      res.status(500).json({ error: 'Не удалось сохранить порядок софта' });
    }
  });

  app.get('/api/software/image-preview', fileLimiter, async (req, res) => {
    let user = null;
    try {
      user = await loadUserByToken(req.headers['x-auth-token'] || req.query.token);
    } catch (e) {
      return res.status(500).json({ error: 'Internal server error' });
    }
    if (!user || !user.is_active) return res.status(401).json({ error: 'Требуется вход' });
    let url;
    try {
      url = parseShareLinkUrl(String(req.query.url || '').trim());
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    if (!url) return res.status(400).json({ error: 'Некорректная ссылка' });
    try {
      const img = await fetchSoftwareImageData(url, parseShareLinkUrl);
      res.setHeader('Content-Type', img.contentType);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(img.buffer);
    } catch (e) {
      console.error('software image preview:', e.message);
      if (!res.headersSent) res.status(502).json({ error: 'Не удалось загрузить картинку' });
    }
  });

  app.get('/api/software/files/:name', fileLimiter, async (req, res) => {
    let user = null;
    try {
      user = await loadUserByToken(req.headers['x-auth-token'] || req.query.token);
    } catch (e) {
      return res.status(500).json({ error: 'Internal server error' });
    }
    if (!user || !user.is_active) return res.status(401).json({ error: 'Требуется вход' });
    try {
      const name = String(req.params.name || '');
      if (!/^[A-Za-z0-9._-]+$/.test(name)) return res.status(400).json({ error: 'Некорректное имя файла' });
      const filePath = `/uploads/${name}`;
      const { rows } = await pool.query(
        'SELECT id, title, file_path, file_name, is_active, author_id FROM software WHERE file_path = $1 LIMIT 1',
        [filePath]
      );
      if (!rows.length) return res.status(404).json({ error: 'Файл не найден' });
      const r = rows[0];
      const canView = user.role === 'admin' || r.is_active || (r.author_id != null && Number(r.author_id) === Number(user.id));
      if (!canView) return res.status(404).json({ error: 'Файл не найден' });
      const key = storage.keyFromPath(r.file_path);
      if (!key) return res.status(404).json({ error: 'Файл не найден' });
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const ok = await storage.streamTo(res, key, { download: true, name: r.file_name || name });
      if (!ok && !res.headersSent) return res.status(404).json({ error: 'Файл не найден' });
    } catch (e) {
      console.error('software file download:', e);
      if (!res.headersSent) res.status(500).json({ error: 'Не удалось отдать файл' });
    }
  });

  app.put('/api/software/:id', requireAuth, optionalSoftwareFileUpload, async (req, res) => {
    let fileKept = false;
    try {
      const id = parseIdParam(req, 'Некорректный id');
      const row = await loadSoftwareRow(id);
      if (!row) return res.status(404).json({ error: 'Запись софта не найдена' });
      if (!canManageSoftware(req.user, row)) return res.status(403).json({ error: 'Изменять можно только свои записи' });
      const title = softwareTitle(req.body?.title);
      const url = softwareUrl(req.body?.url, parseShareLinkUrl);
      const description = softwareDescription(req.body?.description);
      const imageMode = softwareImageMode(req.body?.image_mode);
      const imageUrl = parsePublicUrl(req.body?.image_url, 'Картинка', parseShareLinkUrl);
      const newFilePath = req.file ? `/uploads/${req.file.filename}` : null;
      const newFileName = req.file ? uploadedSoftwareName(req.file) : null;
      if (!url && !newFilePath && !row.file_path) throw new HttpError(400, 'Укажите ссылку или загрузите файл программы');
      let isActive = row.is_active !== false;
      if (req.body && req.body.is_active !== undefined) {
        isActive = parseSoftwareBool(req.body.is_active, 'is_active');
      }
      if (newFilePath) {
        if (row.file_path) await removeSoftwareProgramFile(row.file_path);
        await pool.query(
          `UPDATE software
              SET title = $1, url = $2, description = $3, image_mode = $4, is_active = $5,
                  file_path = $6, file_name = $7, updated_at = now()
            WHERE id = $8`,
          [title, url, description, imageMode, isActive, newFilePath, newFileName, id]
        );
      } else {
        await pool.query(
          `UPDATE software
              SET title = $1, url = $2, description = $3, image_mode = $4, is_active = $5, updated_at = now()
            WHERE id = $6`,
          [title, url, description, imageMode, isActive, id]
        );
      }
      fileKept = !!req.file;
      let imageError = null;
      if (imageUrl) {
        try {
          const oldPhoto = row.photo_path;
          const photoPath = await downloadSoftwareImage(imageUrl, storage, parseShareLinkUrl);
          await pool.query('UPDATE software SET photo_path = $1 WHERE id = $2', [photoPath, id]);
          if (oldPhoto) safeUnlink(oldPhoto);
          thumbUnlinkFor(oldPhoto);
        } catch (e) {
          imageError = e.message;
        }
      }
      await logAudit(req, 'software.update', { id, title, url: url || null, file_name: newFileName });
      const item = await getSoftwareItem(id);
      res.json(imageError ? { item, image_error: imageError } : { item });
    } catch (e) {
      if (req.file && !fileKept) removeUpload(req.file);
      if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
      handleError(res, e, 'Не удалось обновить запись софта');
    }
  });

  app.delete('/api/software/:id', requireAuth, async (req, res) => {
    try {
      const id = parseIdParam(req, 'Некорректный id');
      const row = await loadSoftwareRow(id);
      if (!row) return res.status(404).json({ error: 'Запись софта не найдена' });
      if (!canManageSoftware(req.user, row)) return res.status(403).json({ error: 'Удалять можно только свои записи' });
      if (row.file_path) await removeSoftwareProgramFile(row.file_path);
      const { rows } = await pool.query('DELETE FROM software WHERE id = $1 RETURNING photo_path, file_path', [id]);
      if (!rows.length) return res.status(404).json({ error: 'Запись софта не найдена' });
      if (rows[0].photo_path) safeUnlink(rows[0].photo_path);
      thumbUnlinkFor(rows[0].photo_path);
      await logAudit(req, 'software.delete', { id });
      res.json({ ok: true });
    } catch (e) {
      if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
      console.error('software delete:', e);
      res.status(500).json({ error: 'Не удалось удалить запись софта' });
    }
  });

  app.post('/api/software/:id/photo', requireAuth, (req, res) => {
    softwarePhotoUpload(req, res, async (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: deps.fileTooLargeError || 'Файл слишком большой' });
        if (err.message === 'Only images') return res.status(400).json({ error: 'Картинка: допустимы только изображения (jpg, png, gif, webp, bmp, avif, ico, heic, heif, jfif)' });
        if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла (*.html, *.js, *.svg и т.п. запрещены)' });
        return res.status(400).json({ error: 'Недопустимый файл' });
      }
      if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
      try {
        const id = parseIdParam(req, 'Некорректный id');
        const row = await loadSoftwareRow(id);
        if (!row) {
          removeUpload(req.file);
          return res.status(404).json({ error: 'Запись софта не найдена' });
        }
        if (!canManageSoftware(req.user, row)) {
          removeUpload(req.file);
          return res.status(403).json({ error: 'Изменять можно только свои записи' });
        }
        await convertPhoto(req.file);
        const oldPhoto = row.photo_path;
        await pool.query(
          'UPDATE software SET photo_path = $1, updated_at = now() WHERE id = $2',
          [`/uploads/${req.file.filename}`, id]
        );
        if (oldPhoto) safeUnlink(oldPhoto);
        thumbUnlinkFor(oldPhoto);
        await logAudit(req, 'software.photo.create', { id, photo_path: `/uploads/${req.file.filename}` });
        res.json({ item: await getSoftwareItem(id) });
      } catch (e) {
        removeUpload(req.file);
        if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
        console.error('POST /api/software/:id/photo:', e);
        res.status(500).json({ error: 'Не удалось загрузить картинку' });
      }
    });
  });

  app.delete('/api/software/:id/photo', requireAuth, async (req, res) => {
    try {
      const id = parseIdParam(req, 'Некорректный id');
      const row = await loadSoftwareRow(id);
      if (!row) return res.status(404).json({ error: 'Запись софта не найдена' });
      if (!canManageSoftware(req.user, row)) return res.status(403).json({ error: 'Изменять можно только свои записи' });
      if (row.photo_path) safeUnlink(row.photo_path);
      thumbUnlinkFor(row.photo_path);
      await pool.query('UPDATE software SET photo_path = NULL, updated_at = now() WHERE id = $1', [id]);
      await logAudit(req, 'software.photo.delete', { id, photo_path: row.photo_path || null });
      res.json({ item: await getSoftwareItem(id) });
    } catch (e) {
      if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
      console.error('DELETE /api/software/:id/photo:', e);
      res.status(500).json({ error: 'Не удалось удалить картинку' });
    }
  });

  app.post('/api/software/:id/file', requireAuth, (req, res) => {
    softwareFileSingle(req, res, async (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: SOFTWARE_FILE_TOO_LARGE });
        if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
        return res.status(400).json({ error: 'Недопустимый файл' });
      }
      if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
      try {
        const id = parseIdParam(req, 'Некорректный id');
        const row = await loadSoftwareRow(id);
        if (!row) {
          removeUpload(req.file);
          return res.status(404).json({ error: 'Запись софта не найдена' });
        }
        if (!canManageSoftware(req.user, row)) {
          removeUpload(req.file);
          return res.status(403).json({ error: 'Изменять можно только свои записи' });
        }
        const fileName = uploadedSoftwareName(req.file);
        const oldPath = row.file_path;
        if (oldPath) await removeSoftwareProgramFile(oldPath);
        await pool.query(
          'UPDATE software SET file_path = $1, file_name = $2, updated_at = now() WHERE id = $3',
          [`/uploads/${req.file.filename}`, fileName, id]
        );
        await logAudit(req, 'software.file.create', { id, file_name: fileName, size: req.file.size || null });
        res.json({ item: await getSoftwareItem(id) });
      } catch (e) {
        removeUpload(req.file);
        if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
        console.error('POST /api/software/:id/file:', e);
        res.status(500).json({ error: 'Не удалось загрузить файл' });
      }
    });
  });

  app.delete('/api/software/:id/file', requireAuth, async (req, res) => {
    try {
      const id = parseIdParam(req, 'Некорректный id');
      const row = await loadSoftwareRow(id);
      if (!row) return res.status(404).json({ error: 'Запись софта не найдена' });
      if (!canManageSoftware(req.user, row)) return res.status(403).json({ error: 'Изменять можно только свои записи' });
      if (!row.url) return res.status(400).json({ error: 'Нельзя удалить файл, пока не указана ссылка' });
      if (row.file_path) await removeSoftwareProgramFile(row.file_path);
      await pool.query('UPDATE software SET file_path = NULL, file_name = NULL, updated_at = now() WHERE id = $1', [id]);
      await logAudit(req, 'software.file.delete', { id, file_name: row.file_name || null });
      res.json({ item: await getSoftwareItem(id) });
    } catch (e) {
      if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
      console.error('DELETE /api/software/:id/file:', e);
      res.status(500).json({ error: 'Не удалось удалить файл' });
    }
  });
}

module.exports = {
  SOFTWARE_FILE_LIMIT_MB,
  SOFTWARE_FILE_ALLOWED_EXT,
  SOFTWARE_TITLE_MAX,
  SOFTWARE_DESC_MAX,
  ensureSoftwareTable,
  isSoftwareFilePath,
  registerSoftwareRoutes,
  extractPageMeta,
  cleanAiDescription,
  isPrivateIp,
};
