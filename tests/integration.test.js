import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const dbPath = path.join(os.tmpdir(), `tfoa-test-${process.pid}-${Date.now()}.db`);
process.env.NODE_ENV = 'development';
process.env.PAYMENT_MODE = 'demo';
process.env.DATABASE_PATH = dbPath;
process.env.ADMIN_PHONE = '+22503858259';
process.env.ADMIN_PASSWORD = 'MotDePasseTest2026!';
process.env.SESSION_SECRET = 'test-secret-value-that-is-long-enough-for-tests-only';
process.env.APP_URL = 'http://localhost:3999';

const { createApp } = await import('../server/app.js');
const { initDb } = await import('../server/db.js');

let server;
let baseUrl;

class Session {
  constructor() {
    this.cookies = new Map();
    this.csrfToken = null;
    this.user = null;
  }

  store(response) {
    for (const cookie of response.headers.getSetCookie?.() || []) {
      const [pair] = cookie.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async request(method, route, body) {
    const headers = { Accept: 'application/json' };
    const cookie = this.cookieHeader();
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (!['GET', 'HEAD'].includes(method) && this.csrfToken) headers['X-CSRF-Token'] = this.csrfToken;

    const response = await fetch(`${baseUrl}${route}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    this.store(response);

    let payload = null;
    if (response.status !== 204) {
      const text = await response.text();
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
          payload = text;
        }
      }
    }
    if (payload && typeof payload === 'object' && payload.csrfToken) this.csrfToken = payload.csrfToken;
    if (payload && typeof payload === 'object' && payload.user) this.user = payload.user;
    return { status: response.status, payload, headers: response.headers };
  }
}

before(async () => {
  await initDb();
  const app = createApp();
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(`${dbPath}${suffix}`, { force: true });
    } catch {
      // ignore cleanup errors
    }
  }
});

test('santé et catalogue public', async () => {
  const session = new Session();
  const health = await session.request('GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.payload.ok, true);

  const tontines = await session.request('GET', '/api/tontines');
  assert.equal(tontines.status, 200);
  assert.ok(tontines.payload.tontines.length >= 4);
  const alimentaire = tontines.payload.tontines.find((item) => item.slug === 'tontine-alimentaire');
  assert.ok(alimentaire);
  assert.equal(alimentaire.totalAmount, 120000);
  assert.equal(alimentaire.installmentCount, 240);
  assert.equal(alimentaire.frequency, 'daily');
  const saintValentin = tontines.payload.tontines.find((item) => item.slug === 'tontine-speciale-saint-valentin');
  assert.ok(saintValentin);
  assert.equal(saintValentin.totalAmount, 35000);
  assert.equal(saintValentin.installmentCount, 70);
  assert.equal(saintValentin.frequency, 'daily');

  const config = await session.request('GET', '/api/config');
  assert.equal(config.payload.paymentMode, 'demo');
  assert.equal(config.payload.contact.whatsapp, '22503858259');
});

test('l’inscription exige des données valides', async () => {
  const session = new Session();
  const weak = await session.request('POST', '/api/auth/register', {
    fullName: 'A',
    phone: '123',
    password: 'court',
  });
  assert.equal(weak.status, 400);
  assert.equal(weak.payload.error.code, 'validation-error');
});

test('parcours complet : inscription, commande, paiement automatique', async () => {
  const client = new Session();
  const phone = `0709${String(Date.now()).slice(-6)}`;
  const register = await client.request('POST', '/api/auth/register', {
    fullName: 'Awa Koffi',
    phone,
    password: 'MotDePasse2026!',
  });
  assert.equal(register.status, 201);
  assert.equal(register.payload.user.role, 'client');
  assert.ok(register.payload.csrfToken);

  const tontines = await client.request('GET', '/api/tontines');
  const tontine = tontines.payload.tontines.find((item) => item.slug === 'tontine-crochet');
  assert.ok(tontine);

  const order = await client.request('POST', '/api/orders', { tontineId: tontine.id });
  assert.equal(order.status, 201);
  assert.equal(order.payload.order.status, 'active');
  assert.equal(order.payload.order.installmentCount, tontine.installmentCount);
  assert.equal(order.payload.order.installments.length, tontine.installmentCount);

  const duplicate = await client.request('POST', '/api/orders', { tontineId: tontine.id });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.payload.error.code, 'order-already-exists');

  const firstInstallment = order.payload.order.installments[0];
  const payment = await client.request(
    'POST',
    `/api/orders/${order.payload.order.id}/installments/${firstInstallment.id}/pay`,
    {},
  );
  assert.equal(payment.status, 201);
  assert.equal(payment.payload.mode, 'demo');
  assert.equal(payment.payload.payment.amount, firstInstallment.amount);
  assert.equal(payment.payload.payment.status, 'pending');

  const reference = payment.payload.payment.reference;
  const confirmed = await client.request('POST', `/api/payments/${reference}/demo-confirm`, {});
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.payload.payment.status, 'succeeded');
  assert.ok(confirmed.payload.payment.paidAt);

  const orders = await client.request('GET', '/api/me/orders');
  const updated = orders.payload.orders.find((item) => item.id === order.payload.order.id);
  assert.equal(updated.paidCount, 1);
  assert.equal(updated.installments[0].status, 'paid');
  assert.equal(updated.progress, Math.round((1 / tontine.installmentCount) * 100));

  const summary = await client.request('GET', '/api/me/summary');
  assert.equal(summary.payload.stats.activeCount, 1);
  assert.equal(summary.payload.stats.paidAmount, firstInstallment.amount);

  const payments = await client.request('GET', '/api/me/payments');
  assert.equal(payments.payload.payments.length, 1);
  assert.equal(payments.payload.payments[0].status, 'succeeded');
});

test('le CSRF est obligatoire pour les écritures', async () => {
  const client = new Session();
  const phone = `0708${String(Date.now()).slice(-6)}`;
  const register = await client.request('POST', '/api/auth/register', {
    fullName: 'Sans Jeton',
    phone,
    password: 'MotDePasse2026!',
  });
  assert.equal(register.status, 201);

  const tontines = await client.request('GET', '/api/tontines');
  const tontine = tontines.payload.tontines[0];
  const saved = client.csrfToken;
  client.csrfToken = null;
  const blocked = await client.request('POST', '/api/orders', { tontineId: tontine.id });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.payload.error.code, 'csrf-invalid');
  client.csrfToken = saved;
});

test('une cliente ne peut pas accéder à l’administration', async () => {
  const client = new Session();
  const phone = `0707${String(Date.now()).slice(-6)}`;
  await client.request('POST', '/api/auth/register', {
    fullName: 'Cliente Simple',
    phone,
    password: 'MotDePasse2026!',
  });
  const admin = await client.request('GET', '/api/admin/overview');
  assert.equal(admin.status, 403);
  assert.equal(admin.payload.error.code, 'forbidden');
});

test('administration : connexion, encaissement espèces et vue d’ensemble', async () => {
  const admin = new Session();
  const login = await admin.request('POST', '/api/auth/login', {
    phone: '+22503858259',
    password: 'MotDePasseTest2026!',
  });
  assert.equal(login.status, 200, JSON.stringify(login.payload));
  assert.equal(login.payload.user.role, 'admin');

  const orders = await admin.request('GET', '/api/admin/orders');
  assert.equal(orders.status, 200);
  assert.ok(orders.payload.orders.length >= 1);
  const order = orders.payload.orders[0];
  const pendingInstallment = order.installments.find((item) => item.status !== 'paid');
  assert.ok(pendingInstallment);

  const cash = await admin.request(
    'POST',
    `/api/admin/orders/${order.id}/installments/${pendingInstallment.id}/cash`,
    {},
  );
  assert.equal(cash.status, 201);
  assert.equal(cash.payload.payment.status, 'succeeded');
  const marked = cash.payload.order.installments.find((item) => item.id === pendingInstallment.id);
  assert.equal(marked.status, 'paid');

  const overview = await admin.request('GET', '/api/admin/overview');
  assert.equal(overview.status, 200);
  assert.ok(overview.payload.counts.clients >= 1);
  assert.ok(overview.payload.money.collectedTotal >= pendingInstallment.amount);

  const tontines = await admin.request('GET', '/api/admin/tontines');
  assert.equal(tontines.status, 200);
  assert.ok(tontines.payload.tontines.length >= 4);

  const created = await admin.request('POST', '/api/admin/tontines', {
    name: 'Tontine Test Atelier',
    category: 'Test',
    description: 'Un lot créé pendant les tests automatisés.',
    emoji: '🧪',
    accent: '#0b4f3a',
    totalAmount: 30000,
    installmentCount: 3,
    frequency: 'monthly',
    startDate: new Date().toISOString().slice(0, 10),
    deadline: null,
    status: 'open',
    slots: 5,
  });
  assert.equal(created.status, 201);
  assert.equal(created.payload.tontine.slug, 'tontine-test-atelier');

  const updated = await admin.request('PATCH', `/api/admin/tontines/${created.payload.tontine.id}`, {
    status: 'closed',
    slots: 8,
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.payload.tontine.status, 'closed');
  assert.equal(updated.payload.tontine.slots, 8);
});

test('tontine quotidienne : grille calendrier, kit et encaissement', async () => {
  const admin = new Session();
  const login = await admin.request('POST', '/api/auth/login', {
    phone: '+22503858259',
    password: 'MotDePasseTest2026!',
  });
  assert.equal(login.status, 200);

  const day = 86400000;
  const startDate = new Date(Date.now() - 2 * day).toISOString().slice(0, 10);
  const deadline = new Date(Date.now() + 2 * day).toISOString().slice(0, 10);
  const created = await admin.request('POST', '/api/admin/tontines', {
    name: 'Tontine Spéciale Saint-Valentin',
    category: 'Saint-Valentin',
    description: 'Une cotisation chaque jour, une case barrée sur la fiche.',
    emoji: '💝',
    accent: '#c94a45',
    totalAmount: 2500,
    installmentCount: 5,
    frequency: 'daily',
    startDate,
    deadline,
    status: 'open',
    slots: 10,
  });
  assert.equal(created.status, 201, JSON.stringify(created.payload));
  const tontineId = created.payload.tontine.id;
  assert.equal(created.payload.tontine.frequency, 'daily');

  const client = new Session();
  const phone = `0706${String(Date.now()).slice(-6)}`;
  const register = await client.request('POST', '/api/auth/register', {
    fullName: 'Awa Valentine',
    phone,
    password: 'MotDePasse2026!',
  });
  assert.equal(register.status, 201);

  const order = await client.request('POST', '/api/orders', { tontineId, kit: 'Femme' });
  assert.equal(order.status, 201, JSON.stringify(order.payload));
  const createdOrder = order.payload.order;
  assert.equal(createdOrder.kit, 'Femme');
  assert.equal(createdOrder.installments.length, 5);
  assert.equal(createdOrder.installments[0].dueDate, startDate);
  const lastDue = new Date(`${createdOrder.installments[4].dueDate}T00:00:00Z`).getTime();
  assert.equal(lastDue - new Date(`${startDate}T00:00:00Z`).getTime(), 4 * day);

  const first = createdOrder.installments[0];
  const cash = await admin.request('POST', `/api/admin/orders/${createdOrder.id}/installments/${first.id}/cash`, {});
  assert.equal(cash.status, 201, JSON.stringify(cash.payload));
  assert.equal(cash.payload.order.installments[0].status, 'paid');
  assert.equal(cash.payload.order.kit, 'Femme');

  const kitUpdate = await admin.request('PATCH', `/api/admin/orders/${createdOrder.id}/kit`, { kit: 'Homme' });
  assert.equal(kitUpdate.status, 200, JSON.stringify(kitUpdate.payload));
  assert.equal(kitUpdate.payload.order.kit, 'Homme');

  const publicTontines = await client.request('GET', '/api/tontines');
  const found = publicTontines.payload.tontines.find((item) => item.id === tontineId);
  assert.ok(found);
  assert.equal(found.frequency, 'daily');
});

test('les pages publiques et la PWA sont servies', async () => {
  const session = new Session();
  for (const route of ['/', '/espace', '/commander', '/admin', '/paiement', '/manifest.webmanifest', '/sw.js', '/assets/icon-192.png']) {
    const response = await fetch(`${baseUrl}${route}`);
    assert.equal(response.status, 200, `route ${route}`);
    await response.arrayBuffer();
  }
  const missing = await fetch(`${baseUrl}/page-inexistante`);
  assert.equal(missing.status, 404);
  await missing.arrayBuffer();
});
