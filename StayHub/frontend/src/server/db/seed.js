import { hashPassword } from '../utils/auth.js';
import { addDays, diffNights, getTodayDateStr } from '../utils/dates.js';
import { syncHomestaySummary } from '../utils/units.js';

const SAMPLE_ROOM_GALLERIES = {
    'Villa Rừng Thông Navy Peak': [
        'https://images.unsplash.com/photo-1510798831971-661eb04b3739?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1449158743715-0a90ebb6d2d8?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1484154218962-a197022b5858?auto=format&fit=crop&w=600&q=60',
    ],
    'Studio Biển Xanh An Bàng': [
        'https://images.unsplash.com/photo-1499793983690-e29da59ef1c2?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=60',
    ],
    'Nhà Kính Mây Sapa Horizon': [
        'https://images.unsplash.com/photo-1542314831-068cd1dbfeeb?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1584622650111-993a426fbf0a?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1600566753086-00f18fb6b3ea?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1600607687920-4e2a09cf159d?auto=format&fit=crop&w=600&q=60',
    ],
    'Căn Hộ Hồ Tây Sunlight Loft': [
        'https://images.unsplash.com/photo-1505691938895-1758d7feb511?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1484154218962-a197022b5858?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1554995207-c18c203602cb?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1524758631624-e2822e304c36?auto=format&fit=crop&w=600&q=60',
    ],
    'Bungalow Hồ Bơi Sunset Phú Quốc': [
        'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1571896349842-33c89424de2d?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1566073771259-6a8506099945?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1540541338287-41700207dee6?auto=format&fit=crop&w=600&q=60',
    ],
    'Nhà Vườn Gió Biển Vũng Tàu': [
        'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1600566753086-00f18fb6b3ea?auto=format&fit=crop&w=600&q=60',
        'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=600&q=60',
    ],
};

function refreshSampleGalleries(db) {
    const updateRoom = db.prepare('UPDATE rooms SET images = ? WHERE title = ?');
    const updateUnit = db.prepare('UPDATE room_units SET images = ? WHERE id = ?');
    const units = db.prepare(`
        SELECT u.id, u.name, r.title AS room_title
        FROM room_units u
        JOIN rooms r ON r.id = u.room_id
        ORDER BY r.id, u.id
    `).all();

    const unitIndexByRoom = {};
    for (const [title, photos] of Object.entries(SAMPLE_ROOM_GALLERIES)) {
        updateRoom.run(JSON.stringify(photos), title);
    }

    for (const unit of units) {
        const photos = SAMPLE_ROOM_GALLERIES[unit.room_title];
        if (!photos) continue;
        unitIndexByRoom[unit.room_title] = (unitIndexByRoom[unit.room_title] || 0) + 1;
        const offset = unitIndexByRoom[unit.room_title] - 1;
        const unitPhotos = [
            photos[(offset + 1) % photos.length],
            photos[offset % photos.length],
            photos[(offset + 2) % photos.length],
            photos[(offset + 3) % photos.length],
        ];
        updateUnit.run(JSON.stringify(unitPhotos), unit.id);
    }
}

function ensureSingleAdmin(db) {
    const passHash = hashPassword('123456');
    const admin = db.prepare("SELECT id, role FROM users WHERE email = 'admin@navystay.vn'").get();
    if (admin) {
        db.prepare("UPDATE users SET role = 'admin', is_active = 1 WHERE id = ?").run(admin.id);
        db.prepare("UPDATE users SET role = 'guest' WHERE role = 'admin' AND id <> ?").run(admin.id);
    } else {
        const others = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
        for (const row of others) {
            db.prepare("UPDATE users SET role = 'guest' WHERE id = ?").run(row.id);
        }
        db.prepare(`
            INSERT INTO users (name, email, password_hash, role, phone, is_active)
            VALUES (?, ?, ?, 'admin', ?, 1)
        `).run('Quản trị viên NavyStay', 'admin@navystay.vn', passHash, '0900 000 001');
    }
    db.prepare("UPDATE rooms SET approval_status = 'approved' WHERE approval_status IS NULL").run();
}

