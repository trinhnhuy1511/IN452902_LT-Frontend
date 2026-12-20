import express from '../express-shim.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { formatRoomRow } from '../utils/rooms.js';

export function createFavoritesRouter(db) {
    const router = express.Router();

    router.get('/', authenticate(db), requireRole('guest'), (req, res) => {
        const rows = db.prepare(`
            SELECT r.*,
                h.name AS host_name,
                COALESCE(AVG(rv.rating), 0) AS avg_rating,
                COUNT(DISTINCT rv.id) AS review_count,
                (SELECT COUNT(*) FROM room_units un WHERE un.room_id = r.id AND un.is_active = 1) AS units_total,
                (SELECT MIN(un.price_per_night) FROM room_units un WHERE un.room_id = r.id AND un.is_active = 1) AS min_price,
                (SELECT MAX(un.max_guests) FROM room_units un WHERE un.room_id = r.id AND un.is_active = 1) AS max_capacity,
                f.created_at AS favorited_at
            FROM user_favorites f
            JOIN rooms r ON r.id = f.room_id
            JOIN users h ON h.id = r.host_id
            LEFT JOIN reviews rv ON rv.room_id = r.id AND rv.is_hidden = 0
            WHERE f.user_id = ? AND r.is_active = 1 AND r.approval_status = 'approved'
            GROUP BY r.id
            ORDER BY f.created_at DESC
        `).all(req.user.id);

        return res.json({ favorites: rows.map(formatRoomRow) });
    });

    router.post('/:roomId', authenticate(db), requireRole('guest'), (req, res) => {
        const roomId = Number(req.params.roomId);
        if (!Number.isInteger(roomId) || roomId <= 0) {
            return res.status(400).json({ error: 'ID homestay không hợp lệ.' });
        }

        const room = db.prepare("SELECT id FROM rooms WHERE id = ? AND is_active = 1 AND approval_status = 'approved'").get(roomId);
        if (!room) {
            return res.status(404).json({ error: 'Không tìm thấy homestay đang hoạt động.' });
        }

        db.prepare('INSERT OR IGNORE INTO user_favorites (user_id, room_id) VALUES (?, ?)').run(req.user.id, roomId);
        return res.status(201).json({ room_id: roomId, is_favorite: true });
    });

    router.delete('/:roomId', authenticate(db), requireRole('guest'), (req, res) => {
        const roomId = Number(req.params.roomId);
        if (!Number.isInteger(roomId) || roomId <= 0) {
            return res.status(400).json({ error: 'ID homestay không hợp lệ.' });
        }

        db.prepare('DELETE FROM user_favorites WHERE user_id = ? AND room_id = ?').run(req.user.id, roomId);
        return res.json({ room_id: roomId, is_favorite: false });
    });

    return router;
}
