let allStudents = [];
let allGroups = [];
let groupOptionsLoaded = false;
let sPage = 1;
let showHiddenStudents = false;
const S_PAGE_SIZE = 25;
let sSearchTimer = null;
let aSearchTimer = null;
let attachGroupLoaded = false;
let faceRefs = [];
let facePhotos = [];
let faceSimilar = [];
let faceProfilePhoto = '';
const FACE_CANDIDATE_MIN = 0.5;
const stuBaseline = new Map();

function stuPlural(n, one, few, many) {
  const m10 = Math.abs(n) % 10;
  const m100 = Math.abs(n) % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

async function loadGroupOptions(sel, selected) {
  if (!groupOptionsLoaded) {
    const res = await fetch(`${API}/api/groups`, { headers: hdr() });
    allGroups = await res.json();
    groupOptionsLoaded = true;
    const filt = document.getElementById('studentGroupFilter');
    if (filt && filt.options.length <= 1) {
      filt.innerHTML = `<option value="">Все группы</option>` +
        allGroups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('');
    }
  }
  if (sel) {
    sel.innerHTML = `<option value="">— не привязана —</option>` +
      allGroups.map(g => `<option value="${g.id}" ${selected == g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('');
  }
}

async function loadStudents() {
  const res = await fetch(`${API}/api/students`, { headers: hdr() });
  allStudents = await res.json();
  renderStudents();
}

function studentInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'У';
  const a = parts[0].charAt(0);
  const b = parts.length > 1 ? parts[1].charAt(0) : (parts[0].length > 1 ? parts[0].charAt(1) : '');
  return (a + b).toUpperCase();
}

function photoFullSrc(p) {
  if (!p) return '';
  return p.startsWith('/') ? `${API}${p}` : p;
}

function setStudentAvatar(el, path, name) {
  if (!el) return;
  if (path) {
    el.classList.remove('empty');
    el.dataset.studentPhoto = path;
    el.title = 'Увеличить фото';
    el.innerHTML = `<img src="${esc(studentThumbSrc(path))}" alt="" loading="lazy">`;
    const img = el.querySelector('img');
    if (img) img.addEventListener('error', () => setStudentAvatar(el, '', name), { once: true });
  } else {
    el.classList.add('empty');
    delete el.dataset.studentPhoto;
    el.title = 'Фото не загружено — нажмите, чтобы загрузить';
    el.innerHTML = `<span>${esc(studentInitials(name))}</span>`;
  }
}

async function syncStudentAvatar(id, photoPath) {
  const el = document.getElementById(`savatar-${id}`);
  if (!el) return;
  const nameInput = document.getElementById(`sname-${id}`);
  const name = nameInput ? nameInput.value : '';
  if (photoPath !== undefined) {
    setStudentAvatar(el, photoPath || '', name);
    return;
  }
  try {
    const res = await fetch(`${API}/api/students/${id}/photos`, { headers: hdr() });
    if (!res.ok) return;
    const data = await res.json();
    setStudentAvatar(el, data.photo_path || '', name);
  } catch (err) {}
}

const STUDENT_STATUS_LABELS = { active: 'Учится', paused: 'Приостановлен', left: 'Ушёл' };

function studentStatusValue(s) {
  return STUDENT_STATUS_LABELS[s.status] ? s.status : 'active';
}

function studentStatusOptions(current) {
  const cur = studentStatusValue({ status: current });
  return Object.entries(STUDENT_STATUS_LABELS)
    .map(([value, label]) => `<option value="${value}"${value === cur ? ' selected' : ''}>${label}</option>`)
    .join('');
}

function renderStudents() {
  const q = document.getElementById('studentSearch').value.trim().toLowerCase();
  const gid = document.getElementById('studentGroupFilter').value;
  const hidden = allStudents.filter(s => studentStatusValue(s) !== 'active').length;
  const visible = showHiddenStudents ? allStudents : allStudents.filter(s => studentStatusValue(s) === 'active');
  let filtered = q ? visible.filter(s => s.name.toLowerCase().includes(q)) : visible;
  if (gid) filtered = filtered.filter(s => String(s.group_id) === gid);
  const totalPages = Math.max(1, Math.ceil(filtered.length / S_PAGE_SIZE));
  if (sPage > totalPages) sPage = 1;
  const slice = filtered.slice((sPage - 1) * S_PAGE_SIZE, sPage * S_PAGE_SIZE);
  const list = document.getElementById('studentList');
  stuBaseline.clear();
  if (!slice.length) {
    const filtering = !!(q || gid);
    const onlyHidden = !filtering && !showHiddenStudents && hidden > 0 && !visible.length;
    list.innerHTML = `
      <div class="stu-empty">
        <div class="stu-empty-ic"><i data-lucide="${filtering ? 'search' : onlyHidden ? 'eye' : 'users'}"></i></div>
        <b>${filtering ? 'Ничего не найдено' : onlyHidden ? 'Все ученики скрыты' : 'Список учеников пуст'}</b>
        <p>${filtering
          ? 'Измените поисковый запрос или выберите другую группу.'
          : onlyHidden
            ? 'У всех учеников статус «Приостановлен» или «Ушёл». Включите «Показывать скрытых», чтобы увидеть их.'
            : 'Добавьте первого ученика полем выше — или загрузите список целиком через «Пакетное добавление».'}</p>
        ${filtering ? '<button type="button" class="btn-link" data-stu-reset="1"><i data-lucide="filter-x"></i>Сбросить фильтры</button>' : ''}
        ${onlyHidden ? '<button type="button" class="btn-link" data-stu-show-hidden="1"><i data-lucide="eye"></i>Показать скрытых</button>' : ''}
      </div>`;
  } else {
    list.innerHTML = slice.map(s => `
      <div class="item stu-item${studentStatusValue(s) === 'active' ? '' : ' is-inactive'}" data-student-id="${s.id}">
        <button type="button" class="student-avatar" id="savatar-${s.id}" data-avatar-student="${s.id}" aria-label="Фото ученика"></button>
        <div class="stu-body">
          <div class="stu-name-row">
            <input class="name-input student-name-input" id="sname-${s.id}" value="${pfE(s.name)}" aria-label="Имя ученика">
            <span class="stu-flag"><i data-lucide="alert-circle"></i>Не сохранено</span>
          </div>
          <div class="stu-meta">
            <span class="stu-meta-label" aria-hidden="true"><i data-lucide="users"></i></span>
            <select class="group-select" id="sgroup-${s.id}" aria-label="Группа ученика"></select>
            <span class="stu-meta-label" aria-hidden="true"><i data-lucide="user-check"></i></span>
            <select class="stu-status-select" id="sstatus-${s.id}" aria-label="Статус ученика">${studentStatusOptions(studentStatusValue(s))}</select>
          </div>
        </div>
        <div class="student-actions stu-actions">
          <button class="btn-save" data-save-student="${s.id}" title="Сохранить изменения (Enter)"><i data-lucide="check"></i>Сохранить</button>
          <button class="btn-link stu-open" data-open-student="${s.id}" title="Страница ученика: профиль, журнал, короткие сообщения и обратная связь"><i data-lucide="graduation-cap"></i>Страница</button>
          <button class="btn-link stu-soft" data-profile-data="${s.id}" title="Данные профиля: заполняют разделы страницы профиля в архиве"><i data-lucide="user-cog"></i>Профиль</button>
          <button class="icon-btn" type="button" data-more-student="${s.id}" title="Ещё действия" aria-label="Ещё действия" aria-expanded="false"><i data-lucide="more-horizontal"></i></button>
          <div class="stu-menu" role="menu">
            <button type="button" class="stu-menu-item" data-profile-student="${s.id}" role="menuitem"><i data-lucide="download"></i><span class="stu-menu-label">Скачать архив (ZIP)</span></button>
            <button type="button" class="stu-menu-item" data-faces-student="${s.id}" data-faces-name="${pfE(s.name)}" role="menuitem"><i data-lucide="scan-face"></i>Лица и эталоны</button>
            <button type="button" class="stu-menu-item" data-export-student="${pfE(s.name)}" role="menuitem"><i data-lucide="file-archive"></i>ZIP-отчёт по работам</button>
            <button type="button" class="stu-menu-item" data-md-report-student="${s.id}" data-md-report-name="${pfE(s.name)}" role="menuitem"><i data-lucide="file-text"></i>Markdown-отчёт для ИИ</button>
            <button type="button" class="stu-menu-item" data-copy-student="${pfE(s.name)}" role="menuitem"><i data-lucide="link"></i>Скопировать ссылку</button>
            <div class="stu-menu-sep"></div>
            <button type="button" class="stu-menu-item stu-menu-danger" data-del-student="${s.id}" role="menuitem"><i data-lucide="trash-2"></i>Удалить ученика</button>
          </div>
        </div>
      </div>
    `).join('');
    slice.forEach(s => {
      setStudentAvatar(document.getElementById(`savatar-${s.id}`), s.photo_path, s.name);
      loadGroupOptions(document.getElementById(`sgroup-${s.id}`), s.group_id);
      stuBaseline.set(s.id, { name: s.name, group: String(s.group_id || ''), status: studentStatusValue(s) });
    });
  }
  if (list.querySelector('[data-lucide]')) renderIcons();
  syncStudentFilters();
  renderStuCount(filtered.length, visible.length, hidden);
  renderPager(document.getElementById('pager'), sPage, totalPages, goStudentPage);
}

function renderStuCount(shown, visibleTotal, hidden) {
  const el = document.getElementById('studentsCount');
  if (!el) return;
  const hiddenNote = hidden ? ` · неактивных ${hidden}` : '';
  if (!shown) {
    el.textContent = `Не найдено из ${visibleTotal}${hiddenNote}`;
    return;
  }
  if (shown !== visibleTotal) {
    el.textContent = `Показано ${shown} из ${visibleTotal}${hiddenNote}`;
    return;
  }
  const base = showHiddenStudents ? allStudents : allStudents.filter(s => studentStatusValue(s) === 'active');
  const groups = new Set(base.map(s => s.group_id).filter(v => v !== null && v !== undefined && v !== '')).size;
  el.textContent = `${visibleTotal} ${stuPlural(visibleTotal, 'ученик', 'ученика', 'учеников')} · ${groups} ${stuPlural(groups, 'группа', 'группы', 'групп')}${hiddenNote}`;
}

function syncStudentFilters() {
  const q = document.getElementById('studentSearch').value.trim();
  const gid = document.getElementById('studentGroupFilter').value;
  document.getElementById('studentSearchClear').hidden = !q;
  document.getElementById('studentFilterReset').hidden = !q && !gid && !showHiddenStudents;
}

function resetStudentFilters() {
  document.getElementById('studentSearch').value = '';
  document.getElementById('studentGroupFilter').value = '';
  showHiddenStudents = false;
  const hiddenToggle = document.getElementById('showHiddenStudents');
  if (hiddenToggle) hiddenToggle.checked = false;
  sPage = 1;
  syncStudentFilters();
  renderStudents();
}

function closeStuMenus() {
  document.querySelectorAll('.stu-item.is-open').forEach(row => {
    row.classList.remove('is-open');
    const btn = row.querySelector('[data-more-student]');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  });
}

function syncStudentDirty(id) {
  const row = document.querySelector(`.stu-item[data-student-id="${id}"]`);
  const nameEl = document.getElementById(`sname-${id}`);
  const groupEl = document.getElementById(`sgroup-${id}`);
  const statusEl = document.getElementById(`sstatus-${id}`);
  if (!row || !nameEl || !groupEl || !statusEl) return;
  const base = stuBaseline.get(id);
  const dirty = !!base && (nameEl.value.trim() !== base.name || String(groupEl.value) !== base.group || statusEl.value !== base.status);
  row.classList.toggle('is-dirty', dirty);
}

function goStudentPage(p) {
  sPage = p;
  renderStudents();
}

async function addStudent() {
  const input = document.getElementById('newStudent');
  const name = input.value.trim();
  if (!name) return;
  const res = await fetch(`${API}/api/students`, { method: 'POST', headers: hdrJson(), body: JSON.stringify({ name }) });
  if (res.ok) { input.value = ''; loadStudents(); fillAutocomplete(); showToast(`Добавлен: ${name}`); }
  else { const e = await res.json(); alert(e.error); }
}

async function saveStudent(id) {
  const name = document.getElementById(`sname-${id}`).value.trim();
  if (!name) { showToast('Имя ученика не может быть пустым', true); return; }
  const group_id = document.getElementById(`sgroup-${id}`).value;
  const status = studentStatusValue({ status: document.getElementById(`sstatus-${id}`).value });
  const res = await fetch(`${API}/api/students/${id}`, { method: 'PUT', headers: hdrJson(), body: JSON.stringify({ name, group_id, status }) });
  if (res.ok) {
    loadStudents();
    fillAutocomplete();
    if (status !== 'active' && !showHiddenStudents) showToast(`Сохранено: ${name} — скрыт из списка`);
    else showToast(`Сохранено: ${name}`);
  }
  else { const e = await res.json(); alert(e.error); }
}

let exportPendingName = null;

function openExportModal(name) {
  exportPendingName = name;
  document.getElementById('exportName').textContent = name;
  document.getElementById('exportForm').reset();
  document.getElementById('exportDateFrom').value = '';
  document.getElementById('expEntries').checked = true;
  document.getElementById('expReports').checked = true;
  document.getElementById('expPhotos').checked = true;
  document.getElementById('expCaptions').checked = true;
  document.getElementById('expFiles').checked = true;
  document.getElementById('expDates').checked = true;
  document.getElementById('exportModal').classList.add('open');
}

function closeExportModal() {
  document.getElementById('exportModal').classList.remove('open');
  exportPendingName = null;
}

function onExportPhotosToggle() {
  const on = document.getElementById('expPhotos').checked;
  document.getElementById('expCaptions').disabled = !on;
}

async function exportStudent(name, opts) {
  showToast(`Формируем отчёт: ${name}...`);
  try {
    const q = new URLSearchParams({ name });
    if (opts.dateFrom) q.set('date_from', opts.dateFrom);
    if (opts.dateTo) q.set('date_to', opts.dateTo);
    q.set('include_entries', opts.entries ? '1' : '0');
    q.set('include_reports', opts.reports === false ? '0' : '1');
    q.set('include_photos', opts.photos ? '1' : '0');
    q.set('include_captions', opts.captions ? '1' : '0');
    q.set('include_files', opts.files ? '1' : '0');
    q.set('show_dates', opts.dates ? '1' : '0');
    const res = await fetch(`${API}/api/export/student?${q}`, { headers: hdr() });
    if (!res.ok) {
      const e = await res.json();
      alert(e.error || 'Не удалось сформировать отчёт');
      return;
    }
    const blob = await res.blob();
    downloadBlob(blob, `student_${safeWindowsName(name)}_report.zip`);
    showToast(`Готово: ${name}`);
  } catch (err) {
    alert('Ошибка при формировании отчёта');
  }
}

async function submitExport() {
  const name = exportPendingName;
  if (!name) return;
  const captionsEl = document.getElementById('expCaptions');
  const opts = {
    entries: document.getElementById('expEntries').checked,
    reports: document.getElementById('expReports').checked,
    photos: document.getElementById('expPhotos').checked,
    files: document.getElementById('expFiles').checked,
    captions: captionsEl.checked && !captionsEl.disabled,
    dates: document.getElementById('expDates').checked,
    dateFrom: document.getElementById('exportDateFrom').value,
    dateTo: document.getElementById('exportDateTo').value,
  };
  if (!opts.entries && !opts.photos && !opts.files) {
    alert('Выберите хотя бы одну категорию: записи, фото или файлы');
    return;
  }
  if (opts.dateFrom && opts.dateTo && opts.dateFrom > opts.dateTo) {
    alert('Дата «С» позже даты «По»');
    return;
  }
  closeExportModal();
  await exportStudent(name, opts);
}

async function exportStudentProfile(id) {
  const s = allStudents.find(x => x.id === id);
  if (!s) return;
  const btn = document.querySelector(`[data-profile-student="${id}"]`);
  const label = btn ? btn.querySelector('.stu-menu-label') : null;
  const prev = label ? label.textContent : '';
  if (btn && label) { btn.disabled = true; label.textContent = 'Готовим...'; }
  showToast(`Формируем профиль: ${s.name}...`);
  try {
    const res = await fetch(`${API}/api/export/student?name=${encodeURIComponent(s.name)}`, { headers: hdr() });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      showToast(e.error || 'Не удалось сформировать профиль');
      return;
    }
    const blob = await res.blob();
    downloadBlob(blob, `profile_${safeWindowsName(s.name)}_${todayIso()}.zip`);
    showToast(`Готово: ${s.name}`);
  } catch (err) {
    showToast('Ошибка при формировании профиля');
  } finally {
    if (btn && label) { btn.disabled = false; label.textContent = prev; }
  }
}

let mdReportStudentId = null;
let mdReportStudentName = '';
let mdReportMarkdown = '';
let mdReportAiItems = [];
let mdReportAiSelected = null;

function openMdReport(id, name) {
  mdReportStudentId = id;
  mdReportStudentName = name || '';
  mdReportMarkdown = '';
  document.getElementById('mdReportName').textContent = mdReportStudentName;
  document.getElementById('mdReportDateFrom').value = '';
  document.getElementById('mdReportDateTo').value = '';
  document.getElementById('mdReportBody').innerHTML = '';
  const status = document.getElementById('mdReportStatus');
  status.textContent = '';
  status.classList.remove('is-error');
  mdReportAiItems = [];
  mdReportAiSelected = null;
  const aiStatus = document.getElementById('mdReportAiStatus');
  aiStatus.textContent = '';
  aiStatus.classList.remove('is-error');
  renderMdReportAiHistory();
  renderMdReportAiDetail(null);
  document.getElementById('mdReportModal').classList.add('open');
  loadMdReport();
  loadMdReportAi();
  loadMdReportAiModels().catch(() => {});
}

function closeMdReport() {
  document.getElementById('mdReportModal').classList.remove('open');
  mdReportStudentId = null;
  mdReportStudentName = '';
  mdReportMarkdown = '';
  mdReportAiItems = [];
  mdReportAiSelected = null;
}

function renderMdReport(markdown) {
  const body = document.getElementById('mdReportBody');
  if (typeof WhatIDoMD !== 'undefined' && WhatIDoMD && typeof WhatIDoMD.render === 'function') {
    body.innerHTML = WhatIDoMD.render(markdown);
  } else {
    body.innerHTML = `<pre class="stu-report-raw">${esc(markdown)}</pre>`;
  }
}

async function loadMdReport() {
  if (!mdReportStudentId) return;
  const from = document.getElementById('mdReportDateFrom').value;
  const to = document.getElementById('mdReportDateTo').value;
  const status = document.getElementById('mdReportStatus');
  if (from && to && from > to) {
    status.textContent = 'Дата «С» позже даты «По»';
    status.classList.add('is-error');
    return;
  }
  status.classList.remove('is-error');
  status.textContent = 'Формируем отчёт...';
  const buildBtn = document.getElementById('mdReportBuildBtn');
  buildBtn.disabled = true;
  const q = new URLSearchParams();
  if (from) q.set('date_from', from);
  if (to) q.set('date_to', to);
  const qs = q.toString();
  try {
    const res = await fetch(`${API}/api/students/${mdReportStudentId}/md-report${qs ? '?' + qs : ''}`, { headers: hdr() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      status.textContent = data.error || 'Не удалось сформировать отчёт';
      status.classList.add('is-error');
      document.getElementById('mdReportBody').innerHTML = '';
      mdReportMarkdown = '';
      return;
    }
    mdReportMarkdown = data.markdown || '';
    renderMdReport(mdReportMarkdown);
    status.textContent = `Готово · символов: ${mdReportMarkdown.length}`;
  } catch (err) {
    status.textContent = 'Ошибка при формировании отчёта';
    status.classList.add('is-error');
  } finally {
    buildBtn.disabled = false;
  }
}

function copyMdReport() {
  if (!mdReportMarkdown) { showToast('Отчёт ещё не сформирован', true); return; }
  copyText(mdReportMarkdown);
}

function downloadMdReport() {
  if (!mdReportMarkdown) { showToast('Отчёт ещё не сформирован', true); return; }
  const blob = new Blob([mdReportMarkdown], { type: 'text/markdown;charset=utf-8' });
  downloadBlob(blob, `report_${safeWindowsName(mdReportStudentName || 'student')}_${todayIso()}.md`);
}

function canDeleteMdReportAi(item) {
  return !!(item && (isAdmin() || (currentUser && item.author_id === currentUser.id)));
}

function renderMdReportAiHistory() {
  const box = document.getElementById('mdReportAiHistory');
  if (!box) return;
  const sysActive = mdReportAiSelected ? '' : ' is-active';
  let html = `<button type="button" class="stu-report-ai-chip${sysActive}" data-md-ai="system" title="Системный Markdown-отчёт по ученику">
      <span class="stu-report-ai-chip-top"><span class="stu-report-ai-chip-date">Системный</span></span>
      <span class="stu-report-ai-chip-text">Отчёт по системе</span>
    </button>`;
  html += mdReportAiItems.map(it => {
    const when = it.created_at ? fmtDateTime(it.created_at) : '';
    const active = mdReportAiSelected && mdReportAiSelected.id === it.id ? ' is-active' : '';
    const text = (it.summary || 'Без резюме').slice(0, 120);
    const del = canDeleteMdReportAi(it)
      ? `<span class="stu-report-ai-chip-del" role="button" tabindex="0" data-md-ai-del="${it.id}" title="Удалить отчёт" aria-label="Удалить отчёт"><i data-lucide="trash-2"></i></span>`
      : '';
    return `<button type="button" class="stu-report-ai-chip${active}" data-md-ai="${it.id}" title="${esc(text)}">
      <span class="stu-report-ai-chip-top"><span class="stu-report-ai-chip-date">${esc(when)}</span>${del}</span>
      <span class="stu-report-ai-chip-text">${esc(text)}</span>
    </button>`;
  }).join('');
  if (!mdReportAiItems.length) {
    html += '<span class="stu-report-ai-empty">ИИ-отчётов пока нет — нажмите «ИИ-отчёт».</span>';
  }
  box.innerHTML = html;
  renderIcons();
}

function syncMdReportView() {
  const view = document.getElementById('mdReportAiView');
  const body = document.getElementById('mdReportBody');
  const system = !mdReportAiSelected;
  if (view) view.hidden = system;
  if (body) body.hidden = !system;
}

function selectMdReportSystem() {
  mdReportAiSelected = null;
  renderMdReportAiHistory();
  renderMdReportAiDetail(null);
}

function renderMdReportAiDetail(item) {
  const meta = document.getElementById('mdReportAiMeta');
  const summary = document.getElementById('mdReportAiSummary');
  const body = document.getElementById('mdReportAiBody');
  syncMdReportView();
  if (!item) {
    meta.textContent = '';
    summary.hidden = true;
    summary.textContent = '';
    body.innerHTML = '';
    return;
  }
  const parts = [];
  if (item.created_at) parts.push(fmtDateTime(item.created_at));
  parts.push(item.date_from || item.date_to
    ? `период: ${item.date_from || 'начало'} — ${item.date_to || 'сейчас'}`
    : 'за весь период');
  if (item.model) parts.push('модель: ' + item.model);
  if (item.author_name) parts.push(item.author_name);
  meta.textContent = parts.join(' · ');
  if (item.summary) {
    summary.hidden = false;
    summary.textContent = item.summary;
  } else {
    summary.hidden = true;
    summary.textContent = '';
  }
  const md = item.report || item.summary || '';
  if (typeof WhatIDoMD !== 'undefined' && WhatIDoMD && typeof WhatIDoMD.render === 'function') {
    body.innerHTML = WhatIDoMD.render(md);
  } else {
    body.innerHTML = `<pre class="stu-report-raw">${esc(md)}</pre>`;
  }
}

function mdReportErrText(err) {
  const msg = err && err.message ? err.message : String(err);
  return err && err.name && err.name !== 'Error' ? `${err.name}: ${msg}` : msg;
}

function mdReportModelOption(label) {
  const opt = document.createElement('option');
  opt.value = 'native';
  opt.textContent = label;
  return opt;
}

function mdReportModelGroup(label, list) {
  const group = document.createElement('optgroup');
  group.label = label;
  list.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = [m.name, m.model].filter(Boolean).join(' — ');
    group.appendChild(opt);
  });
  return group;
}

function fillMdReportAiModels(models) {
  const sel = document.getElementById('mdReportAiModel');
  if (!sel) return;
  const keep = sel.value;
  sel.innerHTML = '';
  sel.appendChild(mdReportModelOption(models.native));
  if (models.personal.length) sel.appendChild(mdReportModelGroup('Мои модели', models.personal));
  if (models.profiles.length) sel.appendChild(mdReportModelGroup('Системные', models.profiles));
  const wanted = keep || models.active;
  sel.value = [...sel.options].some(o => o.value === wanted) ? wanted : 'native';
}

async function loadMdReportAiModels() {
  const models = { native: 'Нативная', active: 'native', profiles: [], personal: [] };
  const [mineRes, optRes] = await Promise.allSettled([
    fetch(`${API}/api/user-settings`, { headers: hdr() }),
    fetch(`${API}/api/ai/profiles/options`, { headers: hdr() }),
  ]);
  if (optRes.status === 'fulfilled' && optRes.value.ok) {
    const d = await optRes.value.json().catch(() => ({}));
    if (d.native && d.native.model) models.native = 'Нативная — ' + d.native.model;
    models.active = d.active || 'native';
    if (Array.isArray(d.profiles)) models.profiles = d.profiles;
  }
  if (mineRes.status === 'fulfilled' && mineRes.value.ok) {
    const d = await mineRes.value.json().catch(() => ({}));
    let arr = [];
    try { arr = JSON.parse((d.settings && d.settings.feedback_models) || '[]'); } catch (e) { arr = []; }
    if (Array.isArray(arr)) models.personal = arr.filter(m => m && m.id);
  }
  fillMdReportAiModels(models);
}

async function loadMdReportAi() {
  if (!mdReportStudentId) return;
  const status = document.getElementById('mdReportAiStatus');
  status.classList.remove('is-error');
  try {
    const res = await fetch(`${API}/api/students/${mdReportStudentId}/ai-reports`, { headers: hdr() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      status.textContent = data.error || 'Не удалось загрузить ИИ-отчёты';
      status.classList.add('is-error');
      return;
    }
    mdReportAiItems = Array.isArray(data.items) ? data.items : [];
    renderMdReportAiHistory();
    renderMdReportAiDetail(mdReportAiSelected);
  } catch (err) {
    console.error('loadMdReportAi:', err);
    status.textContent = `Ошибка загрузки ИИ-отчётов: ${mdReportErrText(err)}`;
    status.classList.add('is-error');
  }
}

async function selectMdReportAi(reportId) {
  if (!mdReportStudentId) return;
  const status = document.getElementById('mdReportAiStatus');
  status.classList.remove('is-error');
  status.textContent = 'Загружаем...';
  try {
    const res = await fetch(`${API}/api/students/${mdReportStudentId}/ai-reports/${reportId}`, { headers: hdr() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      status.textContent = data.error || 'Не удалось загрузить отчёт';
      status.classList.add('is-error');
      return;
    }
    mdReportAiSelected = data.item || null;
    renderMdReportAiHistory();
    renderMdReportAiDetail(mdReportAiSelected);
    status.textContent = '';
  } catch (err) {
    console.error('selectMdReportAi:', err);
    status.textContent = `Ошибка загрузки отчёта: ${mdReportErrText(err)}`;
    status.classList.add('is-error');
  }
}

async function generateMdReportAi() {
  if (!mdReportStudentId) return;
  const from = document.getElementById('mdReportDateFrom').value;
  const to = document.getElementById('mdReportDateTo').value;
  const status = document.getElementById('mdReportAiStatus');
  if (from && to && from > to) {
    status.textContent = 'Дата «С» позже даты «По»';
    status.classList.add('is-error');
    return;
  }
  status.classList.remove('is-error');
  status.textContent = 'Генерируем отчёт моделью... это может занять несколько минут';
  const btn = document.getElementById('mdReportAiBtn');
  btn.disabled = true;
  try {
    const bodyData = {};
    if (from) bodyData.date_from = from;
    if (to) bodyData.date_to = to;
    bodyData.profile = document.getElementById('mdReportAiModel').value || 'native';
    const res = await fetch(`${API}/api/students/${mdReportStudentId}/ai-reports`, {
      method: 'POST',
      headers: hdrJson(),
      body: JSON.stringify(bodyData),
    });
    const raw = await res.text();
    let data = {};
    if (raw) {
      try { data = JSON.parse(raw); } catch { data = {}; }
    }
    if (!res.ok) {
      const detail = data.error || raw.replace(/\s+/g, ' ').trim().slice(0, 300);
      status.textContent = `Не удалось сгенерировать отчёт (HTTP ${res.status})${detail ? ': ' + detail : ''}`;
      status.classList.add('is-error');
      return;
    }
    const item = data.item || null;
    if (item) {
      mdReportAiItems = [item, ...mdReportAiItems.filter(x => x.id !== item.id)];
      mdReportAiSelected = item;
      renderMdReportAiHistory();
      renderMdReportAiDetail(item);
    }
    status.textContent = 'Готово';
  } catch (err) {
    console.error('generateMdReportAi:', err);
    const aborted = err && (err.name === 'AbortError' || /abort/i.test(err.message || ''));
    status.textContent = aborted
      ? 'Ошибка при генерации отчёта: запрос прерван (вероятно, соединение оборвал прокси или истёк таймаут ожидания) — попробуйте ещё раз'
      : `Ошибка при генерации отчёта: ${mdReportErrText(err)}`;
    status.classList.add('is-error');
  } finally {
    btn.disabled = false;
  }
}

async function deleteMdReportAi(reportId) {
  if (!mdReportStudentId || !reportId) return;
  if (!confirm('Удалить ИИ-отчёт?')) return;
  const status = document.getElementById('mdReportAiStatus');
  status.classList.remove('is-error');
  try {
    const res = await fetch(`${API}/api/students/${mdReportStudentId}/ai-reports/${reportId}`, { method: 'DELETE', headers: hdr() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      status.textContent = data.error || 'Не удалось удалить отчёт';
      status.classList.add('is-error');
      return;
    }
    mdReportAiItems = mdReportAiItems.filter(x => x.id !== reportId);
    if (mdReportAiSelected && mdReportAiSelected.id === reportId) mdReportAiSelected = null;
    renderMdReportAiHistory();
    renderMdReportAiDetail(mdReportAiSelected);
    status.textContent = 'Отчёт удалён';
  } catch (err) {
    console.error('deleteMdReportAi:', err);
    status.textContent = `Ошибка удаления отчёта: ${mdReportErrText(err)}`;
    status.classList.add('is-error');
  }
}

let profileDataId = null;
let profilePhotos = [];
let pfState = null;
let pfBaseline = '';
let pfActiveTab = 'general';
let achRecords = [];
let achTypes = [];
let achEditId = null;

const PF_CONTACT_ICONS = ['mail', 'send', 'phone', 'github', 'globe', 'link', 'at-sign'];

function pfE(s) {
  return esc(s === null || s === undefined ? '' : String(s)).replace(/"/g, '&quot;');
}

function pfBlankState() {
  return { tags: [], contacts: [], skills: [], achievements: [], experience: [], education: [] };
}

function pfStr(v) {
  return v === null || v === undefined ? '' : String(v);
}

function pfInt(v) {
  const s = pfStr(v).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isInteger(n) ? n : NaN;
}

function pfInput(kind, i, f, row, o) {
  const cls = `pf-f${o.span ? ' ' + o.span : ''}`;
  return `<label class="${cls}"><span>${esc(o.label)}</span>` +
    `<input type="text" data-pf="${kind}.${i}.${f}" value="${pfE(row[f])}" placeholder="${pfE(o.ph || '')}"${o.max ? ` maxlength="${o.max}"` : ''}></label>`;
}

function pfNum(kind, i, f, row, o) {
  const cls = `pf-f${o.span ? ' ' + o.span : ''}`;
  return `<label class="${cls}"><span>${esc(o.label)}</span>` +
    `<input type="text" inputmode="numeric" data-pf-num data-pf="${kind}.${i}.${f}" value="${pfE(row[f])}" placeholder="0–100"></label>`;
}

function pfArea(kind, i, f, row, o) {
  return `<label class="pf-f pf-row-wide"><span>${esc(o.label)}</span>` +
    `<textarea data-pf="${kind}.${i}.${f}" placeholder="${pfE(o.ph || '')}"${o.max ? ` maxlength="${o.max}"` : ''}>${esc(pfStr(row[f]))}</textarea></label>`;
}

function pfDel() {
  return `<button type="button" class="icon-btn pf-row-del" data-pf-del title="Удалить строку"><i data-lucide="trash-2"></i></button>`;
}

function pfMeter(kind, i, field, raw) {
  const n = Number(pfStr(raw).trim());
  const w = pfStr(raw).trim() !== '' && Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
  return `<div class="pf-meter pf-row-wide" data-pf-meter="${kind}.${i}.${field}"><i style="width:${w}%"></i></div>`;
}

function pfErr(text) {
  return `<span class="pf-err">${esc(text)}</span>`;
}

function pfRenderSkills() {
  const wrap = document.getElementById('pfSkills');
  if (!wrap) return;
  wrap.innerHTML = pfState.skills.map((s, i) => `
    <div class="pf-row" data-pf-kind="skills" data-pf-idx="${i}">
      <div class="pf-row-head pf-row-wide">Навык ${i + 1}</div>
      ${pfInput('skills', i, 'group', s, { label: 'Группа', span: 'pf-mid', ph: 'Вёрстка', max: 80 })}
      ${pfInput('skills', i, 'name', s, { label: 'Навык', span: 'pf-media-lg', ph: 'HTML5 · семантика', max: 120 })}
      ${pfInput('skills', i, 'level', s, { label: 'Уровень', span: 'pf-mid', ph: 'Изучен', max: 40 })}
      ${pfNum('skills', i, 'value', s, { label: 'Прогресс, %', span: 'pf-mid' })}
      ${pfMeter('skills', i, 'value', s.value)}
      ${pfDel()}
      ${pfErr('Прогресс — целое число от 0 до 100')}
    </div>`).join('');
}

function pfRenderAchievements() {
  const wrap = document.getElementById('pfAchievements');
  if (!wrap) return;
  wrap.innerHTML = pfState.achievements.map((a, i) => `
    <div class="pf-row" data-pf-kind="achievements" data-pf-idx="${i}">
      ${pfInput('achievements', i, 'value', { value: a }, { label: 'Достижение', span: 'pf-row-wide', ph: 'Победа на хакатоне Digital City', max: 200 })}
      ${pfDel()}
    </div>`).join('');
}

function pfRenderExperience() {
  const wrap = document.getElementById('pfExperience');
  if (!wrap) return;
  wrap.innerHTML = pfState.experience.map((e, i) => `
    <div class="pf-row" data-pf-kind="experience" data-pf-idx="${i}">
      <div class="pf-row-head pf-row-wide">Проект / место работы ${i + 1}</div>
      ${pfInput('experience', i, 'title', e, { label: 'Заголовок', span: 'pf-row-wide', ph: 'Хакатон Digital City', max: 160 })}
      ${pfInput('experience', i, 'company', e, { label: 'Организация', span: 'pf-media-lg', max: 160 })}
      ${pfInput('experience', i, 'period', e, { label: 'Период', span: 'pf-media-lg', ph: 'Март 2024', max: 80 })}
      ${pfInput('experience', i, 'date', e, { label: 'Дата', span: 'pf-mid', ph: '03.2024', max: 40 })}
      ${pfInput('experience', i, 'badge', e, { label: 'Бейдж', span: 'pf-mid', ph: '2 место', max: 40 })}
      ${pfArea('experience', i, 'description', e, { label: 'Описание', ph: 'Прототип карты заявок', max: 800 })}
      ${pfInput('experience', i, 'tags', e, { label: 'Теги через запятую', span: 'pf-row-wide', ph: 'Vue 3, Leaflet', max: 400 })}
      ${pfDel()}
    </div>`).join('');
}

function pfRenderEducation() {
  const wrap = document.getElementById('pfEducation');
  if (!wrap) return;
  wrap.innerHTML = pfState.education.map((m, i) => `
    <div class="pf-row" data-pf-kind="education" data-pf-idx="${i}">
      <div class="pf-row-head pf-row-wide">Модуль ${i + 1}</div>
      ${pfInput('education', i, 'module', m, { label: 'Тема модуля', span: 'pf-media-lg', ph: 'JavaScript: основы языка', max: 200 })}
      ${pfNum('education', i, 'progress', m, { label: 'Прогресс, %', span: 'pf-mid' })}
      ${pfInput('education', i, 'grade', m, { label: 'Оценка', span: 'pf-mid', ph: '4,7', max: 80 })}
      ${pfInput('education', i, 'teacher', m, { label: 'Преподаватель', span: 'pf-media-lg', max: 150 })}
      ${pfMeter('education', i, 'progress', m.progress)}
      ${pfDel()}
      ${pfErr('Прогресс — целое число от 0 до 100')}
    </div>`).join('');
}

function pfContactIconOptions(current) {
  const list = current && !PF_CONTACT_ICONS.includes(current) ? [current, ...PF_CONTACT_ICONS] : PF_CONTACT_ICONS;
  return list.map(n => `<option value="${pfE(n)}"${current === n ? ' selected' : ''}>${esc(n)}</option>`).join('');
}

function pfRenderContacts() {
  const wrap = document.getElementById('pfContacts');
  if (!wrap) return;
  wrap.innerHTML = pfState.contacts.map((c, i) => `
    <div class="pf-row" data-pf-kind="contacts" data-pf-idx="${i}">
      <label class="pf-f pf-mid"><span>Иконка</span>
        <select data-pf="contacts.${i}.icon">${pfContactIconOptions(c.icon)}</select>
      </label>
      ${pfInput('contacts', i, 'label', c, { label: 'Подпись', span: 'pf-media-lg', ph: '@nickname', max: 120 })}
      ${pfInput('contacts', i, 'href', c, { label: 'Ссылка', span: 'pf-media-lg', ph: 'https://t.me/nickname', max: 500 })}
      ${pfDel()}
      ${pfErr('Ссылка должна начинаться с http://, https://, mailto:, tel:, / или # — либо быть email')}
    </div>`).join('');
}

function pfRenderTags() {
  const wrap = document.getElementById('pfTags');
  if (!wrap) return;
  wrap.innerHTML = pfState.tags.map((t, i) => `
    <span class="pf-chip">${esc(t)}<button type="button" data-pf-tag-del="${i}" title="Убрать тег">✕</button></span>`).join('');
}

function pfRenderCounts() {
  const set = (id, n) => { const el = document.getElementById(id); if (el) el.textContent = n ? String(n) : ''; };
  set('pfCountSkills', pfState.skills.length);
  set('pfCountAbout', pfState.achievements.length + pfState.experience.length + pfState.education.length);
  set('pfCountContacts', pfState.contacts.length);
}

function pfRenderAll() {
  pfRenderTags();
  pfRenderSkills();
  pfRenderAchievements();
  pfRenderExperience();
  pfRenderEducation();
  pfRenderContacts();
  pfRenderCounts();
  renderIcons();
}

function pfUpdateMeters() {
  document.querySelectorAll('#profileDataModal [data-pf-meter]').forEach(m => {
    const input = document.querySelector(`#profileDataModal [data-pf="${m.dataset.pfMeter}"]`);
    if (!input) return;
    const s = input.value.trim();
    const n = Number(s);
    const w = s !== '' && Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
    const bar = m.firstElementChild;
    if (bar) bar.style.width = w + '%';
  });
}

function pfUpdateCounters() {
  const pair = (id, max) => {
    const el = document.getElementById(id);
    const inp = document.getElementById(id.replace('Count', ''));
    if (!el || !inp) return;
    const n = inp.value.length;
    el.textContent = `${n} / ${max}`;
    el.classList.toggle('warn', n > max * 0.9);
  };
  pair('pfBioCount', 2000);
  pair('pfQuoteCount', 300);
}

function pfSetTab(tab) {
  pfActiveTab = tab;
  document.querySelectorAll('#pfTabs .pf-tab').forEach(b => b.classList.toggle('is-active', b.dataset.pfTab === tab));
  document.querySelectorAll('#profileDataModal .pf-pane').forEach(p => p.classList.toggle('is-active', p.dataset.pfPane === tab));
  const body = document.querySelector('#profileDataModal .pf-body');
  if (body) body.scrollTop = 0;
}

function pfMarkDirty() {
  const st = document.getElementById('pfSaveHint');
  if (!st || !pfState) return;
  const dirty = JSON.stringify(collectProfile()) !== pfBaseline;
  st.classList.toggle('dirty', dirty);
  st.innerHTML = dirty ? '<i data-lucide="triangle-alert"></i>Есть несохранённые изменения' : '';
  if (dirty) renderIcons();
}

function pfRenderHeadAvatar(photoPath, name) {
  const el = document.getElementById('pfHeadAvatar');
  if (!el) return;
  if (photoPath) el.innerHTML = `<img src="${esc(studentThumbSrc(photoPath))}" alt="">`;
  else el.textContent = studentInitials(name);
}

function openProfileData(id) {
  profileDataId = id;
  pfState = pfBlankState();
  const known = allStudents.find(s => s.id === id);
  document.getElementById('profileDataTitle').textContent = (known && known.name) || 'Загрузка…';
  pfRenderHeadAvatar('', known && known.name);
  pfRenderAll();
  pfUpdateCounters();
  pfSetTab('general');
  const saveBtn = document.getElementById('profileDataSaveBtn');
  saveBtn.disabled = true;
  document.getElementById('profileDataModal').classList.add('open');
  loadGroupOptions();
  loadStudentPhotos(id);
  resetAchForm();
  loadAchRecords(id);
  loadAchTypes();
  fetch(`${API}/api/students/${id}/profile`, { headers: hdr() })
    .then(r => (r.ok ? r.json() : Promise.reject(new Error('load'))))
    .then(data => {
      fillProfileForm(data.profile, data.name, data.photo_path);
      saveBtn.disabled = false;
    })
    .catch(() => {
      fillProfileForm(null, (known && known.name) || 'Профиль ученика', '');
      showToast('Не удалось загрузить профиль, сохранение недоступно', true);
    });
}

function closeProfileData(skipCheck) {
  if (!skipCheck && pfState && JSON.stringify(collectProfile()) !== pfBaseline) {
    if (!confirm('Есть несохранённые изменения. Закрыть без сохранения?')) return false;
  }
  document.getElementById('profileDataModal').classList.remove('open');
  profileDataId = null;
  pfState = null;
  return true;
}

function achTypeSelect(selected) {
  const act = achTypes.filter(t => t.is_active);
  const opts = ['<option value="">Выберите тип…</option>'].concat(
    act.map(t => `<option value="${pfE(t.name)}"${selected === t.name ? ' selected' : ''}>${esc(t.name)}</option>`)
  );
  if (selected && !act.some(t => t.name === selected)) {
    opts.push(`<option value="${pfE(selected)}" selected>${esc(selected)} (недоступен)</option>`);
  }
  return opts.join('');
}

function openAchForm(rec) {
  const form = document.getElementById('pfAchForm');
  if (!form) return;
  achEditId = rec ? rec.id : null;
  document.getElementById('pfAchType').innerHTML = achTypeSelect(rec ? rec.type_name : '');
  document.getElementById('pfAchValue').value = rec ? (rec.value || '') : '';
  document.getElementById('pfAchDate').value = rec ? (rec.achieved_at || '') : todayIso();
  document.getElementById('pfAchNote').value = rec ? (rec.note || '') : '';
  form.hidden = false;
  document.getElementById('pfAchType').focus();
}

function resetAchForm() {
  const form = document.getElementById('pfAchForm');
  if (form) form.hidden = true;
  achEditId = null;
}

function pfAchItemHtml(a) {
  return `<div class="pf-ach-row">
    <div class="pf-ach-main">
      <div class="pf-ach-top">
        <span class="pf-ach-type">${esc(a.type_name)}</span>
        ${a.value ? `<b class="pf-ach-value">${esc(a.value)}</b>` : ''}
        <span class="pf-ach-when">${a.achieved_at ? esc(fmtDateOnlyIso(a.achieved_at)) : ''}</span>
      </div>
      ${a.note ? `<div class="pf-ach-note">${esc(a.note)}</div>` : ''}
    </div>
    <div class="pf-ach-acts">
      <button type="button" class="icon-btn" data-ach-edit="${a.id}" title="Редактировать"><i data-lucide="pencil"></i></button>
      <button type="button" class="icon-btn" data-ach-del="${a.id}" title="Удалить"><i data-lucide="trash-2"></i></button>
    </div>
  </div>`;
}

function pfAchRender() {
  const wrap = document.getElementById('pfAchRecords');
  if (!wrap) return;
  wrap.innerHTML = achRecords.length ? achRecords.map(pfAchItemHtml).join('') : '<div class="pf-ach-empty">Достижений пока нет</div>';
  const cnt = document.getElementById('pfCountAch');
  if (cnt) cnt.textContent = achRecords.length ? String(achRecords.length) : '';
  renderIcons();
}

async function loadAchRecords(id) {
  achRecords = [];
  pfAchRender();
  try {
    const res = await fetch(`${API}/api/students/${id}/achievements`, { headers: hdr() });
    const d = await res.json();
    achRecords = res.ok && Array.isArray(d.items) ? d.items : [];
  } catch {
    achRecords = [];
  }
  pfAchRender();
}

async function loadAchTypes() {
  try {
    const res = await fetch(`${API}/api/achievement-types`, { headers: hdr() });
    const d = await res.json();
    achTypes = res.ok && Array.isArray(d.items) ? d.items : [];
  } catch {
    achTypes = [];
  }
  const form = document.getElementById('pfAchForm');
  if (form && !form.hidden && achEditId == null) {
    document.getElementById('pfAchType').innerHTML = achTypeSelect('');
  }
}

async function onAchSubmit(e) {
  e.preventDefault();
  if (!profileDataId) return;
  const typeName = document.getElementById('pfAchType').value.trim();
  if (!typeName) { showToast('Выберите тип достижения', true); return; }
  const body = {
    type_name: typeName,
    value: document.getElementById('pfAchValue').value.trim(),
    achieved_at: document.getElementById('pfAchDate').value || null,
    note: document.getElementById('pfAchNote').value.trim(),
  };
  const btn = document.getElementById('pfAchSaveBtn');
  btn.disabled = true;
  try {
    const url = achEditId
      ? `${API}/api/students/${profileDataId}/achievements/${achEditId}`
      : `${API}/api/students/${profileDataId}/achievements`;
    const res = await fetch(url, {
      method: achEditId ? 'PUT' : 'POST',
      headers: { ...hdr(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Не удалось сохранить достижение');
    }
    showToast(achEditId ? 'Достижение обновлено' : 'Достижение добавлено');
    resetAchForm();
    await loadAchRecords(profileDataId);
  } catch (err) {
    showToast(err.message || 'Не удалось сохранить достижение', true);
  } finally {
    btn.disabled = false;
  }
}

async function openStudentFaces(id, name) {
  profileDataId = id;
  faceRefs = [];
  facePhotos = [];
  faceSimilar = [];
  faceProfilePhoto = '';
  renderFaceProfileBtn();
  document.getElementById('studentFacesName').textContent = name || '';
  renderFaceRefs();
  renderFacePhotos();
  renderFaceSimilar();
  document.getElementById('studentFacesModal').classList.add('open');
  await Promise.all([loadFaceRefs(id), loadFacePhotos(id), loadFaceProfilePhoto(id), loadStudentsList(id)]);
}

async function loadStudentsList(id) {
  try {
    const res = await fetch(`${API}/api/students`, { headers: hdr() });
    if (res.ok) {
      const data = await res.json();
      allStudents = Array.isArray(data) ? data : (data.items || []);
    }
  } catch {
    /* при ошибке используем ранее загруженные данные, если есть */
  }
}

function closeStudentFaces() {
  document.getElementById('studentFacesModal').classList.remove('open');
  profileDataId = null;
  faceRefs = [];
  facePhotos = [];
  faceSimilar = [];
  faceProfilePhoto = '';
  renderFaceProfileBtn();
}

function renderFaceProfileBtn() {
  const btn = document.getElementById('faceRefProfileBtn');
  if (btn) btn.hidden = !faceProfilePhoto;
}

async function loadFaceProfilePhoto(id) {
  faceProfilePhoto = '';
  try {
    const res = await fetch(`${API}/api/students/${id}/photos`, { headers: hdr() });
    if (!res.ok) return;
    const data = await res.json();
    const photos = Array.isArray(data.photos) ? data.photos : [];
    const main = typeof data.photo_path === 'string' && data.photo_path.startsWith('/uploads/') ? data.photo_path : '';
    const first = photos.find(p => typeof p.photo_path === 'string' && p.photo_path.startsWith('/uploads/'));
    faceProfilePhoto = main || (first ? first.photo_path : '');
  } catch {
    faceProfilePhoto = '';
  } finally {
    if (profileDataId === id) renderFaceProfileBtn();
  }
}

async function loadFaceRefs(id) {
  try {
    const res = await fetch(`${API}/api/students/${id}/face-refs`, { headers: hdr() });
    if (!res.ok) {
      renderFaceRefs();
      return;
    }
    const data = await res.json();
    faceRefs = data.refs || [];
    renderFaceRefs();
  } catch {
    faceRefs = [];
    renderFaceRefs();
  }
}

function studentThumbSrc(p) {
  if (typeof p === 'string' && p.startsWith('/uploads/')) return `${API}/uploads/thumb/${p.slice('/uploads/'.length)}`;
  return thumbSrc(p);
}

function renderFaceRefs() {
  const wrap = document.getElementById('faceRefsList');
  if (!wrap) return;
  const cnt = document.getElementById('faceRefsCount');
  if (cnt) cnt.textContent = String(faceRefs.length);
  if (!faceRefs.length) {
    wrap.innerHTML = '<span class="face-empty">Эталонов пока нет — распознавание по этому ученику работать не будет</span>';
    return;
  }
  wrap.innerHTML = faceRefs.map(r => `
    <div class="face-ref">
      <img src="${esc(studentThumbSrc(r.photo_path))}" alt="" loading="lazy">
      <button type="button" class="pf-del" data-face-ref-del="${r.id}" title="Удалить эталон">✕</button>
    </div>
  `).join('');
}

function refreshFacesAfterRefChange() {
  const id = profileDataId;
  if (!id) return;
  setTimeout(() => {
    if (profileDataId === id) loadFacePhotos(id);
  }, 2500);
}

async function addFaceRef(file) {
  if (!profileDataId || !file) return;
  if (!file.type.startsWith('image/')) {
    showToast('Можно загружать только изображения');
    return;
  }
  showToast('Ищем лицо на фото...');
  const fd = new FormData();
  fd.append('photo', file);
  try {
    const res = await fetch(`${API}/api/students/${profileDataId}/face-refs`, { method: 'POST', headers: hdr(), body: fd });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Не удалось добавить эталон');
      return;
    }
    faceRefs.push(data);
    renderFaceRefs();
    showToast('Эталон добавлен, пересчитываем лица на всех фото...');
    refreshFacesAfterRefChange();
  } catch {
    showToast('Не удалось добавить эталон');
  }
}

async function addFaceRefFromProfile() {
  if (!profileDataId) return;
  showToast('Ищем лица на фото профиля...');
  try {
    const res = await fetch(`${API}/api/students/${profileDataId}/face-refs/from-profile`, { method: 'POST', headers: hdr() });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Не удалось добавить эталон');
      return;
    }
    const refs = Array.isArray(data.refs) ? data.refs : [];
    faceRefs.push(...refs);
    faceProfilePhoto = '';
    renderFaceProfileBtn();
    renderFaceRefs();
    const skipped = Number(data.skipped) || 0;
    showToast(`Добавлено эталонов: ${refs.length}${skipped ? ` (без лица: ${skipped})` : ''}. Пересчитываем лица на всех фото...`);
    refreshFacesAfterRefChange();
  } catch {
    showToast('Не удалось добавить эталон');
  }
}

async function delFaceRef(refId) {
  try {
    const res = await fetch(`${API}/api/students/${profileDataId}/face-refs/${refId}`, { method: 'DELETE', headers: hdr() });
    if (!res.ok) {
      showToast('Не удалось удалить эталон');
      return;
    }
    faceRefs = faceRefs.filter(r => r.id !== refId);
    renderFaceRefs();
    showToast('Эталон удалён, пересчитываем лица...');
    refreshFacesAfterRefChange();
    if (profileDataId) loadFaceProfilePhoto(profileDataId);
  } catch {
    showToast('Не удалось удалить эталон');
  }
}

async function loadFacePhotos(id) {
  try {
    const res = await fetch(`${API}/api/students/${id}/face-photos`, { headers: hdr() });
    if (!res.ok) {
      renderFacePhotos();
      return;
    }
    const data = await res.json();
    facePhotos = data.photos || [];
    faceSimilar = data.similar || [];
    renderFacePhotos();
    renderFaceSimilar();
  } catch {
    facePhotos = [];
    faceSimilar = [];
    renderFacePhotos();
    renderFaceSimilar();
  }
}

function facePhotoHref(p) {
  if (p.source_type === 'entry') return `journal.html#entry-${p.source_id}`;
  return 'photos.html';
}

const facePctOf = v => Math.round((Number(v) || 0) * 100) + '%';

function faceShotHTML(p, i, opts) {
  const score = opts.manual ? 'вручную' : facePctOf(p.confidence);
  const cls = opts.similar ? 'face-score' : 'face-score ' + (opts.manual ? 'manual' : 'auto');
  return `
    <div class="face-shot${opts.similar ? ' is-similar' : ''}">
      <img src="${esc(studentThumbSrc(p.path))}" data-face-shot="${i}" alt="" loading="lazy">
      <span class="${cls}">${esc(score)}</span>
      <a class="face-src" href="${facePhotoHref(p)}">${esc(p.group_name || (p.source_type === 'entry' ? 'Запись' : 'Группа'))}</a>
    </div>
  `;
}

function renderFacePhotos() {
  const wrap = document.getElementById('facePhotosList');
  if (!wrap) return;
  const cnt = document.getElementById('faceFoundCount');
  if (cnt) cnt.textContent = facePhotos.length ? String(facePhotos.length) : '0';
  if (!facePhotos.length) {
    wrap.innerHTML = '<span class="face-empty">Пока нет фото, где лицо ученика привязано</span>';
    return;
  }
  wrap.innerHTML = facePhotos.map((p, i) => faceShotHTML(p, i, { manual: p.manual, similar: false })).join('');
}

function faceSimilarRowHTML(p, i) {
  const cur = profileDataId;
  const same = s => String(s.id) === String(cur);
  const students = allStudents.slice().sort((a, b) => {
    if (same(a)) return -1;
    if (same(b)) return 1;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
  const hasSel = students.some(same);
  const opts = students.map(s => `<option value="${s.id}"${same(s) ? ' selected' : ''}>${esc(s.name)}${s.group_name ? ' — ' + esc(s.group_name) : ''}</option>`).join('');
  return `
    <div class="face-similar-row">
      <div class="face-shot is-similar">
        <img src="${esc(studentThumbSrc(p.path))}" data-face-shot="${i}" alt="" loading="lazy">
        <span class="face-score">${facePctOf(p.score)}</span>
        <a class="face-src" href="${facePhotoHref(p)}">${esc(p.group_name || (p.source_type === 'entry' ? 'Запись' : 'Группа'))}</a>
      </div>
      <div class="face-assign-wrap">
        <select class="face-assign-select" aria-label="Ученик">
          <option value="">Выберите ученика…</option>
          ${opts}
        </select>
        <button type="button" class="btn-primary face-assign-btn" data-face-assign-btn="${p.face_id}"${hasSel ? '' : ' disabled'}>Привязать</button>
        <span class="face-assign-label">Похоже на ${facePctOf(p.score)}</span>
      </div>
    </div>
  `;
}

function renderFaceSimilar() {
  const wrap = document.getElementById('faceSimilarList');
  if (!wrap) return;
  const cnt = document.getElementById('faceSimilarCount');
  if (cnt) cnt.textContent = faceSimilar.length ? String(faceSimilar.length) : '0';
  if (!faceSimilar.length) {
    wrap.innerHTML = '<span class="face-empty">Похожих непривязанных лиц не найдено</span>';
    return;
  }
  wrap.innerHTML = faceSimilar.map((p, i) => faceSimilarRowHTML(p, i)).join('');
}

let faceViewer = { sourceType: 'group', photoId: null, photoPath: '', faces: [], layout: null, candidateMin: FACE_CANDIDATE_MIN };
let faceAssignFaceId = null;

const faceCandidateMin = () => (Number(faceViewer.candidateMin) > 0 ? Number(faceViewer.candidateMin) : FACE_CANDIDATE_MIN);

async function loadFaceViewerFaces(sourceType, photoId) {
  const res = await fetch(`${API}/api/photos/${sourceType}/${photoId}/faces`, { headers: hdr() });
  if (!res.ok) {
    const err = new Error(res.status === 404 ? 'Фото не найдено' : 'Не удалось загрузить лица');
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  faceViewer.faces = data.faces || [];
  faceViewer.candidateMin = Number(data.candidate_min) > 0 ? Number(data.candidate_min) : FACE_CANDIDATE_MIN;
  faceViewer.imgWidth = Number(data.img_width) || 0;
  faceViewer.imgHeight = Number(data.img_height) || 0;
  return faceViewer;
}

function faceViewerWarn(msg) {
  const el = document.getElementById('faceViewerWarn');
  if (!el) return;
  if (!msg) { el.hidden = true; el.textContent = ''; return; }
  el.hidden = false;
  el.textContent = msg;
}

function checkFaceViewerSync(nw, nh) {
  if (!faceViewer.faces.length || !faceViewer.imgWidth || !faceViewer.imgHeight) { faceViewerWarn(''); return; }
  if (faceViewer.imgWidth === nw && faceViewer.imgHeight === nh) { faceViewerWarn(''); return; }
  faceViewerWarn(`Фото было заменено (было ${faceViewer.imgWidth}×${faceViewer.imgHeight}, стало ${nw}×${nh}) — рамки сохранены в старом масштабе.`);
}

function faceBoxesHTML(nw, nh) {
  if (!nw || !nh) return '';
  return faceViewer.faces.map(f => {
    const matched = Boolean(f.student_id);
    let cls = 'face-box face-box--unassigned';
    let label = 'Не опознано';
    if (matched) {
      cls = 'face-box face-box--matched';
      const name = f.student_name || 'Ученик';
      label = f.manual ? name + ' · вручную' : name + ' · ' + facePctOf(f.confidence);
    } else if (f.best_student_id && f.best_score >= faceCandidateMin()) {
      cls = 'face-box face-box--candidate';
      label = 'Похож: ' + (f.best_student_name || 'ученик') + ' · ' + facePctOf(f.best_score);
    }
    const px = v => (Number(v) || 0);
    const left = (px(f.x) / nw) * 100, top = (px(f.y) / nh) * 100;
    const width = (px(f.w) / nw) * 100, height = (px(f.h) / nh) * 100;
    return `<button type="button" class="${cls}" data-face-box="${f.id}"
      style="left:${left.toFixed(3)}%;top:${top.toFixed(3)}%;width:${width.toFixed(3)}%;height:${height.toFixed(3)}%"
      title="${esc(label)}"><span class="face-box-label">${esc(label)}</span></button>`;
  }).join('');
}

function renderFaceViewer(photoPath) {
  if (faceViewer.layout) window.removeEventListener('resize', faceViewer.layout);
  faceViewer.photoPath = photoPath;
  const body = document.getElementById('faceViewerBody');
  body.innerHTML = `
    <div class="face-stage" id="faceStage">
      <img src="${API}${photoPath}" alt="" id="faceStageImg">
      <div class="face-overlay" id="faceOverlay"></div>
    </div>`;
  const img = document.getElementById('faceStageImg');
  const ov = document.getElementById('faceOverlay');
  ov.innerHTML = '<div class="empty">Загрузка...</div>';
  const layout = () => {
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh) return;
    ov.style.width = img.clientWidth + 'px';
    ov.style.height = img.clientHeight + 'px';
    ov.style.left = img.offsetLeft + 'px';
    ov.style.top = img.offsetTop + 'px';
    ov.innerHTML = faceViewer.faces.length ? faceBoxesHTML(nw, nh) : '<div class="empty">Лиц не найдено</div>';
    checkFaceViewerSync(nw, nh);
  };
  if (img.complete && img.naturalWidth) layout();
  else img.addEventListener('load', layout, { once: true });
  window.addEventListener('resize', layout);
  faceViewer.layout = layout;
}

async function openFaceViewer(sourceType, photoId, photoPath) {
  if (faceViewer.layout) window.removeEventListener('resize', faceViewer.layout);
  faceViewer = { sourceType, photoId, photoPath, faces: [], layout: null, candidateMin: FACE_CANDIDATE_MIN };
  const body = document.getElementById('faceViewerBody');
  body.innerHTML = '<div class="empty">Загрузка...</div>';
  document.getElementById('faceViewerModal').classList.add('open');
  try {
    await loadFaceViewerFaces(sourceType, photoId);
    renderFaceViewer(photoPath);
  } catch (e) {
    body.innerHTML = `<div class="empty">${e.status === 404 ? 'Фото не найдено' : 'Не удалось загрузить лица'}</div>`;
  }
}

async function refreshOpenFaceViewer() {
  if (!faceViewer.photoId) return;
  try {
    await loadFaceViewerFaces(faceViewer.sourceType, faceViewer.photoId);
    renderFaceViewer(faceViewer.photoPath);
  } catch {}
}

function closeFaceViewer() {
  if (faceViewer.layout) window.removeEventListener('resize', faceViewer.layout);
  faceViewerWarn('');
  document.getElementById('faceViewerModal').classList.remove('open');
  faceViewer = { sourceType: 'group', photoId: null, photoPath: '', faces: [], layout: null, candidateMin: FACE_CANDIDATE_MIN };
}

function openFaceAssign(faceId) {
  faceAssignFaceId = faceId;
  const face = faceViewer.faces.find(f => String(f.id) === String(faceId));
  const inp = document.getElementById('faceAssignSearch');
  inp.value = face && !face.student_id && face.best_student_id && face.best_score >= faceCandidateMin()
    ? (face.best_student_name || '')
    : '';
  renderFaceAssignList(inp.value);
  document.getElementById('faceAssignModal').classList.add('open');
}

function renderFaceAssignList(q) {
  const wrap = document.getElementById('faceAssignList');
  const needle = q.trim().toLowerCase();
  const cur = allStudents.find(s => String(s.id) === String(profileDataId)) || {};
  const list = allStudents.filter(s =>
    String(s.name || '').toLowerCase().includes(needle) || String(s.group_name || '').toLowerCase().includes(needle));
  list.sort((a, b) => {
    const own = x => (cur.group_id && String(x.group_id) === String(cur.group_id) ? 0 : 1);
    if (own(a) !== own(b)) return own(a) - own(b);
    return String(a.name || '').localeCompare(String(b.name || ''), 'ru');
  });
  if (!list.length) {
    wrap.innerHTML = '<div class="empty">Ученики не найдены</div>';
    return;
  }
  wrap.innerHTML = list.map(s => `
    <button type="button" class="attach-item" data-face-pick="${s.id}">
      <span class="attach-name">${esc(s.name)}</span>
      <span class="attach-sub">${esc(s.group_name || 'Без группы')}</span>
    </button>
  `).join('');
}

async function assignFaceFromViewer(studentId) {
  if (!faceAssignFaceId) return;
  try {
    const res = await fetch(`${API}/api/photo-faces/${faceAssignFaceId}/assign`, {
      method: 'PUT',
      headers: hdrJson(),
      body: JSON.stringify({ student_id: studentId }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      showToast(d.error || 'Не удалось сохранить привязку', true);
      return;
    }
    showToast(studentId ? 'Лицо привязано' : 'Привязка снята');
    document.getElementById('faceAssignModal').classList.remove('open');
    await refreshOpenFaceViewer();
    if (profileDataId) await loadFacePhotos(profileDataId);
  } catch {
    showToast('Не удалось сохранить привязку', true);
  }
}

async function loadStudentPhotos(id) {
  try {
    const res = await fetch(`${API}/api/students/${id}/photos`, { headers: hdr() });
    if (!res.ok) return;
    const data = await res.json();
    profilePhotos = data.photos || [];
    document.getElementById('pfPhoto').value = data.photo_path || '';
    renderStudentPhotos();
  } catch (err) {
    profilePhotos = [];
  }
}

function renderStudentPhotos() {
  const wrap = document.getElementById('pfPhotos');
  if (!wrap) return;
  const main = document.getElementById('pfPhoto').value.trim();
  pfRenderHeadAvatar(main, document.getElementById('profileDataTitle').textContent);
  if (!profilePhotos.length) {
    wrap.innerHTML = '<span class="pf-empty">Пока нет загруженных фото</span>';
    return;
  }
  wrap.innerHTML = profilePhotos.map(p => `
    <div class="pf-photo${p.photo_path === main ? ' main' : ''}" data-pf-set="${p.id}" title="Сделать главным">
      <img src="${esc(studentThumbSrc(p.photo_path))}" alt="" loading="lazy">
      ${p.photo_path === main ? '<span class="pf-badge">Главная</span>' : ''}
      <button type="button" class="pf-del" data-pf-del-photo="${p.id}" title="Удалить фото">✕</button>
    </div>
  `).join('');
}

async function uploadStudentPhoto(file) {
  if (!profileDataId || !file) return;
  if (!file.type.startsWith('image/')) {
    showToast('Можно загружать только изображения', true);
    return;
  }
  showToast('Загружаем фото...');
  const fd = new FormData();
  fd.append('photo', file);
  try {
    const res = await fetch(`${API}/api/students/${profileDataId}/photos`, { method: 'POST', headers: hdr(), body: fd });
    if (res.ok) {
      await loadStudentPhotos(profileDataId);
      syncStudentAvatar(profileDataId);
      showToast('Фото загружено');
    } else {
      const e = await res.json().catch(() => ({}));
      showToast(e.error || 'Не удалось загрузить фото', true);
    }
  } catch (err) {
    showToast('Ошибка при загрузке фото', true);
  }
}

async function setMainStudentPhoto(pid) {
  if (!profileDataId) return;
  try {
    const res = await fetch(`${API}/api/students/${profileDataId}/photos/${pid}/main`, { method: 'PUT', headers: hdr() });
    if (res.ok) {
      const r = await res.json();
      document.getElementById('pfPhoto').value = r.photo_path || '';
      renderStudentPhotos();
      syncStudentAvatar(profileDataId, r.photo_path || '');
      showToast('Главное фото обновлено');
    } else {
      const e = await res.json().catch(() => ({}));
      showToast(e.error || 'Не удалось выбрать главное фото', true);
    }
  } catch (err) {
    showToast('Ошибка при выборе главного фото', true);
  }
}

async function delStudentPhoto(pid) {
  if (!profileDataId) return;
  if (!confirm('Удалить это фото?')) return;
  try {
    const res = await fetch(`${API}/api/students/${profileDataId}/photos/${pid}`, { method: 'DELETE', headers: hdr() });
    if (res.ok) {
      await loadStudentPhotos(profileDataId);
      syncStudentAvatar(profileDataId);
      showToast('Фото удалено');
    } else {
      const e = await res.json().catch(() => ({}));
      showToast(e.error || 'Не удалось удалить фото', true);
    }
  } catch (err) {
    showToast('Ошибка при удалении фото', true);
  }
}

function fillProfileForm(profile, name, photoPath) {
  const p = profile || {};
  if (!pfState) pfState = pfBlankState();
  const set = (id, v) => { document.getElementById(id).value = v === null || v === undefined ? '' : String(v); };
  document.getElementById('profileDataTitle').textContent = name || 'Профиль ученика';
  pfRenderHeadAvatar(photoPath, name);
  set('pfRole', p.role); set('pfStatus', p.status); set('pfStatusNote', p.status_note);
  set('pfCity', p.city); set('pfMentor', p.mentor); set('pfJoined', p.joined);
  set('pfBio', p.bio); set('pfQuote', p.quote);
  pfState.tags = (p.tags || []).slice();
  pfState.contacts = (p.contacts || []).map(c => ({ icon: c.icon || 'link', label: c.label || '', href: c.href || '' }));
  pfState.skills = (p.skills || []).map(s => ({
    group: s.group || 'Навыки', name: s.name || '', level: s.level || '',
    value: s.value === null || s.value === undefined ? '' : String(s.value),
  }));
  pfState.achievements = (p.achievements || []).slice();
  pfState.experience = (p.experience || []).map(e => ({
    title: e.title || '', company: e.company || '', period: e.period || '', date: e.date || '',
    badge: e.badge || '', description: e.description || '', tags: (e.tags || []).join(', '),
  }));
  pfState.education = (p.education || []).map(m => ({
    module: m.module || '',
    progress: m.progress === null || m.progress === undefined ? '' : String(m.progress),
    grade: m.grade || '', teacher: m.teacher || '',
  }));
  set('pfPhoto', photoPath || '');
  document.getElementById('pfTagsInput').value = '';
  pfRenderAll();
  pfUpdateCounters();
  pfBaseline = JSON.stringify(collectProfile());
  pfMarkDirty();
}

const PF_HREF_RE = /^(https?:\/\/|mailto:|tel:|\/|#)/i;
const PF_EMAIL_RE = /^[\w.+-]+@[\w-]+\.[\w.-]{2,}$/;

function pfValidHref(v) {
  const s = String(v || '').trim();
  if (!s || s.length > 500) return true;
  return PF_HREF_RE.test(s) || PF_EMAIL_RE.test(s);
}

function pfValidate() {
  let firstBad = null;
  document.querySelectorAll('#profileDataModal .pf-row').forEach(row => {
    let bad = '';
    const num = row.querySelector('[data-pf-num]');
    if (num && num.value.trim() !== '' && Number.isNaN(pfInt(num.value))) bad = 'Прогресс — целое число от 0 до 100';
    if (!bad) {
      const href = row.querySelector('[data-pf$=".href"]');
      if (href && !pfValidHref(href.value)) bad = 'Ссылка должна начинаться с http://, https://, mailto:, tel:, / или # — либо быть email';
    }
    row.classList.toggle('is-invalid', !!bad);
    const control = row.querySelector('[data-pf-num]') || row.querySelector('[data-pf$=".href"]');
    if (control) control.classList.toggle('invalid', !!bad);
    if (bad && !firstBad) firstBad = row;
  });
  return firstBad;
}

function collectProfile() {
  if (!pfState) return null;
  const val = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const tr = s => { const v = String(s === null || s === undefined ? '' : s).trim(); return v || null; };
  const out = {
    role: tr(val('pfRole')),
    status: tr(val('pfStatus')),
    status_note: tr(val('pfStatusNote')),
    city: tr(val('pfCity')),
    mentor: tr(val('pfMentor')),
    joined: tr(val('pfJoined')),
    bio: tr(val('pfBio')),
    quote: tr(val('pfQuote')),
    tags: pfState.tags.slice(),
    contacts: pfState.contacts.map(c => ({ icon: c.icon || 'link', label: tr(c.label), href: tr(c.href) })).filter(c => c.label),
    achievements: pfState.achievements.map(a => String(a || '').trim()).filter(Boolean),
    skills: pfState.skills.map(s => ({
      group: tr(s.group) || 'Навыки', name: tr(s.name), level: tr(s.level), value: pfInt(s.value),
    })).filter(s => s.name),
    experience: pfState.experience.map(e => ({
      title: tr(e.title), company: tr(e.company), period: tr(e.period), date: tr(e.date),
      badge: tr(e.badge), description: tr(e.description),
      tags: String(e.tags || '').split(',').map(s => s.trim()).filter(Boolean),
    })).filter(e => e.title),
    education: pfState.education.map(m => ({
      module: tr(m.module), progress: pfInt(m.progress), grade: tr(m.grade), teacher: tr(m.teacher),
    })).filter(m => m.module),
  };
  const hasData = Object.keys(out).some(k => (Array.isArray(out[k]) ? out[k].length : out[k]));
  return hasData ? out : null;
}

async function saveProfileData(e) {
  e.preventDefault();
  if (!profileDataId) return;
  const bad = pfValidate();
  if (bad) {
    pfSetTab(bad.dataset.pfKind === 'skills' ? 'skills' : bad.dataset.pfKind === 'contacts' ? 'contacts' : 'about');
    bad.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const f = bad.querySelector('input, textarea, select');
    if (f) f.focus();
    showToast('Проверьте выделенные поля', true);
    return;
  }
  const btn = document.getElementById('profileDataSaveBtn');
  if (btn) btn.disabled = true;
  const body = { profile: collectProfile() };
  const photoPath = document.getElementById('pfPhoto').value.trim();
  body.photo_path = photoPath || null;
  const res = await fetch(`${API}/api/students/${profileDataId}/profile`, {
    method: 'PUT',
    headers: hdrJson(),
    body: JSON.stringify(body),
  }).catch(() => null);
  if (btn) btn.disabled = false;
  if (res && res.ok) {
    closeProfileData(true);
    loadStudents();
    showToast('Данные профиля сохранены');
  } else {
    const err = res ? await res.json().catch(() => ({})) : {};
    showToast(err.error || 'Не удалось сохранить данные профиля', true);
  }
}

async function delStudent(id) {
  if (!confirm('Удалить ученика из списка? Старые записи останутся.')) return;
  await fetch(`${API}/api/students/${id}`, { method: 'DELETE', headers: hdr() });
  loadStudents();
  fillAutocomplete();
}

function openBatchAdd() {
  document.getElementById('batchText').value = '';
  loadGroupOptions(document.getElementById('batchGroup'), '');
  document.getElementById('batchModal').classList.add('open');
}

function closeBatchAdd() {
  document.getElementById('batchModal').classList.remove('open');
}

async function batchAdd() {
  const raw = document.getElementById('batchText').value;
  const names = [...new Set(raw.split('\n').map(s => s.trim()).filter(Boolean))];
  if (!names.length) return;
  const group_id = document.getElementById('batchGroup').value;
  let added = 0, dupes = 0;
  for (const name of names) {
    const res = await fetch(`${API}/api/students`, { method: 'POST', headers: hdrJson(), body: JSON.stringify({ name, group_id: group_id || null }) });
    if (res.ok) added++;
    else if (res.status === 409) dupes++;
  }
  closeBatchAdd();
  loadStudents();
  fillAutocomplete();
  showToast(`Добавлено: ${added}${dupes ? `, дубликатов: ${dupes}` : ''}`);
}

document.getElementById('newStudent').addEventListener('keydown', e => { if (e.key === 'Enter') addStudent(); });
document.getElementById('batchForm').addEventListener('submit', e => {
  e.preventDefault();
  batchAdd();
});
document.getElementById('studentSearch').addEventListener('input', () => {
  clearTimeout(sSearchTimer);
  sSearchTimer = setTimeout(() => { sPage = 1; renderStudents(); }, 300);
});
document.getElementById('studentGroupFilter').addEventListener('change', () => { sPage = 1; renderStudents(); });
document.getElementById('showHiddenStudents').addEventListener('change', e => {
  showHiddenStudents = e.target.checked;
  sPage = 1;
  syncStudentFilters();
  renderStudents();
});

function exportStudentsCSV() {
  const gid = document.getElementById('studentGroupFilter').value;
  const list = gid ? allStudents.filter(s => String(s.group_id) === gid) : allStudents;
  if (!list.length) { alert('Нет данных для экспорта'); return; }
  const rows = [['Фамилия Имя', 'Группа', 'Ссылка на страницу']];
  list.forEach(s => {
    rows.push([
      s.name,
      s.group_name || '',
      `${location.origin}/?nameInput=${encodeURIComponent(s.name)}`
    ]);
  });
  const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const groupName = gid ? (allGroups.find(g => g.id == gid)?.name || 'group') : 'all';
  a.download = `students_${groupName.replace(/[\\/:*?"<>|]/g, '_')}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`Экспортировано: ${list.length}`);
}

async function exportStudentsUrls() {
  const gid = document.getElementById('studentGroupFilter').value;
  const list = gid ? allStudents.filter(s => String(s.group_id) === gid) : allStudents;
  if (!list.length) { alert('Нет данных для экспорта'); return; }
  const groupName = gid ? (allGroups.find(g => g.id == gid)?.name || 'group') : 'all';
  await exportStudentUrlZip(list, `students_${groupName.replace(/[\\/:*?"<>|]/g, '_')}.zip`);
  showToast(`Экспортировано: ${list.length}`);
}

async function openBatchAttach() {
  const sel = document.getElementById('attachGroup');
  if (!attachGroupLoaded) {
    const res = await fetch(`${API}/api/groups`, { headers: hdr() });
    const groups = await res.json();
    sel.innerHTML = `<option value="">— выберите группу —</option>` +
      groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('');
    attachGroupLoaded = true;
  }
  document.getElementById('attachSearch').value = '';
  renderAttachList();
  document.getElementById('attachModal').classList.add('open');
}

function closeBatchAttach() {
  document.getElementById('attachModal').classList.remove('open');
}

function renderAttachList() {
  const q = document.getElementById('attachSearch').value.trim().toLowerCase();
  const filtered = q ? allStudents.filter(s => s.name.toLowerCase().includes(q)) : allStudents;
  const list = document.getElementById('attachList');
  if (!filtered.length) { list.innerHTML = '<div style="color:var(--muted);text-align:center;padding:16px">Никого не найдено</div>'; return; }
  list.innerHTML = filtered.map(s => `
    <label>
      <input type="checkbox" value="${s.id}">
      <span>${esc(s.name)}</span>
      <span class="cur">${s.group_name ? esc(s.group_name) : ''}</span>
    </label>
  `).join('');
}

async function batchAttach() {
  const group_id = document.getElementById('attachGroup').value;
  const ids = [...document.querySelectorAll('#attachList input[type=checkbox]:checked')].map(c => c.value);
  if (!group_id) { alert('Выберите группу'); return; }
  if (!ids.length) { alert('Выберите учеников'); return; }
  const res = await fetch(`${API}/api/students/batch-group`, {
    method: 'POST',
    headers: hdrJson(),
    body: JSON.stringify({ group_id, student_ids: ids })
  });
  if (res.ok) {
    const r = await res.json();
    closeBatchAttach();
    loadStudents();
    showToast(`Прикреплено: ${r.updated}`);
  } else { const e = await res.json(); alert(e.error); }
}

document.getElementById('attachForm').addEventListener('submit', e => {
  e.preventDefault();
  batchAttach();
});
document.getElementById('attachSearch').addEventListener('input', () => {
  clearTimeout(aSearchTimer);
  aSearchTimer = setTimeout(renderAttachList, 300);
});

document.getElementById('exportForm').addEventListener('submit', e => {
  e.preventDefault();
  submitExport();
});
document.getElementById('exportCancelBtn').addEventListener('click', closeExportModal);
document.getElementById('expPhotos').addEventListener('change', onExportPhotosToggle);
document.getElementById('exportModal').addEventListener('click', e => { if (e.target === e.currentTarget) closeExportModal(); });

document.getElementById('mdReportCloseBtn').addEventListener('click', closeMdReport);
document.getElementById('mdReportModal').addEventListener('click', e => { if (e.target === e.currentTarget) closeMdReport(); });
document.getElementById('mdReportBuildBtn').addEventListener('click', () => {
  selectMdReportSystem();
  loadMdReport();
});
document.getElementById('mdReportCopyBtn').addEventListener('click', copyMdReport);
document.getElementById('mdReportDownloadBtn').addEventListener('click', downloadMdReport);
document.getElementById('mdReportAiBtn').addEventListener('click', generateMdReportAi);
document.getElementById('mdReportAiHistory').addEventListener('click', e => {
  const del = e.target.closest('[data-md-ai-del]');
  if (del) {
    e.preventDefault();
    e.stopPropagation();
    deleteMdReportAi(parseInt(del.dataset.mdAiDel, 10));
    return;
  }
  const chip = e.target.closest('[data-md-ai]');
  if (!chip) return;
  if (chip.dataset.mdAi === 'system') selectMdReportSystem();
  else selectMdReportAi(parseInt(chip.dataset.mdAi, 10));
});
document.getElementById('mdReportAiHistory').addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const del = e.target.closest('[data-md-ai-del]');
  if (!del) return;
  e.preventDefault();
  e.stopPropagation();
  deleteMdReportAi(parseInt(del.dataset.mdAiDel, 10));
});

document.getElementById('addStudentBtn').addEventListener('click', addStudent);
document.getElementById('batchAddBtn').addEventListener('click', openBatchAdd);
document.getElementById('batchAttachBtn').addEventListener('click', openBatchAttach);
document.getElementById('exportStudentsCsvBtn').addEventListener('click', exportStudentsCSV);
document.getElementById('exportStudentsUrlsBtn').addEventListener('click', exportStudentsUrls);
document.getElementById('studentFilterReset').addEventListener('click', resetStudentFilters);
document.getElementById('studentSearchClear').addEventListener('click', () => {
  const s = document.getElementById('studentSearch');
  s.value = '';
  sPage = 1;
  syncStudentFilters();
  renderStudents();
  s.focus();
});
document.querySelectorAll('[data-close-modal]').forEach(btn => {
  btn.addEventListener('click', () => document.getElementById(btn.dataset.closeModal).classList.remove('open'));
});
document.getElementById('batchModal').addEventListener('click', e => { if (e.target === e.currentTarget) closeBatchAdd(); });
document.getElementById('attachModal').addEventListener('click', e => { if (e.target === e.currentTarget) closeBatchAttach(); });
document.getElementById('batchCancelBtn').addEventListener('click', closeBatchAdd);
document.getElementById('attachCancelBtn').addEventListener('click', closeBatchAttach);

document.getElementById('imgModal').addEventListener('click', e => e.currentTarget.classList.remove('open'));
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') document.getElementById('imgModal').classList.remove('open');
  if (e.key === 'Escape' && document.getElementById('mdReportModal').classList.contains('open')) closeMdReport();
});

const stuList = document.getElementById('studentList');

stuList.addEventListener('input', e => {
  const nameEl = e.target.closest('.student-name-input');
  if (nameEl) syncStudentDirty(parseInt(nameEl.id.replace('sname-', ''), 10));
});

stuList.addEventListener('change', e => {
  const g = e.target.closest('.group-select');
  if (g) { syncStudentDirty(parseInt(g.id.replace('sgroup-', ''), 10)); return; }
  const st = e.target.closest('.stu-status-select');
  if (!st) return;
  st.closest('.stu-item').classList.toggle('is-inactive', st.value !== 'active');
  syncStudentDirty(parseInt(st.id.replace('sstatus-', ''), 10));
});

stuList.addEventListener('keydown', e => {
  if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'SELECT') return;
  const el = e.target.closest('.student-name-input, .group-select, .stu-status-select');
  if (!el) return;
  const id = parseInt(el.id.replace(/^s(name|group|status)-/, ''), 10);
  if (e.key === 'Enter') {
    e.preventDefault();
    saveStudent(id);
    return;
  }
  if (e.key === 'Escape') {
    const base = stuBaseline.get(id);
    if (base && el.classList.contains('student-name-input')) {
      el.value = base.name;
      syncStudentDirty(id);
    }
    el.blur();
  }
});

stuList.addEventListener('click', e => {
  const more = e.target.closest('[data-more-student]');
  if (more) {
    const row = more.closest('.stu-item');
    const wasOpen = row.classList.contains('is-open');
    closeStuMenus();
    if (!wasOpen) {
      row.classList.add('is-open');
      more.setAttribute('aria-expanded', 'true');
    }
    return;
  }
  if (e.target.closest('[data-stu-reset]')) { resetStudentFilters(); return; }
  if (e.target.closest('[data-stu-show-hidden]')) {
    showHiddenStudents = true;
    const toggle = document.getElementById('showHiddenStudents');
    if (toggle) toggle.checked = true;
    sPage = 1;
    syncStudentFilters();
    renderStudents();
    return;
  }
  if (e.target.closest('.stu-actions')) closeStuMenus();
});

document.addEventListener('click', e => {
  if (!e.target.closest('.stu-actions')) closeStuMenus();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeStuMenus();
});

stuList.addEventListener('click', e => {
  const op = e.target.closest('[data-open-student]');
  if (op) { location.href = `student.html?id=${op.dataset.openStudent}`; return; }
  const av = e.target.closest('[data-avatar-student]');
  if (av) {
    const p = av.dataset.studentPhoto;
    if (p) showImg(photoFullSrc(p));
    else openProfileData(parseInt(av.dataset.avatarStudent, 10));
    return;
  }
  const sv = e.target.closest('[data-save-student]');
  if (sv) { saveStudent(parseInt(sv.dataset.saveStudent, 10)); return; }
  const cp = e.target.closest('[data-copy-student]');
  if (cp) { copyStudentLink(cp.dataset.copyStudent); return; }
  const ex = e.target.closest('[data-export-student]');
  if (ex) { openExportModal(ex.dataset.exportStudent.trim()); return; }
  const md = e.target.closest('[data-md-report-student]');
  if (md) { closeStuMenus(); openMdReport(parseInt(md.dataset.mdReportStudent, 10), md.dataset.mdReportName || ''); return; }
  const pf = e.target.closest('[data-profile-student]');
  if (pf) { exportStudentProfile(parseInt(pf.dataset.profileStudent, 10)); return; }
  const pd = e.target.closest('[data-profile-data]');
  if (pd) { openProfileData(parseInt(pd.dataset.profileData, 10)); return; }
  const fc = e.target.closest('[data-faces-student]');
  if (fc) { openStudentFaces(parseInt(fc.dataset.facesStudent, 10), fc.dataset.facesName || ''); return; }
  const dl = e.target.closest('[data-del-student]');
  if (dl) { delStudent(parseInt(dl.dataset.delStudent, 10)); }
});

document.getElementById('profileDataForm').addEventListener('submit', saveProfileData);
document.getElementById('profileDataCancelBtn').addEventListener('click', closeProfileData);
document.getElementById('profileDataCloseBtn').addEventListener('click', closeProfileData);

document.getElementById('pfTabs').addEventListener('click', e => {
  const b = e.target.closest('[data-pf-tab]');
  if (b) pfSetTab(b.dataset.pfTab);
});

function pfReadRowControl(el) {
  const path = el.dataset.pf;
  if (!path) return null;
  const parts = path.split('.');
  const field = parts.pop();
  const row = el.closest('[data-pf-kind]');
  if (!row) return null;
  const kind = row.dataset.pfKind;
  const idx = parseInt(row.dataset.pfIdx, 10);
  if (!pfState || !Array.isArray(pfState[kind]) || !pfState[kind][idx]) return null;
  return { row: pfState[kind][idx], field };
}

document.getElementById('profileDataForm').addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'pfBio' || t.id === 'pfQuote') pfUpdateCounters();
  const target = pfReadRowControl(t);
  if (target) {
    target.row[target.field] = t.value;
    const row = t.closest('.pf-row');
    if (row && row.classList.contains('is-invalid')) {
      row.classList.remove('is-invalid');
      t.classList.remove('invalid');
    }
    pfUpdateMeters();
    pfMarkDirty();
    return;
  }
  if (pfState) pfMarkDirty();
});

document.getElementById('profileDataForm').addEventListener('change', e => {
  const target = pfReadRowControl(e.target);
  if (target) { target.row[target.field] = e.target.value; pfUpdateMeters(); pfMarkDirty(); }
});

document.getElementById('profileDataForm').addEventListener('click', e => {
  const del = e.target.closest('[data-pf-del]');
  if (del) {
    const row = del.closest('[data-pf-kind]');
    if (!row || !pfState) return;
    pfState[row.dataset.pfKind].splice(parseInt(row.dataset.pfIdx, 10), 1);
    pfRenderAll();
    pfMarkDirty();
    return;
  }
  const tagDel = e.target.closest('[data-pf-tag-del]');
  if (tagDel) {
    pfState.tags.splice(parseInt(tagDel.dataset.pfTagDel, 10), 1);
    pfRenderTags();
    pfMarkDirty();
  }
});

document.getElementById('pfAchAddBtn').addEventListener('click', () => openAchForm(null));
document.getElementById('pfAchSaveBtn').addEventListener('click', onAchSubmit);
document.getElementById('pfAchForm').addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.shiftKey) return;
  if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT' || e.target.tagName === 'BUTTON') return;
  e.preventDefault();
  onAchSubmit(e);
});
document.getElementById('pfAchCancelBtn').addEventListener('click', resetAchForm);
document.getElementById('pfAchRecords').addEventListener('click', async e => {
  const edit = e.target.closest('[data-ach-edit]');
  if (edit) {
    const rec = achRecords.find(x => String(x.id) === edit.dataset.achEdit);
    if (rec) openAchForm(rec);
    return;
  }
  const del = e.target.closest('[data-ach-del]');
  if (del) {
    if (!profileDataId) return;
    const rec = achRecords.find(x => String(x.id) === del.dataset.achDel);
    if (!rec) return;
    if (!confirm(`Удалить «${rec.type_name}${rec.value ? ' — ' + rec.value : ''}»?`)) return;
    try {
      const res = await fetch(`${API}/api/students/${profileDataId}/achievements/${rec.id}`, { method: 'DELETE', headers: hdr() });
      if (!res.ok) throw new Error('Не удалось удалить достижение');
      showToast('Достижение удалено');
      await loadAchRecords(profileDataId);
    } catch (err) {
      showToast(err.message || 'Не удалось удалить достижение', true);
    }
  }
});

