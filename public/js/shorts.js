async function init() {
  if (!(await checkAuth())) return;
  buildSidebar('shorts');
  pruneShortsDrafts();

  document.getElementById('addShortsBtn').addEventListener('click', () => openShortsModal(null));
  document.getElementById('shortsViewToggle').addEventListener('click', e => {
    const btn = e.target.closest('[data-mode]');
    if (!btn) return;
    setShortsViewMode(btn.dataset.mode);
  });
  syncShortsViewMode();
  document.getElementById('shortsCancel').addEventListener('click', () => closeModal(true));
  document.getElementById('shortsSave').addEventListener('click', saveShorts);
  document.getElementById('shortsClearBtn').addEventListener('click', resetShortsFilters);

  document.getElementById('shortsModalUsed').addEventListener('change', e => {
    const at = document.getElementById('shortsUsedAt');
    if (e.target.checked && !at.value) at.value = todayIso();
    if (!e.target.checked) at.value = '';
    scheduleShortsDraft();
  });
  document.getElementById('shortsUsedAt').addEventListener('change', e => {
    document.getElementById('shortsModalUsed').checked = !!e.target.value;
    scheduleShortsDraft();
  });

  document.getElementById('shortsAiBtn').addEventListener('click', openShortsAi);
  document.getElementById('aiImproveBtn').addEventListener('click', improveShortsAi);
  document.getElementById('aiAcceptBtn').addEventListener('click', acceptShortsAi);
  document.getElementById('aiRejectBtn').addEventListener('click', closeShortsAi);

  document.getElementById('shortsDeltaSeg').addEventListener('click', e => {
    const btn = e.target.closest('[data-delta]');
    if (!btn) return;
    setShortsDelta(parseInt(btn.dataset.delta, 10));
    scheduleShortsDraft();
  });

  ['shortsGroup', 'shortsDateFrom', 'shortsDateTo', 'shortsUsedFilter', 'shortsDeltaFilter', 'shortsOrder'].forEach(id => {
    document.getElementById(id).addEventListener('change', () => { shortsPage = 1; loadShorts(); });
  });
  document.getElementById('shortsDeleted').addEventListener('change', () => { shortsPage = 1; loadShorts(); });
  document.getElementById('shortsSearch').addEventListener('input', () => {
    clearTimeout(shortsSearchTimer);
    shortsSearchTimer = setTimeout(() => { shortsSearchTimer = null; shortsPage = 1; loadShorts(); }, 300);
  });
  document.getElementById('shortsSearch').addEventListener('keydown', e => {
    if (e.key === 'Enter') { clearTimeout(shortsSearchTimer); shortsPage = 1; loadShorts(); }
  });
  document.getElementById('shortsLines').addEventListener('input', updateShortsLinesCount);
  document.getElementById('shortsLines').addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); saveShorts(); }
  });

  ['shortsDate', 'shortsTopic', 'shortsResident', 'shortsLines', 'shortsUsedAt'].forEach(id => {
    document.getElementById(id).addEventListener('input', scheduleShortsDraft);
    document.getElementById(id).addEventListener('change', scheduleShortsDraft);
  });

  document.getElementById('aiCorrectModal').addEventListener('click', e => { if (e.target.id === 'aiCorrectModal') closeShortsAi(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (document.getElementById('aiCorrectModal').classList.contains('open')) { closeShortsAi(); return; }
  });
  window.addEventListener('beforeunload', saveShortsDraft);

  await loadShortsGroups();
  connectShortsLive();
  await loadShorts();
  renderIcons();
}

let shortsLiveSource = null;
let shortsRefreshTimer = null;

function connectShortsLive() {
  if (shortsLiveSource) { shortsLiveSource.close(); shortsLiveSource = null; }
  const connect = () => {
    const t = sessionStorage.getItem('authToken');
    if (!t) return;
    shortsLiveSource = new EventSource(`${API}/api/events?token=${encodeURIComponent(t)}`);
    shortsLiveSource.addEventListener('shorts_changed', () => {
      if (shortsRefreshTimer) return;
      shortsRefreshTimer = setTimeout(() => {
        shortsRefreshTimer = null;
        loadShorts();
      }, 300);
    });
    shortsLiveSource.onerror = () => {
      if (shortsLiveSource) { shortsLiveSource.close(); shortsLiveSource = null; }
      setTimeout(connect, 5000);
    };
  };
  connect();
  window.addEventListener('beforeunload', () => { if (shortsLiveSource) shortsLiveSource.close(); });
}

