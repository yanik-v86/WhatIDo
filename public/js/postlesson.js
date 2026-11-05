const POST_TASK_DISMISSED_KEY = 'dashboard.postLessonTasks.dismissed';
const POST_TASK_STEPS_KEY = 'dashboard.postLessonTasks.stepOverrides';
function getPostTaskDismissed() {
  try { return new Set(JSON.parse(localStorage.getItem(POST_TASK_DISMISSED_KEY) || '[]')); } catch (e) { return new Set(); }
}
function savePostTaskDismissed(set) {
  try { localStorage.setItem(POST_TASK_DISMISSED_KEY, JSON.stringify([...set])); } catch (e) {}
}
function getPostTaskStepOverrides() {
  try { return JSON.parse(localStorage.getItem(POST_TASK_STEPS_KEY) || '{}') || {}; } catch (e) { return {}; }
}
function savePostTaskStepOverrides(obj) {
  try { localStorage.setItem(POST_TASK_STEPS_KEY, JSON.stringify(obj || {})); } catch (e) {}
}

let currentPostTasks = [];
let allPostTasks = [];
let plPage = 1;
let plPageSize = 20;

function esc(s) { return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

async function loadPostLessonTasks() {
  const days = document.getElementById('plDays').value;
  const res = await fetch(`${API}/api/post-lesson-tasks?days=${encodeURIComponent(days)}`, { headers: hdr() });
  if (!res.ok) {
    document.getElementById('plList').innerHTML = '<div class="dash-empty">Не удалось загрузить задачи</div>';
    return;
  }
  const d = await res.json();
  allPostTasks = Array.isArray(d.items) ? d.items : [];
  renderPostLessonTasks();
}

function filteredTasks() {
  const q = (document.getElementById('plSearch').value || '').trim().toLowerCase();
  const status = document.getElementById('plStatus').value;
  const showDismissed = document.getElementById('plShowDismissed').checked;
  const dismissed = getPostTaskDismissed();
  const overrides = getPostTaskStepOverrides();
  return allPostTasks.filter(t => {
    if (q && !String(t.group_name || '').toLowerCase().includes(q)) return false;
    const taskOverride = overrides[t.key] || {};
    const steps = t.steps.map(s => ({ ...s, done: s.done || !!taskOverride[s.key] }));
    const allDone = steps.every(s => s.done);
    const isDismissed = dismissed.has(t.key);
    if (!showDismissed && isDismissed) return false;
    if (status === 'pending' && (allDone || isDismissed)) return false;
    if (status === 'completed' && !allDone) return false;
    if (status === 'overdue' && !(t.overdue && !allDone)) return false;
    return true;
  });
}

function fmtInstant(v) {
  try { if (typeof fmtDateTime === 'function') return fmtDateTime(v); } catch (e) {}
  return String(v || '');
}
function renderBasis(steps) {
  const doneSteps = (steps || []).filter(s => s.done && Array.isArray(s.basis) && s.basis.length);
  if (!doneSteps.length) return '';
  const rows = doneSteps.map(s => {
    const items = s.basis.map(b => {
      const parts = [];
      if (b.author) parts.push(esc(b.author));
      if (b.resident) parts.push('резидент: ' + esc(b.resident));
      if (b.created_at) parts.push(fmtInstant(b.created_at));
      if (b.id) parts.push('#' + esc(b.id));
      return `<span class="post-task-basis-item">${parts.join(' · ')}</span>`;
    }).join(', ');
    return `<div class="post-task-basis"><span class="post-task-basis-label">${esc(s.label)}:</span> ${items}</div>`;
  }).join('');
  return `<div class="post-task-basis-wrap">${rows}</div>`;
}

function renderPostLessonTasks() {
  const el = document.getElementById('plList');
  const summary = document.getElementById('plSummary');
  if (!el) return;
  const dismissed = getPostTaskDismissed();
  const overrides = getPostTaskStepOverrides();
  const visible = filteredTasks();
  currentPostTasks = visible;
  if (!visible.length) {
    el.innerHTML = '<div class="dash-empty">Нет задач</div>';
    if (summary) summary.textContent = '';
    renderPager(0);
    return;
  }
  const pendingCount = visible.filter(t => {
    const to = overrides[t.key] || {};
    const steps = t.steps.map(s => ({ ...s, done: s.done || !!to[s.key] }));
    return !steps.every(s => s.done);
  }).length;
  const overdueCount = visible.filter(t => t.overdue && !t.all_done).length;
  const dismissedCount = allPostTasks.filter(t => dismissed.has(t.key)).length;
  if (summary) summary.textContent = `Всего: ${visible.length} · невыполненных: ${pendingCount} · просроченных: ${overdueCount} · закрытых: ${dismissedCount}`;

  const pageSize = plPageSize;
  const totalPages = Math.max(1, Math.ceil(visible.length / pageSize));
  if (plPage > totalPages) plPage = totalPages;
  if (plPage < 1) plPage = 1;
  const start = (plPage - 1) * pageSize;
  const pageItems = visible.slice(start, start + pageSize);

  el.innerHTML = pageItems.map(t => {
    const taskOverride = overrides[t.key] || {};
    const steps2 = t.steps.map(s => ({ ...s, done: s.done || !!taskOverride[s.key], manual: !s.done && !!taskOverride[s.key] }));
    const completed = steps2.filter(s => s.done).length;
    const allDone = completed === steps2.length;
    const nextIdx = steps2.findIndex(s => !s.done);
    const link = steps2[nextIdx >= 0 ? nextIdx : 0].link;
    const isDismissed = dismissed.has(t.key);
    const isOverdue = t.overdue && !allDone;
    const pct = steps2.length ? Math.round((completed / steps2.length) * 100) : 0;
    let badgeCls = 'pending', badgeText = 'В работе', barColor = '#f59e0b';
    if (isDismissed) { badgeCls = 'dismissed'; badgeText = 'Закрыта'; barColor = '#94a3b8'; }
    else if (allDone) { badgeCls = 'done'; badgeText = 'Выполнена'; barColor = '#22c55e'; }
    else if (t.overdue) { badgeCls = 'overdue'; badgeText = 'Просрочена'; barColor = '#ef4444'; }
    return `
    <div class="post-task ${allDone ? 'all-done' : ''} ${isOverdue ? 'overdue' : ''} ${isDismissed ? 'dismissed' : ''}" data-task-key="${esc(t.key)}" data-task-link="${esc(link)}">
      <div class="post-task-body">
        ${t.group_cover
          ? `<button type="button" class="post-task-photo" data-img="${esc(API + t.group_cover)}" title="Открыть фото"><img src="${esc(thumbSrc(t.group_cover))}" alt="${esc(t.group_name)}" loading="lazy"></button>`
          : `<div class="post-task-photo post-task-photo--empty" title="Нет фото"><i data-lucide="image"></i></div>`}
        <div class="post-task-content">
      <div class="post-task-progress">
        <div class="post-task-progress-track"><div class="post-task-progress-bar" style="width:${pct}%;background:${barColor}"></div></div>
        <span class="post-task-progress-count">${completed}/${steps2.length}</span>
      </div>
      <div class="post-task-head">
        <div class="post-task-main">
          <div class="post-task-title">${esc(t.group_name)}<span class="post-task-date"> · ${esc(t.lesson_date)}</span></div>
          <div class="post-task-meta">${esc(t.lesson_time)}${t.tutor_name ? ' · ' + esc(t.tutor_name) : ''}</div>
        </div>
        <span class="post-task-badge ${badgeCls}">${badgeText}</span>
      </div>
      <div class="post-task-steps">
        ${steps2.map((s, i) => {
          const related = (s.key === 'shorts' && Array.isArray(s.related) && s.related.length) ? s.related : [];
          const warn = (!s.done && related.length) ? 'warn' : '';
          const title = related.length
            ? 'Короткие сообщения найдены, но не засчитаны: ' + related.map(r => r.resident + ' (' + r.lesson_date + (r.reason === 'date' ? ', другая дата' : ', другой автор') + ')').join('; ')
            : 'Нажмите, чтобы переключить статус';
          return `<span class="post-task-step ${s.done ? 'done' : ''} ${i === nextIdx ? 'next' : ''} ${s.manual ? 'manual' : ''} ${warn}" data-task-key="${esc(t.key)}" data-step-key="${esc(s.key)}" title="${esc(title)}">${s.done ? '✓' : (related.length ? '⚠' : '○')} ${esc(s.label)}${related.length ? ' (' + related.length + ')' : ''}</span>`;
        }).join('')}
      </div>
      ${t.shorts_related && t.shorts_related.length && !(overrides[t.key] && overrides[t.key].shorts) ? `<div class="post-task-hint">Короткие сообщения найдены (${t.shorts_related.length}), но не засчитаны: ${t.shorts_related.map(r => esc(r.resident) + ' — ' + esc(r.lesson_date) + (r.reason === 'date' ? ' (другая дата)' : ' (другой автор)')).join(', ')}. Проверьте дату и автора.</div>` : ''}
      <div class="post-task-actions">
        ${isDismissed
          ? `<button type="button" class="btn-xs post-task-restore" data-restore-task="${esc(t.key)}" title="Вернуть задачу">Вернуть в работу</button>`
          : `<button type="button" class="btn-xs post-task-close" data-close-task="${esc(t.key)}" title="Закрыть задачу">Закрыть задачу</button>`}
        <button type="button" class="btn-xs post-task-detail" data-detail-task="${esc(t.key)}" title="Подробнее">Подробнее</button>
      </div>
        </div>
      </div>
    </div>`;
  }).join('');
  renderPager(visible.length);
  renderIcons();
}

function renderPager(total) {
  const pager = document.getElementById('plPager');
  if (!pager) return;
  const pageSize = plPageSize;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (plPage > totalPages) plPage = totalPages;
  if (plPage < 1) plPage = 1;
  if (total <= pageSize) { pager.innerHTML = ''; return; }
  let html = '';
  html += `<button type="button" ${plPage <= 1 ? 'disabled' : ''} data-page-nav="prev">←</button>`;
  const maxBtns = 7;
  let start = Math.max(1, plPage - 3);
  let end = Math.min(totalPages, start + maxBtns - 1);
  if (end - start < maxBtns - 1) start = Math.max(1, end - maxBtns + 1);
  if (start > 1) {
    html += `<button type="button" data-page-nav="1">1</button>`;
    if (start > 2) html += `<span class="info">…</span>`;
  }
  for (let p = start; p <= end; p++) {
    html += `<button type="button" class="${p === plPage ? 'active' : ''}" data-page-nav="${p}">${p}</button>`;
  }
  if (end < totalPages) {
    if (end < totalPages - 1) html += `<span class="info">…</span>`;
    html += `<button type="button" data-page-nav="${totalPages}">${totalPages}</button>`;
  }
  html += `<button type="button" ${plPage >= totalPages ? 'disabled' : ''} data-page-nav="next">→</button>`;
  html += `<span class="info">${(plPage - 1) * pageSize + 1}–${Math.min(plPage * pageSize, total)} из ${total}</span>`;
  pager.innerHTML = html;
}

function togglePostTaskStep(taskKey, stepKey) {
  const overrides = getPostTaskStepOverrides();
  if (!overrides[taskKey]) overrides[taskKey] = {};
  overrides[taskKey][stepKey] = !overrides[taskKey][stepKey];
  if (!overrides[taskKey][stepKey]) delete overrides[taskKey][stepKey];
  if (!Object.keys(overrides[taskKey]).length) delete overrides[taskKey];
  savePostTaskStepOverrides(overrides);
  renderPostLessonTasks();
}

function dismissPostTask(key) {
  const dismissed = getPostTaskDismissed();
  dismissed.add(key);
  savePostTaskDismissed(dismissed);
  renderPostLessonTasks();
}
function restorePostTask(key) {
  const dismissed = getPostTaskDismissed();
  dismissed.delete(key);
  savePostTaskDismissed(dismissed);
  renderPostLessonTasks();
}

document.getElementById('plSearch').addEventListener('input', () => { plPage = 1; renderPostLessonTasks(); });
document.getElementById('plStatus').addEventListener('change', () => { plPage = 1; renderPostLessonTasks(); });
document.getElementById('plDays').addEventListener('change', () => { plPage = 1; loadPostLessonTasks(); });
document.getElementById('plShowDismissed').addEventListener('change', () => { plPage = 1; renderPostLessonTasks(); });
const plPageSizeEl = document.getElementById('plPageSize');
if (plPageSizeEl) plPageSizeEl.addEventListener('change', () => { plPageSize = parseInt(plPageSizeEl.value, 10) || 20; plPage = 1; renderPostLessonTasks(); });

const plPager = document.getElementById('plPager');
if (plPager) {
  plPager.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-page-nav]');
    if (!btn) return;
    const nav = btn.dataset.pageNav;
    const total = filteredTasks().length;
    const totalPages = Math.max(1, Math.ceil(total / plPageSize));
    if (nav === 'prev') plPage = Math.max(1, plPage - 1);
    else if (nav === 'next') plPage = Math.min(totalPages, plPage + 1);
    else plPage = parseInt(nav, 10) || 1;
    renderPostLessonTasks();
  });
}

