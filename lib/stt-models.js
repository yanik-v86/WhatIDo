'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MODELS_DIR = process.env.STT_MODELS_DIR || path.join(__dirname, '..', 'stt-models');

const MIME = {
  '.wasm': 'application/wasm',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.onnx': 'application/octet-stream',
  '.tfz': 'application/octet-stream',
};

const WHISPER_REPO = 'https://huggingface.co/onnx-community/whisper-tiny/resolve/main';
const TINYASR_BASE = 'https://raw.githubusercontent.com/dkaraush/tinyasr/main/models';
const ORT_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist';

const WHISPER_FILES = [
  'config.json',
  'generation_config.json',
  'preprocessor_config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'vocab.json',
  'merges.txt',
  'added_tokens.json',
  'normalizer.json',
  'special_tokens_map.json',
  'quantize_config.json',
  'onnx/encoder_model_quantized.onnx',
  'onnx/decoder_model_merged_quantized.onnx',
];

const ORT_FILES = [
  ['ort-wasm-simd-threaded.wasm'],
  ['ort-wasm-simd-threaded.mjs'],
  ['ort-wasm-simd-threaded.asyncify.wasm'],
  ['ort-wasm-simd-threaded.asyncify.mjs'],
  ['ort-wasm-simd-threaded.jsep.wasm'],
  ['ort-wasm-simd-threaded.jsep.mjs'],
];

function buildCatalog() {
  const items = [];
  const add = (url, dest, gzip) => items.push({ id: dest, url, dest, gzip: !!gzip });
  add(`${TINYASR_BASE}/en-ru-uk.tzf.gz`, 'tinyasr/en-ru-uk.tzf', true);
  add(`${TINYASR_BASE}/silero_vad.onnx.gz`, 'tinyasr/silero_vad.onnx', true);
  for (const f of WHISPER_FILES) add(`${WHISPER_REPO}/${f}`, `whisper/onnx-community/whisper-tiny/${f}`, false);
  for (const [name] of ORT_FILES) add(`${ORT_BASE}/${name}`, `ort/${name}`, false);
  return items;
}

const CATALOG = buildCatalog();

function modelDir() { return MODELS_DIR; }

function resolveDest(dest) {
  const full = path.resolve(MODELS_DIR, dest);
  if (full.indexOf(path.resolve(MODELS_DIR) + path.sep) !== 0 && full !== path.resolve(MODELS_DIR)) return null;
  return full;
}

function sttModelsStatus() {
  const items = CATALOG.map(c => {
    const full = resolveDest(c.dest);
    let present = false;
    let size = 0;
    try {
      const st = fs.statSync(full);
      present = st.isFile();
      size = st.size;
    } catch {}
    return { id: c.dest, present, size };
  });
  return {
    dir: MODELS_DIR,
    items,
    missing: items.filter(i => !i.present).map(i => i.id),
    files: items.filter(i => i.present).length,
    total: items.length,
  };
}