let shortsPage = 1;
const SHORTS_PAGE_SIZE = 50;
let shortsTotal = 0;
let shortsSearchTimer = null;
let shortsReqSeq = 0;
let editingId = null;
let shortsDelta = 0;
let shortsGroups = [];
const shortsRowsById = new Map();
let shortsCompact = localStorage.getItem('shortsCompact') === '1';
let shortsLastItems = [];
let shortsLastDeleted = false;

function setShortsDelta(value) {
  shortsDelta = (value === -1 || value === 1) ? value : 0;
  document.querySelectorAll('#shortsDeltaSeg [data-delta]').forEach(b => {
    b.classList.toggle('on', parseInt(b.dataset.delta, 10) === shortsDelta);
  });
}

function setShortsViewMode(mode) {
  const compact = mode === 'compact';
  if (compact === shortsCompact) return;
  shortsCompact = compact;
  localStorage.setItem('shortsCompact', compact ? '1' : '0');
  syncShortsViewMode();
  renderShortsList(shortsLastItems, shortsLastDeleted);
  renderIcons();
}

function syncShortsViewMode() {
  document.querySelectorAll('#shortsViewToggle [data-mode]').forEach(b => {
    b.classList.toggle('active', (b.dataset.mode === 'compact') === shortsCompact);
  });
}

function currentShortsUser() {
  try { return (typeof currentUser !== 'undefined') ? currentUser : null; } catch (e) { return null; }
}

const SHORTS_DRAFT_PREFIX = 'shortsDraft:';
let shortsDraftTimer = null;
let shortsDraftBaseline = null;

function shortsDraftKey() {
  const u = currentShortsUser();
  return SHORTS_DRAFT_PREFIX + (u && u.id ? u.id : 'anon') + ':' + (editingId ? 'edit' + editingId : 'new');
}

function pruneShortsDrafts() {
  const u = currentShortsUser();
  const prefix = SHORTS_DRAFT_PREFIX + (u && u.id ? u.id : 'anon') + ':';
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      let d = null;
      try { d = JSON.parse(localStorage.getItem(key)); } catch (e) {}
      if (!d || !d.savedAt || d.savedAt < cutoff) localStorage.removeItem(key);
    }
  } catch (e) {}
}

function shortsDraftSnapshot() {
  return {
    editingId,
    date: document.getElementById('shortsDate').value,
    topic: document.getElementById('shortsTopic').value,
    resident: document.getElementById('shortsResident').value,
    lines: document.getElementById('shortsLines').value,
    used: document.getElementById('shortsModalUsed').checked,
    usedAt: document.getElementById('shortsUsedAt').value,
    delta: shortsDelta
  };
}

function readShortsDraft() {
  try {
    const raw = localStorage.getItem(shortsDraftKey());
    if (!raw) return null;
    const d = JSON.parse(raw);
    return d && typeof d === 'object' ? d : null;
  } catch (e) { return null; }
}

function shortsDraftEmpty(d) {
  if (!d) return true;
  return !String(d.topic || '').trim() && !String(d.lines || '').trim() && !String(d.resident || '').trim();
}

function saveShortsDraft() {
  if (!document.getElementById('shortsModal').classList.contains('open')) return;
  const d = shortsDraftSnapshot();
  try {
    if (shortsDraftEmpty(d) || JSON.stringify(d) === shortsDraftBaseline) localStorage.removeItem(shortsDraftKey());
    else localStorage.setItem(shortsDraftKey(), JSON.stringify({ ...d, savedAt: Date.now() }));
  } catch (e) {}
}

function scheduleShortsDraft() {
  if (shortsDraftTimer) clearTimeout(shortsDraftTimer);
  shortsDraftTimer = setTimeout(() => {
    shortsDraftTimer = null;
    saveShortsDraft();
  }, 250);
}

function clearShortsDraft() {
  if (shortsDraftTimer) { clearTimeout(shortsDraftTimer); shortsDraftTimer = null; }
  shortsDraftBaseline = null;
  try { localStorage.removeItem(shortsDraftKey()); } catch (e) {}
}

