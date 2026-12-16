import { api, currentUser, getMe, logout } from './api.js';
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
  escapeHtml,
  formatDate,
  formatDateTime,
  formatMoney,
  formatMoneyShort,
  formatShortDate,
  initials,
  monthCalendarHtml,
} from './utils.js';

let orders = [];
let payments = [];
let summary = null;
let pendingDemoPayment = null;

const statusLabels = {
  succeeded: 'Payé',
  pending: 'En attente',
  failed: 'Échoué',
  expired: 'Expiré',
};

function setHeaderUser(user) {
  q('#user-avatar').textContent = initials(user.fullName);
  q('#user-name').textContent = user.fullName.split(/\s+/)[0];
  q('#welcome-name').textContent = user.fullName.split(/\s+/)[0];
}

function renderSummary() {
  if (!summary) return;
  q('#stat-active').textContent = String(summary.stats.activeCount);
  q('#stat-paid').textContent = formatMoneyShort(summary.stats.paidAmount);
  q('#stat-remaining').textContent = formatMoneyShort(summary.stats.remainingAmount);
  q('#stat-next').textContent = summary.stats.nextDueDate ? formatShortDate(summary.stats.nextDueDate) : '—';
  q('#orders-subtitle').textContent = orders.length
    ? `${orders.length} tontine${orders.length > 1 ? 's' : ''} · ${summary.stats.completedCount} terminée${summary.stats.completedCount > 1 ? 's' : ''}`
    : 'Chaque paiement Wave coche votre case automatiquement.';
}

function renderOrderCard(order) {
  const completed = order.status === 'completed';
  const nextPending = order.installments.find((item) => item.status !== 'paid');
  const statusBadge = completed
    ? '<span class="badge badge-lime">Terminée</span>'
    : order.status === 'cancelled'
      ? '<span class="badge badge-muted">Annulée</span>'
      : '<span class="badge">En cours</span>';

  const installments = order.installments.map((installment) => {
    const paid = installment.status === 'paid';
    const late = installment.late;
    return `
      <div class="installment-item${paid ? ' is-paid' : ''}${late ? ' is-late' : ''}">
        <span class="installment-check" aria-hidden="true">${paid ? '<svg width="13" height="13"><use href="/assets/icons.svg#check"></use></svg>' : ''}</span>
        <div class="installment-info">
          <strong>Échéance ${installment.number} · ${formatShortDate(installment.dueDate)}</strong>
          <span>${paid ? `Payée le ${formatShortDate(installment.paidAt)}` : late ? 'En retard' : 'À payer'}</span>
        </div>
        <span class="installment-amount">${formatMoneyShort(installment.amount)}</span>
        ${!paid && order.status === 'active'
          ? `<button class="btn btn-ghost" type="button" data-pay-installment="${escapeHtml(installment.id)}" data-order-id="${escapeHtml(order.id)}">Payer</button>`
          : ''}
      </div>
    `;
  }).join('');

  const schedulePanel = order.tontine.frequency === 'daily'
    ? `
      <div class="installments-panel">
        <h4>Ma grille de cotisation</h4>
        <p class="small muted">Chaque jour payé est barré. Cliquez sur un jour non payé pour régler votre cotisation${order.kit ? ` · Kit ${escapeHtml(order.kit)}` : ''}.</p>
        ${monthCalendarHtml(order.installments, { action: order.status === 'active' ? 'pay' : null, orderId: order.id })}
      </div>
    `
    : `
      <div class="installments-panel">
        <h4>Mes échéances</h4>
        ${installments}
      </div>
    `;

  return `
    <article class="order-card" id="order-${escapeHtml(order.id)}" data-order-id="${escapeHtml(order.id)}">
      <div class="order-card-head">
        <div class="order-thumb" aria-hidden="true">${escapeHtml(order.tontine.emoji)}</div>
        <div class="order-card-title">
          <h3>${escapeHtml(order.tontine.name)}</h3>
          <p>${escapeHtml(order.reference)} · depuis le ${formatDate(order.createdAt)}${order.kit ? ` · Kit ${escapeHtml(order.kit)}` : ''}</p>
        </div>
        ${statusBadge}
        <div class="order-progress">
          <div class="progress-track"><div class="progress-fill" style="width:${order.progress}%"></div></div>
          <span class="progress-label">${order.paidCount}/${order.installmentCount}</span>
        </div>
      </div>
      <div class="order-card-body">
        ${schedulePanel}
        <div class="order-side">
          <h4>Résumé</h4>
          <div class="order-meta">
            <div class="meta-line"><span>Prix du lot</span><strong>${formatMoneyShort(order.totalAmount)}</strong></div>
            <div class="meta-line"><span>Déjà payé</span><strong>${formatMoneyShort(order.paidAmount)}</strong></div>
            <div class="meta-line"><span>Reste à payer</span><strong>${formatMoneyShort(order.remainingAmount)}</strong></div>
            <div class="meta-line"><span>Prochaine échéance</span><strong>${order.nextDueDate ? formatDate(order.nextDueDate) : '—'}</strong></div>
          </div>
          ${order.status === 'active' && nextPending
            ? `<button class="btn" type="button" data-pay-installment="${escapeHtml(nextPending.id)}" data-order-id="${escapeHtml(order.id)}">Payer la prochaine échéance</button>
               <p class="order-side-note">Paiement Wave sécurisé. La case se coche automatiquement après confirmation.</p>`
            : completed
              ? '<div class="form-note">Votre tontine est terminée. Contactez T.FOA pour la remise de votre lot.</div>'
              : ''}
        </div>
      </div>
    </article>
  `;
}

