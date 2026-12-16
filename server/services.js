import { config } from './config.js';
import { audit, getDb } from './db.js';
import { HttpError } from './http.js';
import { createCheckout, retrieveCheckout, WaveError } from './wave.js';
import {
  addDays,
  addMonths,
  isoDate,
  isoNow,
  newId,
  reference,
} from './security.js';

export function mapTontine(row) {
  if (!row) return null;
  const activeOrders = row.active_orders ?? undefined;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    description: row.description,
    emoji: row.emoji,
    accent: row.accent,
    totalAmount: row.total_amount,
    installmentCount: row.installment_count,
    frequency: row.frequency,
    startDate: row.start_date,
    deadline: row.deadline,
    status: row.status,
    slots: row.slots,
    activeOrders,
    remainingSlots: activeOrders === undefined ? undefined : Math.max(0, row.slots - activeOrders),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapPayment(row) {
  if (!row) return null;
  return {
    reference: row.reference,
    amount: row.amount,
    currency: row.currency,
    provider: row.provider,
    status: row.status,
    launchUrl: row.launch_url,
    transactionId: row.provider_transaction_id,
    createdAt: row.created_at,
    paidAt: row.paid_at,
  };
}

function scheduleFor(tontine, totalAmount, count) {
  const today = new Date(`${isoDate()}T00:00:00Z`);
  let cursor = new Date(`${tontine.start_date}T00:00:00Z`);
  if (Number.isNaN(cursor.getTime())) cursor = today;
  const step = (date) => (tontine.frequency === 'daily'
    ? addDays(date, 1)
    : tontine.frequency === 'monthly'
      ? addMonths(date, 1)
      : addDays(date, 7));
  if (tontine.frequency !== 'daily' && cursor <= today) cursor = step(today);

  const base = Math.floor(totalAmount / count);
  const installments = [];
  for (let index = 0; index < count; index += 1) {
    const amount = index === count - 1 ? totalAmount - base * (count - 1) : base;
    installments.push({
      number: index + 1,
      dueDate: isoDate(cursor),
      amount,
    });
    cursor = step(cursor);
  }
  return installments;
}

export function createOrder(userId, tontineId, kit = null) {
  const db = getDb();
  const create = db.transaction(() => {
    const tontine = db.prepare('SELECT * FROM tontines WHERE id = ?').get(tontineId);
    if (!tontine) {
      throw new HttpError(404, 'tontine-not-found', 'Cette tontine est introuvable.');
    }
    if (tontine.status !== 'open') {
      throw new HttpError(409, 'tontine-closed', 'Cette tontine n’accepte plus de nouvelles commandes.');
    }

    const existing = db.prepare(`
      SELECT id FROM orders WHERE user_id = ? AND tontine_id = ? AND status = 'active' LIMIT 1
    `).get(userId, tontineId);
    if (existing) {
      throw new HttpError(409, 'order-already-exists', 'Vous avez déjà une tontine active pour ce lot.');
    }

    const activeCount = db.prepare(`
      SELECT COUNT(*) AS count FROM orders WHERE tontine_id = ? AND status = 'active'
    `).get(tontineId).count;
    if (activeCount >= tontine.slots) {
      throw new HttpError(409, 'tontine-full', 'Ce lot est complet pour le moment.');
    }

    let orderReference = reference('TFOA-CMD', 4);
    while (db.prepare('SELECT 1 FROM orders WHERE reference = ?').get(orderReference)) {
      orderReference = reference('TFOA-CMD', 4);
    }

    const orderId = newId('ord_');
    const now = isoNow();
    const count = tontine.installment_count;
    const base = Math.floor(tontine.total_amount / count);
    const normalizedKit = String(kit || '').trim().slice(0, 40) || null;
    db.prepare(`
      INSERT INTO orders (
        id, reference, user_id, tontine_id, total_amount, installment_amount,
        installment_count, status, kit, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
    `).run(orderId, orderReference, userId, tontineId, tontine.total_amount, base, count, normalizedKit, now);

    const installments = scheduleFor(tontine, tontine.total_amount, count);
    const insert = db.prepare(`
      INSERT INTO installments (id, order_id, number, due_date, amount, status)
      VALUES (?, ?, ?, ?, ?, 'pending')
    `);
    for (const installment of installments) {
      insert.run(newId('ins_'), orderId, installment.number, installment.dueDate, installment.amount);
    }

    audit(userId, 'order.created', 'order', orderId, { tontineId, reference: orderReference, kit: normalizedKit });
    return orderId;
  });
  return create();
}

function installmentRows(orderId) {
  const db = getDb();
  return db.prepare(`
    SELECT i.*, p.reference AS payment_reference, p.provider AS payment_provider,
           p.status AS payment_status, p.paid_at AS payment_paid_at
    FROM installments i
    LEFT JOIN payments p ON p.id = i.payment_id
    WHERE i.order_id = ?
    ORDER BY i.number ASC
  `).all(orderId);
}

export function getOrder(orderId, { userId, isAdmin = false } = {}) {
  const db = getDb();
  const row = db.prepare(`
    SELECT o.*, t.name AS tontine_name, t.slug AS tontine_slug, t.emoji AS tontine_emoji,
           t.accent AS tontine_accent, t.frequency AS tontine_frequency,
           u.full_name AS client_name, u.phone AS client_phone
    FROM orders o
    JOIN tontines t ON t.id = o.tontine_id
    JOIN users u ON u.id = o.user_id
    WHERE o.id = ?
  `).get(orderId);
  if (!row) return null;
  if (!isAdmin && row.user_id !== userId) return null;

  const installments = installmentRows(orderId).map((item) => {
    const pending = item.status !== 'paid';
    const late = pending && item.due_date < isoDate();
    return {
      id: item.id,
      number: item.number,
      dueDate: item.due_date,
      amount: item.amount,
      status: item.status,
      late,
      paidAt: item.paid_at,
      paymentReference: item.payment_reference,
      paymentProvider: item.payment_provider,
    };
  });
  const paid = installments.filter((item) => item.status === 'paid');
  const next = installments.find((item) => item.status !== 'paid') || null;

  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    kit: row.kit || null,
    totalAmount: row.total_amount,
    installmentAmount: row.installment_amount,
    installmentCount: row.installment_count,
    paidCount: paid.length,
    paidAmount: paid.reduce((sum, item) => sum + item.amount, 0),
    remainingAmount: installments.reduce((sum, item) => sum + (item.status === 'paid' ? 0 : item.amount), 0),
    progress: Math.round((paid.length / row.installment_count) * 100),
    createdAt: row.created_at,
    completedAt: row.completed_at,
    nextDueDate: next?.dueDate || null,
    tontine: {
      id: row.tontine_id,
      name: row.tontine_name,
      slug: row.tontine_slug,
      emoji: row.tontine_emoji,
      accent: row.tontine_accent,
      frequency: row.tontine_frequency,
    },
    client: {
      id: row.user_id,
      name: row.client_name,
      phone: row.client_phone,
    },
    installments,
  };
}