function isTutorOrAdmin() {
  const u = currentShortsUser();
  return !!(u && (u.role === 'admin' || u.role === 'tutor'));
}

function isAdmin() {
  const u = currentShortsUser();
  return !!(u && u.role === 'admin');
}

async function loadShortsGroups() {
  try {
    const res = await fetch(`${API}/api/groups`, { headers: hdr() });
    if (!res.ok) return;
    const data = await res.json();
    shortsGroups = Array.isArray(data) ? data : (data.groups || data.items || []);
    const sel = document.getElementById('shortsGroup');
    sel.innerHTML = '<option value="">Все группы</option>' +
      shortsGroups.map(g => `<option value="${esc(String(g.id))}">${esc(g.branch_name ? `${g.name} (${g.branch_name})` : g.name)}</option>`).join('');
  } catch (e) {}
}

function activeFilters() {
  const list = [];
  if (document.getElementById('shortsSearch').value.trim()) list.push(document.getElementById('shortsSearch').value.trim());
  if (document.getElementById('shortsGroup').value) {
    const sel = document.getElementById('shortsGroup');
    list.push(sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].textContent : 'группа');
  }
  const from = document.getElementById('shortsDateFrom').value;
  const to = document.getElementById('shortsDateTo').value;
  if (from) list.push(`с ${from}`);
  if (to) list.push(`по ${to}`);
  if (document.getElementById('shortsUsedFilter').value !== '') {
    list.push(document.getElementById('shortsUsedFilter').value === '1' ? 'использованные' : 'не использованные');
  }
  if (document.getElementById('shortsDeltaFilter').value !== '') {
    const v = document.getElementById('shortsDeltaFilter').value;
    list.push(v === '1' ? 'отметка +1 (отлично)' : v === '-1' ? 'отметка −1 (плохо)' : 'отметка 0 (норма)');
  }
  return list;
}

function resetShortsFilters() {
  document.getElementById('shortsSearch').value = '';
  document.getElementById('shortsGroup').value = '';
  document.getElementById('shortsDateFrom').value = '';
  document.getElementById('shortsDateTo').value = '';
  document.getElementById('shortsUsedFilter').value = '';
  document.getElementById('shortsDeltaFilter').value = '';
  document.getElementById('shortsOrder').value = 'desc';
  document.getElementById('shortsDeleted').checked = false;
  clearTimeout(shortsSearchTimer);
  shortsPage = 1;
  loadShorts();
}

async function loadShorts() {
  const list = document.getElementById('shortsList');
  const reqSeq = ++shortsReqSeq;
  const page = shortsPage;
  list.innerHTML = '<div class="lesson-item shorts-skeleton"></div><div class="lesson-item shorts-skeleton"></div><div class="lesson-item shorts-skeleton"></div>';
  document.getElementById('shortsEmpty').style.display = 'none';
  document.getElementById('shortsState').textContent = 'Загрузка…';

  const p = new URLSearchParams();
  p.set('limit', SHORTS_PAGE_SIZE);
  p.set('offset', (page - 1) * SHORTS_PAGE_SIZE);
  const search = document.getElementById('shortsSearch').value.trim();
  if (search) p.set('search', search);
  const group = document.getElementById('shortsGroup').value;
  if (group) p.set('group_id', group);
  const from = document.getElementById('shortsDateFrom').value;
  if (from) p.set('date_from', from);
  const to = document.getElementById('shortsDateTo').value;
  if (to) p.set('date_to', to);
  const used = document.getElementById('shortsUsedFilter').value;
  if (used !== '') p.set('used', used);
  const delta = document.getElementById('shortsDeltaFilter').value;
  if (delta !== '') p.set('delta', delta);
  const order = document.getElementById('shortsOrder').value;
  if (order) p.set('order', order);
  if (document.getElementById('shortsDeleted').checked) p.set('deleted', '1');

  try {
    const res = await fetch(`${API}/api/shorts?${p.toString()}`, { headers: hdr() });
    const data = await res.json().catch(() => ({}));
    if (reqSeq !== shortsReqSeq) return;
    if (!res.ok) { showToast(data.error || 'Не удалось загрузить сообщения'); return; }
    const items = data.items || [];
    shortsTotal = data.total || 0;
    const totalPages = Math.max(1, Math.ceil(shortsTotal / SHORTS_PAGE_SIZE));
    if (page > totalPages) { shortsPage = totalPages; loadShorts(); return; }
    const deletedMode = document.getElementById('shortsDeleted').checked;
    renderShortsList(items, deletedMode);
    const shown = items.length;
    const fromNum = shown ? (page - 1) * SHORTS_PAGE_SIZE + 1 : 0;
    document.getElementById('shortsState').textContent = shown
      ? `Показано ${fromNum}–${fromNum + shown - 1} из ${shortsTotal}`
      : `Найдено 0 из ${shortsTotal}`;
    const filters = activeFilters();
    const hint = document.getElementById('shortsHint');
    hint.textContent = filters.length ? `Фильтры: ${filters.join(', ')}` : '';
    renderPager(document.getElementById('shortsPager'), page, totalPages, pg => { shortsPage = pg; loadShorts(); });
    renderIcons();
  } catch (e) {
    if (reqSeq !== shortsReqSeq) return;
    showToast('Ошибка загрузки: ' + e.message);
  }
}

