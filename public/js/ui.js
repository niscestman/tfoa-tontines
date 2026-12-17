export function icon(name, size = 18, className = '') {
  return `<svg width="${size}" height="${size}" class="${className}" aria-hidden="true"><use href="/assets/icons.svg#${name}"></use></svg>`;
}

export function q(selector, scope = document) {
  return scope.querySelector(selector);
}

export function qa(selector, scope = document) {
  return [...scope.querySelectorAll(selector)];
}

export function toast(message, type = 'success', timeout = 4200) {
  const stack = q('#toast-stack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast${type === 'error' ? ' is-error' : ''}`;
  el.innerHTML = `${icon(type === 'error' ? 'alert' : 'check', 17)}<span></span>`;
  el.querySelector('span').textContent = message;
  stack.append(el);
  window.setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    window.setTimeout(() => el.remove(), 250);
  }, timeout);
}

export function setFormError(element, message = '') {
  if (!element) return;
  element.textContent = message;
  element.hidden = !message;
}

export function setButtonLoading(button, loading, loadingLabel = 'Traitement…') {
  if (!button) return;
  if (button.classList.contains('cal-day')) {
    button.disabled = loading;
    button.classList.toggle('is-loading', loading);
    return;
  }
  if (loading) {
    if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
    button.disabled = true;
    button.textContent = loadingLabel;
  } else {
    button.disabled = false;
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
  }
}

export function initDialogs() {
  qa('[data-close-dialog]').forEach((button) => {
    button.addEventListener('click', () => {
      const dialog = button.closest('dialog');
      if (dialog) dialog.close();
    });
  });
  qa('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  });
}

export function initReveals() {
  const elements = qa('.reveal');
  if (!elements.length) return;

  document.documentElement.classList.add('anim');

  let observer = null;
  const reveal = (element) => {
    element.classList.add('is-visible');
    observer?.unobserve(element);
  };

  // Safety net: jumps (scrollbar drag, End key, anchors) can skip a section,
  // so also reveal anything that is already inside the viewport.
  const checkInView = () => {
    const limit = window.innerHeight * 0.94;
    for (const element of elements) {
      if (element.classList.contains('is-visible')) continue;
      const rect = element.getBoundingClientRect();
      if (rect.top < limit && rect.bottom > 0) reveal(element);
    }
  };

  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) reveal(entry.target);
      }
    }, { threshold: 0.1, rootMargin: '0px 0px -6% 0px' });
    elements.forEach((element) => observer.observe(element));
  }

  let ticking = false;
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(() => {
      ticking = false;
      checkInView();
    });
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  checkInView();
}

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function isMobile() {
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent) || window.matchMedia('(max-width: 720px)').matches;
}

export function initPwa() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // The app remains usable without offline support.
      });
    });
  }

  const banner = q('#install-banner');
  const closeButton = q('#install-close');
  const installButton = q('#install-btn');
  const headerButton = q('#install-header-btn');
  if (!banner && !headerButton) return;

  let deferredPrompt = null;
  let dismissed = false;
  try {
    dismissed = localStorage.getItem('tfoa-install-dismissed') === '1';
  } catch {
    dismissed = false;
  }

  const showBanner = () => {
    if (!banner || dismissed || isStandalone()) return;
    banner.hidden = false;
    document.body.classList.add('has-install-banner');
    if (headerButton) headerButton.hidden = false;
  };

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    showBanner();
  });

  window.addEventListener('appinstalled', () => {
    banner?.setAttribute('hidden', '');
    document.body.classList.remove('has-install-banner');
    toast('T.FOA a été installé sur votre appareil.');
  });

  if (!dismissed && !isStandalone() && isIos() && isMobile()) {
    window.setTimeout(showBanner, 2500);
  }

  if (headerButton && !isStandalone()) headerButton.hidden = false;

  const promptInstall = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      deferredPrompt = null;
      if (choice.outcome === 'accepted') {
        banner?.setAttribute('hidden', '');
        document.body.classList.remove('has-install-banner');
      }
      return;
    }
    if (isIos()) {
      window.alert('Pour installer T.FOA sur iPhone : ouvrez le bouton Partager de Safari, puis choisissez « Sur l’écran d’accueil ».');
      return;
    }
    toast('Utilisez le menu de votre navigateur puis « Installer l’application » ou « Ajouter à l’écran d’accueil ».', 'success', 6500);
  };

  installButton?.addEventListener('click', promptInstall);
  headerButton?.addEventListener('click', promptInstall);
  closeButton?.addEventListener('click', () => {
    dismissed = true;
    try {
      localStorage.setItem('tfoa-install-dismissed', '1');
    } catch {
      // ignore
    }
    banner?.setAttribute('hidden', '');
    document.body.classList.remove('has-install-banner');
  });
}