function renderOrders() {
  const container = q('#order-cards');
  if (!orders.length) {
    container.innerHTML = '';
    q('#empty-state').hidden = false;
    return;
  }
  q('#empty-state').hidden = true;
  container.innerHTML = orders.map(renderOrderCard).join('');
}

function renderPayments() {
  const body = q('#payments-body');
  if (!payments.length) {
    body.innerHTML = '<tr><td colspan="4" class="admin-empty">Aucun paiement enregistré pour le moment.</td></tr>';
    return;
  }
  body.innerHTML = payments.map((payment) => {
    const status = statusLabels[payment.status] || payment.status;
    const badgeClass = payment.status === 'succeeded'
      ? 'badge-lime'
      : payment.status === 'pending'
        ? 'badge-orange'
        : 'badge-red';
    return `
      <tr>
        <td>${formatDateTime(payment.paidAt || payment.createdAt)}</td>
        <td>${escapeHtml(payment.tontineName)}</td>
        <td><b>${formatMoney(payment.amount)}</b></td>
        <td><span class="badge ${badgeClass}">${escapeHtml(status)}</span></td>
      </tr>
    `;
  }).join('');
}

async function loadData() {
  const [ordersResponse, paymentsResponse, summaryResponse] = await Promise.all([
    api('/me/orders'),
    api('/me/payments'),
    api('/me/summary'),
  ]);
  orders = ordersResponse.orders || [];
  payments = paymentsResponse.payments || [];
  summary = summaryResponse;
  renderSummary();
  renderOrders();
  renderPayments();
}

function openDemoDialog(payment) {
  pendingDemoPayment = payment;
  q('#demo-details').innerHTML = `
    <div><span>Tontine</span><b>${escapeHtml(payment.tontineName)}</b></div>
    <div><span>Échéance</span><b>N° ${payment.installmentNumber}</b></div>
    <div><span>Montant</span><b>${formatMoney(payment.amount)}</b></div>
    <div><span>Référence</span><b>${escapeHtml(payment.reference)}</b></div>
  `;
  const dialog = q('#demo-dialog');
  if (!dialog.open) dialog.showModal();
  document.body.classList.add('no-scroll');
}

