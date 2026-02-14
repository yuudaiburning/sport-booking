// middleware/auth.js
module.exports = {
  authenticateToken: (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) {
      // Для страниц возвращаем гостя
      req.user = { id: 1, role: 'guest' };
      return next();
    }
    
    require('jsonwebtoken').verify(token, 'your-super-secret-key-for-diploma', (err, user) => {
      if (err) {
        req.user = { id: 1, role: 'guest' };
      } else {
        req.user = user;
      }
      next();
    });
  },
  
  requireRole: (roles) => (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).send('Доступ запрещён');
    }
    next();
  }
};
