const API = '/api';
let token = localStorage.getItem('token');
let currentCourtId = null;

let busyTimesSet = new Set();

// НАСТРОЙКА СЛОТА
const SLOT_STEP_SECONDS = 7200;          // 2 часа
const SLOT_MIN_TIME = '08:00';
const SLOT_MAX_TIME = '22:00';

// ====== date/time helpers ======
function toLocalYMD(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function normalizeTimeHHMM(t) {
  const m = /^(\d{2}):(\d{2})/.exec(String(t || '').trim());
  return m ? `${m[1]}:${m[2]}` : '';
}

// ====== МОДАЛКИ: базовые утилиты ======
function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return false;
  el.classList.add('active');
  return true;
}

function closeModalById(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('active');
}

document.addEventListener('click', (e) => {
  const modal = e.target && e.target.classList && e.target.classList.contains('modal') ? e.target : null;
  if (modal) modal.classList.remove('active');
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  document.querySelectorAll('.modal.active').forEach(m => m.classList.remove('active'));
});

// ===== КАСТОМНЫЕ МОДАЛКИ =====
function showAlert(message) {
  return new Promise(resolve => {
    const modal = document.getElementById('alertModal');
    if (!modal) return resolve();

    document.getElementById('alertText').innerText = message;
    modal.classList.add('active');

    const okBtn = document.getElementById('alertOk');
    const handler = () => {
      modal.classList.remove('active');
      okBtn.removeEventListener('click', handler);
      resolve();
    };
    okBtn.addEventListener('click', handler);
  });
}

function showConfirm(message) {
  return new Promise(resolve => {
    const modal = document.getElementById('confirmModal');
    if (!modal) return resolve(false);

    document.getElementById('confirmText').innerText = message;
    modal.classList.add('active');

    const yes = document.getElementById('confirmYes');
    const no = document.getElementById('confirmNo');

    const cleanup = (result) => {
      modal.classList.remove('active');
      yes.removeEventListener('click', onYes);
      no.removeEventListener('click', onNo);
      resolve(result);
    };

    const onYes = () => cleanup(true);
    const onNo = () => cleanup(false);

    yes.addEventListener('click', onYes);
    no.addEventListener('click', onNo);
  });
}

function showAddCourtModal() {
  return new Promise(resolve => {
    const modal = document.getElementById('addCourtModal');
    if (!modal) return resolve(null);

    modal.classList.add('active');

    const nameInput = document.getElementById('newCourtName');
    const imgInput = document.getElementById('newCourtImg');
    const priceInput = document.getElementById('newCourtPrice');
    const descInput = document.getElementById('newCourtDesc');

    nameInput.value = '';
    imgInput.value = '';
    priceInput.value = '';
    descInput.value = '';

    const saveBtn = document.getElementById('addCourtSave');
    const cancelBtn = document.getElementById('addCourtCancel');

    const close = (result) => {
      modal.classList.remove('active');
      saveBtn.removeEventListener('click', onSave);
      cancelBtn.removeEventListener('click', onCancel);
      resolve(result);
    };

    const onSave = () => {
      if (!nameInput.value.trim()) return;
      close({
        name: nameInput.value.trim(),
        img: imgInput.value.trim() || 'default.jpg',
        price: Number(priceInput.value) || 1000,
        desc: descInput.value.trim() || 'Описание...'
      });
    };

    const onCancel = () => close(null);

    saveBtn.addEventListener('click', onSave);
    cancelBtn.addEventListener('click', onCancel);
  });
}

// ===== УТИЛИТА ЗАПРОСОВ =====
async function req(url, method = 'GET', body = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const opts = { method, headers };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(API + url, opts);

  if (res.status === 401) {
    logout();
    return null;
  }

  try {
    return await res.json();
  } catch {
    return null;
  }
}

// ===== ВРЕМЯ: шаг и проверка =====
function timeToMinutes(t) {
  // принимает "HH:MM" и "HH:MM:SS"
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(t || '').trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = m[3] ? Number(m[3]) : 0;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;
  return hh * 60 + mm;
}

function isAlignedToStep(timeStr) {
  const mins = timeToMinutes(timeStr);
  if (mins === null) return false;
  const stepMins = Math.floor(SLOT_STEP_SECONDS / 60);
  return mins % stepMins === 0;
}