function highlight(text, term) {
  const safe = esc(text == null ? '' : String(text));
  if (!term) return safe;
  const needle = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!needle) return safe;
  return safe.replace(new RegExp(`(${needle})`, 'gi'), '<mark class="shorts-hit">$1</mark>');
}

function renderShortsList(items, deletedMode) {
  const list = document.getElementById('shortsList');
  const empty = document.getElementById('shortsEmpty');
  shortsLastItems = items;
  shortsLastDeleted = !!deletedMode;
  shortsRowsById.clear();
  items.forEach(it => shortsRowsById.set(String(it.id), it));
  if (!items.length) {
    list.innerHTML = '';
    if (deletedMode) {
      empty.innerHTML = 'В корзине нет сообщений';
    } else if (activeFilters().length) {
      empty.innerHTML = 'По выбранным фильтрам ничего не найдено<br><button type="button" class="btn-primary ghost" id="shortsEmptyReset" style="margin-top:12px">Сбросить фильтры</button>';
      const btn = document.getElementById('shortsEmptyReset');
      if (btn) btn.addEventListener('click', resetShortsFilters);
    } else {
      empty.innerHTML = 'Сообщений пока нет<br><button type="button" class="btn-primary" id="shortsEmptyAdd" style="margin-top:12px">Создать первое сообщение</button>';
      const btn = document.getElementById('shortsEmptyAdd');
      if (btn) btn.addEventListener('click', () => openShortsModal(null));
    }
    empty.style.display = '';
    return;
  }
  empty.style.display = 'none';
  const term = document.getElementById('shortsSearch').value.trim();
  if (shortsCompact) {
    list.innerHTML = compactShortsListHtml(items, term);
    return;
  }
  list.innerHTML = items.map(s => {
    const delta = Number(s.delta || 0);
    const deltaBadge = delta > 0 ? '<span class="delta-badge plus" title="Отметка к занятию: +1 (отлично)">+1</span>'
      : delta < 0 ? '<span class="delta-badge minus" title="Отметка к занятию: −1 (плохо)">−1</span>' : '';
    const topic = s.topic ? `<div class="lesson-topic">${highlight(s.topic, term)}</div>` : '';
    const author = s.author_name || s.author_username || '';
    const usageDate = s.used_at ? fmtDateOnlyIso(String(s.used_at).slice(0, 10)) : '';
    const usage = s.used
      ? `<button type="button" class="usage-chip on" data-toggle-used title="Снять отметку об использовании"><i data-lucide="check-circle-2"></i>${usageDate ? ` ${usageDate}` : ' Использовано'}</button>`
      : `<button type="button" class="usage-chip" data-toggle-used title="Отметить как использованное"><i data-lucide="circle"></i> Не использовано</button>`;
    const actions = deletedMode
      ? (isAdmin()
        ? '<button type="button" class="btn-link" data-restore>Восстановить</button><button type="button" class="btn-link danger" data-permanent>Удалить окончательно</button>'
        : '')
      : '<button type="button" class="btn-link" data-edit>Редактировать</button><button type="button" class="btn-link danger" data-del>В корзину</button>';
    const authorHtml = author
      ? `<span class="lesson-author" title="Автор: ${esc(author)}"><span class="lesson-author-av">${esc(author.charAt(0).toUpperCase())}</span><span class="lesson-author-name">${esc(author)}</span></span>`
      : '';
    return `<div class="lesson-item shorts-item" data-short-id="${s.id}">
      <div class="lesson-item-head">
        <span class="lesson-group">${highlight(s.resident || '', term)}</span>
        <span class="lesson-when"><i data-lucide="calendar" style="width:16px;height:16px;vertical-align:-3px"></i>${esc(String(s.lesson_date || '').slice(0, 10))}</span>
        ${deltaBadge}
        <span class="shorts-actions">${actions}</span>
      </div>
      ${topic}
      <div class="lesson-text">${highlight(s.message || '', term)}</div>
      <div class="shorts-author">
        ${authorHtml}
        ${usage}
      </div>
    </div>`;
  }).join('');
}

