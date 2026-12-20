import express from '../express-shim.js';
import { authenticate, requireRole } from '../middleware/auth.js';

export function createAdminRouter(db) {
    const router = express.Router();
    router.use(authenticate(db), requireRole('admin'));

    router.get('/stats', (_req, res) => {
        const users = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role <> 'admin'").get().count;
        const homestays = db.prepare('SELECT COUNT(*) AS count FROM rooms').get().count;
        const bookings = db.prepare('SELECT COUNT(*) AS count FROM bookings').get().count;

        const months = [];
        const now = new Date();
        for (let i = 5; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const revenue = db.prepare(`
                SELECT COALESCE(SUM(CASE WHEN no_show_at IS NOT NULL AND deposit_status = 'forfeited'
                    THEN deposit_amount ELSE CASE WHEN status = 'cancelled' THEN 0
                    ELSE COALESCE(final_price, total_price, 0) END END), 0) AS total
                FROM bookings
                WHERE substr(created_at, 1, 7) = ?
            `).get(key).total;
            months.push({ month: key, revenue: Number(revenue || 0) });
        }

        return res.json({
            stats: { users: Number(users), homestays: Number(homestays), bookings: Number(bookings) },
            revenue_by_month: months,
        });
    });

    router.get('/users', (_req, res) => {
        const users = db.prepare(`
            SELECT id, name, email, role, phone, is_active, created_at
            FROM users ORDER BY role = 'admin' DESC, created_at DESC, id DESC
        `).all();
        return res.json({ users });
    });

    router.patch('/users/:id/toggle', (req, res) => {
        const id = Number(req.params.id);
        const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
        if (!user) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
        if (user.role === 'admin') return res.status(403).json({ error: 'Không thể khóa tài khoản quản trị duy nhất.' });
        const isActive = user.is_active ? 0 : 1;
        db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(isActive, id);
        return res.json({ id, is_active: Boolean(isActive) });
    });

    router.get('/rooms', (_req, res) => {
        const rooms = db.prepare(`
            SELECT r.*, u.name AS host_name, u.email AS host_email,
                   COALESCE((SELECT COUNT(*) FROM room_units ru WHERE ru.room_id = r.id), 0) AS unit_count
            FROM rooms r JOIN users u ON u.id = r.host_id
            ORDER BY CASE r.approval_status WHEN 'pending' THEN 0 ELSE 1 END,
                     r.created_at DESC, r.id DESC
        `).all();
        return res.json({ rooms });
    });

    router.patch('/rooms/:id/approval', (req, res) => {
        const id = Number(req.params.id);
        const status = String(req.body?.status || '');
        if (!['pending', 'approved', 'rejected'].includes(status)) {
            return res.status(400).json({ error: 'Trạng thái duyệt không hợp lệ.' });
        }
        const room = db.prepare('SELECT id FROM rooms WHERE id = ?').get(id);
        if (!room) return res.status(404).json({ error: 'Không tìm thấy homestay.' });
        db.prepare(`
            UPDATE rooms SET approval_status = ?, approved_at = ?, is_active = ?
            WHERE id = ?
        `).run(status, status === 'approved' ? new Date().toISOString() : null, status === 'approved' ? 1 : 0, id);
        return res.json({ id, approval_status: status });
    });

    router.get('/reviews', (_req, res) => {
        const reviews = db.prepare(`
            SELECT rv.*, u.name AS guest_name, u.email AS guest_email, r.title AS room_title
            FROM reviews rv
            JOIN users u ON u.id = rv.guest_id
            JOIN rooms r ON r.id = rv.room_id
            ORDER BY rv.created_at DESC, rv.id DESC
        `).all();
        return res.json({ reviews });
    });

    router.patch('/reviews/:id/visibility', (req, res) => {
        const id = Number(req.params.id);
        const hidden = req.body?.hidden === true ? 1 : 0;
        const review = db.prepare('SELECT id FROM reviews WHERE id = ?').get(id);
        if (!review) return res.status(404).json({ error: 'Không tìm thấy đánh giá.' });
        db.prepare('UPDATE reviews SET is_hidden = ? WHERE id = ?').run(hidden, id);
        return res.json({ id, is_hidden: Boolean(hidden) });
    });

    router.delete('/reviews/:id', (req, res) => {
        const id = Number(req.params.id);
        const review = db.prepare('SELECT id FROM reviews WHERE id = ?').get(id);
        if (!review) return res.status(404).json({ error: 'Không tìm thấy đánh giá.' });
        db.prepare('DELETE FROM reviews WHERE id = ?').run(id);
        return res.json({ deleted: true, id });
    });

    return router;
}
