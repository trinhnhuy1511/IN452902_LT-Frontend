import express from '../express-shim.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { diffNights, getTodayDateStr, isValidDateStr } from '../utils/dates.js';

function enrichBooking(row, today) {
    if (!row) return null;
    let roomImages = [];
    try {
        roomImages = JSON.parse(row.room_images || '[]');
    } catch {
        roomImages = [];
    }

    const isCheckinDateReached = today >= row.check_in;
    const isCheckinExpired = today > row.check_out;
    const checkinValidToday =
        row.status === 'confirmed' && !row.no_show_at && isCheckinDateReached && !isCheckinExpired;

    const hasReview = Boolean(row.review_id);
    const canReview = row.status === 'checked_out' && !hasReview;
    const origCheckOut = row.original_check_out || row.check_out;
    const isEarlyCheckout =
        row.status === 'checked_out' && Boolean(row.original_check_out && row.check_out < row.original_check_out);

    let earlyCheckoutPreview = null;
    if (row.status === 'checked_in' && today < row.check_out && row.price_per_night) {
        const effectiveOut = today < row.check_in ? row.check_in : today;
        const actualNights = Math.max(0, diffNights(row.check_in, effectiveOut));
        const unusedNights = Math.max(0, row.nights - actualNights);
        const refundAmount = unusedNights * Number(row.price_per_night);
        earlyCheckoutPreview = {
            is_early: unusedNights > 0,
            effective_check_out: effectiveOut,
            actual_nights: actualNights,
            unused_nights: unusedNights,
            refund_amount: refundAmount,
            final_price: Math.max(0, Number(row.total_price) - refundAmount),
        };
    }

    return {
        ...row,
        room_images: roomImages,
        has_review: hasReview,
        can_review: canReview,
        checkin_valid_today: checkinValidToday,
        checkin_date_reached: isCheckinDateReached,
        checkin_expired: isCheckinExpired,
        checkout_requested: row.status === 'checked_in' && Boolean(row.checkout_requested_at),
        original_check_out: origCheckOut,
        is_early_checkout: isEarlyCheckout,
        early_checkout_preview: earlyCheckoutPreview,
    };
}

/**
 * Validates whether a booking can be checked in on `today` (YYYY-MM-DD).
 * Rule: Check-in is ONLY allowed from the check_in date onward (and not after check_out).
 * Guests are identified at the front desk by name / phone number (no check-in code needed).
 */
export function validateCheckinEligibility(booking, today = getTodayDateStr()) {
    if (!booking) {
        return { ok: false, status: 404, error: 'Không tìm thấy đơn đặt phòng.' };
    }
    if (booking.status === 'cancelled') {
        return { ok: false, status: 400, error: 'Đơn đặt phòng này đã bị hủy, không thể nhận phòng.' };
    }
    if (booking.no_show_at) {
        return { ok: false, status: 400, error: 'Đơn đặt phòng đã được xác nhận khách không đến.' };
    }
    if (booking.status === 'checked_in') {
        return { ok: false, status: 400, error: 'Khách đã hoàn tất nhận phòng trước đó.' };
    }
    if (booking.status === 'checked_out') {
        return { ok: false, status: 400, error: 'Đơn đặt phòng này đã trả phòng.' };
    }
    if (today < booking.check_in) {
        return {
            ok: false,
            status: 400,
            error: `Chưa đến ngày nhận phòng. Chỉ được nhận phòng từ ngày đến (${booking.check_in}). Hôm nay là ${today}.`,
        };
    }
    if (today > booking.check_out) {
        return {
            ok: false,
            status: 400,
            error: `Đơn đặt phòng đã quá hạn trả phòng (${booking.check_out}), không thể nhận phòng.`,
        };
    }
    return { ok: true };
}

