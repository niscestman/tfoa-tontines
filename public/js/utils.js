export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

const moneyFormatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const dateFormatter = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const shortDateFormatter = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short' });
const dateTimeFormatter = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export function formatMoney(value) {
  return `${moneyFormatter.format(Number(value) || 0)} FCFA`;
}

export function formatMoneyShort(value) {
  return `${moneyFormatter.format(Number(value) || 0)} F`;
}

export function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return dateFormatter.format(date);
}

export function formatShortDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return shortDateFormatter.format(date);
}

export function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return dateTimeFormatter.format(date);
}

export function initials(name) {
  return String(name || 'T')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'T';
}

export function imageForTontine(tontine) {
  const map = {
    'tontine-alimentaire': '/assets/lot-alimentaire.svg',
    'tontine-electromenagers': '/assets/lot-electromenagers.svg',
    'tontine-speciale-fetes': '/assets/lot-fetes.svg',
    'tontine-crochet': '/assets/lot-crochet.svg',
  };
  return map[tontine?.slug] || '/assets/lot-alimentaire.svg';
}

export function frequencyLabel(frequency, short = false) {
  if (frequency === 'daily') return short ? 'jour' : 'chaque jour';
  if (frequency === 'monthly') return short ? 'mois' : 'chaque mois';
  return short ? 'semaine' : 'chaque semaine';
}

const monthNames = [
  'JANVIER', 'FÉVRIER', 'MARS', 'AVRIL', 'MAI', 'JUIN',
  'JUILLET', 'AOÛT', 'SEPTEMBRE', 'OCTOBRE', 'NOVEMBRE', 'DÉCEMBRE',
];

export function monthCalendarHtml(installments, { action = null, orderId = '', today = todayIso() } = {}) {
  const list = (installments || []).filter((item) => item.dueDate);
  if (!list.length) return '<p class="admin-empty">Aucune échéance.</p>';
  const byDate = new Map(list.map((item) => [item.dueDate, item]));
  const firstDate = list.reduce((min, item) => (item.dueDate < min ? item.dueDate : min), list[0].dueDate);
  const lastDate = list.reduce((max, item) => (item.dueDate > max ? item.dueDate : max), list[0].dueDate);
  const startYear = Number(firstDate.slice(0, 4));
  const endYear = Number(lastDate.slice(0, 4));
  const endMonth = Number(lastDate.slice(5, 7));
  let year = startYear;
  let month = Number(firstDate.slice(5, 7));
  const blocks = [];

  while (year < endYear || (year === endYear && month <= endMonth)) {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const cells = [];
    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const installment = byDate.get(iso);
      const inner = `<span class="cal-num">${day}</span>`;
      if (!installment) {
        cells.push(`<div class="cal-day is-off" aria-hidden="true">${inner}</div>`);
        continue;
      }
      const paid = installment.status === 'paid';
      const late = !paid && installment.late;
      const classes = ['cal-day', 'is-scheduled', paid ? 'is-paid' : late ? 'is-late' : 'is-due'];
      if (iso === today) classes.push('is-today');
      const title = paid
        ? `Jour ${day} payé le ${formatShortDate(installment.paidAt)} · ${formatMoneyShort(installment.amount)}`
        : `Jour ${day} · ${formatMoneyShort(installment.amount)} · ${late ? 'en retard' : 'à encaisser'}`;
      const content = `${inner}${paid ? '<span class="cal-cross" aria-hidden="true"></span>' : ''}`;
      const className = classes.join(' ');
      const safeTitle = escapeHtml(title);
      if (!paid && action === 'cash') {
        cells.push(`<button type="button" class="${className}" data-calendar-installment="${escapeHtml(installment.id)}" title="${safeTitle}" aria-label="${safeTitle}">${content}</button>`);
      } else if (!paid && action === 'pay') {
        cells.push(`<button type="button" class="${className}" data-pay-installment="${escapeHtml(installment.id)}" data-order-id="${escapeHtml(orderId)}" title="${safeTitle}" aria-label="${safeTitle}">${content}</button>`);
      } else {
        cells.push(`<div class="${className}" title="${safeTitle}" aria-label="${safeTitle}">${content}</div>`);
      }
    }
    const yearLabel = endYear !== startYear ? ` <small>${year}</small>` : '';
    blocks.push(`
      <div class="cal-month">
        <h4>${monthNames[month - 1]}${yearLabel}</h4>
        <div class="cal-grid" role="group" aria-label="${monthNames[month - 1]} ${year}">${cells.join('')}</div>
      </div>
    `);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return `<div class="cal-months">${blocks.join('')}</div>`;
}

