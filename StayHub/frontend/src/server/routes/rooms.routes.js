import express from '../express-shim.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { getTodayDateStr, isValidDateStr } from '../utils/dates.js';
import {
    formatUnitRow,
    getUnitsWithAvailability,
    syncHomestaySummary,
} from '../utils/units.js';
import { formatRoomRow } from '../utils/rooms.js';

export function createRoomsRouter(db) {
    const router = express.Router();

    // Public list & search rooms with optional date range availability filter
    router.get('/', (req, res) => {
        const {
            q = '',
            location = '',
            check_in = '',
            check_out = '',
            guests = '',
            bedrooms = '',
            min_price = '',
            max_price = '',
            amenity = '',
            sort = 'newest',
        } = req.query;

        const conditions = ["r.is_active = 1", "r.approval_status = 'approved'"];
        const params = [];

        if (q && String(q).trim()) {
            const term = `%${String(q).trim()}%`;
            conditions.push('(r.title LIKE ? OR r.location LIKE ? OR r.address LIKE ? OR r.description LIKE ?)');
            params.push(term, term, term, term);
        }

        if (location && String(location).trim()) {
            conditions.push('r.location LIKE ?');
            params.push(`%${String(location).trim()}%`);
        }

        const hasDates = Boolean(check_in || check_out);
        const today = getTodayDateStr();
        if (hasDates) {
            if (!isValidDateStr(check_in) || !isValidDateStr(check_out)) {
                return res.status(400).json({ error: 'Định dạng ngày nhận/trả phòng không hợp lệ (YYYY-MM-DD).' });
            }
            if (check_in >= check_out) {
                return res.status(400).json({ error: 'Ngày trả phòng phải sau ngày nhận phòng.' });
            }
        }

        // A homestay is listed only if at least one of its ROOMS matches every room-level filter
        // (capacity, bedrooms, price, amenities and - most important - being free on the dates).
        function buildUnitFilter(roomRef) {
            const c = [`u.room_id = ${roomRef}`, 'u.is_active = 1'];
            const p = [];
            if (!hasDates) {
                c.push(`
          NOT EXISTS (
            SELECT 1 FROM bookings b
            WHERE b.unit_id = u.id
              AND b.status = 'checked_in'
              AND b.no_show_at IS NULL
              AND b.check_in <= ?
              AND b.check_out > ?
          )
        `);
                p.push(today, today);
            }
            if (guests && Number(guests) > 0) {
                c.push('u.max_guests >= ?');
                p.push(Number(guests));
            }
            if (bedrooms && Number(bedrooms) > 0) {
                c.push('u.bedrooms >= ?');
                p.push(Number(bedrooms));
            }
            if (min_price && Number(min_price) > 0) {
                c.push('u.price_per_night >= ?');
                p.push(Number(min_price));
            }
            if (max_price && Number(max_price) > 0) {
                c.push('u.price_per_night <= ?');
                p.push(Number(max_price));
            }
            if (amenity && String(amenity).trim()) {
                c.push('(r.amenities LIKE ? OR u.amenities LIKE ?)');
                p.push(`%${String(amenity).trim()}%`, `%${String(amenity).trim()}%`);
            }
            if (hasDates) {
                c.push(`
          NOT EXISTS (
            SELECT 1 FROM bookings b
            WHERE b.unit_id = u.id
              AND b.status IN ('confirmed', 'checked_in')
              AND b.no_show_at IS NULL
              AND b.check_in < ?
              AND b.check_out > ?
          )
        `);
                p.push(check_out, check_in);
            }
            return { sql: c.join(' AND '), params: p };
        }

        const exists = buildUnitFilter('r.id');
        conditions.push(`EXISTS (SELECT 1 FROM room_units u WHERE ${exists.sql})`);
        params.push(...exists.params);

        let orderBy = 'r.created_at DESC, r.id DESC';
        if (sort === 'price_asc') orderBy = 'r.price_per_night ASC';
        if (sort === 'price_desc') orderBy = 'r.price_per_night DESC';
        if (sort === 'rating') orderBy = 'avg_rating DESC, review_count DESC';

        const sql = `
      SELECT
        r.*,
        u.name AS host_name,
        COALESCE(AVG(rv.rating), 0) AS avg_rating,
        COUNT(rv.id) AS review_count
      FROM rooms r
      JOIN users u ON u.id = r.host_id
      LEFT JOIN reviews rv ON rv.room_id = r.id AND rv.is_hidden = 0
      WHERE ${conditions.join(' AND ')}
      GROUP BY r.id
      ORDER BY ${orderBy}
    `;

        const rows = db.prepare(sql).all(...params);

        // For every homestay: how many rooms exist, how many match (free on the dates) and from what price.
        const totalStmt = db.prepare('SELECT COUNT(*) AS n FROM room_units WHERE room_id = ? AND is_active = 1');
        const rooms = rows.map((row) => {
            const f = buildUnitFilter('?');
            const matched = db
                .prepare(`SELECT COUNT(*) AS n, MIN(u.price_per_night) AS min_price, MAX(u.max_guests) AS max_guests
                  FROM room_units u JOIN rooms r ON r.id = u.room_id WHERE ${f.sql}`)
                .get(row.id, ...f.params);
            return {
                ...formatRoomRow(row),
                units_total: totalStmt.get(row.id).n,
                units_available: matched.n,
                min_price: matched.min_price,
                max_capacity: matched.max_guests,
            };
        });
        return res.json({ rooms });
    });

    // Host's own rooms
    router.get('/host/mine', authenticate(db), requireRole('host'), (req, res) => {
        const rows = db
            .prepare(`
        SELECT
          r.*,
          u.name AS host_name,
          COALESCE(AVG(rv.rating), 0) AS avg_rating,
          COUNT(DISTINCT rv.id) AS review_count,
          (
            SELECT COUNT(*) FROM bookings b
            WHERE b.room_id = r.id AND b.status IN ('confirmed', 'checked_in') AND b.no_show_at IS NULL
          ) AS active_bookings_count
        FROM rooms r
        JOIN users u ON u.id = r.host_id
        LEFT JOIN reviews rv ON rv.room_id = r.id AND rv.is_hidden = 0
        WHERE r.host_id = ?
        GROUP BY r.id
        ORDER BY r.created_at DESC, r.id DESC
      `)
            .all(req.user.id);

        const today = getTodayDateStr();
        return res.json({
            rooms: rows.map((row) => ({
                ...formatRoomRow(row),
                units: getUnitsWithAvailability(db, row.id, { today, includeInactive: true }),
            })),
        });
    });

    // Single room detail with booked date ranges and reviews
    router.get('/:id', (req, res) => {
        const roomId = Number(req.params.id);
        if (!Number.isInteger(roomId) || roomId <= 0) {
            return res.status(400).json({ error: 'ID phòng không hợp lệ.' });
        }

        const row = db
            .prepare(`
        SELECT
          r.*,
          u.name AS host_name,
          u.phone AS host_phone,
          COALESCE(AVG(rv.rating), 0) AS avg_rating,
          COUNT(rv.id) AS review_count
        FROM rooms r
        JOIN users u ON u.id = r.host_id
        LEFT JOIN reviews rv ON rv.room_id = r.id AND rv.is_hidden = 0
        WHERE r.id = ? AND r.approval_status = 'approved'
        GROUP BY r.id
      `)
            .get(roomId);

        if (!row) {
            return res.status(404).json({ error: 'Không tìm thấy homestay này.' });
        }

        // Optional filters: show which rooms are free for the chosen dates / number of guests
        const { check_in = '', check_out = '', guests = '' } = req.query;
        const hasDates = Boolean(check_in || check_out);
        if (hasDates) {
            if (!isValidDateStr(check_in) || !isValidDateStr(check_out)) {
                return res.status(400).json({ error: 'Định dạng ngày nhận/trả phòng không hợp lệ (YYYY-MM-DD).' });
            }
            if (check_in >= check_out) {
                return res.status(400).json({ error: 'Ngày trả phòng phải sau ngày nhận phòng.' });
            }
        }
        const today = getTodayDateStr();
        const units = getUnitsWithAvailability(db, roomId, {
            checkIn: hasDates ? check_in : null,
            checkOut: hasDates ? check_out : null,
            guests: Number(guests) > 0 ? Number(guests) : null,
            today,
        });

        const reviews = db
            .prepare(`
        SELECT
          rv.id, rv.rating, rv.comment, rv.created_at,
          u.name AS guest_name,
          b.check_in, b.check_out,
          un.name AS unit_name
        FROM reviews rv
        JOIN users u ON u.id = rv.guest_id
        JOIN bookings b ON b.id = rv.booking_id
        LEFT JOIN room_units un ON un.id = b.unit_id
        WHERE rv.room_id = ? AND rv.is_hidden = 0
        ORDER BY rv.created_at DESC, rv.id DESC
      `)
            .all(roomId);

        return res.json({
            room: formatRoomRow(row),
            units,
            reviews,
        });
    });

    // Create room (host only)
    router.post('/', authenticate(db), requireRole('host'), (req, res) => {
        const validation = validateRoomPayload(req.body);
        if (validation.error) {
            return res.status(400).json({ error: validation.error });
        }
        const d = validation.data;

        const result = db
            .prepare(`
        INSERT INTO rooms (
          host_id, title, location, address, description,
          price_per_night, max_guests, bedrooms, beds, bathrooms,
          amenities, images, is_active, approval_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'pending')
      `)
            .run(
                req.user.id,
                d.title,
                d.location,
                d.address,
                d.description,
                1,
                1,
                1,
                1,
                1,
                JSON.stringify(d.amenities),
                JSON.stringify(d.images)
            );

        const created = db
            .prepare(`
        SELECT r.*, u.name AS host_name, 0 AS avg_rating, 0 AS review_count
        FROM rooms r
        JOIN users u ON u.id = r.host_id
        WHERE r.id = ?
      `)
            .get(result.lastInsertRowid);

        return res.status(201).json({ room: { ...formatRoomRow(created), units: [] } });
    });

    // Update room (owner host only)
    router.put('/:id', authenticate(db), requireRole('host'), (req, res) => {
        const roomId = Number(req.params.id);
        const existing = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
        if (!existing) {
            return res.status(404).json({ error: 'Không tìm thấy phòng.' });
        }
        if (existing.host_id !== req.user.id) {
            return res.status(403).json({ error: 'Bạn không có quyền chỉnh sửa phòng này.' });
        }

        const validation = validateRoomPayload(req.body);
        if (validation.error) {
            return res.status(400).json({ error: validation.error });
        }
        const d = validation.data;

        db.prepare(`
      UPDATE rooms SET
        title = ?, location = ?, address = ?, description = ?,
        amenities = ?, images = ?
      WHERE id = ?
    `).run(
            d.title,
            d.location,
            d.address,
            d.description,
            JSON.stringify(d.amenities),
            JSON.stringify(d.images),
            roomId
        );

        const updated = db
            .prepare(`
        SELECT r.*, u.name AS host_name,
          COALESCE(AVG(rv.rating), 0) AS avg_rating,
          COUNT(rv.id) AS review_count
        FROM rooms r
        JOIN users u ON u.id = r.host_id
        LEFT JOIN reviews rv ON rv.room_id = r.id AND rv.is_hidden = 0
        WHERE r.id = ?
        GROUP BY r.id
      `)
            .get(roomId);

        return res.json({ room: formatRoomRow(updated) });
    });

    // Toggle active/inactive
    router.patch('/:id/toggle', authenticate(db), requireRole('host'), (req, res) => {
        const roomId = Number(req.params.id);
        const existing = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
        if (!existing) {
            return res.status(404).json({ error: 'Không tìm thấy phòng.' });
        }
        if (existing.host_id !== req.user.id) {
            return res.status(403).json({ error: 'Bạn không có quyền thay đổi trạng thái phòng này.' });
        }

        const nextActive = existing.is_active ? 0 : 1;
        db.prepare('UPDATE rooms SET is_active = ? WHERE id = ?').run(nextActive, roomId);
        return res.json({ id: roomId, is_active: Boolean(nextActive) });
    });

    // Delete room
    router.delete('/:id', authenticate(db), requireRole('host'), (req, res) => {
        const roomId = Number(req.params.id);
        const existing = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
        if (!existing) {
            return res.status(404).json({ error: 'Không tìm thấy phòng.' });
        }
        if (existing.host_id !== req.user.id) {
            return res.status(403).json({ error: 'Bạn không có quyền xóa phòng này.' });
        }

        const activeBooking = db
            .prepare(`
        SELECT id FROM bookings
        WHERE room_id = ? AND status IN ('confirmed', 'checked_in') AND no_show_at IS NULL
        LIMIT 1
      `)
            .get(roomId);

        if (activeBooking) {
            return res.status(409).json({
                error: 'Không thể xóa phòng đang có lượt đặt sắp tới hoặc khách đang lưu trú. Hãy ẩn phòng thay thế.',
            });
        }

        db.prepare('DELETE FROM rooms WHERE id = ?').run(roomId);
        return res.json({ deleted: true, id: roomId });
    });

    // ---------------------------------------------------------------------------
    // Rooms inside a homestay (host only): add / edit / hide / delete
    // ---------------------------------------------------------------------------
    function loadOwnedHomestay(req, res) {
        const roomId = Number(req.params.id);
        const homestay = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
        if (!homestay) {
            res.status(404).json({ error: 'Không tìm thấy homestay.' });
            return null;
        }
        if (homestay.host_id !== req.user.id) {
            res.status(403).json({ error: 'Bạn không có quyền quản lý phòng của homestay này.' });
            return null;
        }
        return homestay;
    }

    function loadUnit(req, res, homestay) {
        const unit = db
            .prepare('SELECT * FROM room_units WHERE id = ? AND room_id = ?')
            .get(Number(req.params.unitId), homestay.id);
        if (!unit) {
            res.status(404).json({ error: 'Không tìm thấy phòng này trong homestay.' });
            return null;
        }
        return unit;
    }

    router.post('/:id/units', authenticate(db), requireRole('host'), (req, res) => {
        const homestay = loadOwnedHomestay(req, res);
        if (!homestay) return;
        const validation = validateUnitPayload(req.body);
        if (validation.error) return res.status(400).json({ error: validation.error });
        const d = validation.data;

        const result = db
            .prepare(`
        INSERT INTO room_units (
          room_id, name, description, price_per_night, max_guests,
          bedrooms, beds, bathrooms, amenities, images, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      `)
            .run(
                homestay.id, d.name, d.description, d.price_per_night, d.max_guests,
                d.bedrooms, d.beds, d.bathrooms, JSON.stringify(d.amenities), JSON.stringify(d.images)
            );
        syncHomestaySummary(db, homestay.id);

        const created = db.prepare('SELECT * FROM room_units WHERE id = ?').get(result.lastInsertRowid);
        return res.status(201).json({ unit: formatUnitRow(created) });
    });

    router.put('/:id/units/:unitId', authenticate(db), requireRole('host'), (req, res) => {
        const homestay = loadOwnedHomestay(req, res);
        if (!homestay) return;
        const unit = loadUnit(req, res, homestay);
        if (!unit) return;
        const validation = validateUnitPayload(req.body);
        if (validation.error) return res.status(400).json({ error: validation.error });
        const d = validation.data;

        db.prepare(`
      UPDATE room_units SET
        name = ?, description = ?, price_per_night = ?, max_guests = ?,
        bedrooms = ?, beds = ?, bathrooms = ?, amenities = ?, images = ?
      WHERE id = ?
    `).run(
            d.name, d.description, d.price_per_night, d.max_guests,
            d.bedrooms, d.beds, d.bathrooms, JSON.stringify(d.amenities), JSON.stringify(d.images),
            unit.id
        );
        syncHomestaySummary(db, homestay.id);

        const updated = db.prepare('SELECT * FROM room_units WHERE id = ?').get(unit.id);
        return res.json({ unit: formatUnitRow(updated) });
    });

    router.patch('/:id/units/:unitId/toggle', authenticate(db), requireRole('host'), (req, res) => {
        const homestay = loadOwnedHomestay(req, res);
        if (!homestay) return;
        const unit = loadUnit(req, res, homestay);
        if (!unit) return;
        const nextActive = unit.is_active ? 0 : 1;
        db.prepare('UPDATE room_units SET is_active = ? WHERE id = ?').run(nextActive, unit.id);
        syncHomestaySummary(db, homestay.id);
        return res.json({ id: unit.id, is_active: Boolean(nextActive) });
    });

    router.delete('/:id/units/:unitId', authenticate(db), requireRole('host'), (req, res) => {
        const homestay = loadOwnedHomestay(req, res);
        if (!homestay) return;
        const unit = loadUnit(req, res, homestay);
        if (!unit) return;

        const used = db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE unit_id = ?').get(unit.id);
        if (used.n > 0) {
            return res.status(409).json({
                error: 'Phòng này đã có lịch sử đặt phòng nên không thể xóa. Hãy ẩn phòng để ngừng nhận khách mới.',
            });
        }
        db.prepare('DELETE FROM room_units WHERE id = ?').run(unit.id);
        syncHomestaySummary(db, homestay.id);
        return res.json({ deleted: true, id: unit.id });
    });

    return router;
}

