import { currentUser, getConfig, getMe, login, register } from './api.js';
import {
  initDialogs,
  initPwa,
  initReveals,
  q,
  qa,
  setButtonLoading,
  setFormError,
  toast,
} from './ui.js';
import {
  escapeHtml,
  formatMoneyShort,
  frequencyLabel,
  imageForTontine,
  safeNextUrl,
} from './utils.js';

const nextUrl = safeNextUrl(new URLSearchParams(location.search).get('next'), '/espace');
let authDialog = null;

function openAuth(mode = 'login') {
  if (!authDialog) return;
  switchAuthTab(mode);
  if (!authDialog.open) authDialog.showModal();
  document.body.classList.add('no-scroll');
  window.setTimeout(() => {
    const target = mode === 'register' ? q('#register-name') : q('#login-phone');
    target?.focus();
  }, 50);
}

function closeAuth() {
  document.body.classList.remove('no-scroll');
}

function switchAuthTab(mode) {
  qa('[data-auth-tab]').forEach((button) => {
    const active = button.dataset.authTab === mode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  qa('[data-auth-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.authPanel !== mode;
  });
  setFormError(q('#login-error'));
  setFormError(q('#register-error'));
}

function renderHeaderUser() {
  const user = currentUser();
  if (!user) return;
  const initial = escapeHtml((user.fullName || 'T').trim().charAt(0).toUpperCase());
  const name = escapeHtml(user.fullName || 'Mon espace');
  const headerButton = q('.header-actions [data-open-auth="login"]');
  if (headerButton) {
    const link = document.createElement('a');
    link.className = 'header-user';
    link.href = '/espace';
    link.setAttribute('aria-label', 'Mon espace tontine');
    link.innerHTML = `<span class="avatar">${initial}</span><span class="header-user-name">${name}</span>`;
    headerButton.replaceWith(link);
  }
  const mobileButton = q('.mobile-nav [data-open-auth="login"]');
  if (mobileButton) {
    const link = document.createElement('a');
    link.className = 'btn btn-ghost';
    link.href = '/espace';
    link.textContent = 'Mon espace';
    mobileButton.replaceWith(link);
  }
}

function renderTontines(tontines) {
  const grid = q('#tontines-grid');
  if (!grid) return;
  if (!tontines.length) {
    grid.innerHTML = `<div class="empty-inline"><strong>Aucune tontine ouverte pour le moment.</strong><br>Contactez T.FOA sur WhatsApp pour connaître les prochains lots.</div>`;
    return;
  }
  grid.innerHTML = tontines.map((tontine) => {
    const installment = Math.floor(tontine.totalAmount / tontine.installmentCount);
    const remaining = tontine.remainingSlots ?? tontine.slots;
    const full = remaining <= 0;
    return `
      <article class="tontine-card">
        <div class="tontine-media">
          <img src="${imageForTontine(tontine)}" alt="Illustration ${escapeHtml(tontine.name)}" loading="lazy">
          <span class="tontine-badge">${escapeHtml(tontine.category)}</span>
          <span class="tontine-slots">${full ? 'Complet' : `${remaining} place${remaining > 1 ? 's' : ''} restante${remaining > 1 ? 's' : ''}`}</span>
        </div>
        <div class="tontine-body">
          <div class="tontine-title-row">
            <div>
              <h3>${escapeHtml(tontine.name)}</h3>
              <span class="tontine-category">${tontine.installmentCount} ${tontine.frequency === 'daily' ? 'jours' : 'échéances'} · ${frequencyLabel(tontine.frequency)}</span>
            </div>
            <span class="tontine-emoji" aria-hidden="true">${escapeHtml(tontine.emoji)}</span>
          </div>
          <p class="tontine-description">${escapeHtml(tontine.description)}</p>
          <div class="tontine-pricing">
            <div class="tontine-price">
              <strong>${formatMoneyShort(tontine.totalAmount)}</strong>
              <span>ou ${formatMoneyShort(installment)} / ${frequencyLabel(tontine.frequency, true)}</span>
            </div>
            ${full
              ? '<button class="btn" type="button" disabled>Lot complet</button>'
              : `<a class="btn" href="/commander?tontine=${encodeURIComponent(tontine.slug)}">Commander ${'<svg class="btn-arrow" width="16" height="16" aria-hidden="true"><use href="/assets/icons.svg#arrow-right"></use></svg>'}</a>`}
          </div>
        </div>
      </article>
    `;
  }).join('');
}

async function loadTontines() {
  try {
    const { tontines } = await (await fetch('/api/tontines', { credentials: 'same-origin' })).json();
    renderTontines(tontines || []);
  } catch {
    const grid = q('#tontines-grid');
    if (grid) {
      grid.innerHTML = `<div class="empty-inline"><strong>Impossible d’afficher les tontines.</strong><br>Vérifiez votre connexion ou écrivez à T.FOA sur WhatsApp.</div>`;
    }
  }
}

function bindAuthForms() {
  qa('[data-auth-tab]').forEach((button) => {
    button.addEventListener('click', () => switchAuthTab(button.dataset.authTab));
  });

  q('#login-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    setFormError(q('#login-error'));
    setButtonLoading(button, true, 'Connexion…');
    try {
      await login({
        phone: form.phone.value.trim(),
        password: form.password.value,
      });
      closeAuth();
      window.location.assign(nextUrl);
    } catch (error) {
      setFormError(q('#login-error'), error.message);
      setButtonLoading(button, false);
    }
  });

  q('#register-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    setFormError(q('#register-error'));
    if (!form.consent.checked) {
      setFormError(q('#register-error'), 'Merci d’accepter l’utilisation de votre numéro pour le suivi de votre tontine.');
      return;
    }
    setButtonLoading(button, true, 'Création…');
    try {
      await register({
        fullName: form.fullName.value.trim(),
        phone: form.phone.value.trim(),
        password: form.password.value,
      });
      closeAuth();
      window.location.assign(nextUrl);
    } catch (error) {
      setFormError(q('#register-error'), error.message);
      setButtonLoading(button, false);
    }
  });
}