function ensureBusyHint() {
  const timeInput = document.getElementById('bookTime');
  if (!timeInput) return null;

  let hint = document.getElementById('busyHint');
  if (hint) return hint;

  hint = document.createElement('div');
  hint.id = 'busyHint';
  hint.style.marginTop = '8px';
  hint.style.fontSize = '0.9rem';
  hint.style.color = '#64748b';

  timeInput.parentElement.appendChild(hint);
  return hint;
}

function setConfirmDisabled(disabled) {
  const modal = document.getElementById('bookingModal');
  if (!modal) return;
  const btns = modal.querySelectorAll('button');
  let confirmBtn = null;
  btns.forEach(b => {
    if (String(b.getAttribute('onclick') || '').includes('submitBooking')) confirmBtn = b;
  });
  if (!confirmBtn) return;
  confirmBtn.disabled = !!disabled;
  confirmBtn.style.opacity = disabled ? '0.6' : '1';
  confirmBtn.style.cursor = disabled ? 'not-allowed' : 'pointer';
}

async function loadBusyTimes() {
  busyTimesSet = new Set();

  const date = (document.getElementById('bookDate')?.value || '').trim();
  if (!currentCourtId || !date) {
    renderBusyTimes();
    return;
  }

  const res = await req(`/bookings/busy?court_id=${encodeURIComponent(currentCourtId)}&date=${encodeURIComponent(date)}`);
  if (res && Array.isArray(res.times)) {
    // times уже в формате HH:MM из сервера
    busyTimesSet = new Set(res.times);
  }

  renderBusyTimes();
}

function renderBusyTimes() {
  const hint = ensureBusyHint();
  const dateStr = (document.getElementById('bookDate')?.value || '').trim();
  const time = normalizeTimeHHMM((document.getElementById('bookTime')?.value || '').trim());
  if (!hint) return;

  const list = Array.from(busyTimesSet).sort().join(', ');
  hint.innerText = busyTimesSet.size ? `Занято: ${list}` : 'Занятых слотов нет.';

  // 1) строгая проверка: нельзя бронировать на прошедшее время сегодня
  const todayStr = toLocalYMD(new Date());
  if (dateStr && dateStr === todayStr && time) {
    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const tMins = timeToMinutes(time);
    if (tMins !== null && tMins < nowMins) {
      hint.innerText = 'Нельзя бронировать на уже прошедшее время сегодня.';
      setConfirmDisabled(true);
      return;
    }
  }

  // 2) шаг слота
  if (time) {
    if (!isAlignedToStep(time)) {
      hint.innerText = `Выберите время кратно ${SLOT_STEP_SECONDS / 3600} ч (например: 08:00, 10:00...). ${busyTimesSet.size ? 'Занято: ' + list : ''}`;
      setConfirmDisabled(true);
      return;
    }

    // 3) занятость
    if (busyTimesSet.has(time)) {
      hint.innerText = `Это время занято. Выберите другое. (Занято: ${list})`;
      setConfirmDisabled(true);
      return;
    }
  }

  setConfirmDisabled(false);
}

