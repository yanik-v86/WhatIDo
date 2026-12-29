function plural(n, one, few, many) {
  n = Math.abs(n) % 100; const n1 = n % 10;
  if (n > 10 && n < 20) return many;
  if (n1 > 1 && n1 < 5) return few;
  if (n1 === 1) return one;
  return many;
}

function renderStats(s, disk) {
  let diskHtml = '';
  if (disk) {
    const pct = disk.used_pct;
    const color = pct > 90 ? '#ef4444' : pct > 70 ? '#f59e0b' : '#16a34a';
    diskHtml = `
    <div class="stat stat-disk">
      <div>${disk.used} <span class="stat-sub">/ ${disk.total}</span></div>
      <div class="label">Диск: свободно ${disk.free} (${100 - pct}%)</div>
      <div class="stat-bar"><i style="width:${pct}%;background:${color}"></i></div>
    </div>`;
  }
  document.getElementById('stats').innerHTML = `
    <div class="stat"><div class="num">${s.entries}</div><div class="label">Всего записей</div></div>
    <div class="stat"><div class="num">${s.students}</div><div class="label">Учеников</div></div>
    <div class="stat"><div class="num">${s.groups}</div><div class="label">Групп</div></div>
    <div class="stat"><div class="num">${s.today}</div><div class="label">Сегодня</div></div>
    <div class="stat"><div class="num" style="color:${s.trash ? '#ef4444' : 'var(--muted)'}">${s.trash}</div><div class="label"><a href="trash.html">В корзине →</a></div></div>
    ${diskHtml}
  `;
}

function last14days() {
  const out = [];
  const base = todayIso();
  for (let i = 13; i >= 0; i--) out.push(isoAddDays(base, -i));
  return out;
}

function renderActivity(activity) {
  const map = {};
  activity.forEach(a => { map[a.d] = a.n; });
  const days = last14days().map(iso => {
    const dow = typeof isoDow === 'function' ? isoDow(iso) : -1;
    return { iso, label: fmtDayMonthIso(iso), n: map[iso] || 0, weekend: dow === 0 || dow === 6 };
  });
  const max = Math.max(1, ...days.map(x => x.n));
  const todayKey = todayIso();
  document.getElementById('activityChart').innerHTML = days.map(x => `
    <div class="bar-col ${x.weekend ? 'weekend' : ''}" title="${x.iso} — ${x.n} ${plural(x.n, 'запись', 'записи', 'записей')}">
      <div class="bar ${x.iso === todayKey ? 'today' : ''}" style="height:${Math.round(x.n / max * 100)}%"></div>
      <div class="bar-day">${x.label}</div>
    </div>`).join('');
}

function dashThumb(p) {
  if (typeof p === 'string' && p.startsWith('/uploads/')) return `${API}/uploads/thumb/${p.slice('/uploads/'.length)}`;
  return thumbSrc(p);
}

function renderRecent(rows) {
  const el = document.getElementById('recentList');
  if (!rows.length) { el.innerHTML = '<div class="dash-empty">Записей пока нет</div>'; return; }
  el.innerHTML = rows.map(e => `
    <div class="recent-item">
      ${e.photo_path
        ? `<img src="${dashThumb(e.photo_path)}" data-img="${API}${e.photo_path}" loading="lazy" decoding="async" alt="">`
        : `<div class="thumb"><i data-lucide="graduation-cap"></i></div>`}
      <div class="r-info">
        <div class="r-name">${esc(e.student_name)}</div>
        <div class="r-meta">${esc(e.group_name)} · ${fmtDateTime(e.created_at)}</div>
      </div>
      <a class="r-link" href="journal.html" title="В журнал">→</a>
    </div>`).join('');
}

function renderActive(rows) {
  const el = document.getElementById('activeList');
  if (!rows.length) { el.innerHTML = '<div class="dash-empty">Сейчас нет идущих групп</div>'; return; }
  el.innerHTML = rows.map(g => `
    <div class="active-item">
      <span class="a-name">${esc(g.name)}</span>
      <span class="a-right">
        <span class="a-time">${g.day_label} ${g.time_start}–${g.time_end}</span>
        <span class="a-now">сейчас</span>
      </span>
    </div>`).join('');
}

