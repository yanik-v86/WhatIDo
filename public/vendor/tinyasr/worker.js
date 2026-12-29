'use strict';
/* TinyASR worker — offline browser speech-to-text (WebAssembly, Russian).
   Engine: dkaraush/tinyasr (MIT-licensed wasm build, model is GPL). The wasm
   engine is served locally; the model + VAD download from GitHub on first use
   and are cached in IndexedDB so subsequent use is instant. */

let x = null;
let MEM = null;
let M = null;
let vad = null;

const WASM_URLS = [
  '/vendor/tinyasr/tinyasr-relaxed.wasm',
  '/vendor/tinyasr/tinyasr.wasm',
];
/* Модель и VAD раздаёт сам сайт (сервер скачивает их заранее в stt-models/).
   Первый раз браузер кэширует их в IndexedDB, дальше работает офлайн. */
const MODEL_URL = '/api/stt-models/tinyasr/en-ru-uk.tzf';
const VAD_URL = '/api/stt-models/tinyasr/silero_vad.onnx';
const STORE = 'whatido-stt';

const mem = () => new Uint8Array(MEM.buffer);
function str(p) {
  if (!p) return null;
  const m = mem();
  let e = p;
  while (m[e]) e++;
  return new TextDecoder().decode(m.slice(p, e));
}
function put(b) {
  const p = x.tinyasr_alloc(b.length);
  mem().set(b, p);
  return [p, b.length];
}
function free(pn) { x.tinyasr_dealloc(pn[0], pn[1]); }
function cstr(s) { return put(new TextEncoder().encode(s + '\0')); }
function withPcm(a, f) {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM.buffer, p, a.length).set(a);
  try { return f(p); } finally { x.tinyasr_dealloc(p, a.length * 4); }
}

async function gunzip(buf) {
  const b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

const idbOpen = new Promise((resolve, reject) => {
  const rq = indexedDB.open(STORE, 1);
  rq.onupgradeneeded = () => rq.result.createObjectStore('files');
  rq.onsuccess = () => resolve(rq.result);
  rq.onerror = () => reject(rq.error);
});
async function idbGet(key) {
  const db = await idbOpen;
  return new Promise((resolve, reject) => {
    const rq = db.transaction('files', 'readonly').objectStore('files').get(key);
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  });
}
async function idbPut(key, val) {
  const db = await idbOpen;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function cachedFetch(key, url) {
  const hit = await idbGet(key);
  if (hit) return hit;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Не удалось скачать модель (${r.status})`);
  const buf = await gunzip(await r.arrayBuffer());
  try { await idbPut(key, buf); } catch {}
  return buf;
}

async function fetchWasm() {
  for (const url of WASM_URLS) {
    const r = await fetch(url);
    if (!r.ok) continue;
    const b = await r.arrayBuffer();
    try { return new WebAssembly.Module(b); } catch {}
  }
  throw new Error('Браузер не поддерживает WASM расшифровку');
}

async function ensureReady() {
  if (x) return;
  const wasm = await fetchWasm();
  x = new WebAssembly.Instance(wasm, { env: { now: () => performance.now() / 1000 } }).exports;
  MEM = x.memory;
  vad = await cachedFetch('silero_vad.onnx', VAD_URL);
}

function loadModel(buf) {
  if (M) return;
  const a = put(new Uint8Array(buf)), v = put(new Uint8Array(vad)), err = x.tinyasr_alloc(256);
  const m = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
  free(a); free(v);
  const e = str(err); x.tinyasr_dealloc(err, 256);
  if (!m) throw new Error(e || 'Не удалось загрузить модель распознавания');
  M = m;
}

function transcribeFile(pcm) {
  const l = cstr('ru');
  const err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const f = x.tinyasr_file_new(M, l[0], 1, err, 512);
  free(l);
  const e = str(err);
  x.tinyasr_dealloc(err, 512);
  if (!f) throw new Error(e || 'Не удалось запустить распознавание');
  const words = [];
  const drain = () => {
    for (let r; (r = x.tinyasr_file_next(f));) words.push(...JSON.parse(str(r)));
  };
  try {
    for (let off = 0; off < pcm.length; off += 80000) {
      const ch = pcm.subarray(off, Math.min(off + 80000, pcm.length));
      withPcm(ch, p => x.tinyasr_file_push(f, p, ch.length));
      drain();
    }
    x.tinyasr_file_finish(f);
    drain();
  } finally {
    x.tinyasr_file_free(f);
  }
  let s = '';
  for (const w of words) {
    if (!w || !w.text) continue;
    if (w.text === '\n' || w.text === '\n\n') { s += w.text; continue; }
    if (s && !w.join) s += ' ';
    s += w.text;
  }
  return s;
}

self.onmessage = async ev => {
  const m = ev.data;
  try {
    if (m.type === 'init') {
      await ensureReady();
      postMessage({ type: 'ready' });
    } else if (m.type === 'model') {
      const buf = await cachedFetch('en-ru-uk.tzf', MODEL_URL);
      loadModel(buf);
      postMessage({ type: 'loaded' });
    } else if (m.type === 'transcribe') {
      const text = transcribeFile(m.pcm);
      postMessage({ type: 'result', text });
    }
  } catch (err) {
    postMessage({ type: 'error', text: String((err && err.message) || err) });
  }
};