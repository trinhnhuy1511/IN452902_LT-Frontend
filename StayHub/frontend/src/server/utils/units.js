/**
 * Helpers for homestay rooms ("room_units").
 * A homestay (table `rooms`) holds one or more bookable rooms (table `room_units`).
 */

export function parseJsonArray(value) {
    try {
        const parsed = JSON.parse(value || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function formatUnitRow(row) {
    if (!row) return null;
    return {
        ...row,
        is_active: Boolean(row.is_active),
        amenities: parseJsonArray(row.amenities),
        images: parseJsonArray(row.images),
    };
}

/**
 * Keeps the homestay summary columns (starting price, biggest capacity ...) in sync with its
 * active rooms. Used for sorting / display only; availability always works per room.
 */
export function syncHomestaySummary(db, roomId) {
    const agg = db
        .prepare(`
      SELECT MIN(price_per_night) AS min_price, MAX(max_guests) AS max_guests,
             MAX(bedrooms) AS bedrooms, MAX(beds) AS beds, MAX(bathrooms) AS bathrooms
      FROM room_units
      WHERE room_id = ? AND is_active = 1
    `)
        .get(roomId);
    if (!agg || agg.min_price == null) return;
    db.prepare(`
    UPDATE rooms
    SET price_per_night = ?, max_guests = ?, bedrooms = ?, beds = ?, bathrooms = ?
    WHERE id = ?
  `).run(agg.min_price, agg.max_guests, agg.bedrooms, agg.beds, agg.bathrooms, roomId);
}

/**
 * Returns every room of a homestay with availability for an optional date range / guest count.
 *  - available: room is active, fits the guests and has no overlapping confirmed / checked-in booking
 *  - reason: why it is NOT available ('inactive' | 'capacity' | 'booked')
 *  - booked_ranges: upcoming booked date ranges of that room (to grey out dates in the UI)
 */
export function getUnitsWithAvailability(db, roomId, { checkIn, checkOut, guests, today, includeInactive = false } = {}) {
    const units = db
        .prepare(`
      SELECT * FROM room_units
      WHERE room_id = ? ${includeInactive ? '' : 'AND is_active = 1'}
      ORDER BY price_per_night ASC, id ASC
    `)
        .all(roomId)
        .map(formatUnitRow);

    const conflictStmt = db.prepare(`
    SELECT 1 FROM bookings
    WHERE unit_id = ? AND status IN ('confirmed', 'checked_in') AND no_show_at IS NULL
      AND check_in < ? AND check_out > ?
    LIMIT 1
  `);
    const rangesStmt = db.prepare(`
    SELECT check_in, check_out, status FROM bookings
    WHERE unit_id = ? AND status IN ('confirmed', 'checked_in') AND no_show_at IS NULL AND check_out > ?
    ORDER BY check_in ASC
  `);
    const stayingStmt = db.prepare(`
    SELECT 1 FROM bookings
    WHERE unit_id = ?
      AND status = 'checked_in'
      AND no_show_at IS NULL
      AND check_in <= ?
      AND check_out > ?
    LIMIT 1
  `);

    return units.map((u) => {
        let available = Boolean(u.is_active);
        let reason = u.is_active ? null : 'inactive';
        const occupiedNow = Boolean(
            stayingStmt.get(u.id, today || '0000-00-00', today || '0000-00-00')
        );
        if (available && occupiedNow) {
            available = false;
            reason = 'occupied';
        }
        if (available && guests && Number(guests) > u.max_guests) {
            available = false;
            reason = 'capacity';
        }
        if (available && checkIn && checkOut && conflictStmt.get(u.id, checkOut, checkIn)) {
            available = false;
            reason = 'booked';
        }
        return {
            ...u,
            available,
            reason,
            occupied_now: occupiedNow,
            booked_ranges: rangesStmt.all(u.id, today || '0000-00-00'),
        };
    });
}
