async function init() {
  if (!(await checkAuth())) return;
  if (!isAdmin()) { location.href = 'journal.html'; return; }
  buildSidebar('users');
  document.getElementById('addUserBtn').addEventListener('click', () => openModal(null));
  document.getElementById('uCancel').addEventListener('click', closeModal);
  document.getElementById('uSave').addEventListener('click', saveUser);
  document.getElementById('statsCloseBtn').addEventListener('click', () => {
    document.getElementById('userStatsModal').classList.remove('open');
  });
  document.getElementById('userStatsModal').addEventListener('click', e => {
    if (e.target === e.currentTarget) document.getElementById('userStatsModal').classList.remove('open');
  });
  document.getElementById('uColorRandom').addEventListener('click', () => {
    document.getElementById('uColor').value = randomUserColor();
  });
  document.getElementById('uRole').addEventListener('change', () => {
    document.getElementById('uBranchesField').style.display = document.getElementById('uRole').value === 'admin' ? 'none' : '';
  });
  await loadUsers();
}

let branches = [];
let allUsers = [];
let editingId = null;
const USER_COLORS = ['#2563eb', '#7c3aed', '#db2777', '#dc2626', '#ea580c', '#d97706', '#16a34a', '#0d9488', '#0891b2', '#4f46e5', '#9333ea', '#475569'];

function userColor(value) {
  const raw = String(value || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toLowerCase() : USER_COLORS[0];
}

function randomUserColor() {
  return USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)];
}

async function loadUsers() {
  const [uRes, bRes] = await Promise.all([
    fetch(`${API}/api/users`, { headers: hdr() }),
    fetch(`${API}/api/branches`, { headers: hdr() }),
  ]);
  if (!uRes.ok) { showToast('Ошибка загрузки пользователей'); return; }
  branches = await bRes.json();
  renderUsers(await uRes.json());
}

function renderUsers(users) {
  allUsers = users;
  const tbody = document.querySelector('#usersTable tbody');
  const empty = document.getElementById('usersEmpty');
  tbody.innerHTML = '';
  empty.style.display = users.length ? 'none' : 'block';
  const branchById = {};
  branches.forEach(b => { branchById[b.id] = b.name; });
  users.forEach(u => {
    const tr = document.createElement('tr');
    const branchNames = (u.branch_ids || []).map(id => branchById[id] || `#${id}`).join(', ') || '—';
    const roleCls = u.role === 'admin' ? 'badge-admin' : 'badge-tutor';
    const roleTxt = u.role === 'admin' ? 'Администратор' : 'Тутор';
    const status = u.is_active ? '<span class="status-ok">Активен</span>' : '<span class="status-off">Заблокирован</span>';
    const color = userColor(u.color);
    const delBtn = u.id === currentUser.id
      ? ''
      : `<button class="row-btn del" data-del="${u.id}" title="Удалить">&times;</button>`;
    tr.innerHTML = `
      <td>${u.id}</td>
      <td><span class="user-color-swatch" style="background:${color}" title="${color}"></span></td>
      <td>${esc(u.username)}</td>
      <td>${esc(u.name || '')}</td>
      <td><span class="${roleCls}">${roleTxt}</span></td>
      <td class="user-branches">${esc(branchNames)}</td>
      <td>${status}</td>
      <td>
        <button class="row-btn" data-edit="${u.id}" title="Редактировать">✎</button>
        <button class="row-btn" data-stats="${u.id}" title="Статистика">📊</button>
        ${delBtn}
      </td>`;
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll('[data-edit]').forEach(b => {
    const userId = Number(b.dataset.edit);
    const user = allUsers.find(u => u.id === userId);
    b.addEventListener('click', () => openModal(user));
  });
  tbody.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => delUser(Number(b.dataset.del))));
  tbody.querySelectorAll('[data-stats]').forEach(b => {
    b.addEventListener('click', () => openUserStats(Number(b.dataset.stats)));
  });
}