document.getElementById('pfTagsInput').addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ',') return;
  e.preventDefault();
  const input = e.currentTarget;
  const add = raw => {
    String(raw || '').split(',').map(s => s.trim()).filter(Boolean).forEach(t => {
      if (t.length > 40) return;
      if (pfState.tags.length >= 20) return;
      if (!pfState.tags.includes(t)) pfState.tags.push(t);
    });
  };
  add(input.value);
  input.value = '';
  pfRenderTags();
  pfMarkDirty();
});

const pfAddRow = (kind, limit, make, render) => () => {
  if (!pfState) return;
  if (pfState[kind].length >= limit) { showToast(`Максимум ${limit} строк`, true); return; }
  pfState[kind].push(make());
  render();
  renderIcons();
  pfMarkDirty();
  const rows = document.querySelectorAll(`#profileDataModal [data-pf-kind="${kind}"]`);
  const last = rows[rows.length - 1];
  if (last) {
    last.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const f = last.querySelector('input, textarea, select');
    if (f) f.focus();
  }
};
document.getElementById('pfSkillsAdd').addEventListener('click', pfAddRow('skills', 80, () => ({ group: '', name: '', level: '', value: '' }), pfRenderSkills));
document.getElementById('pfAchievementsAdd').addEventListener('click', pfAddRow('achievements', 40, () => '', pfRenderAchievements));
document.getElementById('pfExperienceAdd').addEventListener('click', pfAddRow('experience', 30, () => ({ title: '', company: '', period: '', date: '', badge: '', description: '', tags: '' }), pfRenderExperience));
document.getElementById('pfEducationAdd').addEventListener('click', pfAddRow('education', 60, () => ({ module: '', progress: '', grade: '', teacher: '' }), pfRenderEducation));
document.getElementById('pfContactsAdd').addEventListener('click', pfAddRow('contacts', 20, () => ({ icon: 'link', label: '', href: '' }), pfRenderContacts));