function openPostTaskDetail(taskKey) {
  const t = allPostTasks.find(x => x.key === taskKey);
  if (!t) return;
  const modal = document.getElementById('plDetailModal');
  const title = document.getElementById('plDetailTitle');
  const body = document.getElementById('plDetailBody');
  if (!modal || !title || !body) return;
  const overrides = getPostTaskStepOverrides();
  const taskOverride = overrides[t.key] || {};
  const steps = t.steps.map(s => ({ ...s, done: s.done || !!taskOverride[s.key], manual: !s.done && !!taskOverride[s.key] }));
  const completed = steps.filter(s => s.done).length;
  const allDone = completed === steps.length;
  title.textContent = `${t.group_name} · ${t.lesson_date}`;

  const statusBadge = allDone ? 'Выполнено' : (t.overdue ? 'Просрочено' : 'В работе');
  const statusCls = allDone ? 'done' : (t.overdue ? 'overdue' : 'pending');
  let html = '';
  html += `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px">`;
  html += `<span class="top-count">${completed}/${steps.length}</span>`;
  html += `<span class="post-task-meta">${esc(t.lesson_time)}${t.tutor_name ? ' · ' + esc(t.tutor_name) : ''}</span>`;
  html += `<span class="post-task-badge ${statusCls}" style="pointer-events:none">${esc(statusBadge)}</span>`;
  html += `</div>`;

  html += `<div style="display:flex;flex-direction:column;gap:10px">`;
  for (const s of steps) {
    html += `<div style="border:1px solid var(--border);border-radius:8px;padding:10px 12px">`;
    html += `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">`;
    html += `<span style="font-weight:600;font-size:13px">${s.done ? '✓' : '○'} ${esc(s.label)}</span>`;
    html += `<a class="btn-xs" href="${esc(s.link)}" title="Открыть раздел">Открыть</a>`;
    html += `</div>`;
    if (s.manual) html += `<div style="font-size:11px;opacity:.7;margin-bottom:4px">Отмечено вручную</div>`;
    if (Array.isArray(s.basis) && s.basis.length) {
      html += `<div style="font-size:12px;opacity:.85">Основание:</div>`;
      html += `<ul style="margin:4px 0 0 16px;padding:0;font-size:12px">`;
      for (const b of s.basis) {
        const parts = [];
        if (b.author) parts.push('автор: ' + esc(b.author));
        if (b.resident) parts.push('резидент: ' + esc(b.resident));
        if (b.created_at) parts.push(fmtInstant(b.created_at));
        if (b.id) parts.push('#' + esc(b.id));
        html += `<li>${parts.join(' · ')}</li>`;
      }
      html += `</ul>`;
    } else {
      html += `<div style="font-size:12px;opacity:.6">Нет данных об основании</div>`;
    }
    html += `</div>`;
  }
  html += `</div>`;

  body.innerHTML = html;
  modal.classList.add('open');
}

