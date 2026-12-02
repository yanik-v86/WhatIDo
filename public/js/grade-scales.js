(function () {
  const state = { items: [], draft: null, imageTarget: -1 };

  function el(id) {
    return document.getElementById(id);
  }

  function a(s) {
    return esc(String(s == null ? '' : s)).replace(/"/g, '&quot;');
  }

  function canManage(s) {
    if (!s || typeof currentUser === 'undefined' || !currentUser) return false;
    if (currentUser.role === 'admin') return true;
    return s.created_by != null && Number(s.created_by) === Number(currentUser.id);
  }

  function isAdmin() {
    return typeof currentUser !== 'undefined' && !!currentUser && currentUser.role === 'admin';
  }

  function openModal(id) {
    const node = el(id);
    if (node) node.classList.add('open');
  }

  function closeModal(id) {
    const node = el(id);
    if (node) node.classList.remove('open');
  }

  function showList() {
    el('qsEditorView').hidden = true;
    el('qsListView').hidden = false;
  }

  function showEditor() {
    el('qsListView').hidden = true;
    el('qsEditorView').hidden = false;
  }

  async function fetchScales() {
    const res = await fetch(API + '/api/grade-scales', { headers: hdr() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Не удалось загрузить критерии');
    state.items = Array.isArray(data.items) ? data.items : [];
  }

  function renderList() {
    const list = el('qsList');
    if (!state.items.length) {
      list.innerHTML = '<div class="qs-empty">Критериев пока нет. Создайте первый — например «Шкала на 15 баллов».</div>';
      return;
    }
    list.innerHTML = state.items.map(s => {
      const ranges = (s.ranges || []).map(r =>
        `<span class="qs-range-chip">${esc(String(r.min_score))}–${esc(String(r.max_score))}: ${esc(r.label || '')}</span>`
      ).join('');
      const acts = canManage(s)
        ? `<div class="qs-item-acts">
            <button type="button" class="btn-link" data-qs-edit="${s.id}">Изменить</button>
            <button type="button" class="btn-link danger" data-qs-del="${s.id}">Удалить</button>
          </div>`
        : '';
      return `<div class="qs-item">
        <div class="qs-item-head">
          <div class="qs-item-main">
            <div class="qs-item-name">${esc(s.name || '')}${s.is_shared ? ' <span class="qs-tag">Доступна всем</span>' : ''}</div>
            ${s.description ? `<div class="qs-item-desc">${esc(s.description)}</div>` : ''}
          </div>
          ${acts}
        </div>
        <div class="qs-item-ranges">${ranges || '<span class="qs-range-chip">нет диапазонов</span>'}</div>
      </div>`;
    }).join('');
  }

  function blankDraft() {
    return {
      id: null,
      name: '',
      description: '',
      sort_order: 0,
      is_shared: false,
      ranges: [{ min_score: 0, max_score: '', label: '', image_path: null }],
    };
  }

  function renderRanges() {
    const d = state.draft;
    el('qsRanges').innerHTML = d.ranges.map((r, i) => `<div class="qs-range" data-ri="${i}">
      <input type="number" min="0" step="0.01" class="settings-input qs-min" data-field="min_score" value="${a(r.min_score)}" placeholder="Мин. балл">
      <input type="number" min="0" step="0.01" class="settings-input qs-max" data-field="max_score" value="${a(r.max_score)}" placeholder="Макс. балл">
      <input class="settings-input qs-label" data-field="label" maxlength="200" value="${a(r.label)}" placeholder="Результат, напр. Отлично">
      <div class="qs-range-img">
        ${r.image_path ? `<img src="${a(thumbSrc(r.image_path))}" alt="">` : '<span class="qs-noimg">нет</span>'}
        <button type="button" class="btn-link" data-qs-img="${i}">${r.image_path ? 'Заменить' : 'Картинка'}</button>
        ${r.image_path ? `<button type="button" class="btn-link danger" data-qs-imgdel="${i}">Убрать</button>` : ''}
      </div>
      <button type="button" class="btn-link danger" data-qs-rmrange="${i}" title="Удалить диапазон">✕</button>
    </div>`).join('');
    renderIcons();
  }

  function renderEditor() {
    const d = state.draft;
    el('qsName').value = d.name;
    el('qsDesc').value = d.description;
    el('qsSort').value = d.sort_order;
    el('qsPublicField').hidden = !isAdmin();
    el('qsPublic').checked = isAdmin() && d.is_shared === true;
    el('qsEditorTitle').textContent = d.id ? 'Изменить критерий' : 'Новый критерий оценки';
    renderRanges();
  }

  function startCreate() {
    state.draft = blankDraft();
    renderEditor();
    showEditor();
  }

  function startEdit(id) {
    const s = state.items.find(x => Number(x.id) === Number(id));
    if (!s) return;
    state.draft = {
      id: s.id,
      name: s.name || '',
      description: s.description || '',
      sort_order: Number(s.sort_order) || 0,
      is_shared: s.is_shared === true,
      ranges: (s.ranges || []).map(r => ({
        min_score: Number(r.min_score),
        max_score: Number(r.max_score),
        label: r.label || '',
        image_path: r.image_path || null,
      })),
    };
    if (!state.draft.ranges.length) state.draft.ranges.push({ min_score: 0, max_score: '', label: '', image_path: null });
    renderEditor();
    showEditor();
  }

  async function save() {
    const d = state.draft;
    if (!d) return;
    const name = el('qsName').value.trim();
    if (!name) return showToast('Укажите название критерия', true);
    if (!d.ranges.length) return showToast('Добавьте хотя бы один диапазон', true);
    const ranges = [];
    for (const r of d.ranges) {
      const min = Number(r.min_score);
      const max = Number(r.max_score);
      const label = String(r.label || '').trim();
      if (!label) return showToast('У каждого диапазона должен быть результат', true);
      if (r.max_score === '' || !Number.isFinite(min) || !Number.isFinite(max)) return showToast('Укажите минимальный и максимальный балл', true);
      if (max < min) return showToast('Максимальный балл меньше минимального', true);
      ranges.push({ min_score: min, max_score: max, label, image_path: r.image_path || null });
    }
    const payload = {
      name,
      description: el('qsDesc').value.trim(),
      sort_order: Number(el('qsSort').value) || 0,
      is_shared: el('qsPublic').checked === true,
      ranges,
    };
    const btn = el('qsSaveBtn');
    btn.disabled = true;
    try {
      const res = await fetch(API + '/api/grade-scales' + (d.id ? '/' + d.id : ''), {
        method: d.id ? 'PUT' : 'POST',
        headers: hdrJson(),
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось сохранить критерий');
      await fetchScales();
      renderList();
      showList();
      showToast('Критерий сохранён');
    } catch (e) {
      showToast(e.message, true);
    } finally {
      btn.disabled = false;
    }
  }

  async function remove(id) {
    const item = state.items.find(x => Number(x.id) === Number(id));
    if (!item) return;
    if (!confirm(`Удалить критерий «${item.name}»? Тесты, где он выбран, останутся без градации.`)) return;
    try {
      const res = await fetch(API + '/api/grade-scales/' + id, { method: 'DELETE', headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось удалить критерий');
      await fetchScales();
      renderList();
      showToast('Критерий удалён');
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function openImagePicker(index) {
    state.imageTarget = Number(index);
    openModal('qsImageModal');
    el('qsImgGrid').innerHTML = '<div class="qs-empty">Загрузка…</div>';
    try {
      const res = await fetch(API + '/api/grade-scales/images', { headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить картинки');
      const items = Array.isArray(data.items) ? data.items : [];
      el('qsImgGrid').innerHTML = items.length
        ? items.map(p => `<button type="button" class="qs-img-cell" data-qs-pickimg="${a(p)}"><img src="${a(thumbSrc(p))}" alt=""></button>`).join('')
        : '<div class="qs-empty">Картинок пока нет — загрузите первую.</div>';
    } catch (e) {
      el('qsImgGrid').innerHTML = `<div class="qs-empty">${esc(e.message)}</div>`;
    }
  }

  async function loadScales() {
    el('qsList').innerHTML = '<div class="qs-empty">Загрузка…</div>';
    try {
      await fetchScales();
      renderList();
    } catch (e) {
      el('qsList').innerHTML = `<div class="qs-empty">${esc(e.message)}</div>`;
    }
  }

  function bind() {
    const btn = el('quizScalesBtn');
    if (!btn) return;
    btn.addEventListener('click', () => {
      showList();
      openModal('quizScalesModal');
      loadScales();
    });
    el('qsCloseBtn').addEventListener('click', () => closeModal('quizScalesModal'));
    el('qsNewBtn').addEventListener('click', startCreate);
    el('qsCancelBtn').addEventListener('click', showList);
    el('qsSaveBtn').addEventListener('click', save);
    el('qsAddRange').addEventListener('click', () => {
      state.draft.ranges.push({ min_score: 0, max_score: '', label: '', image_path: null });
      renderRanges();
    });
    el('qsList').addEventListener('click', e => {
      const edit = e.target.closest('[data-qs-edit]');
      if (edit) { startEdit(edit.dataset.qsEdit); return; }
      const del = e.target.closest('[data-qs-del]');
      if (del) { remove(del.dataset.qsDel); return; }
    });
    el('qsRanges').addEventListener('input', e => {
      const input = e.target.closest('[data-field]');
      if (!input) return;
      const row = input.closest('[data-ri]');
      if (!row) return;
      const i = Number(row.dataset.ri);
      if (!state.draft || !state.draft.ranges[i]) return;
      state.draft.ranges[i][input.dataset.field] = input.value;
    });
    el('qsRanges').addEventListener('click', e => {
      const img = e.target.closest('[data-qs-img]');
      if (img) { openImagePicker(img.dataset.qsImg); return; }
      const delImg = e.target.closest('[data-qs-imgdel]');
      if (delImg) {
        state.draft.ranges[Number(delImg.dataset.qsImgdel)].image_path = null;
        renderRanges();
        return;
      }
      const rm = e.target.closest('[data-qs-rmrange]');
      if (rm) {
        state.draft.ranges.splice(Number(rm.dataset.qsRmrange), 1);
        renderRanges();
      }
    });
    el('qsImgGrid').addEventListener('click', e => {
      const cell = e.target.closest('[data-qs-pickimg]');
      if (!cell) return;
      const target = state.draft && state.draft.ranges[state.imageTarget];
      if (target) target.image_path = cell.dataset.qsPickimg;
      closeModal('qsImageModal');
      renderRanges();
    });
    el('qsImgCancel').addEventListener('click', () => closeModal('qsImageModal'));
    el('qsImgFile').addEventListener('change', async e => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const fd = new FormData();
      fd.append('photo', file);
      try {
        const res = await fetch(API + '/api/grade-scales/upload', { method: 'POST', headers: hdr(), body: fd });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Не удалось загрузить картинку');
        const target = state.draft && state.draft.ranges[state.imageTarget];
        if (target) target.image_path = data.path;
        closeModal('qsImageModal');
        renderRanges();
      } catch (err) {
        showToast(err.message, true);
      }
    });
    el('quizScalesModal').addEventListener('click', e => {
      if (e.target.id === 'quizScalesModal') closeModal('quizScalesModal');
    });
    el('qsImageModal').addEventListener('click', e => {
      if (e.target.id === 'qsImageModal') closeModal('qsImageModal');
    });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (el('qsImageModal').classList.contains('open')) {
        closeModal('qsImageModal');
        return;
      }
      if (el('quizScalesModal').classList.contains('open')) closeModal('quizScalesModal');
    });
  }

  bind();
})();
