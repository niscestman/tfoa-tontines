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
  formatMoney,
  formatMoneyShort,
  formatShortDate,
  frequencyLabel,
  imageForTontine,
  initials,
  monthCalendarHtml,
  todayIso,
} from './utils.js';

const viewMeta = {
  overview: { title: 'Vue d’ensemble', subtitle: 'L’activité de vos tontines en un coup d’œil.' },
  orders: { title: 'Commandes', subtitle: 'Suivez et encaissez les échéances de vos clientes.' },
  tontines: { title: 'Tontines', subtitle: 'Créez, modifiez et fermez vos lots.' },
  clients: { title: 'Clientèle', subtitle: 'Retrouvez vos clientes et leur historique.' },
};

const tontineStatusLabels = { open: 'Ouverte', closed: 'Fermée', archived: 'Archivée' };
const orderStatusLabels = { active: 'En cours', completed: 'Terminée', cancelled: 'Annulée' };

let currentView = 'overview';
let overview = null;
let orders = [];
let clients = [];
let tontines = [];
let activeOrder = null;

function escapeOrDash(value) {
  return value ? escapeHtml(value) : '—';
}

function badgeForOrder(status) {
  if (status === 'completed') return '<span class="badge badge-lime">Terminée</span>';
  if (status === 'cancelled') return '<span class="badge badge-muted">Annulée</span>';
  return '<span class="badge">En cours</span>';
}

function badgeForTontine(status) {
  if (status === 'open') return '<span class="badge badge-lime">Ouverte</span>';
  if (status === 'closed') return '<span class="badge badge-muted">Fermée</span>';
  return '<span class="badge badge-muted">Archivée</span>';
}

function showLogin() {
  q('#admin-app').hidden = true;
  q('#admin-login').hidden = false;
  document.body.classList.remove('admin-authenticated');
}

function showApp(user) {
  q('#admin-login').hidden = true;
  q('#admin-app').hidden = false;
  document.body.classList.add('admin-authenticated');
  q('#admin-name').textContent = user.fullName || 'T.foa';
  q('#admin-avatar').textContent = initials(user.fullName || 'T.foa');
}

function handleUnauthorized(error) {
  if (error?.status === 401) {
    showLogin();
    return true;
  }
  return false;
}

function switchView(view, { focusCreate = false } = {}) {
  currentView = view;
  qa('.admin-nav [data-admin-view]').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.adminView === view);
  });
  qa('.admin-view').forEach((section) => {
    section.hidden = section.id !== `view-${view}`;
  });
  const meta = viewMeta[view] || viewMeta.overview;
  q('#admin-page-title').textContent = meta.title;
  q('#admin-page-subtitle').textContent = meta.subtitle;
  q('#admin-sidebar').classList.remove('is-open');

  if (view === 'overview') loadOverview();
  if (view === 'orders') loadOrders();
  if (view === 'tontines') loadTontines();
  if (view === 'clients') loadClients();
  if (focusCreate) openTontineDialog();
}

function renderOverview() {
  if (!overview) return;
  const cards = q('#kpi-grid').querySelectorAll('.kpi strong');
  const values = [
    String(overview.counts.clients),
    String(overview.counts.activeOrders),
    formatMoneyShort(overview.money.collectedThisMonth),
    String(overview.counts.lateInstallments),
  ];
  cards.forEach((node, index) => {
    node.textContent = values[index] ?? '—';
  });

  const body = q('#recent-orders-body');
  body.innerHTML = overview.recentOrders.length
    ? overview.recentOrders.map((order) => `
      <tr>
        <td>
          <div class="table-client">
            <strong>${escapeHtml(order.client.name)}</strong>
            <span>${escapeHtml(order.client.phone)}</span>
          </div>
        </td>
        <td>${escapeHtml(order.tontine.name)}</td>
        <td>${order.paidCount}/${order.installmentCount}</td>
        <td>${badgeForOrder(order.status)}</td>
        <td class="table-actions">
          <button class="table-action" type="button" data-open-order="${escapeHtml(order.id)}">Détails</button>
        </td>
      </tr>
    `).join('')
    : '<tr><td colspan="5" class="admin-empty">Aucune commande pour le moment.</td></tr>';

  q('#late-count').textContent = String(overview.counts.lateInstallments);
  const lateList = q('#late-list');
  lateList.innerHTML = overview.lateInstallments.length
    ? overview.lateInstallments.map((item) => `
      <div class="late-item">
        <div class="late-date">
          ${formatShortDate(item.dueDate).split(/\s+/).join('<br>')}
        </div>
        <div class="late-info">
          <strong>${escapeHtml(item.clientName)}</strong>
          <span>${escapeHtml(item.tontineName)} · éch. ${item.number}</span>
        </div>
        <span class="late-amount">${formatMoneyShort(item.amount)}</span>
      </div>
    `).join('')
    : '<div class="admin-empty">Aucune échéance en retard. 🎉</div>';
}

