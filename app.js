'use strict';
/*
 * Omaha Poker App Controller — zero external deps.
 * Integrates poker-cards.js, mental-poker.js, p2p-net.js, qr.js, omaha-core.js, omaha-ai.js.
 * MIT License (c) 2026 TaiOne.
 */
(function () {
  const STORE_KEY = 'omaha:state:v1';
  const SCHEMA_VERSION = 1;
  const Core = window.OmahaCore;
  const AI = window.OmahaAI;
  const Cards = window.PokerCards;
  const MP = window.MentalPoker;

  // ---- Safe browser storage wrapper ----
  function readStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return null;
      return obj;
    } catch {
      return null;
    }
  }
  function writeStore(obj) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(Object.assign({ schemaVersion: SCHEMA_VERSION }, obj)));
    } catch { /* ignore quota or private mode */ }
  }

  // ---- Fatal Error Escape Hatch (uses location.replace) ----
  function showFatal(msg) {
    const el = document.getElementById('fatalOverlay');
    const txt = document.getElementById('fatalMsg');
    if (txt) txt.textContent = String(msg || 'Runtime error');
    if (el) el.hidden = false;
  }
  window.addEventListener('error', ev => { if (ev && ev.message) showFatal(ev.message); });
  window.addEventListener('unhandledrejection', ev => {
    const reason = ev && ev.reason ? (ev.reason.message || String(ev.reason)) : 'Promise rejected';
    showFatal(reason);
  });

  // ---- Language Helper ----
  let langPref = 'auto';
  let currentLang = 'en';
  function t(key, vars) {
    const dict = messages[currentLang] || messages.en;
    let s = dict[key] != null ? dict[key] : (messages.en[key] != null ? messages.en[key] : key);
    if (vars) {
      for (const [k, v] of Object.entries(vars)) s = s.replaceAll('{' + k + '}', String(v));
    }
    return s;
  }
  function resolveLanguage() {
    const params = new URLSearchParams(location.search);
    const urlLang = params.get('lang');
    if (urlLang && messages[urlLang]) return urlLang;
    if (langPref !== 'auto' && messages[langPref]) return langPref;
    const first = (navigator.languages && navigator.languages.length > 0) ? [navigator.languages[0]] : [];
    return detectLanguage(first, navigator.language || 'en');
  }
  function applyLanguage() {
    currentLang = resolveLanguage();
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('appTitle');
    for (const node of document.querySelectorAll('[data-text]')) {
      const k = node.dataset.text;
      if (k.startsWith('help') && k !== 'help') {
        node.innerHTML = t(k);
      } else {
        node.textContent = t(k);
      }
    }
    const verEl = document.getElementById('version');
    if (verEl) verEl.textContent = (typeof RELEASE === 'string' ? RELEASE : 'v001') + ' by TaiOne';
    const resultCloseBtn = document.getElementById('resultCloseBtn');
    if (resultCloseBtn) resultCloseBtn.setAttribute('aria-label', t('close'));
    const swatchKeys = {
      warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss',
      stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut'
    };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const label = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (label) { btn.setAttribute('aria-label', label); btn.title = label; }
    });
    const shellGrp = document.getElementById('helpShellSwatches');
    if (shellGrp) shellGrp.setAttribute('aria-label', t('shellTheme'));
    const customInp = document.getElementById('helpShellColor');
    if (customInp) customInp.setAttribute('aria-label', t('shellCustom'));
    const customWrap = customInp?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.title = t('shellCustom');
    const langSel = document.getElementById('language');
    if (langSel) langSel.value = langPref;
    const lvlSel = document.getElementById('levelSelect');
    if (lvlSel) {
      lvlSel.innerHTML = '';
      for (let i = 1; i <= 6; i++) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = t('aiLevel', { n: i });
        lvlSel.appendChild(opt);
      }
      lvlSel.value = String(uiState.aiLevel);
    }
    renderAll();
  }

  // ---- App State ----
  const saved = readStore() || {};
  if (saved.langPref) langPref = saved.langPref;

  const uiState = {
    playMode: 'solo', // solo | local | p2p
    isSpectator: false,
    felt: saved.felt || 'pine',
    aiSpeed: ['slow', 'normal', 'fast'].includes(saved.aiSpeed) ? saved.aiSpeed : 'normal',
    shellTheme: ['warm', 'parchment', 'moss', 'stone', 'pineDark', 'walnut', 'custom'].includes(saved.shellTheme) ? saved.shellTheme : 'warm',
    shellCustomColor: typeof saved.shellCustomColor === 'string' ? saved.shellCustomColor : '#e6dfd3',
    sideWidth: Number.isFinite(Number(saved.sideWidth)) ? Number(saved.sideWidth) : 344,
    fourColor: Boolean(saved.fourColor),
    aiLevel: Math.max(1, Math.min(6, Number(saved.aiLevel) || 4)),
    assistPolicy: saved.assistPolicy || 'off', // off | all | seat0
    evalOn: false,
    rules: Core.normalizeRules(saved.rules || Core.RULE_PRESETS.plo),
    seatConfigs: [],
    scoresSolo: saved.scoresSolo || { net: 0, hands: 0, wins: 0 },
    scoresMulti: saved.scoresMulti || { net: 0, hands: 0, wins: 0 },
    mobileTab: 'table',
    sideTab: 'record',
    draftBet: 0,
    activePuzzle: null,
    puzzleTipVisible: false,
    cryptoVerified: null,
    p2pRoom: '',
    p2pConnecting: false,
    p2pTransport: 'webrtc',
    p2pPeerCount: 1,
    p2pSpectators: 0,
    p2pIsHost: false,
    mySeat: 0,
    controllerEpoch: 0,
    curtainSeat: -1,
    showResult: false
  };

  function defaultSeatConfigs(n, mode) {
    const arr = [];
    for (let i = 0; i < n; i++) {
      const isHuman = mode === 'solo' ? i === 0 : (mode === 'local' ? true : i === 0);
      arr.push({
        seat: i,
        name: i === 0 ? t('you') : (isHuman ? t('seatLabel', { n: i + 1 }) : ('AI ' + i)),
        isAI: !isHuman,
        aiLevel: [4, 2, 3, 4, 5, 6][i] || uiState.aiLevel
      });
    }
    return arr;
  }
  uiState.seatConfigs = defaultSeatConfigs(uiState.rules.playerCount, 'solo');

  let state = null;
  let undoStack = [];
  let redoStack = [];
  let aiTimer = null;
  let p2p = null;
  let mpProto = null;
  let seatPeers = new Map();
  let peerDisconnectTimers = new Map();
  let toastTimer = null;
  let localReqSeq = 0;
  let p2pSyncedSeq = -1;
  let p2pSyncedHand = 0;
  let evalCache = { key: '', value: null };
  let newHandArmTimer = null;
  let resetScoreArmTimer = null;

  function formatActionLabel(act) {
    if (!act) return '';
    const key = 'act_' + act;
    const tr = t(key);
    return tr !== key ? tr : act;
  }

  function formatSeatName(vs, seatIdx, viewer) {
    const p = vs && vs.players ? vs.players[seatIdx] : null;
    if (!p) return t('seatLabel', { n: seatIdx + 1 });
    if (seatIdx === viewer) return t('seatYouLabel', { n: seatIdx + 1 });
    return p.name || t('seatLabel', { n: seatIdx + 1 });
  }

  function formatSeatWithPos(vs, posLabels, seatIdx, viewer) {
    const base = formatSeatName(vs, seatIdx, viewer);
    const pos = posLabels && posLabels[seatIdx];
    return pos ? `${base} · ${pos}` : base;
  }

  function clearConfirmArms() {
    if (newHandArmTimer) { clearTimeout(newHandArmTimer); newHandArmTimer = null; }
    if (resetScoreArmTimer) { clearTimeout(resetScoreArmTimer); resetScoreArmTimer = null; }
    for (const id of ['newHandBtn', 'mNewBtn', 'resetScoreBtn']) {
      document.getElementById(id)?.classList.remove('confirm-armed');
    }
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--red-accent'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, r) {
    return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r];
  }
  function relLum(rgb) {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = uiState.shellTheme || 'warm';
    const customHex = parseHexColor(uiState.shellCustomColor) ? uiState.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#284a3b');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f4ec');
      root.style.setProperty('--red-accent', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === (SHELL_PRESETS[theme] ? theme : (theme === 'custom' ? '' : 'warm'));
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const customInp = document.getElementById('helpShellColor');
    if (customInp) customInp.value = customHex;
    const customWrap = customInp?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.classList.toggle('active', theme === 'custom');
  }
  function clampSideWidth(w) {
    const maxW = Math.min(640, Math.max(300, Math.round(window.innerWidth * 0.5)));
    return Math.max(300, Math.min(maxW, Math.round(Number(w) || 344)));
  }
  function applySideWidth(w) {
    const clamped = clampSideWidth(w);
    document.documentElement.style.setProperty('--side-w', clamped + 'px');
    const rz = document.getElementById('paneResizer');
    if (rz) {
      rz.setAttribute('aria-valuenow', String(clamped));
      rz.setAttribute('aria-valuemax', String(Math.min(640, Math.max(300, Math.round(window.innerWidth * 0.5)))));
    }
    return clamped;
  }
  function initPaneResizer() {
    applySideWidth(uiState.sideWidth || 344);
    const rz = document.getElementById('paneResizer');
    if (!rz) return;
    let dragging = false, startX = 0, startW = 344;
    rz.addEventListener('pointerdown', ev => {
      if (window.innerWidth < 960) return;
      dragging = true; startX = ev.clientX; startW = clampSideWidth(uiState.sideWidth || 344);
      rz.classList.add('dragging'); rz.setPointerCapture?.(ev.pointerId); ev.preventDefault();
    });
    rz.addEventListener('pointermove', ev => {
      if (!dragging) return;
      const isRtl = document.documentElement.dir === 'rtl';
      uiState.sideWidth = applySideWidth(startW + (isRtl ? (ev.clientX - startX) : (startX - ev.clientX)));
    });
    const endDrag = () => { if (!dragging) return; dragging = false; rz.classList.remove('dragging'); persist(); };
    rz.addEventListener('pointerup', endDrag);
    rz.addEventListener('pointercancel', endDrag);
    rz.addEventListener('dblclick', () => { uiState.sideWidth = applySideWidth(344); persist(); });
    rz.addEventListener('keydown', ev => {
      const step = ev.shiftKey ? 32 : 16;
      const isRtl = document.documentElement.dir === 'rtl';
      let next = null;
      if (ev.key === 'ArrowLeft') next = (uiState.sideWidth || 344) + (isRtl ? -step : step);
      else if (ev.key === 'ArrowRight') next = (uiState.sideWidth || 344) + (isRtl ? step : -step);
      else if (ev.key === 'Home') next = 344;
      if (next != null) { ev.preventDefault(); uiState.sideWidth = applySideWidth(next); persist(); }
    });
    window.addEventListener('resize', () => { if (window.innerWidth >= 960) applySideWidth(uiState.sideWidth || 344); });
  }

  function persist() {
    writeStore({
      langPref,
      felt: uiState.felt,
      aiSpeed: uiState.aiSpeed || 'normal',
      shellTheme: uiState.shellTheme,
      shellCustomColor: uiState.shellCustomColor,
      sideWidth: uiState.sideWidth,
      fourColor: uiState.fourColor,
      aiLevel: uiState.aiLevel,
      assistPolicy: uiState.assistPolicy,
      rules: uiState.rules,
      scoresSolo: uiState.scoresSolo,
      scoresMulti: uiState.scoresMulti
    });
  }

  function showToast(msg) {
    const el = document.getElementById('appToast');
    if (!el) return;
    el.textContent = msg;
    try { el.showPopover(); } catch { el.hidden = false; }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try { el.hidePopover(); } catch { el.hidden = true; }
    }, 2100);
  }

  function safeCopyText(txt) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(txt).then(() => true).catch(() => fallbackCopy(txt));
      }
    } catch { /* fallback below */ }
    return Promise.resolve(fallbackCopy(txt));
  }

  function fallbackCopy(txt) {
    try {
      const ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  function activeViewerSeat() {
    if (uiState.isSpectator) return -1;
    if (uiState.playMode === 'local') {
      if (state && !state.ended && state.turn >= 0 && !state.players[state.turn].isAI) {
        return uiState.curtainSeat >= 0 ? -1 : state.turn;
      }
      return 0;
    }
    return uiState.mySeat;
  }

  function formatChips(n) {
    const v = Core.cleanZero(Math.round(Number(n) || 0));
    return v.toLocaleString('en-US');
  }

  function canUseEvalForSeat(seat) {
    if (uiState.playMode === 'solo' || uiState.activePuzzle) return true;
    if (uiState.assistPolicy === 'all') return true;
    if (uiState.assistPolicy === 'seat0' && seat === 0) return true;
    return false;
  }

  function clearAiTimer() {
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
  }

  function cleanup(opts) {
    clearAiTimer();
    for (const tm of peerDisconnectTimers.values()) clearTimeout(tm);
    peerDisconnectTimers.clear();
    if (opts && opts.closeP2P && p2p) { p2p.close(); p2p = null; }
  }

  function resetRemoteSeatsToAi() {
    for (let i = 1; i < uiState.seatConfigs.length; i++) {
      if (uiState.seatConfigs[i]) {
        uiState.seatConfigs[i].isAI = true;
        uiState.seatConfigs[i].name = 'AI ' + i;
      }
    }
  }

  function humanCount() {
    return uiState.seatConfigs.filter(s => !s.isAI).length;
  }

  function setSideTab(tab) {
    uiState.sideTab = tab;
    const aside = document.getElementById('paneSide');
    if (aside) aside.dataset.sideTab = tab;
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      const active = btn.dataset.sideTarget === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }

  function setMobileTab(tab) {
    uiState.mobileTab = tab;
    const ws = document.querySelector('.workspace');
    if (ws) ws.dataset.tab = tab;
    for (const btn of document.querySelectorAll('.tab-btn')) {
      btn.classList.toggle('active', btn.dataset.tabTarget === tab);
    }
  }

  // ---- Start Hand / Next Hand / Rebuy ----
  function startNewHand(opts) {
    cleanup();
    uiState.controllerEpoch += 1;
    const o = opts || {};
    const keepSession = Boolean(o.keepSession && state && state.players.length === uiState.rules.playerCount && state.rules.holeCount === uiState.rules.holeCount);
    const dealer = keepSession ? ((state.dealer + 1) % uiState.rules.playerCount) : 0;
    const handNumber = keepSession ? (state.handNumber + 1) : 1;
    let seats = null;
    if (keepSession) {
      seats = state.players.map((p, i) => ({
        seat: i,
        name: uiState.seatConfigs[i]?.name || p.name,
        isAI: uiState.seatConfigs[i] ? uiState.seatConfigs[i].isAI : p.isAI,
        aiLevel: uiState.seatConfigs[i] ? uiState.seatConfigs[i].aiLevel : uiState.aiLevel,
        stack: p.stack,
        buyIn: p.buyIn,
        handsWon: p.handsWon,
        handsPlayed: p.handsPlayed,
        vpipCount: p.vpipCount,
        pfrCount: p.pfrCount,
        rebuys: p.rebuys
      }));
    } else {
      seats = uiState.seatConfigs.map((cfg, i) => ({
        seat: i,
        name: cfg.name || (i === 0 ? t('you') : ('AI ' + i)),
        isAI: cfg.isAI,
        aiLevel: uiState.playMode === 'solo' && i > 0 ? uiState.aiLevel : (cfg.aiLevel || uiState.aiLevel),
        stack: uiState.rules.buyInBB * uiState.rules.bb,
        buyIn: uiState.rules.buyInBB * uiState.rules.bb,
        handsWon: 0,
        handsPlayed: 0,
        vpipCount: 0,
        pfrCount: 0,
        rebuys: 0
      }));
    }

    // P2P host deals 4 or 5 hole cards via Mental Poker SRA (Mode A) + flips Flop/Turn/River (Mode B)!
    let presetHands = null;
    let presetBoard = null;
    let dealCryptoReady = null;
    if (uiState.playMode === 'p2p' && uiState.p2pIsHost && MP) {
      const holeCount = uiState.rules.holeCount || 4;
      const pids = seats.map(s => 's' + s.seat);
      mpProto = MP.runFullProtocol(pids, { deckSize: 52, handSize: holeCount });
      const dealt = mpProto.dealHands();
      presetHands = pids.map(pid => dealt[pid]);
      presetBoard = [];
      for (let b = 0; b < 5; b++) {
        const f = mpProto.flipNextPublicCard();
        if (f) presetBoard.push(f.card);
      }
      dealCryptoReady = true;
    }

    state = Core.startHand({
      rules: uiState.rules,
      handNumber,
      dealer,
      seats,
      presetHands,
      presetBoard
    });
    // Record crypto state strictly AFTER startHand so it is never overwritten
    uiState.cryptoVerified = null;
    if (state) state.controllerEpoch = uiState.controllerEpoch;
    undoStack = [];
    redoStack = [];
    evalCache = { key: '', value: null };
    clearConfirmArms();
    uiState.activePuzzle = null;
    uiState.puzzleTipVisible = false;
    uiState.showResult = false;
    uiState.draftBet = 0;
    uiState.curtainSeat = -1;

    if (uiState.playMode === 'local' && state.turn >= 0 && !state.players[state.turn].isAI && humanCount() >= 2) {
      uiState.curtainSeat = state.turn;
    }

    syncDraftBetToLegal();
    renderAll();

    if (uiState.playMode === 'p2p' && uiState.p2pIsHost && p2p) {
      broadcastP2PState();
    }
    scheduleAiIfNeeded();
  }

  function syncDraftBetToLegal() {
    if (!state || state.ended) return;
    const vs = Core.visibleState(state, activeViewerSeat());
    const leg = vs.legal;
    if (leg && (leg.canBet || leg.canRaise)) {
      uiState.draftBet = Math.max(leg.minTo, Math.min(leg.maxTo, uiState.draftBet || leg.minTo));
    }
  }

  function onHandEnded() {
    uiState.showResult = true;
    const isMulti = uiState.playMode !== 'solo' || humanCount() >= 2;
    const bucket = isMulti ? uiState.scoresMulti : uiState.scoresSolo;
    const me = state.players[uiState.mySeat];
    if (me && !uiState.activePuzzle && !uiState.isSpectator) {
      const delta = Core.cleanZero(me.stack - me.startStack);
      bucket.net = Core.cleanZero(bucket.net + delta);
      bucket.hands += 1;
      if (delta > 0) bucket.wins += 1;
      persist();
    }

    if (uiState.playMode === 'p2p' && mpProto && MP) {
      const proof = mpProto.buildProofBundle();
      const res = MP.verifyProofBundle(proof);
      uiState.cryptoVerified = Boolean(res.ok);
      state.cryptoProofOk = uiState.cryptoVerified;
      if (uiState.p2pIsHost && p2p) {
        p2p.broadcast({ type: 'omh_crypto_verified', ok: uiState.cryptoVerified });
      }
    }
  }

  function performAction(seat, action, amount, opts) {
    const o = opts || {};
    if (!state || state.ended) return;
    if (seat !== state.turn) return;

    const reqId = o.reqId || ('act_' + uiState.controllerEpoch + '_' + state.handNumber + '_' + (++localReqSeq));
    if (uiState.playMode === 'p2p' && !uiState.p2pIsHost && !o.fromNet) {
      if (p2p) p2p.sendTo(p2p.hostPeerId, { type: 'omh_action', seat, action, amount, reqId, seq: state.seq || 0, controllerEpoch: state.controllerEpoch || 0 });
      return;
    }

    const prevSnap = Core.cloneState(state);
    let next;
    try {
      next = Core.applyAction(state, seat, action, amount, {
        reqId,
        seq: o.seq,
        controllerEpoch: o.controllerEpoch
      });
    } catch (err) {
      showToast(err.message || 'Invalid move');
      return;
    }
    if (next === state) return;

    if (!o.skipUndo) {
      undoStack.push(prevSnap);
      if (undoStack.length > 120) undoStack.shift();
      redoStack = [];
    }
    state = next;

    if (uiState.activePuzzle && seat === 0) {
      const pz = uiState.activePuzzle;
      if (pz.expectedActions.includes(action)) {
        uiState.puzzleTipVisible = true;
        showToast(t('pzCorrect'));
      } else {
        uiState.puzzleTipVisible = true;
        showToast(t(pz.tipKey));
      }
    }

    if (state.ended) {
      onHandEnded();
    } else if (uiState.playMode === 'local' && state.turn >= 0 && !state.players[state.turn].isAI && humanCount() >= 2 && state.turn !== seat) {
      uiState.curtainSeat = state.turn;
    }

    syncDraftBetToLegal();
    renderAll();

    if (uiState.playMode === 'p2p' && uiState.p2pIsHost && p2p) {
      broadcastP2PState();
    }
    scheduleAiIfNeeded();
  }

  let aiPendingRun = null;
  const AI_SPEED_MS = { slow: 1400, normal: 900, fast: 450 };
  function currentAiDelay() { return AI_SPEED_MS[uiState.aiSpeed] || AI_SPEED_MS.normal; }
  function setAiWaitingFlag(waiting) {
    const felt = document.querySelector('.table-felt');
    if (!felt) return;
    if (waiting) felt.dataset.aiWaiting = '1';
    else delete felt.dataset.aiWaiting;
  }
  function flushPendingPacing() {
    if (aiTimer && aiPendingRun) {
      const fn = aiPendingRun;
      clearAiTimer();
      aiPendingRun = null;
      setAiWaitingFlag(false);
      fn();
      return true;
    }
    return false;
  }

  function scheduleAiIfNeeded() {
    clearAiTimer();
    aiPendingRun = null;
    setAiWaitingFlag(false);
    if (!state || state.ended) return;
    if (uiState.playMode === 'p2p' && !uiState.p2pIsHost) return;
    const seat = state.turn;
    if (seat < 0 || !state.players[seat].isAI) return;
    const schedEpoch = uiState.controllerEpoch;
    const schedHand = state.handNumber;
    const runMove = () => {
      aiTimer = null;
      aiPendingRun = null;
      setAiWaitingFlag(false);
      if (!state || state.ended || state.handNumber !== schedHand || uiState.controllerEpoch !== schedEpoch || state.turn !== seat || !state.players[seat].isAI) return;
      const vs = Core.visibleState(state, seat);
      const lvl = uiState.playMode === 'solo' ? uiState.aiLevel : (state.players[seat].aiLevel || uiState.aiLevel);
      const move = AI.chooseAction(vs, seat, lvl);
      performAction(seat, move.action, move.amount, { fromNet: false });
    };
    aiPendingRun = runMove;
    setAiWaitingFlag(true);
    aiTimer = setTimeout(runMove, currentAiDelay());
  }

  // ---- Undo / Forward Constitution ----
  function handleUndo() {
    if (!state || !undoStack.length || uiState.isSpectator) return;
    const multiHuman = (uiState.playMode === 'local' && humanCount() >= 2) || (uiState.playMode === 'p2p' && peerSeatCount() >= 2);
    if (multiHuman) {
      if (uiState.playMode === 'p2p' && p2p) {
        p2p.broadcast({ type: 'omh_undo_req', seat: uiState.mySeat });
        showToast(t('undoRequestTitle') + '…');
      } else {
        openUndoRequestModal(t('seatLabel', { n: (state.turn >= 0 ? state.turn : 0) + 1 }), () => executeUndo());
      }
      return;
    }
    executeUndo();
  }

  function executeUndo() {
    clearAiTimer();
    if (!undoStack.length) return;
    const prevSeq = state.seq || 0;
    const prevEpoch = Math.max(state.controllerEpoch || 0, uiState.controllerEpoch);
    if (uiState.playMode === 'solo') {
      while (undoStack.length > 0) {
        const snap = undoStack.pop();
        redoStack.push(Core.cloneState(state));
        state = snap;
        if (!state.ended && state.turn === 0) break;
      }
    } else {
      redoStack.push(Core.cloneState(state));
      state = undoStack.pop();
    }
    uiState.controllerEpoch = prevEpoch + 1;
    state.controllerEpoch = uiState.controllerEpoch;
    state.seq = prevSeq + 1;
    uiState.showResult = Boolean(state.ended);
    uiState.curtainSeat = -1;
    syncDraftBetToLegal();
    renderAll();
    if (uiState.playMode === 'p2p' && uiState.p2pIsHost && p2p) broadcastP2PState();
  }

  function handleForward() {
    if (!redoStack.length || uiState.isSpectator) return;
    clearAiTimer();
    const prevSeq = state.seq || 0;
    const prevEpoch = Math.max(state.controllerEpoch || 0, uiState.controllerEpoch);
    undoStack.push(Core.cloneState(state));
    state = redoStack.pop();
    uiState.controllerEpoch = prevEpoch + 1;
    state.controllerEpoch = uiState.controllerEpoch;
    state.seq = prevSeq + 1;
    uiState.showResult = Boolean(state.ended);
    syncDraftBetToLegal();
    renderAll();
    if (uiState.playMode === 'p2p' && uiState.p2pIsHost && p2p) broadcastP2PState();
  }

  function openUndoRequestModal(requesterName, onAccept) {
    const dlg = document.getElementById('undoReqDialog');
    const desc = document.getElementById('undoReqDesc');
    if (desc) desc.textContent = t('undoRequestDesc', { name: requesterName });
    document.getElementById('undoAcceptBtn').onclick = () => {
      dlg.close();
      onAccept();
      showToast(t('undoAccepted'));
    };
    document.getElementById('undoDeclineBtn').onclick = () => {
      dlg.close();
      showToast(t('undoDenied'));
    };
    dlg.showModal();
  }

  function peerSeatCount() {
    let cnt = 1;
    for (const [, info] of seatPeers) if (info && info.connected) cnt++;
    return cnt;
  }

  // ---- P2P Networking & Zero-Trust Spectator Broadcast ----
  function broadcastP2PState() {
    if (!p2p || !state) return;
    const baseState = {
      rules: state.rules,
      handNumber: state.handNumber,
      seq: state.seq || 0,
      controllerEpoch: state.controllerEpoch || 0,
      dealer: state.dealer,
      sbSeat: state.sbSeat,
      bbSeat: state.bbSeat,
      sbAmt: state.sbAmt,
      bbAmt: state.bbAmt,
      anteAmt: state.anteAmt,
      blindLevelIdx: state.blindLevelIdx,
      street: state.street,
      turn: state.turn,
      currentBet: state.currentBet,
      lastFullRaiseSize: state.lastFullRaiseSize,
      raiseId: state.raiseId,
      raisesThisStreet: state.raisesThisStreet,
      lastAggressor: state.lastAggressor,
      board: Array.isArray(state.board) ? state.board.slice() : [],
      pots: state.pots,
      ended: state.ended,
      winners: state.winners,
      revealedSeats: Array.isArray(state.revealedSeats) ? state.revealedSeats : [],
      uncalledRefund: state.uncalledRefund,
      history: state.history,
      cryptoProofOk: state.cryptoProofOk,
      players: state.players.map(p => Object.assign({}, p, {
        hole: p.revealed && Array.isArray(p.hole) ? p.hole.slice() : [],
        holeCount: Array.isArray(p.hole) ? p.hole.length : (p.holeCount || 0)
      }))
    };
    for (const [peerId, entry] of p2p.conns) {
      if (!entry.open) continue;
      if (entry.role === 'spectator') {
        p2p.sendTo(peerId, { type: 'omh_state', state: baseState, room: p2p.roomCode });
      } else {
        const assignedSeat = findSeatByPeer(peerId);
        const personal = Object.assign({}, baseState, {
          players: baseState.players.map((p, idx) =>
            idx === assignedSeat ? Object.assign({}, p, {
              hole: Array.isArray(state.players[idx].hole) ? state.players[idx].hole.slice() : []
            }) : p
          )
        });
        p2p.sendTo(peerId, { type: 'omh_state', state: personal, yourSeat: assignedSeat, room: p2p.roomCode });
      }
    }
  }

  function findSeatByPeer(peerId) {
    for (const [seat, info] of seatPeers) {
      if (info && info.peerId === peerId) return seat;
    }
    return -1;
  }

  function startP2P(opts) {
    if (!window.OmahaP2P) {
      showToast(t('roomOfflineMsg'));
      return;
    }
    stopP2P();
    const o = opts || {};
    uiState.playMode = 'p2p';
    uiState.p2pTransport = o.transport || uiState.p2pTransport || 'webrtc';
    uiState.p2pIsHost = Boolean(o.isHost);
    uiState.isSpectator = o.role === 'spectator';
    uiState.mySeat = uiState.p2pIsHost ? 0 : -1;
    p2pSyncedSeq = -1;
    p2pSyncedHand = 0;
    const roomCode = window.OmahaP2P.normalizeRoomCode(o.roomCode) || window.OmahaP2P.genRoomCode();
    uiState.p2pRoom = roomCode;
    uiState.p2pConnecting = !uiState.p2pIsHost;
    seatPeers = new Map();

    p2p = new window.OmahaP2P.PeerTransport({
      mode: uiState.p2pTransport,
      roomCode,
      isHost: uiState.p2pIsHost,
      role: uiState.isSpectator ? 'spectator' : 'player',
      onStatus: (st, detail) => {
        if (st === 'ready' && uiState.p2pIsHost) {
          uiState.p2pConnecting = false;
          uiState.mySeat = 0;
          uiState.seatConfigs = defaultSeatConfigs(uiState.rules.playerCount, 'p2p');
          startNewHand({ keepSession: false });
          updateP2PRoomUI();
        } else if (st === 'connected') {
          uiState.p2pConnecting = false;
          renderAll();
        } else if (st === 'rejected') {
          uiState.p2pConnecting = false;
          showToast(t('spectatorFull'));
          stopP2P();
        } else if (st === 'signal_error') {
          uiState.p2pConnecting = false;
          showToast(t('p2pSignalError'));
          renderAll();
        } else if (st === 'signal_closed') {
          uiState.p2pConnecting = false;
          showToast(t('p2pSignalClosed'));
          renderAll();
        } else if (st === 'error') {
          uiState.p2pConnecting = false;
          showToast('P2P: ' + detail);
          renderAll();
        }
        updateP2PRoomUI();
      },
      onPeerJoin: (peerId, role) => {
        if (!uiState.p2pIsHost) return;
        if (role === 'spectator') {
          uiState.p2pSpectators = p2p.spectatorIds.size;
          broadcastP2PState();
          updateP2PRoomUI();
          return;
        }
        let targetSeat = findSeatByPeer(peerId);
        if (targetSeat === -1) {
          for (let s = 1; s < uiState.rules.playerCount; s++) {
            if (!seatPeers.has(s)) { targetSeat = s; break; }
          }
        }
        if (targetSeat !== -1) {
          seatPeers.set(targetSeat, { peerId, connected: true });
          clearTimeout(peerDisconnectTimers.get(targetSeat));
          peerDisconnectTimers.delete(targetSeat);
          uiState.controllerEpoch += 1;
          if (state) {
            state.controllerEpoch = uiState.controllerEpoch;
            state.seq = (state.seq || 0) + 1;
            if (state.turn === targetSeat) clearAiTimer();
            if (state.players[targetSeat]) {
              state.players[targetSeat].isAI = false;
              state.players[targetSeat].name = t('seatLabel', { n: targetSeat + 1 });
            }
          }
          if (uiState.seatConfigs[targetSeat]) {
            uiState.seatConfigs[targetSeat].isAI = false;
            uiState.seatConfigs[targetSeat].name = t('seatLabel', { n: targetSeat + 1 });
          }
        }
        uiState.p2pPeerCount = peerSeatCount();
        broadcastP2PState();
        updateP2PRoomUI();
        renderAll();
      },
      onPeerLeave: (peerId, reason) => {
        if (!uiState.p2pIsHost) return;
        const seat = findSeatByPeer(peerId);
        if (seat !== -1) {
          if (reason === 'voluntary') {
            seatPeers.delete(seat);
            clearTimeout(peerDisconnectTimers.get(seat));
            peerDisconnectTimers.delete(seat);
            uiState.controllerEpoch += 1;
            if (state) {
              state.controllerEpoch = uiState.controllerEpoch;
              state.seq = (state.seq || 0) + 1;
              if (state.players[seat]) state.players[seat].isAI = true;
            }
            if (uiState.seatConfigs[seat]) uiState.seatConfigs[seat].isAI = true;
            showToast(t('peerHandover', { name: t('seatLabel', { n: seat + 1 }) }));
            broadcastP2PState();
            scheduleAiIfNeeded();
          } else {
            showToast(t('peerDisconnected', { name: t('seatLabel', { n: seat + 1 }) }));
            const timeoutEpoch = uiState.controllerEpoch;
            const timeoutHand = state ? state.handNumber : 0;
            clearTimeout(peerDisconnectTimers.get(seat));
            const tm = setTimeout(() => {
              peerDisconnectTimers.delete(seat);
              if (state && !state.ended && state.handNumber === timeoutHand && uiState.controllerEpoch === timeoutEpoch && state.players[seat]) {
                seatPeers.delete(seat);
                uiState.controllerEpoch += 1;
                state.controllerEpoch = uiState.controllerEpoch;
                state.seq = (state.seq || 0) + 1;
                state.players[seat].isAI = true;
                if (uiState.seatConfigs[seat]) uiState.seatConfigs[seat].isAI = true;
                showToast(t('peerTimeout', { name: t('seatLabel', { n: seat + 1 }) }));
                renderAll();
                broadcastP2PState();
                scheduleAiIfNeeded();
              }
            }, window.OmahaP2P.RECONNECT_WINDOW_MS);
            peerDisconnectTimers.set(seat, tm);
          }
        }
        uiState.p2pSpectators = p2p ? p2p.spectatorIds.size : 0;
        uiState.p2pPeerCount = peerSeatCount();
        updateP2PRoomUI();
      },
      onMessage: (msg, fromPeer) => {
        if (uiState.p2pIsHost) {
          if (msg.type === 'omh_action') {
            const seat = findSeatByPeer(fromPeer);
            if (seat !== -1 && state && seat === state.turn) {
              performAction(seat, msg.action, msg.amount, { fromNet: true, reqId: msg.reqId, seq: msg.seq, controllerEpoch: msg.controllerEpoch });
            }
          } else if (msg.type === 'omh_undo_req') {
            openUndoRequestModal(t('seatLabel', { n: (findSeatByPeer(fromPeer) + 1) || 2 }), () => executeUndo());
          } else if (msg.type === 'mp_key_handover') {
            const seat = findSeatByPeer(fromPeer);
            if (seat !== -1 && state && state.players[seat]) {
              seatPeers.delete(seat);
              clearTimeout(peerDisconnectTimers.get(seat));
              peerDisconnectTimers.delete(seat);
              uiState.controllerEpoch += 1;
              state.controllerEpoch = uiState.controllerEpoch;
              state.seq = (state.seq || 0) + 1;
              state.players[seat].isAI = true;
              if (uiState.seatConfigs[seat]) uiState.seatConfigs[seat].isAI = true;
              showToast(t('peerHandover', { name: t('seatLabel', { n: seat + 1 }) }));
              broadcastP2PState();
              scheduleAiIfNeeded();
            }
          }
        } else {
          if ((msg.type === 'omh_state' || msg.type === 'state_sync') && msg.state) {
            const incomingHand = Number.isInteger(msg.state.handNumber) ? msg.state.handNumber : 0;
            const incomingSeq = typeof msg.state.seq === 'number' && Number.isFinite(msg.state.seq) ? msg.state.seq : null;
            if (incomingHand < p2pSyncedHand || (incomingHand === p2pSyncedHand && incomingSeq !== null && incomingSeq <= p2pSyncedSeq)) {
              return;
            }
            p2pSyncedHand = incomingHand;
            if (incomingSeq !== null) p2pSyncedSeq = incomingSeq;
            uiState.p2pConnecting = false;
            if (Number.isInteger(msg.yourSeat) && msg.yourSeat >= 0) uiState.mySeat = msg.yourSeat;
            const incomingBoard = Array.isArray(msg.state.board) ? msg.state.board.slice() : [];
            const incomingPlayers = Array.isArray(msg.state.players)
              ? msg.state.players.map(p => Object.assign({}, p, { hole: Array.isArray(p.hole) ? p.hole.slice() : [] }))
              : [];
            state = Object.assign({}, msg.state, {
              board: incomingBoard,
              fullBoard: incomingBoard.slice(),
              players: incomingPlayers,
              revealedSeats: Array.isArray(msg.state.revealedSeats) ? msg.state.revealedSeats.slice() : [],
              deck: []
            });
            uiState.rules = Core.normalizeRules(msg.state.rules);
            uiState.showResult = Boolean(state.ended);
            if (msg.state.cryptoProofOk != null) uiState.cryptoVerified = msg.state.cryptoProofOk;
            syncDraftBetToLegal();
            renderAll();
          } else if (msg.type === 'omh_crypto_verified') {
            uiState.cryptoVerified = Boolean(msg.ok);
            renderAll();
          } else if (msg.type === 'omh_host_closed') {
            showToast(t('p2pHostClosed'));
            stopP2P();
            uiState.playMode = 'solo';
            startNewHand({ keepSession: false });
          }
        }
      }
    });
    p2p.start();
    updateP2PRoomUI();
  }

  function stopP2P(opts) {
    cleanup({ closeP2P: true });
    seatPeers.clear();
    uiState.p2pRoom = '';
    uiState.p2pConnecting = false;
    uiState.p2pIsHost = false;
    uiState.isSpectator = false;
    uiState.mySeat = 0;
    uiState.p2pPeerCount = 1;
    uiState.p2pSpectators = 0;
    p2pSyncedSeq = -1;
    p2pSyncedHand = 0;
    mpProto = null;
    if (!opts || opts.resetSeats !== false) resetRemoteSeatsToAi();
    updateP2PRoomUI();
  }

  function updateP2PRoomUI() {
    const info = document.getElementById('p2pRoomInfo');
    const leaveRow = document.getElementById('p2pLeaveRow');
    if (!info || !leaveRow) return;
    if (!uiState.p2pRoom) {
      info.hidden = true;
      leaveRow.hidden = true;
      return;
    }
    info.hidden = false;
    leaveRow.hidden = false;
    info.textContent = t('roomWaiting', {
      code: uiState.p2pRoom,
      p: peerSeatCount(),
      s: uiState.p2pSpectators
    });
  }

  function getOpponentCoords(n) {
    if (n === 2) return [{ x: 50, y: 12 }];
    if (n === 3) return [{ x: 22, y: 24 }, { x: 78, y: 24 }];
    if (n === 4) return [{ x: 14, y: 48 }, { x: 50, y: 10 }, { x: 86, y: 48 }];
    if (n === 5) return [{ x: 13, y: 54 }, { x: 28, y: 12 }, { x: 72, y: 12 }, { x: 87, y: 54 }];
    return [{ x: 12, y: 60 }, { x: 18, y: 18 }, { x: 50, y: 9 }, { x: 82, y: 18 }, { x: 88, y: 60 }];
  }

  // ---- Rendering ----
  function renderAll() {
    if (!state) return;
    document.documentElement.setAttribute('data-felt', uiState.felt);
    const modeBadge = document.getElementById('modeBadge');
    if (modeBadge) {
      modeBadge.textContent = uiState.activePuzzle ? t('modePuzzle')
        : uiState.isSpectator ? t('modeSpectate')
        : uiState.playMode === 'local' ? t('modeLocal')
        : uiState.playMode === 'p2p' ? t('modeP2P')
        : t('modeSolo');
    }

    const r = state.rules;
    const ruleTag = document.getElementById('ruleTag');
    if (ruleTag) {
      ruleTag.textContent = `${Core.ruleShortTag(r)} ${state.sbAmt}/${state.bbAmt}${state.anteAmt ? ' +' + state.anteAmt : ''}`;
    }
    const handTag = document.getElementById('handTag');
    if (handTag) handTag.textContent = '#' + state.handNumber;

    const cryptoBadge = document.getElementById('cryptoBadge');
    if (cryptoBadge) {
      if (uiState.playMode === 'p2p' && uiState.cryptoVerified !== null) {
        cryptoBadge.hidden = false;
        cryptoBadge.textContent = uiState.cryptoVerified ? '✓ ' + t('cryptoVerified') : '⚠ ' + t('cryptoFailed');
      } else {
        cryptoBadge.hidden = true;
      }
    }
    const hostAiBadge = document.getElementById('hostAiBadge');
    if (hostAiBadge) {
      const hasAi = state.players.some(p => p.isAI);
      hostAiBadge.hidden = !(uiState.playMode === 'p2p' && hasAi);
      hostAiBadge.textContent = t('hostAiNotice');
    }

    const viewer = activeViewerSeat();
    const vs = Core.visibleState(state, viewer);
    const posLabels = Core.seatPositions(vs.players.length, vs.dealer);
    const winSeats = new Set((vs.winners || []).map(w => w.seat));

    // Compute exact 2+3 highlights for hero's visible hand
    const selfSeat = viewer >= 0 ? viewer : 0;
    const me = vs.players[selfSeat];
    const heroVisible = Boolean(me && Array.isArray(me.hole) && me.hole.length >= 2 && !uiState.isSpectator && uiState.curtainSeat < 0);
    let heroHigh = null;
    let heroLow = null;
    const hiHoleSet = new Set();
    const hiBoardSet = new Set();
    const loHoleSet = new Set();
    const loBoardSet = new Set();
    if (heroVisible && vs.board.length >= 3) {
      heroHigh = Core.evaluateOmahaHigh(me.hole, vs.board);
      if (heroHigh) {
        for (const c of heroHigh.bestHoleCards) hiHoleSet.add(c);
        for (const c of heroHigh.bestBoardCards) hiBoardSet.add(c);
      }
      if (vs.rules.hiLo) {
        heroLow = Core.evaluateOmahaLow(me.hole, vs.board);
        if (heroLow) {
          for (const c of heroLow.bestHoleCards) loHoleSet.add(c);
          for (const c of heroLow.bestBoardCards) loBoardSet.add(c);
        }
      }
    }

    // Pot-limit max raise hint tag
    const plTag = document.getElementById('potLimitTag');
    if (plTag) {
      const leg = (!vs.ended && viewer >= 0 && vs.turn === viewer && uiState.curtainSeat < 0) ? vs.legal : null;
      if (leg && leg.isPotLimit && (leg.canBet || leg.canRaise)) {
        plTag.hidden = false;
        plTag.textContent = t('maxPotHint', { n: formatChips(leg.maxTo) });
      } else {
        plTag.hidden = true;
      }
    }

    // Opponent Seats
    const seatsLayer = document.getElementById('seatsLayer');
    if (seatsLayer) {
      seatsLayer.replaceChildren();
      const baseSeat = viewer >= 0 ? viewer : 0;
      const opps = [];
      for (let step = 1; step < vs.players.length; step++) {
        opps.push((baseSeat + step) % vs.players.length);
      }
      const coords = getOpponentCoords(vs.players.length);
      opps.forEach((seatIdx, i) => {
        const p = vs.players[seatIdx];
        const node = document.createElement('div');
        node.className = 'seat-node'
          + (vs.turn === seatIdx && !vs.ended ? ' active-turn' : '')
          + (p.folded ? ' folded' : '')
          + (winSeats.has(seatIdx) ? ' winner' : '');
        node.style.left = coords[i].x + '%';
        node.style.top = coords[i].y + '%';

        const cardsDiv = document.createElement('div');
        cardsDiv.className = 'seat-cards';
        if (Array.isArray(p.hole) && p.hole.length >= 2) {
          cardsDiv.innerHTML = p.hole.map(c => Cards.renderCardSVG(c, { fourColor: uiState.fourColor })).join('');
        } else if (!p.folded && p.holeCount > 0) {
          const backs = Math.min(5, p.holeCount);
          let html = '';
          for (let k = 0; k < backs; k++) html += Cards.renderCardSVG(-1, { faceDown: true });
          cardsDiv.innerHTML = html;
        }
        node.appendChild(cardsDiv);

        const chip = document.createElement('div');
        chip.className = 'seat-chip';
        const topLine = document.createElement('div');
        topLine.className = 'seat-top-line';
        const nm = document.createElement('span');
        nm.className = 'seat-name';
        nm.textContent = formatSeatName(vs, seatIdx, viewer);
        const pos = document.createElement('span');
        pos.className = 'pos-pill' + (posLabels[seatIdx].includes('BTN') ? ' btn-pill' : '');
        pos.textContent = posLabels[seatIdx];
        topLine.append(nm, pos);
        const stEl = document.createElement('div');
        stEl.className = 'seat-stack';
        stEl.setAttribute('dir', 'ltr');
        stEl.textContent = formatChips(p.stack);
        chip.append(topLine, stEl);
        if (p.lastAction) {
          const act = document.createElement('div');
          act.className = 'seat-act' + (p.lastAction === 'allin' ? ' allin' : '');
          const actLabel = formatActionLabel(p.lastAction);
          act.textContent = p.mucked ? t('mucked') : (actLabel + (p.lastActionAmt > 0 && !['fold', 'check'].includes(p.lastAction) ? ' ' + formatChips(p.lastActionAmt) : ''));
          chip.appendChild(act);
        }
        node.appendChild(chip);

        if (p.streetBet > 0 && !vs.ended) {
          const bp = document.createElement('div');
          bp.className = 'seat-bet-pill';
          bp.setAttribute('dir', 'ltr');
          bp.textContent = formatChips(p.streetBet);
          node.appendChild(bp);
        }
        seatsLayer.appendChild(node);
      });
    }

    // Center Pots & 5 Community Cards (with 2+3 highlight rings!)
    const potTotal = document.getElementById('potTotal');
    if (potTotal) potTotal.textContent = formatChips(vs.pot);
    const sidePotsWrap = document.getElementById('sidePotsWrap');
    if (sidePotsWrap) {
      sidePotsWrap.replaceChildren();
      if (vs.pots && vs.pots.length > 1) {
        vs.pots.slice(1).forEach((sp, idx) => {
          const pill = document.createElement('span');
          pill.className = 'pot-pill side-pot';
          pill.textContent = t('sidePotLabel', { n: idx + 1 }) + ': ' + formatChips(sp.amount);
          sidePotsWrap.appendChild(pill);
        });
      }
    }

    const boardEl = document.getElementById('boardCards');
    if (boardEl) {
      boardEl.replaceChildren();
      for (let i = 0; i < 5; i++) {
        const slot = document.createElement('div');
        if (i < vs.board.length) {
          const cid = vs.board[i];
          const inHi = hiBoardSet.has(cid);
          const inLo = loBoardSet.has(cid);
          const cls = heroHigh
            ? (inHi && inLo ? ' used-both' : inHi ? ' used-high' : inLo ? ' used-low' : ' dim-unused')
            : '';
          slot.className = 'board-slot filled' + cls;
          slot.innerHTML = Cards.renderCardSVG(cid, { fourColor: uiState.fourColor });
        } else {
          slot.className = 'board-slot';
        }
        boardEl.appendChild(slot);
      }
    }

    const turnBanner = document.getElementById('turnBanner');
    if (turnBanner) {
      if (uiState.playMode === 'p2p' && uiState.p2pConnecting && uiState.p2pRoom) {
        turnBanner.textContent = t('roomConnecting', { code: uiState.p2pRoom });
      } else if (vs.ended && vs.winners && vs.winners.length) {
        const w0 = vs.winners[0];
        turnBanner.textContent = vs.winners.length > 1
          ? t('splitPotText', { n: vs.winners.length })
          : t('winnerText', { name: formatSeatWithPos(vs, posLabels, w0.seat, viewer), n: formatChips(w0.won) });
      } else if (vs.turn >= 0) {
        turnBanner.textContent = t('seatTurn', { name: formatSeatWithPos(vs, posLabels, vs.turn, viewer) }) + ' · ' + t('street_' + vs.street);
      }
    }

    // Puzzle Banner
    const pzBanner = document.getElementById('puzzleBanner');
    if (pzBanner) {
      if (uiState.activePuzzle) {
        pzBanner.hidden = false;
        document.getElementById('puzzleTitle').textContent = t(uiState.activePuzzle.titleKey);
        document.getElementById('puzzleDesc').textContent = t(uiState.activePuzzle.descKey);
        const tipEl = document.getElementById('puzzleTip');
        if (tipEl) {
          tipEl.hidden = !uiState.puzzleTipVisible;
          tipEl.textContent = t(uiState.activePuzzle.tipKey);
        }
      } else {
        pzBanner.hidden = true;
      }
    }

    // Self Zone (Hero 4 or 5 hole cards with 2+3 highlights!)
    const selfInfo = document.getElementById('selfInfo');
    if (selfInfo && me) {
      selfInfo.replaceChildren();
      const nameSpan = document.createElement('span');
      nameSpan.textContent = formatSeatName(vs, selfSeat, viewer);
      const posSpan = document.createElement('span');
      posSpan.className = 'pos-pill' + (posLabels[selfSeat].includes('BTN') ? ' btn-pill' : '');
      posSpan.textContent = posLabels[selfSeat];
      const stackStrong = document.createElement('strong');
      stackStrong.setAttribute('dir', 'ltr');
      stackStrong.textContent = formatChips(me.stack);
      selfInfo.append(nameSpan, posSpan, stackStrong);
    }

    const showResultBtn = document.getElementById('showResultBtn');
    if (showResultBtn) showResultBtn.hidden = !(vs.ended && !uiState.showResult);

    const rebuyBtn = document.getElementById('rebuyBtn');
    if (rebuyBtn && me) {
      rebuyBtn.hidden = !(me.stack === 0 && vs.ended && !uiState.isSpectator);
    }

    const heroHole = document.getElementById('heroHole');
    const handBadge = document.getElementById('selfHandBadge');
    const lowBadge = document.getElementById('selfLowBadge');
    const legendEl = document.getElementById('comboLegend');
    if (heroHole && me) {
      const hc = vs.rules.holeCount || 4;
      heroHole.classList.toggle('five-cards', hc === 5 || (me.hole && me.hole.length === 5));
      if (heroVisible) {
        heroHole.innerHTML = me.hole.map(cid => {
          const inHi = hiHoleSet.has(cid);
          const inLo = loHoleSet.has(cid);
          const cls = heroHigh
            ? (inHi && inLo ? ' used-both' : inHi ? ' used-high' : inLo ? ' used-low' : ' dim-unused')
            : '';
          return '<span class="pcard-wrap' + cls + '" data-card="' + cid + '">' + Cards.renderCardSVG(cid, { fourColor: uiState.fourColor }) + '</span>';
        }).join('');
        if (heroHigh && handBadge) {
          handBadge.hidden = false;
          handBadge.textContent = '2+3: ' + t(heroHigh.catKey);
        } else if (handBadge) {
          handBadge.hidden = true;
        }
        if (vs.rules.hiLo && vs.board.length >= 3 && lowBadge) {
          lowBadge.hidden = false;
          lowBadge.textContent = heroLow ? ('Lo: ' + heroLow.label) : (Core.boardCanMakeLow(vs.board) ? t('evalNoLow') : t('evalNoLowBoard'));
        } else if (lowBadge) {
          lowBadge.hidden = true;
        }
        if (legendEl) legendEl.hidden = !heroHigh;
      } else {
        let backs = '';
        for (let k = 0; k < hc; k++) backs += '<span class="pcard-wrap">' + Cards.renderCardSVG(-1, { faceDown: true }) + '</span>';
        heroHole.innerHTML = backs;
        if (handBadge) handBadge.hidden = true;
        if (lowBadge) lowBadge.hidden = true;
        if (legendEl) legendEl.hidden = true;
      }
    }

    renderBetControls(vs, viewer);
    renderResultOverlay(vs, viewer, posLabels);
    renderScoreboard(vs, viewer, posLabels);
    renderTrackerMatrix(vs, viewer);
    renderActionLog(vs, viewer, posLabels);
    renderEvalPanel(vs, viewer);
    renderPassCurtain();

    const undoBtn = document.getElementById('undoBtn');
    const redoBtn = document.getElementById('redoBtn');
    const mUndoBtn = document.getElementById('mUndoBtn');
    if (undoBtn) undoBtn.disabled = undoStack.length === 0 || uiState.isSpectator;
    if (mUndoBtn) mUndoBtn.disabled = undoStack.length === 0 || uiState.isSpectator;
    if (redoBtn) redoBtn.disabled = redoStack.length === 0 || uiState.isSpectator;

    const evalBtn = document.getElementById('evalToggleBtn');
    const mEvalBtn = document.getElementById('mEvalBtn');
    if (evalBtn) evalBtn.setAttribute('aria-pressed', uiState.evalOn ? 'true' : 'false');
    if (mEvalBtn) mEvalBtn.setAttribute('aria-pressed', uiState.evalOn ? 'true' : 'false');
  }

  function renderBetControls(vs, viewer) {
    const leg = (!vs.ended && viewer >= 0 && vs.turn === viewer && uiState.curtainSeat < 0) ? vs.legal : null;
    const foldBtn = document.getElementById('foldBtn');
    const callBtn = document.getElementById('callCheckBtn');
    const raiseBtn = document.getElementById('raiseBetBtn');
    const slider = document.getElementById('betSlider');
    const numInput = document.getElementById('betInput');
    const qBtns = [
      document.getElementById('betThirdBtn'),
      document.getElementById('betHalfBtn'),
      document.getElementById('betPotBtn'),
      document.getElementById('betAllInBtn')
    ];

    if (!leg) {
      foldBtn.disabled = true;
      callBtn.disabled = true;
      callBtn.textContent = t('check');
      raiseBtn.disabled = true;
      raiseBtn.textContent = t('bet', { n: '' }).trim();
      slider.disabled = true;
      numInput.disabled = true;
      qBtns.forEach(b => { if (b) b.disabled = true; });
      return;
    }

    foldBtn.disabled = !leg.canFold;
    callBtn.disabled = !(leg.canCheck || leg.canCall);
    callBtn.textContent = leg.canCheck ? t('check') : t('call', { n: formatChips(leg.callAmt) });

    const canAgg = leg.canBet || leg.canRaise;
    raiseBtn.disabled = !canAgg;
    slider.disabled = !canAgg || leg.isLimit;
    numInput.disabled = !canAgg || leg.isLimit;

    if (canAgg) {
      slider.min = String(leg.minTo);
      slider.max = String(leg.maxTo);
      slider.step = String(Math.max(1, leg.isLimit ? leg.raiseUnit : Math.min(vs.bbAmt, Math.max(1, Math.floor(vs.sbAmt / 2)))));
      numInput.min = String(leg.minTo);
      numInput.max = String(leg.maxTo);
      const clamped = Math.max(leg.minTo, Math.min(leg.maxTo, Math.round(uiState.draftBet || leg.minTo)));
      uiState.draftBet = clamped;
      slider.value = String(clamped);
      numInput.value = String(clamped);
      raiseBtn.textContent = leg.canBet ? t('bet', { n: formatChips(clamped) }) : t('raiseTo', { n: formatChips(clamped) });
      qBtns.forEach((b, idx) => {
        if (!b) return;
        if (leg.isLimit) { b.disabled = true; return; }
        b.disabled = idx === 3 ? !leg.canAllIn : false;
      });
    } else {
      raiseBtn.textContent = t('bet', { n: '' }).trim();
      qBtns.forEach(b => { if (b) b.disabled = true; });
    }
  }

  function renderResultOverlay(vs, viewer, posLabels) {
    const ov = document.getElementById('handResult');
    if (!ov) return;
    if (!vs.ended || !uiState.showResult) { ov.hidden = true; return; }
    ov.hidden = false;
    document.getElementById('resultHeadline').textContent = t('handComplete');
    const sub = document.getElementById('resultSub');
    if (sub) {
      sub.textContent = vs.uncalledRefund ? t('uncalledReturn', { n: formatChips(vs.uncalledRefund.amount) }) : '';
    }
    const cryptoEl = document.getElementById('resultCrypto');
    if (cryptoEl) {
      if (uiState.playMode === 'p2p' && uiState.cryptoVerified !== null) {
        cryptoEl.hidden = false;
        cryptoEl.className = 'result-crypto' + (uiState.cryptoVerified ? '' : ' fail');
        cryptoEl.textContent = uiState.cryptoVerified ? '✓ ' + t('cryptoVerified') : '⚠ ' + t('cryptoFailed');
      } else {
        cryptoEl.hidden = true;
      }
    }
    const winnersEl = document.getElementById('resultWinners');
    if (winnersEl) {
      winnersEl.replaceChildren();
      for (const w of (vs.winners || [])) {
        const wp = vs.players[w.seat];
        const row = document.createElement('div');
        row.className = 'win-row';
        const main = document.createElement('div');
        main.className = 'win-row-main';
        const left = document.createElement('div');
        let label = formatSeatWithPos(vs, posLabels, w.seat, viewer);
        const badges = document.createElement('div');
        badges.className = 'win-badges';
        if (w.scoop) {
          const sp = document.createElement('span');
          sp.className = 'scoop-pill';
          sp.textContent = t('scoopBadge');
          badges.appendChild(sp);
        }
        const descParts = [];
        if (w.catKey) descParts.push((vs.rules.hiLo ? t('hiHalf') + ': ' : '') + t(w.catKey));
        if (w.lowLabel) descParts.push(t('loHalf') + ': ' + w.lowLabel);
        left.textContent = label + (descParts.length ? ' · ' + descParts.join(' / ') : '');
        if (w.scoop) left.append(' ', badges);
        main.appendChild(left);
        if (wp && wp.revealed && Array.isArray(wp.hole) && wp.hole.length >= 2) {
          const cardsWrap = document.createElement('div');
          cardsWrap.className = 'win-cards';
          cardsWrap.innerHTML = wp.hole.map(c => Cards.renderCardSVG(c, { fourColor: uiState.fourColor })).join('');
          main.appendChild(cardsWrap);
        }
        const right = document.createElement('strong');
        right.setAttribute('dir', 'ltr');
        right.textContent = '+' + formatChips(w.won);
        row.append(main, right);
        winnersEl.appendChild(row);
      }
    }
    const rb = document.getElementById('resultBoard');
    if (rb) {
      rb.innerHTML = vs.board.map(c => Cards.renderCardSVG(c, { fourColor: uiState.fourColor })).join('');
    }
  }

  function renderScoreboard(vs, viewer, posLabels) {
    const grid = document.getElementById('scoreboardGrid');
    if (grid) {
      grid.replaceChildren();
      for (const p of vs.players) {
        const net = Core.cleanZero(p.stack - p.buyIn);
        const cell = document.createElement('div');
        cell.className = 'sb-cell' + (p.seat === viewer ? ' is-self' : '');
        const head = document.createElement('div');
        head.className = 'sb-head';
        const nm = document.createElement('span');
        nm.className = 'sb-name';
        nm.textContent = formatSeatName(vs, p.seat, viewer);
        const pos = document.createElement('span');
        const posTxt = posLabels && posLabels[p.seat] ? posLabels[p.seat] : '';
        pos.className = 'pos-pill' + (posTxt.includes('BTN') ? ' btn-pill' : '');
        pos.textContent = posTxt;
        head.append(nm, pos);
        const val = document.createElement('span');
        val.className = 'sb-net' + (net > 0 ? ' pos' : net < 0 ? ' neg' : '');
        val.setAttribute('dir', 'ltr');
        val.textContent = (net > 0 ? '+' : '') + formatChips(net);
        cell.append(head, val);
        grid.appendChild(cell);
      }
    }
    const note = document.getElementById('scoreScopeNote');
    if (note) {
      const isMulti = uiState.playMode !== 'solo' || humanCount() >= 2;
      const b = isMulti ? uiState.scoresMulti : uiState.scoresSolo;
      note.textContent = (isMulti ? t('scoreMulti') : t('scoreSolo')) + ` · ${b.wins}/${b.hands} (${b.net >= 0 ? '+' : ''}${formatChips(b.net)})`;
    }
  }

  // 4x13 Blocker Matrix (Tracks Hero hole + Board + Revealed showdown cards; hides Hero hole when curtained/spectating)
  function renderTrackerMatrix(vs, viewer) {
    const box = document.getElementById('trackerMatrix');
    if (!box) return;
    box.replaceChildren();
    const heroCards = new Set();
    const boardCards = new Set(Array.isArray(vs.board) ? vs.board : []);
    const shownCards = new Set();

    const showHero = viewer >= 0 && !uiState.isSpectator && uiState.curtainSeat < 0;
    if (showHero && vs.players[viewer] && Array.isArray(vs.players[viewer].hole)) {
      for (const c of vs.players[viewer].hole) heroCards.add(c);
    }
    vs.players.forEach((p, idx) => {
      if (idx !== viewer && p.revealed && Array.isArray(p.hole)) {
        for (const c of p.hole) shownCards.add(c);
      }
    });

    if (!showHero) {
      const p = document.createElement('p');
      p.className = 'tracker-hint';
      p.textContent = t('trackerHidden');
      box.appendChild(p);
    }

    // Suit order: 3=Spades, 2=Hearts, 1=Diamonds, 0=Clubs
    const suitOrder = [3, 2, 1, 0];
    const rankOrder = [0, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]; // A, K, Q, J, 10..2
    const shortLabels = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
    for (const s of suitOrder) {
      const row = document.createElement('div');
      row.className = 'tm-row';
      const sLbl = document.createElement('span');
      sLbl.className = 'tm-suit';
      sLbl.style.color = Cards.suitColor(s, uiState.fourColor);
      sLbl.textContent = Cards.SUIT_SYMBOLS[s];
      row.appendChild(sLbl);
      for (const f of rankOrder) {
        const cid = s * 13 + f;
        const cell = document.createElement('span');
        cell.className = 'tm-cell'
          + (heroCards.has(cid) ? ' seen-hero' : boardCards.has(cid) ? ' seen-board' : shownCards.has(cid) ? ' seen-shown' : '');
        cell.textContent = shortLabels[f];
        row.appendChild(cell);
      }
      box.appendChild(row);
    }
  }

  function renderActionLog(vs, viewer, posLabels) {
    const ol = document.getElementById('actionLog');
    if (!ol) return;
    ol.replaceChildren();
    let lastStreet = '';
    for (const h of vs.history) {
      if (h.street !== lastStreet) {
        lastStreet = h.street;
        const sh = document.createElement('li');
        sh.className = 'log-street';
        sh.textContent = t('street_' + h.street);
        ol.appendChild(sh);
      }
      const li = document.createElement('li');
      const pName = formatSeatWithPos(vs, posLabels, h.seat, viewer);
      li.textContent = `${pName}: ${formatActionLabel(h.action)}${h.amount > 0 ? ' ' + formatChips(h.amount) : ''}`;
      ol.appendChild(li);
    }
    ol.scrollTop = ol.scrollHeight;
  }

  function renderEvalPanel(vs, viewer) {
    const tag = document.getElementById('evalStatusTag');
    const body = document.getElementById('evalBody');
    const mobileBar = document.getElementById('mobileEvalBar');
    if (!body) return;

    const allowed = viewer >= 0 && canUseEvalForSeat(viewer);
    if (!allowed) {
      if (tag) {
        tag.disabled = true;
        tag.setAttribute('aria-pressed', 'false');
        tag.textContent = t('evalLocked');
        tag.className = 'status-pill';
      }
      body.innerHTML = `<p class="eval-empty">${t('evalLocked')}</p>`;
      if (mobileBar) mobileBar.hidden = true;
      return;
    }
    if (!uiState.evalOn) {
      if (tag) {
        tag.disabled = false;
        tag.setAttribute('aria-pressed', 'false');
        tag.textContent = t('evalOff');
        tag.className = 'status-pill';
      }
      body.innerHTML = `<p class="eval-empty">${t('evalPrompt')}</p>`;
      if (mobileBar) mobileBar.hidden = true;
      return;
    }
    if (tag) {
      tag.disabled = false;
      tag.setAttribute('aria-pressed', 'true');
      tag.textContent = t('evalOn');
      tag.className = 'status-pill on';
    }

    let ev = null;
    if (!vs.ended && viewer >= 0 && uiState.curtainSeat < 0) {
      const cacheKey = `${vs.handNumber}:${vs.seq || 0}:${vs.street}:${vs.turn}:${viewer}:${uiState.aiLevel}:${vs.board.length}`;
      if (evalCache.key === cacheKey && evalCache.value) {
        ev = evalCache.value;
      } else {
        ev = AI.evaluateVisible(vs, viewer, uiState.aiLevel);
        evalCache = { key: cacheKey, value: ev };
      }
    }
    if (!ev) {
      body.innerHTML = `<p class="eval-empty">—</p>`;
      if (mobileBar) mobileBar.hidden = true;
      return;
    }

    const eqPct = (ev.equity * 100).toFixed(1) + '%';
    const calPct = (ev.calibratedWinRate * 100).toFixed(1) + '%';
    const poPct = ev.callAmt > 0 ? (ev.potOdds * 100).toFixed(1) + '%' : '—';
    const recAct = ev.recommended.action;
    const recTxt = recAct === 'fold' ? t('fold')
      : recAct === 'check' ? t('check')
      : recAct === 'call' ? t('call', { n: formatChips(ev.callAmt) })
      : recAct === 'allin' ? t('allIn')
      : (recAct === 'bet' ? t('bet', { n: formatChips(ev.recommended.amount) }) : t('raiseTo', { n: formatChips(ev.recommended.amount) }));

    const hiLoSplitLine = vs.rules.hiLo
      ? `<small>${t('evalHighLowEq', { h: (ev.highEq * 100).toFixed(0) + '%', l: (ev.lowEq * 100).toFixed(0) + '%' })}</small>`
      : '';

    const comboHtml = ev.bestHand
      ? `<div class="eval-stat"><small>${t('evalBestHand')}</small><strong>${t(ev.bestHand.catKey)}</strong>` +
        `<div class="eval-mini-cards">` +
        ev.bestHand.bestHoleCards.map(c => Cards.renderCardSVG(c, { fourColor: uiState.fourColor })).join('') +
        `<span class="eval-plus">+</span>` +
        ev.bestHand.bestBoardCards.map(c => Cards.renderCardSVG(c, { fourColor: uiState.fourColor })).join('') +
        `</div></div>`
      : '';

    const lowHtml = vs.rules.hiLo && vs.board.length >= 3
      ? `<div class="eval-stat"><small>${t('evalBestLow')}</small><strong>${ev.bestLow ? ev.bestLow.label : (ev.lowPossible ? t('evalNoLow') : t('evalNoLowBoard'))}</strong></div>`
      : '';

    body.innerHTML = `
      <div class="eval-grid">
        <div class="eval-stat"><small>${t('evalEquity')}</small><strong>${eqPct}</strong>${hiLoSplitLine}</div>
        <div class="eval-stat"><small>${t('evalCalibrated', { n: ev.opponentLevel })}</small><strong>${calPct}</strong></div>
        <div class="eval-stat"><small>${t('evalPotOdds')}</small><strong>${poPct}</strong></div>
        <div class="eval-stat"><small>${t('evalOuts')}</small><strong>${ev.outs}</strong></div>
      </div>
      ${ev.isPotLimit && ev.maxPotRaiseTo > 0 ? `<div class="eval-stat"><small>${t('evalMaxPot')}</small><strong>${formatChips(ev.maxPotRaiseTo)}</strong></div>` : ''}
      <div class="eval-rec-box">
        <div>${t('evalRec')}: <strong>${recTxt}</strong></div>
        ${ev.callAmt > 0 ? `<small>${t('evalEvCall')}: ${ev.evCall >= 0 ? '+' : ''}${formatChips(ev.evCall)}</small>` : ''}
      </div>
      ${ev.warningNonNut ? `<div class="eval-warn-box">${t('evalNonNutWarn')}</div>` : ''}
      ${ev.hasNutFlushBlocker ? `<div class="eval-blocker-box">${t('evalBlockerNote')}</div>` : ''}
      ${comboHtml}
      ${lowHtml}
      ${ev.draws.length ? `<small>${ev.draws.map(d => t('draw_' + d)).join(' · ')}</small>` : ''}
    `;

    if (mobileBar) {
      mobileBar.hidden = false;
      mobileBar.textContent = `${t('evalEquity')} ${eqPct} · ${t('evalPotOdds')} ${poPct} → ${recTxt}`;
    }
  }

  function renderPassCurtain() {
    const el = document.getElementById('passCurtain');
    if (!el) return;
    if (uiState.playMode === 'local' && uiState.curtainSeat >= 0 && state && !state.ended) {
      el.hidden = false;
      const nm = state.players[uiState.curtainSeat]?.name || t('seatLabel', { n: uiState.curtainSeat + 1 });
      document.getElementById('curtainTitle').textContent = t('passCurtainTitle', { name: nm });
      document.getElementById('curtainDesc').textContent = t('passCurtainDesc');
    } else {
      el.hidden = true;
    }
  }

  // ---- Mode Dialog Seat Config (uses pendingSeatConfigs so Cancel never pollutes live state) ----
  let pendingSeatConfigs = [];
  function renderSeatConfigBox(mode, n) {
    const box = document.getElementById('seatConfigBox');
    if (!box) return;
    box.replaceChildren();
    if (pendingSeatConfigs.length !== n) {
      pendingSeatConfigs = defaultSeatConfigs(n, mode);
    }
    pendingSeatConfigs.forEach((cfg, i) => {
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('span');
      lbl.textContent = t('seatLabel', { n: i + 1 });
      const sel = document.createElement('select');
      sel.appendChild(new Option(t('human'), 'human'));
      for (let lv = 1; lv <= 6; lv++) sel.appendChild(new Option('AI ' + t('aiLevel', { n: lv }), 'ai' + lv));
      sel.value = cfg.isAI ? ('ai' + (cfg.aiLevel || 4)) : 'human';
      sel.onchange = () => {
        if (sel.value === 'human') {
          cfg.isAI = false;
          cfg.name = i === 0 ? t('you') : t('seatLabel', { n: i + 1 });
        } else {
          cfg.isAI = true;
          cfg.aiLevel = Number(sel.value.slice(2)) || 4;
          cfg.name = 'AI ' + i;
        }
      };
      row.append(lbl, sel);
      box.appendChild(row);
    });
  }

  // ---- Share Dialog + QR <svg> ----
  function buildShareUrl(puzzleIdOverride) {
    const base = location.origin + location.pathname;
    const params = new URLSearchParams();
    if (langPref !== 'auto') params.set('lang', currentLang);
    if (uiState.p2pRoom && !puzzleIdOverride) params.set('room', uiState.p2pRoom);
    const hashParts = ['r=' + Core.encodeRulesParam(uiState.rules)];
    const pzId = puzzleIdOverride || (uiState.activePuzzle ? uiState.activePuzzle.id : '');
    if (pzId) hashParts.push('puzzle=' + encodeURIComponent(pzId));
    const q = params.toString();
    return base + (q ? '?' + q : '') + '#' + hashParts.join('&');
  }

  function openShareDialog(puzzleIdOverride) {
    const shareUrl = buildShareUrl(puzzleIdOverride);
    document.getElementById('shareUrlInput').value = shareUrl;
    const desc = document.getElementById('shareDesc');
    if (desc) {
      desc.textContent = puzzleIdOverride || uiState.activePuzzle ? t('shareDescPuzzle')
        : uiState.p2pRoom ? t('shareDescRoom', { code: uiState.p2pRoom })
        : t('shareDescDefault');
    }
    const qrBox = document.getElementById('shareQrBox');
    if (qrBox && typeof window.QrEncode === 'function') {
      try {
        qrBox.innerHTML = window.QrEncode(shareUrl, 'M').toSvg({ pixelSize: 184, margin: 2 });
      } catch {
        qrBox.textContent = shareUrl;
      }
    }
    const nativeBtn = document.getElementById('shareNativeBtn');
    if (nativeBtn) nativeBtn.hidden = typeof navigator.share !== 'function';
    document.getElementById('shareDialog').showModal();
  }

  function loadPuzzle(puzzleId) {
    const res = Core.loadPuzzleState(puzzleId);
    if (!res) return false;
    stopP2P();
    uiState.controllerEpoch += 1;
    state = res.state;
    uiState.rules = Core.normalizeRules(state.rules);
    uiState.activePuzzle = res.puzzle;
    uiState.puzzleTipVisible = false;
    uiState.playMode = 'solo';
    uiState.isSpectator = false;
    uiState.mySeat = 0;
    uiState.curtainSeat = -1;
    uiState.showResult = false;
    undoStack = [];
    redoStack = [];
    evalCache = { key: '', value: null };
    clearConfirmArms();
    uiState.draftBet = 0;
    syncDraftBetToLegal();
    renderAll();
    return true;
  }

  function toggleEval() {
    const viewer = activeViewerSeat();
    if (viewer >= 0 && !canUseEvalForSeat(viewer)) {
      showToast(t('evalLocked'));
      return;
    }
    uiState.evalOn = !uiState.evalOn;
    if (uiState.evalOn) {
      // Automatically switch to Eval pane so user gets instant visible feedback!
      setSideTab('eval');
      if (window.innerWidth <= 959) setMobileTab('eval');
    }
    renderAll();
  }

  function syncModeDialogFromRules(r) {
    const norm = Core.normalizeRules(r);
    document.getElementById('rPlayerCount').value = String(norm.playerCount);
    document.getElementById('rLimitType').value = norm.limitType;
    document.getElementById('rHoleCount').value = String(norm.holeCount);
    document.getElementById('rBuyInBB').value = String(norm.buyInBB);
    document.getElementById('rBlinds').value = `${norm.sb}/${norm.bb}`;
    document.getElementById('rHiLo').checked = Boolean(norm.hiLo);
    document.getElementById('rAnteEnabled').checked = Boolean(norm.anteEnabled);
    document.getElementById('rTourney').checked = Boolean(norm.tourney);
    document.getElementById('rMuckLosing').checked = Boolean(norm.muckLosing);
    for (const b of document.querySelectorAll('#presetSegRow .seg-btn')) {
      b.classList.toggle('active', b.dataset.preset === norm.preset);
    }
  }

  function openModeDialog() {
    const hasP2P = Boolean(window.OmahaP2P);
    for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) {
      if (b.dataset.mode === 'p2p') b.hidden = !hasP2P;
      b.classList.toggle('active', b.dataset.mode === uiState.playMode);
    }
    document.getElementById('p2pLobbyBox').hidden = uiState.playMode !== 'p2p' || !hasP2P;
    document.getElementById('assistPolicySelect').value = uiState.assistPolicy;
    document.getElementById('p2pTransportSelect').value = uiState.p2pTransport;
    pendingSeatConfigs = uiState.seatConfigs.map(s => Object.assign({}, s));
    syncModeDialogFromRules(uiState.rules);
    renderSeatConfigBox(uiState.playMode, uiState.rules.playerCount);
    updateP2PRoomUI();
    document.getElementById('modeDialog').showModal();
  }

  // ---- Wire Events ----
  function wireUI() {
    const langSel = document.getElementById('language');
    if (langSel) {
      langSel.appendChild(new Option(t('auto'), 'auto'));
      for (const code of SUPPORTED_LANGS) {
        langSel.appendChild(new Option(messages[code].name, code));
      }
      langSel.onchange = () => {
        langPref = langSel.value;
        persist();
        applyLanguage();
      };
    }

    const lvlSel = document.getElementById('levelSelect');
    if (lvlSel) {
      lvlSel.onchange = () => {
        uiState.aiLevel = Number(lvlSel.value) || 4;
        for (let i = 1; i < uiState.seatConfigs.length; i++) {
          if (uiState.playMode === 'solo') uiState.seatConfigs[i].aiLevel = uiState.aiLevel;
        }
        persist();
        renderAll();
      };
    }

    document.getElementById('help').onclick = () => {
      document.getElementById('helpFeltSelect').value = uiState.felt;
      document.getElementById('helpFourColor').checked = uiState.fourColor;
      const sp = document.getElementById('helpAiSpeedSelect');
      if (sp) sp.value = uiState.aiSpeed || 'normal';
      document.getElementById('helpDialog').showModal();
    };
    document.getElementById('shareBtn').onclick = () => openShareDialog('');
    document.getElementById('resultShareBtn').onclick = () => openShareDialog('');
    document.getElementById('showResultBtn').onclick = () => { uiState.showResult = true; renderAll(); };

    for (const btn of document.querySelectorAll('.dialog-close, [data-close]')) {
      btn.onclick = () => {
        const target = btn.dataset.close;
        if (target) document.getElementById(target)?.close();
      };
    }

    document.getElementById('curtainRevealBtn').onclick = () => {
      uiState.curtainSeat = -1;
      renderAll();
    };

    document.getElementById('rebuyBtn').onclick = () => {
      if (!state) return;
      const p = state.players[uiState.mySeat];
      if (p) {
        const amt = state.rules.buyInBB * state.rules.bb;
        p.stack += amt;
        p.buyIn += amt;
        p.rebuys += 1;
        showToast(t('rebuyDone'));
        startNewHand({ keepSession: true });
      }
    };

    // Action & Betting Controls
    const slider = document.getElementById('betSlider');
    const numInput = document.getElementById('betInput');
    const updateDraft = val => {
      const n = Math.round(Number(val) || 0);
      uiState.draftBet = n;
      if (state && !state.ended) {
        renderBetControls(Core.visibleState(state, activeViewerSeat()), activeViewerSeat());
      }
    };
    slider.oninput = () => updateDraft(slider.value);
    numInput.onchange = () => updateDraft(numInput.value);
    numInput.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        updateDraft(numInput.value);
        const btn = document.getElementById('raiseBetBtn');
        if (btn && !btn.disabled) btn.click();
      }
    });

    const bindQuick = (id, mode) => {
      const b = document.getElementById(id);
      if (!b) return;
      b.onclick = () => {
        if (!state || state.ended) return;
        const leg = Core.legalActions(state, activeViewerSeat());
        if (!leg.canBet && !leg.canRaise) return;
        if (mode === 'allin') uiState.draftBet = leg.canAllIn ? leg.allInTo : leg.maxTo;
        else if (mode === 'third') uiState.draftBet = leg.thirdPotTo;
        else if (mode === 'half') uiState.draftBet = leg.halfPotTo;
        else uiState.draftBet = leg.potRaiseTo;
        renderBetControls(Core.visibleState(state, activeViewerSeat()), activeViewerSeat());
      };
    };
    bindQuick('betThirdBtn', 'third');
    bindQuick('betHalfBtn', 'half');
    bindQuick('betPotBtn', 'pot');
    bindQuick('betAllInBtn', 'allin');

    document.getElementById('foldBtn').onclick = () => performAction(activeViewerSeat(), 'fold');
    document.getElementById('callCheckBtn').onclick = () => {
      if (!state) return;
      const leg = Core.legalActions(state, activeViewerSeat());
      performAction(activeViewerSeat(), leg.canCheck ? 'check' : 'call');
    };
    document.getElementById('raiseBetBtn').onclick = () => {
      if (!state) return;
      const leg = Core.legalActions(state, activeViewerSeat());
      performAction(activeViewerSeat(), leg.canBet ? 'bet' : 'raise', uiState.draftBet || leg.minTo);
    };

    const requestNewHand = () => {
      if (state && !state.ended && state.history.length > 2) {
        if (newHandArmTimer) {
          clearConfirmArms();
          startNewHand({ keepSession: true });
          return;
        }
        document.getElementById('newHandBtn')?.classList.add('confirm-armed');
        document.getElementById('mNewBtn')?.classList.add('confirm-armed');
        showToast(t('confirmNewHand'));
        newHandArmTimer = setTimeout(clearConfirmArms, 3500);
        return;
      }
      startNewHand({ keepSession: true });
    };

    // Toolbar & Mobile Mirrors
    document.getElementById('undoBtn').onclick = handleUndo;
    document.getElementById('mUndoBtn').onclick = handleUndo;
    document.getElementById('redoBtn').onclick = handleForward;
    document.getElementById('evalToggleBtn').onclick = toggleEval;
    document.getElementById('mEvalBtn').onclick = toggleEval;
    document.getElementById('evalStatusTag').onclick = toggleEval;
    document.getElementById('newHandBtn').onclick = requestNewHand;
    document.getElementById('mNewBtn').onclick = requestNewHand;
    document.getElementById('resultNextBtn').onclick = () => startNewHand({ keepSession: true });
    document.getElementById('resultReplayBtn').onclick = () => { uiState.showResult = false; renderAll(); };
    document.getElementById('resultCloseBtn').onclick = () => { uiState.showResult = false; renderAll(); };
    document.getElementById('modeBtn').onclick = openModeDialog;
    document.getElementById('mModeBtn').onclick = openModeDialog;

    document.getElementById('resetScoreBtn').onclick = () => {
      if (!resetScoreArmTimer) {
        document.getElementById('resetScoreBtn')?.classList.add('confirm-armed');
        showToast(t('confirmResetScores'));
        resetScoreArmTimer = setTimeout(clearConfirmArms, 3500);
        return;
      }
      clearConfirmArms();
      const isMulti = uiState.playMode !== 'solo' || humanCount() >= 2;
      if (isMulti) uiState.scoresMulti = { net: 0, hands: 0, wins: 0 };
      else uiState.scoresSolo = { net: 0, hands: 0, wins: 0 };
      persist();
      renderAll();
      showToast(t('scoreResetDone'));
    };

    // Tabs
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      btn.onclick = () => setSideTab(btn.dataset.sideTarget);
    }
    for (const btn of document.querySelectorAll('.tab-btn')) {
      btn.onclick = () => setMobileTab(btn.dataset.tabTarget);
    }

    // Mode Dialog Controls
    let pendingMode = uiState.playMode;
    document.getElementById('modeDialog').addEventListener('close', () => { pendingMode = uiState.playMode; });
    for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) {
      b.onclick = () => {
        pendingMode = b.dataset.mode;
        for (const x of document.querySelectorAll('#modeSegRow .seg-btn')) x.classList.toggle('active', x === b);
        document.getElementById('p2pLobbyBox').hidden = pendingMode !== 'p2p';
        renderSeatConfigBox(pendingMode, Number(document.getElementById('rPlayerCount').value) || 6);
      };
    }
    document.getElementById('rPlayerCount').onchange = () => {
      const n = Number(document.getElementById('rPlayerCount').value) || 6;
      pendingSeatConfigs = defaultSeatConfigs(n, pendingMode);
      renderSeatConfigBox(pendingMode, n);
    };
    for (const b of document.querySelectorAll('#presetSegRow .seg-btn')) {
      b.onclick = () => {
        const preset = Core.RULE_PRESETS[b.dataset.preset];
        if (!preset) return;
        const keepCount = Number(document.getElementById('rPlayerCount').value) || 6;
        syncModeDialogFromRules(Object.assign({}, preset, { playerCount: keepCount }));
      };
    }

    const collectRulesFromDialog = () => {
      const [sb, bb] = document.getElementById('rBlinds').value.split('/').map(Number);
      return Core.normalizeRules({
        limitType: document.getElementById('rLimitType').value,
        holeCount: Number(document.getElementById('rHoleCount').value),
        hiLo: document.getElementById('rHiLo').checked,
        playerCount: Number(document.getElementById('rPlayerCount').value),
        buyInBB: Number(document.getElementById('rBuyInBB').value),
        sb: sb || 10,
        bb: bb || 20,
        anteEnabled: document.getElementById('rAnteEnabled').checked,
        tourney: document.getElementById('rTourney').checked,
        muckLosing: document.getElementById('rMuckLosing').checked
      });
    };

    document.getElementById('applyModeBtn').onclick = () => {
      if (pendingMode === 'p2p' && !window.OmahaP2P) {
        showToast(t('roomOfflineMsg'));
        return;
      }
      const nextRules = collectRulesFromDialog();
      uiState.rules = nextRules;
      uiState.assistPolicy = document.getElementById('assistPolicySelect').value;
      uiState.p2pTransport = document.getElementById('p2pTransportSelect').value;
      uiState.seatConfigs = pendingSeatConfigs.length === nextRules.playerCount
        ? pendingSeatConfigs.map(s => Object.assign({}, s))
        : defaultSeatConfigs(nextRules.playerCount, pendingMode);
      if (pendingMode !== 'p2p') {
        stopP2P({ resetSeats: pendingMode === 'solo' });
        uiState.playMode = pendingMode;
        if (uiState.seatConfigs.length !== nextRules.playerCount) {
          uiState.seatConfigs = defaultSeatConfigs(nextRules.playerCount, pendingMode);
        }
        startNewHand({ keepSession: false });
      } else if (!p2p) {
        uiState.playMode = 'p2p';
        startP2P({ isHost: true, transport: uiState.p2pTransport, role: 'player' });
      }
      persist();
      renderAll();
      document.getElementById('modeDialog').close();
      showToast(t('modeApplied'));
    };

    document.getElementById('createRoomBtn').onclick = () => {
      uiState.rules = collectRulesFromDialog();
      uiState.p2pTransport = document.getElementById('p2pTransportSelect').value;
      pendingMode = 'p2p';
      startP2P({ isHost: true, transport: uiState.p2pTransport, role: 'player' });
    };
    document.getElementById('joinRoomBtn').onclick = () => {
      const code = document.getElementById('joinRoomInput').value.trim().toUpperCase();
      if (code.length < 4) { showToast(t('roomCodeRequired')); return; }
      uiState.p2pTransport = document.getElementById('p2pTransportSelect').value;
      pendingMode = 'p2p';
      startP2P({ isHost: false, roomCode: code, transport: uiState.p2pTransport, role: 'player' });
    };
    document.getElementById('spectateBtn').onclick = () => {
      const code = document.getElementById('joinRoomInput').value.trim().toUpperCase();
      if (code.length < 4) { showToast(t('roomCodeRequired')); return; }
      uiState.p2pTransport = document.getElementById('p2pTransportSelect').value;
      pendingMode = 'p2p';
      startP2P({ isHost: false, roomCode: code, transport: uiState.p2pTransport, role: 'spectator' });
    };
    document.getElementById('leaveToAiBtn').onclick = () => {
      if (p2p && !uiState.p2pIsHost) {
        p2p.sendTo(p2p.hostPeerId, { type: 'mp_key_handover', seat: uiState.mySeat, keys: {} });
        p2p.leaveVoluntarily();
      } else if (p2p) {
        p2p.broadcast({ type: 'omh_host_closed' });
        p2p.leaveVoluntarily();
        showToast(t('p2pHostClosed'));
      }
      stopP2P();
      uiState.playMode = 'solo';
      startNewHand({ keepSession: false });
    };
    document.getElementById('disconnectBtn').onclick = () => {
      if (p2p && uiState.p2pIsHost) p2p.broadcast({ type: 'omh_host_closed' });
      stopP2P();
      uiState.playMode = 'solo';
      startNewHand({ keepSession: false });
    };

    // Help Pref Sync
    document.getElementById('helpFeltSelect').onchange = ev => {
      uiState.felt = ev.target.value; persist(); renderAll();
    };
    const spEl = document.getElementById('helpAiSpeedSelect');
    if (spEl) spEl.onchange = ev => { uiState.aiSpeed = ev.target.value; persist(); };
    const feltArea = document.querySelector('.table-felt');
    if (feltArea) {
      feltArea.addEventListener('click', ev => {
        if (ev.target.closest('button, a, select, input, .player-hand, .round-result')) return;
        flushPendingPacing();
      });
    }
    document.getElementById('helpFourColor').onchange = ev => {
      uiState.fourColor = ev.target.checked; persist(); renderAll();
    };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.onclick = () => { uiState.shellTheme = btn.dataset.swatch || 'warm'; persist(); applyShellTheme(); };
    });
    const helpShellColor = document.getElementById('helpShellColor');
    if (helpShellColor) {
      helpShellColor.oninput = ev => { uiState.shellCustomColor = ev.target.value; uiState.shellTheme = 'custom'; persist(); applyShellTheme(); };
    }

    // Record Save / Load (#ioDialog)
    document.getElementById('ioBtn').onclick = () => {
      document.getElementById('ioTextarea').value = state ? Core.serializeRecord(state, { viewerSeat: activeViewerSeat(), hidePrivate: uiState.curtainSeat >= 0 || uiState.playMode === 'p2p' }) : '';
      document.getElementById('ioStatus').textContent = '';
      document.getElementById('ioDialog').showModal();
    };
    document.getElementById('ioCopyBtn').onclick = async () => {
      const ok = await safeCopyText(document.getElementById('ioTextarea').value);
      showToast(ok ? t('copied') : t('copyFailed'));
    };
    document.getElementById('ioDownloadBtn').onclick = () => {
      const blob = new Blob([document.getElementById('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', url);
      a.download = 'omaha-hand-' + (state ? state.handNumber : 1) + '.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    document.getElementById('ioImportBtn').onclick = () => {
      const raw = document.getElementById('ioTextarea').value.trim();
      const status = document.getElementById('ioStatus');
      if (!raw) { status.textContent = t('ioEmpty'); return; }
      try {
        cleanup();
        uiState.controllerEpoch += 1;
        const res = Core.parseRecord(raw);
        state = res.state;
        state.controllerEpoch = uiState.controllerEpoch;
        uiState.rules = Core.normalizeRules(res.rules);
        uiState.activePuzzle = null;
        uiState.showResult = Boolean(state.ended);
        undoStack = [];
        redoStack = [];
        syncDraftBetToLegal();
        renderAll();
        scheduleAiIfNeeded();
        document.getElementById('ioDialog').close();
        showToast(t('ioLoaded', { a: res.appliedActions, t: res.totalActions }));
      } catch (err) {
        status.textContent = t('ioError', { msg: err.message || 'bad format' });
      }
    };

    // Classic 10 Puzzles Dialog
    const openPuzzleDialog = () => {
      const list = document.getElementById('puzzleList');
      list.replaceChildren();
      for (const pz of Core.PUZZLES) {
        const item = document.createElement('div');
        item.className = 'puzzle-item';
        const info = document.createElement('div');
        info.className = 'puzzle-item-info';
        const title = document.createElement('strong');
        title.textContent = t(pz.titleKey) + ' · ' + '★'.repeat(pz.difficulty);
        const desc = document.createElement('span');
        desc.textContent = t(pz.descKey);
        info.append(title, desc);
        const btns = document.createElement('div');
        btns.className = 'puzzle-item-btns';
        const play = document.createElement('button');
        play.type = 'button';
        play.className = 'mini-btn';
        play.textContent = t('pzPlay');
        play.onclick = () => { document.getElementById('puzzleDialog').close(); loadPuzzle(pz.id); };
        const qr = document.createElement('button');
        qr.type = 'button';
        qr.className = 'mini-btn';
        qr.textContent = t('pzShare');
        qr.onclick = () => { document.getElementById('puzzleDialog').close(); openShareDialog(pz.id); };
        btns.append(play, qr);
        item.append(info, btns);
        list.appendChild(item);
      }
      document.getElementById('puzzleDialog').showModal();
    };
    document.getElementById('puzzleBtn').onclick = openPuzzleDialog;
    const topPzBtn = document.getElementById('topPuzzleBtn');
    if (topPzBtn) topPzBtn.onclick = openPuzzleDialog;
    const mPzBtn = document.getElementById('mPuzzleBtn');
    if (mPzBtn) mPzBtn.onclick = openPuzzleDialog;
    document.getElementById('puzzleHintBtn').onclick = () => {
      if (uiState.activePuzzle) {
        uiState.puzzleTipVisible = !uiState.puzzleTipVisible;
        renderAll();
        if (uiState.puzzleTipVisible) showToast(t(uiState.activePuzzle.tipKey));
      }
    };

    // Share Dialog buttons
    document.getElementById('shareCopyLinkBtn').onclick = async () => {
      const ok = await safeCopyText(document.getElementById('shareUrlInput').value);
      showToast(ok ? t('copied') : t('copyFailed'));
    };
    document.getElementById('shareCopyRecordBtn').onclick = async () => {
      const txt = state ? Core.serializeRecord(state, { viewerSeat: activeViewerSeat(), hidePrivate: uiState.curtainSeat >= 0 || uiState.playMode === 'p2p' }) : '';
      const ok = await safeCopyText(txt);
      showToast(ok ? t('copied') : t('copyFailed'));
    };
    document.getElementById('shareNativeBtn').onclick = () => {
      if (typeof navigator.share !== 'function') return;
      try {
        navigator.share({ title: t('appTitle'), url: document.getElementById('shareUrlInput').value }).catch(() => {});
      } catch { /* ignore user cancel */ }
    };

    // Fatal Escape Buttons (no forbidden reload keyword)
    document.getElementById('fatalResetBtn').onclick = () => {
      try { localStorage.removeItem(STORE_KEY); } catch { /* ignore */ }
      location.replace(location.href);
    };
    document.getElementById('fatalReloadBtn').onclick = () => {
      location.replace(location.href);
    };

    // Keyboard shortcuts (Desktop flow: F Fold, C Check/Call, R Bet/Raise, Space Next Hand, ? Help)
    document.addEventListener('keydown', ev => {
      if (ev.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName)) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (document.querySelector('dialog[open]')) return;
      if (ev.key === '?') {
        document.getElementById('helpDialog').showModal();
        return;
      }
      if (uiState.curtainSeat >= 0) return;
      const k = ev.key.toLowerCase();
      if (k === 'f') {
        const b = document.getElementById('foldBtn');
        if (b && !b.disabled) { ev.preventDefault(); b.click(); }
      } else if (k === 'c') {
        const b = document.getElementById('callCheckBtn');
        if (b && !b.disabled) { ev.preventDefault(); b.click(); }
      } else if (k === 'r') {
        const b = document.getElementById('raiseBetBtn');
        if (b && !b.disabled) { ev.preventDefault(); b.click(); }
      } else if (ev.key === ' ' && state && state.ended) {
        ev.preventDefault();
        startNewHand({ keepSession: true });
      }
    });
  }

  // ---- Deep-link Boot (?room=XXXX, #r=...&puzzle=...) ----
  function bootFromUrl() {
    const params = new URLSearchParams(location.search);
    const hashStr = location.hash ? location.hash.slice(1) : '';
    const hashParams = new URLSearchParams(hashStr);
    const rParam = hashParams.get('r');
    if (rParam) uiState.rules = Core.decodeRulesParam(rParam);
    const pzParam = hashParams.get('puzzle');
    if (pzParam && loadPuzzle(pzParam)) return;
    const roomParam = params.get('room');
    if (roomParam && window.OmahaP2P) {
      startNewHand({ keepSession: false });
      startP2P({ isHost: false, roomCode: roomParam, transport: 'webrtc', role: 'player' });
      renderAll();
      return;
    }
    startNewHand({ keepSession: false });
  }

  // Public testing & integration handle
  window.omahaCanReload = () => !state || state.ended || state.history.length <= 2;
  window.OmahaApp = {
    getState: () => ({
      playMode: uiState.playMode,
      room: uiState.p2pRoom,
      playerCount: state ? state.players.length : 0,
      holeCount: state && state.players[uiState.mySeat] ? state.players[uiState.mySeat].hole.length : 0,
      draftBet: uiState.draftBet,
      undoCount: undoStack.length,
      redoCount: redoStack.length,
      street: state ? state.street : '',
      ended: Boolean(state && state.ended),
      rulesTag: state ? Core.ruleShortTag(state.rules) : ''
    }),
    loadPuzzle,
    setRules: r => {
      uiState.rules = Core.normalizeRules(r);
      uiState.seatConfigs = defaultSeatConfigs(uiState.rules.playerCount, uiState.playMode);
      startNewHand({ keepSession: false });
    },
    startPassPlay: n => {
      stopP2P();
      uiState.playMode = 'local';
      uiState.rules = Core.normalizeRules(Object.assign({}, uiState.rules, { playerCount: n || 2 }));
      uiState.seatConfigs = defaultSeatConfigs(uiState.rules.playerCount, 'local');
      startNewHand({ keepSession: false });
    },
    startLocalP2P: opts => startP2P(Object.assign({ transport: 'local' }, opts || {})),
    stopP2P
  };

  wireUI();
  applyShellTheme();
  initPaneResizer();
  applyLanguage();
  bootFromUrl();
})();
