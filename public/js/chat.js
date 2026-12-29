const CHAT_PAGE_SIZE = 100;
const CHAT_MAX_FILES = 10;
const CHAT_MAX_FILE_MB = 50;
const CHAT_ALLOWED_EXT = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.heic', '.heif', '.jfif',
  '.pdf', '.doc', '.docx', '.txt', '.md', '.rtf', '.odt', '.ods',
  '.xls', '.xlsx', '.csv', '.ppt', '.pptx',
  '.zip', '.rar', '.7z', '.tar', '.gz',
]);
const CHAT_IMAGE_EXT = /\.(jpe?g|jfif|png|gif|webp|bmp|avif|ico)$/i;
const CHAT_VIDEO_EXT = /\.(?:mp4|m4v|webm|ogv)$/i;
const CHAT_VOICE_MAX_MS = 5 * 60 * 1000;
const CHAT_VOICE_MAX_BYTES = 6 * 1024 * 1024;
const CHAT_VOICE_WAVE_MAX = 96;
const CHAT_VOICE_MIMES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];

let chatThreads = [];
let chatActiveId = 0;
let chatMessages = [];
let chatPendingFiles = [];
let chatPendingVoice = null;
let chatPendingVoiceUrl = '';
let chatLoading = false;
let chatSending = false;
let chatEditId = 0;
let chatEditVoice = null;
let chatReplyTo = null;
let chatHiddenMode = false;
let chatHiddenCount = 0;
let chatVoiceRec = null;
let chatVoiceStarting = false;
let chatVoicePlay = { id: 0, time: 0, playing: false };
const chatVoiceStt = new Map();
let chatVoiceSttClient = null;
let chatVoiceSttClientPromise = null;
let chatVoiceSttQueue = Promise.resolve();
const chatPeerProfiles = new Map();
let chatUserModalReq = 0;