function renderOrders() {
  const query = q('#orders-search').value.trim().toLowerCase();
  const status = q('#orders-status').value;
  const filtered = orders.filter((order) => {
    if (status !== 'all' && order.status !== status) return false;
    if (!query) return true;
    return [order.client.name, order.client.phone, order.reference, order.tontine.name]
      .join(' ')
      .toLowerCase()
      .includes(query);
  });

  const body = q('#orders-body');
  body.innerHTML = filtered.length
    ? filtered.map((order) => `
      <tr>
        <td>
          <div class="table-client">
            <strong>${escapeHtml(order.client.name)}</strong>
            <span>${escapeHtml(order.client.phone)} · ${escapeHtml(order.reference)}</span>
          </div>
        </td>
        <td>${escapeHtml(order.tontine.name)}</td>
        <td>${order.paidCount}/${order.installmentCount}</td>
        <td><b>${formatMoneyShort(order.remainingAmount)}</b></td>
        <td>${badgeForOrder(order.status)}</td>
        <td class="table-actions">
          <button class="table-action" type="button" data-open-order="${escapeHtml(order.id)}">Détails</button>
        </td>
      </tr>
    `).join('')
    : '<tr><td colspan="6" class="admin-empty">Aucune commande ne correspond à cette recherche.</td></tr>';
}

function renderTontines() {
  const grid = q('#tontines-admin-grid');
  if (!tontines.length) {
    grid.innerHTML = '<div class="empty-state"><h2>Aucune tontine</h2><p>Créez votre premier lot pour commencer à recevoir des commandes.</p><button class="btn" type="button" id="empty-add-tontine">Créer une tontine</button></div>';
    q('#empty-add-tontine')?.addEventListener('click', () => openTontineDialog());
    return;
  }
  grid.innerHTML = tontines.map((tontine) => `
    <article class="tontine-admin-card">
      <img src="${imageForTontine(tontine)}" alt="" loading="lazy">
      <div class="tontine-admin-info">
        <h3>${escapeHtml(tontine.name)}</h3>
        <p>${escapeHtml(tontine.category)}</p>
        <div class="tontine-admin-meta">
          <span>${formatMoneyShort(tontine.totalAmount)}</span>
          <span>${tontine.installmentCount} × ${frequencyLabel(tontine.frequency, true)}</span>
          <span>${tontine.activeOrders ?? 0}/${tontine.slots} places</span>
          ${badgeForTontine(tontine.status)}
        </div>
        <div class="tontine-admin-actions">
          <button class="table-action" type="button" data-edit-tontine="${escapeHtml(tontine.id)}">Modifier</button>
          <a class="table-action" href="/commander?tontine=${encodeURIComponent(tontine.slug)}" target="_blank" rel="noopener">Voir</a>
        </div>
      </div>
    </article>
  `).join('');
}

function renderClients() {
  const query = q('#clients-search').value.trim().toLowerCase();
  const filtered = clients.filter((client) => {
    if (!query) return true;
    return `${client.fullName} ${client.phone}`.toLowerCase().includes(query);
  });
  const body = q('#clients-body');
  body.innerHTML = filtered.length
    ? filtered.map((client) => `
      <tr>
        <td>
          <div class="table-client">
            <strong>${escapeHtml(client.fullName)}</strong>
            <span>${escapeHtml(client.email || 'Sans e-mail')}</span>
          </div>
        </td>
        <td>${escapeHtml(client.phone)}</td>
        <td>${client.activeCount} active${client.activeCount > 1 ? 's' : ''} / ${client.orderCount}</td>
        <td><b>${formatMoneyShort(client.totalPaid)}</b></td>
        <td>${formatDate(client.createdAt)}</td>
        <td class="table-actions">
          <button class="table-action" type="button" data-open-client="${escapeHtml(client.id)}">Fiche</button>
        </td>
      </tr>
    `).join('')
    : '<tr><td colspan="6" class="admin-empty">Aucune cliente ne correspond à cette recherche.</td></tr>';
}

