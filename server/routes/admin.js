import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireCsrf } from '../auth.js';
import { audit, getDb } from '../db.js';
import { asyncHandler, HttpError, validate } from '../http.js';
import { isoDate, isoNow, newId } from '../security.js';
import {
  createCashPayment,
  getOrder,
  mapTontine,
} from '../services.js';

export const adminRouter = Router();

adminRouter.use(requireAdmin);
adminRouter.use(requireCsrf);
adminRouter.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

function firstOfMonth() {
  const date = new Date();
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

function hexColor(value) {
  return /^#[0-9a-fA-F]{6}$/.test(value);
}

const tontineFields = {
  name: z.string().trim().min(2, 'Le nom est trop court.').max(100),
  category: z.string().trim().min(2).max(100),
  description: z.string().trim().min(10, 'Ajoutez une courte description.').max(600),
  emoji: z.string().trim().min(1).max(12),
  accent: z.string().trim().refine(hexColor, 'Couleur invalide.'),
  totalAmount: z.coerce.number().int().min(1000).max(10000000),
  installmentCount: z.coerce.number().int().min(2).max(2000),
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date de début invalide.'),
  deadline: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()]).optional(),
  status: z.enum(['open', 'closed', 'archived']).default('open'),
  slots: z.coerce.number().int().min(1).max(1000),
};

const createTontineSchema = z.object(tontineFields);
const updateTontineSchema = z.object(tontineFields).partial();

function slugify(value) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70) || 'tontine';
}

function uniqueSlug(db, base, excludeId = null) {
  let slug = base;
  let counter = 2;
  while (true) {
    const existing = excludeId
      ? db.prepare('SELECT id FROM tontines WHERE slug = ? AND id != ?').get(slug, excludeId)
      : db.prepare('SELECT id FROM tontines WHERE slug = ?').get(slug);
    if (!existing) return slug;
    slug = `${base}-${counter}`;
    counter += 1;
  }
}

function tontineWithCount(id) {
  const db = getDb();
  const row = db.prepare(`
    SELECT t.*,
      (SELECT COUNT(*) FROM orders o WHERE o.tontine_id = t.id AND o.status = 'active') AS active_orders
    FROM tontines t WHERE t.id = ?
  `).get(id);
  return row ? mapTontine(row) : null;
}

adminRouter.get('/overview', asyncHandler(async (req, res) => {
  const db = getDb();
  const counts = {
    clients: db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'client'").get().count,
    activeOrders: db.prepare("SELECT COUNT(*) AS count FROM orders WHERE status = 'active'").get().count,
    openTontines: db.prepare("SELECT COUNT(*) AS count FROM tontines WHERE status = 'open'").get().count,
    lateInstallments: db.prepare(`
      SELECT COUNT(*) AS count FROM installments i
      JOIN orders o ON o.id = i.order_id
      WHERE i.status = 'pending' AND i.due_date < ? AND o.status = 'active'
    `).get(isoDate()).count,
  };
  const money = {
    collectedThisMonth: db.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total FROM payments
      WHERE status = 'succeeded' AND paid_at >= ?
    `).get(firstOfMonth()).total,
    collectedTotal: db.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE status = 'succeeded'
    `).get().total,
    outstanding: db.prepare(`
      SELECT COALESCE(SUM(i.amount), 0) AS total
      FROM installments i JOIN orders o ON o.id = i.order_id
      WHERE i.status = 'pending' AND o.status = 'active'
    `).get().total,
  };

  const recentRows = db.prepare(`
    SELECT id FROM orders ORDER BY created_at DESC LIMIT 7
  `).all();
  const lateRows = db.prepare(`
    SELECT i.id, i.number, i.amount, i.due_date, o.id AS order_id, o.reference,
           u.full_name, u.phone, t.name AS tontine_name
    FROM installments i
    JOIN orders o ON o.id = i.order_id
    JOIN users u ON u.id = o.user_id
    JOIN tontines t ON t.id = o.tontine_id
    WHERE i.status = 'pending' AND i.due_date < ? AND o.status = 'active'
    ORDER BY i.due_date ASC LIMIT 8
  `).all(isoDate());

  res.json({
    counts,
    money,
    recentOrders: recentRows.map((row) => getOrder(row.id, { isAdmin: true })),
    lateInstallments: lateRows.map((row) => ({
      installmentId: row.id,
      orderId: row.order_id,
      orderReference: row.reference,
      clientName: row.full_name,
      phone: row.phone,
      tontineName: row.tontine_name,
      number: row.number,
      amount: row.amount,
      dueDate: row.due_date,
    })),
  });
}));

