const express = require('express');
module.exports = (db, bcrypt, jwt, secret) => {
  const router = express.Router();

  // Логин
  router.post('/login', (req, res) => {
    console.log('🔥 Логин:', req.body.email);
    const { email, password } = req.body;

    db.get('SELECT * FROM users WHERE email = ?', [email], (err, user) => {
      if (err || !user || !bcrypt.compareSync(password, user.password)) {
        return res.status(401).json({ error: 'Неверный email или пароль' });
      }

      const token = jwt.sign(
        { id: user.id, email: user.email, role: user.role }, 
        secret, 
        { expiresIn: '24h' }
      );
      
      console.log('✅ Логин успешен:', user.role);
      res.json({ 
        token, 
        user: { id: user.id, email: user.email, role: user.role }
      });
    });
  });

  return router;
};