/**
 * Seeds realistic Vietnamese homestay data if the database is currently empty.
 */
export function seedDatabase(db) {
    const existingUsers = db.prepare('SELECT COUNT(*) AS count FROM users').get();
    if (existingUsers.count > 0) {
        refreshSampleGalleries(db);
        ensureSingleAdmin(db);
        return;
    }

    const today = getTodayDateStr();

    const insertUser = db.prepare(`
    INSERT INTO users (name, email, password_hash, role, phone)
    VALUES (?, ?, ?, ?, ?)
  `);

    const passHash = hashPassword('123456');

    const host1 = insertUser.run('Nguyễn Minh Anh', 'host@navystay.vn', passHash, 'host', '0901 234 567').lastInsertRowid;
    const host2 = insertUser.run('Trần Hoàng Nam', 'nam.host@navystay.vn', passHash, 'host', '0912 345 678').lastInsertRowid;
    const guest1 = insertUser.run('Lê Thảo Vy', 'guest@navystay.vn', passHash, 'guest', '0987 654 321').lastInsertRowid;
    const guest2 = insertUser.run('Phạm Quốc Bảo', 'bao.guest@navystay.vn', passHash, 'guest', '0976 543 210').lastInsertRowid;
    insertUser.run('Quản trị viên NavyStay', 'admin@navystay.vn', passHash, 'admin', '0900 000 001');

    const insertRoom = db.prepare(`
    INSERT INTO rooms (
      host_id, title, location, address, description,
      price_per_night, max_guests, bedrooms, beds, bathrooms, amenities, images, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

    const roomsData = [
        {
            hostId: host1,
            title: 'Villa Rừng Thông Navy Peak',
            location: 'Đà Lạt, Lâm Đồng',
            address: '24 Đống Đa, Phường 3, TP. Đà Lạt',
            description:
                'Căn villa gỗ ấm cúng nằm giữa đồi thông xanh mát với cửa kính toàn cảnh hướng thung lũng. Ban công rộng đón sương sớm, phòng khách có lò sưởi và bếp mở đầy đủ dụng cụ nấu nướng.',
            amenities: ['Wi-Fi tốc độ cao', 'Bếp riêng', 'Lò sưởi', 'Ban công view đồi', 'Chỗ đậu xe miễn phí', 'Máy pha cà phê'],
            images: [
                'https://images.unsplash.com/photo-1510798831971-661eb04b3739?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1449158743715-0a90ebb6d2d8?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1484154218962-a197022b5858?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1598928506311-c55ded91a20c?auto=format&fit=crop&w=600&q=60',
            ],
        },
        {
            hostId: host1,
            title: 'Studio Biển Xanh An Bàng',
            location: 'Hội An, Quảng Nam',
            address: '18 Nguyễn Phan Vinh, Cẩm An, Hội An',
            description:
                'Chỉ cách bãi biển An Bàng 2 phút đi bộ, studio phong cách Địa Trung Hải kết hợp tông xanh navy dịu mắt. Sân vườn nhiều cây xanh, có xe đạp miễn phí dạo phố cổ.',
            amenities: ['Wi-Fi tốc độ cao', 'Điều hòa', 'Gần biển', 'Xe đạp miễn phí', 'Smart TV', 'Ban công riêng'],
            images: [
                'https://images.unsplash.com/photo-1499793983690-e29da59ef1c2?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1566073771259-6a8506099945?auto=format&fit=crop&w=600&q=60',
            ],
        },
        {
            hostId: host2,
            title: 'Nhà Kính Mây Sapa Horizon',
            location: 'Sa Pa, Lào Cai',
            address: 'Bản Tả Van, Thị xã Sa Pa, Lào Cai',
            description:
                'Ngắm trọn ruộng bậc thang và biển mây Mường Hoa ngay từ giường ngủ. Thiết kế hiện đại với hệ thống sưởi sàn, bồn tắm gỗ pơ mu thư giãn và khu BBQ ngoài trời.',
            amenities: ['Wi-Fi tốc độ cao', 'Sưởi sàn', 'Bồn tắm gỗ', 'Khu BBQ', 'View thung lũng', 'Ăn sáng miễn phí'],
            images: [
                'https://images.unsplash.com/photo-1542314831-068cd1dbfeeb?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1584622650111-993a426fbf0a?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1600566753086-00f18fb6b3ea?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1600607687920-4e2a09cf159d?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1600566753190-17f0baa2a6c3?auto=format&fit=crop&w=600&q=60',
            ],
        },
        {
            hostId: host2,
            title: 'Căn Hộ Hồ Tây Sunlight Loft',
            location: 'Tây Hồ, Hà Nội',
            address: '52 Quảng An, Quận Tây Hồ, Hà Nội',
            description:
                'Căn loft gác lửng ngập tràn ánh sáng tự nhiên nhìn ra Hồ Tây. Phù hợp cho cặp đôi hoặc người đi công tác cần không gian yên tĩnh, bàn làm việc lớn và wifi mạnh.',
            amenities: ['Wi-Fi tốc độ cao', 'Bàn làm việc', 'Điều hòa', 'Máy giặt', 'Bếp riêng', 'Thang máy'],
            images: [
                'https://images.unsplash.com/photo-1505691938895-1758d7feb511?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1484154218962-a197022b5858?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1554995207-c18c203602cb?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1524758631624-e2822e304c36?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=600&q=60',
            ],
        },
        {
            hostId: host1,
            title: 'Bungalow Hồ Bơi Sunset Phú Quốc',
            location: 'Phú Quốc, Kiên Giang',
            address: 'Đường Trần Hưng Đạo, Dương Đông, Phú Quốc',
            description:
                'Bungalow riêng tư giữa vườn nhiệt đới với hồ bơi nước mặn chung tuyệt đẹp, chỉ 5 phút tới chợ đêm và bãi biển ngắm hoàng hôn nổi tiếng.',
            amenities: ['Hồ bơi', 'Wi-Fi tốc độ cao', 'Điều hòa', 'Gần biển', 'Khu BBQ', 'Chỗ đậu xe miễn phí'],
            images: [
                'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1571896349842-33c89424de2d?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1566073771259-6a8506099945?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1540541338287-41700207dee6?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1600607688969-a5bfcd646154?auto=format&fit=crop&w=600&q=60',
            ],
        },
        {
            hostId: host2,
            title: 'Nhà Vườn Gió Biển Vũng Tàu',
            location: 'Vũng Tàu, Bà Rịa - Vũng Tàu',
            address: '105 Hạ Long, Phường 2, TP. Vũng Tàu',
            description:
                'Ngôi nhà nhỏ xinh sát cung đường ven biển Hạ Long, sân thượng có bàn trà đón gió biển buổi tối. Thích hợp nhóm bạn hoặc gia đình nhỏ nghỉ dưỡng cuối tuần.',
            amenities: ['Wi-Fi tốc độ cao', 'Bếp riêng', 'Khu BBQ', 'Điều hòa', 'Sân thượng view biển', 'Chỗ đậu xe miễn phí'],
            images: [
                'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1600566753086-00f18fb6b3ea?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=600&q=60',
                'https://images.unsplash.com/photo-1600607688969-a5bfcd646154?auto=format&fit=crop&w=600&q=60',
            ],
        },
    ];

    // Every homestay has several bookable rooms, each with its own price, capacity and extras.
    const unitsData = [
        // 0 - Villa Rừng Thông (Đà Lạt)
        [
            { name: 'Phòng Standard Vườn Thông', description: 'Phòng ấm cúng nhìn ra vườn thông, phù hợp cặp đôi.', price: 950000, maxGuests: 2, bedrooms: 1, beds: 1, bathrooms: 1, amenities: ['Cửa sổ lớn view vườn', 'Ấm đun nước'] },
            { name: 'Phòng Deluxe View Đồi', description: 'Ban công riêng hướng thung lũng, giường king size.', price: 1450000, maxGuests: 2, bedrooms: 1, beds: 1, bathrooms: 1, amenities: ['Ban công view đồi', 'Bồn tắm', 'Giường king size'] },
            { name: 'Phòng Family Lò Sưởi', description: 'Hai phòng ngủ thông nhau, lò sưởi và bếp mở riêng.', price: 1850000, maxGuests: 4, bedrooms: 2, beds: 2, bathrooms: 2, amenities: ['Lò sưởi riêng', 'Bếp mở', 'Máy pha cà phê'] },
        ],
        // 1 - Studio Biển An Bàng (Hội An)
        [
            { name: 'Studio Sân Vườn', description: 'Mở cửa ra sân vườn xanh mát, có xe đạp miễn phí.', price: 980000, maxGuests: 2, bedrooms: 1, beds: 1, bathrooms: 1, amenities: ['Sân vườn riêng', 'Xe đạp miễn phí'] },
            { name: 'Studio Ban Công Hướng Biển', description: 'Ban công riêng, nhìn thấy dải bãi biển An Bàng.', price: 1180000, maxGuests: 2, bedrooms: 1, beds: 1, bathrooms: 1, amenities: ['Ban công riêng', 'Smart TV'] },
        ],
        // 2 - Nhà Kính Mây Sapa
        [
            { name: 'Phòng Đôi Bồn Tắm Gỗ', description: 'Bồn tắm gỗ pơ mu cạnh cửa kính toàn cảnh.', price: 1850000, maxGuests: 2, bedrooms: 1, beds: 1, bathrooms: 1, amenities: ['Bồn tắm gỗ', 'Sưởi sàn'] },
            { name: 'Phòng Kính Biển Mây', description: 'Ngắm biển mây ngay từ giường ngủ.', price: 1650000, maxGuests: 2, bedrooms: 1, beds: 1, bathrooms: 1, amenities: ['Cửa kính toàn cảnh', 'Ăn sáng miễn phí'] },
            { name: 'Phòng Gia Đình Ruộng Bậc Thang', description: 'Hai phòng ngủ, khu BBQ riêng nhìn ra ruộng bậc thang.', price: 2200000, maxGuests: 4, bedrooms: 2, beds: 2, bathrooms: 2, amenities: ['Khu BBQ riêng', 'Bếp nhỏ'] },
        ],
        // 3 - Căn hộ Hồ Tây Sunlight Loft
        [
            { name: 'Studio Làm Việc', description: 'Bàn làm việc lớn, yên tĩnh cho người đi công tác.', price: 790000, maxGuests: 2, bedrooms: 1, beds: 1, bathrooms: 1, amenities: ['Bàn làm việc lớn', 'Màn hình phụ'] },
            { name: 'Loft Gác Lửng Hồ Tây', description: 'Gác lửng ngập nắng nhìn ra Hồ Tây.', price: 1120000, maxGuests: 3, bedrooms: 1, beds: 2, bathrooms: 1, amenities: ['Gác lửng', 'View Hồ Tây'] },
        ],
        // 4 - Bungalow Phú Quốc
        [
            { name: 'Bungalow Vườn Nhiệt Đới', description: 'Bungalow nhỏ giữa vườn dừa, cách hồ bơi 30 bước chân.', price: 1390000, maxGuests: 2, bedrooms: 1, beds: 1, bathrooms: 1, amenities: ['Võng ngoài hiên', 'Tắm ngoài trời'] },
            { name: 'Bungalow Hồ Bơi Số 1', description: 'Bước ra là tới hồ bơi nước mặn.', price: 1890000, maxGuests: 4, bedrooms: 2, beds: 2, bathrooms: 2, amenities: ['Cửa ra hồ bơi', 'Bàn BBQ'] },
            { name: 'Bungalow Hồ Bơi Số 2', description: 'Thiết kế giống Số 1, hướng hoàng hôn.', price: 1890000, maxGuests: 4, bedrooms: 2, beds: 2, bathrooms: 2, amenities: ['Cửa ra hồ bơi', 'View hoàng hôn'] },
        ],
        // 5 - Nhà Vườn Gió Biển Vũng Tàu
        [
            { name: 'Phòng Standard', description: 'Gọn gàng, giá dễ chịu cho cặp đôi.', price: 850000, maxGuests: 2, bedrooms: 1, beds: 1, bathrooms: 1, amenities: ['Điều hòa', 'Tủ lạnh mini'] },
            { name: 'Phòng Sân Thượng View Biển', description: 'Thông ra sân thượng có bàn trà đón gió biển.', price: 1250000, maxGuests: 3, bedrooms: 1, beds: 2, bathrooms: 1, amenities: ['Sân thượng riêng', 'View biển'] },
            { name: 'Phòng Gia Đình 3 Giường', description: 'Rộng rãi cho nhóm bạn hoặc gia đình đến 6 người.', price: 1650000, maxGuests: 6, bedrooms: 3, beds: 3, bathrooms: 2, amenities: ['Phòng khách riêng', 'Bếp riêng'] },
        ],
    ];

    const roomIds = roomsData.map((r, ri) =>
        insertRoom.run(
            r.hostId,
            r.title,
            r.location,
            r.address,
            r.description,
            Math.min(...unitsData[ri].map((u) => u.price)),
            Math.max(...unitsData[ri].map((u) => u.maxGuests)),
            Math.max(...unitsData[ri].map((u) => u.bedrooms)),
            Math.max(...unitsData[ri].map((u) => u.beds)),
            Math.max(...unitsData[ri].map((u) => u.bathrooms)),
            JSON.stringify(r.amenities),
            JSON.stringify(r.images)
        ).lastInsertRowid
    );

    const insertUnit = db.prepare(`
    INSERT INTO room_units (
      room_id, name, description, price_per_night, max_guests, bedrooms, beds, bathrooms,
      amenities, images, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);
    // unitIds[homestayIndex][roomIndex] -> id of that room
    const unitIds = unitsData.map((units, ri) =>
        units.map((u, ui) => {
            const photos = roomsData[ri].images;
            // mỗi phòng có bộ ảnh riêng, xoay giữa các ảnh phù hợp của homestay
            const images = [
                photos[(ui + 1) % photos.length],
                photos[ui % photos.length],
                photos[(ui + 2) % photos.length],
                photos[(ui + 3) % photos.length],
            ];
            return insertUnit.run(
                roomIds[ri], u.name, u.description, u.price, u.maxGuests, u.bedrooms, u.beds, u.bathrooms,
                JSON.stringify(u.amenities), JSON.stringify(images)
            ).lastInsertRowid;
        })
    );
    roomIds.forEach((id) => syncHomestaySummary(db, id));

    const insertBooking = db.prepare(`
    INSERT INTO bookings (
      room_id, unit_id, guest_id, check_in, check_out, guests_count, nights, total_price,
      status, guest_note, checked_in_at, checked_out_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

    // 1) Past checked_out booking already reviewed by guest2 on room 1
    const b1In = addDays(today, -12);
    const b1Out = addDays(today, -9);
    const b1Nights = diffNights(b1In, b1Out);
    const b1Id = insertBooking.run(
        roomIds[0],
        unitIds[0][0],
        guest2,
        b1In,
        b1Out,
        2,
        b1Nights,
        b1Nights * unitsData[0][0].price,
        'checked_out',
        'Cần check-in sớm nhẹ nếu phòng sẵn sàng.',
        `${b1In} 14:15:00`,
        `${b1Out} 11:30:00`
    ).lastInsertRowid;

    // 2) Checked_out booking for guest1 (NOT YET REVIEWED -> ready for guest1 to test reviewing!)
    const b2In = addDays(today, -6);
    const b2Out = addDays(today, -3);
    const b2Nights = diffNights(b2In, b2Out);
    insertBooking.run(
        roomIds[1],
        unitIds[1][0],
        guest1,
        b2In,
        b2Out,
        2,
        b2Nights,
        b2Nights * unitsData[1][0].price,
        'checked_out',
        'Mình thích phòng gần biển, cảm ơn chủ nhà!',
        `${b2In} 14:00:00`,
        `${b2Out} 11:00:00`
    );

    // 3) Booking starting TODAY for guest1 on room 0 -> guest can check in right now (by name / phone)!
    const b3In = today;
    const b3Out = addDays(today, 2);
    const b3Nights = diffNights(b3In, b3Out);
    insertBooking.run(
        roomIds[0],
        unitIds[0][2],
        guest1,
        b3In,
        b3Out,
        3,
        b3Nights,
        b3Nights * unitsData[0][2].price,
        'confirmed',
        'Đến vào khoảng 14h30 chiều nay.',
        null,
        null
    );

    // 4) Future booking starting in 4 days for guest1 on room 2 -> check-in NOT YET allowed!
    const b4In = addDays(today, 4);
    const b4Out = addDays(today, 7);
    const b4Nights = diffNights(b4In, b4Out);
    insertBooking.run(
        roomIds[2],
        unitIds[2][1],
        guest1,
        b4In,
        b4Out,
        2,
        b4Nights,
        b4Nights * unitsData[2][1].price,
        'confirmed',
        'Đặt trước chuyến đi Sa Pa cuối tuần.',
        null,
        null
    );

    // 5) Currently checked_in booking for guest2 on room 4 -> ready for host to check-out
    const b5In = addDays(today, -1);
    const b5Out = addDays(today, 2);
    const b5Nights = diffNights(b5In, b5Out);
    insertBooking.run(
        roomIds[4],
        unitIds[4][1],
        guest2,
        b5In,
        b5Out,
        2,
        b5Nights,
        b5Nights * unitsData[4][1].price,
        'checked_in',
        'Gia đình có trẻ nhỏ.',
        `${b5In} 15:10:00`,
        null
    );

    // 7) Another confirmed booking on a DIFFERENT room of the same Đà Lạt villa (starts tomorrow):
    //    searching today -> +2 days shows only the Standard room is still free (Family and Deluxe are taken).
    const b7In = addDays(today, 1);
    const b7Out = addDays(today, 3);
    const b7Nights = diffNights(b7In, b7Out);
    insertBooking.run(
        roomIds[0],
        unitIds[0][1],
        guest2,
        b7In,
        b7Out,
        2,
        b7Nights,
        b7Nights * unitsData[0][1].price,
        'confirmed',
        'Kỷ niệm ngày cưới, nhờ chủ nhà trang trí phòng giúp.',
        null,
        null
    );

    // 6) Additional review on room 2 & room 0 for rich ratings
    const b6In = addDays(today, -20);
    const b6Out = addDays(today, -17);
    const b6Nights = diffNights(b6In, b6Out);
    const b6Id = insertBooking.run(
        roomIds[2],
        unitIds[2][1],
        guest1,
        b6In,
        b6Out,
        2,
        b6Nights,
        b6Nights * unitsData[2][1].price,
        'checked_out',
        '',
        `${b6In} 14:20:00`,
        `${b6Out} 11:15:00`
    ).lastInsertRowid;

    const insertReview = db.prepare(`
    INSERT INTO reviews (booking_id, room_id, guest_id, rating, comment)
    VALUES (?, ?, ?, ?, ?)
  `);

    insertReview.run(
        b1Id,
        roomIds[0],
        guest2,
        5,
        'Không gian đồi thông cực kỳ yên tĩnh, phòng sạch sẽ và ấm cúng đúng như hình. Chủ nhà hỗ trợ nhận phòng rất nhanh.'
    );

    insertReview.run(
        b6Id,
        roomIds[2],
        guest1,
        5,
        'Sáng mở rèm ra là thấy biển mây ngay trước mặt, bồn tắm gỗ thư giãn tuyệt vời. Chắc chắn sẽ quay lại!'
    );
}