function compactShortsListHtml(items, term) {
  const groups = [];
  const byKey = new Map();
  items.forEach(s => {
    const date = s.lesson_date ? String(s.lesson_date).slice(0, 10) : '';
    const topic = s.topic ? String(s.topic) : '';
    const key = `${date} ${topic}`;
    let rows = byKey.get(key);
    if (!rows) { rows = []; byKey.set(key, rows); groups.push({ date, topic, rows }); }
    rows.push(s);
  });
  return groups.map(g => {
    const head = `<div class="lesson-topic shorts-compact-topic">
      <span class="shorts-compact-date">${g.date ? fmtDateOnlyIso(g.date) : '—'}</span>
      ${g.topic ? `<span class="shorts-compact-topic-name">${highlight(g.topic, term)}</span>` : ''}
    </div>`;
    const rows = g.rows.map(s => `<div class="shorts-compact-row" data-short-id="${s.id}">
      <span class="shorts-compact-name">${highlight(s.resident || '', term)}</span>
      <span class="shorts-compact-sep">-</span>
      <span class="shorts-compact-text">${highlight(s.message || '', term)}</span>
    </div>`).join('');
    return `<div class="shorts-compact-group">${head}${rows}</div>`;
  }).join('');
}

function onShortsListClick(e) {
  const edit = e.target.closest('[data-edit]');
  if (edit) { openShortsModal(shortsRowsById.get(edit.closest('.shorts-item').dataset.shortId)); return; }
  const del = e.target.closest('[data-del]');
  if (del) { delShorts(del.closest('.shorts-item').dataset.shortId); return; }
  const restore = e.target.closest('[data-restore]');
  if (restore) { restoreShorts(restore.closest('.shorts-item').dataset.shortId); return; }
  const permanent = e.target.closest('[data-permanent]');
  if (permanent) { permanentShorts(permanent.closest('.shorts-item').dataset.shortId); return; }
  const toggle = e.target.closest('[data-toggle-used]');
  if (toggle) { toggleUsed(toggle.closest('.shorts-item').dataset.shortId); return; }
}

document.getElementById('shortsList').addEventListener('click', onShortsListClick);

async function restoreShorts(id) {
  if (!confirm('Восстановить сообщение из корзины?')) return;
  try {
    const res = await fetch(`${API}/api/shorts/${id}/restore`, { method: 'PUT', headers: hdr() });
    if (!res.ok) { const err = await res.json().catch(() => ({})); showToast(err.error || 'Ошибка'); return; }
    await loadShorts();
    showToast('Сообщение восстановлено');
  } catch (e) { showToast('Ошибка: ' + e.message); }
}

async function permanentShorts(id) {
  if (!confirm('Удалить сообщение навсегда? Действие необратимо.')) return;
  try {
    const res = await fetch(`${API}/api/shorts/${id}/permanent`, { method: 'DELETE', headers: hdr() });
    if (!res.ok) { const err = await res.json().catch(() => ({})); showToast(err.error || 'Ошибка'); return; }
    await loadShorts();
    showToast('Сообщение удалено навсегда');
  } catch (e) { showToast('Ошибка: ' + e.message); }
}