function chatHumanSize(b) {
  const n = Number(b) || 0;
  if (n < 1024) return `${n} Б`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} КБ`;
  return `${(n / 1048576).toFixed(1)} МБ`;
}

function chatExt(name) {
  const m = /\.[^.\\/]+$/.exec(String(name || ''));
  return m ? m[0].toLowerCase() : '';
}

function chatFileIcon(name) {
  if (CHAT_IMAGE_EXT.test(name || '')) return 'image';
  if (CHAT_VIDEO_EXT.test(name || '')) return 'video';
  if (/\.(zip|rar|7z)$/i.test(name || '')) return 'archive';
  if (/\.pdf$/i.test(name || '')) return 'file-text';
  if (/\.(xlsx?|csv)$/i.test(name || '')) return 'sheet';
  if (/\.(docx?|rtf|txt|md)$/i.test(name || '')) return 'file-type';
  return 'paperclip';
}

function chatFileUrl(f, play) {
  const base = `${API}/api/chat/files/${f.token}?token=${encodeURIComponent(token)}`;
  if (play && (CHAT_VIDEO_EXT.test(f.name || '') || f.kind === 'voice')) return `${base}&play=1`;
  return base;
}

function chatFileThumbUrl(f) {
  return `${chatFileUrl(f)}&thumb=1`;
}

function chatDuration(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function chatVoiceExtForMime(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('webm')) return '.weba';
  if (m.includes('ogg') || m.includes('opus')) return '.ogg';
  if (m.includes('mp4') || m.includes('aac')) return '.m4a';
  if (m.includes('mpeg')) return '.mp3';
  if (m.includes('wav')) return '.wav';
  return '.weba';
}

function chatVoiceSupported() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
}

function chatDownsamplePeaks(peaks) {
  const src = Array.isArray(peaks) && peaks.length ? peaks : [0];
  const n = Math.min(CHAT_VOICE_WAVE_MAX, Math.max(1, src.length));
  const out = [];
  for (let i = 0; i < n; i++) {
    const from = Math.floor(i * src.length / n);
    const to = Math.max(from + 1, Math.floor((i + 1) * src.length / n));
    let max = 0;
    for (let j = from; j < to && j < src.length; j++) max = Math.max(max, Number(src[j]) || 0);
    out.push(Math.min(100, Math.max(0, Math.round(max))));
  }
  return out;
}

function chatDrawWave(canvas, wave, progress) {
  if (!canvas) return;
  const list = Array.isArray(wave) && wave.length ? wave : [0];
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(40, canvas.clientWidth || 300);
  const h = Math.max(18, canvas.clientHeight || 34);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  let accent = '#2563eb';
  try {
    const v = getComputedStyle(canvas).getPropertyValue('--accent').trim();
    if (v) accent = v;
  } catch {}
  const bars = list.length;
  const gap = 2;
  const bw = Math.max(1, (w - gap * (bars - 1)) / bars);
  const mid = h / 2;
  const played = Math.max(0, Math.min(1, Number(progress) || 0));
  const playedBars = played * bars;
  for (let i = 0; i < bars; i++) {
    const v = Math.max(6, Math.min(100, Number(list[i]) || 0));
    const bh = Math.max(2, (v / 100) * (h - 4));
    ctx.fillStyle = i < playedBars ? accent : 'rgba(148,163,184,.45)';
    ctx.fillRect(i * (bw + gap), mid - bh / 2, bw, bh);
  }
}

function chatVoiceHtml(f) {
  const wave = Array.isArray(f.waveform) ? f.waveform : [];
  const dur = Number(f.duration_ms) || 0;
  const src = `${API}/api/chat/files/${f.token}?token=${encodeURIComponent(token)}&play=1`;
  if (f.transcript && !chatVoiceStt.has(f.token)) chatVoiceStt.set(f.token, String(f.transcript));
  const cached = chatVoiceStt.get(f.token);
  const text = cached !== undefined ? cached : String(f.transcript || '');
  return `<div class="msg-voice-wrap" data-voice-wrap data-voice-token="${esc(f.token)}">
    <div class="msg-voice" data-voice-id="${f.id}" data-duration="${dur}" data-wave="${wave.join(',')}">
      <button type="button" class="msg-voice-play" data-voice-toggle title="Слушать"><i data-lucide="play"></i></button>
      <div class="msg-voice-body">
        <div class="msg-voice-wave" data-voice-seek tabindex="0" role="slider" aria-label="Перемотка"><canvas></canvas></div>
        <div class="msg-voice-meta"><span data-voice-cur>0:00</span> / <span data-voice-total>${chatDuration(dur)}</span><span class="msg-voice-size">${chatHumanSize(f.size)}</span></div>
      </div>
      <audio preload="metadata" src="${esc(src)}" data-voice-audio></audio>
    </div>
    <div class="msg-voice-foot">
      <button type="button" class="msg-voice-stt" data-voice-transcribe title="Расшифровать голосовое"><i data-lucide="audio-lines"></i><span>${text ? 'Скрыть' : 'Расшифровать'}</span></button>
    </div>
    <div class="msg-voice-transcript" data-voice-text${text ? '' : ' hidden'}>${esc(text)}</div>
  </div>`;
}

function chatVoiceSttAvailable() {
  return !!(window.Worker && window.WebAssembly && (window.OfflineAudioContext || window.webkitOfflineAudioContext));
}

let chatSttModel = 'vosk';
let chatSttModelLoaded = false;

async function chatVoiceSttResolveModel() {
  if (chatSttModelLoaded) return chatSttModel;
  chatSttModelLoaded = true;
  try {
    const res = await fetch(`${API}/api/public-settings`);
    const d = await res.json();
    if (d && ['vosk', 'whisper', 'tinyasr'].includes(d.chat_stt_model)) chatSttModel = d.chat_stt_model;
  } catch {}
  return chatSttModel;
}

function chatVoiceSttLoadVosk() {
  return import('/vendor/vosk/vosk.wasm.js')
    .then(mod => mod.createVoskClient({
      workerUrl: '/vendor/vosk/vosk.worker.js',
      wasmUrl: '/vendor/vosk/vosk.wasm',
      modelUrl: '/vendor/vosk/model/vosk-model-small-ru-0.22.tar.gz',
      logLevel: -1,
    }))
    .then(client => ({ recognize: pcm => chatVoiceSttRecognize(client, pcm) }));
}

function chatVoiceSttWorkerRecognize(worker) {
  return pcm => new Promise((resolve, reject) => {
    const onMsg = e => {
      const d = e.data;
      if (d.type === 'result') { worker.removeEventListener('message', onMsg); resolve(d.text); }
      else if (d.type === 'error') { worker.removeEventListener('message', onMsg); reject(new Error(d.text || 'Ошибка распознавания речи')); }
    };
    worker.addEventListener('message', onMsg);
    worker.postMessage({ type: 'transcribe', pcm });
  });
}

function chatVoiceSttLoadWhisper() {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker('/vendor/whisper/worker.js', { type: 'module' });
    } catch (e) {
      reject(new Error('Браузер не поддерживает расшифровку Whisper'));
      return;
    }
    worker.addEventListener('error', () => reject(new Error('Не удалось запустить воркер Whisper')));
    worker.addEventListener('message', e => {
      const d = e.data;
      if (d.type === 'ready') resolve({ recognize: chatVoiceSttWorkerRecognize(worker) });
      else if (d.type === 'error') reject(new Error(d.text || 'Ошибка загрузки модели Whisper'));
    });
    worker.postMessage({ type: 'init' });
  });
}

function chatVoiceSttLoadTinyasr() {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker('/vendor/tinyasr/worker.js');
    } catch (e) {
      reject(new Error('Браузер не поддерживает расшифровку TinyASR'));
      return;
    }
    const fail = e => reject(new Error((e && e.text) || 'Ошибка загрузки модели TinyASR'));
    worker.addEventListener('error', () => fail(null));
    worker.addEventListener('message', e => {
      const d = e.data;
      if (d.type === 'ready') worker.postMessage({ type: 'model' });
      else if (d.type === 'loaded') resolve({ recognize: chatVoiceSttWorkerRecognize(worker) });
      else if (d.type === 'error') fail(d);
    });
    worker.postMessage({ type: 'init' });
  });
}

function chatVoiceSttLoad() {
  if (chatVoiceSttClient) return Promise.resolve(chatVoiceSttClient);
  if (!chatVoiceSttClientPromise) {
    chatVoiceSttClientPromise = chatVoiceSttResolveModel()
      .then(model => {
        if (model === 'whisper') return chatVoiceSttLoadWhisper();
        if (model === 'tinyasr') return chatVoiceSttLoadTinyasr();
        return chatVoiceSttLoadVosk();
      })
      .then(engine => {
        chatVoiceSttClient = engine;
        return engine;
      })
      .catch(e => {
        chatVoiceSttClientPromise = null;
        throw e;
      });
  }
  return chatVoiceSttClientPromise;
}

async function chatVoiceSttPcm(blob) {
  const Ctor = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Ctor) throw new Error('Браузер не поддерживает расшифровку голосовых');
  let buf;
  try {
    const off = new Ctor(1, 1, 16000);
    buf = await off.decodeAudioData(await blob.arrayBuffer());
  } catch (e) {
    throw new Error('Не удалось декодировать аудио в браузере');
  }
  const pcm = buf.getChannelData(0);
  if (!pcm || !pcm.length) throw new Error('Пустое голосовое сообщение');
  return pcm;
}

function chatVoiceSttQueueRun(fn) {
  const run = chatVoiceSttQueue.then(fn, fn);
  chatVoiceSttQueue = run.then(() => {}, () => {});
  return run;
}

function chatVoiceSttRecognize(client, pcm) {
  return new Promise((resolve, reject) => {
    let rec;
    try {
      rec = new client.KaldiRecognizer(16000);
    } catch (e) {
      reject(new Error('Не удалось запустить распознавание речи'));
      return;
    }
    const parts = [];
    const expected = Math.ceil(pcm.length / 32000) + 1;
    let responses = 0;
    let settled = false;
    let timer = 0;
    const finish = err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { rec.remove(); } catch {}
      if (err) reject(err);
      else resolve(parts.join(' ').replace(/\s+/g, ' ').trim());
    };
    timer = setTimeout(() => finish(new Error('Расшифровка заняла слишком много времени')), 600000);
    const count = () => {
      responses++;
      if (responses >= expected) finish();
    };
    rec.on('result', m => {
      const t = m && m.result && m.result.text ? String(m.result.text).trim() : '';
      if (t) parts.push(t);
      count();
    });
    rec.on('partialresult', count);
    rec.on('error', () => finish(new Error('Ошибка распознавания речи')));
    (async () => {
      for (let o = 0; o < pcm.length; o += 32000) {
        if (settled) return;
        rec.acceptWaveformFloat(pcm.slice(o, o + 32000), 16000);
        await new Promise(r => setTimeout(r, 0));
      }
      if (!settled) rec.retrieveFinalResult();
    })().catch(() => finish(new Error('Ошибка распознавания речи')));
  });
}

async function chatVoiceSttTranscribe(voiceToken, onStage) {
  if (!chatVoiceSttAvailable()) throw new Error('Браузер не поддерживает расшифровку голосовых');
  if (onStage) onStage('Загружаем модель…');
  const loadPromise = chatVoiceSttLoad();
  let res;
  try {
    res = await fetch(`${API}/api/chat/files/${encodeURIComponent(voiceToken)}`, { headers: hdr() });
  } catch {
    throw new Error('Нет связи с сервером');
  }
  if (!res.ok) {
    let msg = '';
    try { const data = await res.json(); msg = data && data.error; } catch {}
    throw new Error(msg || 'Не удалось загрузить голосовое сообщение');
  }
  const pcm = await chatVoiceSttPcm(await res.blob());
  let client;
  try {
    client = await loadPromise;
  } catch (e) {
    throw new Error('Не удалось загрузить модель расшифровки' + (e && e.message ? `: ${e.message}` : ''));
  }
  if (onStage) onStage('Расшифровываем…');
  return chatVoiceSttQueueRun(() => client.recognize(pcm));
}

async function transcribeChatVoice(btn) {
  const wrap = btn.closest('[data-voice-wrap]');
  if (!wrap || btn.dataset.busy === '1') return;
  const voiceToken = wrap.dataset.voiceToken || '';
  const textEl = wrap.querySelector('[data-voice-text]');
  const label = btn.querySelector('span');
  if (chatVoiceStt.has(voiceToken)) {
    const shown = textEl ? !textEl.hidden : false;
    if (textEl) textEl.hidden = shown;
    if (label) label.textContent = shown ? 'Показать' : 'Скрыть';
    return;
  }
  btn.dataset.busy = '1';
  btn.disabled = true;
  btn.classList.add('is-busy');
  if (label) label.textContent = 'Расшифровываем…';
  try {
    const text = String(await chatVoiceSttTranscribe(voiceToken, stage => {
      if (label) label.textContent = stage;
    }) || '').trim();
    if (textEl) {
      textEl.hidden = false;
      textEl.textContent = text || 'Речь не распознана';
    }
    if (!text) {
      if (label) label.textContent = 'Повторить';
      return;
    }
    chatVoiceStt.set(voiceToken, text);
    if (label) label.textContent = 'Скрыть';
  } catch (e) {
    if (textEl) {
      textEl.hidden = false;
      textEl.textContent = e.message || 'Не удалось расшифровать';
    }
    if (label) label.textContent = 'Повторить';
  } finally {
    btn.dataset.busy = '0';
    btn.disabled = false;
    btn.classList.remove('is-busy');
  }
}

function chatRenderVoiceWaves() {
  const box = document.getElementById('chatMessages');
  if (!box) return;
  box.querySelectorAll('.msg-voice').forEach(el => {
    const canvas = el.querySelector('canvas');
    const wave = String(el.dataset.wave || '').split(',').map(Number).filter(n => Number.isFinite(n));
    const audio = el.querySelector('audio');
    const progress = audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.currentTime / audio.duration : 0;
    chatDrawWave(canvas, wave.length ? wave : [0], progress);
  });
}

function chatCaptureVoice() {
  const box = document.getElementById('chatMessages');
  if (!box) return;
  chatVoicePlay = { id: 0, time: 0, playing: false };
  for (const audio of box.querySelectorAll('audio[data-voice-audio]')) {
    if (audio.paused) continue;
    const wrap = audio.closest('.msg-voice');
    chatVoicePlay = { id: Number(wrap && wrap.dataset.voiceId) || 0, time: audio.currentTime || 0, playing: true };
    break;
  }
}

function chatRestoreVoice() {
  const state = chatVoicePlay;
  if (!state.playing || !state.id) return;
  const box = document.getElementById('chatMessages');
  const wrap = box && box.querySelector(`.msg-voice[data-voice-id="${state.id}"]`);
  const audio = wrap && wrap.querySelector('audio');
  if (!audio) return;
  const apply = () => {
    try { audio.currentTime = state.time; } catch {}
    audio.play().catch(() => {});
  };
  if (audio.readyState >= 1) apply();
  else audio.addEventListener('loadedmetadata', apply, { once: true });
}

function chatSetVoiceIcon(btn, name) {
  if (!btn) return;
  btn.innerHTML = `<i data-lucide="${name}"></i>`;
  renderIcons();
}

function chatPauseOtherVoices(audio) {
  document.querySelectorAll('audio[data-voice-audio]').forEach(a => {
    if (a !== audio && !a.paused) a.pause();
  });
}

function chatUpdateVoiceProgress(wrap, audio) {
  if (!wrap || !audio) return;
  const wave = String(wrap.dataset.wave || '').split(',').map(Number).filter(n => Number.isFinite(n));
  const total = Number.isFinite(audio.duration) && audio.duration > 0
    ? audio.duration
    : (Number(wrap.dataset.duration) || 0) / 1000;
  const progress = total > 0 ? (audio.currentTime || 0) / total : 0;
  chatDrawWave(wrap.querySelector('canvas'), wave.length ? wave : [0], progress);
  const cur = wrap.querySelector('[data-voice-cur]');
  if (cur) cur.textContent = chatDuration((audio.currentTime || 0) * 1000);
}

function chatVoiceAudioEvent(e) {
  const audio = e.target;
  if (!audio || !audio.matches || !audio.matches('audio[data-voice-audio]')) return;
  const wrap = audio.closest('.msg-voice');
  const btn = wrap && wrap.querySelector('[data-voice-toggle]');
  if (e.type === 'loadedmetadata' || e.type === 'durationchange') chatVoiceFixDuration(wrap, audio);
  if (e.type === 'play') {
    chatPauseOtherVoices(audio);
    chatSetVoiceIcon(btn, 'pause');
  } else if (e.type === 'pause') {
    chatSetVoiceIcon(btn, 'play');
  } else if (e.type === 'ended') {
    chatSetVoiceIcon(btn, 'play');
  }
  if (e.type === 'loadedmetadata' || e.type === 'timeupdate' || e.type === 'ended') {
    chatUpdateVoiceProgress(wrap, audio);
  }
}

function chatToggleVoice(wrap) {
  if (!wrap) return;
  const audio = wrap.querySelector('audio');
  if (!audio) return;
  if (audio.paused) {
    if (audio.ended) {
      try { audio.currentTime = 0; } catch {}
    }
    audio.play().catch(() => showToast('Не удалось воспроизвести запись', true));
  } else {
    audio.pause();
  }
}

function chatVoiceFixDuration(wrap, audio) {
  if (!wrap || !audio || wrap.dataset.durFix === '1') return;
  if (Number.isFinite(audio.duration) && audio.duration > 0) return;
  wrap.dataset.durFix = '1';
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    audio.removeEventListener('timeupdate', finish);
    audio.removeEventListener('durationchange', finish);
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      wrap.dataset.duration = String(Math.round(audio.duration * 1000));
      const total = wrap.querySelector('[data-voice-total]');
      if (total) total.textContent = chatDuration(audio.duration * 1000);
    }
    try { audio.currentTime = 0; } catch {}
  };
  audio.addEventListener('timeupdate', finish);
  audio.addEventListener('durationchange', finish);
  try { audio.currentTime = 1e101; } catch { done = true; }
}

function chatSeekVoice(wrap, fraction) {  if (!wrap) return;
  const audio = wrap.querySelector('audio');
  if (!audio) return;
  const total = Number.isFinite(audio.duration) && audio.duration > 0
    ? audio.duration
    : (Number(wrap.dataset.duration) || 0) / 1000;
  if (!total) return;
  const pos = Math.max(0, Math.min(total - 0.05, fraction * total));
  try { audio.currentTime = pos; } catch {}
  if (audio.paused) audio.play().catch(() => {});
  chatUpdateVoiceProgress(wrap, audio);
}

function chatVoiceSeekKeydown(e) {
  const wave = e.target.closest('[data-voice-seek]');
  if (!wave) return;
  const wrap = wave.closest('.msg-voice');
  const audio = wrap && wrap.querySelector('audio');
  if (!audio) return;
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    chatToggleVoice(wrap);
    return;
  }
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (Number(wrap.dataset.duration) || 0) / 1000;
  if (!total) return;
  const step = e.key === 'ArrowLeft' ? -5 : 5;
  audio.currentTime = Math.max(0, Math.min(total, (audio.currentTime || 0) + step));
  chatUpdateVoiceProgress(wrap, audio);
}

function chatThreadTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const diff = Date.now() - d.getTime();
  if (diff < 60000) return 'только что';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} мин назад`;
  if (diff < 86400000) return fmtTimeOnly(d);
  return fmtDateShort(d);
}