export function ficheSheetHtml(order, {
  mode = 'client',
  action = null,
  orderId = '',
  kitEditable = false,
} = {}) {
  const kit = order.kit || '';
  const frequency = order.tontine?.frequency || 'weekly';
  const daily = frequency === 'daily';
  const unitMany = daily ? 'jours' : 'échéances';
  const isPlural = order.paidCount > 1;
  const paidNoun = isPlural ? unitMany : daily ? 'jour' : 'échéance';
  const paidBase = mode === 'admin' ? 'encaissé' : 'payé';
  const paidText = daily ? `${paidBase}${isPlural ? 's' : ''}` : `${paidBase}e${isPlural ? 's' : ''}`;
  const haystack = `${order.tontine?.slug || ''} ${order.tontine?.name || ''}`.toLowerCase();
  const slogan = haystack.includes('valentin')
    ? '« Offrez l’Amour, On s’occupe du Reste. »'
    : '« Chaque cotisation rapproche du lot. »';
  const clientLine = order.client?.phone
    ? `${order.reference} · ${order.client.phone}`
    : order.reference;
  const kitHtml = kitEditable
    ? `
      <button class="kit-choice${kit === 'Homme' ? ' is-checked' : ''}" type="button" data-set-kit="Homme" title="Définir le kit Homme">Homme</button>
      <em>/</em>
      <button class="kit-choice${kit === 'Femme' ? ' is-checked' : ''}" type="button" data-set-kit="Femme" title="Définir le kit Femme">Femme</button>
    `
    : `
      <span class="kit-choice kit-choice-static${kit === 'Homme' ? ' is-checked' : ''}">Homme</span>
      <em>/</em>
      <span class="kit-choice kit-choice-static${kit === 'Femme' ? ' is-checked' : ''}">Femme</span>
    `;

  return `
    <div class="fiche-paper${mode === 'client' ? ' fiche-paper-inline' : ''}">
      <div class="fiche-paper-head">
        <span class="fiche-brand">T.FOA · Tontine &amp; crochet</span>
        <h3>FICHE D’INSCRIPTION</h3>
      </div>
      <div class="fiche-fields">
        <div class="fiche-field"><span>Nom et Prénom</span><b>${escapeHtml(order.client?.name || '—')}</b></div>
        <div class="fiche-field"><span>Numéro du client</span><b>${escapeHtml(clientLine)}</b></div>
        <div class="fiche-field"><span>Montant de la Cotisation</span><b>${formatMoney(order.installmentAmount)}</b></div>
        <div class="fiche-field fiche-kits">
          <span>Kits</span>
          ${kitHtml}
          ${kit ? '' : '<small>Non précisé</small>'}
        </div>
      </div>
      <div class="fiche-title">
        <span>${escapeHtml(order.tontine?.name || '').toUpperCase()}</span>
        <small>${formatMoneyShort(order.installmentAmount)} × ${order.installmentCount} ${unitMany} · ${frequencyLabel(frequency)}</small>
      </div>
      ${monthCalendarHtml(order.installments, { action, orderId })}
      <div class="fiche-progress">${order.paidCount}/${order.installmentCount} ${paidNoun} ${paidText} · reste ${formatMoneyShort(order.remainingAmount)}</div>
      <div class="fiche-foot">
        <p class="fiche-slogan">${slogan}</p>
        <p class="fiche-warning">AUCUN REMBOURSEMENT N’EST POSSIBLE APRÈS LE DÉBUT DES COTISATIONS !!!</p>
      </div>
    </div>
  `;
}

export function debounce(fn, wait = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export function safeNextUrl(value, fallback = '/espace') {
  if (!value) return fallback;
  try {
    const decoded = decodeURIComponent(value);
    if (decoded.startsWith('/') && !decoded.startsWith('//')) return decoded;
  } catch {
    // ignore malformed values
  }
  return fallback;
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function addDaysIso(value, days) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function addMonthsIso(value, months) {
  const date = new Date(`${value}T00:00:00Z`);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  date.setUTCDate(Math.min(day, end.getUTCDate()));
  return date.toISOString().slice(0, 10);
}
