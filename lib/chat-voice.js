const VOICE_MAX_MS = 5 * 60 * 1000;
const VOICE_MAX_BYTES = 6 * 1024 * 1024;
const VOICE_WAVE_MAX = 200;
const VOICE_TRANSCRIPT_MAX = 5000;

const VOICE_EXT = new Set([
  '.weba', '.ogg', '.oga', '.opus', '.m4a', '.mp3', '.wav', '.aac', '.flac',
]);

const VOICE_MIME = {
  '.weba': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
};

const VOICE_PUBLIC_BLOCKED = new Set(['.weba', '.ogg', '.oga', '.opus', '.m4a', '.aac', '.flac']);

function voiceExt(name) {
  const m = /\.[^.\\/]+$/.exec(String(name || ''));
  return m ? m[0].toLowerCase() : '';
}

function isVoiceExt(name) {
  return VOICE_EXT.has(voiceExt(name));
}

function voiceMime(name) {
  return VOICE_MIME[voiceExt(name)] || 'audio/webm';
}

function parseVoiceFlag(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'voice' || v === 'yes';
}

function normalizeVoiceDuration(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(n, VOICE_MAX_MS);
}

function normalizeVoiceWaveform(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return null;
    try { list = JSON.parse(s); } catch { return null; }
  }
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const v of list) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) continue;
    out.push(Math.min(100, Math.max(0, n)));
    if (out.length >= VOICE_WAVE_MAX) break;
  }
  return out.length ? out : null;
}

function normalizeVoiceTranscript(raw) {
  const text = String(raw ?? '').replace(/\r\n/g, '\n').trim();
  return text ? text.slice(0, VOICE_TRANSCRIPT_MAX) : '';
}

function voicePreviewText() {
  return 'Голосовое сообщение';
}

module.exports = {
  VOICE_MAX_MS,
  VOICE_MAX_BYTES,
  VOICE_WAVE_MAX,
  VOICE_TRANSCRIPT_MAX,
  VOICE_EXT,
  VOICE_MIME,
  VOICE_PUBLIC_BLOCKED,
  voiceExt,
  isVoiceExt,
  voiceMime,
  parseVoiceFlag,
  normalizeVoiceDuration,
  normalizeVoiceWaveform,
  normalizeVoiceTranscript,
  voicePreviewText,
};