export function listUserOrders(userId) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC
  `).all(userId);
  return rows.map((row) => getOrder(row.id, { userId }));
}

export function markPaymentSucceeded(paymentId, { transactionId = null, paidAt = isoNow(), note = null } = {}) {
  const db = getDb();
  const transaction = db.transaction(() => {
    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    if (!payment) {
      throw new HttpError(404, 'payment-not-found', 'Paiement introuvable.');
    }
    if (payment.status === 'succeeded') return payment;

    const installment = db.prepare('SELECT * FROM installments WHERE id = ?').get(payment.installment_id);
    if (!installment) {
      throw new HttpError(404, 'installment-not-found', 'Échéance introuvable.');
    }
    if (installment.status === 'paid' && installment.payment_id !== payment.id) {
      throw new HttpError(409, 'installment-already-paid', 'Cette échéance a déjà été réglée.');
    }

    const now = paidAt;
    db.prepare(`
      UPDATE payments SET status = 'succeeded', provider_transaction_id = COALESCE(?, provider_transaction_id),
        paid_at = ?, updated_at = ? WHERE id = ?
    `).run(transactionId, now, now, payment.id);
    db.prepare(`
      UPDATE installments SET status = 'paid', paid_at = ?, payment_id = ? WHERE id = ?
    `).run(now, payment.id, installment.id);

    const remaining = db.prepare(`
      SELECT COUNT(*) AS count FROM installments WHERE order_id = ? AND status != 'paid'
    `).get(payment.order_id).count;
    if (remaining === 0) {
      db.prepare(`UPDATE orders SET status = 'completed', completed_at = ? WHERE id = ?`).run(now, payment.order_id);
    }

    audit(payment.user_id, 'payment.succeeded', 'payment', payment.id, {
      orderId: payment.order_id,
      installmentId: payment.installment_id,
      provider: payment.provider,
      amount: payment.amount,
      note,
    });
    return db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id);
  });
  return transaction();
}

export function createCashPayment(orderId, installmentId, adminId) {
  const db = getDb();
  const transaction = db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order) {
      throw new HttpError(404, 'order-not-found', 'Commande introuvable.');
    }
    if (order.status !== 'active') {
      throw new HttpError(409, 'order-not-active', 'Cette commande n’est plus active.');
    }
    const installment = db.prepare('SELECT * FROM installments WHERE id = ? AND order_id = ?').get(installmentId, orderId);
    if (!installment) {
      throw new HttpError(404, 'installment-not-found', 'Échéance introuvable.');
    }
    if (installment.status === 'paid') {
      throw new HttpError(409, 'installment-already-paid', 'Cette échéance est déjà réglée.');
    }

    let paymentReference = reference('TFOA-CSH', 4);
    while (db.prepare('SELECT 1 FROM payments WHERE reference = ?').get(paymentReference)) {
      paymentReference = reference('TFOA-CSH', 4);
    }
    const now = isoNow();
    const paymentId = newId('pay_');
    db.prepare(`
      INSERT INTO payments (
        id, reference, order_id, installment_id, user_id, amount, currency,
        provider, status, created_at, updated_at, paid_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'XOF', 'cash', 'succeeded', ?, ?, ?)
    `).run(paymentId, paymentReference, orderId, installmentId, order.user_id, installment.amount, now, now, now);
    db.prepare(`
      UPDATE installments SET status = 'paid', paid_at = ?, payment_id = ? WHERE id = ?
    `).run(now, paymentId, installmentId);

    const remaining = db.prepare(`
      SELECT COUNT(*) AS count FROM installments WHERE order_id = ? AND status != 'paid'
    `).get(orderId).count;
    if (remaining === 0) {
      db.prepare(`UPDATE orders SET status = 'completed', completed_at = ? WHERE id = ?`).run(now, orderId);
    }
    audit(adminId, 'payment.cash', 'payment', paymentId, {
      orderId,
      installmentId,
      amount: installment.amount,
    });
    return db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  });
  return transaction();
}

export async function createPaymentForInstallment({ order, installment, userId }) {
  const db = getDb();
  if (order.status !== 'active') {
    throw new HttpError(409, 'order-not-active', 'Cette commande n’est plus active.');
  }
  if (installment.status === 'paid') {
    throw new HttpError(409, 'installment-already-paid', 'Cette échéance est déjà réglée.');
  }

  const existing = db.prepare(`
    SELECT * FROM payments
    WHERE installment_id = ? AND status = 'pending'
    ORDER BY created_at DESC LIMIT 1
  `).get(installment.id);
  if (existing && Date.now() - Date.parse(existing.created_at) < 30 * 60 * 1000) {
    return { payment: existing, reused: true };
  }
  if (existing) {
    db.prepare("UPDATE payments SET status = 'expired', updated_at = ? WHERE id = ?").run(isoNow(), existing.id);
  }

  let paymentReference = reference('TFOA-PAY', 4);
  while (db.prepare('SELECT 1 FROM payments WHERE reference = ?').get(paymentReference)) {
    paymentReference = reference('TFOA-PAY', 4);
  }

  if (config.paymentMode === 'demo') {
    const now = isoNow();
    const paymentId = newId('pay_');
    db.prepare(`
      INSERT INTO payments (
        id, reference, order_id, installment_id, user_id, amount, currency,
        provider, status, launch_url, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'XOF', 'demo', 'pending', ?, ?, ?)
    `).run(
      paymentId,
      paymentReference,
      order.id,
      installment.id,
      userId,
      installment.amount,
      `/paiement?ref=${encodeURIComponent(paymentReference)}&demo=1`,
      now,
      now,
    );
    return { payment: db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId), reused: false };
  }

  if (!config.wave.apiKey) {
    throw new WaveError('Le paiement Wave n’est pas encore configuré. Contactez T.FOA.', 503, 'wave-not-configured');
  }

  const successUrl = `${config.appUrl}/paiement?ref=${encodeURIComponent(paymentReference)}`;
  const checkout = await createCheckout({
    amount: installment.amount,
    clientReference: paymentReference,
    successUrl,
    errorUrl: `${successUrl}&error=1`,
  });

  const now = isoNow();
  const paymentId = newId('pay_');
  db.prepare(`
    INSERT INTO payments (
      id, reference, order_id, installment_id, user_id, amount, currency,
      provider, status, provider_session_id, launch_url, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'XOF', 'wave', 'pending', ?, ?, ?, ?)
  `).run(
    paymentId,
    paymentReference,
    order.id,
    installment.id,
    userId,
    installment.amount,
    checkout.id,
    checkout.wave_launch_url,
    now,
    now,
  );
  return { payment: db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId), reused: false };
}

export function getPayment(referenceValue, { userId, isAdmin = false } = {}) {
  const db = getDb();
  const row = db.prepare(`
    SELECT p.*, o.reference AS order_reference, o.user_id AS order_user_id,
           i.number AS installment_number, i.due_date AS installment_due_date,
           t.name AS tontine_name, t.emoji AS tontine_emoji
    FROM payments p
    JOIN orders o ON o.id = p.order_id
    JOIN installments i ON i.id = p.installment_id
    JOIN tontines t ON t.id = o.tontine_id
    WHERE p.reference = ?
  `).get(referenceValue);
  if (!row) return null;
  if (!isAdmin && row.user_id !== userId) return null;
  return {
    reference: row.reference,
    orderReference: row.order_reference,
    installmentNumber: row.installment_number,
    installmentDueDate: row.installment_due_date,
    tontineName: row.tontine_name,
    tontineEmoji: row.tontine_emoji,
    amount: row.amount,
    currency: row.currency,
    provider: row.provider,
    status: row.status,
    launchUrl: row.launch_url,
    transactionId: row.provider_transaction_id,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    demo: config.paymentMode === 'demo',
  };
}

export async function syncWavePayment(paymentReference, actor) {
  const db = getDb();
  const payment = db.prepare('SELECT * FROM payments WHERE reference = ?').get(paymentReference);
  if (!payment) return null;
  if (actor.isAdmin || payment.user_id === actor.userId) {
    if (payment.status === 'succeeded') return payment;
    if (payment.provider !== 'wave' || !payment.provider_session_id) return payment;

    const session = await retrieveCheckout(payment.provider_session_id);
    if (session?.client_reference && session.client_reference !== payment.reference) {
      throw new WaveError('La référence du paiement ne correspond pas.', 409, 'payment-reference-mismatch');
    }
    if (Number(session.amount) !== payment.amount || session.currency !== 'XOF') {
      throw new WaveError('Le montant confirmé par Wave ne correspond pas.', 409, 'payment-amount-mismatch');
    }
    if (session.payment_status === 'succeeded' && session.checkout_status === 'complete') {
      return markPaymentSucceeded(payment.id, {
        transactionId: session.transaction_id,
        paidAt: session.when_completed || isoNow(),
        note: 'Synchronisation Wave',
      });
    }
    if (session.checkout_status === 'expired') {
      db.prepare("UPDATE payments SET status = 'expired', updated_at = ? WHERE id = ?").run(isoNow(), payment.id);
    } else if (session.payment_status === 'cancelled' || session.payment_status === 'failed') {
      db.prepare("UPDATE payments SET status = 'failed', updated_at = ? WHERE id = ?").run(isoNow(), payment.id);
    }
    return db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id);
  }
  return null;
}