async function toggleUsed(id) {
  const row = shortsRowsById.get(String(id));
  if (!row) return;
  const next = !row.used;
  try {
    const res = await fetch(`${API}/api/shorts/${id}`, {
      method: 'PUT',
      headers: hdrJson(),
      body: JSON.stringify({ used: next, used_at: next ? todayIso() : null })
    });
    if (!res.ok) { const err = await res.json().catch(() => ({})); showToast(err.error || 'Ошибка'); return; }
    // Update only the current element's UI instead of reloading entire page
    const chip = row.querySelector('[data-toggle-used]');
    if (chip) {
      if (next) {
        chip.classList.add('on');
        chip.innerHTML = '<i data-lucide="check-circle-2"></i> Использовано';
        chip.title = 'Снять отметку об использовании';
      } else {
        chip.classList.remove('on');
        chip.innerHTML = '<i data-lucide="circle"></i> Не использовано';
        chip.title = 'Отметить как использованное';
      }
      renderIcons();
    }
    showToast(next ? 'Отмечено как использованное' : 'Отметка снята');
  } catch (e) { showToast('Ошибка: ' + e.message); }
}

function openShortsModal(row) {
  editingId = row ? row.id : null;
  document.getElementById('shortsModalTitle').textContent = row ? `Сообщение #${row.id}` : 'Новое сообщение';
  document.getElementById('shortsLinesHint').textContent = row
    ? 'Только текст сообщения'
    : 'Формат: ФИО - текст или ФИО — текст; опц. −1/+1';
  document.getElementById('shortsDate').value = row ? String(row.lesson_date || '').slice(0, 10) : todayIso();
  document.getElementById('shortsTopic').value = row ? (row.topic || '') : '';
  document.getElementById('shortsResident').value = row ? (row.resident || '') : '';
  document.getElementById('shortsResidentField').style.display = row ? '' : 'none';
  document.getElementById('shortsModalUsed').checked = row ? !!row.used : false;
  document.getElementById('shortsUsedAt').value = row && row.used_at ? String(row.used_at).slice(0, 10) : '';
  const usedDisplay = row ? '' : 'none';
  document.getElementById('shortsUsedField').style.display = usedDisplay;
  document.getElementById('shortsUsedAtField').style.display = usedDisplay;
  const deltaField = document.getElementById('shortsDeltaField');
  if (row && isTutorOrAdmin()) {
    deltaField.style.display = '';
    setShortsDelta(Number(row.delta || 0));
  } else {
    deltaField.style.display = 'none';
    setShortsDelta(0);
  }
  document.getElementById('shortsLines').value = row ? (row.message || '') : '';
  shortsDraftBaseline = JSON.stringify(shortsDraftSnapshot());
  const draft = readShortsDraft();
  const restored = !!(draft && (draft.editingId || null) === editingId && !shortsDraftEmpty(draft));
  if (restored) {
    document.getElementById('shortsDate').value = draft.date || document.getElementById('shortsDate').value;
    document.getElementById('shortsTopic').value = draft.topic || '';
    document.getElementById('shortsResident').value = draft.resident || '';
    document.getElementById('shortsLines').value = draft.lines || '';
    document.getElementById('shortsModalUsed').checked = !!draft.used;
    document.getElementById('shortsUsedAt').value = draft.usedAt || '';
    if (row && isTutorOrAdmin()) setShortsDelta(Number(draft.delta || 0));
  }
  updateShortsLinesCount();
  document.getElementById('shortsModal').classList.add('open');
  setTimeout(() => document.getElementById('shortsLines').focus(), 40);
  if (restored) showToast('Восстановлен сохранённый черновик');
  renderIcons();
}

function updateShortsLinesCount() {
  const el = document.getElementById('shortsLinesCount');
  if (!el) return;
  const n = document.getElementById('shortsLines').value.split('\n').filter(l => l.trim()).length;
  el.textContent = n ? `Строк: ${n}` : '';
}

function closeModal(keepDraft) {
  if (keepDraft) saveShortsDraft();
  else clearShortsDraft();
  document.getElementById('shortsModal').classList.remove('open');
  shortsDraftBaseline = null;
}