// ===== КАРТОЧКИ ПЛОЩАДОК =====
async function loadCourts() {
  const courts = await req('/courts');
  if (!courts) return;

  const currentRole = window.USER_ROLE || 'user';
  window.LAST_COURTS = courts;

  const grid = document.getElementById('courts-grid');
  if (!grid) return;

  grid.innerHTML = courts.map(c => {
    const sport = c.sport || 'Спорт';
    const address = c.address || 'Адрес не указан';
    const features = c.features || 'Удобства не указаны';

    return `
      <article class="card"
               role="button"
               tabindex="0"
               onclick="openCourtCard(${c.id})"
               onkeydown="if(event.key==='Enter') openCourtCard(${c.id})">
        <div class="card-img-wrap">
          <img src="/img/${c.image || 'default.jpg'}"
               class="card-img"
               alt="Фото"
               onerror="this.src='/img/default.jpg'">
          <span class="card-tag">${escapeHtml(sport)}</span>
        </div>

        <div class="card-body">
          <h3>${escapeHtml(c.name)}</h3>

          <p class="desc">${escapeHtml(c.description || '')}</p>

          <div class="muted" style="font-size:.9rem; margin: 10px 0 0 0;">
            📍 ${escapeHtml(address)}
          </div>

          <div class="muted" style="font-size:.9rem; margin: 6px 0 12px 0;">
            ⭐ ${escapeHtml(features)}
          </div>

          <div class="card-meta">
            <span class="price">${c.price} ₽/час</span>
            <button type="button"
                    class="btn btn-primary"
                    onclick="event.stopPropagation(); openBooking(${c.id}, '${escapeJs(c.name)}')">
              Забронировать
            </button>
          </div>

          ${currentRole === 'admin' ? `
            <div class="card-admin">
              <button type="button" class="btn btn-outline"
                      onclick="event.stopPropagation(); openEdit(${c.id}, '${escapeJs(c.name)}', '${escapeJs(c.description || '')}', ${c.price})">
                ✏ Изм.
              </button>
              <button type="button" class="btn btn-danger"
                      onclick="event.stopPropagation(); deleteCourt(${c.id})">
                🗑 Удалить
              </button>
            </div>
          ` : ''}
        </div>
      </article>
    `;
  }).join('');
}

function openCourtCard(id) {
  const court = (window.LAST_COURTS || []).find(c => c.id === id);
  if (!court) return;

  currentCourtId = id;

  const modal = document.getElementById('courtInfoModal');
  if (!modal) return;

  document.getElementById('courtInfoTitle').innerText = court.name;
  document.getElementById('courtInfoDesc').innerText = court.description || 'Описание не указано.';
  document.getElementById('courtInfoPrice').innerText = `${court.price} ₽/час`;
  document.getElementById('courtInfoSport').innerText = court.sport || 'Спорт';

  const addr = document.getElementById('courtInfoAddress');
  if (addr) addr.innerText = court.address || 'Адрес не указан';

  const feats = document.getElementById('courtInfoFeatures');
  if (feats) feats.innerText = court.features || 'Удобства не указаны';

  const img = document.getElementById('courtInfoImg');
  img.src = `/img/${court.image || 'default.jpg'}`;
  img.onerror = () => { img.src = '/img/default.jpg'; };

  const bookBtn = document.getElementById('courtInfoBookBtn');
  bookBtn.onclick = () => {
    closeCourtInfo();
    openBooking(court.id, court.name);
  };

  modal.classList.add('active');
}

function closeCourtInfo() {
  closeModalById('courtInfoModal');
}

// ===== БРОНИРОВАНИЕ =====
function openBooking(id, name) {
  currentCourtId = id;

  document.getElementById('modalTitle').innerText = name;
  openModal('bookingModal');

  // дата: только сегодня и дальше
  const d = document.getElementById('bookDate');
  if (d) {
    const todayStr = toLocalYMD(new Date());
    d.min = todayStr;
    d.value = todayStr;
  }

  const dateInput = document.getElementById('bookDate');
  const timeInput = document.getElementById('bookTime');

  if (timeInput) {
    timeInput.step = String(SLOT_STEP_SECONDS);
    timeInput.min = SLOT_MIN_TIME;
    timeInput.max = SLOT_MAX_TIME;

    // нормализуем/исправим "кривое" значение
    const t = normalizeTimeHHMM(timeInput.value);
    if (!t || !isAlignedToStep(t)) timeInput.value = SLOT_MIN_TIME;
  }

  if (dateInput && !dateInput.dataset.busyBound) {
    dateInput.dataset.busyBound = '1';
    dateInput.addEventListener('change', loadBusyTimes);
    dateInput.addEventListener('change', renderBusyTimes);
  }
  if (timeInput && !timeInput.dataset.busyBound) {
    timeInput.dataset.busyBound = '1';
    timeInput.addEventListener('input', renderBusyTimes);
    timeInput.addEventListener('change', renderBusyTimes);
  }

  loadBusyTimes();
}

function closeBookingModal() {
  closeModalById('bookingModal');
}

