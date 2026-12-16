import { api, currentUser, getConfig, getMe, login, register } from './api.js';
import {
  initDialogs,
  initPwa,
  q,
  qa,
  setButtonLoading,
  setFormError,
  toast,
} from './ui.js';
import {
  addDaysIso,
  addMonthsIso,
  escapeHtml,
  formatMoney,
  formatMoneyShort,
  formatShortDate,
  frequencyLabel,
  imageForTontine,
  todayIso,
} from './utils.js';

const slug = new URLSearchParams(location.search).get('tontine');
let tontine = null;
let authenticated = false;

function computeSchedule(item) {
  const today = todayIso();
  let cursor = item.startDate || today;
  const step = (value) => {
    if (item.frequency === 'daily') return addDaysIso(value, 1);
    if (item.frequency === 'monthly') return addMonthsIso(value, 1);
    return addDaysIso(value, 7);
  };
  if (item.frequency !== 'daily' && cursor <= today) cursor = step(today);
  const base = Math.floor(item.totalAmount / item.installmentCount);
  return Array.from({ length: item.installmentCount }, (_, index) => {
    const amount = index === item.installmentCount - 1
      ? item.totalAmount - base * (item.installmentCount - 1)
      : base;
    const dueDate = cursor;
    cursor = step(cursor);
    return { number: index + 1, dueDate, amount };
  });
}

function renderSummary(item) {
  const schedule = computeSchedule(item);
  const daily = item.frequency === 'daily';
  q('#summary-image').src = imageForTontine(item);
  q('#summary-image').alt = `Illustration ${item.name}`;
  q('#summary-badge').textContent = item.category;
  q('#summary-title').textContent = item.name;
  q('#summary-category').textContent = `${item.installmentCount} ${daily ? 'jours' : 'échéances'} · ${frequencyLabel(item.frequency)}`;
  q('#summary-emoji').textContent = item.emoji;
  q('#summary-description').textContent = item.description;
  q('#summary-total').textContent = formatMoneyShort(item.totalAmount);
  q('#summary-installment').textContent = formatMoneyShort(schedule[0].amount);
  q('#summary-installment-label').textContent = daily ? 'Par jour' : 'Par échéance';
  q('#summary-frequency').textContent = frequencyLabel(item.frequency);
  q('#summary-count').textContent = daily ? `${item.installmentCount} jours à cotiser` : `${item.installmentCount} paiements`;
  q('#schedule-list').innerHTML = schedule.map((row) => `
    <div class="schedule-row">
      <span class="schedule-index">${row.number}</span>
      <strong>${formatShortDate(row.dueDate)}</strong>
      <span>${frequencyLabel(item.frequency, true)}</span>
      <b>${formatMoneyShort(row.amount)}</b>
    </div>
  `).join('');

  if ((item.remainingSlots ?? item.slots) <= 0) {
    q('#register-order-btn').disabled = true;
    q('#confirm-order-btn').disabled = true;
    q('#form-intro').textContent = 'Ce lot est complet. Contactez T.FOA pour connaître les prochaines disponibilités.';
  }
}

function switchOrderTab(mode) {
  qa('[data-order-tab]').forEach((button) => {
    const active = button.dataset.orderTab === mode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  qa('[data-order-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.orderPanel !== mode;
  });
  setFormError(q('#register-error'));
  setFormError(q('#login-error'));
}

function showAuthenticated(user) {
  authenticated = true;
  q('#logged-in-block').hidden = false;
  q('#guest-block').hidden = true;
  q('#form-intro').textContent = 'Votre espace est prêt. Confirmez votre commande en un clic.';
  q('#logged-in-note').textContent = `Connectée en tant que ${user.fullName} · ${user.phone}. Votre lot sera réservé à votre nom.`;
}

async function placeOrder(button) {
  setFormError(q('#order-error'));
  if (!q('#order-consent').checked) {
    setFormError(q('#order-error'), 'Merci de confirmer le calendrier de paiement.');
    return;
  }
  setButtonLoading(button, true, 'Réservation…');
  try {
    const { order } = await api('/orders', {
      method: 'POST',
      body: { tontineId: tontine.id, kit: q('#order-kit')?.value || '' },
    });
    window.location.assign(`/espace?order=${encodeURIComponent(order.id)}`);
  } catch (error) {
    if (error.code === 'order-already-exists') {
      setFormError(q('#order-error'), 'Vous avez déjà une tontine active pour ce lot. Retrouvez-la dans votre espace.');
    } else {
      setFormError(q('#order-error'), error.message);
    }
    setButtonLoading(button, false);
  }
}

function bindForms() {
  qa('[data-order-tab]').forEach((button) => {
    button.addEventListener('click', () => switchOrderTab(button.dataset.orderTab));
  });

  q('#order-register-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = q('#register-order-btn');
    setFormError(q('#register-error'));
    if (!q('#register-consent').checked) {
      setFormError(q('#register-error'), 'Merci d’accepter l’utilisation de votre numéro pour le suivi de votre tontine.');
      return;
    }
    setButtonLoading(button, true, 'Création du compte…');
    try {
      const result = await register({
        fullName: form.fullName.value.trim(),
        phone: form.phone.value.trim(),
        password: form.password.value,
      });
      showAuthenticated(result.user);
      await placeOrder(button);
    } catch (error) {
      setFormError(q('#register-error'), error.message);
      setButtonLoading(button, false);
    }
  });

  q('#order-login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    setFormError(q('#login-error'));
    setButtonLoading(button, true, 'Connexion…');
    try {
      const result = await login({
        phone: form.phone.value.trim(),
        password: form.password.value,
      });
      showAuthenticated(result.user);
      await placeOrder(button);
    } catch (error) {
      setFormError(q('#login-error'), error.message);
      setButtonLoading(button, false);
    }
  });

  q('#confirm-order-btn').addEventListener('click', (event) => {
    placeOrder(event.currentTarget);
  });
}

async function init() {
  initDialogs();
  initPwa();
  bindForms();

  if (!slug) {
    q('#loading-state').hidden = true;
    q('#error-state').hidden = false;
    return;
  }

  let config = null;
  try {
    const [response, configResponse] = await Promise.all([
      fetch(`/api/tontines/${encodeURIComponent(slug)}`, { credentials: 'same-origin' }),
      getConfig(),
    ]);
    config = configResponse;
    if (!response.ok) throw new Error('not-found');
    const data = await response.json();
    tontine = data.tontine;
    renderSummary(tontine);
    q('#loading-state').hidden = true;
    q('#order-content').hidden = false;
  } catch {
    q('#loading-state').hidden = true;
    q('#error-state').hidden = false;
    return;
  }

  const user = await getMe();
  if (user?.role === 'admin') {
    window.location.assign('/admin');
    return;
  }
  if (user) showAuthenticated(user);
  if (config?.paymentMode === 'demo') {
    toast('Environnement de démonstration : aucun paiement réel ne sera débité.', 'success', 5200);
  }
}

init();