async function openUserStats(id) {
  const res = await fetch(`${API}/api/users/${id}/stats`, { headers: hdr() });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    showToast(data.error || 'Ошибка загрузки статистики');
    return;
  }
  const s = await res.json();
  const title = document.getElementById('statsModalTitle');
  const user = allUsers.find(u => u.id === id);
  title.textContent = user ? `Статистика: ${user.username}` : `Статистика (id ${id})`;
  const grid = document.getElementById('statsGrid');
  grid.innerHTML = `
    <div class="stat-card"><div class="stat-value">${s.entries}</div><div class="stat-label">Записей в журнале</div></div>
    <div class="stat-card"><div class="stat-value">${s.short_messages ?? s.shorts}</div><div class="stat-label">Коротких сообщений</div></div>
    <div class="stat-card"><div class="stat-value">${s.feedbacks}</div><div class="stat-label">Отзывов</div></div>
    <div class="stat-card"><div class="stat-value">${s.lessons}</div><div class="stat-label">Отчётов о занятиях</div></div>
    <div class="stat-card"><div class="stat-value">${s.groups}</div><div class="stat-label">Групп</div></div>
  `;
  const list = document.getElementById('statsGroupsList');
  const groups = s.group_list || [];
  if (!groups.length) {
    list.innerHTML = '<div style="color:var(--muted);font-size:.85rem">Нет групп</div>';
  } else {
    list.innerHTML = groups.map(g => {
      const sched = g.day_of_week != null && g.time_start && g.time_end
        ? `${['Вс','Пн','Вт','Ср','Чт','Пт','Сб'][g.day_of_week]} ${g.time_start.slice(0,5)}–${g.time_end.slice(0,5)}`
        : 'Не настроено';
      const hidden = g.hidden ? ' <span style="font-size:.7rem;opacity:.7">Скрыта</span>' : '';
      const branch = g.branch_name ? ` · ${esc(g.branch_name)}` : '';
      return `<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg);font-size:.85rem">
        <span>${esc(g.name)}${hidden}</span>
        <span style="color:var(--muted)">${sched}${branch}</span>
      </div>`;
    }).join('');
  }
  document.getElementById('userStatsModal').classList.add('open');
}

function openModal(user) {
  editingId = user ? user.id : null;
  document.getElementById('userModalTitle').textContent = user ? `Пользователь: ${user.username}` : 'Новый пользователь';
  document.getElementById('uUsername').value = user ? user.username : '';
  document.getElementById('uName').value = user ? (user.name || '') : '';
  document.getElementById('uColor').value = user ? userColor(user.color) : randomUserColor();
  document.getElementById('uRole').value = user ? user.role : 'tutor';
  document.getElementById('uPassword').value = '';
  document.getElementById('uActive').checked = user ? user.is_active : true;
  document.getElementById('pwdHint').textContent = user ? '(оставьте пустым, чтобы не менять)' : '(мин. 6 символов)';
  document.getElementById('uRole').disabled = !!user && user.id === currentUser.id;
  const sel = document.getElementById('uBranches');
  sel.innerHTML = '';
  branches.forEach(b => {
    const o = document.createElement('option');
    o.value = b.id;
    o.textContent = b.name;
    if (user && (user.branch_ids || []).includes(b.id)) o.selected = true;
    sel.appendChild(o);
  });
  document.getElementById('uBranchesField').style.display = document.getElementById('uRole').value === 'admin' ? 'none' : '';
  document.getElementById('userModal').classList.add('open');
}

function closeModal() {
  document.getElementById('userModal').classList.remove('open');
}

async function saveUser() {
  const username = document.getElementById('uUsername').value.trim();
  const name = document.getElementById('uName').value.trim() || null;
  const role = document.getElementById('uRole').value;
  const color = userColor(document.getElementById('uColor').value);
  const password = document.getElementById('uPassword').value;
  const is_active = document.getElementById('uActive').checked;
  const branchSel = document.getElementById('uBranches');
  const branch_ids = role === 'admin' ? [] : [...branchSel.selectedOptions].map(o => Number(o.value));
  if (!username) { showToast('Укажите логин'); return; }
  if (!editingId && password.length < 6) { showToast('Пароль должен быть не короче 6 символов'); return; }
  const payload = { username, name, role, is_active, branch_ids, color };
  if (password) payload.password = password;
  const res = await fetch(editingId ? `${API}/api/users/${editingId}` : `${API}/api/users`, {
    method: editingId ? 'PUT' : 'POST',
    headers: hdrJson(),
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { showToast(data.error || 'Ошибка сохранения'); return; }
  showToast('Сохранено');
  closeModal();
  loadUsers();
}

async function delUser(id) {
  if (!confirm('Удалить пользователя?')) return;
  const res = await fetch(`${API}/api/users/${id}`, { method: 'DELETE', headers: hdr() });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    showToast(data.error || 'Ошибка удаления');
    return;
  }
  showToast('Пользователь удалён');
  loadUsers();
}

init();