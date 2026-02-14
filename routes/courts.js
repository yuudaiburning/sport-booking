const express = require('express');
module.exports = (db) => {
  const router = express.Router();

  // Список всех площадок
  router.get('/', (req, res) => {
    db.all('SELECT * FROM courts ORDER BY created_at DESC', (err, courts) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(courts);
    });
  });

  // Добавить площадку (только admin)
  router.post('/', (req, res) => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Только для админов' });
    }

    const { name, description, price, image } = req.body;
    db.run(
      'INSERT INTO courts (name, description, price, image) VALUES (?, ?, ?, ?)',
      [name, description, price, image || 'default.jpg'],
      function(err) {
        if (err) return res.status(400).json({ error: err.message });
        res.json({ id: this.lastID, message: 'Площадка добавлена' });
      }
    );
  });

  return router;
};
