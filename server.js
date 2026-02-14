const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const bodyParser = require('body-parser');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const path = require('path');

const app = express();
const PORT = 3000;
const JWT_SECRET = 'diploma-secret-key-2026';

// ===== Slot settings =====
const SLOT_STEP_MINUTES = 120; // 2 часа

function normalizeTimeHHMM(t) {
  const m = /^(\d{2}):(\d{2})/.exec(String(t || '').trim());
  return m ? `${m[1]}:${m[2]}` : null;
}
function parseDateYMD(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (y < 1970 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { y, mo, d };
}
function parseTimeHM(timeStr) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(timeStr || '').trim());
  if (!m) return null;
  const hh = Number(m[1]), mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return { hh, mm };
}
function timeToMinutesHHMM(timeStr) {
  const t = parseTimeHM(timeStr);
  if (!t) return null;
  return t.hh * 60 + t.mm;
}

// ===== App =====
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

const db = new sqlite3.Database('db.sqlite');

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE,
    password TEXT,
    role TEXT DEFAULT 'user'
  )`);

  // миграция: добавим nickname (если уже есть — просто игнор)
  db.run(`ALTER TABLE users ADD COLUMN nickname TEXT`, (err) => {
    // SQLite даст "duplicate column name", это нормально — игнорируем
  });

  db.run(`CREATE TABLE IF NOT EXISTS courts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE,
    description TEXT,
    price INTEGER,
    image TEXT,
    sport TEXT,
    address TEXT,
    features TEXT
  )`);

  // миграции courts: добавим поля, если проект был старый
  db.run(`ALTER TABLE courts ADD COLUMN sport TEXT`, () => {});
  db.run(`ALTER TABLE courts ADD COLUMN address TEXT`, () => {});
  db.run(`ALTER TABLE courts ADD COLUMN features TEXT`, () => {});

  db.run(`CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    court_id INTEGER,
    date TEXT,
    time TEXT,
    status TEXT DEFAULT 'confirmed',
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(court_id) REFERENCES courts(id)
  )`);

  db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_booking_slot
          ON bookings (court_id, date, time)`);

  db.run(`CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    email TEXT,
    message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  const hash = bcrypt.hashSync('pass', 10);
  db.run("INSERT OR IGNORE INTO users (email, password, role) VALUES ('admin@test.ru', ?, 'admin')", [hash]);
  db.run("INSERT OR IGNORE INTO users (email, password, role) VALUES ('manager@test.ru', ?, 'manager')", [hash]);
  db.run("INSERT OR IGNORE INTO users (email, password, role) VALUES ('user@test.ru', ?, 'user')", [hash]);

  // базовые данные courts (обновляем доп. поля через UPDATE, чтобы не ломать старые записи)
  const courts = [
    ['Футбольное поле', 'Профессиональный газон, вечернее освещение', 1500, 'football.jpg', 'Футбол', 'Санкт-Петербург, Невский пр., 1', 'Раздевалки; Душ; Освещение; Трибуны'],
    ['Баскет-центр', 'Паркет NBA стандарта', 1000, 'basketball.jpg', 'Баскетбол', 'Санкт-Петербург, Лиговский пр., 10', 'Разминка; Табло; Душ; Парковка'],
    ['Теннисный корт', 'Грунтовое покрытие', 1200, 'tennis.jpg', 'Теннис', 'Санкт-Петербург, Петроградская, 5', 'Прокат ракеток; Раздевалки; Освещение'],
    ['Волейбольная площадка', 'Профессиональная сетка, разметка', 900, 'volleyball.jpg', 'Волейбол', 'Санкт-Петербург, Московский пр., 12', 'Раздевалки; Душ; Парковка'],
    ['Бассейн (50м)', 'Олимпийский стандарт, 8 дорожек', 2000, 'swimming.jpg', 'Плавание', 'Санкт-Петербург, Васильевский о-в, 3', 'Сауна; Шкафчики; Тренер; Медпункт'],
    ['Тренажерный зал', 'CrossFit зона, кардио, свободные веса', 500, 'gym.jpg', 'Фитнес', 'Санкт-Петербург, Обводный канал, 20', 'CrossFit; Кардио; Свободные веса; Персональные тренировки'],
    ['Бадминтон', 'Крытый корт, профессиональное покрытие', 800, 'badminton.jpg', 'Бадминтон', 'Санкт-Петербург, Приморский р-н, 8', 'Прокат инвентаря; Раздевалки; Душ']
  ];

  const stmt = db.prepare('INSERT OR IGNORE INTO courts (name, description, price, image, sport, address, features) VALUES (?,?,?,?,?,?,?)');
  courts.forEach(c => stmt.run(c));
  stmt.finalize();

  // на старых БД записи уже есть без sport/address/features — заполним UPDATE-ами по имени
  courts.forEach(c => {
    db.run(
      'UPDATE courts SET sport = COALESCE(sport, ?), address = COALESCE(address, ?), features = COALESCE(features, ?) WHERE name = ?',
      [c[4], c[5], c[6], c[0]]
    );
  });
});

const authenticateToken = (req, res, next) => {
  let token = req.headers['authorization']?.split(' ')[1];
  if (!token && req.cookies && req.cookies.token) token = req.cookies.token;

  if (!token) {
    req.user = { id: 0, role: 'guest', email: 'guest@guest', nickname: null };
    return next();
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    req.user = err ? { id: 0, role: 'guest', email: 'guest@guest', nickname: null } : user;
    next();
  });
};

function loadUserFromDb(req, res, next) {
  if (!req.user || !req.user.id) return next();
  db.get(
    'SELECT id, email, role, nickname FROM users WHERE id = ?',
    [req.user.id],
    (err, row) => {
      if (!row) return next();
      req.user = row;
      next();
    }
  );
}

// ===== AUTH =====
const authRouter = express.Router();

authRouter.post('/login', (req, res) => {
  const { email, password } = req.body;

  db.get('SELECT * FROM users WHERE email = ?', [email], (err, user) => {
    if (!user || !bcrypt.compareSync(password, user.password)) {
      return res.status(401).json({ error: 'Неверные данные' });
    }

    const payload = { id: user.id, email: user.email, role: user.role, nickname: user.nickname || null };
    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '24h' });

    res.cookie('token', token, { httpOnly: false });
    res.json({ token, user: payload });
  });
});

authRouter.post('/register', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Заполните все поля' });

  db.get('SELECT id FROM users WHERE email = ?', [email], (err, row) => {
    if (row) return res.status(400).json({ error: 'Такой email уже зарегистрирован' });

    const hash = bcrypt.hashSync(password, 10);
    db.run('INSERT INTO users (email, password, role, nickname) VALUES (?,?,?,?)', [email, hash, 'user', null], function (err2) {
      if (err2) return res.status(500).json({ error: 'Ошибка базы' });

      const user = { id: this.lastID, email, role: 'user', nickname: null };
      const token = jwt.sign(user, JWT_SECRET, { expiresIn: '24h' });
      res.cookie('token', token, { httpOnly: false });
      res.json({ token, user });
    });
  });
});

authRouter.put('/me', authenticateToken, (req, res) => {
  const userId = req.user.id;
  if (!userId) return res.status(401).json({ error: 'Не авторизованы' });

  const { password, nickname } = req.body;

  // пароль
  if (password) {
    const hash = bcrypt.hashSync(String(password), 10);
    db.run('UPDATE users SET password = ? WHERE id = ?', [hash, userId], function (err) {
      if (err) return res.status(500).json({ error: 'Ошибка сохранения' });
      // можно одновременно обновлять ник ниже
    });
  }

  // никнейм
  if (typeof nickname !== 'undefined') {
    const nn = String(nickname || '').trim();
    if (nn.length > 20) return res.status(400).json({ error: 'NICK_TOO_LONG' });
    db.run('UPDATE users SET nickname = ? WHERE id = ?', [nn || null, userId], function (err) {
      if (err) return res.status(500).json({ error: 'Ошибка сохранения' });
      return res.json({ status: 'ok', nickname: nn || null });
    });
    return;
  }

  if (!password) return res.json({ status: 'nothing' });
  return res.json({ status: 'ok' });
});

// ===== COURTS =====
const courtsRouter = express.Router();

courtsRouter.get('/', (req, res) => {
  db.all('SELECT * FROM courts', (err, rows) => res.json(rows || []));
});

courtsRouter.post('/', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Нет прав' });

  const { name, description, price, image, sport, address, features } = req.body;
  db.run(
    'INSERT INTO courts (name, description, price, image, sport, address, features) VALUES (?,?,?,?,?,?,?)',
    [name, description, price, image || 'default.jpg', sport || null, address || null, features || null],
    function () { res.json({ id: this.lastID }); }
  );
});

courtsRouter.delete('/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Нет прав' });
  db.run('DELETE FROM courts WHERE id = ?', [req.params.id], function () {
    res.json({ deleted: this.changes });
  });
});

courtsRouter.put('/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Нет прав' });

  const { name, description, price, sport, address, features } = req.body;
  db.run(
    'UPDATE courts SET name = ?, description = ?, price = ?, sport = ?, address = ?, features = ? WHERE id = ?',
    [name, description, price, sport || null, address || null, features || null, req.params.id],
    function () { res.json({ updated: this.changes }); }
  );
});

// ===== BOOKINGS =====
const bookingsRouter = express.Router();

bookingsRouter.get('/busy', (req, res) => {
  const courtId = Number(req.query.court_id);
  const date = String(req.query.date || '').trim();

  if (!courtId || !date) return res.status(400).json({ error: 'BAD_REQUEST' });

  db.all(
    `SELECT time
     FROM bookings
     WHERE court_id = ? AND date = ?
     ORDER BY time`,
    [courtId, date],
    (err, rows) => {
      if (err) return res.status(500).json({ error: 'DB_ERROR' });
      res.json({ times: (rows || []).map(r => r.time) });
    }
  );
});

bookingsRouter.post('/', authenticateToken, (req, res) => {
  const userId = req.user.id || 1;
  let { court_id, date, time } = req.body;

  if (!court_id || !date || !time) {
    return res.status(400).json({ error: 'BAD_REQUEST' });
  }

  time = normalizeTimeHHMM(time);
  if (!time) return res.status(400).json({ error: 'BAD_TIME' });

  const d = parseDateYMD(date);
  if (!d) return res.status(400).json({ error: 'BAD_DATE' });

  const mins = timeToMinutesHHMM(time);
  if (mins === null || mins % SLOT_STEP_MINUTES !== 0) {
    return res.status(400).json({ error: 'BAD_TIME_STEP' });
  }

  const t = parseTimeHM(time);
  const slotDT = new Date(d.y, d.mo - 1, d.d, t.hh, t.mm, 0, 0);
  const now = new Date();

  if (slotDT.getTime() < now.getTime()) {
    return res.status(400).json({ error: 'PAST_SLOT' });
  }

  db.run(
    'INSERT INTO bookings (user_id, court_id, date, time) VALUES (?,?,?,?)',
    [userId, court_id, date, time],
    function (err) {
      if (err) {
        if (String(err.message || '').toLowerCase().includes('unique')) {
          return res.status(409).json({ error: 'SLOT_TAKEN' });
        }
        return res.status(500).json({ error: 'DB_ERROR' });
      }
      res.json({ id: this.lastID });
    }
  );
});

bookingsRouter.get('/my', authenticateToken, (req, res) => {
  db.all(
    'SELECT b.*, c.name as court_name FROM bookings b JOIN courts c ON b.court_id = c.id WHERE user_id = ? ORDER BY date, time',
    [req.user.id],
    (err, rows) => res.json(rows || [])
  );
});

bookingsRouter.get('/all', authenticateToken, (req, res) => {
  if (!['admin', 'manager'].includes(req.user.role)) return res.status(403).json({ error: 'Нет прав' });

  db.all(
    'SELECT b.*, u.email, c.name as court_name FROM bookings b JOIN users u ON b.user_id = u.id JOIN courts c ON b.court_id = c.id ORDER BY b.date DESC, b.time',
    (err, rows) => res.json(rows || [])
  );
});

bookingsRouter.delete('/:id', authenticateToken, (req, res) => {
  if (['admin', 'manager'].includes(req.user.role)) {
    db.run('DELETE FROM bookings WHERE id = ?', [req.params.id], function () {
      res.json({ status: 'deleted' });
    });
  } else {
    db.run(
      'DELETE FROM bookings WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id],
      function () {
        if (this.changes > 0) res.json({ status: 'deleted' });
        else res.status(403).json({ error: 'Нельзя' });
      }
    );
  }
});

// ===== MESSAGES =====
const messagesRouter = express.Router();

messagesRouter.post('/', (req, res) => {
  const { name, email, message } = req.body;
  db.run(
    'INSERT INTO messages (name, email, message) VALUES (?,?,?)',
    [name, email, message],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ status: 'ok', id: this.lastID });
    }
  );
});

messagesRouter.get('/', authenticateToken, (req, res) => {
  if (!['admin', 'manager'].includes(req.user.role)) return res.status(403).json({ error: 'Нет прав' });
  db.all('SELECT * FROM messages ORDER BY created_at DESC', (err, rows) => res.json(rows || []));
});

app.use('/api/auth', authRouter);
app.use('/api/courts', courtsRouter);
app.use('/api/bookings', bookingsRouter);
app.use('/api/messages', messagesRouter);

// ===== PAGES =====
app.get('/', (req, res) => res.redirect('/login'));
app.get('/login', (req, res) => res.render('login'));
app.get('/register', (req, res) => res.render('register'));

function renderWithUser(viewName) {
  return (req, res) => {
    authenticateToken(req, res, () => {
      loadUserFromDb(req, res, () => {
        res.render(viewName, { user: req.user });
      });
    });
  };
}

app.get('/courts', renderWithUser('courts'));
app.get('/profile', renderWithUser('profile'));
app.get('/about', renderWithUser('about'));
app.get('/contact', renderWithUser('contact'));
app.get('/admin', (req, res) => {
  authenticateToken(req, res, () => {
    loadUserFromDb(req, res, () => {
      if (!['admin', 'manager'].includes(req.user.role)) return res.redirect('/courts');
      res.render('admin', { user: req.user });
    });
  });
});

app.listen(PORT, () => console.log(`🚀 Server running on http://localhost:${PORT}`));