function renderTop(rows) {
  const el = document.getElementById('topList');
  if (!rows.length) { el.innerHTML = '<div class="dash-empty">Пока нет данных</div>'; return; }
  el.innerHTML = rows.map((x, i) => `
    <div class="top-item">
      <span class="top-rank ${i > 2 ? 'alt' : ''}">${i + 1}</span>
      <span class="top-name">${esc(x.student_name)}</span>
      <span class="top-count">${x.n}</span>
    </div>`).join('');
}

function renderWorkMarks(rows) {
  const el = document.getElementById('marksList');
  if (!el) return;
  if (!rows.length) { el.innerHTML = '<div class="dash-empty">За 2 недели отметок нет</div>'; return; }
  el.innerHTML = rows.map((x, i) => {
    const total = Number(x.total) || 0;
    const tone = total > 0 ? 'up' : total < 0 ? 'down' : 'flat';
    const sign = total > 0 ? `+${total}` : `${total}`;
    const marks = Number(x.marks) || 0;
    return `
    <div class="top-item" title="${esc(x.group_name || '')} · отметок: ${marks}">
      <span class="top-rank ${i > 2 ? 'alt' : ''}">${i + 1}</span>
      <span class="top-name">${esc(x.name)}<span class="marks-group">${esc(x.group_name || 'без группы')} · ${marks} ${plural(marks, 'отметка', 'отметки', 'отметок')}</span></span>
      <span class="top-count marks-${tone}">${sign}</span>
    </div>`;
  }).join('');
}

function renderPhotos(rows) {
  const el = document.getElementById('dashPhotos');
  if (!rows.length) { el.innerHTML = '<div class="dash-empty">Фото групп пока нет</div>'; return; }
  el.innerHTML = rows.map(p => `
    <div class="dash-photo" title="${esc(p.group_name)}">
      <img src="${dashThumb(p.photo_path)}" data-img="${API}${p.photo_path}" loading="lazy" decoding="async" alt="">
      ${p.caption ? `<div class="pcap">${esc(p.caption)}</div>` : ''}
    </div>`).join('');
}

async function saveStepState(taskKey, stepKey, isDone, reason) {
  const p = parseTaskKey(taskKey);
  if (!p) return;
  const res = await fetch(`${API}/api/post-lesson-tasks/step`, {
    method: 'POST',
    headers: { ...hdr(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ group_id: p.groupId, lesson_date: p.lessonDate, step_key: stepKey, is_done: isDone, reason }),
  });
  if (!res.ok) throw new Error('Не удалось сохранить шаг');
  loadDashboard();
}

async function closeTaskWithReason(taskKey, closeReason) {
  const p = parseTaskKey(taskKey);
  if (!p) return;
  const res = await fetch(`${API}/api/post-lesson-tasks/close`, {
    method: 'POST',
    headers: { ...hdr(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ group_id: p.groupId, lesson_date: p.lessonDate, close_reason: closeReason }),
  });
  if (!res.ok) throw new Error('Не удалось закрыть задачу');
  loadDashboard();
}

async function reopenTask(taskKey) {
  const p = parseTaskKey(taskKey);
  if (!p) return;
  const res = await fetch(`${API}/api/post-lesson-tasks/close`, {
    method: 'DELETE',
    headers: { ...hdr(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ group_id: p.groupId, lesson_date: p.lessonDate }),
  });
  if (!res.ok) throw new Error('Не удалось вернуть задачу');
  loadDashboard();
}

function parseTaskKey(key) {
  const idx = key.lastIndexOf('|');
  if (idx <= 0) return null;
  const groupId = parseInt(key.slice(0, idx), 10);
  const lessonDate = key.slice(idx + 1);
  if (!groupId || !/^\d{4}-\d{2}-\d{2}$/.test(lessonDate)) return null;
  return { groupId, lessonDate };
}

let currentPostTasks = [];
let dashReasonPending = null;

