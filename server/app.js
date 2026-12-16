import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from './config.js';
import {
  attachSession,
  changePassword,
  clearSessionCookie,
  login,
  logout,
  me,
  register,
  requireAuth,
  requireCsrf,
} from './auth.js';
import { getDb } from './db.js';
import { HttpError, validate } from './http.js';
import { publicRouter } from './routes/public.js';
import { clientRouter } from './routes/client.js';
import { adminRouter } from './routes/admin.js';
import { webhookRouter } from './routes/webhooks.js';
import { WaveError } from './wave.js';

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Entrez votre nom complet.').max(80),
  phone: z.string().trim().min(8, 'Numéro de téléphone invalide.').max(20),
  password: z.string().min(8, 'Le mot de passe doit contenir au moins 8 caractères.').max(128),
  email: z.union([z.string().trim().email('Adresse e-mail invalide.').max(120), z.literal('')]).optional(),
});

const loginSchema = z.object({
  phone: z.string().trim().min(8, 'Numéro de téléphone invalide.').max(20),
  password: z.string().min(1, 'Mot de passe requis.').max(128),
});

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8, 'Le nouveau mot de passe doit contenir au moins 8 caractères.').max(128),
});

function allowedOrigins() {
  const origins = new Set();
  try {
    origins.add(new URL(config.appUrl).origin);
  } catch {
    // config validation handles malformed URLs at startup where possible
  }
  origins.add(`http://localhost:${config.port}`);
  origins.add(`http://127.0.0.1:${config.port}`);
  return origins;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        manifestSrc: ["'self'"],
        workerSrc: ["'self'"],
        upgradeInsecureRequests: config.isProduction ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: config.isProduction ? { maxAge: 31536000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));
  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    next();
  });

  app.use(express.json({
    limit: '48kb',
    verify: (req, res, buffer) => {
      req.rawBody = buffer;
    },
  }));

  const origins = allowedOrigins();
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin) {
      let sameHost = false;
      try {
        sameHost = new URL(origin).host === req.get('host');
      } catch {
        sameHost = false;
      }
      if (!sameHost && !origins.has(origin)) {
        return res.status(403).json({ error: { code: 'origin-not-allowed', message: 'Origine non autorisée.' } });
      }
    }
    const site = req.get('sec-fetch-site');
    if (site === 'cross-site') {
      return res.status(403).json({ error: { code: 'cross-site-blocked', message: 'Requête intersite refusée.' } });
    }
    return next();
  });

  app.use('/api', rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 600,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: (req) => req.path === '/health',
    message: { error: { code: 'rate-limited', message: 'Trop de requêtes. Réessayez dans quelques minutes.' } },
  }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 12,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: { code: 'auth-rate-limited', message: 'Trop de tentatives. Réessayez dans 15 minutes.' } },
  });

  app.use(attachSession);

  app.get('/api/auth/me', me);
  app.post('/api/auth/register', authLimiter, validate(registerSchema), register);
  app.post('/api/auth/login', authLimiter, validate(loginSchema), login);
  app.post('/api/auth/logout', logout);
  app.patch('/api/auth/password', requireAuth, requireCsrf, validate(passwordSchema), changePassword);

  app.use('/api/webhooks', webhookRouter);
  app.use('/api', publicRouter);
  app.use('/api', clientRouter);
  app.use('/api/admin', adminRouter);

  app.use('/api', (req, res) => {
    res.status(404).json({ error: { code: 'not-found', message: 'Ressource introuvable.' } });
  });

  const staticOptions = {
    index: 'index.html',
    etag: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html') || filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
        res.setHeader('Cache-Control', 'no-cache');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
    },
  };
  app.use(express.static(config.publicDir, staticOptions));

  const pages = {
    '/admin': 'admin.html',
    '/espace': 'espace.html',
    '/commander': 'commander.html',
    '/paiement': 'paiement.html',
    '/connexion': 'index.html',
  };
  for (const [route, file] of Object.entries(pages)) {
    app.get(route, (req, res) => res.sendFile(path.join(config.publicDir, file)));
  }

  app.use((req, res) => {
    res.status(404).sendFile(path.join(config.publicDir, '404.html'));
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof HttpError) {
      return res.status(error.status).json({
        error: { code: error.code, message: error.message, details: error.details || undefined },
      });
    }
    if (error instanceof WaveError) {
      return res.status(error.status).json({
        error: { code: error.code, message: error.message },
      });
    }
    if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
      return res.status(400).json({ error: { code: 'invalid-json', message: 'Requête invalide.' } });
    }
    console.error('[T.FOA] Erreur serveur', error);
    if (req.path.startsWith('/api/')) {
      return res.status(500).json({ error: { code: 'server-error', message: 'Une erreur interne est survenue.' } });
    }
    return res.status(500).send('Une erreur interne est survenue.');
  });

  return app;
}
