const STT_TIMEOUT_MS = Math.max(5000, Number(process.env.STT_TIMEOUT_MS) || 600000);
const STT_LANGUAGE = String(process.env.STT_LANGUAGE || 'ru').trim();

function sttUrl() {
  return String(process.env.STT_URL || '').trim().replace(/\/+$/, '');
}

function sttConfigured() {
  return !!sttUrl();
}

function sttError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

async function transcribeAudio(buffer, opts = {}) {
  const base = sttUrl();
  if (!base) throw sttError('Сервис распознавания речи не настроен', 503);
  if (!buffer || !buffer.length) throw sttError('Пустой аудиофайл', 400);
  const filename = String(opts.filename || 'voice.webm');
  const mime = String(opts.mime || 'audio/webm');
  const language = String(opts.language || STT_LANGUAGE || '').trim();
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mime }), filename);
  if (language) form.append('language', language);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), STT_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/transcribe`, { method: 'POST', body: form, signal: ctrl.signal });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (data && (data.error || data.detail)) || `Сервис распознавания вернул ${res.status}`;
      throw sttError(String(detail).slice(0, 500), res.status === 503 ? 503 : 502);
    }
    return {
      text: String((data && data.text) || '').trim(),
      language: String((data && data.language) || ''),
      duration: Number(data && data.duration) || 0,
    };
  } catch (err) {
    if (err && err.status) throw err;
    if (err && err.name === 'AbortError') throw sttError('Расшифровка заняла слишком много времени', 504);
    throw sttError('Сервис распознавания недоступен', 503);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { STT_TIMEOUT_MS, STT_LANGUAGE, sttUrl, sttConfigured, transcribeAudio };