adminRouter.get('/orders', asyncHandler(async (req, res) => {
  const db = getDb();
  const query = String(req.query.q || '').trim().slice(0, 80);
  const status = ['active', 'completed', 'cancelled'].includes(String(req.query.status))
    ? String(req.query.status)
    : 'all';
  const search = `%${query}%`;
  const rows = db.prepare(`
    SELECT o.id FROM orders o
    JOIN users u ON u.id = o.user_id
    JOIN tontines t ON t.id = o.tontine_id
    WHERE (? = '' OR u.full_name LIKE ? OR u.phone LIKE ? OR o.reference LIKE ?)
      AND (? = 'all' OR o.status = ?)
    ORDER BY o.created_at DESC
    LIMIT 100
  `).all(query, search, search, search, status, status);
  res.json({ orders: rows.map((row) => getOrder(row.id, { isAdmin: true })) });
}));

adminRouter.get('/orders/:id', asyncHandler(async (req, res) => {
  const order = getOrder(req.params.id, { isAdmin: true });
  if (!order) throw new HttpError(404, 'order-not-found', 'Commande introuvable.');
  res.json({ order });
}));

const updateOrderKitSchema = z.object({
  kit: z.string().trim().max(40),
});

adminRouter.patch('/orders/:id/kit', validate(updateOrderKitSchema), asyncHandler(async (req, res) => {
  const db = getDb();
  const order = db.prepare('SELECT id FROM orders WHERE id = ?').get(req.params.id);
  if (!order) throw new HttpError(404, 'order-not-found', 'Commande introuvable.');
  const kit = req.validated.kit || null;
  db.prepare('UPDATE orders SET kit = ? WHERE id = ?').run(kit, order.id);
  audit(req.user.id, 'order.kit.updated', 'order', order.id, { kit });
  res.json({ order: getOrder(order.id, { isAdmin: true }) });
}));

adminRouter.post('/orders/:id/installments/:installmentId/cash', asyncHandler(async (req, res) => {
  const payment = createCashPayment(req.params.id, req.params.installmentId, req.user.id);
  res.status(201).json({
    payment: { reference: payment.reference, amount: payment.amount, status: payment.status },
    order: getOrder(req.params.id, { isAdmin: true }),
  });
}));

adminRouter.get('/clients', asyncHandler(async (req, res) => {
  const db = getDb();
  const query = String(req.query.q || '').trim().slice(0, 80);
  const search = `%${query}%`;
  const rows = db.prepare(`
    SELECT u.id, u.full_name, u.phone, u.email, u.created_at, u.last_login_at,
      (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS order_count,
      (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.status = 'active') AS active_count,
      COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.user_id = u.id AND p.status = 'succeeded'), 0) AS total_paid
    FROM users u
    WHERE u.role = 'client' AND (? = '' OR u.full_name LIKE ? OR u.phone LIKE ?)
    ORDER BY u.created_at DESC
    LIMIT 100
  `).all(query, search, search);
  res.json({
    clients: rows.map((row) => ({
      id: row.id,
      fullName: row.full_name,
      phone: row.phone,
      email: row.email,
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at,
      orderCount: row.order_count,
      activeCount: row.active_count,
      totalPaid: row.total_paid,
    })),
  });
}));

