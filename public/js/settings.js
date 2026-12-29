const DIRTY_FIELDS = ['systemName', 'timezone', 'timeFormat', 'calWeekStart', 'calDayStart', 'calDayEnd', 'spamInterval', 'footerLeft', 'footerRight', 'aiPrompt', 'aiAutoCheck', 'lessonAiPrompt', 'lessonAiEnabled', 'notesAiEnabled', 'quizAiEnabled', 'shareShowMessage', 'shareShowDate', 'shareShowNames', 'shareShowPhotos', 'cookieNoticeText', 'photoResolution', 'photoQuality', 'photoEngine', 'camEnabled', 'screenFlashEnabled', 'screenFlashColor', 'photoAiFaceMode', 'photoAiFaceModel', 'photoAiDevicePref', 'trashPurgeDays', 'notifyEnabled', 'notifyRetentionDays', 'imgbbUrl', 'imgbbKey', 'chatSttModel', 'facesBrokenScanEnabled', 'facesBrokenScanInterval'];
const NOTIFY_IDS = [];
const SECTION_IDS = ['sec-system', 'sec-stack', 'sec-brand', 'sec-datetime', 'sec-calendar', 'sec-antispam', 'sec-share', 'sec-ai', 'sec-lesson-ai', 'sec-notes-ai', 'sec-quiz-ai', 'sec-achievements', 'sec-tls', 'sec-backup', 'sec-trash', 'sec-form', 'sec-notify', 'sec-photo', 'sec-photo-ai', 'sec-external-services', 'sec-stt', 'sec-bans', 'sec-face-broken'];
const SPAM_MAX = 10080;
const BAN_REASONS = {
  'honeypot': 'Антиспам-поле',
  'login-bruteforce': 'Подбор пароля входа',
  'share-password-bruteforce': 'Подбор пароля ссылки',
  'manual': 'Вручную',
};

let currentLogo = '';

let currentFavicon = '';
let faviconOriginal = '';
let currentSystemName = '';
let photoAiService = null;

function fillTimezoneOptions() {
  const sel = document.getElementById('timezone');
  if (!sel || sel.options.length) return;
  let zones = [];
  try { zones = Intl.supportedValuesOf('timeZone'); } catch { zones = []; }
  if (!zones.length) zones = [DateTime.tz || 'Europe/Moscow'];
  const browserTz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; } })();
  const current = sel.dataset.value || DateTime.tz;
  sel.innerHTML = zones.map(z => {
    const off = tzOffsetLabel(z);
    const label = off ? `${z} (UTC${off})` : z;
    return `<option value="${esc(z)}">${esc(label)}</option>`;
  }).join('');
  const extra = browserTz && !zones.includes(browserTz) ? [browserTz] : [];
  extra.forEach(z => { sel.insertAdjacentHTML('afterbegin', `<option value="${esc(z)}">${esc(z)}</option>`); });
  if (current) sel.value = current;
}

function tzOffsetLabel(tz) {
  try {
    const parts = new Intl.DateTimeFormat('ru-RU', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(new Date());
    const name = parts.find(p => p.type === 'timeZoneName');
    return name ? String(name.value).replace('GMT', '') : '';
  } catch { return ''; }
}

function previewTz() {
  const sel = document.getElementById('timezone');
  return sel && dtValidTz(sel.value) ? sel.value : DateTime.tz;
}

function previewHour12() {
  const el = document.getElementById('timeFormat');
  return !!el && el.value === '12h';
}

function renderTimePreview() {
  const box = document.getElementById('timePreview');
  if (!box) return;
  const tz = previewTz();
  const h12 = previewHour12();
  const now = new Date();
  const sample = new Date(now.getTime() + 3661 * 1000);
  box.innerHTML = `<span class="chip">Сейчас: ${esc(fmtIn(sample, tz, h12))}</span>`
    + `<span class="chip-sub">${esc(fmtIn(now, tz, h12))}</span>`
    + `<span class="chip-sub">Расписание 18:30 → ${esc(fmtHmIn('18:30:00', h12))}</span>`
    + `<span class="chip-sub">Отчёт за занятие 09:05 → ${esc(fmtHmIn('09:05:00', h12))}</span>`;
}

function fmtIn(date, tz, h12) {
  return new Intl.DateTimeFormat('ru-RU', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: h12 }).format(date);
}

function fmtHmIn(v, h12) {
  const saved = DateTime.hour12;
  DateTime.hour12 = h12;
  const out = fmtHmStr(v);
  DateTime.hour12 = saved;
  return out;
}

function renderLogoPreview() {
  const img = document.getElementById('logoPreviewImg');
  const fb = document.getElementById('logoPreviewFallback');
  const rm = document.getElementById('logoRemoveBtn');
  if (!img || !fb || !rm) return;
  const hasLogo = !!currentLogo;
  img.style.display = hasLogo ? 'block' : 'none';
  fb.style.display = hasLogo ? 'none' : '';
  if (hasLogo) img.src = currentLogo;
  rm.hidden = !hasLogo;
}

function renderFaviconPreview() {
  const img = document.getElementById('faviconPreviewImg');
  const fb = document.getElementById('faviconPreviewFallback');
  const rm = document.getElementById('faviconRemoveBtn');
  if (!img || !fb || !rm) return;
  const has = !!currentFavicon;
  img.style.display = has ? 'block' : 'none';
  fb.style.display = has ? 'none' : '';
  if (has) img.src = currentFavicon;
  rm.hidden = !has;
}

function fieldValue(el) {
  return el.type === 'checkbox' ? String(el.checked) : el.value;
}

function setBtnLoading(btn, on, spinnerClass) {
  if (on) {
    btn.dataset.label = btn.innerHTML;
    btn.disabled = true;
    const cls = spinnerClass || (btn.classList.contains('ghost') ? 'dark' : '');
    btn.innerHTML = `<span class="spinner ${cls}"></span> ${btn.dataset.loadingText || 'Обработка...'}`;
  } else {
    btn.disabled = false;
    btn.innerHTML = btn.dataset.label || btn.innerHTML;
  }
}

function showError(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show', 'error');
  clearTimeout(t._errTimer);
  t._errTimer = setTimeout(() => t.classList.remove('error'), 3400);
}

function showFieldError(id, msg) {
  const el = document.getElementById(id);
  const err = document.getElementById(`${id}Error`);
  if (el) el.classList.add('invalid');
  if (err) { err.textContent = msg; err.hidden = false; }
}

function clearFieldError(id) {
  const el = document.getElementById(id);
  const err = document.getElementById(`${id}Error`);
  if (el) el.classList.remove('invalid');
  if (err) err.hidden = true;
}

function plural(n, one, few, many) {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return one;
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
  return many;
}

function humanizeMinutes(min) {
  const n = Number(min);
  if (!Number.isFinite(n) || n < 1) return '';
  if (n === 1440) return 'сутки';
  if (n > 1440 && n % 1440 === 0) {
    const d = n / 1440;
    return `${d} ${plural(d, 'сутки', 'суток', 'суток')}`;
  }
  const h = Math.floor(n / 60);
  const m = n % 60;
  const parts = [];
  if (h) parts.push(`${h} ${plural(h, 'час', 'часа', 'часов')}`);
  if (m) parts.push(`${m} ${plural(m, 'минута', 'минуты', 'минут')}`);
  if (!parts.length) parts.push(`${n} ${plural(n, 'минута', 'минуты', 'минут')}`);
  return parts.join(' ');
}

function bindTimePreview() {
  ['timezone', 'timeFormat'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', renderTimePreview);
    el.addEventListener('input', renderTimePreview);
  });
}

function updateDirty() {
  const dirtyCount = DIRTY_FIELDS.filter(id => {
    const el = document.getElementById(id);
    return String(el.dataset.original ?? '') !== fieldValue(el);
  }).length;
  document.getElementById('saveBar').classList.toggle('show', dirtyCount > 0);
}

function bindDirty() {
  DIRTY_FIELDS.forEach(id => {
    const el = document.getElementById(id);
    el.addEventListener('input', updateDirty);
    el.addEventListener('change', updateDirty);
  });
}

function snapshotDirty() {
  DIRTY_FIELDS.forEach(id => {
    document.getElementById(id).dataset.original = fieldValue(document.getElementById(id));
  });
  updateDirty();
}

function revertChanges() {
  DIRTY_FIELDS.forEach(id => {
    const el = document.getElementById(id);
    const original = el.dataset.original ?? '';
    if (el.type === 'checkbox') el.checked = original === 'true';
    else el.value = original;
  });
  currentLogo = logoOriginal;
  renderLogoPreview();
  currentFavicon = faviconOriginal;
  renderFaviconPreview();
  clearFieldError('spamInterval');
  updateSpamUi();
  renderTimePreview();
  updateDirty();
  showToast('Изменения отменены');
}

function initSectionNav() {
  const nav = document.getElementById('settingsNav');
  if (!nav) return;
  const links = [...nav.querySelectorAll('a')];
  const smooth = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  let ticking = false;
  const setActive = () => {
    ticking = false;
    let current = SECTION_IDS[0];
    for (const id of SECTION_IDS) {
      const el = document.getElementById(id);
      if (el && el.getBoundingClientRect().top <= 170) current = id;
    }
    links.forEach(a => a.classList.toggle('active', a.getAttribute('href') === `#${current}`));
  };
  window.addEventListener('scroll', () => {
    if (!ticking) { ticking = true; requestAnimationFrame(setActive); }
  }, { passive: true });
  setActive();
  nav.addEventListener('click', e => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    const target = document.getElementById(a.getAttribute('href').slice(1));
    if (target) target.scrollIntoView({ behavior: smooth, block: 'start' });
    history.replaceState(null, '', a.getAttribute('href'));
  });
}

async function renderNotifyTypes(s) {
  const el = document.getElementById('notifyTypes');
  if (!el) return;
  const enabledEl = document.getElementById('notifyEnabled');
  if (enabledEl) enabledEl.checked = s.notify_enabled !== 'false';
  const retentionEl = document.getElementById('notifyRetentionDays');
  if (retentionEl) retentionEl.value = s.notify_retention_days !== undefined && s.notify_retention_days !== '' ? s.notify_retention_days : '30';
  NOTIFY_IDS.length = 0;
  let types = [];
  try {
    const res = await fetch(`${API}/api/notifications/meta`, { headers: hdr() });
    if (res.ok) types = (await res.json()).types || [];
  } catch {}
  if (!types.length) {
    el.innerHTML = '<span class="hint">Не удалось загрузить список событий</span>';
    return;
  }
  el.innerHTML = types.map(t => {
    NOTIFY_IDS.push(t.key);
    if (!DIRTY_FIELDS.includes(t.key)) DIRTY_FIELDS.push(t.key);
    const raw = s[t.key];
    const value = raw !== undefined && raw !== '' ? raw : (t.default_enabled ? 'true' : 'false');
    const badge = t.admin_only ? '<span class="notify-type-badge">только админ</span>' : '';
    return `<label class="toggle">
      <input type="checkbox" id="${esc(t.key)}" ${value !== 'false' ? 'checked' : ''}>
      <span class="toggle-track"><span class="toggle-thumb"></span></span>
      <span class="toggle-text"><b>${esc(t.label)}${badge}</b><small>${esc(t.hint || '')}</small></span>
    </label>`;
  }).join('');
  renderIcons();
}

