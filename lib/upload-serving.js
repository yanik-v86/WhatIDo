'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { UPLOADS_DIR, THUMBS_DIR, thumbFileFor } = require('./files');
const { VOICE_PUBLIC_BLOCKED, voiceExt } = require('./chat-voice');
const { ACTIVE_UPLOAD_EXT } = require('./upload-config');
const { isSafeUploadPath } = require('../backup-restore');

const ORIGINALS_DIR = path.join(UPLOADS_DIR, '.originals');
const THUMB_WIDTH = 480;
const FAVICON_MIME = { '.ico': 'image/x-icon', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.avif': 'image/avif' };

function createUploadServing(deps) {
  const { pool, storage, safeUnlink, sharp, getSetting, isSoftwareFilePath } = deps;

  if (sharp) {
    try { fs.mkdirSync(THUMBS_DIR, { recursive: true }); } catch {}
  }
  try { fs.mkdirSync(ORIGINALS_DIR, { recursive: true }); } catch {}
  try { fs.mkdirSync(storage.cacheDir, { recursive: true }); } catch {}

  async function sendImageThumb(res, key) {
    const tp = thumbFileFor(key);
    try {
      if (fs.existsSync(tp)) {
        const origExists = await storage.head(key);
        if (!origExists) {
          try { fs.unlinkSync(tp); } catch {}
          return res.status(404).end();
        }
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.sendFile(tp);
      }
    } catch {}
    const local = await storage.localize(key);
    if (!local) return res.status(404).end();
    if (!sharp) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.sendFile(local);
    }
    try {
      if (!fs.existsSync(tp)) {
        const tmp = tp + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
        await sharp(local).rotate().resize({ width: THUMB_WIDTH, withoutEnlargement: true }).webp({ quality: 85 }).toFile(tmp);
        fs.renameSync(tmp, tp);
      }
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.sendFile(tp);
    } catch {
      try { if (fs.existsSync(tp)) fs.unlinkSync(tp); } catch {}
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.sendFile(local);
    }
  }

  function removeUpload(file) {
    safeUnlink(file && file.path);
  }

  async function removeEntryFiles(entryId) {
    const { rows } = await pool.query(
      `SELECT photo_path AS p FROM entries WHERE id = $1
       UNION ALL
       SELECT path AS p FROM project_files WHERE entry_id = $1
       UNION ALL
       SELECT photo_path AS p FROM entry_photos WHERE entry_id = $1`,
      [entryId]
    );
    rows.forEach(r => safeUnlink(r.p));
  }

  async function sweepOrphanedUploads() {
    const dir = UPLOADS_DIR;
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    const [{ rows: photos }, { rows: files }, { rows: gphotos }, { rows: gporiginals }, { rows: ephotos }, { rows: pendingJobs }, { rows: mphotos }, { rows: sphotos }, { rows: logos }, { rows: studentAvatars }, { rows: userAvatars }, { rows: groupCovers }, { rows: originals }, { rows: jobBefore }, { rows: chatFiles }, { rows: bmarkPhotos }, { rows: softwareFiles }, { rows: faceRefs }, { rows: docPhotos }, { rows: docFiles }, { rows: digestImages }, { rows: digestPreviews }, { rows: quizAssets }, { rows: quizCovers }, { rows: gradeImages }, { rows: lessonFiles }] = await Promise.all([
      pool.query('SELECT photo_path AS p FROM entries WHERE photo_path IS NOT NULL'),
      pool.query('SELECT path AS p FROM project_files'),
      pool.query('SELECT photo_path AS p FROM group_photos'),
      pool.query('SELECT photo_original_path AS p FROM group_photos WHERE photo_original_path IS NOT NULL'),
      pool.query('SELECT photo_path AS p FROM entry_photos'),
      pool.query(`SELECT after_path AS p FROM photo_jobs WHERE status = 'done' AND applied = false AND after_path IS NOT NULL`),
      pool.query('SELECT photo_path AS p FROM modules WHERE photo_path IS NOT NULL'),
      pool.query('SELECT photo_path AS p FROM student_photos'),
      pool.query(`SELECT value AS p FROM settings WHERE key IN ('system_logo', 'system_favicon') AND value IS NOT NULL AND value <> ''`),
      pool.query('SELECT photo_path AS p FROM students WHERE photo_path IS NOT NULL'),
      pool.query('SELECT avatar AS p FROM users WHERE avatar IS NOT NULL'),
      pool.query('SELECT cover_path AS p FROM groups WHERE cover_path IS NOT NULL'),
      pool.query('SELECT photo_original_path AS p FROM entries WHERE photo_original_path IS NOT NULL'),
      pool.query('SELECT before_path AS p FROM photo_jobs WHERE before_path IS NOT NULL'),
      pool.query('SELECT path AS p FROM chat_attachments'),
      pool.query('SELECT photo_path AS p FROM bookmarks WHERE photo_path IS NOT NULL'),
      pool.query('SELECT photo_path AS p FROM software WHERE photo_path IS NOT NULL UNION ALL SELECT file_path AS p FROM software WHERE file_path IS NOT NULL'),
      pool.query('SELECT photo_path AS p FROM student_face_refs'),
      pool.query('SELECT path AS p FROM doc_images'),
      pool.query('SELECT path AS p FROM doc_files'),
      pool.query('SELECT path AS p FROM digest_images'),
      pool.query('SELECT preview_path AS p FROM digests WHERE preview_path IS NOT NULL'),
      pool.query('SELECT path AS p FROM quiz_assets'),
      pool.query('SELECT cover_path AS p FROM quizzes WHERE cover_path IS NOT NULL'),
      pool.query('SELECT image_path AS p FROM quiz_grade_ranges WHERE image_path IS NOT NULL'),
      pool.query('SELECT path AS p FROM lesson_report_attachments WHERE path IS NOT NULL'),
    ]);
    const refs = new Set();
    [...photos, ...files, ...gphotos, ...gporiginals, ...ephotos, ...pendingJobs, ...mphotos, ...sphotos, ...logos, ...studentAvatars, ...userAvatars, ...groupCovers, ...originals, ...jobBefore, ...chatFiles, ...bmarkPhotos, ...softwareFiles, ...faceRefs, ...docPhotos, ...docFiles, ...digestImages, ...digestPreviews, ...quizAssets, ...quizCovers, ...gradeImages, ...lessonFiles].forEach(r => {
      const key = storage.keyFromPath(r.p);
      if (key) refs.add(key);
    });
    const remoteObjects = await storage.listAll('').catch(err => {
      console.error('Storage list failed:', err.message);
      return [];
    });
    for (const obj of remoteObjects) {
      if (!storage.normalizeKey(obj.key) || obj.key.includes('/')) continue;
      if (!refs.has(obj.key)) {
        try { await storage.del(obj.key); } catch (err) { console.error('Upload delete failed:', obj.key, err.message); }
      }
    }
    for (const f of fs.readdirSync(dir)) {
      const fp = path.join(dir, f);
      if (!fs.statSync(fp).isFile()) continue;
      if (!refs.has(f)) {
        try { fs.unlinkSync(fp); } catch {}
      }
    }
    storage.pruneCache();
  }

  function registerUploadRoutes(app) {
    app.get('/uploads/thumb/:name', async (req, res) => {
      const name = req.params.name;
      if (!/^[A-Za-z0-9._-]+$/.test(name)) return res.status(400).end();
      try {
        if (await isSoftwareFilePath(pool, `/uploads/${name}`)) return res.status(404).end();
      } catch (e) {
        console.error('Software file guard failed:', e.message);
        return res.status(503).end();
      }
      return sendImageThumb(res, name);
    });

    app.get('/uploads/.originals/:name', async (req, res) => {
      const name = req.params.name;
      if (!/^[A-Za-z0-9._-]+$/.test(name)) return res.status(400).end();
      return sendImageThumb(res, `.originals/${name}`);
    });

    app.get('/uploads/*', async (req, res) => {
      if (VOICE_PUBLIC_BLOCKED.has(voiceExt(req.params[0]))) return res.status(404).end();
      const key = storage.keyFromPath(req.params[0]);
      if (!key) return res.status(400).end();
      try {
        if (await isSoftwareFilePath(pool, `/uploads/${key}`)) return res.status(404).end();
      } catch (e) {
        console.error('Software file guard failed:', e.message);
        return res.status(503).end();
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (ACTIVE_UPLOAD_EXT.test(req.params[0])) res.setHeader('Content-Disposition', 'attachment');
      try {
        const ok = await storage.streamTo(res, key, { cacheControl: 'public, max-age=31536000, immutable' });
        if (!ok && !res.headersSent) return res.status(404).end();
      } catch (e) {
        console.error('Upload stream failed:', key, e.message);
        if (!res.headersSent) res.status(404).end();
      }
    });

    app.get('/favicon.ico', async (req, res) => {
      const p = await getSetting('system_favicon', '');
      const key = p && isSafeUploadPath(p) ? storage.keyFromPath(p) : null;
      if (!key) return res.status(404).end();
      try {
        const buf = await storage.getBuffer(key);
        if (!buf) return res.status(404).end();
        res.type(FAVICON_MIME[(path.extname(p) || '').toLowerCase()] || 'image/x-icon');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.send(buf);
      } catch (e) {
        console.error('Favicon serve failed:', key, e.message);
        if (!res.headersSent) res.status(404).end();
      }
    });
  }

  return {
    sendImageThumb,
    sweepOrphanedUploads,
    removeEntryFiles,
    removeUpload,
    registerUploadRoutes,
  };
}

module.exports = {
  THUMBS_DIR,
  ORIGINALS_DIR,
  THUMB_WIDTH,
  createUploadServing,
};
