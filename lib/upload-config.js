const multer = require('multer');
const fs = require('fs');
const path = require('path');
const { VOICE_EXT } = require('./chat-voice');

function fixFilename(str) {
  try {
    return Buffer.from(str, 'latin1').toString('utf8');
  } catch {
    return str;
  }
}

const BLOCKED_EXT = /\.(?:svg|xml|json|map|wasm|php\d?|phtml|asp|aspx|jsp|sh|bat|cmd|cgi|exe|dll|com|msi|scr|hta|vbs|py|r|rb|htaccess)$/i;
const ALLOWED_IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.ico', '.heic', '.heif', '.jfif']);
const ADMIN_ALLOWED_EXT = new Set(['.pdf', '.doc', '.docx', '.txt', '.md', '.html', '.htm', '.zip', '.rar', '.7z', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.heic', '.heif', '.jfif']);
const DOC_FILE_ALLOWED_EXT = new Set(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv', '.rtf', '.odt', '.ods', '.odp', '.zip', '.rar', '.7z', '.json', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif']);
const CHAT_ALLOWED_EXT = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.heic', '.heif', '.jfif',
  '.pdf', '.doc', '.docx', '.txt', '.md', '.rtf', '.odt', '.ods',
  '.xls', '.xlsx', '.csv', '.ppt', '.pptx',
  '.zip', '.rar', '.7z', '.tar', '.gz',
  ...VOICE_EXT,
]);

const UPLOAD_FILE_LIMIT_MB = Math.max(1, parseInt(process.env.UPLOAD_FILE_LIMIT_MB || '50', 10) || 50);
const UPLOAD_TOTAL_LIMIT_MB = Math.max(UPLOAD_FILE_LIMIT_MB, parseInt(process.env.UPLOAD_TOTAL_LIMIT_MB || '200', 10) || 200);
const MAX_FILE_UPLOAD_BYTES = UPLOAD_FILE_LIMIT_MB * 1024 * 1024;
const MAX_TOTAL_UPLOAD_BYTES = UPLOAD_TOTAL_LIMIT_MB * 1024 * 1024;
const UPLOAD_REQUEST_TIMEOUT_MS = Math.max(300000, parseInt(process.env.UPLOAD_REQUEST_TIMEOUT_MS || '0', 10) || UPLOAD_TOTAL_LIMIT_MB * 7500);
const FILE_TOO_LARGE_ERROR = `Файл слишком большой (макс. ${UPLOAD_FILE_LIMIT_MB} МБ)`;
const TOTAL_TOO_LARGE_ERROR = `Суммарный размер файлов слишком велик (макс. ${UPLOAD_TOTAL_LIMIT_MB} МБ)`;

const ACTIVE_UPLOAD_EXT = /\.(?:html?|xhtml|svg|xml|js|mjs|css|wasm|json|map|php\d?|phtml|asp|aspx|jsp|cgi|py|rb|sh|bat|cmd|exe|dll|com|msi|scr|hta|vbs|htaccess)$/i;

const upload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync('uploads', { recursive: true });
      cb(null, 'uploads');
    },
    filename: (_, file, cb) => {
      const original = fixFilename(file.originalname);
      const ext = path.extname(original) || (file.fieldname === 'files' ? '' : '.jpg');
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
    if (file.fieldname === 'files') return cb(null, true);
    if (ext && BLOCKED_EXT.test(ext)) return cb(new Error('Not allowed extension'));
    cb(null, true);
  },
});

const adminUpload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync('uploads', { recursive: true });
      cb(null, 'uploads');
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

const docFileUpload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync('uploads', { recursive: true });
      cb(null, 'uploads');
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
    if (!ext || !DOC_FILE_ALLOWED_EXT.has(ext)) {
      return cb(new Error('Not allowed extension'));
    }
    cb(null, true);
  },
});

function chatUploadFilter(req, file, cb) {
  file.originalname = fixFilename(file.originalname);
  const ext = path.extname(file.originalname).toLowerCase();
  if (!CHAT_ALLOWED_EXT.has(ext)) return cb(new Error('Not allowed extension'));
  cb(null, true);
}

module.exports = {
  upload,
  adminUpload,
  docFileUpload,
  chatUploadFilter,
  fixFilename,
  BLOCKED_EXT,
  ALLOWED_IMAGE_EXT,
  ADMIN_ALLOWED_EXT,
  DOC_FILE_ALLOWED_EXT,
  CHAT_ALLOWED_EXT,
  UPLOAD_FILE_LIMIT_MB,
  UPLOAD_TOTAL_LIMIT_MB,
  MAX_FILE_UPLOAD_BYTES,
  MAX_TOTAL_UPLOAD_BYTES,
  UPLOAD_REQUEST_TIMEOUT_MS,
  FILE_TOO_LARGE_ERROR,
  TOTAL_TOO_LARGE_ERROR,
  ACTIVE_UPLOAD_EXT,
};