function renderPostLessonTasks(rows) {
  const el = document.getElementById('postLessonTasks');
  const summary = document.getElementById('postLessonTasksSummary');
  if (!el) return;
  const visible = (rows || []).filter(t => !t.closed);
  currentPostTasks = visible;
  if (!visible.length) {
    el.innerHTML = '<div class="dash-empty">Нет задач после занятий</div>';
    if (summary) summary.textContent = '';
    return;
  }
  const pendingCount = visible.filter(t => !t.all_done).length;
  const overdueCount = visible.filter(t => t.overdue && !t.all_done).length;
  if (summary) summary.textContent = `Невыполненных: ${pendingCount} · просроченных: ${overdueCount}`;
  el.innerHTML = visible.map(t => {
    const steps = t.steps;
    const completed = steps.filter(s => s.done).length;
    const allDone = completed === steps.length;
    const nextIdx = steps.findIndex(s => !s.done);
    const link = steps[nextIdx >= 0 ? nextIdx : 0].link;
    return `
    <div class="post-task ${allDone ? 'all-done' : ''} ${t.overdue && !allDone ? 'overdue' : ''} ${t.closed ? 'dismissed' : ''}" data-task-key="${esc(t.key)}" data-task-link="${esc(link)}" style="cursor:pointer">
      <div class="post-task-head">
        <div>
          <div class="post-task-title">${esc(t.group_name)} · ${esc(t.lesson_date)}</div>
          <div class="post-task-meta">${esc(t.lesson_time)}${t.tutor_name ? ' · ' + esc(t.tutor_name) : ''}${t.overdue && !allDone ? ' · долг' : ''}${t.closed && t.close_reason ? ' · ' + esc(t.close_reason) : ''}</div>
        </div>
        <span class="top-count">${completed}/${steps.length}</span>
      </div>
      <div class="post-task-steps">
        ${steps.map((s, i) => {
          const related = (s.key === 'shorts' && Array.isArray(s.related) && s.related.length) ? s.related : [];
          const title = related.length
            ? 'Короткие сообщения найдены, но не засчитаны: ' + related.map(r => r.resident + ' (' + r.lesson_date + (r.reason === 'date' ? ', другая дата' : ', другой автор') + ')').join('; ')
            : 'Нажмите, чтобы переключить статус';
          const reason = s.reason ? ' · причина: ' + esc(s.reason) : '';
          return `<span class="post-task-step ${s.done ? 'done' : ''} ${i === nextIdx ? 'next' : ''} ${(!s.done && related.length) ? 'warn' : ''}" data-task-key="${esc(t.key)}" data-step-key="${esc(s.key)}" style="cursor:pointer" title="${esc(title)}${reason}">${s.done ? '✓' : (related.length ? '⚠' : '○')} ${esc(s.label)}${related.length ? ' (' + related.length + ')' : ''}</span>`;
        }).join('')}
      </div>
      ${t.shorts_related && t.shorts_related.length ? `<div class="post-task-hint">⚠ Короткие сообщения найдены (${t.shorts_related.length}), но не засчитаны: ${t.shorts_related.map(r => esc(r.resident) + ' — ' + esc(r.lesson_date) + (r.reason === 'date' ? ' (другая дата)' : ' (другой автор)')).join(', ')}. Проверьте дату и автора.</div>` : ''}
      <div class="post-task-actions">
        ${t.closed
          ? `<button type="button" class="btn-xs post-task-restore" data-restore-task="${esc(t.key)}" title="Вернуть задачу">Вернуть</button>`
          : `<button type="button" class="btn-xs post-task-close" data-close-task="${esc(t.key)}" title="Закрыть задачу">Закрыть</button>`}
      </div>
    </div>`;
  }).join('');
  renderIcons();
}

function renderLessons(rows) {
  const el = document.getElementById('lessonList');
  if (!el) return;
  if (!rows.length) { el.innerHTML = '<div class="dash-empty">Отчётов пока нет</div>'; return; }
  el.innerHTML = rows.map(r => {
    const date = fmtDateOnlyIso(r.lesson_date);
    const time = r.lesson_time ? fmtHmStr(r.lesson_time) : '';
    return `
      <div class="lesson-dash-item" data-lesson="${r.id}">
        <div class="lesson-dash-head">
          <span class="lesson-dash-group">${esc(r.group_name)}</span>
          <span class="lesson-dash-when">${esc(date + (time ? ' · ' + time : ''))}</span>
        </div>
        <div class="lesson-dash-text">${esc(r.text)}</div>
      </div>`;
  }).join('');
}

