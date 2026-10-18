'use strict';

const multer = require('multer');
const path = require('path');
const fs = require('fs');

const BLOCKED_EXT = /\.(?:html?|js|mjs|cjs|svg|xml|json|map|wasm|php\d?|phtml|asp|aspx|jsp|sh|bat|cmd|cgi|exe|dll|com|msi|scr|hta|vbs|py|r|rb|htaccess)$/i;
const ALLOWED_IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.ico', '.heic', '.heif', '.jfif']);

const UPLOAD_FILE_LIMIT_MB = Math.max(1, parseInt(process.env.UPLOAD_FILE_LIMIT_MB || '50', 10) || 50);
const UPLOAD_TOTAL_LIMIT_MB = Math.max(UPLOAD_FILE_LIMIT_MB, parseInt(process.env.UPLOAD_TOTAL_LIMIT_MB || '200', 10) || 200);
const MAX_FILE_UPLOAD_BYTES = UPLOAD_FILE_LIMIT_MB * 1024 * 1024;
const MAX_TOTAL_UPLOAD_BYTES = UPLOAD_TOTAL_LIMIT_MB * 1024 * 1024;
const UPLOAD_REQUEST_TIMEOUT_MS = Math.max(300000, parseInt(process.env.UPLOAD_REQUEST_TIMEOUT_MS || '0', 10) || UPLOAD_TOTAL_LIMIT_MB * 7500);

const UPLOADS_DIR = path.join(__dirname, 'uploads');

function fixFilename(str) {
  try {
    return Buffer.from(str, 'latin1').toString('utf8');
  } catch {
    return str;
  }
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      cb(null, UPLOADS_DIR);
    },
    filename: (_, file, cb) => {
      const original = fixFilename(file.originalname);
      const ext = path.extname(original) || '.jpg';
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_UPLOAD_BYTES },
  fileFilter: (req, file, cb) => {
    file.originalname = fixFilename(file.originalname);
    const ext = path.extname(file.originalname).toLowerCase();
    const isImageExt = ALLOWED_IMAGE_EXT.has(ext);
    if (file.fieldname === 'photo') {
      if (!isImageExt) {
        return cb(new Error('Only images'));
      }
    }
    if (ext && BLOCKED_EXT.test(ext)) return cb(new Error('Not allowed extension'));
    cb(null, true);
  },
});

const ADMIN_ALLOWED_EXT = new Set(['.pdf', '.doc', '.docx', '.txt', '.md', '.html', '.htm', '.zip', '.rar', '.7z', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.heic', '.heif', '.jfif']);

const adminUpload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      cb(null, UPLOADS_DIR);
    },
    filename: (_, file, cb) => {
      const original = fixFilename(file.originalname);
      const ext = path.extname(original) || '.bin';
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_UPLOAD_BYTES },
  fileFilter: (req, file, cb) => {
    file.originalname = fixFilename(file.originalname);
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext && BLOCKED_EXT.test(ext) && !ADMIN_ALLOWED_EXT.has(ext)) {
      return cb(new Error('Not allowed extension'));
    }
    cb(null, true);
  },
});

const uploadBackup = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      cb(null, UPLOADS_DIR);
    },
    filename: (_, file, cb) => {
      const original = fixFilename(file.originalname);
      const ext = path.extname(original) || '.tar.gz';
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_UPLOAD_BYTES },
});

const CHAT_ALLOWED_EXT = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.heic', '.heif', '.jfif',
  '.pdf', '.doc', '.docx', '.txt', '.md', '.rtf', '.odt', '.ods',
  '.xls', '.xlsx', '.csv', '.ppt', '.pptx',
  '.zip', '.rar', '.7z', '.tar', '.gz',
]);

const chatFilesUpload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      cb(null, UPLOADS_DIR);
    },
    filename: (_, file, cb) => {
      const original = fixFilename(file.originalname);
      const ext = path.extname(original) || '.bin';
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_UPLOAD_BYTES },
  fileFilter: (req, file, cb) => {
    file.originalname = fixFilename(file.originalname);
    const ext = path.extname(file.originalname).toLowerCase();
    if (!CHAT_ALLOWED_EXT.has(ext)) return cb(new Error('Not allowed extension'));
    cb(null, true);
  },
});

