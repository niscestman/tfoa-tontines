const state = {
  user: null,
  csrfToken: null,
  paymentMode: 'demo',
  contact: null,
};

export class ApiError extends Error {
  constructor(message, status, code, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details || [];
  }
}

export function currentUser() {
  return state.user;
}

export function csrfToken() {
  return state.csrfToken;
}

export function paymentMode() {
  return state.paymentMode;
}

export function contactInfo() {
  return state.contact;
}

function rememberSession(payload) {
  if (payload && Object.hasOwn(payload, 'csrfToken')) state.csrfToken = payload.csrfToken;
  if (payload && Object.hasOwn(payload, 'user')) state.user = payload.user;
}

export async function api(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  let body = options.body;
  if (body !== undefined && body !== null && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && state.csrfToken) {
    headers['X-CSRF-Token'] = state.csrfToken;
  }

  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers,
      body,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('Connexion impossible. Vérifiez votre réseau puis réessayez.', 0, 'network-error');
  }

  if (response.status === 204) return null;
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    if (response.status === 401) {
      state.user = null;
      state.csrfToken = null;
    }
    throw new ApiError(
      payload?.error?.message || 'La demande n’a pas pu aboutir.',
      response.status,
      payload?.error?.code || 'request-failed',
      payload?.error?.details,
    );
  }
  rememberSession(payload);
  return payload;
}

export async function getMe() {
  try {
    const payload = await api('/auth/me');
    state.user = payload?.user || null;
    state.csrfToken = payload?.csrfToken || null;
    return state.user;
  } catch (error) {
    if (error.status === 401) {
      state.user = null;
      state.csrfToken = null;
      return null;
    }
    throw error;
  }
}

export async function getConfig() {
  const payload = await api('/config');
  state.paymentMode = payload?.paymentMode || 'demo';
  state.contact = payload?.contact || null;
  return payload;
}

export async function register(payload) {
  const result = await api('/auth/register', { method: 'POST', body: payload });
  rememberSession(result);
  return result;
}

export async function login(payload) {
  const result = await api('/auth/login', { method: 'POST', body: payload });
  rememberSession(result);
  return result;
}

export async function logout() {
  try {
    await api('/auth/logout', { method: 'POST', body: {} });
  } finally {
    state.user = null;
    state.csrfToken = null;
  }
}

export function setUser(user) {
  state.user = user;
}