document.getElementById('profileDataModal').addEventListener('keydown', e => {
  if (e.key === 'Escape' && !e.target.matches('textarea, select')) {
    e.stopPropagation();
    closeProfileData();
  }
});

document.getElementById('pfPhotoUploadBtn').addEventListener('click', () => document.getElementById('pfPhotoFile').click());
document.getElementById('pfPhotoFile').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (f) uploadStudentPhoto(f);
});
document.getElementById('pfPhotos').addEventListener('click', e => {
  const del = e.target.closest('[data-pf-del-photo]');
  if (del) { delStudentPhoto(parseInt(del.dataset.pfDelPhoto, 10)); return; }
  const set = e.target.closest('[data-pf-set]');
  if (set) setMainStudentPhoto(parseInt(set.dataset.pfSet, 10));
});
document.addEventListener('paste', e => {
  if (!profileDataId) return;
  if (!document.getElementById('profileDataModal').classList.contains('open')) return;
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  for (const it of items) {
    if (it.type && it.type.startsWith('image/')) {
      const f = it.getAsFile();
      if (f) {
        e.preventDefault();
        uploadStudentPhoto(f);
      }
      return;
    }
  }
});
document.getElementById('profileDataModal').addEventListener('click', e => { if (e.target === e.currentTarget) closeProfileData(); });

