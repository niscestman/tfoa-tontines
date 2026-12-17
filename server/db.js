import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from './config.js';
import { hashPasswordSync, newId, normalizePhone } from './security.js';

let database;

const schema = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL DEFAULT 'client' CHECK (role IN ('client', 'admin')),
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tontines (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '🧺',
  accent TEXT NOT NULL DEFAULT '#0b4f3a',
  total_amount INTEGER NOT NULL CHECK (total_amount > 0),
  installment_count INTEGER NOT NULL CHECK (installment_count >= 2),
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly')),
  start_date TEXT NOT NULL,
  deadline TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'archived')),
  slots INTEGER NOT NULL DEFAULT 20 CHECK (slots > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id),
  tontine_id TEXT NOT NULL REFERENCES tontines(id),
  total_amount INTEGER NOT NULL,
  installment_amount INTEGER NOT NULL,
  installment_count INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
  kit TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS installments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
  paid_at TEXT,
  payment_id TEXT,
  UNIQUE(order_id, number)
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  order_id TEXT NOT NULL REFERENCES orders(id),
  installment_id TEXT NOT NULL REFERENCES installments(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'XOF',
  provider TEXT NOT NULL CHECK (provider IN ('wave', 'cash', 'demo')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'expired')),
  provider_session_id TEXT,
  provider_transaction_id TEXT,
  launch_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  paid_at TEXT
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_tontine ON orders(tontine_id);
CREATE INDEX IF NOT EXISTS idx_installments_order ON installments(order_id, number);
CREATE INDEX IF NOT EXISTS idx_installments_due ON installments(status, due_date);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_pending ON payments(installment_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_one_success ON payments(installment_id) WHERE status = 'succeeded';
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
`;

function migrateDb(db) {
  const tontinesSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tontines'").get()?.sql || '';
  if (tontinesSql && !tontinesSql.includes("'daily'")) {
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE tontines_migrated (
          id TEXT PRIMARY KEY,
          slug TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          category TEXT NOT NULL,
          description TEXT NOT NULL,
          emoji TEXT NOT NULL DEFAULT '🧺',
          accent TEXT NOT NULL DEFAULT '#0b4f3a',
          total_amount INTEGER NOT NULL CHECK (total_amount > 0),
          installment_count INTEGER NOT NULL CHECK (installment_count >= 2),
          frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly')),
          start_date TEXT NOT NULL,
          deadline TEXT,
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'archived')),
          slots INTEGER NOT NULL DEFAULT 20 CHECK (slots > 0),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO tontines_migrated (
          id, slug, name, category, description, emoji, accent, total_amount,
          installment_count, frequency, start_date, deadline, status, slots, created_at, updated_at
        )
        SELECT id, slug, name, category, description, emoji, accent, total_amount,
          installment_count, frequency, start_date, deadline, status, slots, created_at, updated_at
        FROM tontines;
        DROP TABLE tontines;
        ALTER TABLE tontines_migrated RENAME TO tontines;
      `);
    })();
    db.pragma('foreign_keys = ON');
  }

  const orderColumns = db.prepare('PRAGMA table_info(orders)').all().map((column) => column.name);
  if (!orderColumns.includes('kit')) {
    db.exec('ALTER TABLE orders ADD COLUMN kit TEXT');
  }
}