async function loadSettings() {
  fillTimezoneOptions();
  const [sRes, stRes] = await Promise.all([
    fetch(`${API}/api/settings`, { headers: hdr() }),
    fetch(`${API}/api/stats`, { headers: hdr() }),
  ]);
  if (!sRes.ok) { showError('Не удалось загрузить настройки'); return; }
  const s = await sRes.json();
  document.getElementById('systemName').value = s.system_name !== undefined ? s.system_name : 'WhatIDo';
  currentSystemName = s.system_name || 'WhatIDo';
  currentLogo = s.system_logo || '';
  logoOriginal = currentLogo;
  renderLogoPreview();
  currentFavicon = s.system_favicon || '';
  faviconOriginal = currentFavicon;
  renderFaviconPreview();
  if (s.spam_interval_min !== undefined) document.getElementById('spamInterval').value = s.spam_interval_min;
  document.getElementById('trashPurgeDays').value = s.trash_purge_days !== undefined ? s.trash_purge_days : '30';
  const tzSel = document.getElementById('timezone');
  const storedTz = String(s.timezone || '');
  tzSel.value = Array.from(tzSel.options).some(o => o.value === storedTz) ? storedTz : DateTime.tz;
  document.getElementById('timeFormat').value = ['24h', '12h'].includes(s.time_format) ? s.time_format : '24h';
  const calWeekStart = String(s.calendar_week_start ?? '');
  document.getElementById('calWeekStart').value = /^[0-6]$/.test(calWeekStart) ? calWeekStart : '1';
  const calTimeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  const calStart = String(s.calendar_day_start ?? '');
  const calEnd = String(s.calendar_day_end ?? '');
  document.getElementById('calDayStart').value = calTimeRe.test(calStart) ? calStart : '08:00';
  document.getElementById('calDayEnd').value = calTimeRe.test(calEnd) ? calEnd : '21:00';
  renderTimePreview();
  document.getElementById('footerLeft').value = s.footer_left || '';
  document.getElementById('footerRight').value = s.footer_right || '';
  document.getElementById('aiPrompt').value = s.ai_prompt || '';
  document.getElementById('aiAutoCheck').checked = s.ai_autocheck_enabled !== 'false';
  document.getElementById('lessonAiEnabled').checked = s.lesson_ai_enabled !== 'false';
  document.getElementById('lessonAiPrompt').value = s.lesson_ai_prompt || '';
  document.getElementById('notesAiEnabled').checked = s.notes_ai_enabled !== 'false';
  document.getElementById('quizAiEnabled').checked = s.quiz_ai_enabled !== 'false';
  const fe = document.getElementById('faceIdEnabled');
  const fsu = document.getElementById('faceScanOnUpload');
  const fth = document.getElementById('faceIdThreshold');
  if (fe) fe.checked = s.face_id_enabled === 'true';
  if (fsu) fsu.checked = s.face_scan_on_upload !== 'false';
  if (fth) fth.value = s.face_id_threshold || '0.6';
  document.getElementById('shareShowMessage').checked = s.share_show_student_message === 'true';
  document.getElementById('shareShowDate').checked = s.share_show_entry_date === 'true';
  document.getElementById('shareShowNames').checked = s.share_show_student_names !== 'false';
  document.getElementById('shareShowPhotos').checked = s.share_show_group_photos !== 'false';
  document.getElementById('cookieNoticeText').value = s.cookie_notice_text || '';
  const pr = document.getElementById('photoResolution');
  if (s.photo_capture_resolution) pr.value = s.photo_capture_resolution;
  if (!pr.value) pr.value = '640x480';
  document.getElementById('photoQuality').value = s.photo_capture_quality !== undefined && s.photo_capture_quality !== '' ? s.photo_capture_quality : '0.92';
  const pe = document.getElementById('photoEngine');
  pe.value = ['auto', 'server', 'client'].includes(s.photo_enhance_engine) ? s.photo_enhance_engine : 'auto';
  if (!pe.value) pe.value = 'auto';
  const afm = document.getElementById('photoAiFaceMode');
  afm.value = ['off', 'face', 'all'].includes(s.photo_ai_face_mode) ? s.photo_ai_face_mode : 'off';
  const afm2 = document.getElementById('photoAiFaceModel');
  afm2.value = ['gfpgan', 'codeformer'].includes(s.photo_ai_face_model) ? s.photo_ai_face_model : 'gfpgan';
  const adp = document.getElementById('photoAiDevicePref');
  adp.value = ['auto', 'cuda', 'cpu'].includes(s.photo_ai_device_pref) ? s.photo_ai_device_pref : 'auto';
  document.getElementById('camEnabled').checked = s.camera_enabled !== 'false';
  const sfe = document.getElementById('screenFlashEnabled');
  if (sfe) sfe.checked = s.screen_flash_enabled === 'true';
  const sfc = document.getElementById('screenFlashColor');
  if (sfc) sfc.value = /^#[0-9a-fA-F]{6}$/.test(String(s.screen_flash_color || '')) ? s.screen_flash_color : '#ffffff';
  document.getElementById('imgbbUrl').value = s.feedback_imgbb_url || '';
  document.getElementById('imgbbKey').value = s.feedback_imgbb_key || '';
  const sttSel = document.getElementById('chatSttModel');
  if (sttSel) sttSel.value = ['vosk', 'whisper', 'tinyasr'].includes(s.chat_stt_model) ? s.chat_stt_model : 'vosk';
  const fbe = document.getElementById('facesBrokenScanEnabled');
  const fbi = document.getElementById('facesBrokenScanInterval');
  if (fbe) fbe.checked = s.faces_broken_scan_enabled !== 'false';
  if (fbi) fbi.value = s.faces_broken_scan_interval || '6';
  await renderNotifyTypes(s);
  snapshotDirty();
  updateSpamUi();
  loadAiQueue();
  loadAiProfiles();
  renderStats(stRes);
  loadSystemInfo();
  loadPhotoAiStatus();
  loadFaceBrokenStatus();
  loadSttStatus();
}

async function renderStats(res) {
  const el = document.getElementById('dataStats');
  if (!el) return;
  if (!res || !res.ok) { el.innerHTML = '<span class="chip">Статистика недоступна</span>'; return; }
  const st = await res.json();
  el.innerHTML = `
    <span class="chip">Записей: <b>${st.entries}</b></span>
    <span class="chip">Учеников: <b>${st.students}</b></span>
    <span class="chip">Групп: <b>${st.groups}</b></span>
    <span class="chip">Сегодня: <b>${st.today}</b></span>
    ${st.trash ? `<span class="chip">В корзине: <b>${st.trash}</b> <a href="trash.html">→</a></span>` : ''}
  `;
}

async function refreshStats() {
  const el = document.getElementById('dataStats');
  if (!el) return;
  el.innerHTML = '<span class="chip">Обновление…</span>';
  try {
    await renderStats(await fetch(`${API}/api/stats`, { headers: hdr() }));
  } catch {
    el.innerHTML = '<span class="chip">Ошибка сети</span>';
  }
}

async function loadSystemInfo(btn) {
  const el = document.getElementById('systemInfo');
  if (!el) return;
  if (btn) btn.classList.add('spinning');
  try {
    const res = await fetch(`${API}/api/system-info`, { headers: hdr() });
    if (res.ok) {
      const data = await res.json();
      renderSystemInfo(data);
      renderStackInfo(data.stack);
      renderTlsInfo(data.stack && data.stack.tls);
      const stamp = 'обновлено ' + fmtTimeOnly(new Date());
      const live = document.getElementById('systemLive');
      if (live) live.textContent = stamp;
      const stackLive = document.getElementById('stackLive');
      if (stackLive) stackLive.textContent = stamp;
      return;
    }
    el.innerHTML = '<div class="sys-card err">Ошибка загрузки</div>';
    const st = document.getElementById('stackInfo');
    if (st) st.innerHTML = '<div class="sys-card err">Ошибка загрузки</div>';
    const tls = document.getElementById('tlsInfo');
    if (tls) tls.innerHTML = '<div class="sys-card err">Ошибка загрузки</div>';
  } catch {
    el.innerHTML = '<div class="sys-card err">Ошибка сети</div>';
    const st = document.getElementById('stackInfo');
    if (st) st.innerHTML = '<div class="sys-card err">Ошибка сети</div>';
    const tls = document.getElementById('tlsInfo');
    if (tls) tls.innerHTML = '<div class="sys-card err">Ошибка сети</div>';
  } finally {
    if (btn) btn.classList.remove('spinning');
  }
}

function renderSystemInfo(si) {
  const db = si.database || {};
  const photos = si.photos || {};
  const files = si.files || {};
  const uploads = si.uploads || {};
  const storage = si.storage || {};
  const disk = si.disk;

  let tablesHtml = '';
  if (db.tables && db.tables.length) {
    tablesHtml = '<details class="sys-details"><summary>Таблицы БД</summary><div class="sys-table-list">' +
      db.tables.map(t => `<div class="sys-table-row"><span>${esc(t.name)}</span><span>${esc(t.size)}</span></div>`).join('') +
      '</div></details>';
  }

  let diskHtml = '';
  if (disk) {
    const pct = disk.used_pct;
    const color = pct > 90 ? '#ef4444' : pct > 70 ? '#f59e0b' : '#16a34a';
    const cardCls = pct > 90 ? ' danger' : pct > 70 ? ' warn' : '';
    diskHtml = `
    <div class="sys-card${cardCls}">
      <div class="sys-title">Диск</div>
      <div class="sys-item"><span class="sys-label">Заполнено</span><span class="sys-value">${pct}%</span></div>
      <div class="sys-item"><span class="sys-label">Использовано</span><span class="sys-value">${esc(disk.used)} / ${esc(disk.total)}</span></div>
      <div class="sys-bar-wrap"><div class="sys-bar" style="width:${pct}%; background:${color}"></div></div>
      <div class="sys-meta">Свободно: ${esc(disk.free)} (${100 - pct}%)</div>
    </div>`;
  }

  document.getElementById('systemInfo').innerHTML = `
    <div class="sys-card">
      <div class="sys-title">База данных</div>
      <div class="sys-item"><span class="sys-label">Размер</span><span class="sys-value">${esc(db.size || '—')}</span></div>
      ${tablesHtml}
    </div>
    <div class="sys-card">
      <div class="sys-title">Фото</div>
      <div class="sys-item"><span class="sys-label">Фото групп</span><span class="sys-value">${photos.group_photos?.count || 0} · ${esc(photos.group_photos?.size || '0 B')}</span></div>
      <div class="sys-item"><span class="sys-label">Фото в записях</span><span class="sys-value">${photos.entry_photos?.count || 0} · ${esc(photos.entry_photos?.size || '0 B')}</span></div>
      <div class="sys-item"><span class="sys-label">Всего</span><span class="sys-value"><b>${photos.total_count || 0}</b> · <b>${esc(photos.total_size || '0 B')}</b></span></div>
    </div>
    <div class="sys-card">
      <div class="sys-title">Файлы</div>
      <div class="sys-item"><span class="sys-label">Проектные файлы</span><span class="sys-value">${files.project_files?.count || 0}</span></div>
    </div>
    <div class="sys-card">
      <div class="sys-title">Загрузки</div>
      <div class="sys-item"><span class="sys-label">Файлов</span><span class="sys-value">${uploads.count || 0}</span></div>
      <div class="sys-item"><span class="sys-label">Размер</span><span class="sys-value">${esc(uploads.size || '0 B')}</span></div>
    </div>
    <div class="sys-card">
      <div class="sys-title">Хранилище</div>
      <div class="sys-item"><span class="sys-label">Драйвер</span><span class="sys-value">${storage.driver === 's3' ? 'S3' : 'Локальное'}</span></div>
      ${storage.bucket ? `<div class="sys-item"><span class="sys-label">Бакет</span><span class="sys-value">${esc(storage.bucket)}${storage.prefix ? '/' + esc(storage.prefix) : ''}</span></div>` : ''}
      <div class="sys-item"><span class="sys-label">Объектов</span><span class="sys-value">${storage.count || 0}</span></div>
      <div class="sys-item"><span class="sys-label">Размер</span><span class="sys-value">${esc(storage.size || '0 B')}</span></div>
    </div>
    ${diskHtml || '<div class="sys-card"><div class="sys-title">Диск</div><div class="sys-meta">Недоступно</div></div>'}
  `;
}

function fmtDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (!s) return '—';
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d} ${plural(d, 'день', 'дня', 'дней')} ${h} ${plural(h, 'час', 'часа', 'часов')}`;
  if (h) return `${h} ${plural(h, 'час', 'часа', 'часов')} ${m} ${plural(m, 'минута', 'минуты', 'минут')}`;
  if (m) return `${m} ${plural(m, 'минута', 'минуты', 'минут')}`;
  return `${s} ${plural(s, 'секунда', 'секунды', 'секунд')}`;
}

function stackState(cls, text) {
  return `<span class="sys-inline"><span class="worker-dot ${cls}"></span>${esc(text)}</span>`;
}

function stackBar(pct, color) {
  const p = Math.min(100, Math.max(0, Math.round(pct || 0)));
  return `<div class="sys-bar-wrap"><div class="sys-bar" style="width:${p}%; background:${color}"></div></div>`;
}

function stackRow(label, value) {
  if (value === null || value === undefined || value === '') return '';
  return `<div class="sys-item"><span class="sys-label">${esc(label)}</span><span class="sys-value">${value}</span></div>`;
}

function photoAiDeviceMismatch(pref, device) {
  const d = String(device || '');
  if (pref === 'cuda') return !d.startsWith('cuda');
  if (pref === 'cpu') return d !== 'cpu';
  return false;
}

function renderPhotoAiStatus() {
  const el = document.getElementById('photoAiStatus');
  if (!el) return;
  const svc = photoAiService;
  if (!svc) { el.innerHTML = '<span class="hint">Статус фото-ИИ недоступен</span>'; return; }
  const pref = document.getElementById('photoAiDevicePref').value;
  const device = svc.device || '—';
  const mismatch = photoAiDeviceMismatch(pref, svc.device);
  const color = svc.reachable === false ? '#ef4444' : mismatch ? '#f59e0b' : '#16a34a';
  const chips = [];
  chips.push(`<span class="chip" style="color:${color}">фактическое: <b>${esc(device)}</b></span>`);
  if (svc.device_name) chips.push(`<span class="chip">${esc(String(svc.device_name))}</span>`);
  if (svc.vram_total_mb) chips.push(`<span class="chip">VRAM: <b>${esc(String(svc.vram_free_mb ?? '—'))}</b> свободно из ${esc(String(svc.vram_total_mb))} МБ</span>`);
  chips.push(`<span class="chip">Модели: <b>${esc((svc.models || []).join(', ') || '—')}</b></span>`);
  chips.push(`<span class="chip">Модели лиц: <b>${esc((svc.face_models || []).join(', ') || '—')}</b></span>`);
  if (svc.loaded && svc.loaded.length) chips.push(`<span class="chip">Загружено: <b>${esc(svc.loaded.join(', '))}</b></span>`);
  if (!svc.configured) chips.push('<span class="chip" style="color:#ef4444">PHOTO_AI_URL не настроен — ИИ-фото отключено</span>');
  else if (svc.reachable === false) chips.push(`<span class="chip" style="color:#ef4444">сервис недоступен${svc.error ? `: ${esc(String(svc.error))}` : ''}</span>`);
  else if (svc.ready === false) chips.push('<span class="chip" style="color:#f59e0b">модели загружаются</span>');
  if (mismatch) chips.push('<span class="chip" style="color:#f59e0b">желаемое устройство не совпадает с фактическим — задаётся переменной PHOTO_AI_DEVICE в контейнере</span>');
  el.innerHTML = chips.join('');
}

async function loadPhotoAiStatus(btn) {
  const el = document.getElementById('photoAiStatus');
  if (!el) return;
  if (btn) btn.classList.add('spinning');
  try {
    const res = await fetch(`${API}/api/photo-jobs/status?recent_limit=1`, { headers: hdr() });
    if (!res.ok) throw new Error('status');
    photoAiService = (await res.json()).service || null;
    renderPhotoAiStatus();
  } catch {
    el.innerHTML = '<span class="hint">Не удалось загрузить статус фото-ИИ</span>';
  } finally {
    if (btn) btn.classList.remove('spinning');
  }
}

function renderStackInfo(stack) {
  const el = document.getElementById('stackInfo');
  if (!el) return;
  if (!stack) {
    el.innerHTML = '<div class="sys-card err">Стек недоступен</div>';
    return;
  }
  const app = stack.app || {};
  const rt = stack.runtime || {};
  const db = stack.database || {};
  const cache = stack.cache || {};
  const st = stack.storage || {};
  const deps = stack.deps || {};
  const load = Array.isArray(rt.cpu_load) ? rt.cpu_load : [];
  const cpus = rt.cpus || 0;

  let memPct = 0;
  if (rt.mem_total_bytes) memPct = Math.round(((rt.mem_total_bytes - (rt.mem_free_bytes || 0)) / rt.mem_total_bytes) * 100);
  const memColor = memPct > 90 ? '#ef4444' : memPct > 70 ? '#f59e0b' : '#16a34a';

  const loadPct = cpus && load[0] ? Math.min(100, (load[0] / cpus) * 100) : 0;
  const loadColor = loadPct > 90 ? '#ef4444' : loadPct > 60 ? '#f59e0b' : '#16a34a';

  const depsList = Object.entries(deps).filter(([, v]) => v);
  const depsHtml = depsList.length
    ? '<details class="sys-details"><summary>Библиотеки</summary><div class="sys-table-list">' +
      depsList.map(([name, v]) => `<div class="sys-table-row"><span>${esc(name)}</span><span>${esc(v)}</span></div>`).join('') +
      '</div></details>'
    : '';

  const appTitle = [currentSystemName || app.name, app.version].filter(Boolean).join(' ');
  const build = app.commit
    ? `${esc(appTitle)} · <span title="${esc(app.commit_date || '')}">${esc(app.commit)}</span>`
    : esc(appTitle);

  const cacheState = cache.driver === 'redis' && cache.ready
    ? stackState('on', 'подключён')
    : cache.enabled
      ? stackState('err', 'нет связи — в памяти')
      : stackState('warn', 'отключён — в памяти');

  const cacheTitle = cache.driver === 'redis'
    ? `Redis${cache.version ? ' ' + cache.version : ''}`
    : 'In-memory';

  const s3 = st.driver === 's3';
  const where = s3
    ? stackRow('Бакет', esc(`${st.bucket || '—'}${st.region ? ` · ${st.region}` : ''}`))
    : stackRow('Каталог', esc(st.dir || '—'));

  const ai = stack.photo_ai || {};
  const aiState = !ai.configured
    ? stackState('warn', 'не настроен')
    : ai.reachable
      ? stackState(ai.ready === false ? 'warn' : 'on', ai.ready === false ? 'модели грузятся' : 'отвечает')
      : stackState('err', 'нет связи');
  const aiVram = ai.vram_total_mb
    ? `${ai.vram_free_mb ?? '—'} свободно из ${ai.vram_total_mb} МБ`
    : null;

  el.innerHTML = `
    <div class="sys-card">
      <div class="sys-title">Приложение</div>
      ${stackRow('Версия', build)}
      ${stackRow('Node.js', esc(app.node || '—'))}
      ${stackRow('Процесс', esc(`PID ${app.pid} · ${app.rss || '—'}`))}
      ${stackRow('Аптайм', esc(fmtDuration(app.uptime_s)))}
      <div class="sys-meta">Куча: ${esc(app.heap_used || '—')}${app.name ? ` · пакет ${esc(app.name)}` : ''}</div>
      ${depsHtml}
    </div>

    <div class="sys-card${memPct > 90 ? ' danger' : memPct > 70 ? ' warn' : ''}">
      <div class="sys-title">Сервер</div>
      ${stackRow('ОС', esc(rt.os || '—'))}
      ${stackRow('Ядро', esc(rt.kernel || '—'))}
      ${stackRow('Архитектура', esc(`${rt.arch || '—'} · ${cpus || '—'} ядер`))}
      ${rt.cpu_model ? `<div class="sys-meta">${esc(rt.cpu_model)}</div>` : ''}
      ${stackRow('Загрузка', esc(load.length ? load.map(v => v.toFixed(2)).join(' / ') : '—'))}
      ${load.length ? stackBar(loadPct, loadColor) : ''}
      ${stackRow('Память', esc(`${rt.mem_free || '—'} свободно из ${rt.mem_total || '—'}`))}
      ${stackBar(memPct, memColor)}
      ${stackRow('Аптайм', esc(fmtDuration(rt.uptime_s)))}
      ${stackRow('Среда', rt.container ? esc(rt.container) : esc('без контейнера'))}
    </div>

    <div class="sys-card">
      <div class="sys-title">База данных</div>
      ${stackRow('Состояние', db.version ? stackState('on', 'отвечает') : stackState('err', 'нет связи'))}
      ${stackRow('Движок', esc(`${db.engine || 'PostgreSQL'}${db.version ? ' ' + db.version : ''}`))}
      ${stackRow('Адрес', esc(db.host || '—'))}
      ${stackRow('Соединения', esc(`${db.pool_idle ?? 0} свободно из ${db.pool_total ?? 0}${db.pool_waiting ? ` · в очереди ${db.pool_waiting}` : ''}`))}
    </div>

    <div class="sys-card">
      <div class="sys-title">Кэш</div>
      ${stackRow('Состояние', cacheState)}
      ${stackRow('Движок', esc(cacheTitle))}
      ${stackRow('Адрес', esc(cache.host || '—'))}
      ${stackRow('Ключей', esc(cache.keys === null || cache.keys === undefined ? '—' : String(cache.keys)))}
      ${stackRow('Память', esc(cache.used_memory || '—'))}
      ${stackRow('Попадания / промахи', esc(`${cache.hits ?? 0} / ${cache.misses ?? 0}`))}
      ${cache.fallback_ops ? stackRow('Операций в памяти', esc(String(cache.fallback_ops))) : ''}
      ${stackRow('Аптайм', esc(fmtDuration(cache.uptime_s)))}
    </div>

    <div class="sys-card">
      <div class="sys-title">Хранилище</div>
      ${stackRow('Состояние', stackState('on', s3 ? 'S3-совместимое' : 'локальные файлы'))}
      ${stackRow('Драйвер', esc(s3 ? 's3' : 'local'))}
      ${s3 && st.endpoint ? stackRow('Адрес', esc(st.endpoint)) : ''}
      ${where}
      ${stackRow('Локальный кеш', s3 ? esc(st.local_fallback ? 'включён' : 'выключен') : esc('—'))}
      ${s3 ? stackRow('Локальные копии', esc(st.keep_local ? 'хранятся' : 'удаляются')) : ''}
    </div>

    <div class="sys-card">
      <div class="sys-title">Фото-ИИ</div>
      ${stackRow('Состояние', aiState)}
      ${stackRow('Движок', esc(ai.engine || 'Real-ESRGAN + GFPGAN'))}
      ${stackRow('Адрес', esc(ai.host || '—'))}
      ${stackRow('Устройство', esc(`${ai.device || '—'}${ai.device_name ? ` · ${ai.device_name}` : ''}`))}
      ${ai.half === null || ai.half === undefined ? '' : stackRow('Режим', esc(ai.half ? 'fp16 (half)' : 'fp32'))}
      ${aiVram ? stackRow('VRAM', esc(aiVram)) : ''}
      ${stackRow('Модели', esc((ai.models || []).join(', ') || '—'))}
      ${stackRow('Модели лиц', esc((ai.face_models || []).join(', ') || '—'))}
      ${stackRow('Загружено', esc((ai.loaded || []).join(', ') || '—'))}
      ${ai.error ? `<div class="sys-meta" style="color:#ef4444">${esc(String(ai.error))}</div>` : ''}
    </div>
  `;
}

async function loadAiProfiles() {
  const listEl = document.getElementById('aiProfilesList');
  const select = document.getElementById('aiActiveProfile');
  if (!listEl) return;
  try {
    const res = await fetch(`${API}/api/ai/profiles`, { headers: hdr() });
    if (!res.ok) { listEl.innerHTML = '<span class="chip">Не удалось загрузить профили</span>'; return; }
    const data = await res.json();
    const profiles = data.profiles || [];
    if (select) {
      select.innerHTML = `<option value="native">Нативная — ${esc(data.native.model)}</option>` +
        profiles.map(p => `<option value="${esc(p.id)}">${esc(p.name)} — ${esc(p.model)}</option>`).join('');
      select.value = data.active;
    }
    const items = [{ id: 'native', name: 'Нативная (llama.cpp в Docker)', base_url: data.native.base_url, model: data.native.model, native: true }].concat(profiles);
    listEl.innerHTML = items.map(p => `
      <div class="ai-profile-item${data.active === p.id ? ' active' : ''}">
        <div class="pi-info">
          <div class="pi-name">${esc(p.name)}${data.active === p.id ? ' <span class="pi-badge">по умолчанию</span>' : ''}</div>
          <div class="pi-meta">${esc(p.model)} · ${esc(p.base_url)}${p.max_tokens ? ` · max_tokens: ${esc(p.max_tokens)}` : ''}</div>
        </div>
        <div class="pi-actions">
          ${p.native ? '' : `<button type="button" class="pi-btn" data-edit-profile="${esc(p.id)}">Изменить</button>`}
          ${p.native ? '' : `<button type="button" class="pi-btn danger" data-del-profile="${esc(p.id)}" data-del-name="${esc(p.name)}">Удалить</button>`}
        </div>
      </div>
    `).join('');
  } catch { listEl.innerHTML = '<span class="chip">Ошибка загрузки</span>'; }
}

let aiProfileEditingId = null;

function openAiProfileForm(profile) {
  aiProfileEditingId = profile ? profile.id : null;
  document.getElementById('aiProfileModalTitle').textContent = profile ? 'Изменить профиль ИИ' : 'Добавить профиль ИИ';
  document.getElementById('aiProfileModal').classList.add('open');
  document.getElementById('aiProfileName').value = profile ? profile.name : '';
  document.getElementById('aiProfileModel').value = profile ? profile.model : '';
  document.getElementById('aiProfileBaseUrl').value = profile ? profile.base_url : '';
  document.getElementById('aiProfileApiKey').value = profile ? (profile.api_key || '') : '';
  document.getElementById('aiProfileMaxTokens').value = profile && profile.max_tokens ? profile.max_tokens : '';
  document.getElementById('aiProfileTestStatus').textContent = '';
  document.getElementById('aiProfileName').focus();
}

function closeAiProfileForm() {
  aiProfileEditingId = null;
  document.getElementById('aiProfileModal').classList.remove('open');
}

function aiProfileFormData() {
  return {
    name: document.getElementById('aiProfileName').value,
    model: document.getElementById('aiProfileModel').value,
    base_url: document.getElementById('aiProfileBaseUrl').value,
    api_key: document.getElementById('aiProfileApiKey').value,
    max_tokens: document.getElementById('aiProfileMaxTokens').value.trim() === '' ? null : document.getElementById('aiProfileMaxTokens').value,
  };
}

async function loadAiQueue() {
  const el = document.getElementById('aiQueueInfo');
  if (!el) return;
  try {
    const res = await fetch(`${API}/api/ai/queue`, { headers: hdr() });
    if (!res.ok) { el.textContent = ''; return; }
    const q = await res.json();
    const c = q.counts || {};
    el.innerHTML = `
      <span class="chip">Автопроверка: <b>${q.enabled ? 'включена' : 'выключена'}</b></span>
      <span class="chip">Модель: <b>${esc(q.model || '—')}</b></span>
      <span class="chip">В очереди: <b>${c.pending || 0}</b></span>
      <span class="chip">Проверено: <b>${c.done || 0}</b></span>
      <span class="chip">Ошибок: <b>${c.error || 0}</b></span>
      <span class="chip">Пропущено: <b>${c.skipped || 0}</b></span>
      <a class="queue-link" href="worker.html">Монитор воркера →</a>`;
  } catch { el.textContent = ''; }
}

async function saveAiProfile() {
  const body = aiProfileFormData();
  const st = document.getElementById('aiProfileTestStatus');
  st.innerHTML = '<span class="spinner dark"></span> Сохранение...';
  const res = await fetch(aiProfileEditingId ? `${API}/api/ai/profiles/${aiProfileEditingId}` : `${API}/api/ai/profiles`, {
    method: aiProfileEditingId ? 'PUT' : 'POST',
    headers: hdrJson(),
    body: JSON.stringify(body),
  });
  if (res.ok) {
    st.textContent = '';
    showToast(aiProfileEditingId ? 'Профиль обновлён' : 'Профиль добавлен');
    closeAiProfileForm();
    loadAiProfiles();
  } else {
    const err = await res.json().catch(() => ({}));
    st.innerHTML = `<span class="fail">${esc(err.error || 'Ошибка сохранения')}</span>`;
  }
}

async function testAiProfile() {
  const st = document.getElementById('aiProfileTestStatus');
  st.textContent = 'Проверка…';
  const res = await fetch(`${API}/api/ai/profiles/test`, { method: 'POST', headers: hdrJson(), body: JSON.stringify(aiProfileFormData()) });
  const d = await res.json().catch(() => ({ ok: false, error: 'Ошибка' }));
  st.innerHTML = d.ok
    ? `<span class="ok">✓ Работает (${d.latency_ms} мс)${d.sample ? ` — «${esc(d.sample)}»` : ''}</span>`
    : `<span class="fail">✗ ${esc(d.error || 'Не удалось подключиться')}</span>`;
}

async function activateAiProfile(id) {
  const res = await fetch(`${API}/api/ai/profiles/activate`, { method: 'POST', headers: hdrJson(), body: JSON.stringify({ id }) });
  if (res.ok) {
    showToast('Модель по умолчанию обновлена');
    loadAiProfiles();
    loadAiQueue();
  } else {
    const err = await res.json().catch(() => ({}));
    showError(err.error || 'Ошибка');
  }
}

async function deleteAiProfile(id, name, btn) {
  if (btn && !btn.dataset.confirming) {
    btn.dataset.confirming = '1';
    btn.classList.add('confirming');
    btn.textContent = 'Точно?';
    setTimeout(() => {
      if (btn.isConnected) {
        delete btn.dataset.confirming;
        btn.classList.remove('confirming');
        btn.textContent = 'Удалить';
      }
    }, 3000);
    return;
  }
  const res = await fetch(`${API}/api/ai/profiles/${id}`, { method: 'DELETE', headers: hdr() });
  if (res.ok) {
    showToast('Профиль удалён');
    loadAiProfiles();
  } else {
    const err = await res.json().catch(() => ({}));
    showError(err.error || 'Ошибка удаления');
  }
}

const spamInput = document.getElementById('spamInterval');

function updateSpamUi() {
  const raw = spamInput.value;
  const n = Math.round(Number(raw));
  const valid = raw !== '' && Number.isFinite(n) && n >= 1;
  const hint = document.getElementById('spamIntervalHint');
  if (hint) hint.textContent = valid ? `Следующая отправка будет доступна через ${humanizeMinutes(n)}` : 'Минимальное значение — 1 минута';
  document.querySelectorAll('#spamPresets .preset-btn').forEach(b => b.classList.toggle('active', valid && Number(b.dataset.min) === n));
}

function clampSpam(v) {
  let n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 1) n = 1;
  if (n > SPAM_MAX) n = SPAM_MAX;
  return n;
}

spamInput.addEventListener('change', () => {
  const n = Math.round(Number(spamInput.value));
  if (spamInput.value === '' || !Number.isFinite(n) || n < 1) {
    spamInput.value = clampSpam(spamInput.dataset.original ?? 30);
    updateDirty();
  }
  updateSpamUi();
});
spamInput.addEventListener('input', updateSpamUi);

document.getElementById('spamPresets').addEventListener('click', e => {
  const btn = e.target.closest('[data-min]');
  if (!btn) return;
  spamInput.value = btn.dataset.min;
  spamInput.dispatchEvent(new Event('input', { bubbles: true }));
  spamInput.dispatchEvent(new Event('change', { bubbles: true }));
});

document.getElementById('aiProfileAddBtn').addEventListener('click', () => openAiProfileForm(null));
document.getElementById('aiProfileSaveBtn').addEventListener('click', saveAiProfile);
document.getElementById('aiProfileTestBtn').addEventListener('click', testAiProfile);
document.getElementById('aiProfileCancelBtn').addEventListener('click', closeAiProfileForm);
document.getElementById('aiProfileModal').addEventListener('click', e => { if (e.target === e.currentTarget) closeAiProfileForm(); });
document.getElementById('aiActiveProfile').addEventListener('change', e => activateAiProfile(e.target.value));
document.getElementById('aiProfilesList').addEventListener('click', e => {
  const del = e.target.closest('[data-del-profile]');
  if (del) { deleteAiProfile(del.dataset.delProfile, del.dataset.delName, del); return; }
  const edit = e.target.closest('[data-edit-profile]');
  if (edit) {
    fetch(`${API}/api/ai/profiles`, { headers: hdr() })
      .then(r => r.json())
      .then(data => {
        const p = (data.profiles || []).find(x => x.id === edit.dataset.editProfile);
        if (p) openAiProfileForm(p);
      });
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (document.getElementById('faceBrokenCleanupModal')?.classList.contains('open')) closeFaceBrokenCleanupModal();
    else if (document.getElementById('bkCountsModal').classList.contains('open')) closeBackupCountsModal();
    else if (document.getElementById('aiProfileModal').classList.contains('open')) closeAiProfileForm();
  }
});

function notifySettingsPayload(retentionDays) {
  const out = {
    notify_enabled: document.getElementById('notifyEnabled').checked ? 'true' : 'false',
    notify_retention_days: String(retentionDays),
  };
  NOTIFY_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (el) out[id] = el.checked ? 'true' : 'false';
  });
  return out;
}

async function saveSettings() {
  const v = spamInput.value;
  const n = Number(v);
  if (v === '' || !Number.isFinite(n) || Math.round(n) < 1) {
    showFieldError('spamInterval', 'Укажите целое число минут (минимум 1)');
    spamInput.focus();
    showError('Проверьте поле «Интервал ожидания»');
    return;
  }
  clearFieldError('spamInterval');
  const trashValue = document.getElementById('trashPurgeDays').value;
  const trashDays = Math.round(Number(trashValue));
  if (trashValue === '' || !Number.isFinite(trashDays) || trashDays < 1 || trashDays > 365) {
    showError('Проверьте поле «Время до безвозвратного удаления» (от 1 до 365 дней)');
    return;
  }
  const notifyRetentionValue = document.getElementById('notifyRetentionDays').value;
  const notifyRetentionDays = Math.round(Number(notifyRetentionValue));
  if (notifyRetentionValue === '' || !Number.isFinite(notifyRetentionDays) || notifyRetentionDays < 1 || notifyRetentionDays > 365) {
    showError('Проверьте поле «Хранение уведомлений» (от 1 до 365 дней)');
    return;
  }
  const calStart = document.getElementById('calDayStart').value;
  const calEnd = document.getElementById('calDayEnd').value;
  const calTimeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!calTimeRe.test(calStart) || !calTimeRe.test(calEnd) || calStart >= calEnd) {
    showError('Проверьте время отображения календаря: начало должно быть раньше окончания');
    return;
  }
  const fbInterval = document.getElementById('facesBrokenScanInterval').value;
  const fbIntervalHours = Math.round(Number(fbInterval));
  if (fbInterval === '' || !Number.isFinite(fbIntervalHours) || fbIntervalHours < 1 || fbIntervalHours > 168) {
    showError('Проверьте поле «Интервал проверки битых ссылок» (от 1 до 168 часов)');
    return;
  }
  const btn = document.getElementById('saveBtn');
  btn.dataset.loadingText = 'Сохранение...';
  setBtnLoading(btn, true);
  try {
    const res = await fetch(`${API}/api/settings`, {
      method: 'PUT',
      headers: hdrJson(),
      body: JSON.stringify({ settings: {
        system_name: document.getElementById('systemName').value.trim(),
        timezone: document.getElementById('timezone').value,
        time_format: document.getElementById('timeFormat').value,
        calendar_week_start: document.getElementById('calWeekStart').value,
        calendar_day_start: calStart,
        calendar_day_end: calEnd,
        spam_interval_min: String(Math.round(Number(v))),
        footer_left: document.getElementById('footerLeft').value.trim(),
        footer_right: document.getElementById('footerRight').value.trim(),
        ai_prompt: document.getElementById('aiPrompt').value.trim(),
        ai_autocheck_enabled: document.getElementById('aiAutoCheck').checked ? 'true' : 'false',
        lesson_ai_enabled: document.getElementById('lessonAiEnabled').checked ? 'true' : 'false',
        lesson_ai_prompt: document.getElementById('lessonAiPrompt').value.trim(),
        notes_ai_enabled: document.getElementById('notesAiEnabled').checked ? 'true' : 'false',
        quiz_ai_enabled: document.getElementById('quizAiEnabled').checked ? 'true' : 'false',
        face_id_enabled: (document.getElementById('faceIdEnabled') || {}).checked ? 'true' : 'false',
        face_scan_on_upload: (document.getElementById('faceScanOnUpload') || {}).checked ? 'true' : 'false',
        face_id_threshold: String((document.getElementById('faceIdThreshold') || {}).value || '0.6').trim(),
        share_show_student_message: document.getElementById('shareShowMessage').checked ? 'true' : 'false',
        share_show_entry_date: document.getElementById('shareShowDate').checked ? 'true' : 'false',
        share_show_student_names: document.getElementById('shareShowNames').checked ? 'true' : 'false',
        share_show_group_photos: document.getElementById('shareShowPhotos').checked ? 'true' : 'false',
        cookie_notice_text: document.getElementById('cookieNoticeText').value.trim(),
        photo_capture_resolution: document.getElementById('photoResolution').value,
        photo_capture_quality: String(document.getElementById('photoQuality').value),
        photo_enhance_engine: document.getElementById('photoEngine').value,
        photo_ai_face_mode: document.getElementById('photoAiFaceMode').value,
        photo_ai_face_model: document.getElementById('photoAiFaceModel').value,
        photo_ai_device_pref: document.getElementById('photoAiDevicePref').value,
        camera_enabled: document.getElementById('camEnabled').checked ? 'true' : 'false',
        screen_flash_enabled: document.getElementById('screenFlashEnabled').checked ? 'true' : 'false',
        screen_flash_color: document.getElementById('screenFlashColor').value,
        trash_purge_days: String(trashDays),
        faces_broken_scan_enabled: (document.getElementById('facesBrokenScanEnabled') || {}).checked ? 'true' : 'false',
        faces_broken_scan_interval: String((document.getElementById('facesBrokenScanInterval') || {}).value || '6'),
        feedback_imgbb_url: document.getElementById('imgbbUrl').value.trim(),
        feedback_imgbb_key: document.getElementById('imgbbKey').value.trim(),
        chat_stt_model: document.getElementById('chatSttModel').value,
        ...notifySettingsPayload(notifyRetentionDays),
      } })
    });
    if (res.ok) {
      dtApply({ timezone: document.getElementById('timezone').value, time_format: document.getElementById('timeFormat').value });
      renderTimePreview();
      showToast('Настройки сохранены');
      logoOriginal = currentLogo;
      snapshotDirty();
      updateSpamUi();
    } else {
      const e = await res.json().catch(() => ({}));
      showError(e.error || 'Ошибка сохранения');
    }
  } catch {
    showError('Ошибка сети при сохранении');
  } finally {
    setBtnLoading(btn, false);
  }
}

function tlsCertCovers(host, san) {
  if (!host || !Array.isArray(san)) return false;
  const h = String(host).trim().toLowerCase();
  if (!h) return false;
  return san.some(s => s && s.value && String(s.value).trim().toLowerCase() === h);
}

function tlsNote(cls, html) {
  return `<div class="sys-inline" style="justify-content:flex-start;text-align:left;align-items:flex-start;gap:8px;line-height:1.45"><span class="worker-dot ${cls}" style="margin-top:6px"></span><span style="min-width:0">${html}</span></div>`;
}

function renderTlsInfo(tls) {
  const el = document.getElementById('tlsInfo');
  if (!el) return;
  if (!tls || !tls.cert_found) {
    el.innerHTML = `<div class="sys-card err">${esc((tls && tls.reason) || 'Сертификат не найден')}</div>`;
    return;
  }
  if (!tls.enabled) {
    el.innerHTML = `<div class="sys-card err">${esc(tls.reason || 'Не удалось прочитать сертификат')}</div>`;
    return;
  }

  const days = tls.days_left;
  const daysCls = days == null ? 'warn' : days <= 0 ? 'err' : days <= 30 ? 'warn' : 'on';
  const daysTxt = days == null ? 'срок неизвестен' : days <= 0 ? 'срок истёк' : `осталось ${days} дн.`;

  const root = tls.root_ca && tls.root_ca.fingerprint_sha256 ? tls.root_ca : null;
  const rootDays = root ? root.days_left : null;
  const rootDaysCls = rootDays == null ? 'warn' : rootDays <= 0 ? 'err' : rootDays <= 30 ? 'warn' : 'on';
  const rootDaysTxt = rootDays == null ? 'срок неизвестен' : rootDays <= 0 ? 'срок истёк' : `осталось ${rootDays} дн.`;

  const sanList = Array.isArray(tls.san) ? tls.san : [];
  const shown = sanList.slice(0, 14);
  const chips = shown.length
    ? shown.map(s => `<span class="chip">${esc(s.type)}:${esc(s.value)}</span>`).join('')
    : '<span class="chip">нет</span>';
  const sanTail = sanList.length > shown.length
    ? `<span class="hint">и ещё ${sanList.length - shown.length} — полный список в серверном сертификате</span>`
    : '';

  const here = location.hostname;
  const port = location.port || (location.protocol === 'https:' ? '443' : '80');
  const checkNote = location.protocol === 'https:'
    ? (tlsCertCovers(here, sanList)
      ? tlsNote('on', `<b>${esc(here)}</b> — адрес покрыт сертификатом, предупреждения не будет`)
      : tlsNote('err', `<b>${esc(here)}</b> не входит в сертификат — предупреждение останется даже после установки. Добавьте адрес в <code>CERT_HOSTNAMES</code> в <code>.env</code>, пересоздайте сертификат и скачайте архив заново`))
    : tlsNote('warn', `страница открыта по HTTP (<b>${esc(here)}:${esc(port)}</b>) — предупреждения нет, но данные идут без шифрования. Откройте <code>https://${esc(here)}:${esc(String(tls.https_port))}/</code>`);

  el.innerHTML = `
    <div class="sys-card">
      <div class="sys-title">Сертификат</div>
      ${stackRow('Тема', esc(tls.subject || '—'))}
      ${stackRow('Издатель', esc(tls.issuer || '—'))}
      ${stackRow('Тип', tls.self_signed ? stackState('warn', 'самоподписанный') : stackState('on', 'выдан удостоверяющим центром'))}
      ${stackRow('Действует до', `${esc(fmtDateFull(tls.valid_to_iso))} ${stackState(daysCls, daysTxt)}`)}
      ${stackRow('Порты', `HTTP ${esc(String(tls.http_port))} · HTTPS ${esc(String(tls.https_port))}`)}
      ${stackRow('Отпечаток', `<code title="${esc(tls.fingerprint_sha256 || '')}">${esc(String(tls.fingerprint_sha256 || '—').replace(/^.{16}(.{16}).*$/, '$1…'))}</code>`)}
    </div>
    ${root ? `
    <div class="sys-card">
      <div class="sys-title">Корневой CA для политик</div>
      ${stackRow('Тема', esc(root.subject || '—'))}
      ${stackRow('Действует до', `${esc(fmtDateFull(root.valid_to_iso))} ${stackState(rootDaysCls, rootDaysTxt)}`)}
      ${stackRow('Отпечаток', `<code title="${esc(root.fingerprint_sha256 || '')}">${esc(String(root.fingerprint_sha256 || '—').replace(/^.{16}(.{16}).*$/, '$1…'))}</code>`)}
      ${tlsNote('on', 'Этот сертификат добавляйте в «Доверенные корневые центры сертификации» или в GPO. Серверный сертификат в доверенные добавлять не нужно.')}
    </div>` : ''}
    <div class="sys-card">
      <div class="sys-title">Проверка</div>
      ${checkNote}
      ${tlsNote('warn', 'предупреждение может остаться в уже открытых вкладках — закройте их и перезапустите браузер')}
      <div style="margin-top:4px">
        <div class="sys-label" style="margin-bottom:6px">Адреса сертификата (${esc(String(tls.san_count))})</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">${chips}${sanTail}</div>
      </div>
    </div>`;
}

