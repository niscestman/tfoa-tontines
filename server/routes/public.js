import { Router } from 'express';
import { config } from '../config.js';
import { getDb } from '../db.js';
import { asyncHandler, HttpError } from '../http.js';
import { mapTontine } from '../services.js';

export const publicRouter = Router();

publicRouter.get('/config', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    paymentMode: config.paymentMode,
    contact: {
      phone: '+22503858259',
      whatsapp: '22503858259',
      location: 'Grand Marché de Port-Bouët, Abidjan',
    },
  });
});

publicRouter.get('/tontines', asyncHandler(async (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT t.*,
      (SELECT COUNT(*) FROM orders o WHERE o.tontine_id = t.id AND o.status = 'active') AS active_orders
    FROM tontines t
    WHERE t.status = 'open'
    ORDER BY t.created_at ASC
  `).all();
  res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  res.json({ tontines: rows.map(mapTontine) });
}));

publicRouter.get('/tontines/:slug', asyncHandler(async (req, res) => {
  const db = getDb();
  const row = db.prepare(`
    SELECT t.*,
      (SELECT COUNT(*) FROM orders o WHERE o.tontine_id = t.id AND o.status = 'active') AS active_orders
    FROM tontines t
    WHERE t.slug = ? AND t.status = 'open'
  `).get(req.params.slug);
  if (!row) throw new HttpError(404, 'tontine-not-found', 'Cette tontine est introuvable ou fermée.');
  res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  res.json({ tontine: mapTontine(row) });
}));

publicRouter.get('/health', (req, res) => {
  getDb().prepare('SELECT 1').get();
  res.json({ ok: true, mode: config.paymentMode });
});
