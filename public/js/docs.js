(function () {
  const el = id => document.getElementById(id);
  const treeEl = el('docsTree');
  const contentEl = el('docsContent');
  const editorEl = el('docsEditor');
  const titleEl = el('docsEditTitle');
  const sectionEl = el('docsEditSection');
  const publishedEl = el('docsEditPublished');
  const publicEl = el('docsEditPublic');
  const publicWrap = el('docsEditPublicWrap');
  const bodyEl = el('docsEditBody');
  const previewEl = el('docsPreview');
  const hintEl = el('docsEditHint');
  const searchEl = el('docsSearch');
  const imageFileEl = el('docsImageFile');
  const sectionModal = el('docsSectionModal');
  const sectionTitleEl = el('docsSectionTitle');
  const sectionParentEl = el('docsSectionParent');
  const sectionTutorEl = el('docsSectionTutor');
  const sectionPublicEl = el('docsSectionPublic');
  const sectionDeleteBtn = el('docsSectionDeleteBtn');

  const COLLAPSE_KEY = 'whatido.docs.collapsed';
  let tree = [];
  let current = null;
  let editState = null;
  let sectionEditId = null;
  let collapsed = new Set();
  let searchTimer = null;
  let previewTimer = null;

  try {
    const saved = JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '[]');
    if (Array.isArray(saved)) collapsed = new Set(saved.map(Number));
  } catch (e) {}

  async function req(path, options) {
    const opts = options || {};
    const headers = opts.body instanceof FormData ? hdr() : hdrJson();
    const res = await fetch(API + path, Object.assign({}, opts, { headers }));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Ошибка запроса');
    return data;
  }

  function saveCollapsed() {
    localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...collapsed]));
  }

  function sectionList() {
    const out = [];
    const walk = (nodes, depth) => {
      for (const node of nodes) {
        out.push(Object.assign({}, node, { depth }));
        walk(node.children || [], depth + 1);
      }
    };
    walk(tree, 0);
    return out;
  }

  function findSection(id) {
    return sectionList().find(s => Number(s.id) === Number(id)) || null;
  }

  function findSectionNode(id) {
    let found = null;
    const walk = nodes => {
      for (const node of nodes) {
        if (Number(node.id) === Number(id)) { found = node; return; }
        walk(node.children || []);
        if (found) return;
      }
    };
    walk(tree);
    return found;
  }

  function canCreateAnywhere() {
    return isAdmin() || sectionList().some(s => s.can_write);
  }

  function updateNewArticleButton() {
    const btn = el('docsNewArticleBtn');
    if (btn) btn.hidden = !canCreateAnywhere();
  }

  async function loadTree() {
    const data = await req('/api/docs/tree');
    tree = data.sections || [];
    updateNewArticleButton();
    if (searchEl.value.trim().length >= 2) {
      renderTree();
      runSearch();
    } else {
      renderTree();
    }
  }

  function renderIconsSafe() {
    if (typeof renderIcons === 'function') renderIcons();
  }

  function sectionActs(node) {
    const acts = [];
    if (node.can_write) acts.push(`<button type="button" data-act="add-article" data-id="${node.id}" title="Новая статья"><i data-lucide="file-plus"></i></button>`);
    if (isAdmin()) {
      acts.push(`<button type="button" data-act="add-sub" data-id="${node.id}" title="Подраздел"><i data-lucide="folder-plus"></i></button>`);
      acts.push(`<button type="button" data-act="edit-section" data-id="${node.id}" title="Изменить раздел"><i data-lucide="pencil"></i></button>`);
      acts.push(`<button type="button" data-act="section-up" data-id="${node.id}" title="Выше"><i data-lucide="arrow-up"></i></button>`);
      acts.push(`<button type="button" data-act="section-down" data-id="${node.id}" title="Ниже"><i data-lucide="arrow-down"></i></button>`);
    }
    return acts.join('');
  }

  function articleRow(article, depth) {
    const active = current && Number(current.id) === Number(article.id);
    const acts = isAdmin()
      ? `<button type="button" data-act="article-up" data-id="${article.id}" data-section="${article.section_id}" title="Выше"><i data-lucide="arrow-up"></i></button>
         <button type="button" data-act="article-down" data-id="${article.id}" data-section="${article.section_id}" title="Ниже"><i data-lucide="arrow-down"></i></button>`
      : '';
    return `<div class="docs-article-row">
      <a href="#a=${encodeURIComponent(article.slug)}" data-slug="${esc(article.slug)}" class="${active ? 'active' : ''}" style="padding-left:${26 + depth * 14}px" title="${esc(article.title)}">${esc(article.title)}${article.is_published ? '' : '<span class="docs-dot" title="Черновик"></span>'}</a>
      <span class="docs-row-acts">${acts}</span>
    </div>`;
  }

  function sectionNode(node, depth) {
    const closed = collapsed.has(Number(node.id));
    const hasItems = (node.children && node.children.length) || (node.articles && node.articles.length);
    const chev = hasItems
      ? `<button type="button" class="docs-chev${closed ? ' closed' : ''}" data-toggle="${node.id}" aria-label="Свернуть раздел"><i data-lucide="chevron-down"></i></button>`
      : '<span style="width:14px;flex:none"></span>';
    const children = closed ? '' : [
      ...(node.children || []).map(child => sectionNode(child, depth + 1)),
      ...(node.articles || []).map(article => articleRow(article, depth + 1)),
    ].join('');
    return `<div class="docs-node">
      <div class="docs-section-row" data-section="${node.id}" style="padding-left:${8 + depth * 14}px">
        ${chev}
        <i data-lucide="${closed ? 'folder' : 'folder-open'}"></i>
        <span class="docs-section-title">${esc(node.title)}</span>
        <span class="docs-row-acts">${sectionActs(node)}</span>
      </div>
      <div class="docs-children"${closed ? ' hidden' : ''}>${children}</div>
    </div>`;
  }

  function renderTree() {
    if (!tree.length) {
      treeEl.innerHTML = '<div class="docs-empty">Разделов пока нет</div>';
      renderIconsSafe();
      return;
    }
    treeEl.innerHTML = tree.map(node => sectionNode(node, 0)).join('');
    renderIconsSafe();
  }

  function renderEmpty() {
    contentEl.hidden = false;
    editorEl.hidden = true;
    contentEl.innerHTML = `<div class="docs-article"><div class="docs-empty" style="padding:60px 16px">Выберите статью слева${canCreateAnywhere() ? ' или создайте новую' : ''}</div></div>`;
  }

  function articleHtml(article) {
    const actions = [];
    if (article.can_edit) {
      actions.push('<button type="button" class="btn-primary ghost" data-doc-act="edit">Редактировать</button>');
      actions.push('<button type="button" class="btn-primary ghost" data-doc-act="delete" style="color:#ef4444;border-color:rgba(239,68,68,.35)">Удалить</button>');
    }
    if (article.is_public) {
      actions.push('<button type="button" class="btn-primary ghost" data-doc-act="copy">Скопировать публичную ссылку</button>');
    }
    const meta = [];
    if (article.author_name) meta.push(`<span>${esc(article.author_name)}</span>`);
    if (article.updated_at) meta.push(`<span>Обновлено: ${fmtDateTime(article.updated_at)}</span>`);
    if (!article.is_published) meta.push('<span class="docs-badge">Черновик</span>');
    if (article.is_public) meta.push('<span class="docs-badge public">Публичная</span>');
    return `<article class="docs-article">
      <div class="docs-crumbs">${esc(article.section_title || '')}</div>
      <h1>${esc(article.title)}</h1>
      <div class="docs-meta">${meta.join('')}</div>
      <div class="docs-article-actions">${actions.join('')}</div>
      <div class="docs-body">${WhatIDoMD.render(article.body)}</div>
    </article>`;
  }

  function renderArticle() {
    if (!current) return renderEmpty();
    contentEl.hidden = false;
    editorEl.hidden = true;
    contentEl.innerHTML = articleHtml(current);
    markActive();
  }

  function markActive() {
    treeEl.querySelectorAll('.docs-article-row a').forEach(a => {
      a.classList.toggle('active', !!current && a.dataset.slug === current.slug);
    });
  }

  async function openArticle(slug, updateHash) {
    if (editState && editState.dirty && !confirm('Несохранённые изменения будут потеряны. Продолжить?')) return;
    const data = await req('/api/docs/articles/' + encodeURIComponent(slug));
    current = data.item;
    editState = null;
    if (updateHash !== false) history.replaceState(null, '', '#a=' + encodeURIComponent(current.slug));
    renderArticle();
    markActive();
  }

  function fillSectionSelect(selectedId) {
    const list = sectionList().filter(s => isAdmin() || s.can_write);
    sectionEl.innerHTML = list.map(s => {
      const prefix = s.depth ? '\u00A0\u00A0'.repeat(s.depth) + '— ' : '';
      return `<option value="${s.id}">${esc(prefix + s.title)}</option>`;
    }).join('');
    if (selectedId && list.some(s => Number(s.id) === Number(selectedId))) sectionEl.value = String(selectedId);
    return list.length > 0;
  }

  function markDirty() {
    if (!editState) return;
    editState.dirty = true;
    hintEl.textContent = 'Есть несохранённые изменения';
  }

  function updatePreview() {
    previewEl.innerHTML = bodyEl.value.trim()
      ? WhatIDoMD.render(bodyEl.value)
      : '<div class="docs-preview-empty">Предпросмотр появится здесь</div>';
  }

  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(updatePreview, 150);
  }

  function startEdit(article, presetSectionId) {
    if (article && !article.can_edit) {
      showToast('Нет прав на редактирование этой статьи', true);
      return;
    }
    const list = sectionList().filter(s => isAdmin() || s.can_write);
    if (!list.length) {
      showToast('Нет разделов, где вам разрешено писать', true);
      return;
    }
    editState = { id: article ? article.id : null, dirty: false };
    titleEl.value = article ? article.title : '';
    bodyEl.value = article ? article.body : '';
    publishedEl.checked = article ? article.is_published : true;
    publicEl.checked = article ? article.is_public : false;
    publicWrap.hidden = !isAdmin();
    const preferred = article ? article.section_id : (presetSectionId || (current && current.section_id));
    fillSectionSelect(preferred);
    hintEl.textContent = '';
    contentEl.hidden = true;
    editorEl.hidden = false;
    updatePreview();
    renderIconsSafe();
    titleEl.focus();
    titleEl.select();
  }

  function closeEditor() {
    editorEl.hidden = true;
    contentEl.hidden = false;
    editState = null;
    hintEl.textContent = '';
  }

  function cancelEdit() {
    if (editState && editState.dirty && !confirm('Отменить несохранённые изменения?')) return;
    closeEditor();
    if (current) renderArticle(); else renderEmpty();
  }

  async function saveArticle() {
    if (!editState) return;
    const title = titleEl.value.trim();
    if (!title) { showToast('Введите заголовок статьи', true); titleEl.focus(); return; }
    const sectionId = parseInt(sectionEl.value, 10);
    if (!Number.isInteger(sectionId) || sectionId < 1) { showToast('Выберите раздел', true); return; }
    const payload = {
      section_id: sectionId,
      title,
      body: bodyEl.value,
      is_published: publishedEl.checked,
      is_public: isAdmin() ? publicEl.checked : false,
    };
    const saveBtn = el('docsSaveBtn');
    saveBtn.disabled = true;
    try {
      const path = editState.id ? '/api/docs/articles/' + editState.id : '/api/docs/articles';
      const method = editState.id ? 'PUT' : 'POST';
      const data = await req(path, { method, body: JSON.stringify(payload) });
      editState.dirty = false;
      closeEditor();
      await loadTree();
      await openArticle(data.item.slug);
      showToast('Статья сохранена');
    } catch (e) {
      showToast(e.message, true);
    } finally {
      saveBtn.disabled = false;
    }
  }

  async function deleteArticle() {
    if (!current || !current.can_edit) return;
    if (!confirm(`Удалить статью «${current.title}»? Действие необратимо.`)) return;
    try {
      await req('/api/docs/articles/' + current.id, { method: 'DELETE' });
      const slug = current.slug;
      current = null;
      history.replaceState(null, '', location.pathname);
      await loadTree();
      renderEmpty();
      showToast('Статья удалена');
    } catch (e) {
      showToast(e.message, true);
    }
  }

  function copyPublicLink() {
    if (!current) return;
    const url = `${location.origin}/docs-public.html?slug=${encodeURIComponent(current.slug)}`;
    const done = () => showToast('Ссылка скопирована');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done).catch(() => prompt('Публичная ссылка', url));
    } else {
      prompt('Публичная ссылка', url);
    }
  }

  function applyWrap(before, after, fallback) {
    const start = bodyEl.selectionStart;
    const end = bodyEl.selectionEnd;
    const selected = bodyEl.value.slice(start, end);
    const inner = selected || fallback || '';
    bodyEl.setRangeText(before + inner + after, start, end, 'end');
    bodyEl.focus();
    if (!selected && inner) {
      bodyEl.setSelectionRange(start + before.length, start + before.length + inner.length);
    }
    markDirty();
    updatePreview();
  }

  function applyPrefix(prefix) {
    const start = bodyEl.selectionStart;
    const lineStart = bodyEl.value.lastIndexOf('\n', start - 1) + 1;
    bodyEl.setRangeText(prefix, lineStart, lineStart, 'end');
    bodyEl.focus();
    markDirty();
    updatePreview();
  }

  function insertBlock(text) {
    const start = bodyEl.selectionStart;
    const before = bodyEl.value.slice(0, start);
    const prefix = before && !before.endsWith('\n') ? '\n' : '';
    bodyEl.setRangeText(prefix + text + '\n', start, bodyEl.selectionEnd, 'end');
    bodyEl.focus();
    markDirty();
    updatePreview();
  }

  function applyToolbar(kind) {
    if (kind === 'bold') return applyWrap('**', '**', 'жирный текст');
    if (kind === 'italic') return applyWrap('*', '*', 'курсив');
    if (kind === 'strike') return applyWrap('~~', '~~', 'зачёркнутый');
    if (kind === 'code') return applyWrap('`', '`', 'код');
    if (kind === 'h2') return applyPrefix('## ');
    if (kind === 'h3') return applyPrefix('### ');
    if (kind === 'ul') return applyPrefix('- ');
    if (kind === 'ol') return applyPrefix('1. ');
    if (kind === 'quote') return applyPrefix('> ');
    if (kind === 'hr') return insertBlock('---');
    if (kind === 'link') return applyWrap('[', '](https://)', 'текст ссылки');
    if (kind === 'table') return insertBlock('| Колонка | Колонка |\n| --- | --- |\n|  |  |');
    if (kind === 'image') { imageFileEl.click(); return; }
  }

  async function uploadImage(file) {
    if (!file || !file.type || !file.type.startsWith('image/')) {
      showToast('Можно вставлять только изображения', true);
      return;
    }
    showToast('Загрузка картинки...');
    try {
      const form = new FormData();
      form.append('image', file);
      const data = await req('/api/docs/images', { method: 'POST', body: form });
      const alt = (file.name || 'картинка').replace(/\.[^.]+$/, '');
      insertBlock(`![${alt}](${data.item.path})`);
      showToast('Картинка добавлена');
    } catch (e) {
      showToast(e.message, true);
    }
  }

  function fillParentSelect(excludeId, selectedId) {
    const list = sectionList().filter(s => Number(s.id) !== Number(excludeId));
    sectionParentEl.innerHTML = '<option value="">— Корень —</option>' + list.map(s => {
      const prefix = s.depth ? '\u00A0\u00A0'.repeat(s.depth) + '— ' : '';
      return `<option value="${s.id}">${esc(prefix + s.title)}</option>`;
    }).join('');
    sectionParentEl.value = selectedId ? String(selectedId) : '';
  }

  function openSectionModal(id, parentId) {
    const section = id ? findSection(id) : null;
    sectionEditId = section ? Number(section.id) : null;
    el('docsSectionModalTitle').textContent = section ? 'Изменить раздел' : 'Новый раздел';
    sectionTitleEl.value = section ? section.title : '';
    sectionTutorEl.checked = section ? !!section.tutor_edit : false;
    sectionPublicEl.checked = section ? !!section.is_public : false;
    fillParentSelect(section ? section.id : null, section ? section.parent_id : (parentId || null));
    sectionDeleteBtn.style.display = section ? '' : 'none';
    sectionModal.classList.add('open');
    sectionTitleEl.focus();
    sectionTitleEl.select();
  }

  function closeSectionModal() {
    sectionModal.classList.remove('open');
    sectionEditId = null;
  }

  async function saveSection() {
    const title = sectionTitleEl.value.trim();
    if (!title) { showToast('Введите название раздела', true); sectionTitleEl.focus(); return; }
    const payload = {
      title,
      parent_id: sectionParentEl.value ? parseInt(sectionParentEl.value, 10) : null,
      tutor_edit: sectionTutorEl.checked,
      is_public: sectionPublicEl.checked,
    };
    try {
      const path = sectionEditId ? '/api/docs/sections/' + sectionEditId : '/api/docs/sections';
      await req(path, { method: sectionEditId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      closeSectionModal();
      await loadTree();
      if (current) {
        try { await openArticle(current.slug); } catch (e) {}
      }
      showToast('Раздел сохранён');
    } catch (e) {
      showToast(e.message, true);
    }
  }

  function countArticles(node) {
    let total = (node.articles || []).length;
    for (const child of node.children || []) total += countArticles(child);
    return total;
  }

  async function deleteSection() {
    if (!sectionEditId) return;
    const node = findSectionNode(sectionEditId);
    const count = node ? countArticles(node) : 0;
    const warning = count ? ` Вместе с ним удалятся статьи: ${count}.` : '';
    if (!confirm(`Удалить раздел «${sectionTitleEl.value.trim()}»?${warning}`)) return;
    try {
      const id = sectionEditId;
      await req('/api/docs/sections/' + id, { method: 'DELETE' });
      closeSectionModal();
      await loadTree();
      if (current) {
        try { await openArticle(current.slug); } catch (e) { current = null; history.replaceState(null, '', location.pathname); renderEmpty(); }
      }
      showToast('Раздел удалён');
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function moveSection(id, direction) {
    const section = findSection(id);
    if (!section) return;
    const siblings = sectionList().filter(s => String(s.parent_id || '') === String(section.parent_id || ''));
    const index = siblings.findIndex(s => Number(s.id) === Number(id));
    const target = index + direction;
    if (index < 0 || target < 0 || target >= siblings.length) return;
    const swap = siblings[index];
    siblings[index] = siblings[target];
    siblings[target] = swap;
    try {
      await req('/api/docs/sections/reorder', {
        method: 'PUT',
        body: JSON.stringify({ ids: siblings.map(s => s.id) }),
      });
      await loadTree();
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function moveArticle(id, sectionId, direction) {
    const node = findSectionNode(sectionId);
    if (!node) return;
    const articles = (node.articles || []).slice();
    const index = articles.findIndex(a => Number(a.id) === Number(id));
    const target = index + direction;
    if (index < 0 || target < 0 || target >= articles.length) return;
    const swap = articles[index];
    articles[index] = articles[target];
    articles[target] = swap;
    try {
      await req('/api/docs/articles/reorder', {
        method: 'PUT',
        body: JSON.stringify({ section_id: Number(sectionId), ids: articles.map(a => a.id) }),
      });
      await loadTree();
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function runSearch() {
    const query = searchEl.value.trim();
    if (query.length < 2) { renderTree(); return; }
    try {
      const data = await req('/api/docs/search?q=' + encodeURIComponent(query));
      if (!data.items.length) {
        treeEl.innerHTML = '<div class="docs-empty">Ничего не найдено</div>';
        return;
      }
      treeEl.innerHTML = `<div class="docs-search-results">${data.items.map(item => {
        const excerpt = String(item.excerpt || '').replace(/\s+/g, ' ').trim();
        return `<div class="docs-search-item" data-slug="${esc(item.slug)}">
          <b>${esc(item.title)}</b>
          <span>${esc(excerpt)}</span>
          <em>${esc(item.section_title || '')}</em>
        </div>`;
      }).join('')}</div>`;
    } catch (e) {
      showToast(e.message, true);
    }
  }

  function bindTree() {
    treeEl.addEventListener('click', e => {
      const act = e.target.closest('[data-act]');
      if (act) {
        e.preventDefault();
        e.stopPropagation();
        const id = parseInt(act.dataset.id, 10);
        const action = act.dataset.act;
        if (action === 'add-article') return startEdit(null, id);
        if (action === 'add-sub') return openSectionModal(null, id);
        if (action === 'edit-section') return openSectionModal(id, null);
        if (action === 'section-up') return moveSection(id, -1);
        if (action === 'section-down') return moveSection(id, 1);
        if (action === 'article-up') return moveArticle(id, parseInt(act.dataset.section, 10), -1);
        if (action === 'article-down') return moveArticle(id, parseInt(act.dataset.section, 10), 1);
        return;
      }
      const toggle = e.target.closest('[data-toggle]');
      if (toggle) {
        e.preventDefault();
        e.stopPropagation();
        const id = Number(toggle.dataset.toggle);
        if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
        saveCollapsed();
        renderTree();
        return;
      }
      const link = e.target.closest('[data-slug]');
      if (link) {
        e.preventDefault();
        openArticle(link.dataset.slug).catch(err => showToast(err.message, true));
        return;
      }
      const row = e.target.closest('.docs-section-row');
      if (row) {
        const id = Number(row.dataset.section);
        if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
        saveCollapsed();
        renderTree();
      }
    });
  }

  function bindEditor() {
    el('docsToolbar').addEventListener('click', e => {
      const btn = e.target.closest('[data-md]');
      if (!btn) return;
      e.preventDefault();
      applyToolbar(btn.dataset.md);
    });
    bodyEl.addEventListener('input', () => { markDirty(); schedulePreview(); });
    bodyEl.addEventListener('dragover', e => {
      if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault();
      bodyEl.classList.add('docs-drop');
    });
    bodyEl.addEventListener('dragleave', () => bodyEl.classList.remove('docs-drop'));
    bodyEl.addEventListener('drop', async e => {
      const files = [...(e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files : [])];
      if (!files.length) return;
      e.preventDefault();
      bodyEl.classList.remove('docs-drop');
      for (const file of files) await uploadImage(file);
    });
    bodyEl.addEventListener('paste', async e => {
      const data = e.clipboardData;
      if (!data) return;
      const files = [...(data.files || [])].filter(f => f.type && f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      for (const file of files) await uploadImage(file);
    });
    [titleEl, sectionEl, publishedEl, publicEl].forEach(control => {
      control.addEventListener('input', markDirty);
      control.addEventListener('change', markDirty);
    });
    imageFileEl.addEventListener('change', async () => {
      const file = imageFileEl.files && imageFileEl.files[0];
      imageFileEl.value = '';
      if (file) await uploadImage(file);
    });
    el('docsSaveBtn').addEventListener('click', saveArticle);
    el('docsCancelBtn').addEventListener('click', cancelEdit);
  }

  function bindPage() {
    el('docsNewArticleBtn').addEventListener('click', () => startEdit(null, current ? current.section_id : null));
    el('docsNewSectionBtn').addEventListener('click', () => openSectionModal(null, null));
    contentEl.addEventListener('click', e => {
      const btn = e.target.closest('[data-doc-act]');
      if (!btn) return;
      const action = btn.dataset.docAct;
      if (action === 'edit') startEdit(current);
      if (action === 'delete') deleteArticle();
      if (action === 'copy') copyPublicLink();
    });
    searchEl.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(runSearch, 250);
    });
    el('docsSectionSave').addEventListener('click', saveSection);
    el('docsSectionCancel').addEventListener('click', closeSectionModal);
    sectionDeleteBtn.addEventListener('click', deleteSection);
    sectionModal.addEventListener('click', e => { if (e.target === sectionModal) closeSectionModal(); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && sectionModal.classList.contains('open')) closeSectionModal();
      if ((e.ctrlKey || e.metaKey) && e.key === 's' && editState) {
        e.preventDefault();
        saveArticle();
      }
    });
    window.addEventListener('beforeunload', e => {
      if (editState && editState.dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  async function init() {
    if (!(await checkAuth())) return;
    buildSidebar(document.body.dataset.page);
    if (!isAdmin()) el('docsNewSectionBtn').hidden = true;
    bindTree();
    bindEditor();
    bindPage();
    renderIconsSafe();
    try {
      await loadTree();
    } catch (e) {
      showToast(e.message, true);
    }
    const hash = location.hash.replace(/^#a=/, '');
    if (hash) {
      try {
        await openArticle(decodeURIComponent(hash), false);
      } catch (e) {
        renderEmpty();
      }
    } else {
      renderEmpty();
    }
    renderIconsSafe();
  }

  init();
})();
