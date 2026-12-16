import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { getDb } from '../db.js';
import { asyncHandler, HttpError, validate } from '../http.js';
import { clearSessionCookie, requireAuth, requireCsrf } from '../auth.js';
import { rateLimit } from 'express-rate-limit';
import {
  createOrder,
  createPaymentForInstallment,
  getOrder,
  getPayment,
  listUserOrders,
  mapPayment,
  markPaymentSucceeded,
  syncWavePayment,
} from '../services.js';

const paymentLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 40,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'payment-rate-limited', message: 'Trop de tentatives de paiement. Réessayez plus tard.' } },
});

export const clientRouter = Router();

clientRouter.use(requireAuth);
clientRouter.use(requireCsrf);
clientRouter.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

clientRouter.get('/me/orders', asyncHandler(async (req, res) => {
  res.json({ orders: listUserOrders(req.user.id) });
}));

const orderSchema = z.object({
  tontineId: z.string().min(3).max(80),
  kit: z.string().trim().max(40).optional(),
});

clientRouter.post('/orders', validate(orderSchema), asyncHandler(async (req, res) => {
  const orderId = createOrder(req.user.id, req.validated.tontineId, req.validated.kit || null);
  res.status(201).json({ order: getOrder(orderId, { userId: req.user.id }) });
}));

clientRouter.get('/orders/:id', asyncHandler(async (req, res) => {
  const order = getOrder(req.params.id, { userId: req.user.id });
  if (!order) throw new HttpError(404, 'order-not-found', 'Commande introuvable.');
  res.json({ order });
}));

clientRouter.post('/orders/:id/installments/:installmentId/pay', paymentLimiter, asyncHandler(async (req, res) => {
  const order = getOrder(req.params.id, { userId: req.user.id });
  if (!order) throw new HttpError(404, 'order-not-found', 'Commande introuvable.');
  const installment = order.installments.find((item) => item.id === req.params.installmentId);
  if (!installment) throw new HttpError(404, 'installment-not-found', 'Échéance introuvable.');

  const result = await createPaymentForInstallment({
    order,
    installment,
    userId: req.user.id,
  });
  res.status(201).json({
    payment: mapPayment(result.payment),
    mode: config.paymentMode,
  });
}));

clientRouter.get('/payments/:reference', asyncHandler(async (req, res) => {
  const payment = getPayment(req.params.reference, { userId: req.user.id });
  if (!payment) throw new HttpError(404, 'payment-not-found', 'Paiement introuvable.');
  res.json({ payment });
}));

clientRouter.post('/payments/:reference/sync', asyncHandler(async (req, res) => {
  const payment = getPayment(req.params.reference, { userId: req.user.id });
  if (!payment) throw new HttpError(404, 'payment-not-found', 'Paiement introuvable.');
  await syncWavePayment(req.params.reference, { userId: req.user.id, isAdmin: false });
  res.json({ payment: getPayment(req.params.reference, { userId: req.user.id }) });
}));

clientRouter.post('/payments/:reference/demo-confirm', asyncHandler(async (req, res) => {
  if (!config.demoPayments) {
    throw new HttpError(404, 'not-found', 'Ressource introuvable.');
  }
  const payment = getPayment(req.params.reference, { userId: req.user.id });
  if (!payment) throw new HttpError(404, 'payment-not-found', 'Paiement introuvable.');
  if (payment.provider !== 'demo') {
    throw new HttpError(400, 'not-demo-payment', 'Ce paiement ne peut pas être confirmé manuellement.');
  }
  if (payment.status === 'pending') {
    const row = getDb().prepare('SELECT id FROM payments WHERE reference = ?').get(req.params.reference);
    markPaymentSucceeded(row.id, { transactionId: `DEMO-${Date.now()}`, note: 'Paiement de démonstration' });
  }
  res.json({ payment: getPayment(req.params.reference, { userId: req.user.id }) });
}));

clientRouter.get('/me/summary', asyncHandler(async (req, res) => {
  const orders = listUserOrders(req.user.id);
  const active = orders.filter((order) => order.status === 'active');
  const paidAmount = orders.reduce((sum, order) => sum + order.paidAmount, 0);
  const remainingAmount = active.reduce((sum, order) => sum + order.remainingAmount, 0);
  const nextDates = active.map((order) => order.nextDueDate).filter(Boolean).sort();
  res.json({
    stats: {
      activeCount: active.length,
      completedCount: orders.filter((order) => order.status === 'completed').length,
      paidAmount,
      remainingAmount,
      nextDueDate: nextDates[0] || null,
    },
  });
}));

clientRouter.get('/me/profile', asyncHandler(async (req, res) => {
  const orders = listUserOrders(req.user.id);
  res.json({
    user: req.user,
    stats: {
      orders: orders.length,
      paidAmount: orders.reduce((sum, order) => sum + order.paidAmount, 0),
    },
  });
}));

clientRouter.post('/me/logout', asyncHandler(async (req, res) => {
  getDb().prepare('DELETE FROM sessions WHERE id = ?').run(req.session.id);
  clearSessionCookie(res);
  res.status(204).end();
}));

clientRouter.get('/me/payments', asyncHandler(async (req, res) => {
  const rows = getDb().prepare(`
    SELECT p.*, o.reference AS order_reference, t.name AS tontine_name
    FROM payments p
    JOIN orders o ON o.id = p.order_id
    JOIN tontines t ON t.id = o.tontine_id
    WHERE p.user_id = ?
    ORDER BY p.created_at DESC
    LIMIT 50
  `).all(req.user.id);
  res.json({
    payments: rows.map((row) => ({
      ...mapPayment(row),
      orderReference: row.order_reference,
      tontineName: row.tontine_name,
    })),
  });
}));