export function createBookingsRouter(db, options = {}) {
    const router = express.Router();
    const getToday = options.getToday || getTodayDateStr;

    // Create a new booking (Guest)
    router.post('/', authenticate(db), requireRole('guest'), (req, res) => {
        const {
            room_id,
            unit_id,
            check_in,
            check_out,
            guests_count = 1,
            guest_note = '',
            payment_method = 'arrival',
        } = req.body || {};
        let roomId = Number(room_id);
        const unitIdInput = unit_id === undefined || unit_id === null || unit_id === '' ? null : Number(unit_id);
        const guestsCount = Number(guests_count);

        if (unitIdInput === null && (!Number.isInteger(roomId) || roomId <= 0)) {
            return res.status(400).json({ error: 'Vui lòng chọn homestay và phòng muốn đặt.' });
        }
        if (unitIdInput !== null && (!Number.isInteger(unitIdInput) || unitIdInput <= 0)) {
            return res.status(400).json({ error: 'Phòng không hợp lệ.' });
        }
        if (!isValidDateStr(check_in) || !isValidDateStr(check_out)) {
            return res.status(400).json({ error: 'Ngày nhận phòng hoặc trả phòng không hợp lệ (YYYY-MM-DD).' });
        }

        const today = getToday();
        if (check_in < today) {
            return res.status(400).json({ error: `Ngày nhận phòng không được nhỏ hơn hôm nay (${today}).` });
        }
        if (check_in >= check_out) {
            return res.status(400).json({ error: 'Ngày trả phòng phải sau ngày nhận phòng ít nhất 1 đêm.' });
        }
        if (!Number.isInteger(guestsCount) || guestsCount < 1) {
            return res.status(400).json({ error: 'Số lượng khách phải lớn hơn hoặc bằng 1.' });
        }
        if (!['arrival', 'deposit_30'].includes(payment_method)) {
            return res.status(400).json({ error: 'Phương thức thanh toán không hợp lệ.' });
        }

        const nights = diffNights(check_in, check_out);

        try {
            db.exec('BEGIN IMMEDIATE');

            // Resolve the exact room (unit) being booked
            let unit = null;
            if (unitIdInput !== null) {
                unit = db.prepare('SELECT * FROM room_units WHERE id = ?').get(unitIdInput);
                if (!unit) {
                    db.exec('ROLLBACK');
                    return res.status(404).json({ error: 'Phòng này không tồn tại.' });
                }
                if (Number.isInteger(roomId) && roomId > 0 && roomId !== unit.room_id) {
                    db.exec('ROLLBACK');
                    return res.status(400).json({ error: 'Phòng được chọn không thuộc homestay này.' });
                }
                roomId = unit.room_id;
            } else {
                // Only the homestay was given: allowed when it has exactly one bookable room
                const candidates = db
                    .prepare('SELECT * FROM room_units WHERE room_id = ? AND is_active = 1')
                    .all(roomId);
                if (candidates.length !== 1) {
                    db.exec('ROLLBACK');
                    return res.status(400).json({ error: 'Vui lòng chọn một phòng cụ thể trong homestay.' });
                }
                unit = candidates[0];
            }

            const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
            if (!room) {
                db.exec('ROLLBACK');
                return res.status(404).json({ error: 'Homestay không tồn tại.' });
            }
            if (!room.is_active || !unit.is_active) {
                db.exec('ROLLBACK');
                return res.status(400).json({ error: 'Phòng này hiện đang tạm ngưng nhận khách.' });
            }
            if (room.approval_status !== 'approved') {
                db.exec('ROLLBACK');
                return res.status(400).json({ error: 'Homestay này chưa được quản trị viên duyệt.' });
            }
            if (guestsCount > unit.max_guests) {
                db.exec('ROLLBACK');
                return res.status(400).json({
                    error: `Phòng chỉ tiếp nhận tối đa ${unit.max_guests} khách.`,
                });
            }

            // Enforce Rule 1: No two active bookings on the same ROOM may overlap dates
            const conflict = db
                .prepare(`
          SELECT id, check_in, check_out
          FROM bookings
          WHERE unit_id = ?
            AND status IN ('confirmed', 'checked_in')
          AND no_show_at IS NULL
            AND check_in < ?
            AND check_out > ?
          LIMIT 1
        `)
                .get(unit.id, check_out, check_in);

            if (conflict) {
                db.exec('ROLLBACK');
                return res.status(409).json({
                    error: `Phòng đã có người đặt trùng ngày (${conflict.check_in} → ${conflict.check_out}). Một phòng không thể có hai lượt đặt trùng ngày.`,
                });
            }

            const totalPrice = nights * unit.price_per_night;
            const depositAmount = payment_method === 'deposit_30' ? Math.round(totalPrice * 0.3) : 0;
            const depositStatus = payment_method === 'deposit_30' ? 'demo_paid' : 'not_required';

            const insertRes = db
                .prepare(`
          INSERT INTO bookings (
            room_id, unit_id, guest_id, check_in, check_out, guests_count,
            nights, total_price, original_check_out, actual_nights, refund_amount, final_price,
            payment_method, deposit_amount, deposit_status, status, guest_note
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'confirmed', ?)
        `)
                .run(
                    roomId,
                    unit.id,
                    req.user.id,
                    check_in,
                    check_out,
                    guestsCount,
                    nights,
                    totalPrice,
                    check_out,
                    nights,
                    totalPrice,
                    payment_method,
                    depositAmount,
                    depositStatus,
                    String(guest_note || '').trim()
                );

            db.exec('COMMIT');

            const created = db
                .prepare(`
          SELECT b.*, r.title AS room_title, r.location AS room_location,
            r.address AS room_address, r.images AS room_images,
            (b.total_price / b.nights) AS price_per_night,
            un.name AS unit_name, u.name AS host_name, u.phone AS host_phone,
            gu.name AS guest_name, gu.phone AS guest_phone,
            NULL AS review_id
          FROM bookings b
          JOIN rooms r ON r.id = b.room_id
          LEFT JOIN room_units un ON un.id = b.unit_id
          JOIN users u ON u.id = r.host_id
          JOIN users gu ON gu.id = b.guest_id
          WHERE b.id = ?
        `)
                .get(insertRes.lastInsertRowid);

            return res.status(201).json({ booking: enrichBooking(created, today) });
        } catch (err) {
            try {
                db.exec('ROLLBACK');
            } catch {
                // ignore rollback error
            }
            throw err;
        }
    });

    // Guest's own bookings
    router.get('/mine', authenticate(db), requireRole('guest'), (req, res) => {
        const today = getToday();
        const rows = db
            .prepare(`
        SELECT
          b.*,
          r.title AS room_title,
          r.location AS room_location,
          r.address AS room_address,
          r.images AS room_images,
          (b.total_price / b.nights) AS price_per_night,
          un.name AS unit_name,
          h.name AS host_name,
          h.phone AS host_phone,
          gu.name AS guest_name,
          gu.phone AS guest_phone,
          rv.id AS review_id,
          rv.rating AS review_rating,
          rv.comment AS review_comment
        FROM bookings b
        JOIN rooms r ON r.id = b.room_id
        LEFT JOIN room_units un ON un.id = b.unit_id
        JOIN users h ON h.id = r.host_id
        JOIN users gu ON gu.id = b.guest_id
        LEFT JOIN reviews rv ON rv.booking_id = b.id
        WHERE b.guest_id = ?
        ORDER BY b.created_at DESC, b.id DESC
      `)
            .all(req.user.id);

        return res.json({
            today,
            bookings: rows.map((row) => enrichBooking(row, today)),
        });
    });

    // Host's incoming bookings
    router.get('/host', authenticate(db), requireRole('host'), (req, res) => {
        const today = getToday();
        const rows = db
            .prepare(`
        SELECT
          b.*,
          r.title AS room_title,
          r.location AS room_location,
          r.address AS room_address,
          r.images AS room_images,
          (b.total_price / b.nights) AS price_per_night,
          un.name AS unit_name,
          g.name AS guest_name,
          g.email AS guest_email,
          g.phone AS guest_phone,
          rv.id AS review_id,
          rv.rating AS review_rating,
          rv.comment AS review_comment
        FROM bookings b
        JOIN rooms r ON r.id = b.room_id
        LEFT JOIN room_units un ON un.id = b.unit_id
        JOIN users g ON g.id = b.guest_id
        LEFT JOIN reviews rv ON rv.booking_id = b.id
        WHERE r.host_id = ?
        ORDER BY
          CASE b.status
            WHEN 'confirmed' THEN 1
            WHEN 'checked_in' THEN 2
            WHEN 'checked_out' THEN 3
            ELSE 4
          END,
          b.check_in ASC,
          b.id DESC
      `)
            .all(req.user.id);

        return res.json({
            today,
            bookings: rows.map((row) => enrichBooking(row, today)),
        });
    });

    // Check-in by booking ID (Host only). The host finds the booking by guest name / phone,
    // checks the guest's ID, then confirms. Only allowed from the check-in date onward.
    router.post('/:id/checkin', authenticate(db), requireRole('host'), (req, res) => {
        const bookingId = Number(req.params.id);

        const booking = db
            .prepare(`
        SELECT b.*, r.host_id
        FROM bookings b
        JOIN rooms r ON r.id = b.room_id
        WHERE b.id = ?
      `)
            .get(bookingId);

        if (!booking) {
            return res.status(404).json({ error: 'Không tìm thấy đơn đặt phòng.' });
        }
        if (booking.host_id !== req.user.id) {
            return res.status(403).json({ error: 'Bạn không có quyền thao tác đơn đặt phòng này.' });
        }

        const today = getToday();
        const check = validateCheckinEligibility(booking, today);
        if (!check.ok) {
            return res.status(check.status).json({ error: check.error });
        }

        db.prepare(`
      UPDATE bookings
      SET status = 'checked_in', checked_in_at = datetime('now')
      WHERE id = ?
    `).run(bookingId);

        const updated = db
            .prepare(`
        SELECT b.*, r.title AS room_title, un.name AS unit_name, g.name AS guest_name, g.phone AS guest_phone
        FROM bookings b
        JOIN rooms r ON r.id = b.room_id
        LEFT JOIN room_units un ON un.id = b.unit_id
        JOIN users g ON g.id = b.guest_id
        WHERE b.id = ?
      `)
            .get(bookingId);
        return res.json({
            message: 'Xác nhận nhận phòng thành công!',
            booking: enrichBooking(updated, today),
        });
    });

    // Check-out by booking ID (Guest owner OR Room Host)
    // - Host: confirms the check-out immediately.
    // - Guest checking out EARLY (today < check_out): only sends a request. The host must confirm
    //   (after inspecting the room) before the unused nights are refunded and the room is released.
    // - Guest checking out on/after the planned check-out date: completes immediately (no refund involved).
    router.post('/:id/checkout', authenticate(db), (req, res) => {
        const bookingId = Number(req.params.id);
        const booking = db
            .prepare(`
        SELECT b.*, r.host_id, (b.total_price / b.nights) AS price_per_night
        FROM bookings b
        JOIN rooms r ON r.id = b.room_id
        WHERE b.id = ?
      `)
            .get(bookingId);

        if (!booking) {
            return res.status(404).json({ error: 'Không tìm thấy đơn đặt phòng.' });
        }

        const isGuestOwner = booking.guest_id === req.user.id;
        const isRoomHost = booking.host_id === req.user.id;
        if (!isGuestOwner && !isRoomHost) {
            return res.status(403).json({ error: 'Bạn không có quyền trả phòng cho đơn đặt phòng này.' });
        }
        if (booking.status !== 'checked_in') {
            return res.status(400).json({
                error: 'Chỉ có thể trả phòng cho đơn đang ở trạng thái Đã nhận phòng.',
            });
        }

        const today = getToday();
        const origCheckOut = booking.original_check_out || booking.check_out;
        const isEarly = today < origCheckOut;

        if (isGuestOwner && !isRoomHost && isEarly) {
            if (booking.checkout_requested_at) {
                return res.status(400).json({
                    error: 'Bạn đã gửi yêu cầu trả phòng sớm, vui lòng chờ chủ nhà xác nhận.',
                });
            }
            db.prepare(`UPDATE bookings SET checkout_requested_at = datetime('now') WHERE id = ?`).run(bookingId);
            const pending = db
                .prepare(`
          SELECT b.*, (b.total_price / b.nights) AS price_per_night
          FROM bookings b
          JOIN rooms r ON r.id = b.room_id
          WHERE b.id = ?
        `)
                .get(bookingId);
            return res.json({
                pending: true,
                booking: enrichBooking(pending, today),
                message: 'Đã gửi yêu cầu trả phòng sớm. Chủ nhà sẽ xác nhận và hoàn tiền các đêm chưa ở.',
            });
        }

        let effectiveCheckOut = booking.check_out;
        let actualNights = booking.nights;
        let unusedNights = 0;
        let refundAmount = 0;
        let finalPrice = booking.total_price;

        if (isEarly) {
            effectiveCheckOut = today < booking.check_in ? booking.check_in : today;
            actualNights = Math.max(0, diffNights(booking.check_in, effectiveCheckOut));
            unusedNights = Math.max(0, booking.nights - actualNights);
            refundAmount = unusedNights * Number(booking.price_per_night);
            finalPrice = Math.max(0, Number(booking.total_price) - refundAmount);
        }

        db.prepare(`
      UPDATE bookings
      SET
        status = 'checked_out',
        check_out = ?,
        original_check_out = ?,
        actual_nights = ?,
        refund_amount = ?,
        final_price = ?,
        checked_out_at = datetime('now')
      WHERE id = ?
    `).run(effectiveCheckOut, origCheckOut, actualNights, refundAmount, finalPrice, bookingId);

        const updated = db
            .prepare(`
        SELECT b.*, (b.total_price / b.nights) AS price_per_night
        FROM bookings b
        JOIN rooms r ON r.id = b.room_id
        WHERE b.id = ?
      `)
            .get(bookingId);

        return res.json({
            booking: enrichBooking(updated, today),
            early_checkout: isEarly && unusedNights > 0,
            unused_nights: unusedNights,
            refund_amount: refundAmount,
            final_price: finalPrice,
            message:
                isEarly && unusedNights > 0
                    ? `Trả phòng sớm thành công! Đã hoàn tiền ${unusedNights} đêm chưa ở và mở lại phòng trống.`
                    : 'Trả phòng thành công! Bạn đã có thể đánh giá homestay.',
        });
    });

    // Cancel booking (Guest owner or Room Host, only before check-in)
    router.post('/:id/cancel', authenticate(db), (req, res) => {
        const bookingId = Number(req.params.id);
        const booking = db
            .prepare(`
        SELECT b.*, r.host_id
        FROM bookings b
        JOIN rooms r ON r.id = b.room_id
        WHERE b.id = ?
      `)
            .get(bookingId);

        if (!booking) {
            return res.status(404).json({ error: 'Không tìm thấy đơn đặt phòng.' });
        }

        const isGuestOwner = booking.guest_id === req.user.id;
        const isRoomHost = booking.host_id === req.user.id;
        if (!isGuestOwner && !isRoomHost) {
            return res.status(403).json({ error: 'Bạn không có quyền hủy đơn đặt phòng này.' });
        }

        if (booking.status !== 'confirmed') {
            return res.status(400).json({
                error: 'Chỉ có thể hủy đơn đặt phòng đang ở trạng thái Chờ nhận phòng (chưa nhận phòng).',
            });
        }
        if (booking.no_show_at) {
            return res.status(400).json({
                error: 'Đơn đã được xác nhận khách không đến nên không thể hủy.',
            });
        }

        db.prepare(`
            UPDATE bookings
            SET status = 'cancelled',
                deposit_status = CASE WHEN deposit_status = 'demo_paid' THEN 'demo_refunded' ELSE deposit_status END
            WHERE id = ?
        `).run(bookingId);
        const today = getToday();
        const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
        return res.json({ booking: enrichBooking(updated, today) });
    });

    router.post('/:id/no-show', authenticate(db), requireRole('host'), (req, res) => {
        const bookingId = Number(req.params.id);
        const booking = db.prepare(`
            SELECT b.*, r.host_id
            FROM bookings b
            JOIN rooms r ON r.id = b.room_id
            WHERE b.id = ?
        `).get(bookingId);

        if (!booking) {
            return res.status(404).json({ error: 'Không tìm thấy đơn đặt phòng.' });
        }
        if (booking.host_id !== req.user.id) {
            return res.status(403).json({ error: 'Bạn không có quyền cập nhật đơn đặt phòng này.' });
        }
        if (booking.status !== 'confirmed' || booking.no_show_at) {
            return res.status(400).json({ error: 'Đơn này không còn ở trạng thái chờ nhận phòng.' });
        }

        const today = getToday();
        if (today < booking.check_in) {
            return res.status(400).json({
                error: `Chỉ xác nhận khách không đến từ ngày nhận phòng (${booking.check_in}) trở đi.`,
            });
        }

        db.prepare(`
            UPDATE bookings
            SET no_show_at = datetime('now'),
                deposit_status = CASE
                    WHEN deposit_status = 'demo_paid' THEN 'forfeited'
                    ELSE deposit_status
                END
            WHERE id = ?
        `).run(bookingId);

        const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
        return res.json({
            booking: enrichBooking(updated, today),
            message: booking.deposit_status === 'demo_paid'
                ? `Đã xác nhận khách không đến. Tiền cọc demo ${booking.deposit_amount.toLocaleString('vi-VN')} ₫ được ghi nhận là không hoàn lại.`
                : 'Đã xác nhận khách không đến. Phòng đã được mở lại.',
        });
    });

    return router;
}