async function submitBooking() {
  const date = (document.getElementById('bookDate').value || '').trim();
  let time = (document.getElementById('bookTime').value || '').trim();
  time = normalizeTimeHHMM(time);

  if (!date) { await showAlert('Выберите дату'); return; }
  if (!time) { await showAlert('Выберите время'); return; }
  if (!currentCourtId) { await showAlert('Не выбрана площадка'); return; }

  // строгая проверка: сегодня + прошедшее время
  const todayStr = toLocalYMD(new Date());
  if (date === todayStr) {
    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const tMins = timeToMinutes(time);
    if (tMins !== null && tMins < nowMins) {
      await showAlert('Нельзя бронировать на уже прошедшее время сегодня.');
      renderBusyTimes();
      return;
    }
  }

  if (!isAlignedToStep(time)) {
    await showAlert(`Выберите время кратно ${SLOT_STEP_SECONDS / 3600} ч`);
    renderBusyTimes();
    return;
  }

  if (busyTimesSet.has(time)) {
    await showAlert('Это время уже занято. Выберите другое.');
    renderBusyTimes();
    return;
  }

  const res = await req('/bookings', 'POST', { court_id: currentCourtId, date, time });

  if (res && res.id) {
    closeBookingModal();
    await showAlert('Успешно забронировано!');
    await loadBusyTimes();
    return;
  }

  // понятные ошибки от сервера
  if (res && res.error === 'SLOT_TAKEN') {
    await showAlert('Это время уже занято. Выберите другое.');
    await loadBusyTimes();
    return;
  }
  if (res && (res.error === 'PAST_SLOT' || res.error === 'PAST_DATE')) {
    await showAlert('Нельзя бронировать на прошедшее время/дату.');
    await loadBusyTimes();
    return;
  }
  if (res && res.error === 'BAD_TIME_STEP') {
    await showAlert(`Выберите время кратно ${SLOT_STEP_SECONDS / 3600} ч`);
    return;
  }
  if (res && (res.error === 'BAD_DATE' || res.error === 'BAD_TIME')) {
    await showAlert('Неверная дата/время.');
    return;
  }

  await showAlert('Ошибка при бронировании');
}

// ===== АДМИН: ПЛОЩАДКИ =====
function openEdit(id, name, desc, price) {
  document.getElementById('editId').value = id;
  document.getElementById('editName').value = name;
  document.getElementById('editDesc').value = desc;
  document.getElementById('editPrice').value = price;
  openModal('editModal');
}

function closeEditModal() { closeModalById('editModal'); }

async function submitEdit() {
  const id = document.getElementById('editId').value;
  await req(`/courts/${id}`, 'PUT', {
    name: document.getElementById('editName').value,
    description: document.getElementById('editDesc').value,
    price: document.getElementById('editPrice').value
  });
  closeEditModal();
  loadCourts();
}

async function addCourt() {
  const data = await showAddCourtModal();
  if (!data) return;

  await req('/courts', 'POST', {
    name: data.name,
    description: data.desc,
    price: data.price,
    image: data.img
  });

  await showAlert('Площадка добавлена');
  loadCourts();
}

async function deleteCourt(id) {
  const ok = await showConfirm('Удалить площадку?');
  if (!ok) return;

  await req(`/courts/${id}`, 'DELETE');
  await showAlert('Площадка удалена');
  loadCourts();
}

// ===== АВТОРИЗАЦИЯ =====
function logout() {
  localStorage.clear();
  document.cookie = 'token=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;';
  window.location.href = '/login';
}

const loginForm = document.getElementById('loginForm');
if (loginForm) {
  loginForm.addEventListener('submit', async e => {
    e.preventDefault();

    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: document.getElementById('email').value,
        password: document.getElementById('password').value
      })
    });

    const data = await res.json();
    if (data.token) {
      token = data.token;
      localStorage.setItem('token', data.token);
      window.location.href = '/courts';
    } else {
      await showAlert(data.error || 'Ошибка входа');
    }
  });
}

const registerForm = document.getElementById('registerForm');
if (registerForm) {
  registerForm.addEventListener('submit', async e => {
    e.preventDefault();

    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: document.getElementById('regEmail').value,
        password: document.getElementById('regPassword').value
      })
    });

    const data = await res.json();
    if (data.token) {
      token = data.token;
      localStorage.setItem('token', data.token);
      window.location.href = '/courts';
    } else {
      await showAlert(data.error || 'Ошибка регистрации');
    }
  });
}

// ===== helpers =====
function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function escapeJs(str) {
  return String(str ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n');
}
