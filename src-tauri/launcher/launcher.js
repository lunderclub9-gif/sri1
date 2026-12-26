(function () {
  const KEY_URL = 'revetement_server_url';

  const loadingSection = document.getElementById('loadingSection');
  const loadingMsg = document.getElementById('loadingMsg');
  const errorSection = document.getElementById('errorSection');
  const errorMsg = document.getElementById('errorMsg');
  const retryBtn = document.getElementById('retryBtn');

  const adminPanel = document.getElementById('adminPanel');
  const urlInput = document.getElementById('serverUrl');
  const resetDefaultBtn = document.getElementById('resetDefaultBtn');
  const saveAdminBtn = document.getElementById('saveAdminBtn');
  const adminStatus = document.getElementById('adminStatus');

  const isAdminConfigMode = window.location.search.includes('configure=1');

  function isLocalHost(hostname) {
    const h = (hostname || '').toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]') return true;
    if (/^10\./.test(h) || /^192\.168\./.test(h)) return true;
    const m172 = h.match(/^172\.(\d{1,3})\./);
    if (m172) {
      const octet = Number(m172[1]);
      return octet >= 16 && octet <= 31;
    }
    return false;
  }

  function normalizeUrl(raw) {
    const trimmed = (raw || '').trim().replace(/\/+$/, '');
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return {
        url: parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname),
        protocol: parsed.protocol,
        hostname: parsed.hostname,
      };
    } catch {
      return null;
    }
  }

  function showLoading(text) {
    loadingMsg.textContent = text || 'Ouverture sécurisée de votre espace entreprise…';
    loadingSection.classList.remove('hidden');
    errorSection.classList.add('hidden');
    adminPanel.classList.remove('visible');
  }

  function showError(text) {
    errorMsg.textContent = text || 'Connexion au service indisponible. Vérifiez l’adresse du serveur et votre réseau.';
    loadingSection.classList.add('hidden');
    errorSection.classList.remove('hidden');
    retryBtn.disabled = false;
  }

  function showSetupForm(initialMessage) {
    loadingSection.classList.add('hidden');
    errorSection.classList.add('hidden');
    adminPanel.classList.add('visible');
    urlInput.value = getSavedTargetUrl() || '';
    if (initialMessage) {
      setAdminStatus(initialMessage, '');
    }
  }

  function setAdminStatus(text, kind) {
    adminStatus.textContent = text;
    adminStatus.className = 'message' + (kind ? ' ' + kind : '');
  }

  async function probeServer(parsed) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const headers = {};
      const host = parsed.hostname.toLowerCase();
      if (host === 'zrok.io' || host.endsWith('.zrok.io')) {
        headers['skip_zrok_interstitial'] = '1';
      }
      const res = await fetch(parsed.url + '/api/health', {
        headers,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
      });
      if (!res.ok) {
        return {
          ok: false,
          error: 'Impossible de contacter le serveur pour le moment. Vérifiez l’adresse et réessayez.',
        };
      }
      const data = await res.json();
      if (data && data.service === 'revetement-erp' && data.status === 'ok') {
        return { ok: true };
      }
      return {
        ok: false,
        error: 'Le service joint ne correspond pas à un serveur REVÊTEMENT ERP valide.',
      };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return {
          ok: false,
          error: 'Le serveur met trop de temps à répondre. Vérifiez votre réseau et réessayez.',
        };
      }
      return {
        ok: false,
        error: 'Connexion impossible. Vérifiez l’adresse du serveur entreprise et le certificat HTTPS.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function connectToTarget(rawUrl) {
    const parsed = normalizeUrl(rawUrl);
    if (!parsed || (parsed.protocol === 'http:' && !isLocalHost(parsed.hostname))) {
      showSetupForm('Configurez l’adresse de votre serveur REVÊTEMENT ERP (HTTPS distant ou réseau local).');
      return;
    }

    retryBtn.disabled = true;
    showLoading('Ouverture sécurisée de votre espace entreprise…');

    const check = await probeServer(parsed);
    if (!check.ok) {
      showError(check.error);
      adminPanel.classList.add('visible');
      urlInput.value = parsed.url;
      return;
    }
    window.location.href = parsed.url;
  }

  function getDefaultTargetUrl() {
    const parsed = normalizeUrl(window.REVETEMENT_DEFAULT_SERVER_URL || '');
    if (parsed && (parsed.protocol === 'https:' || isLocalHost(parsed.hostname))) {
      return parsed.url;
    }
    return '';
  }

  function getSavedTargetUrl() {
    try {
      const saved = localStorage.getItem(KEY_URL);
      const parsed = normalizeUrl(saved);
      if (parsed && (parsed.protocol === 'https:' || isLocalHost(parsed.hostname))) {
        return parsed.url;
      }
    } catch {
      // Ignore storage access errors
    }
    return getDefaultTargetUrl();
  }

  retryBtn.addEventListener('click', () => {
    const target = getSavedTargetUrl();
    if (target) {
      void connectToTarget(target);
    } else {
      showSetupForm('Saisissez l’adresse de votre serveur entreprise pour démarrer.');
    }
  });

  resetDefaultBtn.addEventListener('click', () => {
    try {
      localStorage.removeItem(KEY_URL);
    } catch {
      // Ignore storage errors
    }
    urlInput.value = 'http://localhost:3000';
    setAdminStatus('Adresse locale proposée (http://localhost:3000). Adaptez-la à votre serveur puis enregistrez.', '');
  });

  saveAdminBtn.addEventListener('click', async () => {
    const parsed = normalizeUrl(urlInput.value);
    if (!parsed) {
      setAdminStatus('Veuillez saisir une adresse serveur valide (ex. https://erp.votre-entreprise.dz).', 'err');
      return;
    }
    if (parsed.protocol === 'http:' && !isLocalHost(parsed.hostname)) {
      setAdminStatus('Par sécurité, utilisez HTTPS pour tout accès distant hors réseau local.', 'err');
      return;
    }
    saveAdminBtn.disabled = true;
    setAdminStatus('Vérification de la connexion au serveur…', '');
    const check = await probeServer(parsed);
    if (!check.ok) {
      setAdminStatus(check.error, 'err');
      saveAdminBtn.disabled = false;
      return;
    }
    try {
      localStorage.setItem(KEY_URL, parsed.url);
    } catch {
      // Ignore storage errors
    }
    setAdminStatus('Connexion vérifiée. Ouverture de votre espace entreprise…', 'ok');
    window.location.href = parsed.url;
  });

  const savedUrl = getSavedTargetUrl();
  if (isAdminConfigMode || !savedUrl) {
    showSetupForm(
      isAdminConfigMode
        ? 'Modifiez l’adresse du serveur de votre entreprise puis cliquez sur « Vérifier et enregistrer ».'
        : 'Première installation : saisissez l’adresse du serveur REVÊTEMENT ERP de votre entreprise.'
    );
  } else {
    void connectToTarget(savedUrl);
  }
})();