document.getElementById('pfFacesBtn').addEventListener('click', () => {
  const pid = profileDataId;
  const name = document.getElementById('profileDataTitle').textContent;
  if (closeProfileData()) openStudentFaces(pid, name);
});
document.getElementById('studentFacesCloseBtn').addEventListener('click', closeStudentFaces);
document.getElementById('studentFacesModal').addEventListener('click', e => { if (e.target === e.currentTarget) closeStudentFaces(); });
document.getElementById('faceRefAddBtn').addEventListener('click', () => document.getElementById('faceRefFile').click());
document.getElementById('faceRefProfileBtn').addEventListener('click', addFaceRefFromProfile);
document.getElementById('faceRefFile').addEventListener('change', e => {
  const f = e.target.files[0];
  e.target.value = '';
  addFaceRef(f);
});
document.getElementById('faceRefsList').addEventListener('click', e => {
  const btn = e.target.closest('[data-face-ref-del]');
  if (!btn) return;
  delFaceRef(parseInt(btn.dataset.faceRefDel, 10));
});
function openFaceShot(list, e) {
  const img = e.target.closest('[data-face-shot]');
  if (!img) return;
  const p = list[parseInt(img.dataset.faceShot, 10)];
  if (!p) return;
  const m = document.getElementById('imgModal');
  const s = document.getElementById('imgModalSrc');
  if (!m || !s) return;
  s.src = `${API}${p.path}`;
  m.classList.add('open');
}
document.getElementById('facePhotosList').addEventListener('click', e => openFaceShot(facePhotos, e));
document.getElementById('faceSimilarList').addEventListener('click', e => {
  const img = e.target.closest('[data-face-shot]');
  if (!img) return;
  const p = faceSimilar[parseInt(img.dataset.faceShot, 10)];
  if (!p || !p.photo_id) return;
  openFaceViewer(p.source_type, p.photo_id, p.path);
});
document.getElementById('faceViewerCloseBtn').addEventListener('click', closeFaceViewer);
document.getElementById('faceViewerModal').addEventListener('click', e => { if (e.target === e.currentTarget) closeFaceViewer(); });
document.getElementById('faceViewerBody').addEventListener('click', e => {
  const box = e.target.closest('[data-face-box]');
  if (!box) return;
  openFaceAssign(parseInt(box.dataset.faceBox, 10));
});
document.getElementById('faceAssignCancelBtn').addEventListener('click', () => document.getElementById('faceAssignModal').classList.remove('open'));
document.getElementById('faceAssignModal').addEventListener('click', e => { if (e.target === e.currentTarget) document.getElementById('faceAssignModal').classList.remove('open'); });
document.getElementById('faceAssignList').addEventListener('click', e => {
  const pick = e.target.closest('[data-face-pick]');
  if (!pick) return;
  assignFaceFromViewer(parseInt(pick.dataset.facePick, 10));
});
document.getElementById('faceUnassignBtn').addEventListener('click', () => assignFaceFromViewer(0));
document.getElementById('faceAssignSearch').addEventListener('input', e => renderFaceAssignList(e.target.value));

