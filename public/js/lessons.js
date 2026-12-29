const PAGE_SIZE = 20;
let page = 1;
let total = 0;
let searchTimer = null;
let groupsLoaded = false;

let lessonGalleryList = [];
let lessonGalleryIndex = -1;

function syncLessonGalleryNav() {
  const nav = document.getElementById('imgModalNav');
  const count = document.getElementById('imgModalCount');
  if (!nav || !count) return;
  const multi = lessonGalleryList.length > 1 && lessonGalleryIndex >= 0;
  nav.hidden = !multi;
  if (multi) count.textContent = `${lessonGalleryIndex + 1} / ${lessonGalleryList.length}`;
}

function showLessonGalleryImage(i) {
  if (!lessonGalleryList.length) return;
  const n = lessonGalleryList.length;
  lessonGalleryIndex = ((i % n) + n) % n;
  showImg(lessonGalleryList[lessonGalleryIndex]);
  syncLessonGalleryNav();
}

function openLessonGallery(images, index) {
  lessonGalleryList = Array.isArray(images) ? images.filter(Boolean) : [];
  if (!lessonGalleryList.length) return;
  showLessonGalleryImage(index || 0);
}

function closeLessonGallery() {
  lessonGalleryList = [];
  lessonGalleryIndex = -1;
  const nav = document.getElementById('imgModalNav');
  if (nav) nav.hidden = true;
}

function lessonGalleryItemKey(el) {
  return el.closest('.lesson-attach-item') || el.closest('.lesson-attach-image') || el;
}

