import { createApp as createRouter } from './express-shim.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createRoomsRouter } from './routes/rooms.routes.js';
import { createBookingsRouter } from './routes/bookings.routes.js';
import { createReviewsRouter } from './routes/reviews.routes.js';
import { createFavoritesRouter } from './routes/favorites.routes.js';
import { createAdminRouter } from './routes/admin.routes.js';

export function createApp(db, options = {}) {
  const app = createRouter();
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'NavyStay (local, no server)' }));
  app.use('/api/auth', createAuthRouter(db, options));
  app.use('/api/rooms', createRoomsRouter(db));
  app.use('/api/bookings', createBookingsRouter(db, options));
  app.use('/api/reviews', createReviewsRouter(db));
  app.use('/api/favorites', createFavoritesRouter(db));
  app.use('/api/admin', createAdminRouter(db));
  return app;
}
