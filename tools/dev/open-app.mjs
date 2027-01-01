#!/usr/bin/env node
/**
 * Opens a built copy of the web app in Chrome, on a desktop's screen and a phone's, starts a game against the computer and
 * plays a few turns of it with the mouse, as a visitor would:
 *
 *   node tools/dev/open-app.mjs DIR [--turns 9] [--chrome PATH] [--shots DIR]
 *   node tools/dev/open-app.mjs DIR --random N [--seed S]
 *
 * With --random: N games of random decks, both played by the one at the screen with open hands, made from the cards DIR has
 * (a whole card DB, then): what cards seldom seen bring to the screen.
 *
 * It fails if the page reports an error, if nothing can be pressed any more, or if what is to be pressed isn't on the screen.
 * (Tests run the app's parts in Node. Only a browser says that Chrome takes the engine the way it is loaded, or that the
 * button that ends a turn can be reached.) The app needs cards: packages/compiler/scripts/some-cards.ts makes a DB of a few.
 * No packages: it speaks Chrome's own protocol over Node's WebSocket.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const args = process.argv.slice(2);
const opt = (name, otherwise) => (args.includes(name) ? args[args.indexOf(name) + 1] : otherwise);
const dir = args[0];
if (!dir || dir.startsWith('--')) throw new Error('usage: open-app.mjs DIR [--turns 9] [--chrome PATH] [--shots DIR] [--random N] [--seed S]');
const turns = Number(opt('--turns', 9));
const shots = opt('--shots', null);
const random = Number(opt('--random', 0));
const seed = Number(opt('--seed', 1));
const chrome = opt('--chrome', null) ?? ['/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => existsSync(p));
if (!chrome) throw new Error('no Chrome found: --chrome PATH');
const PORT = 5390;
const MINUTES = 4;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, seconds, ask) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) {
    const got = await ask();
    if (got) return got;
  }
  throw new Error(`waited ${seconds} s for ${what}`);
};

/** One page of a Chrome of its own. */
async function open(screen) {
  const profile = mkdtempSync(join(tmpdir(), 'open-app-'));
  const flags = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-component-update', '--disable-background-networking', '--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  const program = spawn(chrome, [...flags, ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
  const ended = new Promise((r) => program.once('exit', r));
  let leave = () => program.kill();
  const close = async () => {
    await leave();
    await ended;
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      /* one of its processes is still writing there */
    }
  };
  try {
    const at = join(profile, 'DevToolsActivePort');
    const [port] = (await until('Chrome', 30, () => existsSync(at) && readFileSync(at, 'utf8').includes('\n') && readFileSync(at, 'utf8'))).split('\n');
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const socket = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
    await new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = fail)));
    const waiting = new Map();
    const errors = [];
    let last = 0;
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.id) return void waiting.get(m.id)?.(m);
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
      // (Card images come from Scryfall, which the policy the page is served with doesn't allow: serve-hosted.cjs.)
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/scryfall|img-src|404/.test(m.params.entry.text + m.params.entry.url)) errors.push(m.params.entry.text);
    };
    const send = (method, params = {}) =>
      new Promise((done, fail) => {
        const id = ++last;
        waiting.set(id, (m) => (waiting.delete(id), m.error ? fail(new Error(`${method}: ${m.error.message}`)) : done(m.result)));
        socket.send(JSON.stringify({ id, method, params }));
      });
    const ask = async (fn, ...given) => {
      const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(given)})`, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const press = async ({ x, y }) => {
      const at = { x, y, button: 'left', clickCount: 1 };
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at });
    };
    const shot = async (name) => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      writeFileSync(join(shots, `${name}.png`), Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
    };
    // (Asked to close, it ends all its processes first: nothing is written to its folder any more.)
    leave = () => Promise.race([send('Browser.close'), sleep(5_000).then(() => program.kill())]).catch(() => program.kill());
    for (const d of ['Runtime', 'Log', 'Page']) await send(`${d}.enable`);
    await send('Emulation.setDeviceMetricsOverride', { ...screen, deviceScaleFactor: 1 });
    return { send, ask, press, shot, errors, close };
  } catch (err) {
    await close();
    throw err;
  }
}

/** In the page: what to press next, and where; or why there is nothing to press now. */
async function next() {
  /** Where to press a thing: a place on the screen where it, and not something over it, would be hit. */
  const spot = (el) => {
    const r = el.getBoundingClientRect();
    for (const [dx, dy] of [[0.5, 0.5], [0.5, 0.15], [0.12, 0.5], [0.12, 0.12], [0.88, 0.5], [0.5, 0.88]]) {
      const x = r.left + r.width * dx;
      const y = r.top + r.height * dy;
      const hit = document.elementFromPoint(x, y);
      if (hit && (hit === el || el.contains(hit))) return { x, y };
    }
    return null;
  };
  const on = (q) => [...document.querySelectorAll(q)].filter((e) => e.getClientRects().length);
  const any = (list) => list[Math.floor(Math.random() * list.length)];
  /** (What moves is left alone until it lies still: the press would hit something else.) */
  const press = async (el, what = el.textContent) => {
    const at = () => { const r = el.getBoundingClientRect(); return `${r.left},${r.top}`; };
    const before = at();
    await new Promise((r) => setTimeout(r, 60));
    return !el.isConnected || at() !== before ? { wait: 'things to lie still' } : { press: what.trim().slice(0, 40), ...(spot(el) ?? { hidden: true }) };
  };
  /** Those that can be pressed as they lie. If none can, the first is scrolled to, as one would in a panel longer than the screen. */
  const inReach = (list) => {
    const l = list.filter(spot);
    if (l.length || !list.length) return l;
    list[0].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return list.slice(0, 1).filter(spot);
  };
  if (document.querySelector('.oops')) return { broken: document.querySelector('.oops').textContent };
  const game = window.magicEngine;
  if (!game) return { wait: 'the table' };
  const g = game.state;
  const now = { turn: g.turn, over: Boolean(g.over) };
  if (now.over) return now;
  if (document.querySelector('.play.showing')) return { ...now, wait: 'what is being shown' };
  // (Something opened only to be looked at.)
  const close = on('dialog[open] button').find((b) => /^(Close|Cancel)$/.test(b.textContent.trim()));
  if (close) return { ...now, ...(await press(close)) };
  const curtain = on('.curtain .primary')[0];
  if (curtain) return { ...now, ...(await press(curtain)) };
  const row = on('.card-menu .menu-item:not(.unavailable):not(.quiet)');
  if (row.length) return { ...now, ...(await press(row[0])) };
  const done = on('.overlay .primary:not(:disabled), .action-bar .primary:not(:disabled), .prompt-panel .primary:not(:disabled)')[0];
  if (document.querySelector('.prompt-panel, .overlay')) {
    // (What is picked already would be put back.)
    const pick = inReach(on('.play .pickable, .overlay .pick-tile:not(:disabled)').filter((e) => !e.matches('.picked, .selected')));
    if (pick.length && (!done || Math.random() < 0.6)) return { ...now, ...(await press(any(pick), 'a thing to pick')) };
    if (done) return { ...now, ...(await press(done)) };
    const other = inReach(on('.prompt-panel button:not(:disabled), .overlay button:not(:disabled), .action-bar button:not(:disabled)'));
    return other.length ? { ...now, ...(await press(any(other))) } : { ...now, wait: 'an answer to give' };
  }
  const cards = game.legal.filter((a) => a.type === 'cast' || a.type === 'play_land').flatMap((a) => on(`.play [data-id="${a.object}"]`)).filter(spot);
  if (cards.length && /main/.test(g.step) && Math.random() < 0.7) return { ...now, ...(await press(any(cards), 'a card to play')) };
  return done ? { ...now, ...(await press(done)) } : { ...now, wait: 'my turn to act' };
}

/** Two decks of whatever there is, as the app keeps decks. */
function randomDecks(cards, n) {
  let s = (n * 2654435769) >>> 0;
  const one = (l) => l[(s = (s * 1664525 + 1013904223) >>> 0) % l.length];
  const legal = cards.filter((c) => c.automation === 'full' && c.legal?.commander === 'l' && !/Basic|Conspiracy|Attraction|Sticker/.test(c.faces[0].typeLine));
  const leaders = legal.filter((c) => /^Legendary .*Creature/.test(c.faces[0].typeLine));
  return [1, 2].map((i) => ({
    id: `random-${i}`,
    name: `Random ${i}`,
    commanders: [one(leaders).name],
    main: [...new Set(Array.from({ length: 64 }, () => one(legal).name))].map((name) => ({ name, count: 1 })).concat(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].map((name) => ({ name, count: 7 }))),
    sideboard: [],
    updatedAt: '',
  }));
}

async function play(name, screen, url, decks) {
  const page = await open(screen);
  const { ask, press, shot, errors } = page;
  const fine = () => {
    if (errors.length) throw new Error(`the page reported: ${errors.slice(0, 3).join('\n')}`);
  };
  try {
    if (decks) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('mtg-decks-v1', ${JSON.stringify(JSON.stringify(decks))}); localStorage.setItem('mtg-play-mode', 'open');` });
    await page.send('Page.navigate', { url: `${url}#/play` });
    const start = await until('a game that can be started', 30, () => (fine(), ask(() => {
      const b = document.querySelector('.start:not(:disabled)');
      if (!b) return null;
      b.scrollIntoView({ block: 'center' });
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })));
    await shot(`${name}-start`);
    await press(start);
    await until('the table', 30, () => (fine(), ask(() => Boolean(window.magicEngine))));
    let presses = 0;
    let at = { turn: 0 };
    let moved = Date.now();
    let hidden = null;
    for (const end = Date.now() + MINUTES * 60_000; at.turn < turns && !at.over; await sleep(80)) {
      const n = await ask(next);
      fine();
      if (n.broken) throw new Error(`the page broke: ${n.broken}`);
      if (Date.now() > end) throw new Error(`turn ${at.turn} after ${MINUTES} minutes`);
      if (n.turn !== undefined && n.turn !== at.turn) moved = Date.now();
      at = { ...at, ...n };
      if (Date.now() - moved > 90_000) throw new Error(`nothing came of anything for 90 seconds of turn ${at.turn}: ${n.press ?? n.wait}`);
      if (n.hidden) {
        // (It may be on its way in.)
        hidden ??= Date.now();
        if (Date.now() - hidden > 5_000) throw new Error(`"${n.press}" can't be pressed: it is off the screen, or something lies over it`);
        continue;
      }
      hidden = null;
      if (!n.press) continue;
      await press(n);
      presses++;
    }
    const wide = await ask(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 0) throw new Error(`the page is ${wide} pixels wider than the screen`);
    // (Past the banner of the turn.)
    await sleep(2_000);
    await shot(`${name}-turn-${at.turn}`);
    console.log(`${name}: turn ${at.turn}${at.over ? ', game over' : ''} after ${presses} presses`);
  } catch (err) {
    await shot(`${name}-failed`).catch(() => undefined);
    throw new Error(`${name}: ${err.message}`);
  } finally {
    await page.close();
  }
}

const server = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'serve-hosted.cjs'), resolve(dir), '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => server.stdout.once('data', r));
try {
  const screens = { desktop: { width: 1280, height: 760, mobile: false }, phone: { width: 390, height: 720, mobile: true } };
  const url = `http://localhost:${PORT}/`;
  if (random) {
    const { file = 'cards.json.gz' } = JSON.parse(readFileSync(join(dir, 'cards.meta.json'), 'utf8'));
    const { cards } = JSON.parse(gunzipSync(readFileSync(join(dir, file))).toString());
    for (let n = seed; n < seed + random; n++) {
      const name = n % 2 ? 'desktop' : 'phone';
      try {
        await play(`${name} ${n}`, screens[name], url, randomDecks(cards, n));
      } catch (err) {
        console.error(err.message);
        process.exitCode = 1;
      }
    }
  } else for (const name of ['desktop', 'phone']) await play(name, screens[name], url);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  server.kill();
}