let dashDigestItems = [];

function renderDigest(rows) {
  const el = document.getElementById('dashDigest');
  if (!el) return;
  dashDigestItems = rows;
  if (!rows.length) { el.innerHTML = '<div class="dash-empty">Сообщений нет</div>'; return; }
  el.innerHTML = rows.map(d => {
    const preview = d.preview_path
      ? '<img src="' + thumbSrc(d.preview_path) + '" class="digest-dash-preview" alt="превью">'
      : '';
    return '<div class="digest-dash-item" data-id="' + d.id + '">' +
      preview +
      '<div class="digest-dash-main">' +
        '<div class="digest-dash-title">' + esc(d.title) + '</div>' +
        '<div class="digest-dash-text">' + esc(d.body) + '</div>' +
        '<div class="digest-dash-foot">' + esc(d.author_name || '—') + ' · ' + fmtShortIso(d.created_at) + '</div>' +
        '<div class="digest-dash-actions">' +
          '<button type="button" class="btn-xs" data-action="open-digest" data-id="' + d.id + '">Открыть</button>' +
          '<a href="digest.html?id=' + d.id + '" class="btn-link btn-xs">Перейти →</a>' +
        '</div>' +
      '</div>' +
    '</div>';
  }).join('');
}

function digestViewImagesHtml(d) {
  const images = Array.isArray(d.images) ? d.images : [];
  if (!images.length) return '';
  return '<div class="digest-view-images">' + images.map(function(img) {
    return '<div class="digest-view-image"><img src="' + thumbSrc(img.path) + '" data-img="' + API + img.path + '" alt="' + esc(img.name || '') + '" loading="lazy" decoding="async"></div>';
  }).join('') + '</div>';
}

function previewSrc(p) {
  if (!p) return p;
  if (p.startsWith('/uploads/')) return `${API}${p}`;
  return thumbSrc(p);
}

function renderDigestView(d) {
  const pinned = !!d.is_pinned;
  const preview = d.preview_path ? '<img src="' + previewSrc(d.preview_path) + '" data-img="' + API + d.preview_path + '" class="digest-view-preview" alt="превью">' : '';
  const images = digestViewImagesHtml(d);
  const body = linkifyTextHtml(d.body || '');
  return '<div class="digest-view">' +
    preview +
    '<div class="digest-view-head">' +
      '<h2 class="digest-view-title">' + esc(d.title) + '</h2>' +
      (pinned ? '<span class="digest-badge">Закреплено</span>' : '') +
    '</div>' +
    '<div class="digest-view-meta">' + esc(d.author_name || '—') + ' · ' + fmtShortIso(d.created_at) + '</div>' +
    '<div class="digest-view-body" style="white-space:pre-wrap;word-break:break-word">' + body + '</div>' +
    images +
  '</div>';
}

function openDigestView(id) {
  const d = dashDigestItems.find(function(x) { return x.id === id; });
  if (!d) return;
  document.getElementById('digestViewTitle').textContent = esc(d.title);
  document.getElementById('digestViewContent').innerHTML = renderDigestView(d);
  document.getElementById('digestViewGo').href = 'digest.html?id=' + d.id;
  document.getElementById('digestViewModal').classList.add('open');
  renderIcons();
}

function closeDigestView() {
  document.getElementById('digestViewModal').classList.remove('open');
  document.getElementById('digestViewContent').innerHTML = '';
}

async function loadDigest() {
  let res;
  try {
    res = await fetch(`${API}/api/digests`, { headers: hdr() });
  } catch { return; }
  if (!res.ok) return;
  const data = await res.json().catch(function() { return {}; });
  const rows = Array.isArray(data.items) ? data.items : (Array.isArray(data) ? data : []);
  renderDigest(rows.slice(0, 5));
}

