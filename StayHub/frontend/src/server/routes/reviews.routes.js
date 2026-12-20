import express from '../express-shim.js';
import { authenticate, requireRole } from '../middleware/auth.js';

export function createReviewsRouter(db) {
  const router = express.Router();

  // Create review - STRICTLY requires booking.status === 'checked_out'
  router.post('/', authenticate(db), requireRole('guest'), (req, res) => {
    const { booking_id, rating, comment = '' } = req.body || {};
    const bookingId = Number(booking_id);
    const ratingNum = Number(rating);
    const trimmedComment = String(comment || '').trim();

    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ error: 'Mã đơn đặt phòng không hợp lệ.' });
    }
    if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      return res.status(400).json({ error: 'Số sao đánh giá phải từ 1 đến 5.' });
    }
    if (trimmedComment.length < 5) {
      return res.status(400).json({ error: 'Nội dung đánh giá phải có ít nhất 5 ký tự.' });
    }

    const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
    if (!booking) {
      return res.status(404).json({ error: 'Không tìm thấy đơn đặt phòng.' });
    }
    if (booking.guest_id !== req.user.id) {
      return res.status(403).json({ error: 'Bạn không thể đánh giá đơn đặt phòng của người khác.' });
    }

    // Enforce Rule 2: Only guests who have checked out can leave a review
    if (booking.status !== 'checked_out') {
      return res.status(403).json({
        error: 'Chỉ khách đã trả phòng mới được phép đánh giá homestay.',
      });
    }

    const existing = db.prepare('SELECT id FROM reviews WHERE booking_id = ?').get(bookingId);
    if (existing) {
      return res.status(409).json({ error: 'Bạn đã đánh giá cho chuyến đi này rồi.' });
    }

    const result = db
      .prepare(`
        INSERT INTO reviews (booking_id, room_id, guest_id, rating, comment)
        VALUES (?, ?, ?, ?, ?)
      `)
      .run(bookingId, booking.room_id, req.user.id, ratingNum, trimmedComment);

    const created = db
      .prepare(`
        SELECT rv.*, u.name AS guest_name
        FROM reviews rv
        JOIN users u ON u.id = rv.guest_id
        WHERE rv.id = ?
      `)
      .get(result.lastInsertRowid);

    return res.status(201).json({ review: created });
  });

  // Get reviews for a specific room
  router.get('/room/:roomId', (req, res) => {
    const roomId = Number(req.params.roomId);
    if (!Number.isInteger(roomId) || roomId <= 0) {
      return res.status(400).json({ error: 'ID phòng không hợp lệ.' });
    }

    const reviews = db
      .prepare(`
        SELECT rv.*, u.name AS guest_name, b.check_in, b.check_out
        FROM reviews rv
        JOIN users u ON u.id = rv.guest_id
        JOIN bookings b ON b.id = rv.booking_id
        WHERE rv.room_id = ? AND rv.is_hidden = 0
        ORDER BY rv.created_at DESC, rv.id DESC
      `)
      .all(roomId);

    const summary = db
      .prepare(`
        SELECT COALESCE(AVG(rating), 0) AS avg_rating, COUNT(*) AS review_count
        FROM reviews
        WHERE room_id = ? AND is_hidden = 0
      `)
      .get(roomId);

    return res.json({
      reviews,
      avg_rating: Number(Number(summary.avg_rating || 0).toFixed(1)),
      review_count: Number(summary.review_count || 0),
    });
  });

  return router;
}