async function downloadTlsPackage() {
  const btn = document.getElementById('tlsPackageBtn');
  const st = document.getElementById('tlsStatus');
  btn.dataset.loadingText = 'Формирование...';
  setBtnLoading(btn, true);
  if (st) { st.classList.remove('err'); st.textContent = 'Собираю архив…'; }
  try {
    const res = await fetch(`${API}/api/setup/tls-package`, { headers: hdr() });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const msg = data.error || ('Ошибка ' + res.status);
      if (st) { st.classList.add('err'); st.textContent = msg; }
      showError(msg);
      return;
    }
    const blob = await res.blob();
    downloadBlob(blob, 'whatido-tls.zip');
    if (st) { st.classList.remove('err'); st.textContent = 'Архив сохранён. Распакуйте его и запустите install-cert.cmd от имени администратора.'; }
    showToast('Архив с сертификатом скачан');
  } catch (err) {
    if (st) { st.classList.add('err'); st.textContent = 'Не удалось скачать архив: ' + err.message; }
    showError('Ошибка сети при скачивании архива');
  } finally {
    setBtnLoading(btn, false);
  }
}

function formatBackupSize(b) {
  if (!b || b < 0) return '';
  if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' ГБ';
  return (b / 1048576).toFixed(1) + ' МБ';
}