async function loadDashboard() {
  const res = await fetch(`${API}/api/dashboard`, { headers: hdr() });
  if (!res.ok) { document.getElementById('stats').innerHTML = '<div class="dash-empty">Не удалось загрузить данные</div>'; return; }
  const d = await res.json();
  renderStats(d.stats, d.disk);
  renderActivity(d.activity);
  renderRecent(d.recent_entries);
  renderActive(d.active_groups);
  renderTop(d.top_students);
  renderWorkMarks(d.work_marks || []);
  renderPhotos(d.photos);
  renderLessons(d.recent_lessons || []);
  renderPostLessonTasks(d.post_lesson_tasks || []);
  await loadDigest();
  renderIcons();
}

document.getElementById('imgModal').addEventListener('click', e => e.currentTarget.classList.remove('open'));

const lessonBtn = document.getElementById('lessonReportBtn');
if (lessonBtn) lessonBtn.addEventListener('click', () => openLessonModal());

function onLessonReportSaved() {
  loadDashboard();
}

document.addEventListener('click', e => {
  const item = e.target.closest('[data-lesson]');
  if (item && !e.target.closest('button')) openLessonModal({ id: item.dataset.lesson });
});

const postTasksContainer = document.getElementById('postLessonTasks');
if (postTasksContainer) {
  postTasksContainer.addEventListener('click', async (e) => {
    const closeBtn = e.target.closest('[data-close-task]');
    if (closeBtn) {
      e.preventDefault();
      e.stopPropagation();
      const t = currentPostTasks.find(x => x.key === closeBtn.dataset.closeTask);
      const modal = document.getElementById('dashReasonModal');
      const title = document.getElementById('dashReasonTitle');
      const sub = document.getElementById('dashReasonSub');
      const ta = document.getElementById('dashReasonText');
      if (t && !t.all_done && modal && title && sub && ta) {
        title.textContent = 'Укажите причину закрытия задачи';
        sub.textContent = `${esc(t.group_name || '')} · ${esc(t.lesson_date || '')}`;
        ta.value = '';
        dashReasonPending = { taskKey: closeBtn.dataset.closeTask, isTask: true };
        modal.classList.add('open');
        ta.focus();
        return;
      }
      try { await closeTaskWithReason(closeBtn.dataset.closeTask, ''); } catch (err) { showToast(err.message); }
      return;
    }
    const restoreBtn = e.target.closest('[data-restore-task]');
    if (restoreBtn) {
      e.preventDefault();
      e.stopPropagation();
      try { await reopenTask(restoreBtn.dataset.restoreTask); } catch (err) { showToast(err.message); }
      return;
    }
    const step = e.target.closest('[data-step-key]');
    if (step) {
      e.preventDefault();
      e.stopPropagation();
      const t = currentPostTasks.find(x => x.key === step.dataset.taskKey);
      const s = t && t.steps.find(x => x.key === step.dataset.stepKey);
      if (s && s.done) {
        try { await saveStepState(step.dataset.taskKey, step.dataset.stepKey, false, ''); } catch (err) { showToast(err.message); }
        return;
      }
      const modal2 = document.getElementById('dashReasonModal');
      const title2 = document.getElementById('dashReasonTitle');
      const sub2 = document.getElementById('dashReasonSub');
      const ta2 = document.getElementById('dashReasonText');
      if (t && s && modal2 && title2 && sub2 && ta2) {
        title2.textContent = `Причина закрытия шага: ${esc(s.label)}`;
        sub2.textContent = `${esc(t.group_name || '')} · ${esc(t.lesson_date || '')}`;
        ta2.value = s.reason || '';
        dashReasonPending = { taskKey: step.dataset.taskKey, stepKey: step.dataset.stepKey, isTask: false };
        modal2.classList.add('open');
        ta2.focus();
        return;
      }
      try { await saveStepState(step.dataset.taskKey, step.dataset.stepKey, true, ''); } catch (err) { showToast(err.message); }
      return;
    }
    const card = e.target.closest('.post-task[data-task-link]');
    if (card && card.dataset.taskLink) {
      window.location.href = card.dataset.taskLink;
    }
  });
}