function closePostTaskDetail() {
  const modal = document.getElementById('plDetailModal');
  if (modal) modal.classList.remove('open');
}

const plList = document.getElementById('plList');
if (plList) {
  plList.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close-task]');
    if (closeBtn) { e.stopPropagation(); dismissPostTask(closeBtn.dataset.closeTask); return; }
    const restoreBtn = e.target.closest('[data-restore-task]');
    if (restoreBtn) { e.stopPropagation(); restorePostTask(restoreBtn.dataset.restoreTask); return; }
    const detailBtn = e.target.closest('[data-detail-task]');
    if (detailBtn) { e.stopPropagation(); openPostTaskDetail(detailBtn.dataset.detailTask); return; }
    const step = e.target.closest('[data-step-key]');
    if (step) { e.stopPropagation(); togglePostTaskStep(step.dataset.taskKey, step.dataset.stepKey); return; }
    const photo = e.target.closest('.post-task-photo[data-img]');
    if (photo) { e.stopPropagation(); showImg(photo.dataset.img); return; }
    const card = e.target.closest('.post-task[data-task-link]');
    if (card && card.dataset.taskLink) { window.location.href = card.dataset.taskLink; }
  });
}

const plDetailClose = document.getElementById('plDetailClose');
if (plDetailClose) plDetailClose.addEventListener('click', closePostTaskDetail);
const plDetailModal = document.getElementById('plDetailModal');
if (plDetailModal) {
  plDetailModal.addEventListener('click', (e) => { if (e.target === plDetailModal) closePostTaskDetail(); });
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePostTaskDetail(); });

(async () => {
  if (await checkAuth()) {
    buildSidebar(document.body.dataset.page);
    loadPostLessonTasks();
  }
})();