async function downloadOne(c, onFile) {
  const full = resolveDest(c.dest);
  if (!full) throw new Error(`bad dest: ${c.dest}`);
  if (fs.existsSync(full)) return false;
  if (onFile) onFile(c.dest);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const tmp = `${full}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const res = await fetch(c.url, { redirect: 'follow', signal: AbortSignal.timeout(10 * 60 * 1000) });
  if (!res.ok || !res.body) throw new Error(`${c.url}: HTTP ${res.status}`);
  const reader = res.body.getReader();
  const ws = fs.createWriteStream(tmp);
  const pump = async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.length) ws.write(Buffer.from(value));
    }
  };
  try {
    await pump();
  } finally {
    ws.end();
  }
  await new Promise((resolve, reject) => {
    ws.on('finish', resolve);
    ws.on('error', reject);
  });
  if (c.gzip) {
    const { spawn } = require('child_process');
    const child = spawn('gzip', ['-dc', tmp]);
    const out = fs.createWriteStream(full);
    child.stdout.pipe(out);
    await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', code => (code === 0 ? resolve() : reject(new Error('Распаковка модели не удалась'))));
      out.on('error', reject);
    });
    fs.unlinkSync(tmp);
  } else {
    fs.renameSync(tmp, full);
  }
  return true;
}

async function syncSttModels({ onFile, onError } = {}) {
  const status = sttModelsStatus();
  const results = [];
  for (const id of status.missing) {
    const c = CATALOG.find(x => x.dest === id);
    if (!c) continue;
    try {
      await downloadOne(c, onFile);
      results.push({ id, ok: true });
    } catch (err) {
      results.push({ id, ok: false, error: String((err && err.message) || err) });
      if (onError) onError(id, err);
    }
  }
  return results;
}

function serveModel(req, res) {
  const rel = decodeURIComponent((req.params[0] || '').replace(/^\/+/, ''));
  if (!rel || rel.split('/').some(seg => seg === '..' || seg.includes('\\'))) {
    return res.status(400).json({ error: 'Некорректный путь к модели' });
  }
  const full = resolveDest(rel);
  if (!full) return res.status(400).json({ error: 'Некорректный путь к модели' });
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) return res.status(404).json({ error: 'Модель ещё не скачана. Обновите модели в настройках.' });
    res.setHeader('Content-Type', MIME[path.extname(full).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Content-Length', st.size);
    const rs = fs.createReadStream(full);
    rs.on('error', () => { if (!res.headersSent) res.status(500).json({ error: 'Ошибка чтения модели' }); else res.end(); });
    rs.pipe(res);
  });
}

function registerSttModelRoutes(deps) {
  const { app, requireAdmin, apiLimiter, logAudit } = deps;
  app.get('/api/stt-models/status', requireAdmin, (req, res) => {
    res.json(sttModelsStatus());
  });
  app.post('/api/stt-models/sync', requireAdmin, (req, res) => {
    res.status(202).json({ status: 'started' });
    setImmediate(() => {
      syncSttModels()
        .then(results => {
          const errors = results.filter(r => !r.ok);
          if (errors.length) logAudit && logAudit(req, 'stt.models.sync.error', { errors });
          else logAudit && logAudit(req, 'stt.models.sync', { downloaded: results.filter(r => r.ok).length });
        })
        .catch(err => logAudit && logAudit(req, 'stt.models.sync.error', { error: String((err && err.message) || err) }));
    });
  });
  app.get('/api/stt-models/*', apiLimiter, serveModel);
}

const START_SYNC_MAX_ATTEMPTS = 5;
const START_SYNC_BACKOFF_BASE_MS = 30000;

function ensureSttModelsOnStart() {
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  let attempt = 0;
  const tick = () => {
    attempt += 1;
    setImmediate(async () => {
      let stillMissing;
      try {
        const results = await syncSttModels();
        stillMissing = results.filter(r => !r.ok);
      } catch (err) {
        stillMissing = [{ id: 'all', error: String((err && err.message) || err) }];
      }
      if (!stillMissing.length) {
        console.log('[stt-models] начальная загрузка моделей завершена');
        return;
      }
      const failed = stillMissing.map(r => `${r.id}${r.error ? ` (${r.error})` : ''}`).join(', ');
      if (attempt >= START_SYNC_MAX_ATTEMPTS) {
        console.error(`[stt-models] не удалось скачать модели за ${START_SYNC_MAX_ATTEMPTS} попыток: ${failed}`);
        return;
      }
      const delay = START_SYNC_BACKOFF_BASE_MS * Math.pow(2, attempt - 1);
      console.warn(`[stt-models] не скачано (попытка ${attempt}): ${failed}; повтор через ${Math.round(delay / 1000)} с`);
      setTimeout(tick, delay);
    });
  };
  tick();
}

module.exports = {
  MODELS_DIR,
  CATALOG,
  modelDir,
  sttModelsStatus,
  syncSttModels,
  downloadOne,
  serveModel,
  registerSttModelRoutes,
  ensureSttModelsOnStart,
};