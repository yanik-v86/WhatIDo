'use strict';

const fs = require('fs');
const path = require('path');
const heicConvert = require('heic-convert');

function createPhotoConvert({ safeUnlink }) {
  async function convertPhoto(file) {
    if (!file || !file.path) return;
    const ext = (path.extname(file.originalname || '') || '').toLowerCase();
    if (ext !== '.heic' && ext !== '.heif' && ext !== '.jfif') return;
    try {
      const outName = `${path.basename(file.path, path.extname(file.path))}.jpg`;
      const outPath = path.join(path.dirname(file.path), outName);
      if (ext === '.jfif') {
        fs.renameSync(file.path, outPath);
        file.path = outPath;
        file.filename = outName;
        file.originalname = outName;
        return;
      }
      const jpeg = await heicConvert({ buffer: fs.readFileSync(file.path), format: 'JPEG', quality: 0.92 });
      fs.writeFileSync(outPath, jpeg);
      safeUnlink(file.path);
      file.path = outPath;
      file.filename = outName;
      file.originalname = outName;
    } catch (e) {
      console.error('Photo convert failed:', e);
    }
  }

  return { convertPhoto };
}

module.exports = { createPhotoConvert };