function isSafeUploadPath(p) {
  if (typeof p !== 'string' || !p.startsWith('/uploads/')) return false;
  const name = p.slice('/uploads/'.length);
  return name !== '' && !name.includes('/') && !name.includes('..') && /^[\w,.()-]+$/.test(name);
}

function safeUnlink(p) {
  if (!p || typeof p !== 'string') return;
  try {
    const abs = path.resolve(p);
    if (!abs.startsWith(path.resolve(UPLOADS_DIR) + path.sep) && abs !== path.resolve(UPLOADS_DIR)) return;
    fs.unlinkSync(p);
  } catch {
    // idempotent: ignore missing
  }
}

async function sweepOrphanedUploads({ pool, storage }) {
  const refs = new Set();
  try {
    const queries = [
      "SELECT photo_path AS p FROM entries WHERE photo_path IS NOT NULL",
      "SELECT photo_original_path AS p FROM entries WHERE photo_original_path IS NOT NULL",
      "SELECT path AS p FROM project_files WHERE path IS NOT NULL",
      "SELECT photo_path AS p FROM group_photos WHERE photo_path IS NOT NULL",
      "SELECT photo_original_path AS p FROM group_photos WHERE photo_original_path IS NOT NULL",
      "SELECT photo_path AS p FROM entry_photos WHERE photo_path IS NOT NULL",
      "SELECT photo_path AS p FROM student_photos WHERE photo_path IS NOT NULL",
      "SELECT photo_path AS p FROM modules WHERE photo_path IS NOT NULL",
      "SELECT photo_path AS p FROM students WHERE photo_path IS NOT NULL",
      "SELECT cover_path AS p FROM groups WHERE cover_path IS NOT NULL",
      "SELECT photo_path AS p FROM photo_jobs WHERE photo_path IS NOT NULL AND photo_path <> ''",
      "SELECT after_path AS p FROM photo_jobs WHERE after_path IS NOT NULL AND after_path <> ''",
      "SELECT avatar AS p FROM users WHERE avatar IS NOT NULL AND avatar <> ''",
      "SELECT path AS p FROM chat_attachments WHERE path IS NOT NULL",
      "SELECT photo_path AS p FROM bookmarks WHERE photo_path IS NOT NULL",
      "SELECT photo_path AS p FROM student_face_refs WHERE photo_path IS NOT NULL",
      "SELECT value AS p FROM settings WHERE key = 'system_logo' AND value IS NOT NULL",
    ];
    for (const q of queries) {
      const { rows } = await pool.query(q);
      for (const r of rows) {
        if (r.p) refs.add(String(r.p));
      }
    }
  } catch (e) {
    console.error('Sweep refs query failed:', e.message);
  }

  // Also include S3/object keys if remote
  let allKeys = [];
  try {
    allKeys = await storage.listAll('').catch(() => []);
  } catch {}
  const have = new Set(allKeys.map(o => o.key));

  // Local files
  try {
    for (const f of fs.readdirSync(UPLOADS_DIR)) {
      const fp = path.join(UPLOADS_DIR, f);
      if (!fs.statSync(fp).isFile()) continue;
      const key = '/' + f;
      if (!refs.has(key) && !have.has(key)) {
        try { fs.unlinkSync(fp); } catch {}
      }
    }
  } catch {}

  storage.pruneCache ? await storage.pruneCache().catch(() => {}) : null;
}

module.exports = {
  BLOCKED_EXT,
  ALLOWED_IMAGE_EXT,
  UPLOAD_FILE_LIMIT_MB,
  UPLOAD_TOTAL_LIMIT_MB,
  MAX_FILE_UPLOAD_BYTES,
  MAX_TOTAL_UPLOAD_BYTES,
  UPLOAD_REQUEST_TIMEOUT_MS,
  upload,
  adminUpload,
  uploadBackup,
  chatFilesUpload,
  isSafeUploadPath,
  safeUnlink,
  sweepOrphanedUploads,
  UPLOADS_DIR,
};