function bindNavigation() {
  const toggle = q('#nav-toggle');
  const mobileNav = q('#mobile-nav');
  toggle?.addEventListener('click', () => {
    const open = mobileNav.classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.setAttribute('aria-label', open ? 'Fermer le menu' : 'Ouvrir le menu');
    document.body.classList.toggle('no-scroll', open);
  });
  qa('a', mobileNav || document.createElement('div')).forEach((link) => {
    link.addEventListener('click', () => {
      mobileNav?.classList.remove('is-open');
      toggle?.setAttribute('aria-expanded', 'false');
      document.body.classList.remove('no-scroll');
    });
  });
}

async function init() {
  q('#year').textContent = new Date().getFullYear();
  bindNavigation();
  bindAuthForms();
  initDialogs();
  initReveals();
  initPwa();
  authDialog = q('#auth-dialog');
  authDialog?.addEventListener('close', closeAuth);

  qa('[data-open-auth]').forEach((button) => {
    button.addEventListener('click', () => openAuth(button.dataset.openAuth || 'login'));
  });

  q('#whatsapp-fab')?.addEventListener('click', () => {
    window.open('https://wa.me/22503858259?text=Bonjour%20T.FOA%2C%20je%20souhaite%20des%20informations%20sur%20vos%20tontines.', '_blank', 'noopener');
  });

  try {
    await Promise.all([getMe(), getConfig()]);
  } catch {
    // The public site remains usable if the API is temporarily unavailable.
  }

  renderHeaderUser();
  if (!currentUser() && new URLSearchParams(location.search).get('connexion') === '1') {
    openAuth('login');
  }
  await loadTontines();
}

init();