async function payInstallment(orderId, installmentId, button) {
  setButtonLoading(button, true, 'Ouverture…');
  try {
    const result = await api(`/orders/${encodeURIComponent(orderId)}/installments/${encodeURIComponent(installmentId)}/pay`, {
      method: 'POST',
      body: {},
    });
    if (result.mode === 'demo') {
      openDemoDialog(result.payment);
      setButtonLoading(button, false);
      return;
    }
    if (result.payment?.launchUrl) {
      window.location.assign(result.payment.launchUrl);
      return;
    }
    throw new Error('Le lien de paiement est indisponible.');
  } catch (error) {
    if (error.status === 401) {
      window.location.assign(`/?connexion=1&next=${encodeURIComponent('/espace')}`);
      return;
    }
    toast(error.message, 'error');
    setButtonLoading(button, false);
  }
}

function bindActions() {
  q('#order-cards').addEventListener('click', (event) => {
    const button = event.target.closest('[data-pay-installment]');
    if (!button) return;
    payInstallment(button.dataset.orderId, button.dataset.payInstallment, button);
  });

  q('#account-btn').addEventListener('click', () => {
    const user = currentUser();
    if (!user) return;
    q('#account-name').textContent = user.fullName;
    q('#account-phone').textContent = user.phone;
    q('#account-since').textContent = formatDate(user.createdAt);
    setFormError(q('#password-error'));
    q('#account-dialog').showModal();
    document.body.classList.add('no-scroll');
  });

  qa('dialog').forEach((dialog) => {
    dialog.addEventListener('close', () => document.body.classList.remove('no-scroll'));
  });

  q('#password-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    setFormError(q('#password-error'));
    setButtonLoading(button, true, 'Mise à jour…');
    try {
      await api('/auth/password', {
        method: 'PATCH',
        body: {
          currentPassword: form.currentPassword.value,
          newPassword: form.newPassword.value,
        },
      });
      form.reset();
      toast('Votre mot de passe a été mis à jour.');
    } catch (error) {
      setFormError(q('#password-error'), error.message);
    } finally {
      setButtonLoading(button, false);
    }
  });

  q('#logout-btn').addEventListener('click', async () => {
    await logout();
    window.location.assign('/');
  });

  q('#demo-confirm-btn').addEventListener('click', async (event) => {
    if (!pendingDemoPayment) return;
    const button = event.currentTarget;
    setButtonLoading(button, true, 'Confirmation…');
    try {
      await api(`/payments/${encodeURIComponent(pendingDemoPayment.reference)}/demo-confirm`, {
        method: 'POST',
        body: {},
      });
      q('#demo-dialog').close();
      pendingDemoPayment = null;
      toast('Paiement de test confirmé. Votre case est cochée.');
      await loadData();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setButtonLoading(button, false);
    }
  });
}

async function init() {
  initDialogs();
  initPwa();

  let user = null;
  try {
    user = await getMe();
  } catch {
    toast('Connexion au serveur impossible.', 'error');
  }
  if (!user) {
    window.location.assign(`/?connexion=1&next=${encodeURIComponent('/espace')}`);
    return;
  }
  if (user.role === 'admin') {
    window.location.assign('/admin');
    return;
  }

  setHeaderUser(user);
  q('#loading-state').hidden = true;
  q('#dashboard-content').hidden = false;
  bindActions();

  try {
    await loadData();
  } catch (error) {
    if (error.status === 401) {
      window.location.assign(`/?connexion=1&next=${encodeURIComponent('/espace')}`);
      return;
    }
    toast(error.message || 'Impossible de charger vos tontines.', 'error');
  }

  const orderId = new URLSearchParams(location.search).get('order');
  if (orderId) {
    const target = document.getElementById(`order-${orderId}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toast('Votre tontine a bien été créée. Vous pouvez régler la première échéance quand vous voulez.');
    }
  }
}

init();