function addDaysIso(startIso, days) {
  const date = new Date(`${startIso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function seedTontines(db) {
  const count = db.prepare('SELECT COUNT(*) AS count FROM tontines').get().count;
  if (count > 0) return;

  const now = new Date().toISOString();
  const start = '2026-12-01';
  const insert = db.prepare(`
    INSERT INTO tontines (
      id, slug, name, category, description, emoji, accent, total_amount,
      installment_count, frequency, start_date, deadline, status, slots, created_at, updated_at
    ) VALUES (
      @id, @slug, @name, @category, @description, @emoji, @accent, @total_amount,
      @installment_count, @frequency, @start_date, @deadline, 'open', @slots, @created_at, @updated_at
    )
  `);

  const lots = [
    {
      id: newId('ton_'),
      slug: 'tontine-alimentaire',
      name: 'Tontine Alimentaire',
      category: 'Le panier de la famille',
      description: 'Riz, huile, poulet, œufs, tomates et produits du quotidien. Le nécessaire pour bien nourrir la maison, payé petit à petit.',
      emoji: '🧺',
      accent: '#0b4f3a',
      total_amount: 120000,
      installment_count: 240,
      frequency: 'daily',
      start_date: start,
      slots: 40,
    },
    {
      id: newId('ton_'),
      slug: 'tontine-electromenagers',
      name: 'Tontine Électroménagers',
      category: 'Confort à la maison',
      description: 'Réfrigérateur, ventilateur, blender ou fer à repasser : équipez votre maison sans tout payer d’un coup.',
      emoji: '❄️',
      accent: '#1b5e8c',
      total_amount: 250000,
      installment_count: 500,
      frequency: 'daily',
      start_date: start,
      slots: 20,
    },
    {
      id: newId('ton_'),
      slug: 'tontine-speciale-fetes',
      name: 'Tontine Spéciale Fêtes',
      category: 'Décembre sans stress',
      description: 'Poulet, riz, sucreries et boissons pour recevoir la famille. Préparez les fêtes dès maintenant, sereinement.',
      emoji: '🍗',
      accent: '#c26a2e',
      total_amount: 35000,
      installment_count: 70,
      frequency: 'daily',
      start_date: start,
      slots: 60,
    },
    {
      id: newId('ton_'),
      slug: 'tontine-crochet',
      name: 'Création Crochet',
      category: 'Sur mesure & fait main',
      description: 'Une tenue, un sac ou un accessoire crocheté sur mesure. Réglez votre création en plusieurs fois.',
      emoji: '🧶',
      accent: '#7a3e76',
      total_amount: 45000,
      installment_count: 90,
      frequency: 'daily',
      start_date: start,
      slots: 15,
    },
    {
      id: newId('ton_'),
      slug: 'tontine-speciale-saint-valentin',
      name: 'Tontine Spéciale Saint-Valentin',
      category: "Offrez l'Amour, On s'occupe du Reste",
      description: "Cotisation quotidienne du 1er décembre au 8 février : une case par jour sur la fiche, avec kit Homme ou Femme. Offrez l'Amour, On s'occupe du Reste.",
      emoji: '💝',
      accent: '#c94a45',
      total_amount: 35000,
      installment_count: 70,
      frequency: 'daily',
      start_date: start,
      slots: 20,
    },
  ];

  const transaction = db.transaction(() => {
    for (const lot of lots) {
      insert.run({
        ...lot,
        deadline: addDaysIso(start, lot.installment_count - 1),
        created_at: now,
        updated_at: now,
      });
    }
  });
  transaction();
}

export async function initDb() {
  fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });
  database = new Database(config.databasePath);
  database.pragma('journal_mode = WAL');
  database.pragma('foreign_keys = ON');
  database.pragma('busy_timeout = 5000');
  database.exec(schema);
  migrateDb(database);

  const adminExists = database.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
  if (!adminExists) {
    const phone = normalizePhone(config.admin.phone);
    if (!phone) throw new Error('ADMIN_PHONE est invalide.');
    const password = config.admin.password || 'Tfoa-Admin-2026!';
    database.prepare(`
      INSERT INTO users (id, role, full_name, phone, email, password_hash, created_at)
      VALUES (?, 'admin', ?, ?, NULL, ?, ?)
    `).run(newId('usr_'), config.admin.name, phone, hashPasswordSync(password), new Date().toISOString());
    console.info(`[T.FOA] Compte administrateur créé : ${phone}`);
  }

  seedTontines(database);
  database.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
  return database;
}

export function getDb() {
  if (!database) throw new Error('La base de données n’est pas initialisée.');
  return database;
}

export function audit(actorId, action, entityType, entityId, metadata = null) {
  getDb().prepare(`
    INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, metadata, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(newId('aud_'), actorId, action, entityType, entityId, metadata ? JSON.stringify(metadata) : null, new Date().toISOString());
}
