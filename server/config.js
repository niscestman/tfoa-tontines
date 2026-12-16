import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function bool(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const nodeEnv = process.env.NODE_ENV || 'development';
const appUrl = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
const paymentMode = process.env.PAYMENT_MODE === 'wave' ? 'wave' : 'demo';

export const config = {
  rootDir,
  publicDir: path.join(rootDir, 'public'),
  nodeEnv,
  isProduction: nodeEnv === 'production',
  port: int(process.env.PORT, 3000),
  appUrl,
  databasePath: path.resolve(rootDir, process.env.DATABASE_PATH || './data/tfoa.db'),
  admin: {
    name: process.env.ADMIN_NAME || 'T.foa',
    phone: process.env.ADMIN_PHONE || '+22503858259',
    password: process.env.ADMIN_PASSWORD || '',
  },
  sessionSecret: process.env.SESSION_SECRET || '',
  paymentMode,
  wave: {
    apiKey: process.env.WAVE_API_KEY || '',
    signingSecret: process.env.WAVE_SIGNING_SECRET || '',
    webhookSecret: process.env.WAVE_WEBHOOK_SECRET || '',
    apiUrl: 'https://api.wave.com',
  },
  trustProxy: bool(process.env.TRUST_PROXY, false),
  demoPayments: paymentMode === 'demo',
};

if (config.isProduction) {
  if (!config.sessionSecret || config.sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET doit contenir au moins 32 caractères en production.');
  }
  if (!config.admin.password || config.admin.password.length < 12) {
    throw new Error('ADMIN_PASSWORD doit contenir au moins 12 caractères en production.');
  }
  if (config.appUrl.startsWith('http://')) {
    throw new Error('APP_URL doit utiliser HTTPS en production.');
  }
  if (config.paymentMode === 'wave' && !config.wave.apiKey) {
    throw new Error('PAYMENT_MODE=wave exige WAVE_API_KEY.');
  }
}

if (config.paymentMode === 'wave' && !config.wave.apiKey) {
  console.warn('[T.FOA] PAYMENT_MODE=wave mais WAVE_API_KEY est vide. Les paiements Wave seront indisponibles.');
}

if (config.paymentMode === 'demo') {
  console.warn('[T.FOA] Mode démonstration actif : aucun argent réel ne sera débité.');
}
