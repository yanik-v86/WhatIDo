(function () {
  let items = [];
  let loading = false;
  let deletedMode = false;
  let loadSeq = 0;

  function attr(s) {
    return esc(String(s == null ? '' : s)).replace(/"/g, '&quot;');
  }

  function filters() {
    return {
      search: document.getElementById('quizSearch').value.trim(),
      kind: document.getElementById('quizKindFilter').value,
      mine: document.getElementById('quizMineOnly').checked ? '1' : '',
      deleted: document.getElementById('quizDeletedOnly').checked ? '1' : '',
    };
  }

  function kindLabel(kind) {
    return kind === 'survey' ? 'Опрос' : 'Тест';
  }

  function cardHtml(q) {
    const cover = q.cover_path
      ? `<img src="${attr(thumbSrc(q.cover_path))}" alt="">`
      : '<span class="quiz-cover-ic"><i data-lucide="clipboard-list"></i></span>';
    const flags = [];
    flags.push(`<span class="quiz-flag${q.is_published ? ' on' : ''}">${q.is_published ? 'Опубликован' : 'Черновик'}</span>`);
    if (q.allow_anonymous) flags.push('<span class="quiz-flag on">Анонимный</span>');
    if (q.deleted_at) flags.push('<span class="quiz-flag del">Удалён</span>');
    const attempts = q.kind === 'test'
      ? `Попыток: <b>${q.attempt_count}</b>${q.my_attempt_count ? ` · моих: <b>${q.my_attempt_count}</b>` : ''}`
      : `Ответов: <b>${q.attempt_count}</b>`;
    const actions = [];
    if (q.deleted_at) {
      if (q.can_edit) {
        actions.push(`<button type="button" class="btn-link" data-restore="${q.id}">Восстановить</button>`);
        actions.push(`<button type="button" class="btn-link danger" data-perm="${q.id}">Удалить навсегда</button>`);
      }
    } else {
      if (q.can_take) actions.push(`<a class="btn-link" href="quiz.html?id=${q.id}">Пройти</a>`);
      if (q.can_edit) actions.push(`<a class="btn-link" href="quiz-edit.html?id=${q.id}">Изменить</a>`);
      if (q.can_edit) actions.push(`<button type="button" class="btn-link" data-stats="${q.id}">Статистика</button>`);
      if (q.can_edit) actions.push(`<button type="button" class="btn-link danger" data-del="${q.id}">Удалить</button>`);
    }
    return `<article class="quiz-card" data-open="${q.deleted_at ? '' : q.id}">
      <div class="quiz-cover">${cover}<span class="quiz-kind-badge${q.kind === 'survey' ? ' survey' : ''}">${kindLabel(q.kind)}</span></div>
      <div class="quiz-body">
        <div class="quiz-title">${esc(q.title || 'Без названия')}</div>
        ${q.description ? `<div class="quiz-desc">${esc(q.description)}</div>` : ''}
        <div class="quiz-meta">
          <span>Вопросов: <b>${q.question_count}</b></span>
          <span>${attempts}</span>
        </div>
        <div class="quiz-meta">
          <span>${esc(q.author_name || 'Автор удалён')}</span>
          <span>${fmtDateTime(q.updated_at)}</span>
        </div>
        <div class="quiz-flags">${flags.join('')}</div>
      </div>
      <div class="quiz-foot">${actions.join('')}</div>
    </article>`;
  }

  function render() {
    const list = document.getElementById('quizList');
    const empty = document.getElementById('quizEmpty');
    if (loading) {
      list.innerHTML = '';
      empty.hidden = true;
      return;
    }
    if (!items.length) {
      list.innerHTML = '';
      empty.hidden = false;
      empty.className = 'quiz-empty';
      empty.textContent = deletedMode ? 'В корзине нет тестов и опросов' : 'Тестов и опросов пока нет';
      return;
    }
    empty.hidden = true;
    list.innerHTML = items.map(cardHtml).join('');
    renderIcons();
  }

  async function load() {
    const seq = ++loadSeq;
    loading = true;
    render();
    const f = filters();
    deletedMode = !!f.deleted;
    const params = new URLSearchParams();
    if (f.search) params.set('search', f.search);
    if (f.kind) params.set('kind', f.kind);
    if (f.mine) params.set('mine', f.mine);
    if (f.deleted) params.set('deleted', f.deleted);
    try {
      const res = await fetch(API + '/api/quizzes?' + params.toString(), { headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (seq !== loadSeq) return;
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить тесты');
      items = Array.isArray(data.items) ? data.items : [];
    } catch (e) {
      if (seq !== loadSeq) return;
      items = [];
      loading = false;
      const list = document.getElementById('quizList');
      const empty = document.getElementById('quizEmpty');
      list.innerHTML = '';
      empty.hidden = false;
      empty.className = 'quiz-error';
      empty.innerHTML = `${esc(e.message)}<div style="margin-top:10px"><button type="button" class="btn-primary ghost" id="quizRetry">Повторить</button></div>`;
      document.getElementById('quizRetry').addEventListener('click', () => {
        empty.className = 'quiz-empty';
        load();
      });
      return;
    }
    if (seq !== loadSeq) return;
    loading = false;
    render();
  }

  async function createQuiz(kind) {
    try {
      const res = await fetch(API + '/api/quizzes', {
        method: 'POST',
        headers: hdrJson(),
        body: JSON.stringify({ kind }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось создать');
      location.href = 'quiz-edit.html?id=' + data.quiz.id;
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function removeQuiz(id) {
    if (!confirm('Удалить тест? Он попадёт в корзину и будет удалён окончательно по истечении срока.')) return;
    try {
      const res = await fetch(API + '/api/quizzes/' + id, { method: 'DELETE', headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось удалить');
      showToast('Тест удалён');
      await load();
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function restoreQuiz(id) {
    try {
      const res = await fetch(API + '/api/quizzes/' + id + '/restore', { method: 'PUT', headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось восстановить');
      showToast('Тест восстановлен');
      await load();
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function purgeQuiz(id) {
    if (!confirm('Удалить тест навсегда вместе с вопросами и файлами?')) return;
    try {
      const res = await fetch(API + '/api/quizzes/' + id + '/permanent', { method: 'DELETE', headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось удалить');
      showToast('Тест удалён навсегда');
      await load();
    } catch (e) {
      showToast(e.message, true);
    }
  }

  function bind() {
    document.getElementById('quizNewTestBtn').addEventListener('click', () => createQuiz('test'));
    document.getElementById('quizNewSurveyBtn').addEventListener('click', () => createQuiz('survey'));
    document.getElementById('quizSearch').addEventListener('input', () => {
      clearTimeout(bind.t);
      bind.t = setTimeout(load, 300);
    });
    document.getElementById('quizKindFilter').addEventListener('change', load);
    document.getElementById('quizMineOnly').addEventListener('change', load);
    document.getElementById('quizDeletedOnly').addEventListener('change', load);

    document.addEventListener('click', e => {
      const del = e.target.closest('[data-del]');
      if (del) { e.preventDefault(); removeQuiz(del.dataset.del); return; }
      const restore = e.target.closest('[data-restore]');
      if (restore) { e.preventDefault(); restoreQuiz(restore.dataset.restore); return; }
      const perm = e.target.closest('[data-perm]');
      if (perm) { e.preventDefault(); purgeQuiz(perm.dataset.perm); return; }
      const stats = e.target.closest('[data-stats]');
      if (stats) { e.preventDefault(); location.href = 'quiz.html?id=' + stats.dataset.stats + '&tab=stats'; return; }
      if (e.target.closest('a')) return;
      const card = e.target.closest('[data-open]');
      if (card && card.dataset.open) location.href = 'quiz.html?id=' + card.dataset.open;
    });
  }

  function connectLive() {
    let t = null;
    const es = new EventSource(API + '/api/events?token=' + encodeURIComponent(token || ''));
    es.addEventListener('quizzes_changed', () => {
      clearTimeout(t);
      t = setTimeout(load, 400);
    });
  }

  async function init() {
    if (!(await checkAuth())) return;
    buildSidebar(document.body.dataset.page);
    bind();
    renderIcons();
    await load();
    connectLive();
  }

  init();
})();
