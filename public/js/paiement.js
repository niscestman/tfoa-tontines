import { api, getMe } from './api.js';
import { initPwa, q, setButtonLoading, toast } from './ui.js';
import { escapeHtml, formatDateTime, formatMoney } from './utils.js';

const params = new URLSearchParams(location.search);
const reference = params.get('ref');
let payment = null;
let pollTimer = null;
let attempts = 0;

function renderState(state, title, subtitle, details = '', actions = '', note = '') {
  const iconMap = {
    success: '<svg width="38" height="38" aria-hidden="true"><use href="/assets/icons.svg#check"></use></svg>',
    error: '<svg width="38" height="38" aria-hidden="true"><use href="/assets/icons.svg#alert"></use></svg>',
    pending: '<div class="spinner" aria-label="Vérification"></div>',
  };
  q('#payment-icon').className = `payment-icon is-${state}`;
  q('#payment-icon').innerHTML = iconMap[state] || iconMap.pending;
  q('#payment-title').textContent = title;
  q('#payment-subtitle').textContent = subtitle;
  q('#payment-details').innerHTML = details;
  q('#payment-details').hidden = !details;
  q('#payment-actions').innerHTML = actions;
  q('#payment-note').textContent = note;
}

function detailsFor(p) {
  return `
    <div><span>Tontine</span><b>${escapeHtml(p.tontineName)}</b></div>
    <div><span>Échéance</span><b>N° ${p.installmentNumber}</b></div>
    <div><span>Montant</span><b>${formatMoney(p.amount)}</b></div>
    <div><span>Référence</span><b>${escapeHtml(p.reference)}</b></div>
    ${p.paidAt ? `<div><span>Confirmé le</span><b>${formatDateTime(p.paidAt)}</b></div>` : ''}
    ${p.transactionId ? `<div><span>Transaction</span><b>${escapeHtml(p.transactionId)}</b></div>` : ''}
  `;
}

function stopPolling() {
  if (pollTimer) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

function bindDemoConfirm() {
  const button = q('#confirm-demo-btn');
  button?.addEventListener('click', async () => {
    setButtonLoading(button, true, 'Confirmation…');
    try {
      const result = await api(`/payments/${encodeURIComponent(reference)}/demo-confirm`, {
        method: 'POST',
        body: {},
      });
      payment = result.payment;
      stopPolling();
      renderPayment();
      toast('Paiement de test confirmé. Votre échéance est cochée.');
    } catch (error) {
      toast(error.message, 'error');
      setButtonLoading(button, false);
    }
  });
}

function bindWaveActions() {
  q('#open-wave-btn')?.addEventListener('click', () => {
    if (payment?.launchUrl) window.location.assign(payment.launchUrl);
  });
  q('#check-payment-btn')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    setButtonLoading(button, true, 'Vérification…');
    await synchronize();
    setButtonLoading(button, false);
  });
}

async function synchronize() {
  if (!payment || payment.status !== 'pending') return;
  try {
    const result = await api(`/payments/${encodeURIComponent(reference)}/sync`, {
      method: 'POST',
      body: {},
    });
    payment = result.payment;
    if (payment.status !== 'pending') {
      stopPolling();
      renderPayment();
    }
  } catch (error) {
    if (error.status === 401) {
      window.location.assign(`/?connexion=1&next=${encodeURIComponent(location.pathname + location.search)}`);
    }
  }
}

function startPolling() {
  stopPolling();
  attempts = 0;
  pollTimer = window.setInterval(async () => {
    attempts += 1;
    await synchronize();
    if (attempts >= 20) {
      stopPolling();
      if (payment?.status === 'pending') {
        renderState(
          'pending',
          'Paiement toujours en attente',
          'Wave n’a pas encore confirmé ce paiement. Si vous l’avez validé, il peut rester quelques minutes avant la mise à jour.',
          detailsFor(payment),
          '<a class="btn btn-ghost btn-block" href="/espace">Retour à mon espace</a>',
          'Votre case se cochera automatiquement dès que Wave confirmera. Vous pouvez aussi vérifier à nouveau depuis votre espace.',
        );
      }
    }
  }, 4000);
}