async function downloadBackup() {
  const btn = document.getElementById('backupBtn');
  const st = document.getElementById('backupStatus');
  if (btn.disabled || btn.dataset.busyLock) return;
  btn.dataset.busyLock = '1';
  btn.dataset.loadingText = 'Заказ...';
  setBtnLoading(btn, true);
  if (st) { st.classList.remove('err'); st.textContent = 'Заказ формирования архива…'; }
  try {
    const res = await fetch(`${API}/api/backup`, { method: 'POST', headers: hdr() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (st) { st.classList.add('err'); st.textContent = 'Не удалось сформировать бэкап'; }
      showError('Ошибка формирования бэкапа: ' + (data.error || res.status));
      return;
    }
    if (st) {
      st.classList.remove('err');
      st.innerHTML = '<span class="spinner dark"></span> Архив формируется в фоне… Ссылка появится в списке ниже; страницу можно закрыть — в колокольчике придёт уведомление.';
    }
    showToast('Формирование бэкапа запущено');
    scheduleBackupTicketsPoll(1000);
  } catch (err) {
    if (st) { st.classList.add('err'); st.textContent = 'Не удалось сформировать бэкап: ' + err.message; }
    showError('Ошибка сети при формировании бэкапа');
  } finally {
    setBtnLoading(btn, false);
    delete btn.dataset.busyLock;
  }
}

let backupTicketsTimer = null;

function scheduleBackupTicketsPoll(delayMs) {
  clearTimeout(backupTicketsTimer);
  backupTicketsTimer = setTimeout(loadBackupTickets, delayMs);
}

function backupTicketStatus(t, now) {
  if (t.status === 'building') return 'формируется…';
  if (t.status === 'error') return 'ошибка' + (t.error ? `: ${t.error}` : '');
  if (!t.file_exists) return t.pinned ? 'зафиксирован · файл недоступен' : 'файл недоступен';
  if (t.pinned) return 'зафиксирован';
  const left = new Date(t.expires_at).getTime() - now;
  if (left <= 0) return 'истёк';
  const min = Math.floor(left / 60000);
  return `активна · осталось ${min >= 1 ? min + ' мин' : Math.max(1, Math.floor(left / 1000)) + ' с'}`;
}

function backupCountsHtml(t) {
  if (t.status === 'building') return '<span class="chip-sub">Состав будет доступен после завершения</span>';
  if (t.status === 'error') return `<span class="chip-sub bk-err">${esc(t.error || 'Не удалось сформировать архив')}</span>`;
  const counts = t.counts && typeof t.counts === 'object' ? t.counts : null;
  if (!counts) return '<span class="chip-sub">Данные о составе отсутствуют</span>';
  const rows = Object.keys(counts)
    .sort((a, b) => Number(counts[b]) - Number(counts[a]) || a.localeCompare(b))
    .map(k => `<span class="bk-stat"><b>${esc(formatCount(Number(counts[k]) || 0))}</b> ${esc(k)}</span>`)
    .join('');
  return `<div class="bk-counts">${rows}</div>`;
}

function formatCount(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + ' млн';
  if (n >= 10000) return Math.round(n / 1000) + ' тыс';
  return n;
}

let backupTicketsState = [];

function renderBackupTickets() {
  const el = document.getElementById('backupTickets');
  if (!el) return;
  const items = backupTicketsState;
  const now = Date.now();
  el.innerHTML = items.map(t => {
    const dl = t.file_exists
      ? `<button type="button" class="se-bk-btn" data-bk-dl="${esc(t.token)}" title="Скачать архив" aria-label="Скачать ${esc(t.name)}"><i data-lucide="download"></i></button>`
      : '';
    const pin = t.status !== 'building'
      ? `<button type="button" class="se-bk-btn${t.pinned ? ' pinned' : ''}" data-bk-pin="${esc(t.token)}" data-pinned="${t.pinned ? '1' : ''}" title="${t.pinned ? 'Отвязать — вернётся автоочистка' : 'Зафиксировать — автоочистка не удалит архив'}" aria-label="${t.pinned ? 'Отвязать' : 'Зафиксировать'} ${esc(t.name)}"><i data-lucide="${t.pinned ? 'pin-off' : 'pin'}"></i></button>`
      : '';
    const del = t.status !== 'building' ? `<button type="button" class="se-bk-btn danger" data-bk-del="${esc(t.token)}" title="Удалить запись и файл" aria-label="Удалить ${esc(t.name)}"><i data-lucide="trash-2"></i></button>` : '';
    const busyIcon = t.status === 'building' ? '<span class="spinner dark"></span>' : '';
    const sub = `${fmtDateTime(t.created_at)}${t.status === 'ready' && t.size ? ' · ' + formatBackupSize(Number(t.size)) : ''} · ${backupTicketStatus(t, now)}`;
    return `<span class="chip ban-chip bk-chip" data-chip="${esc(t.token)}" title="Показать состав архива">
      <span class="bk-head">${busyIcon}<b title="${esc(t.name)}">${esc(t.name)}</b><span class="chip-acts">${dl}${pin}${del}</span></span>
      <span class="chip-sub" title="${esc(sub)}">${esc(sub)}</span>
    </span>`;
  }).join('');
  if (el.querySelector('[data-lucide]') && typeof renderIcons === 'function') renderIcons();
}

async function loadBackupTickets() {
  const el = document.getElementById('backupTickets');
  if (!el) return;
  let data;
  try {
    const res = await fetch(`${API}/api/backup/tickets`, { headers: hdr() });
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
  } catch {
    el.innerHTML = '<span class="chip">Не удалось загрузить историю бэкапов</span>';
    scheduleBackupTicketsPoll(30000);
    return;
  }
  const items = Array.isArray(data.items) ? data.items : [];
  const busy = items.some(t => t.status === 'building');
  const prevBusy = backupTicketsState.some(t => t.status === 'building');
  backupTicketsState = items;
  const bb = document.getElementById('backupBtn');
  if (bb && !bb.dataset.busyLock) bb.disabled = busy;
  const st = document.getElementById('backupStatus');
  if (prevBusy && !busy && st && !st.classList.contains('err')) {
    st.textContent = '';
    showToast('Бэкап сформирован — доступен в списке ниже');
  }
  if (busy && st) {
    st.classList.remove('err');
    st.innerHTML = '<span class="spinner dark"></span> Архив формируется в фоне… Ссылка появится в списке ниже; страницу можно закрыть — в колокольчике придёт уведомление.';
  }
  if (!items.length) {
    el.innerHTML = '<span class="chip">Бэкапы ещё не формировались</span>';
    scheduleBackupTicketsPoll(30000);
    return;
  }
  if (document.querySelector('#backupTickets .bk-chip[data-confirming="1"]')) {
    scheduleBackupTicketsPoll(busy ? 2000 : 30000);
    return;
  }
  renderBackupTickets();
  scheduleBackupTicketsPoll(busy ? 2000 : 30000);
}

document.getElementById('backupTickets').addEventListener('click', e => {
  const holder = e.target.closest('[data-chip]');
  if (!holder) return;
  const token = holder.dataset.chip;
  const pinBtn = e.target.closest('[data-bk-pin]');
  if (pinBtn) {
    const want = pinBtn.dataset.pinned !== '1';
    fetch(`${API}/api/backup/tickets/${encodeURIComponent(token)}/pin`, {
      method: 'POST',
      headers: { ...hdr(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ pinned: want }),
    }).then(res => {
      if (res.ok) { showToast(want ? 'Бэкап зафиксирован' : 'Бэкап отвязан'); loadBackupTickets(); }
      else showError('Не удалось изменить фиксацию бэкапа');
    });
    return;
  }
  const delBtn = e.target.closest('[data-bk-del]');
  if (delBtn) {
    if (!holder.dataset.confirming) {
      holder.dataset.confirming = '1';
      holder.classList.add('confirming');
      delBtn.outerHTML = `
        <span class="chip-confirm">
          Удалить?
          <button type="button" class="chip-yes" data-bk-del-yes>Да</button>
          <button type="button" class="chip-no" data-bk-del-no>Нет</button>
        </span>`;
      holder.querySelector('[data-bk-del-yes]').addEventListener('click', () => {
        fetch(`${API}/api/backup/tickets/${encodeURIComponent(token)}`, { method: 'DELETE', headers: hdr() })
          .then(res => {
            if (res.ok) { showToast('Бэкап удалён'); loadBackupTickets(); }
            else showError('Не удалось удалить бэкап');
          });
      });
      holder.querySelector('[data-bk-del-no]').addEventListener('click', () => loadBackupTickets());
    }
    return;
  }
  const dlBtn = e.target.closest('[data-bk-dl]');
  if (dlBtn) {
    const a = document.createElement('a');
    a.href = `${API}/api/backup/${encodeURIComponent(token)}`;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }
  if (e.target.closest('.chip-confirm')) return;
  openBackupCountsModal(token);
});

function openBackupCountsModal(token) {
  const t = backupTicketsState.find(x => x.token === token);
  if (!t) return;
  document.getElementById('bkCountsTitle').textContent = t.name;
  document.getElementById('bkCountsBody').innerHTML = backupCountsHtml(t);
  document.getElementById('bkCountsModal').classList.add('open');
}

function closeBackupCountsModal() {
  document.getElementById('bkCountsModal').classList.remove('open');
}

document.getElementById('bkCountsCloseBtn').addEventListener('click', closeBackupCountsModal);
document.getElementById('bkCountsModal').addEventListener('click', e => { if (e.target === e.currentTarget) closeBackupCountsModal(); });

function restoreErrorText(xhr) {
  const raw = xhr.responseText || '';
  try {
    const j = JSON.parse(raw);
    if (j && j.error) return j.error;
  } catch {}
  const text = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return text.slice(0, 300) || xhr.statusText || 'сервер не вернул описание ошибки';
}

document.getElementById('restoreFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const ps = await (await fetch(`${API}/api/public-settings`)).json();
    const limitMb = Number.parseInt(ps.backup_upload_limit_mb, 10);
    const maxMb = Number.isFinite(limitMb) && limitMb > 0 ? limitMb : 0;
    if (maxMb && file.size > maxMb * 1024 * 1024) {
      showError(`Архив ${(file.size / 1024 / 1024).toFixed(1)} МБ больше лимита ${maxMb} МБ`);
      e.target.value = '';
      return;
    }
  } catch {}
  if (!confirm('Восстановление заменит все текущие данные. Продолжить?')) { e.target.value = ''; return; }
  const st = document.getElementById('restoreStatus');
  const backupBtn = document.getElementById('backupBtn');
  const restoreBtn = document.getElementById('restoreBtn');
  st.classList.remove('err');
  st.innerHTML = '<span class="spinner dark"></span> Загрузка архива...';
  backupBtn.disabled = true;
  restoreBtn.disabled = true;
  const finish = () => {
    backupBtn.disabled = false;
    restoreBtn.disabled = false;
    e.target.value = '';
  };
  const fd = new FormData();
  fd.append('backup', file);
  const xhr = new XMLHttpRequest();
  xhr.open('POST', `${API}/api/restore`);
  xhr.setRequestHeader('X-Auth-Token', token);
  xhr.upload.onprogress = (ev) => {
    if (!ev.lengthComputable) return;
    st.textContent = `Загрузка архива... ${Math.round(ev.loaded / ev.total * 100)}%`;
  };
  xhr.upload.onload = () => {
    st.innerHTML = '<span class="spinner dark"></span> Восстановление...';
  };
  xhr.onerror = () => {
    st.textContent = '';
    showError('Ошибка сети: соединение с сервером прервано. Для больших архивов восстановление удобнее запускать на самом сервере.');
    finish();
  };
  xhr.onabort = () => { st.textContent = ''; finish(); };
  xhr.onload = () => {
    if (xhr.status >= 200 && xhr.status < 300) {
      st.textContent = '';
      showToast('Данные восстановлены. Войдите заново.');
      setTimeout(cleanupSession, 1800);
    } else {
      st.textContent = 'Ошибка восстановления';
      st.classList.add('err');
      showError(`Ошибка восстановления (HTTP ${xhr.status}): ${restoreErrorText(xhr)}`);
    }
    finish();
  };
  xhr.send(fd);
});