adminRouter.get('/clients/:id', asyncHandler(async (req, res) => {
  const db = getDb();
  const user = db.prepare(`
    SELECT id, full_name, phone, email, created_at, last_login_at
    FROM users WHERE id = ? AND role = 'client'
  `).get(req.params.id);
  if (!user) throw new HttpError(404, 'client-not-found', 'Client introuvable.');
  const orderRows = db.prepare('SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC').all(user.id);
  res.json({
    client: {
      id: user.id,
      fullName: user.full_name,
      phone: user.phone,
      email: user.email,
      createdAt: user.created_at,
      lastLoginAt: user.last_login_at,
    },
    orders: orderRows.map((row) => getOrder(row.id, { isAdmin: true })),
  });
}));

adminRouter.get('/tontines', asyncHandler(async (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT t.*,
      (SELECT COUNT(*) FROM orders o WHERE o.tontine_id = t.id AND o.status = 'active') AS active_orders
    FROM tontines t ORDER BY t.created_at ASC
  `).all();
  res.json({ tontines: rows.map(mapTontine) });
}));

adminRouter.post('/tontines', validate(createTontineSchema), asyncHandler(async (req, res) => {
  const db = getDb();
  const data = req.validated;
  if (data.deadline && data.deadline < data.startDate) {
    throw new HttpError(400, 'invalid-deadline', 'La date limite doit être après la date de début.');
  }
  const id = newId('ton_');
  const now = isoNow();
  const slug = uniqueSlug(db, slugify(data.name));
  db.prepare(`
    INSERT INTO tontines (
      id, slug, name, category, description, emoji, accent, total_amount,
      installment_count, frequency, start_date, deadline, status, slots, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    slug,
    data.name,
    data.category,
    data.description,
    data.emoji,
    data.accent,
    data.totalAmount,
    data.installmentCount,
    data.frequency,
    data.startDate,
    data.deadline || null,
    data.status,
    data.slots,
    now,
    now,
  );
  audit(req.user.id, 'tontine.created', 'tontine', id, { name: data.name });
  res.status(201).json({ tontine: tontineWithCount(id) });
}));

adminRouter.patch('/tontines/:id', validate(updateTontineSchema), asyncHandler(async (req, res) => {
  const db = getDb();
  const current = db.prepare('SELECT * FROM tontines WHERE id = ?').get(req.params.id);
  if (!current) throw new HttpError(404, 'tontine-not-found', 'Tontine introuvable.');
  const data = req.validated;
  if (Object.keys(data).length === 0) throw new HttpError(400, 'empty-update', 'Aucune modification fournie.');

  const merged = {
    name: data.name ?? current.name,
    category: data.category ?? current.category,
    description: data.description ?? current.description,
    emoji: data.emoji ?? current.emoji,
    accent: data.accent ?? current.accent,
    total_amount: data.totalAmount ?? current.total_amount,
    installment_count: data.installmentCount ?? current.installment_count,
    frequency: data.frequency ?? current.frequency,
    start_date: data.startDate ?? current.start_date,
    deadline: data.deadline === undefined ? current.deadline : (data.deadline || null),
    status: data.status ?? current.status,
    slots: data.slots ?? current.slots,
  };
  if (merged.deadline && merged.deadline < merged.start_date) {
    throw new HttpError(400, 'invalid-deadline', 'La date limite doit être après la date de début.');
  }
  const slug = data.name && data.name !== current.name
    ? uniqueSlug(db, slugify(data.name), current.id)
    : current.slug;

  db.prepare(`
    UPDATE tontines SET
      slug = ?, name = ?, category = ?, description = ?, emoji = ?, accent = ?,
      total_amount = ?, installment_count = ?, frequency = ?, start_date = ?,
      deadline = ?, status = ?, slots = ?, updated_at = ?
    WHERE id = ?
  `).run(
    slug,
    merged.name,
    merged.category,
    merged.description,
    merged.emoji,
    merged.accent,
    merged.total_amount,
    merged.installment_count,
    merged.frequency,
    merged.start_date,
    merged.deadline,
    merged.status,
    merged.slots,
    isoNow(),
    current.id,
  );
  audit(req.user.id, 'tontine.updated', 'tontine', current.id, data);
  res.json({ tontine: tontineWithCount(current.id) });
}));