function renderPayment() {
  if (!payment) return;
  if (payment.status === 'succeeded') {
    stopPolling();
    renderState(
      'success',
      'Paiement confirmé.',
      'Votre échéance a été cochée automatiquement dans votre espace.',
      detailsFor(payment),
      '<a class="btn btn-block" href="/espace">Voir ma tontine</a><a class="btn btn-ghost btn-block" href="/#tontines">Découvrir d’autres lots</a>',
      'Merci pour votre confiance. T.FOA a été notifiée de votre paiement.',
    );
    return;
  }

  if (payment.status === 'failed' || payment.status === 'expired') {
    stopPolling();
    renderState(
      'error',
      'Paiement non abouti.',
      'Le paiement n’a pas été confirmé. Aucune échéance n’a été cochée.',
      detailsFor(payment),
      '<a class="btn btn-block" href="/espace">Réessayer depuis mon espace</a><a class="btn btn-ghost btn-block" href="https://wa.me/22503858259" target="_blank" rel="noopener">Contacter T.FOA</a>',
      'Si de l’argent a été débité sans confirmation, contactez T.FOA avec la référence du paiement.',
    );
    return;
  }

  if (payment.demo) {
    stopPolling();
    renderState(
      'pending',
      'Finaliser le paiement de test',
      'Cet environnement utilise le mode démonstration : aucun argent réel ne sera débité.',
      detailsFor(payment),
      `<button class="btn btn-block" type="button" id="confirm-demo-btn">Confirmer le paiement de test</button><a class="btn btn-ghost btn-block" href="/espace">Annuler</a>`,
      'En production, cette page confirmera automatiquement un paiement Wave réel.',
    );
    bindDemoConfirm();
    return;
  }

  renderState(
    'pending',
    'Vérification du paiement…',
    'Nous confirmons votre paiement auprès de Wave. Cela prend quelques secondes.',
    detailsFor(payment),
    `${payment.launchUrl ? '<button class="btn btn-block" type="button" id="open-wave-btn">Ouvrir Wave</button>' : ''}<button class="btn btn-ghost btn-block" type="button" id="check-payment-btn">Vérifier à nouveau</button><a class="btn btn-ghost btn-block" href="/espace">Mon espace</a>`,
    'Ne fermez pas cette page. Si le paiement a bien été validé dans Wave, votre case sera cochée automatiquement.',
  );
  bindWaveActions();
  startPolling();
}

async function init() {
  initPwa();
  if (!reference) {
    renderState(
      'error',
      'Référence manquante',
      'Cette page ne contient pas de référence de paiement.',
      '',
      '<a class="btn btn-block" href="/espace">Retour à mon espace</a>',
    );
    return;
  }

  let user = null;
  try {
    user = await getMe();
  } catch {
    toast('Connexion au serveur impossible.', 'error');
  }
  if (!user) {
    renderState(
      'pending',
      'Connectez-vous pour voir ce paiement',
      'Votre paiement est lié à votre espace T.FOA.',
      '',
      `<a class="btn btn-block" href="/?connexion=1&next=${encodeURIComponent(location.pathname + location.search)}">Se connecter</a>`,
      'Utilisez le même numéro que celui de votre compte T.FOA.',
    );
    return;
  }

  try {
    const result = await api(`/payments/${encodeURIComponent(reference)}`);
    payment = result.payment;
    renderPayment();
    if (payment.status === 'pending' && !payment.demo) {
      await synchronize();
      if (payment.status === 'pending') startPolling();
    }
  } catch (error) {
    if (error.status === 401) {
      window.location.assign(`/?connexion=1&next=${encodeURIComponent(location.pathname + location.search)}`);
      return;
    }
    renderState(
      'error',
      'Paiement introuvable',
      error.message || 'Nous ne retrouvons pas cette référence.',
      '',
      '<a class="btn btn-block" href="/espace">Retour à mon espace</a>',
    );
  }

  if (params.get('error') === '1' && payment?.status === 'pending') {
    q('#payment-subtitle').textContent = 'Le retour depuis Wave a été interrompu. Vérifiez le paiement ci-dessous.';
  }
}

window.addEventListener('beforeunload', stopPolling);
init();