function collectLessonGalleryShots(wrap) {
  const seen = new Set();
  return [...wrap.querySelectorAll('[data-img]')].filter(el => {
    const key = lessonGalleryItemKey(el);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function bindLessonGallery() {
  const prev = document.getElementById('imgModalPrev');
  const next = document.getElementById('imgModalNext');
  const modal = document.getElementById('imgModal');
  document.addEventListener('click', e => {
    const imgEl = e.target.closest('[data-img]');
    if (!imgEl) return;
    const wrap = imgEl.closest('.lesson-attach-list');
    if (!wrap) return;
    const shots = collectLessonGalleryShots(wrap);
    const idx = shots.findIndex(el => lessonGalleryItemKey(el) === lessonGalleryItemKey(imgEl));
    if (idx < 0 || shots.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    openLessonGallery(shots.map(el => el.dataset.img), idx);
  }, true);
  if (prev) prev.addEventListener('click', e => { e.stopPropagation(); showLessonGalleryImage(lessonGalleryIndex - 1); });
  if (next) next.addEventListener('click', e => { e.stopPropagation(); showLessonGalleryImage(lessonGalleryIndex + 1); });
  if (modal) {
    modal.addEventListener('click', e => {
      if (e.target.closest('.img-modal-nav')) return;
      if (e.target === modal) closeLessonGallery();
    });
  }
  document.addEventListener('keydown', e => {
    if (lessonGalleryIndex < 0 || lessonGalleryList.length < 2) return;
    const modalOpen = modal && modal.classList.contains('open');
    if (!modalOpen) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); showLessonGalleryImage(lessonGalleryIndex - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); showLessonGalleryImage(lessonGalleryIndex + 1); }
  });
}

function lessonDateText(iso) {
  const s = String(iso || '').slice(0, 10);
  if (!s) return '';
  return fmtShortIso(s) || s;
}

function lessonWhenText(r) {
  const date = lessonDateText(r.lesson_date);
  const time = r.lesson_time ? fmtHmStr(r.lesson_time) : '';
  return time ? `${date}, ${time}` : date;
}

function lessonAuthorText(r) {
  const name = r.author_name || r.author_username;
  if (!name) return '';
  const upd = r.updated_at && r.created_at && new Date(r.updated_at).getTime() - new Date(r.created_at).getTime() > 60000;
  return upd ? `${name} · изменён ${notifyTime(r.updated_at)}` : name;
}

function canManageLesson(r) {
  if (isAdmin()) return true;
  if (!currentUser || r.author_id == null) return false;
  return Number(r.author_id) === Number(currentUser.id);
}

function lessonAiBadgeHtml(r) {
  const st = r.ai_status;
  if (!st || st === 'none') return '';
  if (st === 'pending' || st === 'processing') return `<span class="ai-badge ai-badge-ic ai-badge-processing" title="ИИ проверяет текст по шаблону"><i data-lucide="loader"></i></span>`;
  if (st === 'done' && r.text_ai) return '<span class="ai-badge ai-badge-done" title="ИИ оформил текст по шаблону">ИИ</span>';
  if (st === 'skipped') return '<span class="ai-badge ai-badge-skipped" title="Текст уже соответствует шаблону">По шаблону</span>';
  if (st === 'reverted') return '<span class="ai-badge ai-badge-reverted" title="Возвращена исходная версия текста">Оригинал</span>';
  if (st === 'error') return `<span class="ai-badge ai-badge-error" title="Проверка по шаблону не удалась: ${esc(r.ai_error || 'ошибка ИИ')}">Ошибка ИИ</span>`;
  return `<span class="ai-badge ai-badge-ic ai-badge-${esc(st)}" title="Статус ИИ: ${esc(st)}">${esc(st)}</span>`;
}

function lessonCommentBadgeHtml(r) {
  if (!r.internal_comment || !String(r.internal_comment).trim()) return '';
  return `<button type="button" class="lesson-comment-badge" data-comment="${esc(String(r.id))}" title="Есть внутренний комментарий для тьюторов — нажмите, чтобы прочитать" aria-label="Внутренний комментарий для тьюторов"><i data-lucide="message-square-text"></i></button>`;
}

function ensureLessonCommentModal() {
  let modal = document.getElementById('lessonCommentModal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.id = 'lessonCommentModal';
  modal.innerHTML = `<div class="lesson-file-modal lesson-comment-modal">
    <div class="lesson-file-head">
      <span class="lesson-file-name">Внутренний комментарий для тьюторов</span>
      <div class="lesson-file-actions"><button type="button" class="lesson-file-close" id="lessonCommentClose" title="Закрыть"><i data-lucide="x"></i></button></div>
    </div>
    <div class="lesson-comment-body" id="lessonCommentBody"></div>
  </div>`;
  document.body.appendChild(modal);
  modal.querySelector('#lessonCommentClose').addEventListener('click', closeLessonCommentModal);
  modal.addEventListener('click', e => { if (e.target === modal) closeLessonCommentModal(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && modal.classList.contains('open')) closeLessonCommentModal();
  });
  renderIcons();
  return modal;
}

function openLessonCommentModal(id) {
  const text = lessonComments.get(String(id)) || '';
  if (!text) return;
  const modal = ensureLessonCommentModal();
  modal.querySelector('#lessonCommentBody').textContent = text;
  modal.classList.add('open');
  const closeBtn = modal.querySelector('#lessonCommentClose');
  if (closeBtn) closeBtn.focus();
}

function closeLessonCommentModal() {
  const modal = document.getElementById('lessonCommentModal');
  if (modal) modal.classList.remove('open');
}

function lessonAttachmentsHtml(r) {
  const list = Array.isArray(r.attachments) ? r.attachments : [];
  if (!list.length) return '';
  const items = list.map(a => {
    if (a.kind === 'link') {
      return `<a class="lesson-attach-link" href="${lessonAttachAttr(a.url)}" target="_blank" rel="noopener noreferrer" title="${lessonAttachAttr(a.name)}"><i data-lucide="link"></i><span>${esc(a.name)}</span></a>`;
    }
    const href = lessonAttachFileUrl(a, { play: true });
    if (lessonAttachIsImage(a.name)) {
      const full = lessonAttachFileUrl(a);
      return `<a class="lesson-attach-image" href="${lessonAttachAttr(full)}" data-img="${lessonAttachAttr(full)}" target="_blank" rel="noopener noreferrer" title="${lessonAttachAttr(a.name)}"><img src="${lessonAttachAttr(lessonAttachFileUrl(a, { thumb: true }))}" data-img="${lessonAttachAttr(full)}" data-fallback="${lessonAttachAttr(full)}" alt="${lessonAttachAttr(a.name)}" loading="lazy"></a>`;
    }
    const viewAttrs = lessonAttachmentViewable(a.name)
      ? ` data-view-file="${lessonAttachAttr(a.token)}" data-view-name="${lessonAttachAttr(a.name)}" title="Открыть для просмотра"`
      : ` title="${lessonAttachAttr(a.name)}"`;
    return `<a class="lesson-attach-link" href="${lessonAttachAttr(href)}"${viewAttrs} target="_blank" rel="noopener noreferrer"><i data-lucide="paperclip"></i><span>${esc(a.name)}</span></a>`;
  }).join('');
  return `<div class="lesson-attach-list lesson-attach-list--card">${items}</div>`;
}

function lessonItemHtml(r) {
  const isToday = String(r.lesson_date).slice(0, 10) === lessonTodayIso();
  const author = lessonAuthorText(r);
  const canRevert = !!r.text_original && r.text_original !== r.text;
  const canManage = canManageLesson(r);
  return `
    <div class="lesson-item" data-lesson="${r.id}">
      <div class="lesson-item-head">
        <span class="lesson-group">${esc(r.group_name || '')}</span>
        <span class="lesson-when"><i data-lucide="clock-3"></i>${esc(lessonWhenText(r))}</span>
        ${isToday ? '<span class="lesson-badge today">сегодня</span>' : ''}
        ${lessonCommentBadgeHtml(r)}
        ${lessonAiBadgeHtml(r)}
        <div class="lesson-actions">
          <button type="button" class="btn-link" data-versions="${r.id}">История</button>
          ${canRevert && canManage ? `<button type="button" class="btn-link" data-revert="${r.id}" title="Вернуть исходный текст тьютора">↩ Оригинал</button>` : ''}
          ${canManage ? `<button type="button" class="btn-link" data-edit="${r.id}">Редактировать</button>` : `<button type="button" class="btn-link" data-edit="${r.id}">Открыть</button>`}
          ${canManage ? `<button type="button" class="btn-link danger" data-del="${r.id}">Удалить</button>` : ''}
        </div>
      </div>
      ${r.topic ? `<div class="lesson-topic">${esc(r.topic)}</div>` : ''}
      <div class="lesson-text">${esc(r.text || '')}</div>
      ${lessonAttachmentsHtml(r)}
      ${author ? `<div class="lesson-author">${esc(author)}</div>` : ''}
    </div>`;
}

const lessonComments = new Map();

function renderLessons(items) {
  const list = document.getElementById('lessonsList');
  const state = document.getElementById('lessonsState');
  lessonComments.clear();
  items.forEach(r => {
    if (r.internal_comment && String(r.internal_comment).trim()) lessonComments.set(String(r.id), String(r.internal_comment));
  });
  list.innerHTML = items.length
    ? items.map(lessonItemHtml).join('')
    : '<div class="empty">Отчётов пока нет</div>';
  if (state) {
    state.textContent = total ? `Показано ${items.length} из ${total}` : '';
  }
  renderIcons();
}

async function loadLessons() {
  const q = new URLSearchParams();
  const gid = document.getElementById('groupFilter').value;
  const df = document.getElementById('dateFrom').value;
  const dt = document.getElementById('dateTo').value;
  const search = document.getElementById('searchInput').value.trim();
  if (gid) q.set('group_id', gid);
  if (df) q.set('date_from', df);
  if (dt) q.set('date_to', dt);
  if (search) q.set('search', search);
  q.set('limit', String(PAGE_SIZE));
  q.set('offset', String((page - 1) * PAGE_SIZE));
  const list = document.getElementById('lessonsList');
  try {
    const res = await fetch(`${API}/api/lesson-reports?${q.toString()}`, { headers: hdr() });
    if (!res.ok) {
      list.innerHTML = `<div class="empty">Ошибка загрузки (${res.status})</div>`;
      return;
    }
    const data = await res.json();
    total = Number(data.total) || 0;
    const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (page > maxPage) { page = maxPage; return loadLessons(); }
    renderLessons(data.items || []);
    renderPager(document.getElementById('pager'), page, maxPage, p => { page = p; loadLessons(); });
  } catch {
    list.innerHTML = '<div class="empty">Ошибка сети</div>';
  }
}

async function loadGroupFilter() {
  if (groupsLoaded) return;
  const sel = document.getElementById('groupFilter');
  const groups = await loadLessonGroups();
  groups.forEach(g => {
    const o = document.createElement('option');
    o.value = g.id;
    o.textContent = g.branch_name ? `${g.name} (${g.branch_name})` : g.name;
    sel.appendChild(o);
  });
  groupsLoaded = true;
}

async function deleteLesson(id) {
  if (!confirm('Удалить отчёт о занятии?')) return;
  const res = await fetch(`${API}/api/lesson-reports/${id}`, { method: 'DELETE', headers: hdr() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { showToast(data.error || 'Не удалось удалить отчёт'); return; }
  showToast('Отчёт удалён');
  loadLessons();
}

async function revertLessonAi(id) {
  if (!confirm('Вернуть исходный текст отчёта (до оформления по шаблону)?')) return;
  const res = await fetch(`${API}/api/lesson-reports/${id}/ai/revert`, { method: 'POST', headers: hdr() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { showToast(data.error || 'Не удалось вернуть оригинал'); return; }
  showToast('Возвращён исходный текст отчёта');
  loadLessons();
}

function onLessonReportSaved() {
  loadLessons();
}

document.getElementById('lessonsList').addEventListener('click', e => {
  const comment = e.target.closest('[data-comment]');
  if (comment) { openLessonCommentModal(comment.dataset.comment); return; }
  const edit = e.target.closest('[data-edit]');
  if (edit) { openLessonModal({ id: edit.dataset.edit }); return; }
  const versions = e.target.closest('[data-versions]');
  if (versions) { openLessonVersions(versions.dataset.versions); return; }
  const revert = e.target.closest('[data-revert]');
  if (revert) { revertLessonAi(revert.dataset.revert); return; }
  const del = e.target.closest('[data-del]');
  if (del) { deleteLesson(del.dataset.del); }
});

document.getElementById('addLessonBtn').addEventListener('click', () => {
  openLessonModal({ groupId: document.getElementById('groupFilter').value });
});

document.getElementById('groupFilter').addEventListener('change', () => { page = 1; loadLessons(); });
document.getElementById('dateFrom').addEventListener('change', () => { page = 1; loadLessons(); });
document.getElementById('dateTo').addEventListener('change', () => { page = 1; loadLessons(); });
document.getElementById('searchInput').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { page = 1; loadLessons(); }, 350);
});

let lessonLiveSource = null;
let lessonRefreshTimer = null;

function connectLessonLive() {
  if (lessonLiveSource) { lessonLiveSource.close(); lessonLiveSource = null; }
  const connect = () => {
    const t = sessionStorage.getItem('authToken');
    if (!t) return;
    lessonLiveSource = new EventSource(`${API}/api/events?token=${encodeURIComponent(t)}`);
    lessonLiveSource.addEventListener('lessons_changed', () => {
      if (lessonRefreshTimer) return;
      lessonRefreshTimer = setTimeout(() => {
        lessonRefreshTimer = null;
        loadLessons();
      }, 300);
    });
    lessonLiveSource.addEventListener('lesson_report_status', () => loadLessons());
    lessonLiveSource.onerror = () => {
      if (lessonLiveSource) { lessonLiveSource.close(); lessonLiveSource = null; }
      setTimeout(connect, 5000);
    };
  };
  connect();
  window.addEventListener('beforeunload', () => { if (lessonLiveSource) lessonLiveSource.close(); });
}

connectLessonLive();

function setLessonsNavOpen(open) {
  document.body.classList.toggle('lessons-nav-open', !!open);
  const overlay = document.getElementById('lessonsNavOverlay');
  if (overlay) overlay.hidden = !open;
  const btn = document.getElementById('lessonsMenuBtn');
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

const lessonsMenuBtn = document.getElementById('lessonsMenuBtn');
const lessonsNavOverlay = document.getElementById('lessonsNavOverlay');
const lessonsSidebar = document.getElementById('sidebar');
if (lessonsMenuBtn) lessonsMenuBtn.addEventListener('click', () => setLessonsNavOpen(!document.body.classList.contains('lessons-nav-open')));
if (lessonsNavOverlay) lessonsNavOverlay.addEventListener('click', () => setLessonsNavOpen(false));
if (lessonsSidebar) {
  lessonsSidebar.addEventListener('click', e => {
    if (!document.body.classList.contains('lessons-nav-open')) return;
    if (e.target.closest('.nav-dot')) return;
    if (e.target.closest('a')) setLessonsNavOpen(false);
  });
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.body.classList.contains('lessons-nav-open')) setLessonsNavOpen(false);
});
const lessonsMobileMq = window.matchMedia('(max-width: 900px)');
const syncLessonsViewport = () => {
  if (lessonsMobileMq.matches) document.documentElement.classList.remove('sidebar-collapsed');
  else setLessonsNavOpen(false);
};
if (lessonsMobileMq.addEventListener) lessonsMobileMq.addEventListener('change', syncLessonsViewport);
syncLessonsViewport();

(async () => {
  if (!(await checkAuth())) return;
  buildSidebar(document.body.dataset.page);
  bindLessonGallery();
  await loadGroupFilter();
  loadLessons();
})();