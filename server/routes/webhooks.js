import { Router } from 'express';
import { config } from '../config.js';
import { audit, getDb } from '../db.js';
import { asyncHandler } from '../http.js';
import { isoNow, sha256 } from '../security.js';
import { markPaymentSucceeded } from '../services.js';
import { verifyWaveWebhook } from '../wave.js';

export const webhookRouter = Router();

webhookRouter.post('/wave', asyncHandler(async (req, res) => {
  if (!config.wave.webhookSecret) {
    return res.status(503).json({ error: { code: 'webhook-not-configured', message: 'Webhook non configuré.' } });
  }
  const rawBody = req.rawBody ? req.rawBody.toString('utf8') : '';
  const signature = req.get('wave-signature');
  if (!verifyWaveWebhook(rawBody, signature)) {
    return res.status(401).json({ error: { code: 'invalid-signature', message: 'Signature invalide.' } });
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return res.status(400).json({ error: { code: 'invalid-json', message: 'Corps JSON invalide.' } });
  }

  const eventId = String(event.id || `EVT-${sha256(rawBody).slice(0, 32)}`);
  const db = getDb();
  const existing = db.prepare('SELECT * FROM webhook_events WHERE id = ?').get(eventId);
  if (existing?.processed_at) return res.json({ received: true, duplicate: true });
  if (!existing) {
    db.prepare(`
      INSERT INTO webhook_events (id, type, received_at) VALUES (?, ?, ?)
    `).run(eventId, String(event.type || 'unknown'), isoNow());
  }

  try {
    const data = event.data || {};
    let payment = null;
    if (data.client_reference) {
      payment = db.prepare('SELECT * FROM payments WHERE reference = ?').get(String(data.client_reference));
    }
    if (!payment && data.id) {
      payment = db.prepare('SELECT * FROM payments WHERE provider_session_id = ?').get(String(data.id));
    }

    if (!payment) {
      db.prepare('UPDATE webhook_events SET processed_at = ?, note = ? WHERE id = ?')
        .run(isoNow(), 'Paiement local introuvable', eventId);
      return res.json({ received: true });
    }

    if (event.type === 'checkout.session.completed') {
      const amountMatches = Number(data.amount) === payment.amount;
      const currencyMatches = !data.currency || data.currency === payment.currency;
      if (!amountMatches || !currencyMatches) {
        db.prepare('UPDATE webhook_events SET processed_at = ?, note = ? WHERE id = ?')
          .run(isoNow(), 'Montant ou devise non concordant', eventId);
        audit(null, 'payment.webhook.mismatch', 'payment', payment.id, {
          receivedAmount: data.amount,
          expectedAmount: payment.amount,
          receivedCurrency: data.currency,
        });
        return res.json({ received: true });
      }
      if (data.payment_status === 'succeeded' && data.checkout_status === 'complete') {
        markPaymentSucceeded(payment.id, {
          transactionId: data.transaction_id || null,
          paidAt: data.when_completed || isoNow(),
          note: 'Webhook Wave',
        });
      }
    } else if (event.type === 'checkout.session.payment_failed' && payment.status === 'pending') {
      db.prepare("UPDATE payments SET status = 'failed', updated_at = ? WHERE id = ?").run(isoNow(), payment.id);
    }

    db.prepare('UPDATE webhook_events SET processed_at = ?, note = ? WHERE id = ?')
      .run(isoNow(), event.type || null, eventId);
    return res.json({ received: true });
  } catch (error) {
    if (error.code === 'installment-already-paid') {
      db.prepare('UPDATE webhook_events SET processed_at = ?, note = ? WHERE id = ?')
        .run(isoNow(), 'Échéance déjà réglée', eventId);
      return res.json({ received: true, duplicate: true });
    }
    console.error('[Webhook Wave] Erreur de traitement', error);
    db.prepare('UPDATE webhook_events SET note = ? WHERE id = ?').run('Erreur de traitement', eventId);
    return res.status(500).json({ error: { code: 'processing-error', message: 'Erreur de traitement.' } });
  }
}));