function chatThreadPeer(t) {
  const me = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : null;
  const amA = me != null && Number(me) === Number(t.tutor_id);
  if (amA) {
    if (t.peer_id != null) {
      return { id: t.peer_id, name: t.peer_name || t.peer_username, username: t.peer_username, active: t.peer_active !== false };
    }
    return { id: null, name: 'Администратор', username: '', active: true };
  }
  // current user is B or admin: show participant A
  return { id: t.tutor_id != null ? t.tutor_id : null, name: t.tutor_name || t.tutor_username, username: t.tutor_username, active: t.tutor_active !== false };
}
function chatThreadCardHtml(t) {
  const active = t.id === chatActiveId ? ' active' : '';
  const unread = Number(t.unread) || 0;
  const preview = (t.last_message_text || '').trim() || 'Нет сообщений';
  const peer = chatThreadPeer(t);
  const hidden = t.deleted_at ? ' is-hidden' : '';
  const acts = isAdmin() ? (t.deleted_at
    ? `<span class="chat-thread-acts">
        <button type="button" class="chat-thread-act" data-thread-restore="${t.id}" title="Вернуть диалог в список"><i data-lucide="archive-restore"></i></button>
        <button type="button" class="chat-thread-act chat-thread-act-danger" data-thread-purge="${t.id}" title="Удалить диалог безвозвратно"><i data-lucide="trash-2"></i></button>
      </span>`
    : `<span class="chat-thread-acts">
        <button type="button" class="chat-thread-act" data-thread-hide="${t.id}" title="Скрыть диалог"><i data-lucide="archive"></i></button>
      </span>`) : '';
  return `<div class="chat-thread${active}${hidden}${unread ? ' unread' : ''}" data-thread="${t.id}" role="button" tabindex="0">
    <span class="chat-thread-avatar">${esc((peer.name || '?').slice(0, 1).toUpperCase())}</span>
    <span class="chat-thread-body">
      <span class="chat-thread-top">
        <span class="chat-thread-name">${esc(peer.name || peer.username)}</span>
        ${peer.active === false ? '<span class="chat-off" title="Пользователь отключён">отключён</span>' : ''}
        ${t.deleted_at ? '<span class="chat-off chat-hidden-tag" title="Диалог скрыт">скрыт</span>' : ''}
        <span class="grow"></span>
        <span class="chat-thread-time">${esc(chatThreadTime(t.last_message_at || t.created_at))}</span>
      </span>
      <span class="chat-thread-preview">${esc(preview)}</span>
    </span>
    ${unread ? `<span class="chat-thread-badge">${unread > 99 ? '99+' : unread}</span>` : ''}
    ${acts}
  </div>`;
}

function renderChatThreads() {
  const list = document.getElementById('chatThreadList');
  if (!list) return;
  if (!chatThreads.length) {
    list.innerHTML = `<div class="chat-side-empty">${chatHiddenMode ? 'Скрытых диалогов нет' : 'Диалогов пока нет'}</div>`;
    return;
  }
  list.innerHTML = chatThreads.map(chatThreadCardHtml).join('');
  renderIcons();
}

function chatFilesHtml(files) {
  if (!files || !files.length) return '';
  return `<div class="msg-files">${files.map(f => {
    if (f.kind === 'voice') return chatVoiceHtml(f);
    if (CHAT_IMAGE_EXT.test(f.name || '')) {
      return `<a class="msg-file msg-file-img" href="${chatFileUrl(f)}" data-img="${esc(chatFileUrl(f))}" title="Открыть">
        <img src="${chatFileThumbUrl(f)}" alt="${esc(f.name)}" loading="lazy">
        <span class="msg-file-name">${esc(f.name)}</span>
      </a>`;
    }
    return `<a class="msg-file" href="${chatFileUrl(f, true)}" target="_blank" rel="noopener">
      <i data-lucide="${chatFileIcon(f.name)}"></i>
      <span class="msg-file-name">${esc(f.name)}</span>
      <span class="msg-file-size">${chatHumanSize(f.size)}</span>
    </a>`;
  }).join('')}</div>`;
}

function chatMessageHtml(m) {
  const mine = Number(m.sender_id) === Number(currentUser?.id);
  const who = mine ? 'Вы' : (m.sender_name || 'Тьютор');
  const role = mine ? '' : (m.sender_role === 'admin' ? 'администратор' : 'тьютор');
  if (m.deleted_at) return '';
  const canDeleteAll = mine || isAdmin();
  const files = Array.isArray(m.files) ? m.files : [];
  const isVoiceFile = f => f && f.kind === 'voice';
  const isImageFile = f => f && CHAT_IMAGE_EXT.test(f.name || '');
  const mediaOnly = !!files.length && !String(m.body || '').trim()
    && files.every(f => isVoiceFile(f) || isImageFile(f));
  return `<div class="msg ${mine ? 'msg-mine' : ''}${mediaOnly ? ' msg-media' : ''}" data-msg="${m.id}">
    <div class="msg-head">
      <span class="msg-who">${esc(who)}</span>
      ${role ? `<span class="msg-role">${esc(role)}</span>` : ''}
      ${m.edited_at ? `<span class="msg-edited" title="Изменено ${esc(chatMessageTime(m.edited_at))}">изменено</span>` : ''}
      <span class="grow"></span>
      <span class="msg-time">${esc(chatMessageTime(m.created_at))}</span>
      <span class="msg-actions">
        <button type="button" class="msg-act" data-msg-reply="${m.id}" title="Ответить"><i data-lucide="corner-up-left"></i></button>
        ${mine ? `<button type="button" class="msg-act" data-msg-edit="${m.id}" title="Редактировать"><i data-lucide="pencil"></i></button>` : ''}
        <button type="button" class="msg-act msg-act-del${canDeleteAll ? '' : ' msg-act-del-own'}" data-msg-del="${m.id}" data-msg-del-all="${canDeleteAll ? 1 : 0}" title="${canDeleteAll ? 'Удалить' : 'Удалить только у себя'}"><i data-lucide="trash-2"></i></button>
      </span>
    </div>
    ${chatReplyHtml(m)}
    ${m.body ? `<div class="msg-body">${esc(m.body)}</div>` : ''}
    ${chatFilesHtml(m.files)}
  </div>`;
}

function chatReplyHtml(m) {
  if (!m.reply_to_id) return '';
  const who = m.reply_sender_name || 'Тьютор';
  const gone = !!m.reply_deleted_at;
  const body = String(m.reply_body || '').trim();
  const file = m.reply_file_name ? String(m.reply_file_name) : '';
  const fileVoice = m.reply_file_kind === 'voice';
  const img = !gone && !fileVoice && file && CHAT_IMAGE_EXT.test(file) && m.reply_file_token
    ? `<img class="msg-reply-img" src="${chatFileThumbUrl({ token: m.reply_file_token })}" alt="" loading="lazy">`
    : '';
  const fileLine = !gone && file
    ? (fileVoice
      ? `<span class="msg-reply-file"><i data-lucide="audio-lines"></i><span>Голосовое сообщение</span></span>`
      : `<span class="msg-reply-file"><i data-lucide="${chatFileIcon(file)}"></i><span title="${esc(file)}">${esc(file)}</span></span>`)
    : '';
  const head = `<span class="msg-reply-who">${esc(who)}</span>`;
  const inner = gone
    ? `${head}<span class="msg-reply-text">Сообщение удалено</span>`
    : `${head}${body ? `<span class="msg-reply-text">${esc(body)}</span>` : ''}${fileLine}`;
  const body2 = `<span class="msg-reply-body">${inner}</span>`;
  if (gone) return `<div class="msg-reply">${body2}</div>`;
  return `<button type="button" class="msg-reply" data-msg-jump="${m.reply_to_id}" title="Перейти к сообщению">${img}${body2}</button>`;
}

function addChatMessage(m) {
  if (!m || m.id === undefined || m.id === null) return false;
  if (chatMessages.some(x => Number(x.id) === Number(m.id))) return false;
  chatMessages.push(m);
  return true;
}

function chatVisibleMessages() {
  return chatMessages.filter(m => !m.deleted_at);
}

function renderChatMessages() {
  const box = document.getElementById('chatMessages');
  if (!box) return;
  const visible = chatVisibleMessages();
  if (!visible.length) {
    chatVoicePlay = { id: 0, time: 0, playing: false };
    box.innerHTML = '<div class="chat-msgs-empty">Сообщений пока нет. Напишите первым.</div>';
    return;
  }
  chatCaptureVoice();
  box.innerHTML = visible.map(chatMessageHtml).join('');
  renderIcons();
  chatRenderVoiceWaves();
  chatRestoreVoice();
}

function scrollChatDown() {
  const box = document.getElementById('chatMessages');
  if (box) box.scrollTop = box.scrollHeight;
}

