const express = require('express');
module.exports = (db) => {
  const router = express.Router();

  // Создать бронь
  router.post('/', (req, res) => {
    const { court_id, date, time } = req.body;
    const user_id = req.user.id || 1;

    db.run(
      'INSERT INTO bookings (user_id, court_id, date, time) VALUES (?, ?, ?, ?)',
      [user_id, court_id, date, time],
      function(err) {
        if (err) return res.status(400).json({ error: err.message });
        console.log('✅ Бронь создана:', this.lastID);
        res.json({ id: this.lastID, message: 'Бронь подтверждена' });
      }
    );
  });

  // Мои брони
  router.get('/my', (req, res) => {
    if (!req.user.id) return res.status(401).json({ error: 'Авторизуйтесь' });
    
    db.all(
      'SELECT b.*, c.name as court_name FROM bookings b JOIN courts c ON b.court_id = c.id WHERE b.user_id = ? ORDER BY date, time',
      [req.user.id],
      (err, bookings) => {
        res.json(bookings || []);
      }
    );
  });

  // Все брони (manager/admin)
  router.get('/', (req, res) => {
    if (!['manager', 'admin'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Доступ запрещён' });
    }

    db.all(`
      SELECT b.*, u.email, c.name as court_name 
      FROM bookings b 
      JOIN users u ON b.user_id = u.id 
      JOIN courts c ON b.court_id = c.id 
      ORDER BY b.date DESC, b.time
    `, (err, bookings) => {
      res.json(bookings || []);
    });
  });

  return router;
};