async function saveShorts() {
  const date = document.getElementById('shortsDate').value.trim();
  const topic = document.getElementById('shortsTopic').value.trim() || null;
  const linesText = document.getElementById('shortsLines').value.trim();
  const residentOverride = document.getElementById('shortsResident').value.trim() || null;
  const used = document.getElementById('shortsModalUsed').checked;
  let usedAt = document.getElementById('shortsUsedAt').value.trim() || null;
  if (used && !usedAt) usedAt = todayIso();
  if (!used) usedAt = null;

  if (!date) { showToast('Укажите дату занятия'); return; }
  if (!linesText) { showToast('Укажите текст сообщения(я)'); return; }

  let residentFromLine = residentOverride || '';
  const lines = linesText.split('\n');
  const parsed = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^(.+?)\s*[-—]\s*(.+)$/);
    if (match) {
      parsed.push({ resident: match[1].trim(), message: match[2].trim() });
      if (!residentFromLine) residentFromLine = match[1].trim();
    } else {
      parsed.push({ resident: residentOverride || 'Не указан', message: trimmed });
      if (!residentFromLine) residentFromLine = residentOverride || 'Не указан';
    }
  }
  if (!parsed.length) { showToast('Нет сообщений для добавления'); return; }

  const saveBtn = document.getElementById('shortsSave');
  saveBtn.disabled = true;
  try {
    let res;
    if (editingId) {
      const resident = residentOverride || parsed[0].resident || 'Не указан';
      const message = parsed.map(p => p.message).join('\n');
      res = await fetch(`${API}/api/shorts/${editingId}`, {
        method: 'PUT',
        headers: hdrJson(),
        body: JSON.stringify({ resident, lesson_date: date, topic, message, used, used_at: usedAt, delta: shortsDelta })
      });
    } else {
      res = await fetch(`${API}/api/shorts`, {
        method: 'POST',
        headers: hdrJson(),
        body: JSON.stringify({ lesson_date: date, topic, lines: linesText, resident: residentOverride })
      });
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      showToast(err.error || 'Ошибка');
      return;
    }
    closeModal(false);
    shortsPage = 1;
    await loadShorts();
    showToast(editingId ? 'Сообщение обновлено' : 'Сообщения добавлены');
  } catch (e) {
    showToast('Ошибка: ' + e.message);
  } finally {
    saveBtn.disabled = false;
  }
}

async function delShorts(id) {
  if (!confirm('Переместить сообщение в корзину?')) return;
  try {
    const res = await fetch(`${API}/api/shorts/${id}`, { method: 'DELETE', headers: hdr() });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      showToast(err.error || 'Ошибка');
      return;
    }
    await loadShorts();
    showToast('Сообщение перемещено в корзину');
  } catch (e) {
    showToast('Ошибка: ' + e.message);
  }
}

let shortsAiBusy = false;

async function loadShortsAiModels() {
  const [mineRes, optRes] = await Promise.allSettled([
    fetch(`${API}/api/user-settings`, { headers: hdr() }),
    fetch(`${API}/api/ai/profiles/options`, { headers: hdr() })
  ]);
  const result = { native: 'Нативная', active: 'native', profiles: [], personal: [] };
  if (optRes.status === 'fulfilled' && optRes.value.ok) {
    const d = await optRes.value.json().catch(() => ({}));
    if (d.native?.model) result.native = `Нативная — ${d.native.model}`;
    result.active = d.active || 'native';
    if (Array.isArray(d.profiles)) result.profiles = d.profiles;
  }
  if (mineRes.status === 'fulfilled' && mineRes.value.ok) {
    const d = await mineRes.value.json().catch(() => ({}));
    let arr = [];
    try { arr = JSON.parse(d.settings?.feedback_models || '[]'); } catch (e) { arr = []; }
    if (Array.isArray(arr)) result.personal = arr.filter(m => m && m.id);
  }
  return result;
}

function shortsAiNativeOption(label) {
  const o = document.createElement('option');
  o.value = 'native';
  o.textContent = label;
  return o;
}

function shortsAiOptgroup(label, items) {
  const grp = document.createElement('optgroup');
  grp.label = label;
  items.forEach(m => {
    const o = document.createElement('option');
    o.value = m.id;
    o.textContent = [m.name, m.model].filter(Boolean).join(' — ');
    grp.appendChild(o);
  });
  return grp;
}