async function loadBans() {
  const el = document.getElementById('bansList');
  const res = await fetch(`${API}/api/bans`, { headers: hdr() });
  if (res.status === 403) { document.getElementById('sec-bans').style.display = 'none'; return; }
  if (!res.ok) { el.innerHTML = '<span class="chip">Не удалось загрузить</span>'; return; }
  const bans = await res.json();
  if (!bans.length) { el.innerHTML = '<span class="chip">Активных блокировок нет</span>'; return; }
  el.innerHTML = bans.map(b => `
    <span class="chip ban-chip" data-chip="${esc(b.ip)}">
      <b>${esc(b.ip)}</b>
      <span class="chip-sub">${esc(BAN_REASONS[b.reason] || b.reason || '—')} · до ${fmtFull(b.banned_until)}</span>
      <button type="button" class="unban-btn" data-unban="${esc(b.ip)}" title="Разблокировать" aria-label="Разблокировать ${esc(b.ip)}">✕</button>
    </span>`).join('');
}

async function doUnban(ip) {
  const res = await fetch(`${API}/api/bans/${encodeURIComponent(ip)}`, { method: 'DELETE', headers: hdr() });
  if (res.ok) { showToast('IP разблокирован: ' + ip); loadBans(); }
  else showError('Ошибка разблокировки');
}

document.getElementById('bansList').addEventListener('click', e => {
  const btn = e.target.closest('[data-unban]');
  if (!btn) return;
  const ip = btn.dataset.unban;
  const chip = btn.closest('[data-chip]');
  if (!chip || chip.dataset.confirming) return;
  chip.dataset.confirming = '1';
  chip.classList.add('confirming');
  btn.outerHTML = `
    <span class="chip-confirm">
      Разблокировать?
      <button type="button" class="chip-yes" data-unban-yes>Да</button>
      <button type="button" class="chip-no" data-unban-no>Нет</button>
    </span>`;
  chip.querySelector('[data-unban-yes]').addEventListener('click', () => doUnban(ip));
  chip.querySelector('[data-unban-no]').addEventListener('click', () => loadBans());
});

document.getElementById('backupBtn').addEventListener('click', downloadBackup);
document.getElementById('restoreBtn').addEventListener('click', () => document.getElementById('restoreFile').click());
document.getElementById('saveBtn').addEventListener('click', saveSettings);
document.getElementById('resetBtn').addEventListener('click', revertChanges);

const systemRefreshBtn = document.getElementById('systemRefreshBtn');
if (systemRefreshBtn) systemRefreshBtn.addEventListener('click', () => loadSystemInfo(systemRefreshBtn));

const stackRefreshBtn = document.getElementById('stackRefreshBtn');
if (stackRefreshBtn) stackRefreshBtn.addEventListener('click', () => loadSystemInfo(stackRefreshBtn));

const tlsRefreshBtn = document.getElementById('tlsRefreshBtn');
if (tlsRefreshBtn) tlsRefreshBtn.addEventListener('click', () => loadSystemInfo(tlsRefreshBtn));

const tlsPackageBtn = document.getElementById('tlsPackageBtn');
if (tlsPackageBtn) tlsPackageBtn.addEventListener('click', downloadTlsPackage);

const tlsPemBtn = document.getElementById('tlsPemBtn');
if (tlsPemBtn) {
  tlsPemBtn.href = `${API}/certs/cert.pem`;
  tlsPemBtn.addEventListener('click', () => {
    const st = document.getElementById('tlsStatus');
    if (st) { st.classList.remove('err'); st.textContent = 'Файл whatido-cert.pem сохранён. Чтобы установить его в Windows, дважды кликните по нему и выберите хранилище «Доверенные корневые центры сертификации».'; }
  });
}

const photoAiRefreshBtn = document.getElementById('photoAiRefreshBtn');
if (photoAiRefreshBtn) photoAiRefreshBtn.addEventListener('click', () => loadPhotoAiStatus(photoAiRefreshBtn));

const photoAiDevicePref = document.getElementById('photoAiDevicePref');
if (photoAiDevicePref) photoAiDevicePref.addEventListener('change', () => renderPhotoAiStatus());

const faceRematchBtn = document.getElementById('faceRematchBtn');
if (faceRematchBtn) faceRematchBtn.addEventListener('click', async () => {
  const hint = document.getElementById('faceRematchHint');
  faceRematchBtn.classList.add('spinning');
  faceRematchBtn.disabled = true;
  if (hint) hint.textContent = 'Считаю сходство...';
  try {
    const res = await fetch(`${API}/api/faces/rematch`, { method: 'POST', headers: hdr() });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showError(d.error || 'Не удалось пересчитать лица'); if (hint) hint.textContent = 'Ошибка пересчёта'; return; }
    showToast(`Пересчитано лиц: ${d.scanned}, привязано: ${d.matched}`);
    if (hint) hint.textContent = `Готово: просмотрено ${d.scanned}, привязано ${d.matched} (порог ${d.threshold})`;
  } catch {
    showError('Не удалось пересчитать лица');
    if (hint) hint.textContent = 'Ошибка пересчёта';
  } finally {
    faceRematchBtn.classList.remove('spinning');
    faceRematchBtn.disabled = false;
  }
});

const faceBrokenScanBtn = document.getElementById('faceBrokenScanBtn');
const faceBrokenCleanupBtn = document.getElementById('faceBrokenCleanupBtn');
const faceBrokenStatus = document.getElementById('faceBrokenStatus');
const faceBrokenHint = document.getElementById('faceBrokenHint');
const faceBrokenCleanupModal = document.getElementById('faceBrokenCleanupModal');
const faceBrokenList = document.getElementById('faceBrokenList');
const sttStatus = document.getElementById('sttStatus');
const sttSyncBtn = document.getElementById('sttSyncBtn');

function sttModelName(id) {
  const names = { tinyasr: 'TinyASR', whisper: 'Whisper', vosk: 'Vosk' };
  return names[id] || id;
}

