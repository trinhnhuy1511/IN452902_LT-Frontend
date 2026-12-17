import { verifyToken } from '../utils/auth.js';

export function authenticate(db) {
  const getUserStmt = db.prepare(
    'SELECT id, name, email, role, phone, created_at FROM users WHERE id = ?'
  );

  return (req, res, next) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục.' });
    }

    const payload = verifyToken(token);
    if (!payload || !payload.sub) {
      return res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ.' });
    }

    const user = getUserStmt.get(payload.sub);
    if (!user) {
      return res.status(401).json({ error: 'Tài khoản không tồn tại.' });
    }

    req.user = user;
    next();
  };
}

export function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục.' });
    }
    if (req.user.role !== role) {
      const roleLabel = role === 'host' ? 'Chủ homestay' : 'Khách đặt phòng';
      return res.status(403).json({
        error: `Chức năng này chỉ dành cho tài khoản ${roleLabel}.`,
      });
    }
    next();
  };
}