function validateUnitPayload(body = {}) {
    const name = String(body.name || '').trim();
    const description = String(body.description || '').trim();
    const price_per_night = Number(body.price_per_night);
    const max_guests = Number(body.max_guests);
    const bedrooms = Math.max(1, Math.round(Number(body.bedrooms || 1)));
    const beds = Math.max(1, Math.round(Number(body.beds || 1)));
    const bathrooms = Math.max(1, Math.round(Number(body.bathrooms || 1)));

    if (name.length < 2) {
        return { error: 'Tên phòng phải có ít nhất 2 ký tự (ví dụ: Phòng 101, Phòng Deluxe).' };
    }
    if (!Number.isFinite(price_per_night) || price_per_night < 50000) {
        return { error: 'Giá mỗi đêm phải từ 50.000đ trở lên.' };
    }
    if (!Number.isInteger(max_guests) || max_guests < 1 || max_guests > 30) {
        return { error: 'Số khách tối đa phải từ 1 đến 30.' };
    }

    const amenities = Array.isArray(body.amenities)
        ? body.amenities.map((a) => String(a).trim()).filter(Boolean)
        : [];
    const images = Array.isArray(body.images)
        ? body.images.map((u) => String(u).trim()).filter(Boolean)
        : [];

    return {
        data: {
            name,
            description,
            price_per_night: Math.round(price_per_night),
            max_guests,
            bedrooms,
            beds,
            bathrooms,
            amenities,
            images,
        },
    };
}

function validateRoomPayload(body = {}) {
    const title = String(body.title || '').trim();
    const location = String(body.location || '').trim();
    const address = String(body.address || '').trim();
    const description = String(body.description || '').trim();

    if (title.length < 4) {
        return { error: 'Tên homestay phải có ít nhất 4 ký tự.' };
    }
    if (!location) {
        return { error: 'Vui lòng nhập khu vực / tỉnh thành.' };
    }
    if (!address) {
        return { error: 'Vui lòng nhập địa chỉ chi tiết.' };
    }
    if (description.length < 15) {
        return { error: 'Mô tả homestay phải có ít nhất 15 ký tự.' };
    }

    const amenities = Array.isArray(body.amenities)
        ? body.amenities.map((a) => String(a).trim()).filter(Boolean)
        : [];

    let images = Array.isArray(body.images)
        ? body.images.map((u) => String(u).trim()).filter(Boolean)
        : [];

    if (images.length === 0) {
        images = [
            'https://images.unsplash.com/photo-1510798831971-661eb04b3739?auto=format&fit=crop&w=600&q=60',
        ];
    }

    return {
        data: {
            title,
            location,
            address,
            description,
            amenities,
            images,
        },
    };
}
