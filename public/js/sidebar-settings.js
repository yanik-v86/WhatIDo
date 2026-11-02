let sidebarItems = [];

async function loadSidebarSettings() {
  const res = await fetch(`${API}/api/sidebar`, { headers: hdr() });
  if (!res.ok) throw new Error('load failed');
  const data = await res.json();
  sidebarItems = (data.items || []).map(x => ({ ...x }));
  renderSidebarSettings();
}

function renderSidebarSettings() {
  const base = sidebarItems.filter(x => x.section === 'base').sort((a, b) => a.sort_order - b.sort_order);
  const admin = sidebarItems.filter(x => x.section === 'admin').sort((a, b) => a.sort_order - b.sort_order);
  document.getElementById('sidebarBaseList').innerHTML = base.map(renderSidebarItem).join('');
  document.getElementById('sidebarAdminList').innerHTML = admin.map(renderSidebarItem).join('');
  renderIcons();
  bindSidebarDrag();
}

function renderSidebarItem(it) {
  const disabled = it.enabled === false;
  const isTutor = it.section === 'base' && it.tutor_visible === true && it.enabled !== false;
  const isAdminOnly = it.section === 'admin' || it.tutor_visible === false;
  let statusCls = 'status-admin';
  let statusText = 'Только админ';
  if (disabled) { statusCls = 'status-off'; statusText = 'Отключён'; }
  else if (isTutor) { statusCls = 'status-tutor'; statusText = 'Доступно тьюторам'; }
  const handle = `<span class="sidebar-item-handle" draggable="true" data-drag="${esc(it.page)}" title="Перетащить"><i data-lucide="grip-vertical"></i></span>`;
  const icon = `<span class="sidebar-item-icon"><i data-lucide="${esc(it.icon)}"></i></span>`;
  const tutorToggle = it.section === 'base'
    ? `<label class="sidebar-toggle"><input type="checkbox" data-tutor="${esc(it.page)}" ${it.tutor_visible ? 'checked' : ''} ${disabled ? 'disabled' : ''}> Доступно тьюторам</label>`
    : '';
  const enabledToggle = it.page === 'sidebar'
    ? `<label class="sidebar-toggle"><input type="checkbox" data-enabled="${esc(it.page)}" checked disabled> Включён</label>`
    : `<label class="sidebar-toggle"><input type="checkbox" data-enabled="${esc(it.page)}" ${it.enabled !== false ? 'checked' : ''}> Включён</label>`;
  return `<div class="sidebar-item ${disabled ? 'disabled' : ''}" data-page="${esc(it.page)}" data-section="${esc(it.section)}">
    ${handle}
    ${icon}
    <div class="sidebar-item-label">
      ${esc(it.label)}
      <small>${esc(it.page)}</small>
    </div>
    <div class="sidebar-item-controls">
      ${tutorToggle}
      ${enabledToggle}
      <span class="sidebar-status ${statusCls}">${statusText}</span>
    </div>
  </div>`;
}

function bindSidebarDrag() {
  const lists = [document.getElementById('sidebarBaseList'), document.getElementById('sidebarAdminList')];
  lists.forEach(list => {
    if (!list) return;
    list.querySelectorAll('.sidebar-item').forEach(item => {
      const handle = item.querySelector('.sidebar-item-handle');
      if (!handle) return;
      handle.addEventListener('dragstart', e => {
        e.dataTransfer.setData('text/plain', item.dataset.page);
        e.dataTransfer.effectAllowed = 'move';
        item.classList.add('dragging');
      });
      handle.addEventListener('dragend', () => item.classList.remove('dragging'));
    });
    list.addEventListener('dragover', e => {
      e.preventDefault();
      const dragging = list.querySelector('.dragging');
      if (!dragging) return;
      const after = getDragAfterElement(list, e.clientY);
      if (after == null) list.appendChild(dragging);
      else list.insertBefore(dragging, after);
    });
    list.addEventListener('drop', e => {
      e.preventDefault();
      lists.forEach(l => l.querySelectorAll('.sidebar-item').forEach(i => i.classList.remove('drag-over')));
    });
  });
  // sync toggles
  document.querySelectorAll('[data-tutor]').forEach(cb => {
    cb.addEventListener('change', () => {
      const it = sidebarItems.find(x => x.page === cb.dataset.tutor);
      if (it) it.tutor_visible = cb.checked;
      renderSidebarSettings();
    });
  });
  document.querySelectorAll('[data-enabled]').forEach(cb => {
    cb.addEventListener('change', () => {
      if (cb.dataset.enabled === 'sidebar') return;
      const it = sidebarItems.find(x => x.page === cb.dataset.enabled);
      if (it) it.enabled = cb.checked;
      renderSidebarSettings();
    });
  });
}

function getDragAfterElement(container, y) {
  const els = [...container.querySelectorAll('.sidebar-item:not(.dragging)')];
  let closest = { offset: Number.NEGATIVE_INFINITY, element: null };
  for (const el of els) {
    const box = el.getBoundingClientRect();
    const offset = y - box.top - box.height / 2;
    if (offset < 0 && offset > closest.offset) {
      closest = { offset, element: el };
    }
  }
  return closest.element;
}

async function saveSidebarSettings() {
  const hint = document.getElementById('sidebarSaveHint');
  const btn = document.getElementById('sidebarSaveBtn');
  // rebuild order from DOM
  const ordered = [];
  ['sidebarBaseList', 'sidebarAdminList'].forEach(id => {
    const list = document.getElementById(id);
    if (!list) return;
    list.querySelectorAll('.sidebar-item').forEach((el, idx) => {
      const it = sidebarItems.find(x => x.page === el.dataset.page);
      if (it) {
        it.sort_order = (idx + 1) * 10;
        ordered.push(it);
      }
    });
  });
  btn.disabled = true;
  try {
    const res = await fetch(`${API}/api/sidebar`, {
      method: 'PUT',
      headers: hdrJson(),
      body: JSON.stringify({ items: ordered }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || 'save failed');
    }
    hint.textContent = 'Сохранено';
    hint.style.color = '';
    await loadSidebarSettings();
  } catch (e) {
    hint.textContent = 'Ошибка: ' + (e.message || '');
    hint.style.color = '#ef4444';
  } finally {
    btn.disabled = false;
  }
}

(async () => {
  if (await requireAdminPage()) {
    buildSidebar(document.body.dataset.page);
    try {
      await loadSidebarSettings();
    } catch (e) {
      document.getElementById('sidebarSaveHint').textContent = 'Не удалось загрузить меню';
    }
    document.getElementById('sidebarSaveBtn').addEventListener('click', saveSidebarSettings);
  }
})();