const closeDoneTasksBtn = document.getElementById('closeDoneTasksBtn');
if (closeDoneTasksBtn) closeDoneTasksBtn.addEventListener('click', async () => {
  for (const t of currentPostTasks.filter(x => x.all_done)) {
    try { await closeTaskWithReason(t.key, ''); } catch { /* ignore */ }
  }
});
const closeAllTasksBtn = document.getElementById('closeAllTasksBtn');
if (closeAllTasksBtn) closeAllTasksBtn.addEventListener('click', async () => {
  for (const t of currentPostTasks) {
    if (!t.all_done) {
      try { await closeTaskWithReason(t.key, ''); } catch { /* ignore */ }
    }
  }
});

document.getElementById('digestViewClose').addEventListener('click', closeDigestView);
document.getElementById('digestViewCloseBtn').addEventListener('click', closeDigestView);
document.getElementById('digestViewModal').addEventListener('click', function(e) {
  if (e.target === e.currentTarget) closeDigestView();
});
document.addEventListener('keydown', function(e) {
  if (e.key === 'Escape' && document.getElementById('digestViewModal').classList.contains('open')) closeDigestView();
});

document.addEventListener('click', function(e) {
  const btn = e.target.closest('[data-action="open-digest"]');
  if (btn) {
    e.preventDefault();
    openDigestView(parseInt(btn.dataset.id, 10));
    return;
  }
});

const dashReasonSave = document.getElementById('dashReasonSave');
const dashReasonCancel = document.getElementById('dashReasonCancel');
const dashReasonModal = document.getElementById('dashReasonModal');
if (dashReasonSave) dashReasonSave.addEventListener('click', async () => {
  if (!dashReasonPending) return;
  const ta = document.getElementById('dashReasonText');
  const reason = (ta && ta.value || '').trim();
  try {
    if (dashReasonPending.isTask) {
      await closeTaskWithReason(dashReasonPending.taskKey, reason);
    } else {
      await saveStepState(dashReasonPending.taskKey, dashReasonPending.stepKey, true, reason);
    }
  } catch (err) {
    showToast(err.message || 'Не удалось сохранить');
    return;
  }
  closeDashReasonModal();
});
if (dashReasonCancel) dashReasonCancel.addEventListener('click', closeDashReasonModal);
if (dashReasonModal) dashReasonModal.addEventListener('click', (e) => { if (e.target === dashReasonModal) closeDashReasonModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDashReasonModal(); });

function closeDashReasonModal() {
  const modal = document.getElementById('dashReasonModal');
  if (modal) modal.classList.remove('open');
  dashReasonPending = null;
  const ta = document.getElementById('dashReasonText');
  if (ta) ta.value = '';
}

function setDashNavOpen(open) {
  document.body.classList.toggle('dash-nav-open', !!open);
  const overlay = document.getElementById('dashNavOverlay');
  if (overlay) overlay.hidden = !open;
  const btn = document.getElementById('dashMenuBtn');
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

const dashMenuBtn = document.getElementById('dashMenuBtn');
const dashNavOverlay = document.getElementById('dashNavOverlay');
const dashSidebar = document.getElementById('sidebar');
if (dashMenuBtn) dashMenuBtn.addEventListener('click', () => setDashNavOpen(!document.body.classList.contains('dash-nav-open')));
if (dashNavOverlay) dashNavOverlay.addEventListener('click', () => setDashNavOpen(false));
if (dashSidebar) {
  dashSidebar.addEventListener('click', e => {
    if (!document.body.classList.contains('dash-nav-open')) return;
    if (e.target.closest('.nav-dot')) return;
    if (e.target.closest('a')) setDashNavOpen(false);
  });
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.body.classList.contains('dash-nav-open')) setDashNavOpen(false);
});
const dashMobileMq = window.matchMedia('(max-width: 900px)');
const syncDashViewport = () => {
  if (dashMobileMq.matches) document.documentElement.classList.remove('sidebar-collapsed');
  else setDashNavOpen(false);
};
if (dashMobileMq.addEventListener) dashMobileMq.addEventListener('change', syncDashViewport);
syncDashViewport();

(async () => {
  if (await checkAuth()) {
    buildSidebar(document.body.dataset.page);
    renderIcons();
    loadDashboard();
  }
})();