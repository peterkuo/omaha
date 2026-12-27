// Gate 6b: Real Headless Edge CDP Dual-Viewport, Button Liveness & Dual-Tab P2P E2E (Omaha Poker)
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'omh-edge-'));
const debugPort = 9350 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  try { await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }); } catch { /* ignore */ }
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  const watchErrors = (client, label) => {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  };

  // ---- 1. Desktop 1280x800 dual-pane (6-Max PLO default) ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(700);

  const dInfo = await desk.client.eval(`(() => {
    const tRect = document.querySelector('.pane-table').getBoundingClientRect();
    const hRect = document.querySelector('.topbar').getBoundingClientRect();
    const sRect = document.querySelector('.pane-side').getBoundingClientRect();
    const boardFirst = document.querySelector('#boardCards .board-slot')?.getBoundingClientRect();
    const heroFirst = document.querySelector('#heroHole .pcard-svg')?.getBoundingClientRect();
    const evalTag = document.getElementById('evalStatusTag');
    const seats = [...document.querySelectorAll('#seatsLayer .seat-node')].map(n => n.getBoundingClientRect());
    const boardRect = document.getElementById('boardCards').getBoundingClientRect();
    const seatOverlap = seats.some(r => !(r.right <= boardRect.left || r.left >= boardRect.right || r.bottom <= boardRect.top || r.top >= boardRect.bottom));
    return {
      lang: document.documentElement.lang,
      version: document.getElementById('version')?.textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      vOverflow: document.documentElement.scrollHeight > window.innerHeight + 1,
      tableTopAligned: Math.abs(tRect.top - hRect.top) <= 2,
      topbarInRightCol: hRect.left >= tRect.right - 1 && Math.abs(hRect.left - sRect.left) <= 2,
      tableW: Math.round(tRect.width),
      tableH: Math.round(tRect.height),
      sideW: Math.round(sRect.width),
      boardCardW: boardFirst ? Math.round(boardFirst.width) : 0,
      heroCardW: heroFirst ? Math.round(heroFirst.width) : 0,
      seatOverlap,
      selfInfoText: document.getElementById('selfInfo')?.textContent || '',
      sbSelfText: document.querySelector('#scoreboardGrid .sb-cell.is-self')?.textContent || '',
      sbSelfPos: document.querySelector('#scoreboardGrid .sb-cell.is-self .pos-pill')?.textContent || '',
      evalTagName: evalTag ? evalTag.tagName : '',
      hasResultCloseBtn: Boolean(document.getElementById('resultCloseBtn')),
      hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
      mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
      opponents: document.querySelectorAll('#seatsLayer .seat-node').length,
      heroSvg: document.querySelectorAll('#heroHole svg.pcard-svg').length,
      undoText: document.getElementById('undoBtn')?.textContent,
      fwdText: document.getElementById('redoBtn')?.textContent,
      moreAppsHref: document.getElementById('moreAppsLink')?.href,
      rulesTag: window.OmahaApp.getState().rulesTag
    };
  })()`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.vOverflow, false, 'Desktop vertical overflow!');
  assert.equal(dInfo.tableTopAligned, true, `Desktop left table top must align with topbar top (table=${dInfo.tableH}px)`);
  assert.equal(dInfo.topbarInRightCol, true, 'Desktop topbar must be tucked inside right column');
  assert.ok(dInfo.sideW >= 306 && dInfo.sideW <= 346, `Desktop right col width expected 308..344, got ${dInfo.sideW}`);
  assert.ok(dInfo.boardCardW >= 68, `Desktop board cards should scale up adaptively, got ${dInfo.boardCardW}px`);
  assert.ok(dInfo.heroCardW >= 64, `Desktop hero cards should scale up adaptively, got ${dInfo.heroCardW}px`);
  assert.equal(dInfo.seatOverlap, false, '6-Max opponent seats must not overlap board cards on desktop');
  assert.match(dInfo.selfInfoText, /座位 1（你）/, 'selfInfo must show seat + (你)');
  assert.match(dInfo.sbSelfText, /座位 1（你）/, 'scoreboard must show seat + (你)');
  assert.ok(dInfo.sbSelfPos.length > 0, 'scoreboard self cell must show position pill');
  assert.equal(dInfo.evalTagName, 'BUTTON', 'evalStatusTag must be a clickable <button>, not a fake <span>');
  assert.equal(dInfo.hasResultCloseBtn, true, 'handResult must include #resultCloseBtn (×)');
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.equal(dInfo.opponents, 5, 'Default 6-Max table shows 5 opponents');
  assert.equal(dInfo.heroSvg, 4, 'Hero receives 4 hole cards in PLO');
  assert.equal(dInfo.rulesTag, 'PLO');
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');

  // Load puzzle p1-four-heart-trap -> verify 2+3 highlights (EXACTLY 2 hole + 3 board highlighted!) & NOT a flush!
  await desk.client.eval(`window.OmahaApp.loadPuzzle('p1-four-heart-trap')`);
  await wait(200);
  const trapCheck = await desk.client.eval(`({
    badge: document.getElementById('selfHandBadge')?.textContent,
    hiHoleUsed: document.querySelectorAll('#heroHole .pcard-wrap.used-high').length,
    hiBoardUsed: document.querySelectorAll('#boardCards .board-slot.used-high').length
  })`);
  assert.doesNotMatch(trapCheck.badge, /同花/, '4-heart board + 1 heart in hole must NOT display Flush!');
  assert.equal(trapCheck.hiHoleUsed, 2, 'Exactly 2 hole cards highlighted');
  assert.equal(trapCheck.hiBoardUsed, 3, 'Exactly 3 board cards highlighted');

  // Toggle ◎ Eval -> verify AUTO-SWITCH to eval side tab + shows equity % + clickable #evalStatusTag toggles OFF/ON!
  await desk.client.eval(`document.getElementById('evalToggleBtn').click()`);
  await wait(250);
  const evalCheck = await desk.client.eval(`({
    sideTab: document.getElementById('paneSide').dataset.sideTab,
    text: document.getElementById('evalBody').textContent,
    tagPressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    tagText: document.getElementById('evalStatusTag').textContent
  })`);
  assert.equal(evalCheck.sideTab, 'eval', '◎ Eval must auto-switch to Eval tab');
  assert.match(evalCheck.text, /%/);
  assert.equal(evalCheck.tagPressed, 'true', 'evalStatusTag aria-pressed must be true when enabled');
  assert.equal(evalCheck.tagText, '開啟');
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(120);
  const evalOffCheck = await desk.client.eval(`({
    tagPressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    tagText: document.getElementById('evalStatusTag').textContent,
    evalBtnPressed: document.getElementById('evalToggleBtn').getAttribute('aria-pressed')
  })`);
  assert.equal(evalOffCheck.tagPressed, 'false', 'Clicking #evalStatusTag must toggle eval off');
  assert.equal(evalOffCheck.tagText, '關閉');
  assert.equal(evalOffCheck.evalBtnPressed, 'false');
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'true', 'Clicking #evalStatusTag again must toggle eval back on');

  // Switch to Blocker Matrix tab (4x13) -> verify 52 cells rendered and hero/board marked!
  await desk.client.eval(`document.getElementById('sideTabTracker').click()`);
  await wait(150);
  const tmCheck = await desk.client.eval(`({
    totalCells: document.querySelectorAll('#trackerMatrix .tm-cell').length,
    heroSeen: document.querySelectorAll('#trackerMatrix .tm-cell.seen-hero').length,
    boardSeen: document.querySelectorAll('#trackerMatrix .tm-cell.seen-board').length
  })`);
  assert.equal(tmCheck.totalCells, 52);
  assert.equal(tmCheck.heroSeen, 4);
  assert.equal(tmCheck.boardSeen, 5);

  // Share dialog QR <svg> check
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(200);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: r.width, h: r.height };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // Action (Fold puzzle) -> verify actionLog/resultWinners seat+pos labels -> × close button hides overlay & shows Summary -> Reopen -> Review -> Undo -> Forward
  await desk.client.eval(`document.getElementById('foldBtn').click()`);
  await wait(250);
  assert.equal(await desk.client.eval(`!document.getElementById('handResult').hidden`), true);
  const logAndResultCheck = await desk.client.eval(`({
    logText: document.getElementById('actionLog')?.textContent || '',
    winnersText: document.getElementById('resultWinners')?.textContent || ''
  })`);
  assert.match(logAndResultCheck.logText, /座位 1（你） · (?:BTN|SB|BB|UTG|HJ|CO)/, 'actionLog must include seat (你) + position');
  assert.match(logAndResultCheck.winnersText, / · (?:BTN|SB|BB|UTG|HJ|CO)/, 'resultWinners must include position');
  await desk.client.eval(`document.getElementById('resultCloseBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('handResult').hidden`), true, '× button must hide handResult');
  assert.equal(await desk.client.eval(`!document.getElementById('showResultBtn').hidden`), true, 'Summary button must appear after closing handResult with ×');
  await desk.client.eval(`document.getElementById('showResultBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`!document.getElementById('handResult').hidden`), true);
  await desk.client.eval(`document.getElementById('resultReplayBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`!document.getElementById('showResultBtn').hidden`), true, 'Summary button must appear after Review');
  await desk.client.eval(`document.getElementById('showResultBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`!document.getElementById('handResult').hidden`), true);
  await desk.client.eval(`document.getElementById('undoBtn').click()`);
  await wait(150);
  assert.ok((await desk.client.eval(`window.OmahaApp.getState().redoCount`)) >= 1);
  await desk.client.eval(`document.getElementById('redoBtn').click()`);
  await wait(150);

  // OMAHA-RECORD v1 export & paste-import roundtrip
  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^OMAHA-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`document.getElementById('ioDialog').open`), false);

  // Button Liveness: Mode dialog empty room code Join/Spectate shows toast without crash
  await desk.client.eval(`document.getElementById('modeBtn').click()`);
  await wait(120);
  await desk.client.eval(`document.querySelector('#modeSegRow .seg-btn[data-mode="p2p"]').click(); document.getElementById('joinRoomInput').value = ''; document.getElementById('joinRoomBtn').click()`);
  await wait(150);
  assert.ok((await desk.client.eval(`document.getElementById('appToast').textContent`)).length > 0, 'Empty room code join must show toast');
  await desk.client.eval(`document.getElementById('modeDialog').close()`);

  // Pass & Play anti-peek curtain hides cards AND tracker hero marks
  await desk.client.eval(`window.OmahaApp.startPassPlay(2)`);
  await wait(200);
  assert.equal(await desk.client.eval(`!document.getElementById('passCurtain').hidden`), true);
  assert.equal(await desk.client.eval(`document.querySelectorAll('#trackerMatrix .tm-cell.seen-hero').length`), 0, 'Tracker must hide hero cards under anti-peek curtain!');
  await desk.client.eval(`document.getElementById('curtainRevealBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('passCurtain').hidden`), true);

  // ---- 2. Mobile 390x844 full-viewport + 4 bottom tabs + 5-Card PLO 0px overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(600);
  await mob.client.eval(`window.OmahaApp.loadPuzzle('p7-plo-pot-math')`);
  await wait(200);
  const mOv0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOv0 <= 0, `Mobile table overflow: ${mOv0}px`);
  await mob.client.eval(`document.getElementById('betPotBtn').click()`);
  await wait(120);
  const betBefore = await mob.client.eval(`window.OmahaApp.getState().draftBet`);
  assert.equal(betBefore, 250, 'PLO Pot button on p7 must set draftBet to exact 250!');
  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabId}').click()`);
    await wait(120);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile ${tabId} overflow: ${ov}px`);
  }
  assert.equal(await mob.client.eval(`window.OmahaApp.getState().draftBet`), betBefore, 'Switching 4 mobile tabs must preserve draftBet!');

  // 5-Card PLO check on mobile 390x844
  await mob.client.eval(`window.OmahaApp.loadPuzzle('p10-plo5-wrap-draw')`);
  await wait(200);
  assert.equal(await mob.client.eval(`document.querySelectorAll('#heroHole svg.pcard-svg').length`), 5);
  assert.ok((await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`)) <= 0, '5-Card PLO mobile overflow!');

  // ---- 3. Dual-window same-browser P2P (Host + Guest Mental Poker SRA!) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  await wait(400);
  await host.client.eval(`window.OmahaApp.startLocalP2P({ isHost: true, roomCode: 'OM99', role: 'player' })`);
  await wait(500);
  await guest.client.eval(`window.OmahaApp.startLocalP2P({ isHost: false, roomCode: 'OM99', role: 'player' })`);
  await wait(600);
  const p2pH = await host.client.eval(`window.OmahaApp.getState()`);
  const p2pG = await guest.client.eval(`window.OmahaApp.getState()`);
  assert.equal(p2pH.room, 'OM99');
  assert.equal(p2pG.room, 'OM99');
  assert.equal(p2pG.playerCount, 6);
  assert.equal(p2pG.holeCount, 4, 'P2P guest must receive 4 private Omaha hole cards');

  // ---- 4. Standalone offline.html (file://) smoke ----
  const offlineUrl = 'file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/');
  const off = await openTab(offlineUrl);
  watchErrors(off.client, 'offline');
  await wait(450);
  assert.equal(await off.client.eval(`document.querySelectorAll('#heroHole svg.pcard-svg').length`), 4);

  assert.equal(errors.length, 0, 'Browser errors:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800 table=${dInfo.tableW}x${dInfo.tableH}, side=${dInfo.sideW}, boardW=${dInfo.boardCardW}px, heroW=${dInfo.heroCardW}px, topAligned=OK, noOverlap=OK, evalBtn=OK, closeX=OK, seatPos=OK)=0px, mobile(390x844)=${mOv0}px, 4-tabs-keep-bet=250, plo5-mob=0px, 2+3-trap=OK, tracker=52cells, curtain-hides-tracker=OK, qr-svg=${qrCheck.w}x${qrCheck.h}, undo/fwd/io/summary=OK, p2p-dual-tab=OK, offline-file=OK, errors=0`);
  desk.client.close(); mob.client.close(); host.client.close(); guest.client.close(); off.client.close();
} catch (err) {
  console.error('FAIL e2e-edge:', err);
  process.exitCode = 1;
} finally {
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(process.exitCode || 0);
}