async function openShortsAi() {
  const src = document.getElementById('aiSourceText');
  src.value = document.getElementById('shortsLines').value;
  document.getElementById('aiSuggestion').textContent = '';
  document.getElementById('aiCorrectModal').classList.add('open');
  const sel = document.getElementById('aiModelSelect');
  const keep = sel.value;
  try {
    const models = await loadShortsAiModels();
    sel.innerHTML = '';
    if (isAdmin()) {
      if (models.personal.length) sel.appendChild(shortsAiOptgroup('Мои модели', models.personal));
      const sys = shortsAiOptgroup('Системные', models.profiles);
      sys.insertBefore(shortsAiNativeOption(models.native), sys.firstChild);
      sel.appendChild(sys);
    } else {
      sel.appendChild(shortsAiNativeOption(models.native));
      if (models.personal.length) sel.appendChild(shortsAiOptgroup('Мои модели', models.personal));
    }
    sel.value = keep && [...sel.options].some(o => o.value === keep) ? keep
      : ([...sel.options].some(o => o.value === models.active) ? models.active : 'native');
  } catch (e) {
    sel.innerHTML = '<option value="native">Нативная</option>';
  }
}

function closeShortsAi() {
  document.getElementById('aiCorrectModal').classList.remove('open');
}

async function improveShortsAi() {
  if (shortsAiBusy) return;
  const text = document.getElementById('aiSourceText').value.trim();
  if (!text) { showToast('Нет текста для улучшения'); return; }
  const suggestionEl = document.getElementById('aiSuggestion');
  const btn = document.getElementById('aiImproveBtn');
  shortsAiBusy = true;
  btn.disabled = true;
  suggestionEl.textContent = 'Обработка...';
  try {
    const res = await fetch(`${API}/api/shorts/ai-correct`, {
      method: 'POST',
      headers: hdrJson(),
      body: JSON.stringify({ text, profile: document.getElementById('aiModelSelect').value })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Ошибка ИИ');
    }
    const data = await res.json();
    suggestionEl.textContent = data.suggestion || text;
  } catch (e) {
    suggestionEl.textContent = 'Ошибка: ' + e.message;
    showToast('ИИ недоступен: ' + e.message);
  } finally {
    shortsAiBusy = false;
    btn.disabled = false;
  }
}

function acceptShortsAi() {
  const suggestion = document.getElementById('aiSuggestion').textContent;
  if (suggestion && suggestion !== 'Обработка...' && !suggestion.startsWith('Ошибка:')) {
    document.getElementById('shortsLines').value = suggestion;
    updateShortsLinesCount();
    scheduleShortsDraft();
  }
  closeShortsAi();
}

function setShortsNavOpen(open) {
  document.body.classList.toggle('shorts-nav-open', !!open);
  const overlay = document.getElementById('shortsNavOverlay');
  if (overlay) overlay.hidden = !open;
  const btn = document.getElementById('shortsMenuBtn');
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

const shortsMenuBtn = document.getElementById('shortsMenuBtn');
const shortsNavOverlay = document.getElementById('shortsNavOverlay');
const shortsSidebar = document.getElementById('sidebar');
if (shortsMenuBtn) shortsMenuBtn.addEventListener('click', () => setShortsNavOpen(!document.body.classList.contains('shorts-nav-open')));
if (shortsNavOverlay) shortsNavOverlay.addEventListener('click', () => setShortsNavOpen(false));
if (shortsSidebar) {
  shortsSidebar.addEventListener('click', e => {
    if (!document.body.classList.contains('shorts-nav-open')) return;
    if (e.target.closest('.nav-dot')) return;
    if (e.target.closest('a')) setShortsNavOpen(false);
  });
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.body.classList.contains('shorts-nav-open')) setShortsNavOpen(false);
});
const shortsMobileMq = window.matchMedia('(max-width: 900px)');
const syncShortsViewport = () => {
  if (shortsMobileMq.matches) document.documentElement.classList.remove('sidebar-collapsed');
  else setShortsNavOpen(false);
};
if (shortsMobileMq.addEventListener) shortsMobileMq.addEventListener('change', syncShortsViewport);
syncShortsViewport();

init();