function scrollChatToMessage(messageId) {
  const box = document.getElementById('chatMessages');
  const node = box && box.querySelector(`.msg[data-msg="${messageId}"]`);
  if (!node) return;
  node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  node.classList.add('msg-flash');
  setTimeout(() => node.classList.remove('msg-flash'), 1400);
}

function chatAtBottom() {
  const box = document.getElementById('chatMessages');
  if (!box) return true;
  return box.scrollHeight - box.scrollTop - box.clientHeight < 120;
}

function chatMessageTime(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${fmtDateShort(d)} ${fmtTimeOnly(d)}`;
}
async function chatApi(path, options, attempt = 0) {
  const method = String((options && options.method) || 'GET').toUpperCase();
  let res;
  try {
    res = await fetch(`${API}${path}`, options);
  } catch (e) {
    if (method === 'GET' && attempt < 1) {
      await new Promise(resolve => setTimeout(resolve, 600));
      return chatApi(path, options, attempt + 1);
    }
    throw new Error('Нет связи с сервером');
  }
  if (!res.ok && method === 'GET' && attempt < 1 && (res.status === 502 || res.status === 503 || res.status === 504)) {
    await new Promise(resolve => setTimeout(resolve, 600));
    return chatApi(path, options, attempt + 1);
  }
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error((data && data.error) || `Ошибка ${res.status}`);
  return data;
}

async function loadChatThreads() {
  try {
    const data = await chatApi(`/api/chat/threads${chatHiddenMode ? '?deleted=1' : ''}`, { headers: hdr() });
    chatThreads = data.items || [];
    chatHiddenCount = Number(data.hidden) || 0;
    setChatUnread(data.unread);
    renderChatHiddenBtn();
    renderChatThreads();
    return true;
  } catch {
    showToast('Не удалось загрузить диалоги', true);
    return false;
  }
}

function renderChatHiddenBtn() {
  const btn = document.getElementById('chatHiddenBtn');
  const hint = document.getElementById('chatHiddenHint');
  const count = document.getElementById('chatHiddenCount');
  if (!btn) return;
  btn.hidden = !isAdmin();
  btn.classList.toggle('on', chatHiddenMode);
  if (hint) hint.hidden = !chatHiddenMode;
  if (count) {
    count.hidden = !chatHiddenMode || !chatHiddenCount;
    count.textContent = chatHiddenCount > 99 ? '99+' : String(chatHiddenCount);
  }
  btn.title = chatHiddenMode ? 'Показать активные диалоги' : 'Показать скрытые диалоги';
}

function resetChatHiddenMode() {
  if (!chatHiddenMode) return;
  chatHiddenMode = false;
  chatActiveId = 0;
  renderChatHiddenBtn();
}

function afterChatThreadListChanged() {
  const stillThere = chatThreads.some(t => t.id === chatActiveId);
  if (!stillThere) chatActiveId = 0;
  renderChatThreads();
  if (chatActiveId) loadChatMessages();
  else {
    renderChatHeader();
    renderChatMessages();
  }
}

async function hideChatThread(id) {
  const thread = chatThreads.find(t => t.id === Number(id));
  if (!thread) return;
  const name = thread.tutor_name || thread.tutor_username || 'диалог';
  if (!confirm(`Скрыть диалог с «${name}»? Он уйдёт из списка активных, сообщения сохранятся и будут удалены автоматически через срок из настроек корзины.`)) return;
  try {
    await chatApi(`/api/chat/threads/${id}`, { method: 'DELETE', headers: hdr() });
    chatHiddenCount += 1;
    showToast('Диалог скрыт');
    if (chatActiveId === Number(id)) chatActiveId = 0;
    chatThreads = chatThreads.filter(t => t.id !== Number(id));
    renderChatHiddenBtn();
    afterChatThreadListChanged();
    loadChatUnread();
  } catch (e) {
    showToast(e.message || 'Не удалось скрыть диалог', true);
  }
}

async function restoreChatThread(id) {
  try {
    await chatApi(`/api/chat/threads/${id}/restore`, { method: 'PUT', headers: hdr() });
    chatHiddenCount = Math.max(0, chatHiddenCount - 1);
    showToast('Диалог восстановлен');
    if (chatActiveId === Number(id)) chatActiveId = 0;
    chatThreads = chatThreads.filter(t => t.id !== Number(id));
    renderChatHiddenBtn();
    afterChatThreadListChanged();
    loadChatUnread();
  } catch (e) {
    showToast(e.message || 'Не удалось восстановить диалог', true);
  }
}

async function purgeChatThread(id) {
  const thread = chatThreads.find(t => t.id === Number(id));
  if (!thread) return;
  const name = thread.tutor_name || thread.tutor_username || 'диалог';
  if (!confirm(`Удалить диалог с «${name}» безвозвратно? Сообщения и вложения будут удалены после срока из настроек корзины.`)) return;
  try {
    await chatApi(`/api/chat/threads/${id}/permanent`, { method: 'DELETE', headers: hdr() });
    chatThreads = chatThreads.filter(t => t.id !== Number(id));
    if (chatActiveId === Number(id)) chatActiveId = 0;
    afterChatThreadListChanged();
    showToast('Удаление запланировано');
  } catch (e) {
    showToast(e.message || 'Не удалось запланировать удаление', true);
  }
}

function renderChatHeader() {
  const thread = chatThreads.find(t => t.id === chatActiveId);
  const empty = document.getElementById('chatEmpty');
  const main = document.getElementById('chatMain');
  if (!thread) {
    if (empty) empty.hidden = false;
    if (main) main.hidden = true;
    chatSetMobileOpen(false);
    return;
  }
  if (empty) empty.hidden = true;
  if (main) main.hidden = false;
  const peer = chatThreadPeer(thread);
  const av = document.getElementById('chatAvatar');
  const nm = document.getElementById('chatPeerName');
  const sub = document.getElementById('chatPeerSub');
  if (av) av.innerHTML = chatPeerAvatarHtml(chatPeerProfiles.get(peer.id) || peer);
  if (nm) nm.textContent = peer.name || peer.username || 'диалог';
  if (sub) {
    sub.textContent = `@${peer.username || ''}${peer.active === false ? ' · отключён' : ''}`;
  }
}

function chatUserRowHtml(icon, label, value, href) {
  const body = `<i data-lucide="${icon}"></i><span class="chat-user-row-text"><span class="chat-user-row-label">${esc(label)}</span><span class="chat-user-row-val">${esc(value)}</span></span>`;
  return href ? `<a class="chat-user-row" href="${attrEsc(href)}">${body}</a>` : `<div class="chat-user-row">${body}</div>`;
}

function chatUserStateRowHtml(icon, text, loading) {
  const ic = loading ? '<span class="spinner dark"></span>' : `<i data-lucide="${icon}"></i>`;
  return `<div class="chat-user-row muted">${ic}<span class="chat-user-row-text"><span class="chat-user-row-val">${esc(text)}</span></span></div>`;
}

function renderChatUserModal(peer, profile, state) {
  const photo = document.getElementById('chatUserPhoto');
  const nameEl = document.getElementById('chatUserName');
  const loginEl = document.getElementById('chatUserLogin');
  const badges = document.getElementById('chatUserBadges');
  const rows = document.getElementById('chatUserRows');
  const p = profile || {};
  const name = p.name || peer.name || p.username || peer.username || 'Пользователь';
  const username = p.username || peer.username || '';
  if (photo) photo.innerHTML = chatPeerAvatarHtml({ name, username, avatar: p.avatar });
  if (nameEl) nameEl.textContent = name;
  if (loginEl) loginEl.textContent = username ? `@${username}` : '';
  if (badges) {
    const parts = [];
    if (profile) {
      parts.push(`<span class="chat-user-badge ${profile.role === 'admin' ? 'admin' : 'tutor'}"><i data-lucide="${profile.role === 'admin' ? 'shield-check' : 'user'}"></i>${profile.role === 'admin' ? 'Администратор' : 'Тьютор'}</span>`);
      parts.push(profile.is_active
        ? '<span class="chat-user-badge"><i data-lucide="check"></i>Активен</span>'
        : '<span class="chat-user-badge off"><i data-lucide="ban"></i>Отключён</span>');
    } else if (peer.active === false) {
      parts.push('<span class="chat-user-badge off"><i data-lucide="ban"></i>Отключён</span>');
    }
    badges.innerHTML = parts.join('');
  }
  if (rows) {
    if (!profile) {
      if (state && state.error) rows.innerHTML = chatUserStateRowHtml('lock', state.error, false);
      else if (state && state.loading) rows.innerHTML = chatUserStateRowHtml('contact', 'Загрузка…', true);
      else rows.innerHTML = chatUserStateRowHtml('lock', 'Полная информация недоступна', false);
    } else {
      const list = [];
      if (profile.phone) list.push(chatUserRowHtml('phone', 'Телефон', profile.phone, `tel:${String(profile.phone).replace(/[^\d+]/g, '')}`));
      if (profile.email) list.push(chatUserRowHtml('mail', 'Email', profile.email, `mailto:${profile.email}`));
      const branches = Array.isArray(profile.branches) ? profile.branches : [];
      if (profile.role !== 'admin' && branches.length) list.push(chatUserRowHtml('building-2', 'Филиалы', branches.join(', ')));
      if (profile.created_at) list.push(chatUserRowHtml('calendar', 'В системе с', fmtDateFull(profile.created_at)));
      if (!list.length) list.push(chatUserStateRowHtml('contact', 'Дополнительных данных нет', false));
      rows.innerHTML = list.join('');
    }
  }
  if (typeof renderIcons === 'function') renderIcons();
}

function closeChatUserModal() {
  chatUserModalReq++;
  const modal = document.getElementById('chatUserModal');
  if (modal) modal.classList.remove('open');
}

async function openChatUserModal() {
  const thread = chatThreads.find(t => t.id === chatActiveId);
  if (!thread) return;
  const modal = document.getElementById('chatUserModal');
  if (modal) modal.classList.add('open');
  const peer = chatThreadPeer(thread);
  const reqId = ++chatUserModalReq;
  const cached = peer.id != null ? chatPeerProfiles.get(peer.id) : null;
  renderChatUserModal(peer, cached, { loading: true });
  if (peer.id == null) return;
  try {
    const profile = await chatApi(`/api/chat/peers/${peer.id}`, { headers: hdr() });
    if (reqId !== chatUserModalReq) return;
    chatPeerProfiles.set(peer.id, profile);
    renderChatUserModal(peer, profile);
    renderChatHeader();
  } catch (e) {
    if (reqId !== chatUserModalReq) return;
    if (!cached) renderChatUserModal(peer, null, { error: e.message || 'Не удалось загрузить информацию' });
  }
}

function chatPeerAvatarHtml(p) {
  const name = (p && (p.name || p.username)) || '?';
  if (p && p.avatar) return `<img src="${attrEsc(thumbSrc(p.avatar))}" alt="${attrEsc(name)}">`;
  return esc(name.slice(0, 1).toUpperCase());
}

async function loadChatMessages() {
  if (!chatActiveId) {
    renderChatHeader();
    renderChatMessages();
    return;
  }
  if (chatLoading) return;
  chatLoading = true;
  try {
    const data = await chatApi(`/api/chat/threads/${chatActiveId}/messages?limit=${CHAT_PAGE_SIZE}`, { headers: hdr() });
    chatMessages = data.items || [];
    if (data.thread) {
      const idx = chatThreads.findIndex(t => t.id === data.thread.id);
      if (idx >= 0) chatThreads[idx] = data.thread;
    }
    renderChatHeader();
    renderChatThreads();
    renderChatMessages();
    scrollChatDown();
    await markChatRead();
  } catch (e) {
    showToast(e.message || 'Не удалось загрузить сообщения', true);
  } finally {
    chatLoading = false;
  }
}

async function markChatRead() {
  if (!chatActiveId) return;
  try {
    const data = await chatApi(`/api/chat/threads/${chatActiveId}/read`, { method: 'POST', headers: hdr() });
    setChatUnread(data.unread);
    const thread = chatThreads.find(t => t.id === chatActiveId);
    if (thread) thread.unread = 0;
    renderChatThreads();
  } catch {}
}

function chatPasteFileName(file) {
  const base = String(file.name || '').trim();
  const stem = base.replace(/\.[a-z0-9]{1,8}$/i, '');
  if (base && !/^(image|photo|picture|blob|file|screenshot|снимок|скриншот|изображение|файл)$/i.test(stem)) return base;
  const pad = n => String(n).padStart(2, '0');
  const d = new Date();
  return `Вставка ${todayIso()} ${nowHm().replace(':', '-')}-${pad(d.getSeconds())}${chatExt(file.name) || '.png'}`;
}

function chatRevokePendingVoiceUrl() {
  if (chatPendingVoiceUrl) {
    try { URL.revokeObjectURL(chatPendingVoiceUrl); } catch {}
    chatPendingVoiceUrl = '';
  }
}

function chatPendingVoiceSrc(v) {
  if (!chatPendingVoiceUrl && v && v.file) {
    try { chatPendingVoiceUrl = URL.createObjectURL(v.file); } catch { chatPendingVoiceUrl = ''; }
  }
  return chatPendingVoiceUrl;
}

function chatPendingVoiceHtml() {
  const v = chatPendingVoice;
  if (!v) return '';
  const src = chatPendingVoiceSrc(v);
  const wave = (v.waveform || []).join(',');
  return `<div class="chat-voice-chip" data-voice-chip>
    <div class="chat-voice-chip-head">
      <i data-lucide="audio-lines"></i>
      <span class="chat-voice-chip-title">Голосовое · ${chatDuration(v.durationMs)}</span>
      <span class="chat-attach-size">${chatHumanSize(v.file.size)}</span>
      <button type="button" class="chat-attach-del" data-voice-remove title="Убрать">✕</button>
    </div>
    <div class="msg-voice chat-voice-chip-player" data-voice-id="pending" data-duration="${Number(v.durationMs) || 0}" data-wave="${esc(wave)}">
      <button type="button" class="msg-voice-play" data-voice-toggle title="Слушать"><i data-lucide="play"></i></button>
      <div class="msg-voice-body">
        <div class="msg-voice-wave" data-voice-seek tabindex="0" role="slider" aria-label="Перемотка"><canvas class="chat-voice-chip-wave" data-voice-chip-wave></canvas></div>
        <div class="msg-voice-meta"><span data-voice-cur>0:00</span> / <span data-voice-total>${chatDuration(v.durationMs)}</span></div>
      </div>
      <audio preload="metadata" src="${esc(src)}" data-voice-audio></audio>
    </div>
  </div>`;
}

function chatRenderPendingVoiceWave() {
  const canvas = document.querySelector('[data-voice-chip-wave]');
  if (canvas && chatPendingVoice) chatDrawWave(canvas, chatPendingVoice.waveform || [0], 0);
}

function renderChatAttach() {
  const box = document.getElementById('chatAttachList');
  if (!box) return;
  if (!chatPendingFiles.length && !chatPendingVoice) {
    box.hidden = true;
    box.innerHTML = '';
    updateChatSendButton();
    return;
  }
  box.hidden = false;
  box.innerHTML = (chatPendingVoice ? chatPendingVoiceHtml() : '') + chatPendingFiles.map((f, i) => `<span class="chat-attach-chip">
    <i data-lucide="${chatFileIcon(f.name)}"></i>
    <span class="chat-attach-name" title="${esc(f.name)}">${esc(f.name)}</span>
    <span class="chat-attach-size">${chatHumanSize(f.size)}</span>
    <button type="button" class="chat-attach-del" data-remove="${i}" title="Убрать">✕</button>
  </span>`).join('');
  renderIcons();
  chatRenderPendingVoiceWave();
  updateChatSendButton();
}

function addChatFiles(list) {
  const skipped = [];
  let added = 0;
  const used = () => chatPendingFiles.length + (chatPendingVoice ? 1 : 0);
  for (const file of list) {
    if (used() >= CHAT_MAX_FILES) {
      skipped.push(`Не больше ${CHAT_MAX_FILES} файлов`);
      break;
    }
    if (file.size > CHAT_MAX_FILE_MB * 1024 * 1024) {
      skipped.push(`«${file.name}» больше ${CHAT_MAX_FILE_MB} МБ`);
      continue;
    }
    if (!CHAT_ALLOWED_EXT.has(chatExt(file.name))) {
      skipped.push(`«${file.name}»: недопустимый тип файла`);
      continue;
    }
    chatPendingFiles.push(file);
    added++;
  }
  if (added) renderChatAttach();
  if (skipped.length) showToast(skipped[0], true);
  return added;
}

function removeChatFile(i) {
  chatPendingFiles.splice(i, 1);
  renderChatAttach();
}

function autoGrowChatInput(el) {
  const input = el || document.getElementById('chatInput');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
}

function updateChatSendButton() {
  const input = document.getElementById('chatInput');
  const btn = document.getElementById('chatSendBtn');
  const attachBtn = document.getElementById('chatAttachBtn');
  const hasText = !!(input && input.value.trim());
  const hasAttach = chatPendingFiles.length > 0 || !!chatPendingVoice;
  const row = document.querySelector('.chat-compose-row');
  if (row) row.classList.toggle('has-text', hasText);
  if (attachBtn) attachBtn.classList.toggle('has-files', hasAttach);
  if (!btn) return;
  const disabled = !!chatSending || !!chatVoiceRec || !chatActiveId || (!hasText && !hasAttach);
  btn.disabled = disabled;
  btn.classList.toggle('sending', !!chatSending);
  btn.setAttribute('aria-busy', chatSending ? 'true' : 'false');
}

function renderChatReplyBar() {
  const bar = document.getElementById('chatReplyBar');
  if (!bar) return;
  if (!chatReplyTo) {
    bar.hidden = true;
    return;
  }
  const who = document.getElementById('chatReplyWho');
  const text = document.getElementById('chatReplyText');
  const file = document.getElementById('chatReplyFile');
  if (who) who.textContent = chatReplyTo.sender_name || 'Тьютор';
  if (text) {
    const body = String(chatReplyTo.body || '').trim();
    text.textContent = body || (chatReplyTo.file_name ? '' : 'Вложение');
    text.hidden = !text.textContent;
  }
  if (file) {
    const fn = chatReplyTo.file_name;
    file.innerHTML = !fn
      ? ''
      : chatReplyTo.file_kind === 'voice'
        ? '<i data-lucide="audio-lines"></i><span>Голосовое сообщение</span>'
        : CHAT_IMAGE_EXT.test(fn) && chatReplyTo.file_token
          ? `<img class="chat-reply-img" src="${chatFileThumbUrl({ token: chatReplyTo.file_token })}" alt="">`
          : `<i data-lucide="${chatFileIcon(fn)}"></i><span title="${esc(fn)}">${esc(fn)}</span>`;
    file.hidden = !fn;
  }
  bar.hidden = false;
  renderIcons();
}

function setChatReply(messageId) {
  const msg = chatMessages.find(m => Number(m.id) === Number(messageId));
  if (!msg || msg.deleted_at) return;
  const files = msg.files || [];
  chatReplyTo = {
    id: Number(msg.id),
    sender_name: msg.sender_name,
    body: msg.body,
    file_name: files.length ? files[0].name : '',
    file_token: files.length ? files[0].token : '',
    file_kind: files.length ? files[0].kind : 'file',
  };
  renderChatReplyBar();
  const input = document.getElementById('chatInput');
  if (input) input.focus();
}

function clearChatReply() {
  chatReplyTo = null;
  renderChatReplyBar();
}

function chatIsMobile() {
  return window.matchMedia('(max-width: 900px)').matches;
}

function chatSetMobileOpen(open) {
  if (!open) {
    const input = document.getElementById('chatInput');
    if (input && document.activeElement === input) input.blur();
  }
  const layout = document.getElementById('chatLayout');
  if (layout) layout.classList.toggle('chat-mobile-open', !!open);
}

function chatSetNavOpen(open) {
  if (open) {
    const input = document.getElementById('chatInput');
    if (input && document.activeElement === input) input.blur();
  }
  document.body.classList.toggle('chat-nav-open', !!open);
  const overlay = document.getElementById('chatNavOverlay');
  if (overlay) overlay.hidden = !open;
}

function selectChatThread(id) {
  if (chatVoiceRec) stopChatVoice(true);
  chatActiveId = Number(id) || 0;
  chatVoicePlay = { id: 0, time: 0, playing: false };
  clearChatReply();
  chatSetNavOpen(false);
  if (chatActiveId) chatSetMobileOpen(true);
  updateChatSendButton();
  renderChatThreads();
  loadChatMessages();
  markChatRead();
}

function onChatMessage(p) {
  if (!p || !p.message) return;
  const threadId = Number(p.thread_id);
  const idx = chatThreads.findIndex(t => t.id === threadId);
  const m = p.message;
  if (idx < 0) {
    loadChatThreads();
  } else if (chatHiddenMode) {
    renderChatThreads();
  } else {
    chatThreads[idx].last_message_text = m.body || (m.files && m.files[0] && m.files[0].kind === 'voice' ? 'Голосовое сообщение' : 'Вложение');
    chatThreads[idx].last_message_at = m.created_at;
    renderChatThreads();
  }
  if (threadId !== chatActiveId) return;
  const stick = chatAtBottom();
  addChatMessage(m);
  renderChatMessages();
  if (stick) scrollChatDown();
  markChatRead();
}

function applyChatThreadPreview(p) {
  if (!p || !p.preview) return;
  const idx = chatThreads.findIndex(t => t.id === Number(p.thread_id));
  if (idx < 0) return;
  chatThreads[idx].last_message_text = p.preview.last_message_text || '';
  chatThreads[idx].last_message_at = p.preview.last_message_at || chatThreads[idx].last_message_at;
  renderChatThreads();
}

function onChatMessageUpdate(p) {
  if (!p || !p.message) return;
  applyChatThreadPreview(p);
  if (Number(p.thread_id) !== chatActiveId) return;
  const m = p.message;
  const idx = chatMessages.findIndex(x => Number(x.id) === Number(m.id));
  if (idx < 0) {
    addChatMessage(m);
  } else {
    chatMessages[idx] = { ...chatMessages[idx], ...m };
  }
  for (const x of chatMessages) {
    if (Number(x.reply_to_id) === Number(m.id)) {
      x.reply_body = m.body || '';
      x.reply_sender_name = m.sender_name || x.reply_sender_name;
      x.reply_file_name = m.files && m.files.length ? m.files[0].name : null;
      x.reply_file_token = m.files && m.files.length ? m.files[0].token : null;
      x.reply_file_kind = m.files && m.files.length ? m.files[0].kind : 'file';
    }
  }
  renderChatMessages();
}

function onChatMessageDelete(p) {
  if (!p || !p.message) return;
  applyChatThreadPreview(p);
  if (Number(p.thread_id) !== chatActiveId) return;
  const m = p.message;
  if (p.for_me) {
    const idx = chatMessages.findIndex(x => Number(x.id) === Number(m.id));
    if (idx >= 0) chatMessages.splice(idx, 1);
    renderChatMessages();
    return;
  }
  const idx = chatMessages.findIndex(x => Number(x.id) === Number(m.id));
  if (idx >= 0) chatMessages[idx] = { ...chatMessages[idx], ...m, body: '', files: [], edited_at: null };
  for (const x of chatMessages) {
    if (Number(x.reply_to_id) === Number(m.id)) {
      x.reply_body = '';
      x.reply_file_name = null;
      x.reply_file_token = null;
      x.reply_file_kind = null;
      x.reply_deleted_at = m.deleted_at || new Date().toISOString();
    }
  }
  if (chatReplyTo && Number(chatReplyTo.id) === Number(m.id)) clearChatReply();
  renderChatMessages();
  if (Number(m.sender_id) !== Number(currentUser?.id)) markChatRead();
}

function onChatThreadUpdate(p) {
  if (!p || !isAdmin()) return;
  if (p.deleted_at) {
    if (chatHiddenMode) return;
    chatHiddenCount += 1;
  } else {
    if (!chatHiddenMode) return;
    chatHiddenCount = Math.max(0, chatHiddenCount - 1);
  }
  loadChatThreads();
}

function openChatEditModal(messageId) {
  const modal = document.getElementById('chatEditModal');
  const input = document.getElementById('chatEditText');
  if (!modal || !input) return;
  const msg = chatMessages.find(m => Number(m.id) === Number(messageId));
  if (!msg || msg.deleted_at) return;
  chatEditId = Number(messageId);
  chatEditVoice = (msg.files || []).find(f => f.kind === 'voice') || null;
  input.value = String(msg.body || '');
  modal.classList.add('open');
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  autoGrowChatInput(input);
}

function closeChatEditModal() {
  const modal = document.getElementById('chatEditModal');
  if (modal) modal.classList.remove('open');
  chatEditId = 0;
  chatEditVoice = null;
}

async function submitChatEdit() {
  const input = document.getElementById('chatEditText');
  const saveBtn = document.getElementById('chatEditSave');
  if (!input || !chatEditId) return;
  const body = String(input.value || '').trim();
  const hasVoice = !!chatEditVoice;
  if (!body && !hasVoice) {
    showToast('Сообщение не может быть пустым', true);
    return;
  }
  const payload = { body };
  if (saveBtn) saveBtn.disabled = true;
  try {
    const data = await chatApi(`/api/chat/threads/${chatActiveId}/messages/${chatEditId}`, {
      method: 'PUT',
      headers: hdrJson(),
      body: JSON.stringify(payload),
    });
    if (data.message) {
      const idx = chatMessages.findIndex(m => Number(m.id) === Number(data.message.id));
      if (idx >= 0) chatMessages[idx] = { ...chatMessages[idx], ...data.message };
      renderChatMessages();
    }
    closeChatEditModal();
  } catch (e) {
    showToast(e.message || 'Не удалось изменить сообщение', true);
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

async function deleteChatMessage(messageId) {
  const msg = chatMessages.find(m => Number(m.id) === Number(messageId));
  if (!msg) return;
  const mine = Number(msg.sender_id) === Number(currentUser?.id);
  const canDeleteAll = mine || isAdmin();
  let all = false;
  if (canDeleteAll) {
    all = confirm(mine
      ? 'Удалить сообщение для всех? Вложения будут удалены безвозвратно.'
      : 'Удалить сообщение для всех? Вложения будут удалены безвозвратно.');
  } else {
    if (!confirm('Удалить сообщение только у себя? Собеседник продолжит видеть его.')) return;
  }
  try {
    await chatApi(`/api/chat/threads/${chatActiveId}/messages/${messageId}?for_me=${all ? 0 : 1}`, { method: 'DELETE', headers: hdr() });
    const idx = chatMessages.findIndex(m => Number(m.id) === Number(messageId));
    if (idx >= 0) {
      chatMessages.splice(idx, 1);
    }
    if (chatReplyTo && Number(chatReplyTo.id) === Number(messageId)) clearChatReply();
    renderChatMessages();
    loadChatThreads();
  } catch (e) {
    showToast(e.message || 'Не удалось удалить сообщение', true);
  }
}

let chatNewSearchTimer = null;
let chatNewSelectedId = null;

function chatNewRenderResults(items) {
  const list = document.getElementById('chatNewUserList');
  const input = document.getElementById('chatNewUser');
  if (!list) return;
  if (!items || !items.length) {
    list.hidden = true;
    list.innerHTML = '';
    return;
  }
  list.innerHTML = items.map(u => `
    <div class="chat-new-user-item" data-uid="${u.id}">
      <span class="cn-name">${esc(u.name || u.username)}</span>
      <span class="cn-sub">@${esc(u.username)}${u.role ? ' · ' + esc(u.role) : ''}</span>
    </div>`).join('');
  list.hidden = false;
  list.querySelectorAll('.chat-new-user-item').forEach(el => {
    el.addEventListener('click', () => {
      const id = Number(el.dataset.uid);
      const item = items.find(x => Number(x.id) === id);
      if (!item) return;
      chatNewSelectedId = id;
      if (input) input.value = `${item.name || item.username} (@${item.username})`;
      list.hidden = true;
    });
  });
}

async function chatNewSearch(q) {
  try {
    const items = await chatApi('/api/users/search?q=' + encodeURIComponent(q || ''), { headers: hdr() });
    chatNewRenderResults(items || []);
  } catch (e) {
    chatNewRenderResults([]);
  }
}

async function openChatNewModal() {
  const modal = document.getElementById('chatNewModal');
  const input = document.getElementById('chatNewUser');
  const hidden = document.getElementById('chatNewUserId');
  if (!modal || !input) return;
  chatNewSelectedId = null;
  if (hidden) hidden.value = '';
  input.value = '';
  const list = document.getElementById('chatNewUserList');
  if (list) { list.hidden = true; list.innerHTML = ''; }
  modal.classList.add('open');
  if (input) input.focus();
  chatNewSearch('');
}

async function sendChatMessage() {
  if (chatSending || !chatActiveId) return;
  if (chatVoiceRec) {
    showToast('Сначала остановите запись', true);
    return;
  }
  const input = document.getElementById('chatInput');
  const body = String(input.value || '').trim();
  const files = chatPendingFiles.slice();
  const voice = chatPendingVoice;
  if (!body && !files.length && !voice) return;
  chatSending = true;
  updateChatSendButton();
  try {
    const fd = new FormData();
    fd.append('body', body);
    if (chatReplyTo) fd.append('reply_to_id', String(chatReplyTo.id));
    if (voice) {
      fd.append('voice', '1');
      fd.append('voice_duration_ms', String(voice.durationMs || 0));
      fd.append('voice_waveform', JSON.stringify(voice.waveform || []));
      fd.append('files', voice.file, voice.file.name);
    }
    for (const f of files) fd.append('files', f, f.name);
    const data = await chatApi(`/api/chat/threads/${chatActiveId}/messages`, { method: 'POST', headers: hdr(), body: fd });
    chatPendingFiles = [];
    chatPendingVoice = null;
    chatRevokePendingVoiceUrl();
    renderChatAttach();
    clearChatReply();
    input.value = '';
    autoGrowChatInput();
    updateChatSendButton();
    const stick = chatAtBottom();
    if (data.message) addChatMessage(data.message);
    const thread = chatThreads.find(t => t.id === chatActiveId);
    if (thread) {
      thread.last_message_text = (data.message && data.message.body)
        || (voice ? 'Голосовое сообщение' : `Вложение: ${files[0] ? files[0].name : ''}`);
      thread.last_message_at = data.message ? data.message.created_at : thread.last_message_at;
    }
    renderChatThreads();
    renderChatMessages();
    if (stick) scrollChatDown();
  } catch (e) {
    showToast(e.message || 'Сообщение не отправлено', true);
  } finally {
    chatSending = false;
    updateChatSendButton();
    input.focus();
  }
}

async function submitChatNew() {
  const input = document.getElementById('chatNewUser');
  const modal = document.getElementById('chatNewModal');
  const userId = chatNewSelectedId || Number((document.getElementById('chatNewUserId') || {}).value);
  if (!userId) {
    showToast('Выберите собеседника', true);
    return;
  }
  try {
    const data = await chatApi('/api/chat/threads', { method: 'POST', headers: hdrJson(), body: JSON.stringify({ user_id: userId }) });
    if (modal) modal.classList.remove('open');
    if (data.thread) {
      if (!chatThreads.some(t => t.id === data.thread.id)) chatThreads.unshift(data.thread);
      renderChatThreads();
      selectChatThread(data.thread.id);
    }
  } catch (e) {
    showToast(e.message || 'Не удалось создать диалог', true);
  }
}

async function ensureOwnThread() {
  try {
    const data = await chatApi('/api/chat/threads', { method: 'POST', headers: hdrJson(), body: '{}' });
    if (data.thread) {
      if (!chatThreads.some(t => t.id === data.thread.id)) {
        chatThreads.unshift(data.thread);
        renderChatThreads();
      }
      return data.thread.id;
    }
  } catch {}
  return 0;
}

function renderChatVoiceRec() {
  const bar = document.getElementById('chatVoiceRec');
  const btn = document.getElementById('chatVoiceBtn');
  const on = !!chatVoiceRec;
  if (bar) bar.hidden = !on;
  if (btn && btn.dataset.rec !== (on ? '1' : '0')) {
    btn.dataset.rec = on ? '1' : '0';
    btn.classList.toggle('recording', on);
    btn.innerHTML = `<i data-lucide="${on ? 'square' : 'mic'}"></i>`;
    btn.title = on ? 'Остановить запись' : 'Записать голосовое сообщение';
    renderIcons();
  }
  updateChatSendButton();
}

function finalizeChatVoice(st) {
  if (!st || st.finalized) return;
  st.finalized = true;
  if (chatVoiceRec === st) chatVoiceRec = null;
  try { st.stream.getTracks().forEach(t => t.stop()); } catch {}
  if (st.audioCtx) { try { st.audioCtx.close(); } catch {} }
  renderChatVoiceRec();
  const timeEl = document.getElementById('chatVoiceTime');
  if (timeEl) timeEl.textContent = chatDuration(st.durationMs || 0);
  if (st.cancel) return;
  const blob = new Blob(st.chunks, { type: st.mimeType || 'audio/webm' });
  if (!blob.size) {
    showToast('Запись пустая', true);
    return;
  }
  if (blob.size > CHAT_VOICE_MAX_BYTES) {
    showToast('Запись слишком большая — сократите её', true);
    return;
  }
  const ext = chatVoiceExtForMime(st.mimeType || blob.type);
  const file = new File([blob], `voice${ext}`, { type: blob.type || st.mimeType || 'audio/webm' });
  chatRevokePendingVoiceUrl();
  chatPendingVoice = {
    file,
    durationMs: st.durationMs || 0,
    waveform: chatDownsamplePeaks(st.peaks),
  };
  renderChatAttach();
}

function stopChatVoice(cancel) {
  const st = chatVoiceRec;
  if (!st) return;
  st.cancel = !!cancel;
  st.durationMs = Math.min(CHAT_VOICE_MAX_MS, Math.round(performance.now() - st.startedAt));
  st.stopping = true;
  if (st.timer) { clearInterval(st.timer); st.timer = 0; }
  try {
    if (st.recorder.state !== 'inactive') st.recorder.stop();
    else finalizeChatVoice(st);
  } catch {
    finalizeChatVoice(st);
  }
}

async function startChatVoice() {
  if (chatVoiceRec) { stopChatVoice(false); return; }
  if (chatVoiceStarting) return;
  chatVoiceStarting = true;
  try {
    await beginChatVoice();
  } finally {
    chatVoiceStarting = false;
  }
}

async function beginChatVoice() {
  if (!chatActiveId) return;
  if (!chatVoiceSupported()) {
    showToast('Браузер не поддерживает запись звука', true);
    return;
  }
  if (chatPendingVoice) {
    showToast('Сначала отправьте или удалите записанное голосовое', true);
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch {
    showToast('Нет доступа к микрофону', true);
    return;
  }
  const mimeType = CHAT_VOICE_MIMES.find(m => {
    try { return MediaRecorder.isTypeSupported(m); } catch { return false; }
  }) || '';
  let recorder;
  try {
    recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 16000 } : { audioBitsPerSecond: 16000 });
  } catch {
    try { stream.getTracks().forEach(t => t.stop()); } catch {}
    showToast('Не удалось начать запись', true);
    return;
  }
  const st = {
    stream,
    recorder,
    chunks: [],
    peaks: [],
    startedAt: performance.now(),
    durationMs: 0,
    mimeType: recorder.mimeType || mimeType || 'audio/webm',
    audioCtx: null,
    analyser: null,
    timer: 0,
    stopping: false,
    cancel: false,
    finalized: false,
  };
  chatVoiceRec = st;
  recorder.ondataavailable = e => { if (e.data && e.data.size) st.chunks.push(e.data); };
  recorder.onstop = () => finalizeChatVoice(st);
  try {
    st.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = st.audioCtx.createMediaStreamSource(stream);
    st.analyser = st.audioCtx.createAnalyser();
    st.analyser.fftSize = 1024;
    src.connect(st.analyser);
  } catch {
    st.audioCtx = null;
    st.analyser = null;
  }
  const buf = st.analyser ? new Uint8Array(st.analyser.fftSize) : null;
  st.timer = setInterval(() => {
    if (chatVoiceRec !== st) return;
    const elapsed = Math.round(performance.now() - st.startedAt);
    const timeEl = document.getElementById('chatVoiceTime');
    if (timeEl) timeEl.textContent = chatDuration(elapsed);
    if (st.analyser && buf) {
      st.analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / buf.length);
      st.peaks.push(Math.min(100, Math.round(rms * 240)));
    }
    if (elapsed >= CHAT_VOICE_MAX_MS) stopChatVoice(false);
  }, 100);
  try { recorder.start(500); } catch {
    stopChatVoice(true);
    return;
  }
  renderChatVoiceRec();
}

function initChatPage() {
  const list = document.getElementById('chatThreadList');
  const input = document.getElementById('chatInput');
  const fileInput = document.getElementById('chatFileInput');
  const attachBtn = document.getElementById('chatAttachBtn');
  const sendBtn = document.getElementById('chatSendBtn');
  const reloadBtn = document.getElementById('chatReloadBtn');
  const mobileReloadBtn = document.getElementById('chatMobileReloadBtn');
  const mobileMenuBtn = document.getElementById('chatMobileMenuBtn');
  const mobileBackBtn = document.getElementById('chatMobileBack');
  const navOverlay = document.getElementById('chatNavOverlay');
  const newBtn = document.getElementById('chatNewBtn');
  const hiddenBtn = document.getElementById('chatHiddenBtn');
  const newModal = document.getElementById('chatNewModal');
  const newCancel = document.getElementById('chatNewCancel');
  const newOk = document.getElementById('chatNewOk');
  const attachBox = document.getElementById('chatAttachList');
  const imgModal = document.getElementById('imgModal');
  const box = document.getElementById('chatMessages');
  const editModal = document.getElementById('chatEditModal');
  const editInput = document.getElementById('chatEditText');
  const editCancel = document.getElementById('chatEditCancel');
  const editSave = document.getElementById('chatEditSave');
  const userModal = document.getElementById('chatUserModal');
  const userAvatarBtn = document.getElementById('chatAvatar');
  const userMetaBtn = document.getElementById('chatPeerMeta');
  const userCloseBtn = document.getElementById('chatUserClose');
  const userOkBtn = document.getElementById('chatUserOk');
  if (userAvatarBtn) userAvatarBtn.addEventListener('click', openChatUserModal);
  if (userMetaBtn) {
    userMetaBtn.addEventListener('click', openChatUserModal);
    userMetaBtn.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      openChatUserModal();
    });
  }
  if (userCloseBtn) userCloseBtn.addEventListener('click', closeChatUserModal);
  if (userOkBtn) userOkBtn.addEventListener('click', closeChatUserModal);
  if (userModal) {
    userModal.addEventListener('click', e => { if (e.target === userModal) closeChatUserModal(); });
  }

  if (box) {
    box.addEventListener('click', e => {
      const sttBtn = e.target.closest('[data-voice-transcribe]');
      if (sttBtn) {
        transcribeChatVoice(sttBtn);
        return;
      }
      const voiceToggle = e.target.closest('[data-voice-toggle]');
      if (voiceToggle) {
        chatToggleVoice(voiceToggle.closest('.msg-voice'));
        return;
      }
      const voiceWave = e.target.closest('[data-voice-seek]');
      if (voiceWave) {
        const rect = voiceWave.getBoundingClientRect();
        chatSeekVoice(voiceWave.closest('.msg-voice'), rect.width ? (e.clientX - rect.left) / rect.width : 0);
        return;
      }
      const jumpBtn = e.target.closest('[data-msg-jump]');
      if (jumpBtn) {
        scrollChatToMessage(Number(jumpBtn.dataset.msgJump));
        return;
      }
      const replyBtn = e.target.closest('[data-msg-reply]');
      if (replyBtn) {
        setChatReply(Number(replyBtn.dataset.msgReply));
        return;
      }
      const editBtn = e.target.closest('[data-msg-edit]');
      if (editBtn) {
        openChatEditModal(Number(editBtn.dataset.msgEdit));
        return;
      }
      const delBtn = e.target.closest('[data-msg-del]');
      if (delBtn) deleteChatMessage(Number(delBtn.dataset.msgDel));
    });
    ['timeupdate', 'play', 'pause', 'ended', 'loadedmetadata', 'durationchange'].forEach(type => {
      box.addEventListener(type, chatVoiceAudioEvent, true);
    });
    box.addEventListener('keydown', chatVoiceSeekKeydown);
  }
  window.addEventListener('resize', chatRenderVoiceWaves);
  const replyCancel = document.getElementById('chatReplyCancel');
  if (replyCancel) replyCancel.addEventListener('click', clearChatReply);
  if (editCancel) editCancel.addEventListener('click', closeChatEditModal);
  if (editSave) editSave.addEventListener('click', submitChatEdit);
  if (editModal) {
    editModal.addEventListener('click', e => { if (e.target === editModal) closeChatEditModal(); });
  }
  if (editInput) {
    editInput.addEventListener('input', () => autoGrowChatInput(editInput));
    editInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        submitChatEdit();
      }
    });
  }

  if (list) {
    list.addEventListener('click', e => {
      const hideBtn = e.target.closest('[data-thread-hide]');
      if (hideBtn) { e.stopPropagation(); hideChatThread(Number(hideBtn.dataset.threadHide)); return; }
      const restoreBtn = e.target.closest('[data-thread-restore]');
      if (restoreBtn) { e.stopPropagation(); restoreChatThread(Number(restoreBtn.dataset.threadRestore)); return; }
      const purgeBtn = e.target.closest('[data-thread-purge]');
      if (purgeBtn) { e.stopPropagation(); purgeChatThread(Number(purgeBtn.dataset.threadPurge)); return; }
      const btn = e.target.closest('[data-thread]');
      if (!btn) return;
      selectChatThread(Number(btn.dataset.thread));
    });
    list.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target.closest('[data-thread-hide],[data-thread-restore],[data-thread-purge]')) return;
      const card = e.target.closest('.chat-thread[data-thread]');
      if (!card || e.target !== card) return;
      e.preventDefault();
      selectChatThread(Number(card.dataset.thread));
    });
  }
  if (attachBox) {
    attachBox.addEventListener('click', e => {
      if (e.target.closest('[data-voice-remove]')) {
        chatRevokePendingVoiceUrl();
        chatPendingVoice = null;
        renderChatAttach();
        return;
      }
      const voiceToggle = e.target.closest('[data-voice-toggle]');
      if (voiceToggle) {
        chatToggleVoice(voiceToggle.closest('.msg-voice'));
        return;
      }
      const voiceWave = e.target.closest('[data-voice-seek]');
      if (voiceWave) {
        const rect = voiceWave.getBoundingClientRect();
        chatSeekVoice(voiceWave.closest('.msg-voice'), rect.width ? (e.clientX - rect.left) / rect.width : 0);
        return;
      }
      const btn = e.target.closest('[data-remove]');
      if (btn) removeChatFile(Number(btn.dataset.remove));
    });
    ['timeupdate', 'play', 'pause', 'ended', 'loadedmetadata', 'durationchange'].forEach(type => {
      attachBox.addEventListener(type, chatVoiceAudioEvent, true);
    });
    attachBox.addEventListener('keydown', chatVoiceSeekKeydown);
  }
  const voiceBtn = document.getElementById('chatVoiceBtn');
  const voiceStop = document.getElementById('chatVoiceStop');
  const voiceCancel = document.getElementById('chatVoiceCancel');
  if (voiceBtn) voiceBtn.addEventListener('click', startChatVoice);
  if (voiceStop) voiceStop.addEventListener('click', () => stopChatVoice(false));
  if (voiceCancel) voiceCancel.addEventListener('click', () => stopChatVoice(true));
  if (reloadBtn) reloadBtn.addEventListener('click', () => { loadChatThreads(); loadChatMessages(); });
  if (mobileReloadBtn) mobileReloadBtn.addEventListener('click', () => { loadChatThreads(); loadChatMessages(); });
  if (mobileBackBtn) mobileBackBtn.addEventListener('click', () => chatSetMobileOpen(false));
  if (mobileMenuBtn) mobileMenuBtn.addEventListener('click', () => chatSetNavOpen(!document.body.classList.contains('chat-nav-open')));
  if (navOverlay) navOverlay.addEventListener('click', () => chatSetNavOpen(false));
  if (attachBtn) attachBtn.addEventListener('click', () => fileInput && fileInput.click());
  if (sendBtn) sendBtn.addEventListener('click', () => sendChatMessage());
  if (fileInput) {
    fileInput.addEventListener('change', () => {
      addChatFiles([...fileInput.files]);
      fileInput.value = '';
    });
  }
  if (input) {
    input.addEventListener('input', () => {
      autoGrowChatInput();
      updateChatSendButton();
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendChatMessage();
      }
    });
  }
  updateChatSendButton();
  if (newBtn) newBtn.addEventListener('click', openChatNewModal);
  if (hiddenBtn) hiddenBtn.addEventListener('click', () => {
    chatHiddenMode = !chatHiddenMode;
    chatActiveId = 0;
    chatSetMobileOpen(false);
    renderChatHiddenBtn();
    loadChatThreads();
  });
  if (newCancel) newCancel.addEventListener('click', () => newModal && newModal.classList.remove('open'));
  if (newModal) {
    newModal.addEventListener('click', e => { if (e.target === newModal) newModal.classList.remove('open'); });
  }
  if (newOk) newOk.addEventListener('click', submitChatNew);
  const newUserInput = document.getElementById('chatNewUser');
  const newUserList = document.getElementById('chatNewUserList');
  if (newUserInput) {
    newUserInput.addEventListener('input', () => {
      chatNewSelectedId = null;
      const v = newUserInput.value.trim();
      clearTimeout(chatNewSearchTimer);
      chatNewSearchTimer = setTimeout(() => chatNewSearch(v), 200);
    });
    newUserInput.addEventListener('focus', () => {
      if (!newUserList || !newUserList.hidden) return;
      chatNewSearch(newUserInput.value.trim());
    });
  }
  if (newUserList) {
    newUserList.addEventListener('click', e => {
      const item = e.target.closest('.chat-new-user-item');
      if (!item) return;
      const id = Number(item.dataset.uid);
      const txt = item.querySelector('.cn-name')?.textContent || '';
      chatNewSelectedId = id;
      if (newUserInput) newUserInput.value = txt;
      newUserList.hidden = true;
    });
  }

  document.addEventListener('paste', e => {
    if (!chatActiveId) return;
    const active = document.activeElement;
    if (active && active !== input && active !== document.body && !(attachBox && attachBox.contains(active))) return;
    const clip = e.clipboardData;
    if (!clip) return;
    const pasted = [];
    for (const item of Array.from(clip.items || [])) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file) pasted.push(file);
    }
    if (!pasted.length && clip.files && clip.files.length) pasted.push(...Array.from(clip.files));
    if (!pasted.length) return;
    e.preventDefault();
    const normalized = pasted.map(raw => {
      const name = chatPasteFileName(raw);
      if (raw.name === name) return raw;
      return new File([raw], name, { type: raw.type || 'application/octet-stream', lastModified: raw.lastModified });
    });
    if (addChatFiles(normalized)) showToast(normalized.length === 1 ? 'Файл прикреплён' : `Файлов прикреплено: ${normalized.length}`);
  });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (document.body.classList.contains('chat-nav-open')) { chatSetNavOpen(false); return; }
    if (chatVoiceRec) { stopChatVoice(true); return; }
    if (editModal && editModal.classList.contains('open')) { closeChatEditModal(); return; }
    if (chatReplyTo) { clearChatReply(); return; }
    if (userModal && userModal.classList.contains('open')) { closeChatUserModal(); return; }
    if (imgModal && imgModal.classList.contains('open')) { imgModal.classList.remove('open'); return; }
    if (newModal && newModal.classList.contains('open')) newModal.classList.remove('open');
  });

  if (imgModal) {
    imgModal.addEventListener('click', e => e.currentTarget.classList.remove('open'));
  }

  if (newBtn) newBtn.hidden = false;
  const side = document.getElementById('chatSide');
  const layout = document.getElementById('chatLayout');
  if (side) side.hidden = false;
  if (layout) layout.classList.remove('chat-layout-solo');
  const emptySub = document.querySelector('#chatEmpty .chat-empty-sub');
  if (emptySub && !isAdmin()) emptySub.textContent = 'Выберите диалог или начните новый — можно писать любому пользователю';
  const mobileMq = window.matchMedia('(max-width: 900px)');
  const syncChatViewport = () => {
    if (mobileMq.matches) document.documentElement.classList.remove('sidebar-collapsed');
    else chatSetNavOpen(false);
  };
  if (mobileMq.addEventListener) mobileMq.addEventListener('change', syncChatViewport);
  syncChatViewport();

  loadChatThreads().then(async ok => {
    if (!ok) {
      renderChatHeader();
      renderChatMessages();
      return;
    }
    if (!isAdmin()) {
      const id = chatThreads[0] ? chatThreads[0].id : await ensureOwnThread();
      if (id) selectChatThread(id);
      else {
        chatSetMobileOpen(false);
        renderChatHeader();
      }
    } else if (chatIsMobile()) {
      chatActiveId = 0;
      chatSetMobileOpen(false);
      renderChatHeader();
      renderChatMessages();
    } else if (chatThreads[0]) {
      selectChatThread(chatThreads[0].id);
    } else {
      renderChatHeader();
      renderChatMessages();
    }
  });
}

(async function () {
  if (!(await checkAuth())) return;
  buildSidebar(document.body.dataset.page);
  const status = document.getElementById('authStatus');
  if (status) {
    status.textContent = '';
    status.classList.add('loaded');
  }
  initChatPage();
})();

