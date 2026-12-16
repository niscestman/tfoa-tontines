import { config } from './config.js';
import { getDb } from './db.js';
import { asyncHandler, HttpError } from './http.js';
import {
  hashPassword,
  isoNow,
  newId,
  normalizePhone,
  randomToken,
  sha256,
  verifyPassword,
} from './security.js';

export const SESSION_COOKIE = 'tfoa_session';

function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
}

export function sanitizeUser(user) {
  return {
    id: user.id,
    role: user.role,
    fullName: user.full_name,
    phone: user.phone,
    email: user.email || null,
    createdAt: user.created_at,
    lastLoginAt: user.last_login_at,
  };
}

export function attachSession(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  req.session = null;
  req.user = null;
  if (!token) return next();

  const db = getDb();
  const row = db.prepare(`
    SELECT s.id AS session_id, s.csrf_token, s.expires_at,
           u.id, u.role, u.full_name, u.phone, u.email, u.created_at, u.last_login_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(sha256(token));

  if (!row) {
    clearSessionCookie(res);
    return next();
  }
  if (row.expires_at <= isoNow()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    clearSessionCookie(res);
    return next();
  }

  req.session = {
    id: row.session_id,
    csrfToken: row.csrf_token,
    expiresAt: row.expires_at,
  };
  req.user = sanitizeUser(row);
  return next();
}

function cookieOptions(maxAgeSeconds) {
  return {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/',
  });
}

export function createSession(res, user) {
  const db = getDb();
  const token = randomToken(32);
  const csrfToken = randomToken(24);
  const durationSeconds = user.role === 'admin' ? 12 * 60 * 60 : 30 * 24 * 60 * 60;
  const expiresAt = new Date(Date.now() + durationSeconds * 1000).toISOString();
  db.prepare(`
    INSERT INTO sessions (id, user_id, token_hash, csrf_token, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(newId('ses_'), user.id, sha256(token), csrfToken, expiresAt, isoNow());
  res.cookie(SESSION_COOKIE, token, cookieOptions(durationSeconds));
  return csrfToken;
}

export function requireAuth(req, res, next) {
  if (!req.user) return next(new HttpError(401, 'unauthenticated', 'Veuillez vous connecter pour continuer.'));
  return next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return next(new HttpError(401, 'unauthenticated', 'Veuillez vous connecter.'));
  if (req.user.role !== 'admin') return next(new HttpError(403, 'forbidden', 'Accès réservé à T.FOA.'));
  return next();
}

export function requireCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!req.session) return next();
  const provided = req.get('x-csrf-token');
  if (!provided || provided !== req.session.csrfToken) {
    return next(new HttpError(403, 'csrf-invalid', 'Session expirée ou requête invalide. Rechargez la page.'));
  }
  return next();
}

export const register = asyncHandler(async (req, res) => {
  const { fullName, phone, password, email } = req.validated;
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone) {
    throw new HttpError(400, 'invalid-phone', 'Entrez un numéro de téléphone ivoirien valide.');
  }
  const db = getDb();
  const existing = db.prepare('SELECT id FROM users WHERE phone = ?').get(normalizedPhone);
  if (existing) {
    throw new HttpError(409, 'phone-already-used', 'Un compte existe déjà avec ce numéro. Connectez-vous.');
  }
  if (email) {
    const existingEmail = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(email);
    if (existingEmail) throw new HttpError(409, 'email-already-used', 'Cette adresse e-mail est déjà utilisée.');
  }

  const userId = newId('usr_');
  const now = isoNow();
  db.prepare(`
    INSERT INTO users (id, role, full_name, phone, email, password_hash, created_at)
    VALUES (?, 'client', ?, ?, ?, ?, ?)
  `).run(userId, fullName, normalizedPhone, email || null, await hashPassword(password), now);

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  const csrfToken = createSession(res, user);
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, userId);
  res.status(201).json({ user: sanitizeUser(user), csrfToken });
});

export const login = asyncHandler(async (req, res) => {
  const { phone, password } = req.validated;
  const normalizedPhone = normalizePhone(phone);
  const db = getDb();
  const user = normalizedPhone
    ? db.prepare('SELECT * FROM users WHERE phone = ?').get(normalizedPhone)
    : null;
  const valid = user ? await verifyPassword(password, user.password_hash) : false;
  if (!valid) {
    throw new HttpError(401, 'invalid-credentials', 'Numéro ou mot de passe incorrect.');
  }
  const csrfToken = createSession(res, user);
  const now = isoNow();
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, user.id);
  user.last_login_at = now;
  res.json({ user: sanitizeUser(user), csrfToken });
});

export const logout = asyncHandler(async (req, res) => {
  if (req.session) {
    getDb().prepare('DELETE FROM sessions WHERE id = ?').run(req.session.id);
  }
  clearSessionCookie(res);
  res.status(204).end();
});

export const me = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    user: req.user,
    csrfToken: req.session?.csrfToken || null,
  });
});

export const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.validated;
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const valid = await verifyPassword(currentPassword, user.password_hash);
  if (!valid) throw new HttpError(401, 'invalid-password', 'Le mot de passe actuel est incorrect.');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(newPassword), user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(user.id, req.session.id);
  res.json({ ok: true });
});

