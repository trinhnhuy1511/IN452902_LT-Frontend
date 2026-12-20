import { DatabaseShim } from './../sqlite-shim.js';

/**
 * Wraps an sql.js database (SQLite in WebAssembly) and ensures schema tables & indexes exist.
 */
export function createDatabase(sqlDb) {
    const db = new DatabaseShim(sqlDb);
    db.exec('PRAGMA foreign_keys = ON;');

    db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('guest', 'host', 'admin')),
      phone TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user
      ON password_reset_tokens(user_id);

    CREATE TABLE IF NOT EXISTS rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      host_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      location TEXT NOT NULL,
      address TEXT NOT NULL,
      description TEXT NOT NULL,
      price_per_night INTEGER NOT NULL CHECK(price_per_night > 0),
      max_guests INTEGER NOT NULL CHECK(max_guests >= 1),
      bedrooms INTEGER NOT NULL DEFAULT 1,
      beds INTEGER NOT NULL DEFAULT 1,
      bathrooms INTEGER NOT NULL DEFAULT 1,
      amenities TEXT NOT NULL DEFAULT '[]',
      images TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- A homestay (table "rooms") contains one or more bookable rooms (table "room_units").
    -- Each room has its own price, capacity, photos and extra amenities, and its own calendar.
    CREATE TABLE IF NOT EXISTS room_units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price_per_night INTEGER NOT NULL CHECK(price_per_night > 0),
      max_guests INTEGER NOT NULL CHECK(max_guests >= 1),
      bedrooms INTEGER NOT NULL DEFAULT 1,
      beds INTEGER NOT NULL DEFAULT 1,
      bathrooms INTEGER NOT NULL DEFAULT 1,
      amenities TEXT NOT NULL DEFAULT '[]',
      images TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      unit_id INTEGER REFERENCES room_units(id),
      guest_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      check_in TEXT NOT NULL,
      check_out TEXT NOT NULL,
      guests_count INTEGER NOT NULL CHECK(guests_count >= 1),
      nights INTEGER NOT NULL CHECK(nights >= 1),
      total_price INTEGER NOT NULL CHECK(total_price > 0),
      original_check_out TEXT,
      actual_nights INTEGER,
      refund_amount INTEGER NOT NULL DEFAULT 0,
      final_price INTEGER,
      payment_method TEXT NOT NULL DEFAULT 'arrival' CHECK(payment_method IN ('arrival', 'deposit_30')),
      deposit_amount INTEGER NOT NULL DEFAULT 0,
      deposit_status TEXT NOT NULL DEFAULT 'not_required' CHECK(deposit_status IN ('not_required', 'demo_paid', 'demo_refunded', 'forfeited')),
      no_show_at TEXT,
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed', 'checked_in', 'checked_out', 'cancelled')),
      guest_note TEXT DEFAULT '',
      checked_in_at TEXT,
      checked_out_at TEXT,
      checkout_requested_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      guest_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      comment TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_favorites (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, room_id)
    );

    CREATE INDEX IF NOT EXISTS idx_user_favorites_room
      ON user_favorites(room_id);

    CREATE INDEX IF NOT EXISTS idx_room_units_room
      ON room_units(room_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_bookings_room_dates
      ON bookings(room_id, status, check_in, check_out);
    CREATE INDEX IF NOT EXISTS idx_bookings_guest
      ON bookings(guest_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_reviews_room
      ON reviews(room_id, created_at);
  `);

    // Safe migrations for existing local databases.
    const userCols = db.prepare("PRAGMA table_info('users')").all().map((c) => c.name);
    if (!userCols.includes('is_active')) {
        db.exec('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
    }

    // Older user tables only allow guest/host in their CHECK constraint.
    // Rebuild once so the single admin role can be stored safely.
    const userSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql || '';
    if (userSql.includes("'host'") && !userSql.includes("'admin'")) {
        db.exec('PRAGMA foreign_keys = OFF;');
        db.exec('BEGIN');
        try {
            db.exec(`
              CREATE TABLE users_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('guest', 'host', 'admin')),
                phone TEXT DEFAULT '',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
              );
              INSERT INTO users_new (id, name, email, password_hash, role, phone, is_active, created_at)
              SELECT id, name, email, password_hash, role, phone,
                COALESCE(is_active, 1), created_at
              FROM users;
              DROP TABLE users;
              ALTER TABLE users_new RENAME TO users;
            `);
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        } finally {
            db.exec('PRAGMA foreign_keys = ON;');
        }
    }

    const roomCols = db.prepare("PRAGMA table_info('rooms')").all().map((c) => c.name);
    if (!roomCols.includes('approval_status')) {
        db.exec("ALTER TABLE rooms ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved'");
    }
    if (!roomCols.includes('approved_at')) {
        db.exec('ALTER TABLE rooms ADD COLUMN approved_at TEXT');
    }

    const reviewCols = db.prepare("PRAGMA table_info('reviews')").all().map((c) => c.name);
    if (!reviewCols.includes('is_hidden')) {
        db.exec('ALTER TABLE reviews ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0');
    }

    // Safe migration for existing databases created before early-checkout refund columns
    const bookingCols = db
        .prepare("PRAGMA table_info('bookings')")
        .all()
        .map((c) => c.name);
    const migrations = [
        ['original_check_out', 'ALTER TABLE bookings ADD COLUMN original_check_out TEXT'],
        ['actual_nights', 'ALTER TABLE bookings ADD COLUMN actual_nights INTEGER'],
        ['refund_amount', 'ALTER TABLE bookings ADD COLUMN refund_amount INTEGER NOT NULL DEFAULT 0'],
        ['final_price', 'ALTER TABLE bookings ADD COLUMN final_price INTEGER'],
        ['checkout_requested_at', 'ALTER TABLE bookings ADD COLUMN checkout_requested_at TEXT'],
        ['unit_id', 'ALTER TABLE bookings ADD COLUMN unit_id INTEGER REFERENCES room_units(id)'],
        ['payment_method', "ALTER TABLE bookings ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'arrival'"],
        ['deposit_amount', 'ALTER TABLE bookings ADD COLUMN deposit_amount INTEGER NOT NULL DEFAULT 0'],
        ['deposit_status', "ALTER TABLE bookings ADD COLUMN deposit_status TEXT NOT NULL DEFAULT 'not_required'"],
        ['no_show_at', 'ALTER TABLE bookings ADD COLUMN no_show_at TEXT'],
    ];
    for (const [col, sql] of migrations) {
        if (!bookingCols.includes(col)) {
            db.exec(sql);
        }
    }

    // Migration: the check-in code was removed (guests now check in by name / phone).
    // Old databases still have `checkin_code TEXT NOT NULL UNIQUE`, which would make every
    // new INSERT fail. SQLite cannot DROP a UNIQUE column, so rebuild the table without it.
    if (bookingCols.includes('checkin_code')) {
        db.exec('PRAGMA foreign_keys = OFF;');
        try {
            db.exec('BEGIN');
            db.exec(`
        CREATE TABLE bookings_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
          unit_id INTEGER REFERENCES room_units(id),
          guest_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          check_in TEXT NOT NULL,
          check_out TEXT NOT NULL,
          guests_count INTEGER NOT NULL CHECK(guests_count >= 1),
          nights INTEGER NOT NULL CHECK(nights >= 1),
          total_price INTEGER NOT NULL CHECK(total_price > 0),
          original_check_out TEXT,
          actual_nights INTEGER,
          refund_amount INTEGER NOT NULL DEFAULT 0,
          final_price INTEGER,
          payment_method TEXT NOT NULL DEFAULT 'arrival' CHECK(payment_method IN ('arrival', 'deposit_30')),
          deposit_amount INTEGER NOT NULL DEFAULT 0,
          deposit_status TEXT NOT NULL DEFAULT 'not_required' CHECK(deposit_status IN ('not_required', 'demo_paid', 'demo_refunded', 'forfeited')),
          no_show_at TEXT,
          status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed', 'checked_in', 'checked_out', 'cancelled')),
          guest_note TEXT DEFAULT '',
          checked_in_at TEXT,
          checked_out_at TEXT,
          checkout_requested_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO bookings_new (
          id, room_id, unit_id, guest_id, check_in, check_out, guests_count, nights, total_price,
          original_check_out, actual_nights, refund_amount, final_price,
          payment_method, deposit_amount, deposit_status, no_show_at,
          status, guest_note, checked_in_at, checked_out_at, checkout_requested_at, created_at
        )
        SELECT
          id, room_id, unit_id, guest_id, check_in, check_out, guests_count, nights, total_price,
          original_check_out, actual_nights, refund_amount, final_price,
          payment_method, deposit_amount, deposit_status, no_show_at,
          status, guest_note, checked_in_at, checked_out_at, checkout_requested_at, created_at
        FROM bookings;
        DROP TABLE bookings;
        ALTER TABLE bookings_new RENAME TO bookings;
        CREATE INDEX IF NOT EXISTS idx_bookings_room_dates
          ON bookings(room_id, status, check_in, check_out);
        CREATE INDEX IF NOT EXISTS idx_bookings_guest
          ON bookings(guest_id, created_at);
      `);
            db.exec('COMMIT');
        } catch (err) {
            try {
                db.exec('ROLLBACK');
            } catch {
                // ignore rollback error
            }
            throw err;
        } finally {
            db.exec('PRAGMA foreign_keys = ON;');
        }
    }

    // Migration: homestays now contain bookable rooms (room_units).
    // A database created before this feature has bookings without unit_id: give every existing
    // homestay one default room ("Toàn bộ căn") built from its old price / capacity, and attach
    // its old bookings to that room so nothing is lost and availability keeps working.
    if (!bookingCols.includes('unit_id')) {
        db.exec('BEGIN');
        try {
            db.exec(`
        INSERT INTO room_units (
          room_id, name, description, price_per_night, max_guests, bedrooms, beds, bathrooms,
          amenities, images, is_active
        )
        SELECT r.id, 'Toàn bộ căn', 'Thuê nguyên căn homestay.', r.price_per_night, r.max_guests,
               r.bedrooms, r.beds, r.bathrooms, '[]', '[]', 1
        FROM rooms r
        WHERE NOT EXISTS (SELECT 1 FROM room_units u WHERE u.room_id = r.id);

        UPDATE bookings
        SET unit_id = (SELECT MIN(u.id) FROM room_units u WHERE u.room_id = bookings.room_id)
        WHERE unit_id IS NULL;
      `);
            db.exec('COMMIT');
        } catch (err) {
            try {
                db.exec('ROLLBACK');
            } catch {
                // ignore rollback error
            }
            throw err;
        }
    }

    db.exec(`
    CREATE INDEX IF NOT EXISTS idx_bookings_unit_dates
      ON bookings(unit_id, status, check_in, check_out);
  `);

    return db;
}
