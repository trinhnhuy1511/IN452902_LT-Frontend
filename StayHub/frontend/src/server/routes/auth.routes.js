
import express from '../express-shim.js';
import { hashPassword, randomHex, sha256Hex, signToken, verifyPassword } from '../utils/auth.js';
import { authenticate } from '../middleware/auth.js';

const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

function hashResetToken(token) {
    return sha256Hex(token);
}

async function verifyGoogleCredential() {
    const error = new Error('Đăng nhập Google không khả dụng ở bản chạy không có máy chủ. Hãy dùng email và mật khẩu.');
    error.status = 503;
    throw error;
}

export function createAuthRouter(db, options = {}) {
    const router = express.Router();

    // Kiểm tra độ mạnh mật khẩu
    function validatePassword(password) {
        if (typeof password !== 'string' || password.length < 6) {
            return 'Mật khẩu phải có ít nhất 6 ký tự.';
        }

        if (!/[A-Z]/.test(password)) {
            return 'Mật khẩu phải có ít nhất 1 chữ in hoa.';
        }

        if (!/[0-9]/.test(password)) {
            return 'Mật khẩu phải có ít nhất 1 chữ số.';
        }

        if (!/[^a-zA-Z0-9]/.test(password)) {
            return 'Mật khẩu phải có ít nhất 1 ký tự đặc biệt.';
        }

        return null;
    }

    // REGISTER
    router.post('/register', (req, res) => {
        try {
            const { name, email, password, role = 'guest', phone = '' } = req.body || {};

            if (!name || typeof name !== 'string' || name.trim().length < 2) {
                return res.status(400).json({ error: 'Họ tên phải có ít nhất 2 ký tự.' });
            }

            if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
                return res.status(400).json({ error: 'Email không hợp lệ.' });
            }

            const passwordError = validatePassword(password);
            if (passwordError) {
                return res.status(400).json({ error: passwordError });
            }

            if (!['guest', 'host'].includes(role)) {
                return res.status(400).json({ error: 'Vai trò phải là guest hoặc host.' });
            }

            const normalizedEmail = email.trim().toLowerCase();

            const existing = db.prepare(
                'SELECT id FROM users WHERE email = ?'
            ).get(normalizedEmail);

            if (existing) {
                return res.status(409).json({ error: 'Email này đã được đăng ký.' });
            }

            const passwordHash = hashPassword(password);

            const result = db.prepare(`
        INSERT INTO users (name, email, password_hash, role, phone)
        VALUES (?, ?, ?, ?, ?)
      `).run(
                name.trim(),
                normalizedEmail,
                passwordHash,
                role,
                String(phone || '').trim()
            );

            const user = db.prepare(`
        SELECT id, name, email, role, phone, created_at
        FROM users WHERE id = ?
      `).get(result.lastInsertRowid);

            const token = signToken({ sub: user.id, role: user.role });

            return res.status(201).json({ user, token });

        } catch (error) {
            console.error('Lỗi đăng ký:', error);
            return res.status(500).json({
                error: 'Đã xảy ra lỗi máy chủ khi đăng ký tài khoản.'
            });
        }
    });

    // LOGIN
    router.post('/login', (req, res) => {
        try {
            const { email, password } = req.body || {};

            if (!email || !password) {
                return res.status(400).json({
                    error: 'Vui lòng nhập đầy đủ email và mật khẩu.'
                });
            }

            const normalizedEmail = String(email).trim().toLowerCase();

            const row = db.prepare(`
        SELECT id, name, email, password_hash, role, phone, is_active, created_at
        FROM users WHERE email = ?
      `).get(normalizedEmail);

            if (!row || !verifyPassword(String(password), row.password_hash)) {
                return res.status(401).json({
                    error: 'Email hoặc mật khẩu không chính xác.'
                });
            }
            if (!Number(row.is_active)) {
                return res.status(403).json({
                    error: 'Tài khoản của bạn đã bị khóa.'
                });
            }

            const { password_hash: _, ...user } = row;

            const token = signToken({ sub: user.id, role: user.role });

            return res.json({ user, token });

        } catch (error) {
            console.error('Lỗi đăng nhập:', error);
            return res.status(500).json({
                error: 'Đã xảy ra lỗi máy chủ khi đăng nhập.'
            });
        }
    });

    router.post('/google', async (req, res) => {
        try {
            const { credential } = req.body || {};
            if (typeof credential !== 'string' || !credential) {
                return res.status(400).json({ error: 'Thiếu thông tin đăng nhập Google.' });
            }

            const claims = await (options.verifyGoogleCredential || verifyGoogleCredential)(credential);
            const email = String(claims.email).trim().toLowerCase();
            let user = db.prepare(`
                SELECT id, name, email, role, phone, is_active, created_at
                FROM users WHERE email = ?
            `).get(email);

            if (!user) {
                const name = typeof claims.name === 'string' && claims.name.trim()
                    ? claims.name.trim()
                    : email.split('@')[0];
                const passwordHash = hashPassword(randomHex(32));
                const result = db.prepare(`
                    INSERT INTO users (name, email, password_hash, role)
                    VALUES (?, ?, ?, 'guest')
                `).run(name, email, passwordHash);
                user = db.prepare(`
                    SELECT id, name, email, role, phone, is_active, created_at
                    FROM users WHERE id = ?
                `).get(result.lastInsertRowid);
            }
            if (!Number(user.is_active)) {
                return res.status(403).json({ error: 'Tài khoản của bạn đã bị khóa.' });
            }

            const token = signToken({ sub: user.id, role: user.role });
            return res.json({ user, token });
        } catch (error) {
            if (error.status) {
                return res.status(error.status).json({ error: error.message });
            }
            console.error('Lỗi đăng nhập Google:', error);
            return res.status(502).json({
                error: 'Không thể xác thực với Google lúc này. Vui lòng thử lại.'
            });
        }
    });

    router.post('/forgot-password', async (req, res) => {
        try {
            const { email } = req.body || {};
            if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
                return res.status(400).json({ error: 'Vui lòng nhập email hợp lệ.' });
            }

            const user = db.prepare('SELECT id, email FROM users WHERE email = ?')
                .get(email.trim().toLowerCase());
            // Bản không có máy chủ không gửi được email nên không cần ẩn việc email có tồn tại hay không.
            if (!user) {
                return res.status(404).json({ error: 'Email này chưa được đăng ký.' });
            }

            const rawToken = randomHex(32);
            const tokenHash = hashResetToken(rawToken);
            const expiresAt = Date.now() + PASSWORD_RESET_TTL_MS;
            const frontendUrl = (window.location.origin + import.meta.env.BASE_URL).replace(/\/+$/, '');
            const resetUrl = `${frontendUrl}/?reset_token=${encodeURIComponent(rawToken)}`;

            db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(user.id);
            db.prepare(`
                INSERT INTO password_reset_tokens (token_hash, user_id, expires_at)
                VALUES (?, ?, ?)
            `).run(tokenHash, user.id, expiresAt);

            return res.json({
                message: 'Bản chạy không có máy chủ không gửi được email. Hãy mở liên kết đặt lại mật khẩu bên dưới (có hiệu lực 1 giờ).',
                reset_url: resetUrl
            });
        } catch (error) {
            console.error('Lỗi yêu cầu đặt lại mật khẩu:', error);
            return res.status(500).json({
                error: 'Đã xảy ra lỗi khi yêu cầu đặt lại mật khẩu.'
            });
        }
    });

    router.post('/reset-password', (req, res) => {
        const { token, password, confirmPassword } = req.body || {};
        if (typeof token !== 'string' || !token) {
            return res.status(400).json({ error: 'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.' });
        }

        const passwordError = validatePassword(password);
        if (passwordError) {
            return res.status(400).json({ error: passwordError });
        }
        if (password !== confirmPassword) {
            return res.status(400).json({ error: 'Xác nhận mật khẩu mới không khớp.' });
        }

        const tokenHash = hashResetToken(token);
        const resetToken = db.prepare(`
            SELECT user_id, expires_at FROM password_reset_tokens
            WHERE token_hash = ?
        `).get(tokenHash);
        if (!resetToken || resetToken.expires_at <= Date.now()) {
            if (resetToken) {
                db.prepare('DELETE FROM password_reset_tokens WHERE token_hash = ?').run(tokenHash);
            }
            return res.status(400).json({ error: 'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.' });
        }

        db.exec('BEGIN');
        try {
            db.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
                .run(hashPassword(password), resetToken.user_id);
            db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?')
                .run(resetToken.user_id);
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }

        return res.json({ message: 'Đặt lại mật khẩu thành công. Bạn có thể đăng nhập bằng mật khẩu mới.' });
    });

    // GET CURRENT USER
    router.get('/me', authenticate(db), (req, res) => {
        return res.json({ user: req.user });
    });

    // UPDATE PROFILE
    router.put('/profile', authenticate(db), (req, res) => {
        try {
            const { name, phone = '' } = req.body || {};

            if (!name || typeof name !== 'string' || name.trim().length < 2) {
                return res.status(400).json({
                    error: 'Họ tên phải có ít nhất 2 ký tự.'
                });
            }

            db.prepare(`
        UPDATE users SET name = ?, phone = ?
        WHERE id = ?
      `).run(
                name.trim(),
                String(phone || '').trim(),
                req.user.id
            );

            const updated = db.prepare(`
        SELECT id, name, email, role, phone, created_at
        FROM users WHERE id = ?
      `).get(req.user.id);

            return res.json({
                user: updated,
                message: 'Cập nhật thông tin tài khoản thành công!'
            });

        } catch (error) {
            console.error('Lỗi cập nhật thông tin:', error);
            return res.status(500).json({
                error: 'Đã xảy ra lỗi khi cập nhật thông tin tài khoản.'
            });
        }
    });

    // CHANGE PASSWORD
    router.post('/change-password', authenticate(db), (req, res) => {
        try {
            const {
                current_password,
                new_password,
                confirm_password
            } = req.body || {};

            // Kiểm tra dữ liệu đầu vào
            if (!current_password || !new_password || !confirm_password) {
                return res.status(400).json({
                    error: 'Vui lòng nhập đầy đủ mật khẩu hiện tại, mật khẩu mới và xác nhận mật khẩu.'
                });
            }

            if (
                typeof current_password !== 'string' ||
                typeof new_password !== 'string' ||
                typeof confirm_password !== 'string'
            ) {
                return res.status(400).json({
                    error: 'Dữ liệu mật khẩu không hợp lệ.'
                });
            }

            // Kiểm tra độ mạnh mật khẩu
            const passwordError = validatePassword(new_password);

            if (passwordError) {
                return res.status(400).json({ error: passwordError });
            }

            // Kiểm tra xác nhận mật khẩu
            if (new_password !== confirm_password) {
                return res.status(400).json({
                    error: 'Xác nhận mật khẩu mới không khớp.'
                });
            }

            // Lấy mật khẩu hiện tại từ database
            const row = db.prepare(`
        SELECT id, password_hash
        FROM users WHERE id = ?
      `).get(req.user.id);

            if (!row) {
                return res.status(404).json({
                    error: 'Không tìm thấy tài khoản.'
                });
            }

            // Xác thực mật khẩu hiện tại
            if (!verifyPassword(current_password, row.password_hash)) {
                return res.status(400).json({
                    error: 'Mật khẩu hiện tại không chính xác.'
                });
            }

            // Không cho phép sử dụng lại mật khẩu cũ
            if (verifyPassword(new_password, row.password_hash)) {
                return res.status(400).json({
                    error: 'Mật khẩu mới phải khác mật khẩu hiện tại.'
                });
            }

            // Hash mật khẩu mới
            const nextHash = hashPassword(new_password);

            // Cập nhật database
            db.prepare(`
        UPDATE users SET password_hash = ?
        WHERE id = ?
      `).run(nextHash, req.user.id);

            return res.json({
                message: 'Đổi mật khẩu thành công!'
            });

        } catch (error) {
            console.error('Lỗi đổi mật khẩu:', error);
            return res.status(500).json({
                error: 'Đã xảy ra lỗi máy chủ khi đổi mật khẩu.'
            });
        }
    });

    return router;
}
