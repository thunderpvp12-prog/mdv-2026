(() => {
  'use strict';

  const CFG = Object.assign({
    TITLE: 'Bolão Mega da Virada 2026',
    SUBTITLE: 'Escolha seus 8 jogos, acompanhe o PIX da galera e confira o resultado ao vivo no topo.',
    APPS_SCRIPT_URL: '',
    QUOTA_VALUE: 48,
    GAME_PRICE: 6,
    GAMES_PER_PERSON: 8,
    NUMBERS_PER_GAME: 6,
    LOCK_SUBMITTED_BETS: true,
    PIX_KEY: '',
    PIX_RECEIVER: 'Organizador do Bolão',
    PROOF_DOC_URL: '',
    PROOF_DOC_NOTE: '',
    DRAW_DATETIME: '2026-12-31T20:00:00-03:00',
    AUTO_REFRESH_SECONDS: 45
  }, window.BOLAO_CONFIG || {});

  const IS_DEMO = !String(CFG.APPS_SCRIPT_URL || '').trim();
  const IS_LOCAL_PREVIEW = (
    window.location.protocol === 'file:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1'
  );
  const LS_DEMO_KEY = 'mega_virada_demo_state_v1';
  const LS_AUTH_KEY = 'mega_virada_auth_v1';
  const LS_ACTIVE_USER = 'mega_virada_active_user_v2';
  const FETCH_TIMEOUT_MS = 15000;

  if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
    const s = document.createElement('script');
    s.src = 'https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js';
    s.defer = true;
    document.head.appendChild(s);
  }

  const state = {
    participants: [],
    config: { resultado: [], apostasEncerradas: false, comprovanteUrl: '', comprovanteNota: '', atualizadoEm: '' },
    groupAuth: null, // { login, password } validado no servidor e salvo localmente no navegador do usuário
    activeUserName: '',
    localTestResult: null, // exclusivo para teste local (localhost / file://)
    activeTab: 'bet',
    activeSlot: 0,
    draftGames: createEmptyGames(),
    adminUnlocked: false,
    adminPassword: '',
    adminDraftResult: [],
    auditHash: '',
    isLoading: false,
    confettiPlayedFor: ''
  };

  const $ = (id) => document.getElementById(id);

  function createEmptyGames() {
    return Array.from({ length: CFG.GAMES_PER_PERSON }, () => []);
  }

  /* ==================== ROTA ADMIN EXCLUSIVA VIA URL (#admin ou ?admin) ==================== */
  function isAdminUrlRequested() {
    const hash = window.location.hash.toLowerCase();
    const params = new URLSearchParams(window.location.search);
    return hash === '#admin' || hash.startsWith('#admin?') || params.has('admin');
  }

  function clearAdminFromUrl() {
    const url = new URL(window.location.href);
    url.searchParams.delete('admin');
    if (url.hash.toLowerCase().startsWith('#admin')) url.hash = '';
    window.history.replaceState({}, '', url.toString());
  }

  /* ==================== UTILITÁRIOS ==================== */
  const pad2 = (n) => (n < 10 ? '0' + n : String(n));

  function normalizeName(str) {
    return String(str || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');
  }

  function getInitials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatMoney(v) {
    return 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function generateRandomGame(existing = [], avoidKeys = new Set()) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const set = new Set(existing);
      while (set.size < CFG.NUMBERS_PER_GAME) set.add(Math.floor(Math.random() * 60) + 1);
      const arr = Array.from(set).sort((a, b) => a - b);
      if (!avoidKeys.has(arr.join('-'))) return arr;
    }
    const fallback = new Set(existing);
    while (fallback.size < CFG.NUMBERS_PER_GAME) fallback.add(Math.floor(Math.random() * 60) + 1);
    return Array.from(fallback).sort((a, b) => a - b);
  }

  function getActiveResult() {
    if (IS_LOCAL_PREVIEW && Array.isArray(state.localTestResult) && state.localTestResult.length === CFG.NUMBERS_PER_GAME) {
      return { numbers: state.localTestResult, isLocalTest: true };
    }
    if (Array.isArray(state.config.resultado) && state.config.resultado.length === CFG.NUMBERS_PER_GAME) {
      return { numbers: state.config.resultado, isLocalTest: false };
    }
    return { numbers: [], isLocalTest: false };
  }

  function getActiveParticipant() {
    const norm = normalizeName(state.activeUserName);
    if (!norm) return null;
    return state.participants.find(p => normalizeName(p.nome) === norm) || null;
  }

  function countHits(game, drawnSet) {
    let hits = 0;
    for (const n of game) if (drawnSet.has(n)) hits++;
    return hits;
  }

  function countNearMisses(game, drawnSet) {
    let near = 0;
    for (const n of game) {
      if (!drawnSet.has(n) && (drawnSet.has(n - 1) || drawnSet.has(n + 1))) near++;
    }
    return near;
  }

  function getMemeProfile(bestHits, totalHits, isLanterna, seedIdx = 0) {
    if (bestHits >= 6) {
      return { tag: '🤑 BILIONÁRIO NO SIGILO', quote: 'Já cancelou a assinatura da CLT. Se quiser falar com ele agora é só pelo advogado.' };
    }
    if (bestHits === 5) {
      return { tag: '🔥 QUINA NA CONTA', quote: 'Cravou a Quina! Faltou 1 bolinha pro bilhão, mas já caiu um dinheiro grosso pra quitar o ano e sobrar.' };
    }
    if (bestHits === 4) {
      return { tag: '🍕 QUADRA NA CONTA', quote: 'Acertou a Quadra! Na regra nova da Caixa dividido em 7 paga um X-Tudo com refri e olhe lá.' };
    }
    if (bestHits === 3) {
      const quotes = [
        'Bateu na trave da Quadra e ganhou exatamente R$ 0. Vai dormir remoendo essa 1 bola.',
        'Faltou 1 bola pro dinheiro. Agora é aceitar a derrota calado e voltar pro trampo dia 2.',
        'Acertou metade da Mega e levou o mesmo prêmio de quem não jogou nada.'
      ];
      return { tag: '😭 QUASE GANHOU (PERDEU)', quote: quotes[seedIdx % quotes.length] };
    }
    if (bestHits === 2) {
      const quotes = [
        'Já pode avisar os credores que deu ruim no investimento de hoje.',
        'Acertou 2 números. Faltou pouco... só mais 4 mesmo.',
        'Gastou R$ 48 pra acertar 2. Vai ter que bater ponto dia 2 sorrindo.',
        'Não ganhou nada e vai ter que adiar os planos de 2027.'
      ];
      return {
        tag: isLanterna ? '🤡 PATROCINOU A CAIXA' : '🤡 CLT ATIVADA',
        quote: quotes[seedIdx % quotes.length]
      };
    }
    if (bestHits === 1) {
      const quotes = [
        '1 acerto em 48 números. Era melhor ter jogado os R$ 48 no tigrinho.',
        'Pagou R$ 48 de caridade pra Caixa e levou 1 bola de brinde por pena.',
        'Acertou 1 de misericórdia. Já deixa a marmita pronta pro dia 2.'
      ];
      return { tag: '💀 DOAÇÃO PRA CAIXA', quote: quotes[seedIdx % quotes.length] };
    }
    if (totalHits === 0) {
      return { tag: '🧊 ERROU SÓ 6', quote: 'Quase ganhou na Mega da Virada, errou só 6 números. Lenda negativa.' };
    }
    return { tag: '🫠 DEU RUIM', quote: 'Ano que vem tenta de novo.' };
  }

  function computeResenhaAnalytics(numbers) {
    const drawnSet = new Set(numbers);
    const activeParticipants = state.participants.filter(p => (p.jogos || []).length > 0);

    // Cobertura combinada: quais dezenas sorteadas apareceram em pelo menos 1 jogo do bolão
    const coverage = numbers.map(num => {
      const owners = new Set();
      let occurrences = 0;
      for (const p of activeParticipants) {
        for (const g of p.jogos) {
          if (g.includes(num)) {
            occurrences++;
            owners.add(p.nome);
          }
        }
      }
      return { num, occurrences, owners: Array.from(owners) };
    });
    const coveredCount = coverage.filter(c => c.occurrences > 0).length;

    // Ranking individual
    const rows = activeParticipants
      .map(p => {
        let bestHits = -1;
        let bestGame = [];
        let totalHits = 0;
        let totalNear = 0;
        let bestCount = 0;

        for (const g of p.jogos) {
          const h = countHits(g, drawnSet);
          totalHits += h;
          totalNear += countNearMisses(g, drawnSet);
          if (h > bestHits) { bestHits = h; bestGame = g; bestCount = 1; }
          else if (h === bestHits) bestCount++;
        }
        return {
          participant: p,
          bestHits: Math.max(0, bestHits),
          bestCount,
          bestGame,
          totalHits,
          totalNear
        };
      })
      .toSorted((a, b) =>
        b.bestHits - a.bestHits ||
        b.bestCount - a.bestCount ||
        b.totalHits - a.totalHits ||
        a.participant.nome.localeCompare(b.participant.nome, 'pt-BR')
      );

    // Prêmios da Resenha
    const visionary = rows.toSorted((a, b) => b.totalHits - a.totalHits || b.bestHits - a.bestHits)[0] || null;
    const coldFoot = rows.toSorted((a, b) => a.totalHits - b.totalHits || a.bestHits - b.bestHits)[0] || null;
    const nearKing = rows.toSorted((a, b) => b.totalNear - a.totalNear || b.totalHits - a.totalHits)[0] || null;

    return { coverage, coveredCount, rows, visionary, coldFoot, nearKing };
  }

  function getPrizeLabel(hits) {
    if (hits >= 6) return { text: 'SENA (6)', cls: 'pill-prize' };
    if (hits === 5) return { text: 'QUINA (5)', cls: 'pill-prize' };
    if (hits === 4) return { text: 'QUADRA (4)', cls: 'pill-gold' };
    if (hits === 3) return { text: '3 acertos', cls: 'pill-green' };
    return { text: `${hits} ${hits === 1 ? 'acerto' : 'acertos'}`, cls: 'pill-muted' };
  }

  /* ==================== TOP-LAYER HELPERS (<dialog> + [popover]) ==================== */
  let supportsDisplayTransition;
  function canTransitionDisplay() {
    if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
    if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) return false;
    const probe = document.createElement('div');
    probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = 'none';
    supportsDisplayTransition = getComputedStyle(probe).display === 'block';
    probe.remove();
    return supportsDisplayTransition;
  }

  function supportsTopLayerExit() {
    return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
  }

  async function closeTopLayer(element, returnVal) {
    if (!supportsTopLayerExit()) {
      element.setAttribute('data-closing', '');
      const animations = element.getAnimations?.({ subtree: true }) ?? [];
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map(a => a.finished)),
          new Promise(r => setTimeout(r, 400))
        ]);
      }
      if (!element.hasAttribute('data-closing')) return;
      element.removeAttribute('data-closing');
    }
    if (element.tagName === 'DIALOG') element.close(returnVal);
    else if (typeof element.hidePopover === 'function') {
      try { element.hidePopover(); } catch (_) {}
    }
  }

  function initDialogLightDismissFallback() {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => { pressedOutside = isOutside(e, dialog); });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e, dialog)) closeTopLayer(dialog, 'cancel');
      });
    }
  }

  function confirmDialog({ title, message, confirmLabel = 'Confirmar', danger = false }) {
    const dialog = $('confirmDialog');
    const acceptBtn = $('confirmDialogAccept');
    $('confirmDialogTitle').textContent = title;
    $('confirmDialogMessage').textContent = message;
    acceptBtn.textContent = confirmLabel;
    acceptBtn.className = 'btn ' + (danger ? 'btn-danger-solid' : 'btn-primary');

    const { promise, resolve } = Promise.withResolvers
      ? Promise.withResolvers()
      : (() => { let res; const p = new Promise(r => { res = r; }); return { promise: p, resolve: res }; })();

    const onClose = () => {
      const accepted = dialog.returnValue === 'confirm';
      dialog.returnValue = '';
      dialog.removeEventListener('close', onClose);
      resolve(accepted);
    };
    dialog.addEventListener('close', onClose);
    dialog.showModal();
    return promise;
  }

  let activeToast = null;
  function announceSR(msg) {
    if (typeof document.ariaNotify === 'function') { document.ariaNotify(msg); return; }
    const live = $('srLiveRegion');
    if (live) {
      live.textContent = '';
      requestAnimationFrame(() => { live.textContent = msg; });
    }
  }

  function toast(msg, type = 'ok') {
    if ($('confirmDialog')?.open) return;
    if (activeToast) { try { activeToast.remove(); } catch (_) {} activeToast = null; }

    const el = document.createElement('div');
    el.setAttribute('popover', 'manual');
    el.className = 'toast' + (type === 'error' ? ' toast-error' : type === 'gold' ? ' toast-gold' : '');

    const textSpan = document.createElement('span');
    textSpan.textContent = msg;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'Fechar notificação');
    closeBtn.textContent = '×';

    el.replaceChildren(textSpan, closeBtn);
    $('toastRegion').appendChild(el);
    activeToast = el;

    const dismiss = async () => {
      if (!el.isConnected) return;
      await closeTopLayer(el);
      el.remove();
      if (activeToast === el) activeToast = null;
    };
    closeBtn.addEventListener('click', dismiss);

    if (typeof el.showPopover === 'function') { try { el.showPopover(); } catch (_) {} }
    else el.classList.add(':popover-open');

    announceSR(msg);
    let timer = setTimeout(dismiss, 3400);
    el.addEventListener('focusin', () => clearTimeout(timer));
    el.addEventListener('focusout', () => { timer = setTimeout(dismiss, 2000); });
  }

  /* ==================== BACKEND (SHEETS OU DEMO) ==================== */
  function createInitialDemoState() {
    const now = new Date().toISOString();
    const mkGames = () => {
      const used = new Set();
      return Array.from({ length: CFG.GAMES_PER_PERSON }, () => {
        const g = generateRandomGame([], used);
        used.add(g.join('-'));
        return g;
      });
    };
    return {
      participants: [
        { id: 'demo_1', nome: 'Lucas', fezPix: true, pixConfirmadoAdmin: true, jogos: mkGames(), isExtraPool: false, atualizadoEm: now },
        { id: 'demo_2', nome: 'Mariana', fezPix: true, pixConfirmadoAdmin: false, jogos: mkGames(), isExtraPool: false, atualizadoEm: now },
        { id: 'demo_3', nome: 'Rafael', fezPix: false, pixConfirmadoAdmin: false, jogos: mkGames(), isExtraPool: false, atualizadoEm: now }
      ],
      config: { resultado: [], apostasEncerradas: false, atualizadoEm: now }
    };
  }

  function loadDemoState() {
    try {
      const raw = localStorage.getItem(LS_DEMO_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    const fresh = createInitialDemoState();
    localStorage.setItem(LS_DEMO_KEY, JSON.stringify(fresh));
    return fresh;
  }

  function saveDemoState(data) {
    localStorage.setItem(LS_DEMO_KEY, JSON.stringify(data));
  }

  function getTimeoutSignal() {
    return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(FETCH_TIMEOUT_MS)
      : undefined;
  }

  async function apiGetState() {
    if (IS_DEMO) return { ok: true, ...loadDemoState() };
    const endpoint = new URL(CFG.APPS_SCRIPT_URL, window.location.href);
    endpoint.searchParams.set('_t', String(Date.now()));
    const res = await fetch(endpoint, { method: 'GET', redirect: 'follow', signal: getTimeoutSignal() });
    if (!res.ok) throw new Error('Erro ao conectar com a planilha (' + res.status + ')');
    return await res.json();
  }

  async function apiPost(payload) {
    if (IS_DEMO) return handleDemoPost(payload);
    const auth = state.groupAuth || readStoredGroupAuth() || { login: '', password: '' };
    const body = Object.assign({ groupLogin: auth.login, groupPassword: auth.password }, payload);
    const res = await fetch(CFG.APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
      signal: getTimeoutSignal()
    });
    if (!res.ok) throw new Error('Erro ao salvar na planilha (' + res.status + ')');
    const data = await res.json();
    if (!data.ok && !payload.adminPassword && typeof data.error === 'string' && data.error.toLowerCase().includes('login ou senha')) {
      localStorage.removeItem(LS_AUTH_KEY);
      localStorage.removeItem(LS_ACTIVE_USER);
      state.groupAuth = null;
      state.activeUserName = '';
      showScreen('login');
      const errEl = $('loginError');
      errEl.textContent = 'A senha do bolão foi alterada ou expirou. Entre novamente.';
      errEl.classList.remove('hidden');
      throw new Error('Sessão expirada. Faça login com a nova senha.');
    }
    return data;
  }

  async function verifyGroupOnServer(login, password) {
    if (IS_DEMO) {
      return Boolean(login && password);
    }
    const res = await fetch(CFG.APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'verifyGroup',
        groupLogin: login,
        groupPassword: password
      }),
      redirect: 'follow',
      signal: getTimeoutSignal()
    });
    if (!res.ok) throw new Error('Erro ao validar login (' + res.status + ')');
    const data = await res.json();
    if (data.ok) return true;
    return typeof data.error === 'string' && data.error.includes('verifyGroup');
  }

  async function verifyAdminOnServer(password) {
    if (IS_DEMO) {
      return Boolean(password);
    }
    const res = await fetch(CFG.APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'verifyAdmin',
        groupLogin: '',
        groupPassword: '',
        adminPassword: password
      }),
      redirect: 'follow',
      signal: getTimeoutSignal()
    });
    if (!res.ok) throw new Error('Erro ao verificar senha (' + res.status + ')');
    const data = await res.json();
    // Aceita tanto ok:true quanto retorno pós-autenticação de ação desconhecida (compatível com Code.gs já implantado)
    if (data.ok) return true;
    return typeof data.error === 'string' && data.error.includes('verifyAdmin');
  }

  function handleDemoPost(body) {
    const db = loadDemoState();
    const now = new Date().toISOString();
    const isAdmin = Boolean(body.adminPassword);

    if (body.action === 'upsertParticipant') {
      if (db.config.apostasEncerradas && !isAdmin) return { ok: false, error: 'Apostas encerradas.' };
      const nome = String(body.nome || '').trim();
      if (!nome) return { ok: false, error: 'Informe seu nome.' };
      const norm = normalizeName(nome);
      const idx = db.participants.findIndex(p => (body.id && p.id === body.id) || normalizeName(p.nome) === norm);
      if (idx >= 0) {
        const cur = db.participants[idx];
        db.participants[idx] = {
          ...cur,
          nome,
          fezPix: Boolean(body.fezPix),
          jogos: Array.isArray(body.jogos) ? body.jogos : cur.jogos,
          isExtraPool: Boolean(body.isExtraPool) || cur.isExtraPool,
          atualizadoEm: now
        };
      } else {
        db.participants.push({
          id: 'p_' + Math.random().toString(36).slice(2, 10),
          nome,
          fezPix: Boolean(body.fezPix),
          pixConfirmadoAdmin: false,
          jogos: Array.isArray(body.jogos) ? body.jogos : [],
          isExtraPool: Boolean(body.isExtraPool) && isAdmin,
          atualizadoEm: now
        });
      }
    } else if (body.action === 'togglePix') {
      const norm = normalizeName(body.nome);
      const match = db.participants.find(p => (body.id && p.id === body.id) || normalizeName(p.nome) === norm);
      if (!match) return { ok: false, error: 'Participante não encontrado.' };
      match.fezPix = Boolean(body.fezPix);
      match.atualizadoEm = now;
    } else if (body.action === 'setResult') {
      if (!isAdmin) return { ok: false, error: 'Senha inválida.' };
      db.config.resultado = Array.isArray(body.resultado) ? body.resultado : [];
      db.config.atualizadoEm = now;
    } else if (body.action === 'setLock') {
      if (!isAdmin) return { ok: false, error: 'Senha inválida.' };
      db.config.apostasEncerradas = Boolean(body.apostasEncerradas);
      db.config.atualizadoEm = now;
    } else if (body.action === 'setProof') {
      if (!isAdmin) return { ok: false, error: 'Senha inválida.' };
      db.config.comprovanteUrl = String(body.comprovanteUrl || '').trim();
      db.config.comprovanteNota = String(body.comprovanteNota || '').trim();
      db.config.atualizadoEm = now;
    } else if (body.action === 'adminTogglePix') {
      if (!isAdmin) return { ok: false, error: 'Senha inválida.' };
      const match = db.participants.find(p => p.id === body.id);
      if (!match) return { ok: false, error: 'Participante não encontrado.' };
      if (body.field === 'pixConfirmadoAdmin') {
        match.pixConfirmadoAdmin = Boolean(body.value);
        if (match.pixConfirmadoAdmin) match.fezPix = true;
      } else {
        match.fezPix = Boolean(body.value);
      }
      match.atualizadoEm = now;
    } else if (body.action === 'deleteParticipant') {
      if (!isAdmin) return { ok: false, error: 'Senha inválida.' };
      db.participants = db.participants.filter(p => p.id !== body.id);
    }

    saveDemoState(db);
    return { ok: true, ...db };
  }

  async function refreshState(silent = false) {
    try {
      state.isLoading = true;
      updateSyncBadge('Atualizando...');
      const res = await apiGetState();
      if (!res.ok) throw new Error(res.error || 'Erro ao carregar.');
      applyServerState(res);
      updateSyncBadge(IS_DEMO ? 'Prévia local' : 'Sheets ao vivo');
      if (!silent) toast('Dados atualizados.');
    } catch (err) {
      updateSyncBadge('Sem conexão');
      const msg = err?.name === 'TimeoutError' ? 'Tempo esgotado na planilha.' : (err?.message || 'Erro ao atualizar.');
      if (!silent) toast(msg, 'error');
    } finally {
      state.isLoading = false;
    }
  }

  function applyServerState(res) {
    state.participants = Array.isArray(res.participants) ? res.participants : [];
    state.config = Object.assign({ resultado: [], apostasEncerradas: false, comprovanteUrl: '', comprovanteNota: '', atualizadoEm: '' }, res.config || {});
    if (state.adminUnlocked && state.adminDraftResult.length === 0 && state.config.resultado.length === CFG.NUMBERS_PER_GAME) {
      state.adminDraftResult = [...state.config.resultado];
    }
    renderAll();
  }

  function updateSyncBadge(text) {
    $('syncBadgeText').textContent = text;
    $('syncBadge').classList.toggle('demo', IS_DEMO);
  }

  /* ==================== FLUXO: LOGIN -> ENTRADA -> APP (OU #admin VIA URL) ==================== */
  function readStoredGroupAuth() {
    try {
      const raw = localStorage.getItem(LS_AUTH_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.login && parsed.password) return parsed;
    } catch (_) {}
    return null;
  }

  function isLoggedIn() {
    const auth = readStoredGroupAuth();
    if (auth) {
      state.groupAuth = auth;
      return true;
    }
    return false;
  }

  function showScreen(screenName) {
    $('loginScreen').classList.toggle('hidden', screenName !== 'login');
    $('entryGateScreen').classList.toggle('hidden', screenName !== 'gate');
    $('appShell').classList.toggle('hidden', screenName !== 'app');
  }

  async function openAdminRoute() {
    $('demoBanner').classList.toggle('hidden', !IS_DEMO);
    $('adminDemoTools').classList.toggle('hidden', !IS_DEMO);
    $('adminDemoHint').classList.toggle('hidden', !IS_DEMO);
    await refreshState(true);
    showScreen('app');
    $('mainTabsBar').classList.add('hidden');
    switchTab('admin');
    renderAll();
  }

  async function enterAfterLogin() {
    $('demoBanner').classList.toggle('hidden', !IS_DEMO);
    $('gateDemoBanner').classList.toggle('hidden', !IS_DEMO);
    $('adminDemoTools').classList.toggle('hidden', !IS_DEMO);
    $('adminDemoHint').classList.toggle('hidden', !IS_DEMO);

    if (isAdminUrlRequested()) {
      await openAdminRoute();
      return;
    }

    await refreshState(true);

    const savedUser = localStorage.getItem(LS_ACTIVE_USER) || '';
    const existing = savedUser ? state.participants.find(p => normalizeName(p.nome) === normalizeName(savedUser)) : null;

    if (existing) {
      unlockAppForParticipant(existing.nome, (existing.jogos || []).length >= CFG.GAMES_PER_PERSON ? 'board' : 'bet');
    } else {
      state.activeUserName = '';
      showScreen('gate');
      renderEntryGate();
    }
  }

  function unlockAppForParticipant(nome, initialTab) {
    state.activeUserName = nome;
    localStorage.setItem(LS_ACTIVE_USER, nome);
    loadParticipantIntoBetBuilder(nome);
    showScreen('app');
    $('mainTabsBar').classList.remove('hidden');
    const p = getActiveParticipant();
    const targetTab = initialTab || ((p && (p.jogos || []).length >= CFG.GAMES_PER_PERSON) ? 'board' : 'bet');
    switchTab(targetTab);
    renderAll();
  }

  function returnToEntryGate() {
    localStorage.removeItem(LS_ACTIVE_USER);
    state.activeUserName = '';
    showScreen('gate');
    renderEntryGate();
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    const user = $('loginUser').value.trim().toLowerCase();
    const pass = $('loginPass').value;
    const errEl = $('loginError');
    const btn = $('loginForm').querySelector('button[type="submit"]');

    try {
      if (btn) { btn.disabled = true; btn.textContent = 'Entrando...'; }
      const ok = await verifyGroupOnServer(user, pass);
      if (ok) {
        state.groupAuth = { login: user, password: pass };
        localStorage.setItem(LS_AUTH_KEY, JSON.stringify(state.groupAuth));
        errEl.classList.add('hidden');
        enterAfterLogin();
      } else {
        errEl.textContent = 'Login ou senha incorretos.';
        errEl.classList.remove('hidden');
      }
    } catch (err) {
      errEl.textContent = err.message || 'Erro ao conectar. Tente novamente.';
      errEl.classList.remove('hidden');
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = 'Continuar para entrada <span aria-hidden="true">→</span>'; }
    }
  }

  function logout() {
    localStorage.removeItem(LS_AUTH_KEY);
    localStorage.removeItem(LS_ACTIVE_USER);
    state.groupAuth = null;
    state.activeUserName = '';
    state.adminUnlocked = false;
    state.adminPassword = '';
    $('loginPass').value = '';
    clearAdminFromUrl();
    showScreen('login');
  }

  /* ==================== TELA DE ENTRADA (PASSO 2) ==================== */
  function renderEntryGate() {
    const regular = state.participants
      .filter(p => !p.isExtraPool)
      .toSorted((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

    const quickBox = $('gateQuickReturn');
    const chipsEl = $('gateParticipantChips');
    if (regular.length > 0) {
      quickBox.classList.remove('hidden');
      const currentNorm = normalizeName($('gateNameInput').value);
      chipsEl.innerHTML = regular.map(p => `
        <button type="button" class="avatar-chip ${normalizeName(p.nome) === currentNorm ? 'is-selected' : ''}" data-gate-pick="${escapeHtml(p.nome)}">
          <span class="avatar-dot">${escapeHtml(getInitials(p.nome))}</span>
          <span>${escapeHtml(p.nome)}</span>
          ${p.fezPix ? '<span class="chip-pix-indicator" title="PIX feito"></span>' : ''}
        </button>
      `).join('');
    } else {
      quickBox.classList.add('hidden');
    }

    const stackEl = $('gateAvatarStack');
    const textEl = $('gateSocialText');
    if (regular.length === 0) {
      stackEl.replaceChildren();
      textEl.textContent = 'Seja o primeiro amigo a entrar no bolão!';
    } else {
      stackEl.innerHTML = regular.slice(0, 4).map(p => `<span>${escapeHtml(getInitials(p.nome))}</span>`).join('');
      const paid = regular.filter(p => p.fezPix).length;
      const totalMoney = regular.length * CFG.QUOTA_VALUE;
      textEl.textContent = `${regular.length} ${regular.length === 1 ? 'amigo entrou' : 'amigos entraram'} • ${paid} PIX • ${formatMoney(totalMoney)}`;
    }
  }

  /* ==================== RENDERIZAÇÃO GERAL ==================== */
  function renderAll() {
    renderEntryGate();
    $('lockedBanner').classList.toggle('hidden', !state.config.apostasEncerradas);
    renderUserChip();
    renderHero();
    renderRankingTable();
    renderHotNumbers();
    renderBetsGrid();
    renderProofSection();
    renderPixParticipantsList();
    renderBetBuilder();
    if (state.adminUnlocked) renderAdminPanel();
  }

  function renderUserChip() {
    const p = getActiveParticipant();
    const displayName = p ? p.nome : (state.activeUserName || 'Organizador');
    $('userChipAvatar').textContent = getInitials(displayName);
    $('userChipName').textContent = displayName;
    const pixEl = $('userChipPix');
    const paid = Boolean(p && p.fezPix);
    pixEl.textContent = paid ? 'PIX ✓' : 'PIX ?';
    pixEl.classList.toggle('is-paid', paid);

    if (p) {
      $('entryName').value = p.nome;
      $('entryPixCheck').checked = Boolean(p.fezPix);
    }
  }

  function renderHero() {
    const regular = state.participants.filter(p => !p.isExtraPool);
    const pixPaid = regular.filter(p => p.fezPix).length;
    const totalGames = state.participants.reduce((acc, p) => acc + (p.jogos ? p.jogos.length : 0), 0);
    const totalMoney = regular.length * CFG.QUOTA_VALUE;

    $('statParticipants').textContent = String(regular.length);
    $('statPixSub').textContent = `${pixPaid} PIX feito${pixPaid === 1 ? '' : 's'}`;
    $('statGames').textContent = String(totalGames);
    $('statGamesSub').textContent = `${CFG.GAMES_PER_PERSON} por pessoa`;
    $('statMoney').textContent = formatMoney(totalMoney);
    $('statMoneySub').textContent = `R$ ${CFG.QUOTA_VALUE} por pessoa`;

    const { numbers, isLocalTest } = getActiveResult();
    const hasResult = numbers.length === CFG.NUMBERS_PER_GAME;

    $('resultHero').classList.toggle('has-result', hasResult);
    $('filterHits').classList.toggle('hidden', !hasResult);

    if (isLocalTest) {
      $('resultPill').textContent = '🧪 Teste local (prévia)';
      $('resultHeadline').textContent = 'Resultado de teste';
    } else if (hasResult) {
      $('resultPill').textContent = 'Resultado oficial';
      $('resultHeadline').textContent = 'Números sorteados';
    } else {
      $('resultPill').textContent = 'Aguardando sorteio';
      $('resultHeadline').textContent = CFG.TITLE;
    }

    if (hasResult) {
      $('drawnBallsRow').innerHTML = numbers.map(n => `<span class="ball ball-lg">${pad2(n)}</span>`).join('');

      const drawnSet = new Set(numbers);
      let bestHits = 0;
      const byHits = {};
      for (const p of state.participants) {
        for (const g of (p.jogos || [])) {
          const h = countHits(g, drawnSet);
          if (h > bestHits) bestHits = h;
          if (!byHits[h]) byHits[h] = new Set();
          byHits[h].add(p.nome);
        }
      }

      const topNames = byHits[bestHits] ? Array.from(byHits[bestHits]).join(', ') : '';
      const callout = $('drawnSummaryCallout');
      if (totalGames === 0) callout.textContent = 'Nenhum jogo cadastrado ainda.';
      else if (bestHits === 6) callout.textContent = `SENA! 6 acertos: ${topNames}`;
      else if (bestHits === 5) callout.textContent = `QUINA! 5 acertos: ${topNames}`;
      else if (bestHits === 4) callout.textContent = `QUADRA! 4 acertos: ${topNames}`;
      else if (bestHits > 0) callout.textContent = `Maior pontuação até agora: ${bestHits} ${bestHits === 1 ? 'acerto' : 'acertos'} (${topNames})`;
      else callout.textContent = 'Nenhum acerto nos jogos cadastrados.';

      const key = numbers.join('-') + ':' + bestHits;
      if (bestHits >= 4 && state.confettiPlayedFor !== key) {
        state.confettiPlayedFor = key;
        launchConfetti();
      }
    } else {
      $('drawnBallsRow').innerHTML = Array.from({ length: CFG.NUMBERS_PER_GAME }, () =>
        '<span class="ball-hero-empty">--</span>'
      ).join('');
      $('drawnSummaryCallout').textContent = 'Quando o resultado sair, as 6 dezenas aparecem aqui e conferem tudo automaticamente.';
    }
  }

  function renderRankingTable() {
    const { numbers, isLocalTest } = getActiveResult();
    const card = $('rankingCard');
    const listEl = $('rankingList');

    if (numbers.length !== CFG.NUMBERS_PER_GAME) { card.classList.add('hidden'); return; }

    card.classList.remove('hidden');
    $('rankingModeTag').textContent = isLocalTest ? '🧪 Teste local' : 'Oficial';

    const drawnSet = new Set(numbers);
    const { coverage, coveredCount, rows, visionary, coldFoot, nearKing } = computeResenhaAnalytics(numbers);
    const totalPoolGames = state.participants.reduce((acc, p) => acc + (p.jogos ? p.jogos.length : 0), 0);

    // 1. Pódio Olímpico (2º esq | 1º centro | 3º dir via CSS order)
    const medals = ['🥇', '🥈', '🥉'];
    if (rows.length === 0) {
      $('rankingPodium').replaceChildren();
      listEl.innerHTML = '<p class="empty-msg">Nenhum jogo enviado ainda.</p>';
    } else {
      $('rankingPodium').innerHTML = rows.slice(0, 3).map((r, idx) => {
        const meme = getMemeProfile(r.bestHits, r.totalHits, false, idx);
        return `
          <div class="pod-slot rank-${idx + 1}">
            <div class="pod-avatar">
              ${escapeHtml(getInitials(r.participant.nome))}
              <span class="pod-rank-badge" aria-hidden="true">${medals[idx]}</span>
            </div>
            <div class="pod-name">${escapeHtml(r.participant.nome)}</div>
            <div class="pod-score">${r.bestHits} ${r.bestHits === 1 ? 'acerto' : 'acertos'} • ${r.totalHits} total</div>
            <span class="pod-meme">${meme.tag}</span>
          </div>
        `;
      }).join('');

      // 2. Lista limpa do ranking completo
      const lastIdx = rows.length - 1;
      listEl.innerHTML = rows.map((r, idx) => {
        const isLanterna = rows.length > 2 && idx === lastIdx;
        const prize = getPrizeLabel(r.bestHits);
        const meme = getMemeProfile(r.bestHits, r.totalHits, isLanterna, idx);
        const balls = r.bestGame.map(n =>
          `<span class="ball ball-sm ${drawnSet.has(n) ? 'ball-hit' : 'ball-miss'}">${pad2(n)}</span>`
        ).join('');
        return `
          <div class="lb-row ${idx === 0 && r.bestHits > 0 ? 'is-first' : ''}" role="listitem">
            <span class="lb-pos">${medals[idx] || (idx + 1) + 'º'}</span>
            <div class="lb-user">
              <div class="lb-user-top">
                <strong>${escapeHtml(r.participant.nome)}</strong>
                ${isLanterna ? '<span class="lanterna-tag">🥄 Lanterna</span>' : ''}
              </div>
              <span class="lb-quote">${meme.quote}</span>
            </div>
            <div class="balls-row">${balls}</div>
            <div class="lb-stats">
              <span class="pill ${prize.cls}">${prize.text}</span>
              <span class="lb-sub">${r.totalHits} total • ${r.totalNear}× ±1</span>
            </div>
          </div>
        `;
      }).join('');
    }

    // 3. Cobertura combinada do bolão ("Se juntasse os 56 jogos...")
    const covBox = $('coverageBox');
    covBox.classList.toggle('is-full', coveredCount === CFG.NUMBERS_PER_GAME);
    $('coverageBadge').textContent = `${coveredCount}/6`;

    if (coveredCount === 6) {
      $('coverageTitle').textContent = '🚨 Tínhamos as 6 bolas no grupo!';
      $('coverageDesc').textContent = `A gente literalmente acertou a Sena nos ${totalPoolGames} jogos, só que em bilhetes separados... quanto a Caixa paga???`;
    } else if (coveredCount === 5) {
      $('coverageTitle').textContent = '🔥 5 de 6 bolas tavam nos nossos jogos';
      $('coverageDesc').textContent = `5 das 6 bolas estavam nos nossos ${totalPoolGames} jogos. Dá vontade de pedir recontagem na porta da Caixa.`;
    } else if (coveredCount === 4) {
      $('coverageTitle').textContent = '👀 4 de 6 bolas passaram por aqui';
      $('coverageDesc').textContent = `O grupo achou 4 bolas espalhadas nos ${totalPoolGames} bilhetes. A verdadeira Mega foram os R$ 48 que perdemos no caminho.`;
    } else {
      $('coverageTitle').textContent = `💀 Só ${coveredCount} de 6 bolas nos nossos jogos`;
      $('coverageDesc').textContent = `Nem juntando os ${totalPoolGames} jogos salvava. A Caixa sorteou de olho fechado.`;
    }

    $('coverageBallsGrid').innerHTML = coverage.map(c => {
      const ok = c.occurrences > 0;
      const whoText = ok ? c.owners.join(', ') : 'Ninguém jogou';
      return `
        <div class="cov-row ${ok ? 'is-covered' : 'is-missed'}">
          <span class="ball ball-sm ${ok ? 'ball-hit' : 'ball-miss'}">${pad2(c.num)}</span>
          <div class="cov-info">
            <strong>${ok ? `${c.occurrences}× nos jogos` : '0× no bolão'}</strong>
            <small title="${escapeHtml(whoText)}">${escapeHtml(whoText)}</small>
          </div>
        </div>
      `;
    }).join('');

    // 4. Prêmios da Resenha (lista limpa em 1 card)
    const awards = [];
    if (visionary) {
      awards.push(`
        <div class="award-row">
          <span class="award-icon" aria-hidden="true">🎯</span>
          <div class="award-body">
            <span class="award-label">Mais bolas no geral</span>
            <strong>${escapeHtml(visionary.participant.nome)} (${visionary.totalHits} acertos)</strong>
            <small>Acertou ${visionary.totalHits} números da Mega, só que em jogos diferentes... já tá perguntando quanto ganha.</small>
          </div>
        </div>
      `);
    }
    if (nearKing) {
      awards.push(`
        <div class="award-row is-near">
          <span class="award-icon" aria-hidden="true">😬</span>
          <div class="award-body">
            <span class="award-label">Rei do Quase (±1)</span>
            <strong>${escapeHtml(nearKing.participant.nome)} (${nearKing.totalNear}× no vizinho)</strong>
            <small>Jogou o número vizinho ${nearKing.totalNear} vezes. Amanhã tá na porta da Caixa pedindo recontagem.</small>
          </div>
        </div>
      `);
    }
    if (coldFoot && rows.length > 1) {
      awards.push(`
        <div class="award-row is-cold">
          <span class="award-icon" aria-hidden="true">🥶</span>
          <div class="award-body">
            <span class="award-label">Pé Frio Oficial</span>
            <strong>${escapeHtml(coldFoot.participant.nome)} (${coldFoot.totalHits} acertos em 48)</strong>
            <small>${coldFoot.totalHits === 0 ? 'Quase ganhou, errou só todos os 48 números. Proibido de palpitar em 2027.' : 'Ano que vem a gente pergunta os números dele só pra jogar o contrário.'}</small>
          </div>
        </div>
      `);
    }
    $('resenhaAwards').innerHTML = awards.join('');
  }

  function renderHotNumbers() {
    const freq = new Map();
    let totalGames = 0;
    for (const p of state.participants) {
      for (const g of (p.jogos || [])) {
        totalGames++;
        for (const n of g) freq.set(n, (freq.get(n) || 0) + 1);
      }
    }
    $('hotNumbersCount').textContent = totalGames ? `(${totalGames} jogos)` : '';
    const container = $('hotNumbersGrid');
    if (totalGames === 0) { container.innerHTML = '<p class="empty-msg">Sem jogos ainda.</p>'; return; }

    const { numbers } = getActiveResult();
    const drawnSet = new Set(numbers);
    const top = Array.from(freq.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 10);

    container.innerHTML = top.map(([num, count]) => `
      <div class="hot-chip">
        <span class="ball ball-sm ${drawnSet.has(num) ? 'ball-hit' : ''}">${pad2(num)}</span>
        <span class="mono-num"><strong>${count}×</strong></span>
      </div>
    `).join('');
  }

  function renderBetsGrid() {
    const search = normalizeName($('filterSearch').value);
    const pixFilter = $('filterPix').value;
    const minHitsFilter = $('filterHits').value;
    const { numbers } = getActiveResult();
    const hasResult = numbers.length === CFG.NUMBERS_PER_GAME;
    const drawnSet = new Set(numbers);

    const list = state.participants
      .toSorted((a, b) => {
        if (a.isExtraPool !== b.isExtraPool) return a.isExtraPool ? 1 : -1;
        return a.nome.localeCompare(b.nome, 'pt-BR');
      })
      .filter(p => {
        if (pixFilter === 'paid' && !p.fezPix && !p.isExtraPool) return false;
        if (pixFilter === 'pending' && (p.fezPix || p.isExtraPool)) return false;
        if (search) {
          const nameMatch = normalizeName(p.nome).includes(search);
          const numQuery = parseInt(search, 10);
          const numMatch = !isNaN(numQuery) && numQuery >= 1 && numQuery <= 60 && (p.jogos || []).some(g => g.includes(numQuery));
          if (!nameMatch && !numMatch) return false;
        }
        if (hasResult && minHitsFilter !== 'all') {
          const minH = parseInt(minHitsFilter, 10);
          const maxH = (p.jogos || []).reduce((m, g) => Math.max(m, countHits(g, drawnSet)), 0);
          if (maxH < minH) return false;
        }
        return true;
      });

    const grid = $('betsGrid');
    if (list.length === 0) { grid.innerHTML = '<p class="empty-msg">Nenhuma aposta encontrada.</p>'; return; }

    grid.innerHTML = list.map(p => {
      const jogos = p.jogos || [];
      const pixBadge = p.isExtraPool
        ? '<span class="pill pill-gold">Caixa Extra</span>'
        : p.fezPix
          ? '<span class="pill pill-green">PIX feito</span>'
          : '<span class="pill pill-pending">PIX pendente</span>';

      const gamesHtml = jogos.length === 0
        ? '<p class="empty-msg">Ainda não enviou números.</p>'
        : jogos.map((g, idx) => {
            const hits = hasResult ? countHits(g, drawnSet) : -1;
            const prize = hasResult ? getPrizeLabel(hits) : null;
            const balls = g.map(n =>
              `<span class="ball ball-sm ${hasResult ? (drawnSet.has(n) ? 'ball-hit' : 'ball-miss') : ''}">${pad2(n)}</span>`
            ).join('');
            return `
              <div class="game-line ${hits >= 4 ? 'is-prize' : ''}">
                <span class="game-idx">${idx + 1}</span>
                <div class="balls-row flex-1">${balls}</div>
                ${hasResult ? `<span class="pill ${prize.cls}">${prize.text}</span>` : ''}
              </div>
            `;
          }).join('');

      return `
        <article class="bet-card">
          <div class="bet-card-head">
            <strong>${escapeHtml(p.nome)}</strong>
            ${pixBadge}
          </div>
          <div class="bet-games">${gamesHtml}</div>
        </article>
      `;
    }).join('');
  }

  /* ==================== COMPROVANTES, HASH SHA-256 E DOCUMENTO OFICIAL (PDF) ==================== */
  function getProofInfo() {
    const url = String(state.config.comprovanteUrl || CFG.PROOF_DOC_URL || '').trim();
    const note = String(state.config.comprovanteNota || CFG.PROOF_DOC_NOTE || '').trim();
    return { url, note };
  }

  function isSafeHttpUrl(url) {
    if (!url) return false;
    if (/^[a-zA-Z0-9._/-]+\.(pdf|png|jpg|jpeg|webp)$/i.test(url)) return true;
    try {
      const parsed = new URL(url, window.location.href);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch (_) {
      return false;
    }
  }

  async function computeAuditHash() {
    const canonical = state.participants
      .toSorted((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
      .map(p => `${p.nome}|${p.fezPix ? 1 : 0}|${(p.jogos || []).map(g => g.map(pad2).join('-')).join(',')}`)
      .join('\n');

    if (!canonical) return 'sem-jogos-registrados';
    if (window.crypto?.subtle && typeof TextEncoder !== 'undefined') {
      const bytes = new TextEncoder().encode(canonical);
      const buf = await window.crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 24).toUpperCase();
    }
    return 'SHA-' + canonical.length;
  }

  async function renderProofSection() {
    const { url, note } = getProofInfo();
    const validUrl = isSafeHttpUrl(url);
    const { numbers } = getActiveResult();
    const hasResult = numbers.length === CFG.NUMBERS_PER_GAME;

    const card = $('proofCard');
    card.classList.toggle('has-proof', validUrl || hasResult);

    const pill = $('proofStatusPill');
    const linkBtn = $('btnOpenProofLink');
    const pendingTag = $('proofPendingTag');
    const noteEl = $('proofLinkNote');

    if (validUrl) {
      pill.textContent = 'Comprovante anexado';
      pill.className = 'pill pill-green';
      linkBtn.href = url;
      linkBtn.classList.remove('hidden');
      pendingTag.classList.add('hidden');
      noteEl.textContent = note || 'Recibos oficiais das apostas disponíveis para conferência do grupo.';
    } else {
      pill.textContent = hasResult ? 'Sorteio publicado' : 'Aguardando recibos';
      pill.className = 'pill ' + (hasResult ? 'pill-gold' : 'pill-muted');
      linkBtn.classList.add('hidden');
      pendingTag.classList.remove('hidden');
      noteEl.textContent = note || 'O organizador anexará aqui o PDF ou fotos dos volantes registrados na Caixa.';
    }

    const hash = await computeAuditHash();
    state.auditHash = hash;
    $('proofAuditHash').textContent = hash;
  }

  async function openOfficialDocument() {
    const hash = state.auditHash || await computeAuditHash();
    const { url, note } = getProofInfo();
    const { numbers } = getActiveResult();
    const hasResult = numbers.length === CFG.NUMBERS_PER_GAME;
    const drawnSet = new Set(numbers);

    const regular = state.participants
      .filter(p => !p.isExtraPool)
      .toSorted((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    const totalGames = state.participants.reduce((acc, p) => acc + (p.jogos ? p.jogos.length : 0), 0);
    const paidCount = regular.filter(p => p.fezPix).length;
    const totalMoney = regular.length * CFG.QUOTA_VALUE;
    const emittedAt = new Date().toLocaleString('pt-BR');

    let rankingHtml = '';
    if (hasResult) {
      const rankRows = state.participants
        .filter(p => (p.jogos || []).length > 0)
        .map(p => {
          let bestHits = 0;
          let bestGame = [];
          let totalHits = 0;
          for (const g of p.jogos) {
            const h = countHits(g, drawnSet);
            totalHits += h;
            if (h > bestHits || bestGame.length === 0) { bestHits = h; bestGame = g; }
          }
          return { nome: p.nome, bestHits, bestGame, totalHits };
        })
        .toSorted((a, b) => b.bestHits - a.bestHits || b.totalHits - a.totalHits || a.nome.localeCompare(b.nome, 'pt-BR'));

      rankingHtml = `
        <section class="doc-section">
          <h2>Resultado Oficial &amp; Ranking de Acertos</h2>
          <div class="doc-balls">${numbers.map(n => `<span class="doc-ball doc-ball-gold">${pad2(n)}</span>`).join('')}</div>
          <table>
            <thead><tr><th>#</th><th>Participante</th><th>Melhor Jogo</th><th>Dezenas</th><th>Total Acertos</th></tr></thead>
            <tbody>
              ${rankRows.map((r, i) => `
                <tr>
                  <td>${i + 1}º</td>
                  <td><strong>${escapeHtml(r.nome)}</strong></td>
                  <td>${r.bestHits} acerto${r.bestHits === 1 ? '' : 's'}</td>
                  <td>${r.bestGame.map(n => `<span class="n ${drawnSet.has(n) ? 'hit' : ''}">${pad2(n)}</span>`).join(' ')}</td>
                  <td>${r.totalHits}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </section>
      `;
    }

    const gamesRowsHtml = regular.map(p => {
      const gamesList = (p.jogos || []).length === 0
        ? '<em>Sem jogos enviados</em>'
        : p.jogos.map((g, idx) => {
            const hits = hasResult ? countHits(g, drawnSet) : -1;
            const nums = g.map(n => `<span class="n ${hasResult && drawnSet.has(n) ? 'hit' : ''}">${pad2(n)}</span>`).join(' ');
            return `<div class="g-line"><span class="g-idx">J${idx + 1}:</span> ${nums}${hasResult ? ` <small>(${hits} ac.)</small>` : ''}</div>`;
          }).join('');
      return `
        <tr>
          <td><strong>${escapeHtml(p.nome)}</strong></td>
          <td>${p.fezPix ? 'PIX feito' : 'Pendente'}</td>
          <td>${(p.jogos || []).length}</td>
          <td>${gamesList}</td>
        </tr>
      `;
    }).join('');

    const docHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>Documento Oficial — ${escapeHtml(CFG.TITLE)}</title>
  <style>
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #111; margin: 24px; line-height: 1.45; }
    .no-print { display: flex; gap: 10px; margin-bottom: 18px; }
    .no-print button { padding: 9px 16px; border-radius: 8px; border: 1px solid #058c57; background: #058c57; color: #fff; font-weight: 700; cursor: pointer; }
    .doc-header { border-bottom: 2px solid #052e21; padding-bottom: 12px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; gap: 12px; }
    .doc-header h1 { margin: 0; font-size: 20px; color: #052e21; }
    .meta { font-size: 12px; color: #444; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
    .kpi { border: 1px solid #d5ded9; border-radius: 8px; padding: 10px; }
    .kpi strong { display: block; font-size: 17px; color: #052e21; }
    .kpi span { font-size: 11px; color: #555; text-transform: uppercase; }
    .doc-section { margin-bottom: 20px; }
    h2 { font-size: 15px; color: #052e21; margin: 0 0 10px; border-left: 4px solid #058c57; padding-left: 8px; }
    .doc-balls { display: flex; gap: 8px; margin-bottom: 12px; }
    .doc-ball { display: inline-flex; width: 34px; height: 34px; border-radius: 50%; align-items: center; justify-content: center; font-weight: 800; font-family: monospace; font-size: 14px; }
    .doc-ball-gold { background: #f5b400; color: #1f1400; border: 1px solid #c98a00; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #d8e0dc; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #eff5f2; font-size: 11px; text-transform: uppercase; }
    .g-line { margin-bottom: 3px; font-family: monospace; }
    .g-idx { color: #555; font-weight: 700; }
    .n { display: inline-block; padding: 1px 4px; border-radius: 4px; }
    .n.hit { background: #fde68a; font-weight: 800; border: 1px solid #d98a00; }
    .proof-foot { margin-top: 18px; padding: 10px 12px; background: #f5f8f6; border: 1px dashed #b5c4bc; border-radius: 8px; font-size: 12px; }
    @media print { .no-print { display: none; } body { margin: 10mm; } }
  </style>
</head>
<body>
  <div class="no-print">
    <button onclick="window.print()">Salvar como PDF / Imprimir</button>
  </div>
  <header class="doc-header">
    <div>
      <h1>COMPROVANTE OFICIAL — ${escapeHtml(CFG.TITLE.toUpperCase())}</h1>
      <div class="meta">Documento de conferência e transparência das apostas registradas</div>
    </div>
    <div class="meta">
      <div><strong>Emitido em:</strong> ${escapeHtml(emittedAt)}</div>
      <div><strong>Hash SHA-256:</strong> <code>${escapeHtml(hash)}</code></div>
    </div>
  </header>

  <section class="kpis">
    <div class="kpi"><span>Participantes</span><strong>${regular.length}</strong></div>
    <div class="kpi"><span>PIX Confirmados</span><strong>${paidCount} / ${regular.length}</strong></div>
    <div class="kpi"><span>Total de Jogos</span><strong>${totalGames}</strong></div>
    <div class="kpi"><span>Total Arrecadado</span><strong>${formatMoney(totalMoney)}</strong></div>
  </section>

  ${rankingHtml}

  <section class="doc-section">
    <h2>Relação Completa de Apostas Registradas</h2>
    <table>
      <thead><tr><th>Participante</th><th>PIX</th><th>Qtd</th><th>Jogos (6 dezenas)</th></tr></thead>
      <tbody>${gamesRowsHtml || '<tr><td colspan="4">Nenhum participante registrado.</td></tr>'}</tbody>
    </table>
  </section>

  <footer class="proof-foot">
    <div><strong>Recibos oficiais da Caixa:</strong> ${isSafeHttpUrl(url) ? `<a href="${escapeHtml(url)}" target="_blank">${escapeHtml(url)}</a>` : 'Aguardando anexo do organizador.'}</div>
    ${note ? `<div><strong>Observação:</strong> ${escapeHtml(note)}</div>` : ''}
    <div><strong>Auditoria:</strong> O código SHA-256 (<code>${escapeHtml(hash)}</code>) identifica de forma única o conjunto exato de jogos listados acima.</div>
  </footer>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (!win) {
      toast('Permita pop-ups no navegador para abrir o documento PDF.', 'error');
      return;
    }
    win.document.open();
    win.document.write(docHtml);
    win.document.close();
  }

  function renderPixParticipantsList() {
    const regular = state.participants
      .filter(p => !p.isExtraPool)
      .toSorted((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

    const paid = regular.filter(p => p.fezPix).length;
    $('pixListCounter').textContent = `${paid}/${regular.length} PIX`;

    const container = $('pixParticipantsList');
    if (regular.length === 0) { container.innerHTML = '<p class="empty-msg">Ninguém entrou ainda.</p>'; return; }

    container.innerHTML = regular.map(p => `
      <div class="simple-list-row">
        <div>
          <strong>${escapeHtml(p.nome)}</strong>
          <div class="muted-xs">${(p.jogos || []).length}/${CFG.GAMES_PER_PERSON} jogos enviados</div>
        </div>
        <div class="row-gap">
          <span class="pill ${p.fezPix ? 'pill-green' : 'pill-pending'}">${p.fezPix ? 'PIX feito' : 'Pendente'}</span>
          <button type="button" class="btn btn-ghost btn-sm" data-quick-pix="${escapeHtml(p.id)}" data-next-pix="${p.fezPix ? '0' : '1'}">
            ${p.fezPix ? 'Desmarcar' : 'Marcar PIX'}
          </button>
        </div>
      </div>
    `).join('');
  }

  /* ==================== MEUS NÚMEROS (VOLANTE + BILHETE AO VIVO) ==================== */
  function isActiveUserBetLocked() {
    if (state.config.apostasEncerradas) return true;
    if (!CFG.LOCK_SUBMITTED_BETS) return false;
    const p = getActiveParticipant();
    return Boolean(p && Array.isArray(p.jogos) && p.jogos.length > 0);
  }

  function renderBetBuilder() {
    const locked = isActiveUserBetLocked();
    const completeCount = state.draftGames.filter(g => g.length === CFG.NUMBERS_PER_GAME).length;
    const pct = Math.round((completeCount / CFG.GAMES_PER_PERSON) * 100);
    $('betProgressText').textContent = `${completeCount}/${CFG.GAMES_PER_PERSON}`;
    $('betProgressBar').style.inlineSize = `${pct}%`;
    $('tabBetBadge').textContent = completeCount === CFG.GAMES_PER_PERSON ? '✓' : `${completeCount}/${CFG.GAMES_PER_PERSON}`;
    $('betGamesTargetLabel').textContent = `${CFG.GAMES_PER_PERSON} jogos`;

    const lockBanner = $('betLockedBanner');
    if (lockBanner) {
      lockBanner.classList.toggle('hidden', !locked);
      lockBanner.textContent = state.config.apostasEncerradas
        ? '🔒 Apostas encerradas pelo organizador — modo somente leitura.'
        : '🔒 Suas apostas já foram enviadas e registradas — não é mais possível editar os números.';
    }

    $('gameSlotsStrip').innerHTML = state.draftGames.map((g, i) => {
      const done = g.length === CFG.NUMBERS_PER_GAME;
      return `
        <button type="button" class="slot-btn ${i === state.activeSlot ? 'active' : ''} ${done ? 'complete' : ''}" data-slot="${i}" aria-pressed="${i === state.activeSlot}">
          <span>J${i + 1}</span>
          <small>${done ? '✓' : `${g.length}/6`}</small>
        </button>
      `;
    }).join('');

    const activeNums = state.draftGames[state.activeSlot] || [];
    const activeSet = new Set(activeNums);
    $('activeGameTitle').textContent = `Jogo ${state.activeSlot + 1}`;
    $('activeGameSub').textContent = locked
      ? 'Apostas bloqueadas para edição (somente visualização).'
      : activeNums.length === CFG.NUMBERS_PER_GAME
        ? 'Jogo completo! Avance para o próximo ou toque em um número para trocar.'
        : `Faltam ${CFG.NUMBERS_PER_GAME - activeNums.length} dezenas neste jogo.`;

    const preview = [];
    for (let i = 0; i < CFG.NUMBERS_PER_GAME; i++) {
      preview.push(activeNums[i] !== undefined
        ? `<span class="ball ball-sm">${pad2(activeNums[i])}</span>`
        : '<span class="ball-placeholder">--</span>');
    }
    $('activeGameSelectedBalls').innerHTML = preview.join('');

    const grid = $('numberGrid');
    if (grid.children.length === 0) {
      let html = '';
      for (let n = 1; n <= 60; n++) {
        html += `<button type="button" class="num-btn" data-num="${n}" aria-pressed="false">${pad2(n)}</button>`;
      }
      grid.innerHTML = html;
    }
    for (const btn of grid.children) {
      const selected = activeSet.has(parseInt(btn.dataset.num, 10));
      btn.classList.toggle('selected', selected);
      btn.setAttribute('aria-pressed', String(selected));
      btn.disabled = locked;
    }

    ['btnRandomOne', 'btnCompleteOne', 'btnClearOne', 'btnClearAllGames', 'btnRandomAll', 'btnCompleteAllMissing'].forEach(id => {
      const el = $(id);
      if (el) {
        el.disabled = locked;
        el.classList.toggle('hidden', locked);
      }
    });

    const submitBtn = $('btnSubmitGames');
    if (submitBtn) {
      submitBtn.disabled = locked;
      submitBtn.textContent = locked ? '🔒 Apostas já enviadas (edição bloqueada)' : 'Enviar meus jogos';
    }

    $('myGamesList').innerHTML = state.draftGames.map((g, idx) => {
      const balls = g.length > 0
        ? g.map(n => `<span class="ball ball-sm">${pad2(n)}</span>`).join('')
        : '<span class="muted-xs">Toque para escolher</span>';
      return `
        <div class="compact-game-row ${idx === state.activeSlot ? 'is-active' : ''}" data-card-slot="${idx}">
          <div class="row-gap">
            <span class="slip-idx">#${idx + 1}</span>
            <div class="balls-row">${balls}</div>
          </div>
          ${locked ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-reroll-slot="${idx}" title="Gerar aleatório neste jogo">↻</button>`}
        </div>
      `;
    }).join('');

    const warnEl = $('duplicateWarning');
    const seen = new Map();
    const dups = [];
    state.draftGames.forEach((g, idx) => {
      if (g.length === CFG.NUMBERS_PER_GAME) {
        const key = g.join('-');
        if (seen.has(key)) dups.push(`Jogo ${seen.get(key) + 1} igual ao Jogo ${idx + 1}`);
        else seen.set(key, idx);
      }
    });
    const curNorm = normalizeName(state.activeUserName);
    for (const p of state.participants) {
      if (normalizeName(p.nome) === curNorm) continue;
      for (const g of (p.jogos || [])) {
        if (seen.has(g.join('-'))) dups.push(`Jogo ${seen.get(g.join('-')) + 1} igual ao de ${p.nome}`);
      }
    }
    if (dups.length) {
      warnEl.textContent = 'Atenção: ' + dups.join(' • ');
      warnEl.classList.remove('hidden');
    } else {
      warnEl.classList.add('hidden');
    }
  }

  function toggleNumberInActiveSlot(num) {
    if (isActiveUserBetLocked()) {
      toast('Suas apostas já foram enviadas e não podem mais ser editadas.', 'gold');
      return;
    }
    const game = state.draftGames[state.activeSlot];
    const idx = game.indexOf(num);
    if (idx >= 0) game.splice(idx, 1);
    else {
      if (game.length >= CFG.NUMBERS_PER_GAME) {
        toast('Máximo de 6 dezenas por jogo.', 'gold');
        return;
      }
      game.push(num);
      game.sort((a, b) => a - b);
    }
    renderBetBuilder();
  }

  function getUsedGameKeys(exceptSlot = -1) {
    const keys = new Set();
    state.draftGames.forEach((g, i) => {
      if (i !== exceptSlot && g.length === CFG.NUMBERS_PER_GAME) keys.add(g.join('-'));
    });
    for (const p of state.participants) {
      for (const g of (p.jogos || [])) {
        if (g.length === CFG.NUMBERS_PER_GAME) keys.add(g.join('-'));
      }
    }
    return keys;
  }

  function loadParticipantIntoBetBuilder(name) {
    const norm = normalizeName(name);
    const match = norm ? state.participants.find(p => normalizeName(p.nome) === norm) : null;
    const loaded = createEmptyGames();
    if (match && Array.isArray(match.jogos)) {
      match.jogos.slice(0, CFG.GAMES_PER_PERSON).forEach((g, i) => {
        loaded[i] = g.toSorted((a, b) => a - b);
      });
    }
    state.draftGames = loaded;
    state.activeSlot = 0;
  }

  /* ==================== ADMIN (ACESSO VIA #admin) ==================== */
  function renderAdminPanel() {
    $('adminLockCard').classList.add('hidden');
    $('adminPanel').classList.remove('hidden');

    const preview = [];
    for (let i = 0; i < CFG.NUMBERS_PER_GAME; i++) {
      preview.push(state.adminDraftResult[i] !== undefined
        ? `<span class="ball ball-sm ball-hit">${pad2(state.adminDraftResult[i])}</span>`
        : '<span class="ball-placeholder">--</span>');
    }
    $('adminResultPreview').innerHTML = preview.join('');

    const grid = $('adminResultGrid');
    if (grid.children.length === 0) {
      let html = '';
      for (let n = 1; n <= 60; n++) {
        html += `<button type="button" class="num-btn" data-admin-num="${n}" aria-pressed="false">${pad2(n)}</button>`;
      }
      grid.innerHTML = html;
    }
    const selSet = new Set(state.adminDraftResult);
    for (const btn of grid.children) {
      const selected = selSet.has(parseInt(btn.dataset.adminNum, 10));
      btn.classList.toggle('selected-gold', selected);
      btn.setAttribute('aria-pressed', String(selected));
    }

    const locked = Boolean(state.config.apostasEncerradas);
    $('lockStatusLabel').textContent = locked ? 'Apostas encerradas' : 'Apostas abertas';
    $('btnToggleLock').textContent = locked ? 'Reabrir apostas' : 'Encerrar apostas';

    const { url, note } = getProofInfo();
    if (!$('adminProofUrl').matches(':focus')) $('adminProofUrl').value = url;
    if (!$('adminProofNote').matches(':focus')) $('adminProofNote').value = note;

    const tbody = $('adminParticipantsTbody');
    if (state.participants.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-msg">Nenhum participante.</td></tr>';
      return;
    }
    tbody.innerHTML = state.participants.map(p => `
      <tr>
        <td><strong>${escapeHtml(p.nome)}</strong></td>
        <td class="mono-num">${(p.jogos || []).length}</td>
        <td>
          <button type="button" class="btn btn-ghost btn-sm" data-admin-pix="${escapeHtml(p.id)}" data-field="fezPix" data-val="${p.fezPix ? '0' : '1'}">
            ${p.fezPix ? 'Sim' : 'Não'}
          </button>
        </td>
        <td>
          <button type="button" class="btn btn-ghost btn-sm" data-admin-pix="${escapeHtml(p.id)}" data-field="pixConfirmadoAdmin" data-val="${p.pixConfirmadoAdmin ? '0' : '1'}">
            ${p.pixConfirmadoAdmin ? 'Conferido' : 'Conferir'}
          </button>
        </td>
        <td>
          <button type="button" class="btn btn-ghost btn-sm text-danger" data-admin-delete="${escapeHtml(p.id)}" data-admin-name="${escapeHtml(p.nome)}">
            Excluir
          </button>
        </td>
      </tr>
    `).join('');
  }

  /* ==================== CONFETI ==================== */
  function launchConfetti() {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = $('confettiCanvas');
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ['#058c57', '#f5b400', '#34d399', '#fde047'];
    const pieces = Array.from({ length: 65 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * 200,
      r: 4 + Math.random() * 5,
      vx: (Math.random() - 0.5) * 3.5,
      vy: 2.5 + Math.random() * 3.5,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.18,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));
    let frames = 0;
    function tick() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of pieces) {
        p.x += p.vx; p.y += p.vy; p.rot += p.vrot;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.r / 2, -p.r / 2, p.r, p.r * 1.4);
        ctx.restore();
      }
      if (++frames < 130) requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    requestAnimationFrame(tick);
  }

  /* ==================== EXPORTAÇÃO ==================== */
  function buildPlainTextAllGames() {
    const lines = [CFG.TITLE, ''];
    for (const p of state.participants) {
      const status = p.isExtraPool ? 'Caixa Extra' : (p.fezPix ? 'PIX OK' : 'PIX pendente');
      lines.push(`${p.nome} (${status})`);
      (p.jogos || []).forEach((g, idx) => lines.push(`  Jogo ${idx + 1}: ${g.map(pad2).join(' - ')}`));
      lines.push('');
    }
    return lines.join('\n');
  }

  function exportGamesCsv() {
    const rows = [['Participante', 'Tipo', 'PIX', 'Jogo', 'N1', 'N2', 'N3', 'N4', 'N5', 'N6']];
    for (const p of state.participants) {
      (p.jogos || []).forEach((g, idx) => {
        rows.push([p.nome, p.isExtraPool ? 'Caixa Extra' : 'Participante', p.fezPix ? 'SIM' : 'NAO', idx + 1, ...g.map(pad2)]);
      });
    }
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'bolao-mega-da-virada.csv';
    a.click();
    URL.revokeObjectURL(url);
    toast('CSV baixado.');
  }

  /* ==================== ABAS ==================== */
  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.tab-btn[role="tab"]').forEach(tab => {
      const isSelected = tab.dataset.tab === tabName;
      tab.setAttribute('aria-selected', String(isSelected));
      tab.toggleAttribute('focusgroupstart', isSelected);
      if (isSelected && typeof tab.scrollIntoView === 'function') {
        tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });

    document.querySelectorAll('.tab-panel').forEach(panel => {
      const isTarget = panel.id === 'tab-' + tabName;
      if (isTarget) panel.removeAttribute('hidden');
      else if (panel.id === 'tab-admin') panel.setAttribute('hidden', '');
      else panel.setAttribute('hidden', 'until-found');
    });

    if (tabName === 'bet') renderBetBuilder();
    if (tabName === 'admin' && state.adminUnlocked) renderAdminPanel();
  }

  /* ==================== EVENTOS ==================== */
  function bindEvents() {
    $('loginForm').addEventListener('submit', handleLoginSubmit);
    $('btnLogout').addEventListener('click', logout);
    $('btnGateLogout').addEventListener('click', logout);
    $('btnRefresh').addEventListener('click', () => refreshState(false));
    $('btnUserChip').addEventListener('click', () => switchTab('entry'));
    $('btnSwitchParticipant').addEventListener('click', returnToEntryGate);

    $('btnExitAdmin').addEventListener('click', () => {
      clearAdminFromUrl();
      $('mainTabsBar').classList.remove('hidden');
      if (state.activeUserName) {
        switchTab('board');
      } else {
        showScreen('gate');
        renderEntryGate();
      }
    });

    // Detecta #admin digitado na URL ao vivo sem precisar recarregar
    window.addEventListener('hashchange', () => {
      if (isAdminUrlRequested()) {
        openAdminRoute();
      }
    });

    // Passo 2 (Entrada Gate)
    $('gateParticipantChips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-gate-pick]');
      if (!chip) return;
      const nome = chip.dataset.gatePick;
      const match = state.participants.find(p => normalizeName(p.nome) === normalizeName(nome));
      $('gateNameInput').value = nome;
      $('gatePixCheck').checked = Boolean(match && match.fezPix);
      renderEntryGate();
    });

    $('gateNameInput').addEventListener('input', renderEntryGate);

    $('gateEntryForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const nome = $('gateNameInput').value.trim();
      const fezPix = $('gatePixCheck').checked;
      if (!nome) { toast('Digite seu nome ou apelido.', 'error'); $('gateNameInput').focus(); return; }

      // Se já existe participante com apostas enviadas (ou apostas encerradas), entra direto sem sobrescrever
      const existing = state.participants.find(p => normalizeName(p.nome) === normalizeName(nome));
      if (existing && ((existing.jogos || []).length > 0 && fezPix === Boolean(existing.fezPix) || state.config.apostasEncerradas)) {
        unlockAppForParticipant(existing.nome, 'board');
        return;
      }

      try {
        $('btnGateContinue').disabled = true;
        $('btnGateContinue').textContent = 'Confirmando entrada...';
        const res = await apiPost({ action: 'upsertParticipant', nome, fezPix });
        if (!res.ok) throw new Error(res.error || 'Erro ao registrar entrada.');
        applyServerState(res);
        toast(`Entrada confirmada, ${nome}!`);
        unlockAppForParticipant(nome);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        $('btnGateContinue').disabled = false;
        $('btnGateContinue').innerHTML = 'Confirmar entrada e liberar apostas <span aria-hidden="true">→</span>';
      }
    });

    const copyPix = async () => {
      try { await navigator.clipboard.writeText(CFG.PIX_KEY); toast('Chave PIX copiada!'); }
      catch (_) { toast('Copie selecionando o texto.', 'error'); }
    };
    $('btnGateCopyPix').addEventListener('click', copyPix);
    $('btnCopyPix').addEventListener('click', copyPix);

    document.querySelectorAll('[data-toggle-pass]').forEach(btn => {
      btn.addEventListener('click', () => {
        const input = $(btn.dataset.togglePass);
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Ocultar' : 'Mostrar';
        btn.setAttribute('aria-pressed', String(show));
        btn.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
      });
    });

    const tabBtns = Array.from(document.querySelectorAll('.tab-btn[role="tab"]'));
    tabBtns.forEach((btn, idx) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const next = tabBtns[(idx + (e.key === 'ArrowRight' ? 1 : -1) + tabBtns.length) % tabBtns.length];
          next.focus();
          switchTab(next.dataset.tab);
        }
      });
    });

    document.querySelectorAll('.tab-panel[hidden="until-found"]').forEach(panel => {
      panel.addEventListener('beforematch', () => switchTab(panel.id.replace('tab-', '')));
    });

    const dialog = $('confirmDialog');
    dialog.addEventListener('cancel', (e) => {
      if (!supportsTopLayerExit()) { e.preventDefault(); closeTopLayer(dialog, 'cancel'); }
    });

    $('filterSearch').addEventListener('input', renderBetsGrid);
    $('filterPix').addEventListener('change', renderBetsGrid);
    $('filterHits').addEventListener('change', renderBetsGrid);

    $('btnCopyAllGames').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(buildPlainTextAllGames()); toast('Jogos copiados!'); }
      catch (_) { toast('Erro ao copiar.', 'error'); }
    });
    $('btnExportCsv').addEventListener('click', exportGamesCsv);
    $('btnPrintOfficialDoc').addEventListener('click', openOfficialDocument);
    $('btnAdminOpenDoc').addEventListener('click', openOfficialDocument);

    // Botões de teste local (só visíveis em localhost / file://)
    if (IS_LOCAL_PREVIEW) {
      $('localTestBar').classList.remove('hidden');

      const pickSampleRealGame = () => {
        const allGames = state.participants.flatMap(p => p.jogos || []);
        if (allGames.length === 0) return generateRandomGame();
        return [...allGames[Math.floor(Math.random() * allGames.length)]];
      };

      const applyLocalTest = (nums, label) => {
        state.localTestResult = nums.toSorted((a, b) => a - b);
        state.confettiPlayedFor = '';
        renderAll();
        switchTab('board');
        toast(`🧪 Teste local: ${label}`, 'gold');
      };

      $('btnLocalTestRandom').addEventListener('click', () => {
        applyLocalTest(generateRandomGame(), '6 números aleatórios');
      });

      $('btnLocalTestQuadra').addEventListener('click', () => {
        const base = pickSampleRealGame().slice(0, 4);
        applyLocalTest(generateRandomGame(base), 'simulando Quadra');
      });

      $('btnLocalTestQuina').addEventListener('click', () => {
        const base = pickSampleRealGame().slice(0, 5);
        applyLocalTest(generateRandomGame(base), 'simulando Quina');
      });

      $('btnLocalTestSena').addEventListener('click', () => {
        applyLocalTest(pickSampleRealGame(), 'simulando Sena (Modo Bilionário!)');
      });

      $('btnLocalTestClear').addEventListener('click', () => {
        state.localTestResult = null;
        renderAll();
        toast('Teste local limpo.');
      });
    }

    $('adminProofForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const comprovanteUrl = $('adminProofUrl').value.trim();
      const comprovanteNota = $('adminProofNote').value.trim();
      if (comprovanteUrl && !isSafeHttpUrl(comprovanteUrl)) {
        return toast('Informe um link válido (https://...).', 'error');
      }
      try {
        $('btnSaveProof').disabled = true;
        const res = await apiPost({
          action: 'setProof',
          adminPassword: state.adminPassword,
          comprovanteUrl,
          comprovanteNota
        });
        if (!res.ok) throw new Error(res.error || 'Erro ao salvar comprovante.');
        applyServerState(res);
        toast(comprovanteUrl ? 'Comprovante publicado para todos!' : 'Link de comprovante removido.');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        $('btnSaveProof').disabled = false;
      }
    });

    $('entryForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const nome = $('entryName').value.trim();
      const fezPix = $('entryPixCheck').checked;
      if (!nome) return toast('Informe seu nome.', 'error');
      try {
        $('btnSaveEntry').disabled = true;
        const res = await apiPost({ action: 'upsertParticipant', nome, fezPix });
        if (!res.ok) throw new Error(res.error || 'Erro ao salvar.');
        state.activeUserName = nome;
        localStorage.setItem(LS_ACTIVE_USER, nome);
        applyServerState(res);
        toast(fezPix ? 'PIX marcado com sucesso!' : 'Dados atualizados.');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        $('btnSaveEntry').disabled = false;
      }
    });

    $('pixParticipantsList').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-quick-pix]');
      if (!btn) return;
      try {
        btn.disabled = true;
        const res = await apiPost({ action: 'togglePix', id: btn.dataset.quickPix, fezPix: btn.dataset.nextPix === '1' });
        if (!res.ok) throw new Error(res.error);
        applyServerState(res);
        toast('PIX atualizado.');
      } catch (err) { toast(err.message, 'error'); }
    });

    // Volante & Jogos
    $('gameSlotsStrip').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-slot]');
      if (!btn) return;
      state.activeSlot = parseInt(btn.dataset.slot, 10);
      renderBetBuilder();
    });

    $('numberGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-num]');
      if (btn) toggleNumberInActiveSlot(parseInt(btn.dataset.num, 10));
    });

    $('btnRandomOne').addEventListener('click', () => {
      if (isActiveUserBetLocked()) return;
      state.draftGames[state.activeSlot] = generateRandomGame([], getUsedGameKeys(state.activeSlot));
      renderBetBuilder();
    });

    $('btnCompleteOne').addEventListener('click', () => {
      if (isActiveUserBetLocked()) return;
      const cur = state.draftGames[state.activeSlot];
      if (cur.length >= CFG.NUMBERS_PER_GAME) return toast('Jogo já completo.', 'gold');
      state.draftGames[state.activeSlot] = generateRandomGame(cur, getUsedGameKeys(state.activeSlot));
      renderBetBuilder();
    });

    $('btnClearOne').addEventListener('click', () => {
      if (isActiveUserBetLocked()) return;
      state.draftGames[state.activeSlot] = [];
      renderBetBuilder();
    });

    $('btnNextSlot').addEventListener('click', () => {
      state.activeSlot = (state.activeSlot + 1) % CFG.GAMES_PER_PERSON;
      renderBetBuilder();
    });

    $('btnRandomAll').addEventListener('click', async () => {
      if (isActiveUserBetLocked()) return;
      const hasAny = state.draftGames.some(g => g.length > 0);
      if (hasAny) {
        const ok = await confirmDialog({
          title: 'Sortear todos os 8 jogos?',
          message: 'Os números preenchidos na tela serão substituídos por novos jogos aleatórios.',
          confirmLabel: 'Sortear novos'
        });
        if (!ok) return;
      }
      const used = getUsedGameKeys(-1);
      state.draftGames = Array.from({ length: CFG.GAMES_PER_PERSON }, () => {
        const g = generateRandomGame([], used);
        used.add(g.join('-'));
        return g;
      });
      renderBetBuilder();
      toast('8 jogos sorteados!');
    });

    $('btnCompleteAllMissing').addEventListener('click', () => {
      if (isActiveUserBetLocked()) return;
      const used = getUsedGameKeys(-1);
      state.draftGames = state.draftGames.map(g => {
        if (g.length === CFG.NUMBERS_PER_GAME) return g;
        const full = generateRandomGame(g, used);
        used.add(full.join('-'));
        return full;
      });
      renderBetBuilder();
      toast('Jogos faltantes completados!');
    });

    $('btnClearAllGames').addEventListener('click', async () => {
      if (isActiveUserBetLocked()) return;
      const ok = await confirmDialog({
        title: 'Limpar todos os jogos?',
        message: 'Os números preenchidos nesta tela serão apagados.',
        confirmLabel: 'Limpar tudo',
        danger: true
      });
      if (!ok) return;
      state.draftGames = createEmptyGames();
      state.activeSlot = 0;
      renderBetBuilder();
    });

    $('myGamesList').addEventListener('click', (e) => {
      const reroll = e.target.closest('[data-reroll-slot]');
      if (reroll) {
        e.stopPropagation();
        if (isActiveUserBetLocked()) return;
        const idx = parseInt(reroll.dataset.rerollSlot, 10);
        state.draftGames[idx] = generateRandomGame([], getUsedGameKeys(idx));
        state.activeSlot = idx;
        renderBetBuilder();
        return;
      }
      const row = e.target.closest('[data-card-slot]');
      if (row) {
        state.activeSlot = parseInt(row.dataset.cardSlot, 10);
        renderBetBuilder();
      }
    });

    $('btnSubmitGames').addEventListener('click', async () => {
      if (isActiveUserBetLocked()) {
        return toast('Suas apostas já foram enviadas e não podem mais ser editadas.', 'gold');
      }
      const p = getActiveParticipant();
      const nome = p ? p.nome : state.activeUserName;
      const fezPix = p ? Boolean(p.fezPix) : false;
      if (!nome) { returnToEntryGate(); return; }

      const incomplete = state.draftGames
        .map((g, i) => ({ len: g.length, idx: i + 1 }))
        .filter(x => x.len > 0 && x.len < CFG.NUMBERS_PER_GAME);
      if (incomplete.length > 0) {
        return toast(`Complete ou limpe: Jogo ${incomplete.map(x => x.idx).join(', ')}.`, 'error');
      }

      const validGames = state.draftGames.filter(g => g.length === CFG.NUMBERS_PER_GAME);
      if (validGames.length === 0) return toast('Monte pelo menos 1 jogo completo.', 'error');
      if (validGames.length < CFG.GAMES_PER_PERSON) {
        const ok = await confirmDialog({
          title: 'Salvar jogos parciais?',
          message: `Você preencheu ${validGames.length} de ${CFG.GAMES_PER_PERSON} jogos. Pode voltar depois para completar.`,
          confirmLabel: 'Salvar assim mesmo'
        });
        if (!ok) return;
      }

      try {
        $('btnSubmitGames').disabled = true;
        $('btnSubmitGames').textContent = 'Enviando jogos...';
        const res = await apiPost({ action: 'upsertParticipant', nome, fezPix, jogos: validGames });
        if (!res.ok) throw new Error(res.error || 'Erro ao salvar.');
        applyServerState(res);
        toast(`${validGames.length} jogos enviados!`);
        switchTab('board');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        $('btnSubmitGames').disabled = false;
        $('btnSubmitGames').textContent = 'Enviar meus jogos';
      }
    });

    // Admin (validação 100% no servidor Google Apps Script — nenhuma senha admin no front)
    $('adminLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pass = $('adminPasswordInput').value;
      const btn = $('adminLoginForm').querySelector('button[type="submit"]');
      try {
        if (btn) { btn.disabled = true; btn.textContent = 'Verificando...'; }
        const ok = await verifyAdminOnServer(pass);
        if (ok) {
          state.adminUnlocked = true;
          state.adminPassword = pass;
          state.adminDraftResult = [...(state.config.resultado || [])];
          $('adminLoginError').classList.add('hidden');
          renderAdminPanel();
        } else {
          $('adminLoginError').textContent = 'Senha incorreta.';
          $('adminLoginError').classList.remove('hidden');
        }
      } catch (err) {
        $('adminLoginError').textContent = err.message || 'Erro ao validar senha.';
        $('adminLoginError').classList.remove('hidden');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Desbloquear painel'; }
      }
    });

    $('adminResultGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-admin-num]');
      if (!btn) return;
      const n = parseInt(btn.dataset.adminNum, 10);
      const idx = state.adminDraftResult.indexOf(n);
      if (idx >= 0) state.adminDraftResult.splice(idx, 1);
      else {
        if (state.adminDraftResult.length >= CFG.NUMBERS_PER_GAME) return toast('Selecione 6 dezenas.', 'gold');
        state.adminDraftResult.push(n);
        state.adminDraftResult.sort((a, b) => a - b);
      }
      renderAdminPanel();
    });

    $('btnPublishResult').addEventListener('click', async () => {
      if (state.adminDraftResult.length !== CFG.NUMBERS_PER_GAME) return toast('Selecione as 6 dezenas.', 'error');
      try {
        const res = await apiPost({ action: 'setResult', adminPassword: state.adminPassword, resultado: state.adminDraftResult });
        if (!res.ok) throw new Error(res.error);
        applyServerState(res);
        toast('Resultado publicado no topo!', 'gold');
      } catch (err) { toast(err.message, 'error'); }
    });

    $('btnClearResult').addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Remover resultado oficial?',
        message: 'As dezenas sorteadas deixarão de aparecer no topo.',
        confirmLabel: 'Remover',
        danger: true
      });
      if (!ok) return;
      try {
        const res = await apiPost({ action: 'setResult', adminPassword: state.adminPassword, resultado: [] });
        if (!res.ok) throw new Error(res.error);
        state.adminDraftResult = [];
        applyServerState(res);
        toast('Resultado removido.');
      } catch (err) { toast(err.message, 'error'); }
    });

    $('btnToggleLock').addEventListener('click', async () => {
      try {
        const res = await apiPost({ action: 'setLock', adminPassword: state.adminPassword, apostasEncerradas: !state.config.apostasEncerradas });
        if (!res.ok) throw new Error(res.error);
        applyServerState(res);
        toast(state.config.apostasEncerradas ? 'Apostas encerradas.' : 'Apostas reabertas.');
      } catch (err) { toast(err.message, 'error'); }
    });

    $('adminParticipantsTbody').addEventListener('click', async (e) => {
      const pixBtn = e.target.closest('[data-admin-pix]');
      if (pixBtn) {
        try {
          const res = await apiPost({
            action: 'adminTogglePix',
            adminPassword: state.adminPassword,
            id: pixBtn.dataset.adminPix,
            field: pixBtn.dataset.field,
            value: pixBtn.dataset.val === '1'
          });
          if (!res.ok) throw new Error(res.error);
          applyServerState(res);
        } catch (err) { toast(err.message, 'error'); }
        return;
      }
      const delBtn = e.target.closest('[data-admin-delete]');
      if (delBtn) {
        const ok = await confirmDialog({
          title: `Excluir "${delBtn.dataset.adminName}"?`,
          message: 'A entrada e todos os jogos desse participante serão removidos.',
          confirmLabel: 'Excluir',
          danger: true
        });
        if (!ok) return;
        try {
          const res = await apiPost({ action: 'deleteParticipant', adminPassword: state.adminPassword, id: delBtn.dataset.adminDelete });
          if (!res.ok) throw new Error(res.error);
          applyServerState(res);
          toast('Participante excluído.');
        } catch (err) { toast(err.message, 'error'); }
      }
    });

    $('btnResetDemo').addEventListener('click', () => {
      saveDemoState(createInitialDemoState());
      refreshState(true);
      toast('Exemplos restaurados.');
    });

    $('btnWipeDemo').addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Zerar dados locais?',
        message: 'Todos os participantes e jogos salvos nesta prévia serão apagados.',
        confirmLabel: 'Zerar tudo',
        danger: true
      });
      if (!ok) return;
      saveDemoState({ participants: [], config: { resultado: [], apostasEncerradas: false, atualizadoEm: '' } });
      refreshState(true);
      toast('Dados zerados.');
    });
  }

  function init() {
    document.title = CFG.TITLE;
    $('loginTitle').textContent = CFG.TITLE;
    $('loginSubtitle').textContent = CFG.SUBTITLE;
    $('appTitle').textContent = CFG.TITLE;

    if (IS_DEMO) $('loginDemoHint').classList.remove('hidden');
    if (CFG.PIX_KEY && String(CFG.PIX_KEY).trim()) {
      $('pixKeyBox').classList.remove('hidden');
      $('pixKeyText').textContent = CFG.PIX_KEY;
      $('pixReceiverName').textContent = CFG.PIX_RECEIVER || 'Organizador';

      $('gatePixKeyBox').classList.remove('hidden');
      $('gatePixKeyText').textContent = CFG.PIX_KEY;
      $('gatePixReceiver').textContent = CFG.PIX_RECEIVER || 'Organizador';
    }

    initDialogLightDismissFallback();
    bindEvents();

    if (CFG.AUTO_REFRESH_SECONDS > 0 && !IS_DEMO) {
      let lastRefreshAt = Date.now();
      const intervalMs = CFG.AUTO_REFRESH_SECONDS * 1000;
      setInterval(() => {
        if (!document.hidden && isLoggedIn() && !state.isLoading) {
          lastRefreshAt = Date.now();
          refreshState(true);
        }
      }, intervalMs);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && isLoggedIn() && !state.isLoading && (Date.now() - lastRefreshAt >= intervalMs)) {
          lastRefreshAt = Date.now();
          refreshState(true);
        }
      });
    }

    if (isAdminUrlRequested()) {
      openAdminRoute();
    } else if (isLoggedIn()) {
      enterAfterLogin();
    } else {
      showScreen('login');
    }
  }

  init();
})();