(async () => {
  if (await checkAuth()) {
    buildSidebar(document.body.dataset.page);
    fillAutocomplete();
    loadGroupOptions();
    loadStudents();
  }
})();
async function bindSimilarFace(btn, faceId, studentId) {
  const row = btn.closest('.face-similar-row');
  const label = row ? row.querySelector('.face-assign-label') : null;
  const prev = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Привязывается...';
  try {
    const res = await fetch(`${API}/api/photo-faces/${faceId}/assign`, {
      method: 'PUT',
      headers: hdrJson(),
      body: JSON.stringify({ student_id: studentId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Не удалось привязать лицо');
    showToast('Лицо привязано к ученику');
    if (label) label.textContent = 'Привязано';
    if (profileDataId) await loadFacePhotos(profileDataId);
  } catch (err) {
    btn.disabled = false;
    btn.textContent = prev;
    if (label) label.textContent = 'Не удалось привязать';
    showToast(err.message || 'Не удалось привязать лицо', true);
  }
}

document.addEventListener('click', e => {
  const btn = e.target.closest('[data-face-assign-btn]');
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  const row = btn.closest('.face-similar-row');
  const select = row ? row.querySelector('.face-assign-select') : null;
  const studentId = select ? parseInt(select.value, 10) : NaN;
  if (!studentId) {
    showToast('Сначала выберите ученика');
    return;
  }
  bindSimilarFace(btn, parseInt(btn.dataset.faceAssignBtn, 10), studentId);
});

document.addEventListener('change', e => {
  const select = e.target.closest('.face-assign-select');
  if (!select) return;
  const row = select.closest('.face-similar-row');
  const btn = row ? row.querySelector('[data-face-assign-btn]') : null;
  if (btn) btn.disabled = !select.value;
});