function sttFmtSize(b) {
  b = Number(b) || 0;
  if (!b) return '';
  if (b < 1024) return `${b} Б`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} КБ`;
  return `${(b / 1048576).toFixed(1)} МБ`;
}

const STT_TECH_ORDER = ['whisper', 'tinyasr', 'ort', 'other'];
const STT_TECH_LABELS = { whisper: 'Whisper (tiny)', tinyasr: 'TinyASR', ort: 'onnxruntime WASM', other: 'Прочее' };

function sttTechKey(dest) {
  if (dest.indexOf('whisper/') === 0) return 'whisper';
  if (dest.indexOf('tinyasr/') === 0) return 'tinyasr';
  if (dest.indexOf('ort/') === 0) return 'ort';
  return 'other';
}

function sttStatusHtml(items) {
  const groups = {};
  for (const it of items) {
    const key = sttTechKey(it.id);
    (groups[key] = groups[key] || []).push(it);
  }
  return STT_TECH_ORDER
    .filter(key => groups[key])
    .map(key => {
      const list = groups[key];
      const present = list.filter(i => i.present);
      const totalSize = present.reduce((s, i) => s + (Number(i.size) || 0), 0);
      const rows = list.map(i => {
        const name = (i.id || '').split('/').pop() || i.id;
        return `<div class="stt-row${i.present ? '' : ' stt-row--miss'}">`
          + `<span class="stt-name" title="${esc(i.id)}">${esc(name)}</span>`
          + `<span class="stt-state stt-state--${i.present ? 'ok' : 'no'}">${i.present ? 'Скачано' : 'Нет'}</span>`
          + `<span class="stt-size">${i.present ? esc(sttFmtSize(i.size)) : '—'}</span>`
          + `</div>`;
      }).join('');
      return `<div class="stt-group${present.length === list.length ? ' stt-group--done' : ''}">`
        + `<div class="stt-group-head"><b>${esc(STT_TECH_LABELS[key] || key)}</b>`
        + `<span class="stt-badge">${present.length} из ${list.length}</span>`
        + `<span class="stt-size stt-total">${totalSize ? esc(sttFmtSize(totalSize)) : ''}</span></div>`
        + `<div class="stt-rows">${rows}</div>`
        + `</div>`;
    }).join('');
}

async function loadSttStatus() {
  if (!sttStatus) return;
  try {
    const res = await fetch(`${API}/api/stt-models/status`, { headers: hdr() });
    if (!res.ok) throw new Error('load failed');
    const d = await res.json();
    if (!Array.isArray(d.items)) throw new Error('bad payload');
    const present = d.items.filter(i => i.present);
    const totalSize = present.reduce((s, i) => s + (Number(i.size) || 0), 0);
    const summary = (d.missing || []).length === 0
      ? '<span class="stt-summary-chip stt-summary-chip--ok">Все модели скачаны</span>'
      : `<span class="stt-summary-chip">Скачано ${present.length} из ${d.items.length} файлов</span>`;
    sttStatus.innerHTML = summary
      + (totalSize ? `<span class="stt-summary-total">${esc(sttFmtSize(totalSize))}</span>` : '')
      + sttStatusHtml(d.items);
  } catch {
    sttStatus.innerHTML = '<span class="stt-summary-chip">Статус моделей недоступен</span>';
  }
}

if (sttSyncBtn) sttSyncBtn.addEventListener('click', async () => {
  sttSyncBtn.disabled = true;
  if (sttStatus) sttStatus.innerHTML = '<span class="chip">Скачиваю модели… это может занять время</span>';
  try {
    const res = await fetch(`${API}/api/stt-models/sync`, { method: 'POST', headers: hdr() });
    if (!res.ok) throw new Error('sync failed');
    const poll = setInterval(async () => {
      try {
        const r = await fetch(`${API}/api/stt-models/status`, { headers: hdr() });
        const s = await r.json();
        if (s && Array.isArray(s.items) && s.missing.length === 0) {
          clearInterval(poll);
          sttSyncBtn.disabled = false;
          loadSttStatus();
          showToast('Модели скачаны');
        } else if (sttStatus) {
          sttStatus.innerHTML = `<span class="chip">Скачиваю модели… осталось: <b>${(s.missing || []).map(sttModelName).join(', ')}</b></span>`;
        }
      } catch {}
    }, 3000);
  } catch {
    if (sttStatus) sttStatus.innerHTML = '<span class="chip">Не удалось запустить скачивание моделей</span>';
    sttSyncBtn.disabled = false;
  }
});
const faceBrokenSelectAllBtn = document.getElementById('faceBrokenSelectAllBtn');
const faceBrokenSelectNoneBtn = document.getElementById('faceBrokenSelectNoneBtn');
const faceBrokenSelectCount = document.getElementById('faceBrokenSelectCount');
const faceBrokenDeleteBtn = document.getElementById('faceBrokenDeleteBtn');
const faceBrokenDeleteCount = document.getElementById('faceBrokenDeleteCount');
const faceBrokenCancelBtn = document.getElementById('faceBrokenCancelBtn');
let faceBrokenItems = [];

async function loadFaceBrokenStatus() {
  if (!faceBrokenStatus) return;
  faceBrokenStatus.textContent = 'Проверка: загрузка...';
  try {
    const res = await fetch(`${API}/api/faces/broken/all?limit=200`, { headers: hdr() });
    if (!res.ok) throw new Error('load failed');
    const d = await res.json();
    faceBrokenStatus.textContent = `Битых ссылок: ${d.total || 0}`;
    if (faceBrokenHint) faceBrokenHint.textContent = `Битые ссылки можно также удалять по одной на странице ученика во вкладке «Лица»`;
  } catch {
    faceBrokenStatus.textContent = 'Проверка: ошибка загрузки';
  }
}

if (faceBrokenScanBtn) faceBrokenScanBtn.addEventListener('click', async () => {
  faceBrokenScanBtn.disabled = true;
  if (faceBrokenStatus) faceBrokenStatus.textContent = 'Проверка: сканирую...';
  try {
    const res = await fetch(`${API}/api/faces/broken/scan`, { method: 'POST', headers: hdr() });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'scan failed');
    showToast(`Проверка завершена: битых ссылок ${d.broken || 0}`);
    loadFaceBrokenStatus();
  } catch {
    showError('Не удалось запустить проверку битых ссылок');
  } finally {
    faceBrokenScanBtn.disabled = false;
  }
});

if (faceBrokenCleanupBtn) faceBrokenCleanupBtn.addEventListener('click', async () => {
  await openFaceBrokenCleanupModal();
});

async function openFaceBrokenCleanupModal() {
  if (!faceBrokenCleanupModal || !faceBrokenList) return;
  faceBrokenList.innerHTML = '<div class="face-broken-empty hint">Загрузка списка битых ссылок...</div>';
  faceBrokenCleanupModal.classList.add('open');
  try {
    const res = await fetch(`${API}/api/faces/broken/all?limit=5000`, { headers: hdr() });
    if (!res.ok) throw new Error('load failed');
    const d = await res.json();
    faceBrokenItems = (d.broken || []).map(b => ({ table: b.table, id: b.id, photo_path: b.photo_path || '', student_id: b.student_id, student_name: b.student_name || null }));
    renderFaceBrokenList();
  } catch {
    faceBrokenList.innerHTML = '<div class="face-broken-empty hint">Ошибка загрузки списка битых ссылок</div>';
  }
}

function closeFaceBrokenCleanupModal() {
  if (!faceBrokenCleanupModal) return;
  faceBrokenCleanupModal.classList.remove('open');
  faceBrokenItems = [];
  faceBrokenList.innerHTML = '';
}

function renderFaceBrokenList() {
  if (!faceBrokenList) return;
  if (!faceBrokenItems.length) {
    faceBrokenList.innerHTML = '<div class="face-broken-empty hint">Битых ссылок не найдено</div>';
    updateFaceBrokenCount();
    return;
  }
  faceBrokenList.innerHTML = faceBrokenItems.map(item => {
    const tableLabel = item.table === 'student_face_refs' ? 'эталон лица' : 'найденное лицо';
    const name = esc(item.student_name || 'Удалённый ученик');
    const path = esc(item.photo_path || '');
    return `
      <div class="face-broken-item">
        <label class="face-broken-row">
          <input type="checkbox" class="face-broken-cb" data-table="${esc(item.table)}" data-id="${item.id}" checked>
          <span class="face-broken-info">
            <span class="face-broken-student">${name}</span>
            <span class="face-broken-path">${path}</span>
            <span class="face-broken-table">${esc(tableLabel)}</span>
          </span>
        </label>
      </div>
    `;
  }).join('');
  if (typeof renderIcons === 'function') renderIcons();
  bindFaceBrokenCheckboxes();
  updateFaceBrokenCount();
}

function bindFaceBrokenCheckboxes() {
  if (!faceBrokenList) return;
  faceBrokenList.querySelectorAll('.face-broken-cb').forEach(cb => {
    cb.addEventListener('change', updateFaceBrokenCount);
  });
}

function updateFaceBrokenCount() {
  if (!faceBrokenList || !faceBrokenSelectCount || !faceBrokenDeleteCount) return;
  const cbs = faceBrokenList.querySelectorAll('.face-broken-cb');
  const checked = faceBrokenList.querySelectorAll('.face-broken-cb:checked').length;
  if (faceBrokenSelectCount) faceBrokenSelectCount.textContent = `Выбрано: ${checked} из ${cbs.length}`;
  if (faceBrokenDeleteCount) faceBrokenDeleteCount.textContent = checked;
  if (faceBrokenDeleteBtn) faceBrokenDeleteBtn.disabled = checked === 0;
}

if (faceBrokenSelectAllBtn) faceBrokenSelectAllBtn.addEventListener('click', () => {
  if (!faceBrokenList) return;
  faceBrokenList.querySelectorAll('.face-broken-cb').forEach(cb => { cb.checked = true; });
  updateFaceBrokenCount();
});

if (faceBrokenSelectNoneBtn) faceBrokenSelectNoneBtn.addEventListener('click', () => {
  if (!faceBrokenList) return;
  faceBrokenList.querySelectorAll('.face-broken-cb').forEach(cb => { cb.checked = false; });
  updateFaceBrokenCount();
});

if (faceBrokenCancelBtn) faceBrokenCancelBtn.addEventListener('click', closeFaceBrokenCleanupModal);

if (faceBrokenCleanupModal) faceBrokenCleanupModal.addEventListener('click', e => {
  if (e.target === e.currentTarget) closeFaceBrokenCleanupModal();
});

if (faceBrokenDeleteBtn) faceBrokenDeleteBtn.addEventListener('click', async () => {
  if (!faceBrokenList) return;
  const selected = [];
  faceBrokenList.querySelectorAll('.face-broken-cb:checked').forEach(cb => {
    selected.push({ table: cb.dataset.table, id: parseInt(cb.dataset.id, 10) });
  });
  if (!selected.length) return;
  faceBrokenDeleteBtn.disabled = true;
  try {
    const res = await fetch(`${API}/api/faces/broken/cleanup-all`, { method: 'POST', headers: hdrJson(), body: JSON.stringify({ ids: selected }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'cleanup failed');
    showToast(`Удалено битых ссылок: ${d.deleted || 0} из ${d.total || 0}`);
    closeFaceBrokenCleanupModal();
    loadFaceBrokenStatus();
  } catch {
    showError('Не удалось удалить выбранные битые ссылки');
  } finally {
    faceBrokenDeleteBtn.disabled = false;
  }
});

const faceQueueHint = document.getElementById('faceQueueHint');
const faceQueueRetryBtn = document.getElementById('faceQueueRetryBtn');
const faceQueueRefreshBtn = document.getElementById('faceQueueRefreshBtn');
let faceQueueTimer = null;

function renderFaceQueue(d) {
  if (!faceQueueHint || !d) return;
  const t = d.totals || {};
  const w = d.worker || {};
  const parts = [
    `в очереди ${t.pending || 0}`,
    `в работе ${t.processing || 0}`,
    `готово ${t.done || 0}`,
  ];
  if (t.error) parts.push(`ошибок ${t.error}`);
  let text = `Очередь проверки: ${parts.join(' · ')}`;
  if (w.last_error) text += ` · последняя ошибка: ${w.last_error}`;
  faceQueueHint.textContent = text;
  if (faceQueueRetryBtn) faceQueueRetryBtn.disabled = !(t.error > 0);
}

async function loadFaceQueue() {
  try {
    const res = await fetch(`${API}/api/faces/queue`, { headers: hdr() });
    if (!res.ok) return;
    renderFaceQueue(await res.json());
  } catch { /* сеть недоступна — статус обновится при следующем тике */ }
}

if (faceQueueRefreshBtn) faceQueueRefreshBtn.addEventListener('click', loadFaceQueue);
if (faceQueueRetryBtn) faceQueueRetryBtn.addEventListener('click', async () => {
  faceQueueRetryBtn.disabled = true;
  try {
    const res = await fetch(`${API}/api/faces/queue/retry`, { method: 'POST', headers: hdr() });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showError(d.error || 'Не удалось повторить ошибки'); return; }
    showToast(`В очередь возвращено: ${d.requeued}`);
    loadFaceQueue();
  } catch {
    showError('Не удалось повторить ошибки');
  } finally {
    faceQueueRetryBtn.disabled = false;
  }
});
if (faceQueueHint) {
  loadFaceQueue();
  faceQueueTimer = setInterval(loadFaceQueue, 5000);
  window.addEventListener('beforeunload', () => { if (faceQueueTimer) clearInterval(faceQueueTimer); });
}

const notifyTestBtn = document.getElementById('notifyTestBtn');
if (notifyTestBtn) notifyTestBtn.addEventListener('click', async () => {
  notifyTestBtn.classList.add('spinning');
  try {
    const res = await fetch(`${API}/api/notifications/test`, { method: 'POST', headers: hdr() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showError(data.error || 'Ошибка отправки уведомления'); return; }
    if (data.delivered) showToast('Тестовое уведомление отправлено');
    else showError('Уведомление не создано: выключен общий переключатель или событие «Тестовое уведомление»');
  } catch {
    showError('Ошибка сети');
  } finally {
    notifyTestBtn.classList.remove('spinning');
  }
});

const statsRefreshBtn = document.getElementById('statsRefreshBtn');
if (statsRefreshBtn) statsRefreshBtn.addEventListener('click', async () => {
  statsRefreshBtn.classList.add('spinning');
  await refreshStats();
  statsRefreshBtn.classList.remove('spinning');
});

function logoStatusText(html) {
  const st = document.getElementById('logoUploadStatus');
  if (st) st.innerHTML = html;
}

document.getElementById('logoUploadBtn').addEventListener('click', () => document.getElementById('logoInput').click());

document.getElementById('logoInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const btn = document.getElementById('logoUploadBtn');
  if (file.size > 1024 * 1024) {
    e.target.value = '';
    showError('Логотип не должен превышать 1 МБ');
    return;
  }
  btn.disabled = true;
  logoStatusText('<span class="spinner dark"></span> Загрузка...');
  try {
    const fd = new FormData();
    fd.append('logo', file);
    const res = await fetch(`${API}/api/settings/logo`, { method: 'POST', headers: hdr(), body: fd });
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      currentLogo = d.system_logo || '';
      renderLogoPreview();
      logoStatusText('');
      showToast('Логотип обновлён');
    } else {
      logoStatusText(`<span class="fail">${esc(d.error || 'Ошибка загрузки')}</span>`);
    }
  } catch {
    logoStatusText('<span class="fail">Ошибка сети</span>');
  } finally {
    btn.disabled = false;
    e.target.value = '';
  }
});

document.getElementById('logoRemoveBtn').addEventListener('click', async () => {
  if (!confirm('Удалить логотип? Название системы сохранится.')) return;
  logoStatusText('<span class="spinner dark"></span> Удаление...');
  try {
    const res = await fetch(`${API}/api/settings/logo`, { method: 'DELETE', headers: hdr() });
    if (res.ok) {
      currentLogo = '';
      logoOriginal = '';
      renderLogoPreview();
      logoStatusText('');
      showToast('Логотип удалён');
    } else {
      logoStatusText('<span class="fail">Ошибка удаления</span>');
    }
  } catch {
    logoStatusText('<span class="fail">Ошибка сети</span>');
  }
});

function faviconStatusText(html) {
  const st = document.getElementById('faviconUploadStatus');
  if (st) st.innerHTML = html;
}

document.getElementById('faviconUploadBtn').addEventListener('click', () => document.getElementById('faviconInput').click());

document.getElementById('faviconInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const btn = document.getElementById('faviconUploadBtn');
  if (file.size > 512 * 1024) {
    e.target.value = '';
    showError('Favicon не должен превышать 512 КБ');
    return;
  }
  btn.disabled = true;
  faviconStatusText('<span class="spinner dark"></span> Загрузка...');
  try {
    const fd = new FormData();
    fd.append('favicon', file);
    const res = await fetch(`${API}/api/settings/favicon`, { method: 'POST', headers: hdr(), body: fd });
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      currentFavicon = d.system_favicon || '';
      renderFaviconPreview();
      faviconStatusText('');
      showToast('Favicon обновлён');
    } else {
      faviconStatusText(`<span class="fail">${esc(d.error || 'Ошибка загрузки')}</span>`);
    }
  } catch {
    faviconStatusText('<span class="fail">Ошибка сети</span>');
  } finally {
    btn.disabled = false;
    e.target.value = '';
  }
});

document.getElementById('faviconRemoveBtn').addEventListener('click', async () => {
  if (!confirm('Удалить favicon?')) return;
  faviconStatusText('<span class="spinner dark"></span> Удаление...');
  try {
    const res = await fetch(`${API}/api/settings/favicon`, { method: 'DELETE', headers: hdr() });
    if (res.ok) {
      currentFavicon = '';
      faviconOriginal = '';
      renderFaviconPreview();
      faviconStatusText('');
      showToast('Favicon удалён');
    } else {
      faviconStatusText('<span class="fail">Ошибка удаления</span>');
    }
  } catch {
    faviconStatusText('<span class="fail">Ошибка сети</span>');
  }
});

document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    const modal = document.getElementById('aiProfileModal');
    const saveBtn = document.getElementById('saveBtn');
    if (!modal.classList.contains('open') && document.getElementById('saveBar').classList.contains('show') && !saveBtn.disabled) saveSettings();
  }
});

window.addEventListener('beforeunload', e => {
  if (document.getElementById('saveBar').classList.contains('show')) {
    e.preventDefault();
    e.returnValue = '';
  }
});

let seAchTypes = [];

function seAchRowHtml(t) {
  return `<div class="se-ach-row${t.is_active ? '' : ' is-off'}" data-id="${t.id}">
    <span class="se-ach-drag" draggable="true" title="Перетащите, чтобы изменить порядок">⠿</span>
    <button type="button" class="se-ach-on${t.is_active ? ' on' : ''}" data-ach-on title="${t.is_active ? 'Скрыть из выбора при добавлении' : 'Вернуть в выбор'}">${t.is_active ? 'Вкл' : 'Выкл'}</button>
    <span class="se-ach-name">${esc(t.name)}</span>
    <button type="button" class="se-ach-btn" data-ach-edit title="Переименовать"><i data-lucide="pencil"></i></button>
    <button type="button" class="se-ach-btn danger" data-ach-del title="Удалить"><i data-lucide="trash-2"></i></button>
  </div>`;
}

function seAchRender() {
  const list = document.getElementById('seAchList');
  if (!list) return;
  list.innerHTML = seAchTypes.length ? seAchTypes.map(seAchRowHtml).join('') : '<div class="se-ach-empty">Типов пока нет — добавьте первый выше</div>';
  renderIcons();
}

function seAchApi(url, body, method) {
  return fetch(url, {
    method: method || (body ? 'POST' : 'GET'),
    headers: body ? { ...hdr(), 'Content-Type': 'application/json' } : hdr(),
    body: body ? JSON.stringify(body) : undefined,
  }).then(res => res.json().then(data => {
    if (!res.ok) throw new Error(data.error || 'Ошибка');
    return data;
  }));
}

async function seAchLoad() {
  try {
    const data = await seAchApi(`${API}/api/achievement-types`);
    seAchTypes = Array.isArray(data.items) ? data.items : [];
  } catch {
    seAchTypes = [];
  }
  seAchRender();
}

async function seAchPersistOrder(ids) {
  const oldIds = seAchTypes.map(t => t.id);
  if (oldIds.join() === ids.join()) { seAchRender(); return; }
  try {
    await seAchApi(`${API}/api/achievement-types/reorder`, { ids }, 'PUT');
    seAchTypes.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    seAchRender();
  } catch (err) {
    showToast(err.message || 'Не удалось сохранить порядок', true);
    await seAchLoad();
  }
}

async function initAchievementTypes() {
  if (!document.getElementById('seAchList')) return;
  const box = document.getElementById('seAchList');
  let seAchDragged = null;
  box.addEventListener('dragstart', e => {
    const row = e.target.closest('.se-ach-row');
    if (!row) return;
    seAchDragged = row;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', row.dataset.id); } catch {}
  });
  box.addEventListener('dragover', e => {
    if (!seAchDragged) return;
    e.preventDefault();
    const row = e.target.closest('.se-ach-row');
    if (!row || row === seAchDragged) return;
    const rect = row.getBoundingClientRect();
    box.insertBefore(seAchDragged, e.clientY < rect.top + rect.height / 2 ? row : row.nextSibling);
  });
  box.addEventListener('drop', e => e.preventDefault());
  box.addEventListener('dragend', () => {
    if (!seAchDragged) return;
    const ids = [...box.querySelectorAll('.se-ach-row')].map(r => Number(r.dataset.id));
    seAchDragged = null;
    seAchPersistOrder(ids);
  });
  box.addEventListener('click', async e => {
    const row = e.target.closest('.se-ach-row');
    if (!row) return;
    const cur = seAchTypes.find(t => String(t.id) === String(row.dataset.id));
    if (!cur) return;
    const editBtn = e.target.closest('[data-ach-edit]');
    if (editBtn) {
      const nameEl = row.querySelector('.se-ach-name');
      const input = document.createElement('input');
      input.className = 'se-ach-name-input';
      input.value = cur.name;
      input.maxLength = 150;
      nameEl.replaceWith(input);
      input.focus();
      input.select();
      let done = false;
      const finish = save => {
        if (done) return;
        done = true;
        const val = input.value.trim();
        if (!save || !val || val === cur.name) { seAchRender(); return; }
        seAchApi(`${API}/api/achievement-types/${cur.id}`, { name: val, is_active: cur.is_active }, 'PUT')
          .then(data => { cur.name = data.item.name; cur.is_active = data.item.is_active; showToast('Тип переименован'); seAchRender(); })
          .catch(err => { showToast(err.message || 'Не удалось переименовать', true); seAchRender(); });
      };
      input.addEventListener('keydown', ev => {
        if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
        if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
      });
      input.addEventListener('blur', () => finish(true));
      return;
    }
    const on = e.target.closest('[data-ach-on]');
    if (on) {
      try {
        const data = await seAchApi(`${API}/api/achievement-types/${cur.id}`, { name: cur.name, is_active: !cur.is_active }, 'PUT');
        Object.assign(cur, data.item);
        seAchRender();
        showToast(cur.is_active ? 'Тип снова доступен' : 'Тип скрыт из выбора');
      } catch (err) {
        showToast(err.message || 'Не удалось изменить тип', true);
      }
      return;
    }
    const del = e.target.closest('[data-ach-del]');
    if (del) {
      if (!confirm(`Удалить тип «${cur.name}»? Уже внесённые достижения сохранят его название`)) return;
      try {
        await seAchApi(`${API}/api/achievement-types/${cur.id}`, null, 'DELETE');
        seAchTypes = seAchTypes.filter(t => t.id !== cur.id);
        seAchRender();
        showToast('Тип удалён');
      } catch (err) {
        showToast(err.message || 'Не удалось удалить тип', true);
      }
    }
  });
  document.getElementById('seAchAddBtn').addEventListener('click', async () => {
    const input = document.getElementById('seAchNewName');
    const name = input.value.trim();
    if (!name) { showToast('Введите название типа', true); return; }
    try {
      const data = await seAchApi(`${API}/api/achievement-types`, { name });
      seAchTypes.unshift(data.item);
      input.value = '';
      seAchRender();
      showToast('Тип добавлен');
    } catch (err) {
      showToast(err.message || 'Не удалось добавить тип', true);
    }
  });
  document.getElementById('seAchNewName').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('seAchAddBtn').click();
    }
  });
  await seAchLoad();
}

(async () => {
  if (await requireAdminPage()) {
    buildSidebar(document.body.dataset.page);
    initSectionNav();
    updateSpamUi();
    const authStatus = document.getElementById('authStatus');
    try {
      await loadSettings();
      bindDirty();
      bindTimePreview();
      if (authStatus) authStatus.classList.add('loaded');
    } catch {
      if (authStatus) { authStatus.classList.remove('loaded'); authStatus.classList.add('err'); authStatus.textContent = 'Ошибка загрузки настроек'; }
    }
    initAchievementTypes();
    loadBans();
    loadBackupTickets();
  }
})();
