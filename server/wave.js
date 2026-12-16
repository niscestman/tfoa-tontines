import crypto from 'node:crypto';
import { config } from './config.js';
import { safeEqualString } from './security.js';

export class WaveError extends Error {
  constructor(message, status = 502, code = 'wave-error') {
    super(message);
    this.name = 'WaveError';
    this.status = status;
    this.code = code;
  }
}

export function isWaveConfigured() {
  return Boolean(config.wave.apiKey);
}

function signedHeaders(rawBody) {
  const headers = {
    Authorization: `Bearer ${config.wave.apiKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (config.wave.signingSecret) {
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = crypto
      .createHmac('sha256', config.wave.signingSecret)
      .update(`${timestamp}${rawBody}`)
      .digest('hex');
    headers['Wave-Signature'] = `t=${timestamp},v1=${signature}`;
  }
  return headers;
}

async function request(path, options = {}) {
  if (!isWaveConfigured()) {
    throw new WaveError('Le paiement Wave n’est pas encore configuré.', 503, 'wave-not-configured');
  }
  const rawBody = options.body || '';
  let response;
  try {
    response = await fetch(`${config.wave.apiUrl}${path}`, {
      method: options.method || 'GET',
      headers: signedHeaders(rawBody),
      body: rawBody || undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    console.error('[Wave] Erreur réseau', error.message);
    throw new WaveError('Impossible de joindre Wave pour le moment. Réessayez dans un instant.', 502, 'wave-network');
  }

  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message = payload?.message || payload?.error?.message || 'Le service Wave a refusé la demande.';
    console.error('[Wave] Réponse API', response.status, payload?.code || payload?.error?.code || '');
    throw new WaveError(message, response.status >= 500 ? 502 : 422, payload?.code || 'wave-api-error');
  }
  return payload;
}

export async function createCheckout({ amount, clientReference, successUrl, errorUrl }) {
  const body = JSON.stringify({
    amount: String(amount),
    currency: 'XOF',
    client_reference: clientReference,
    success_url: successUrl,
    error_url: errorUrl,
  });
  return request('/v1/checkout/sessions', { method: 'POST', body });
}

export async function retrieveCheckout(sessionId) {
  return request(`/v1/checkout/sessions/${encodeURIComponent(sessionId)}`);
}

export function verifyWaveWebhook(rawBody, signatureHeader) {
  const secret = config.wave.webhookSecret;
  if (!secret) return false;
  if (typeof signatureHeader !== 'string' || !signatureHeader) return false;

  const parts = signatureHeader.split(',').map((part) => part.trim());
  const timestampPart = parts.find((part) => part.startsWith('t='));
  const timestamp = timestampPart?.slice(2);
  const signatures = parts
    .filter((part) => part.startsWith('v1='))
    .map((part) => part.slice(3));

  if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) return false;
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (age > 300) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}${rawBody}`)
    .digest('hex');

  return signatures.some((signature) => safeEqualString(signature, expected));
}