async function loadOverview() {
  try {
    const data = await api('/admin/overview');
    overview = data;
    renderOverview();
  } catch (error) {
    if (!handleUnauthorized(error)) toast(error.message, 'error');
  }
}

async function loadOrders() {
  try {
    const data = await api('/admin/orders');
    orders = data.orders || [];
    renderOrders();
  } catch (error) {
    if (!handleUnauthorized(error)) toast(error.message, 'error');
  }
}

async function loadTontines() {
  try {
    const data = await api('/admin/tontines');
    tontines = data.tontines || [];
    renderTontines();
  } catch (error) {
    if (!handleUnauthorized(error)) toast(error.message, 'error');
  }
}

async function loadClients() {
  try {
    const data = await api('/admin/clients');
    clients = data.clients || [];
    renderClients();
  } catch (error) {
    if (!handleUnauthorized(error)) toast(error.message, 'error');
  }
}

function syncDailyFields({ autoCount = false } = {}) {
  const daily = q('#tontine-frequency').value === 'daily';
  q('#tontine-count-label').textContent = daily ? 'Nombre de jours de cotisation' : 'Nombre d’échéances';
  if (!autoCount || !daily) return;
  const start = q('#tontine-start').value;
  const deadline = q('#tontine-deadline').value;
  if (!start || !deadline || deadline < start) return;
  const days = Math.round((Date.parse(`${deadline}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1;
  if (days >= 2 && days <= 366) q('#tontine-count').value = days;
}

function fillTontineForm(tontine = null) {
  q('#tontine-id').value = tontine?.id || '';
  q('#tontine-name').value = tontine?.name || '';
  q('#tontine-category').value = tontine?.category || '';
  q('#tontine-description').value = tontine?.description || '';
  q('#tontine-emoji').value = tontine?.emoji || '🧺';
  q('#tontine-accent').value = tontine?.accent || '#0b4f3a';
  q('#tontine-total').value = tontine?.totalAmount ?? '';
  q('#tontine-count').value = tontine?.installmentCount ?? '';
  q('#tontine-frequency').value = tontine?.frequency || 'weekly';
  q('#tontine-slots').value = tontine?.slots ?? '';
  q('#tontine-start').value = tontine?.startDate || todayIso();
  q('#tontine-deadline').value = tontine?.deadline || '';
  q('#tontine-status').value = tontine?.status || 'open';
  q('#tontine-error').hidden = true;
  q('#tontine-dialog-title').textContent = tontine ? 'Modifier la tontine' : 'Nouvelle tontine';
  q('#tontine-submit').textContent = tontine ? 'Enregistrer les modifications' : 'Créer la tontine';
  syncDailyFields();
}

function openTontineDialog(tontine = null) {
  fillTontineForm(tontine);
  const dialog = q('#tontine-dialog');
  if (!dialog.open) dialog.showModal();
  document.body.classList.add('no-scroll');
}

function renderFiche(order) {
  const kit = order.kit || '';
  const daily = order.tontine.frequency === 'daily';
  const unit = daily ? 'jours' : 'échéances';
  const haystack = `${order.tontine.slug || ''} ${order.tontine.name || ''}`.toLowerCase();
  const slogan = haystack.includes('valentin')
    ? '« Offrez l’Amour, On s’occupe du Reste. »'
    : '« Chaque cotisation rapproche du lot. »';
  q('#fiche-hint').textContent = order.status === 'active'
    ? 'Cliquez sur un jour non barré pour l’encaisser en espèces.'
    : 'Commande terminée : toutes les cases sont barrées.';
  q('#fiche-sheet').innerHTML = `
    <div class="fiche-paper">
      <div class="fiche-paper-head">
        <span class="fiche-brand">T.FOA · Tontine &amp; crochet</span>
        <h3>FICHE D’INSCRIPTION</h3>
      </div>
      <div class="fiche-fields">
        <div class="fiche-field"><span>Nom et Prénom</span><b>${escapeHtml(order.client.name)}</b></div>
        <div class="fiche-field"><span>Numéro du client</span><b>${escapeHtml(order.reference)} · ${escapeHtml(order.client.phone)}</b></div>
        <div class="fiche-field"><span>Montant de la Cotisation</span><b>${formatMoney(order.installmentAmount)}</b></div>
        <div class="fiche-field fiche-kits">
          <span>Kits</span>
          <button class="kit-choice${kit === 'Homme' ? ' is-checked' : ''}" type="button" data-set-kit="Homme" title="Définir le kit Homme">Homme</button>
          <em>/</em>
          <button class="kit-choice${kit === 'Femme' ? ' is-checked' : ''}" type="button" data-set-kit="Femme" title="Définir le kit Femme">Femme</button>
          ${kit ? '' : '<small>Non précisé</small>'}
        </div>
      </div>
      <div class="fiche-title">
        <span>${escapeHtml(order.tontine.name).toUpperCase()}</span>
        <small>${formatMoneyShort(order.installmentAmount)} × ${order.installmentCount} ${unit} · ${frequencyLabel(order.tontine.frequency)}</small>
      </div>
      ${monthCalendarHtml(order.installments, { action: order.status === 'active' ? 'cash' : null })}
      <div class="fiche-progress">${order.paidCount}/${order.installmentCount} ${unit} encaissé${order.paidCount > 1 ? 's' : ''} · reste ${formatMoneyShort(order.remainingAmount)}</div>
      <div class="fiche-foot">
        <p class="fiche-slogan">${slogan}</p>
        <p class="fiche-warning">AUCUN REMBOURSEMENT N’EST POSSIBLE APRÈS LE DÉBUT DES COTISATIONS !!!</p>
      </div>
    </div>
  `;
}

function openOrderDialog(order) {
  activeOrder = order;
  q('#detail-emoji').textContent = order.tontine.emoji || '🧺';
  q('#order-dialog-title').textContent = order.tontine.name;
  q('#order-dialog-subtitle').textContent = `${order.client.name} · ${order.client.phone} · ${order.reference}${order.kit ? ` · Kit ${order.kit}` : ''}`;
  q('#order-dialog-metrics').innerHTML = `
    <div class="detail-metric"><span>Prix du lot</span><strong>${formatMoneyShort(order.totalAmount)}</strong></div>
    <div class="detail-metric"><span>Déjà payé</span><strong>${formatMoneyShort(order.paidAmount)}</strong></div>
    <div class="detail-metric"><span>Reste</span><strong>${formatMoneyShort(order.remainingAmount)}</strong></div>
  `;
  renderFiche(order);
  q('#order-dialog-installments').innerHTML = order.installments.map((installment) => {
    const paid = installment.status === 'paid';
    const canMark = !paid && order.status === 'active';
    return `
      <div class="detail-installment">
        <span class="schedule-index">${installment.number}</span>
        <div class="info">
          <strong>${formatShortDate(installment.dueDate)} · ${formatMoney(installment.amount)}</strong>
          <span>${paid
            ? `Payée le ${formatShortDate(installment.paidAt)}${installment.paymentProvider === 'cash' ? ' (espèces)' : ''}`
            : installment.late ? 'En retard' : 'À payer'}</span>
        </div>
        ${paid ? '<span class="badge badge-lime">Payée</span>' : ''}
        ${canMark
          ? `<button class="btn btn-ghost" type="button" data-cash-installment="${escapeHtml(installment.id)}">Encaisser</button>`
          : ''}
      </div>
    `;
  }).join('');
  const dialog = q('#order-dialog');
  if (!dialog.open) dialog.showModal();
  document.body.classList.add('no-scroll');
}

async function openClientDialog(clientId) {
  try {
    const data = await api(`/admin/clients/${encodeURIComponent(clientId)}`);
    const client = data.client;
    q('#client-dialog-title').textContent = client.fullName;
    q('#client-dialog-subtitle').textContent = `${client.phone} · inscrite le ${formatDate(client.createdAt)}`;
    q('#client-dialog-body').innerHTML = `
      <div class="detail-metrics">
        <div class="detail-metric"><span>Tontines</span><strong>${data.orders.length}</strong></div>
        <div class="detail-metric"><span>Actives</span><strong>${data.orders.filter((order) => order.status === 'active').length}</strong></div>
        <div class="detail-metric"><span>Total payé</span><strong>${formatMoneyShort(data.orders.reduce((sum, order) => sum + order.paidAmount, 0))}</strong></div>
      </div>
      <h3 class="mt-20">Ses tontines</h3>
      ${data.orders.length
        ? data.orders.map((order) => `
          <div class="detail-installment">
            <span class="order-thumb order-thumb-sm">${escapeHtml(order.tontine.emoji)}</span>
            <div class="info">
              <strong>${escapeHtml(order.tontine.name)}</strong>
              <span>${order.paidCount}/${order.installmentCount} · ${formatMoneyShort(order.remainingAmount)} restant</span>
            </div>
            ${badgeForOrder(order.status)}
            <button class="table-action" type="button" data-open-order="${escapeHtml(order.id)}">Voir</button>
          </div>
        `).join('')
        : '<p class="admin-empty">Aucune tontine pour cette cliente.</p>'}
    `;
    const dialog = q('#client-dialog');
    if (!dialog.open) dialog.showModal();
    document.body.classList.add('no-scroll');
  } catch (error) {
    if (!handleUnauthorized(error)) toast(error.message, 'error');
  }
}

async function submitTontineForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = q('#tontine-submit');
  const id = q('#tontine-id').value;
  setFormError(q('#tontine-error'));
  setButtonLoading(button, true, 'Enregistrement…');

  const payload = {
    name: q('#tontine-name').value.trim(),
    category: q('#tontine-category').value.trim(),
    description: q('#tontine-description').value.trim(),
    emoji: q('#tontine-emoji').value.trim() || '🧺',
    accent: q('#tontine-accent').value,
    totalAmount: Number(q('#tontine-total').value),
    installmentCount: Number(q('#tontine-count').value),
    frequency: q('#tontine-frequency').value,
    slots: Number(q('#tontine-slots').value),
    startDate: q('#tontine-start').value,
    deadline: q('#tontine-deadline').value || null,
    status: q('#tontine-status').value,
  };

  try {
    if (id) {
      await api(`/admin/tontines/${encodeURIComponent(id)}`, { method: 'PATCH', body: payload });
      toast('Tontine mise à jour.');
    } else {
      await api('/admin/tontines', { method: 'POST', body: payload });
      toast('Tontine créée.');
    }
    q('#tontine-dialog').close();
    await loadTontines();
  } catch (error) {
    if (handleUnauthorized(error)) return;
    setFormError(q('#tontine-error'), error.message);
  } finally {
    setButtonLoading(button, false);
  }
}

async function markCashPayment(installmentId, button) {
  if (!activeOrder) return;
  const installment = activeOrder.installments.find((item) => item.id === installmentId);
  const detail = installment ? ` du ${formatShortDate(installment.dueDate)} (${formatMoneyShort(installment.amount)})` : '';
  if (!window.confirm(`Confirmer l’encaissement en espèces${detail} ?`)) return;
  setButtonLoading(button, true, '…');
  try {
    const result = await api(
      `/admin/orders/${encodeURIComponent(activeOrder.id)}/installments/${encodeURIComponent(installmentId)}/cash`,
      { method: 'POST', body: {} },
    );
    activeOrder = result.order;
    openOrderDialog(result.order);
    toast('Paiement en espèces enregistré. La case est barrée.');
    if (currentView === 'overview') loadOverview();
    if (currentView === 'orders') loadOrders();
  } catch (error) {
    if (!handleUnauthorized(error)) toast(error.message, 'error');
    setButtonLoading(button, false);
  }
}

async function updateOrderKit(kit) {
  if (!activeOrder) return;
  const nextKit = activeOrder.kit === kit ? '' : kit;
  try {
    const data = await api(`/admin/orders/${encodeURIComponent(activeOrder.id)}/kit`, {
      method: 'PATCH',
      body: { kit: nextKit },
    });
    activeOrder = data.order;
    openOrderDialog(data.order);
    toast(nextKit ? `Kit ${nextKit} enregistré.` : 'Kit retiré.');
    if (currentView === 'overview') loadOverview();
    if (currentView === 'orders') loadOrders();
  } catch (error) {
    if (!handleUnauthorized(error)) toast(error.message, 'error');
  }
}

function bindEvents() {
  qa('[data-admin-view]').forEach((button) => {
    button.addEventListener('click', () => {
      switchView(button.dataset.adminView, { focusCreate: button.id === 'quick-add-tontine' });
    });
  });

  q('#admin-menu-toggle').addEventListener('click', () => {
    q('#admin-sidebar').classList.toggle('is-open');
  });

  q('#admin-login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    setFormError(q('#admin-login-error'));
    setButtonLoading(button, true, 'Connexion…');
    try {
      const result = await api('/auth/login', {
        method: 'POST',
        body: { phone: form.phone.value.trim(), password: form.password.value },
      });
      if (result.user.role !== 'admin') {
        await logout();
        throw new Error('Ce compte n’a pas accès à l’espace T.FOA.');
      }
      showApp(result.user);
      switchView('overview');
    } catch (error) {
      setFormError(q('#admin-login-error'), error.message);
    } finally {
      setButtonLoading(button, false);
    }
  });

  q('#admin-logout').addEventListener('click', async () => {
    await logout();
    showLogin();
  });

  q('#add-tontine-btn').addEventListener('click', () => openTontineDialog());
  q('#tontine-form').addEventListener('submit', submitTontineForm);
  q('#tontine-frequency').addEventListener('change', () => syncDailyFields({ autoCount: true }));
  q('#tontine-start').addEventListener('change', () => syncDailyFields({ autoCount: true }));
  q('#tontine-deadline').addEventListener('change', () => syncDailyFields({ autoCount: true }));
  q('#print-fiche-btn').addEventListener('click', () => window.print());

  q('#orders-search').addEventListener('input', renderOrders);
  q('#orders-status').addEventListener('change', renderOrders);
  q('#orders-refresh').addEventListener('click', loadOrders);
  q('#clients-search').addEventListener('input', renderClients);
  q('#clients-refresh').addEventListener('click', loadClients);

  q('#tontines-admin-grid').addEventListener('click', (event) => {
    const edit = event.target.closest('[data-edit-tontine]');
    if (!edit) return;
    const tontine = tontines.find((item) => item.id === edit.dataset.editTontine);
    if (tontine) openTontineDialog(tontine);
  });

  document.addEventListener('click', (event) => {
    const orderButton = event.target.closest('[data-open-order]');
    if (orderButton) {
      const order = orders.find((item) => item.id === orderButton.dataset.openOrder)
        || overview?.recentOrders.find((item) => item.id === orderButton.dataset.openOrder);
      if (order) openOrderDialog(order);
      else api(`/admin/orders/${encodeURIComponent(orderButton.dataset.openOrder)}`)
        .then((data) => openOrderDialog(data.order))
        .catch((error) => { if (!handleUnauthorized(error)) toast(error.message, 'error'); });
      return;
    }
    const clientButton = event.target.closest('[data-open-client]');
    if (clientButton) {
      openClientDialog(clientButton.dataset.openClient);
      return;
    }
    const cashButton = event.target.closest('[data-cash-installment]');
    if (cashButton) {
      markCashPayment(cashButton.dataset.cashInstallment, cashButton);
      return;
    }
    const calendarButton = event.target.closest('[data-calendar-installment]');
    if (calendarButton) {
      markCashPayment(calendarButton.dataset.calendarInstallment, calendarButton);
      return;
    }
    const kitButton = event.target.closest('[data-set-kit]');
    if (kitButton) {
      updateOrderKit(kitButton.dataset.setKit);
    }
  });

  qa('dialog').forEach((dialog) => {
    dialog.addEventListener('close', () => document.body.classList.remove('no-scroll'));
  });
}

async function init() {
  initDialogs();
  initPwa();
  bindEvents();

  let user = null;
  try {
    user = await getMe();
  } catch {
    showLogin();
    return;
  }
  if (!user) {
    showLogin();
    return;
  }
  if (user.role !== 'admin') {
    window.location.assign('/espace');
    return;
  }
  showApp(user);
  switchView('overview');
}

init();
