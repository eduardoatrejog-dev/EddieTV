/* EddieTV interface: home screen, settings, and remote-control handling.
   All text reaches the page through textContent, never as HTML. */
(function () {
  'use strict';
  var E = window.Eddie, t = E.i18n.t;

  var KEY = { OK: 13, BACK: 10009, ESC: 27, IME_DONE: 65376, IME_CANCEL: 65385 };
  var ARROWS = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
  var W = 1920, H = 1080, EDGE = 96;
  var SCORES_EVERY = 15 * 60000, SCORES_MIN_GAP = 60000;

  var stage = document.getElementById('stage');
  var homeEl = document.getElementById('home');
  var overlayEl = document.getElementById('overlay');
  var toastEl = document.getElementById('toast');

  var store = E.store.create(localStore(), navigator.language);
  var modules = [];
  var scores = { state: 'loading', data: null, tried: 0, busy: false };
  var touched = false, busy = false, toastTimer = 0, busyTimer = 0, clockTimer = 0;
  var stack = [];

  var brew = E.tizenbrew.create({
    WebSocket: window.WebSocket,
    url: 'ws://127.0.0.1:8081',
    self: E.tizenbrew.selfName(location.pathname),
    setTimeout: later,
    navigate: function (url) { location.href = url; },
    onChange: function (list) { modules = list; refresh(); }
  });
  var bridge = E.bridge.create({
    XHR: window.XMLHttpRequest,
    url: 'http://127.0.0.1:8791',
    setTimeout: later,
    onChange: refresh
  });
  var pictures = {
    Image: window.Image,
    createCanvas: function () { return document.createElement('canvas'); },
    setTimeout: later,
    clearTimeout: function (id) { window.clearTimeout(id); },
    el: document.getElementById('wallpaper'),
    guard: store.wallpaperTries,
    onProblem: function () { toast(t('wpNotShown')); }
  };
  var wall = E.wallpaper.create(pictures);

  function localStore() {
    try { return window.localStorage; } catch (e) { return null; }
  }
  function later(fn, ms) { return window.setTimeout(fn, ms); }
  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) { el.className = cls; }
    if (text !== undefined) { el.textContent = text; }
    return el;
  }
  function add(parent) {
    var i;
    for (i = 1; i < arguments.length; i++) { if (arguments[i]) { parent.appendChild(arguments[i]); } }
    return parent;
  }
  function empty(el) { while (el.firstChild) { el.removeChild(el.firstChild); } }

  /* ---------- Views and focus ---------- */

  /* A view is a set of focus rows. Items: { el, key, run, adjust }.
     A row with a `strip` scrolls sideways; a view with a `list` scrolls up and down. */
  function makeView(el) {
    return { el: el, rows: [], nav: E.nav.create([]), focused: null, list: null };
  }
  function current() { return stack[stack.length - 1]; }
  function itemAt(view) {
    var row = view.rows[view.nav.row];
    return row && row.items[view.nav.col()];
  }
  function setRows(view, rows) {
    var old = itemAt(view), r, c;
    view.rows = rows;
    view.nav.resize(rows.map(function (row) { return row.items.length; }));
    if (old) {
      for (r = 0; r < rows.length; r++) {
        for (c = 0; c < rows[r].items.length; c++) {
          if (rows[r].items[c].key === old.key) { view.nav.set(r, c); }
        }
      }
    }
    rows.forEach(function (row, ri) {
      row.items.forEach(function (item, ci) {
        item.el.onclick = function () {
          if (current() !== view) { return; }
          touched = true;
          view.nav.set(ri, ci);
          paint(view);
          if (item.run) { item.run(); }
        };
      });
    });
    paint(view);
  }
  function shift(s, axis, el, margin) {
    var x = axis === 'x';
    s.offset = E.nav.reveal(s.offset || 0,
      x ? el.offsetLeft : el.offsetTop, x ? el.offsetWidth : el.offsetHeight,
      x ? s.port.clientWidth : s.port.clientHeight, x ? s.track.offsetWidth : s.track.offsetHeight, margin);
    s.track.style.transform = x ? 'translate3d(' + -s.offset + 'px,0,0)' : 'translate3d(0,' + -s.offset + 'px,0)';
  }
  function paint(view) {
    var item = itemAt(view), row = view.rows[view.nav.row];
    if (view.focused) { view.focused.classList.remove('is-focus'); }
    view.focused = item ? item.el : null;
    if (!item) { return; }
    item.el.classList.add('is-focus');
    if (row.strip) { shift(row.strip, 'x', item.el, EDGE); }
    if (view.list && view.list.track.contains(item.el)) { shift(view.list, 'y', item.el, 84); }
  }
  function open(view) {
    stack.push(view);
    overlayEl.appendChild(view.el);
    homeEl.classList.add('is-behind');
    stack.forEach(function (v, i) { if (i) { v.el.classList.toggle('is-hidden', v !== view); } });
    paint(view);
  }
  function close() {
    var view;
    if (stack.length < 2) { return; }
    view = stack.pop();
    if (view.onClose) { view.onClose(); }
    overlayEl.removeChild(view.el);
    current().el.classList.remove('is-hidden');
    if (stack.length === 1) { homeEl.classList.remove('is-behind'); }
    if (current().draw) { current().draw(); }
  }
  /* Redraw whatever is on screen after data or settings change. */
  function refresh() {
    stack.forEach(function (v) { if (v.draw) { v.draw(); } });
  }

  function toast(text, sticky) {
    window.clearTimeout(toastTimer);
    toastEl.textContent = text;
    toastEl.classList.add('is-on');
    /* Longer messages stay up longer. */
    if (!sticky) { toastTimer = later(hideToast, Math.max(5000, text.length * 90)); }
  }
  function hideToast() { toastEl.classList.remove('is-on'); }

  /* ---------- Opening things ---------- */

  /* Errors from the launcher service, and what to tell the user. */
  var WHY = { gone: 'whyGone', missing: 'whyMissing', timeout: 'whyTimeout', slow: 'whySlow', busy: 'whyBusy' };

  function begin(name) {
    if (busy) { return false; }
    busy = true;
    busyTimer = later(function () { busy = false; hideToast(); }, 12000);
    toast(t('opening', { name: name }), true);
    return true;
  }
  function finish(name, why) {
    busy = false;
    window.clearTimeout(busyTimer);
    if (why) { toast(t('openFailed', { name: name, why: t(why) })); } else { later(hideToast, 1500); }
  }
  function openModule(mod) {
    if (begin(mod.appName)) {
      brew.launch(mod, function () { finish(mod.appName, 'whyGone'); });
    }
  }
  function openApp(app) {
    if (!begin(app.name)) { return; }
    bridge.launch(app.id, function (err) {
      finish(app.name, err ? WHY[err] || 'whyRefused' : null);
    });
  }

  /* ---------- Home ---------- */

  var home = makeView(homeEl);
  var clockMain, clockSuffix, dateEl;

  function hue(text) {
    var n = 0, i;
    for (i = 0; i < text.length; i++) { n = (n * 31 + text.charCodeAt(i)) % 9973; }
    return 'hue-' + (n % 8);
  }
  function tile(key, name, sub, run, plain) {
    var el = h('div', 'tile ' + (plain ? 'is-plain' : hue(name)));
    add(el, h('span', 'tile-mark', plain ? '+' : name.charAt(0).toUpperCase()),
      add(h('div', 'tile-text'), h('div', 'tile-name', name), h('div', 'tile-sub', sub)));
    return { el: el, key: key, run: run };
  }
  function installed(id) {
    return bridge.apps().some(function (a) { return a.id === id; });
  }
  function homeTiles() {
    var out = modules.map(function (m) {
      return tile('m:' + m.fullName, m.appName, t('moduleSub'), function () { openModule(m); });
    });
    if (bridge.state() === 'ok') {
      store.get('pinned').forEach(function (p) {
        if (installed(p.id)) {
          out.push(tile('a:' + p.id, p.name, t('appSub'), function () { openApp(p); }));
        }
      });
      out.push(tile('add', t('addApps'), t('addAppsSub'), openPicker, true));
    }
    return out;
  }

  home.draw = function () {
    var settings, rail, port, tiles = homeTiles(), rows, board, now, oldStrip, head;
    oldStrip = home.rows[1] && home.rows[1].strip;
    empty(homeEl);

    clockMain = h('span', 'clock-main');
    clockSuffix = h('span', 'clock-suffix');
    dateEl = h('div', 'date');
    settings = h('div', 'pill', t('settings'));
    head = add(h('div', 'head'),
      add(h('div', 'clock'), add(h('div', 'clock-line'), clockMain, clockSuffix), dateEl),
      add(h('div', 'head-side'), h('div', 'brand', 'EddieTV'), settings));

    port = h('div', 'rail-port');
    rail = h('div', 'rail');
    if (tiles.length) {
      tiles.forEach(function (x) { rail.appendChild(x.el); });
      port.appendChild(rail);
    } else {
      now = brew.state() === 'waiting' || bridge.state() === 'waiting';
      port.appendChild(h('div', 'note', t(now ? 'looking' : 'noApps')));
    }
    add(homeEl, head, h('h2', 'section', t('apps')), port);

    rows = [
      { items: [{ el: settings, key: 'settings', run: openSettings }] },
      { items: tiles, strip: tiles.length ? { port: port, track: rail, offset: oldStrip ? oldStrip.offset : 0 } : null }
    ];
    if (store.get('scores')) {
      board = drawScores();
      add(homeEl, h('h2', 'section', t('scores')), board);
      rows.push({ items: [{ el: board, key: 'scores', run: function () { loadScores(true); } }] });
    }
    tick();
    setRows(home, rows);
    /* Start on the apps once they arrive, unless the remote is already in use. */
    if (!touched && tiles.length) { home.nav.set(1, 0); paint(home); }
  };

  function tick() {
    var d = new Date(), c = E.clock.time(d, store.get('clock'), store.get('lang'));
    clockMain.textContent = c.main;
    clockSuffix.textContent = c.suffix;
    dateEl.textContent = E.clock.longDate(d, store.get('lang'));
    window.clearTimeout(clockTimer);
    clockTimer = later(tick, 60050 - (d.getSeconds() * 1000 + d.getMilliseconds()));
  }

  /* ---------- Scores ---------- */

  function when(ts, withTime) {
    var d = new Date(ts), text = E.clock.shortDate(d, new Date(), store.get('lang'), t);
    return withTime ? text + ', ' + E.clock.timeText(d, store.get('clock'), store.get('lang')) : text;
  }
  function gameRow(tag, g, short) {
    var a = short ? E.scores.nick(g.home) : g.home, b = short ? E.scores.nick(g.away) : g.away;
    var side = g.played ? (g.done ? t('final') : g.status) + ', ' + when(g.ts, false) : when(g.ts, true);
    return add(h('div', 'game'),
      h('span', 'game-tag', tag),
      h('span', 'game-main', g.played ? a + ' ' + g.hs + ' – ' + g.as + ' ' + b : a + ' – ' + b),
      h('span', 'game-when', side));
  }
  function card(title, rows) {
    var el = add(h('div', 'card'), h('div', 'card-title', title));
    rows.forEach(function (r) { el.appendChild(r); });
    if (!rows.length) { el.appendChild(h('div', 'note', t('noGames'))); }
    return el;
  }
  function drawScores() {
    var el = h('div', 'board'), d = scores.data, b = [], n = [], at;
    if (!d) {
      return add(el, h('div', 'note', t(scores.state === 'failed' ? 'scoresFail' : 'scoresLoading')));
    }
    if (d.barca.last) { b.push(gameRow(t('last'), d.barca.last, false)); }
    if (d.barca.next) { b.push(gameRow(t('next'), d.barca.next, false)); }
    d.nba.games.forEach(function (g, i) { n.push(gameRow(i ? '' : t('last'), g, true)); });
    if (d.nba.next) { n.push(gameRow(t('next'), d.nba.next, true)); }
    at = when(d.at, true);
    return add(el, add(h('div', 'cards'), card(t('barca'), b), card(t('nba'), n)),
      h('div', 'credit', t(scores.state === 'failed' ? 'scoresOld' : 'scoresUpdated', { time: at })));
  }
  function loadScores(byHand) {
    var now = Date.now();
    if (!store.get('scores') || scores.busy) { return; }
    if (now - scores.tried < SCORES_MIN_GAP) {
      if (byHand) { toast(t(scores.state === 'failed' ? 'scoresFailWait' : 'scoresWait')); }
      return;
    }
    scores.busy = true;
    scores.tried = now;
    if (!scores.data) { scores.state = 'loading'; refresh(); }
    E.scores.load(window.XMLHttpRequest, now, function (data) {
      scores.busy = false;
      if (data) {
        scores.data = data;
        scores.state = 'ok';
        store.saveScores(data);
      } else {
        scores.state = 'failed';
      }
      refresh();
    });
  }

  /* ---------- Panels ---------- */

  function panel(title, hint) {
    var el = h('div', 'panel'), port = h('div', 'list-port'), track = h('div', 'list');
    var titleEl = h('h1', 'panel-title', title), hintEl = h('div', 'panel-hint', hint || '');
    var view;
    add(el, titleEl, hintEl, add(port, track));
    view = makeView(el);
    view.list = { port: port, track: track, offset: 0 };
    view.track = track;
    view.setTitle = function (a, b) { titleEl.textContent = a; hintEl.textContent = b || ''; };
    return view;
  }
  function option(key, label, value, run, adjust) {
    var el = add(h('div', 'opt' + (adjust ? ' is-adjust' : '')), h('span', 'opt-label', label),
      h('span', 'opt-value', value || ''));
    return { el: el, key: key, run: run, adjust: adjust };
  }
  function fill(view, items) {
    empty(view.track);
    items.forEach(function (i) { view.track.appendChild(i.el); });
    setRows(view, items.map(function (i) { return { items: [i] }; }));
  }

  function change(k, v) {
    store.set(k, v);
    applyPrefs();
    refresh();
    if (k === 'scores') { loadScores(false); }
  }
  /* A setting that steps through choices with left/right, or forward with OK. */
  function choice(k, label, values, names) {
    function step(d) {
      var i = values.indexOf(store.get(k));
      change(k, values[(i + d + values.length) % values.length]);
    }
    return option(k, label, names[values.indexOf(store.get(k))],
      function () { step(1); }, step);
  }
  function openSettings() {
    var view = panel('');
    view.draw = function () {
      var walls = E.store.WALLPAPERS.slice(), names, count = bridge.apps().length;
      names = walls.map(function (w) { return t('wp_' + w); });
      if (store.get('customUrl')) { walls.push('custom'); names.push(t('wpCustom')); }
      view.setTitle(t('settings'));
      fill(view, [
        choice('lang', t('language'), ['en', 'es'], [E.i18n.strings.en.languageName, E.i18n.strings.es.languageName]),
        choice('clock', t('clock'), ['12', '24'], [t('clock12'), t('clock24')]),
        choice('wallpaper', t('wallpaper'), walls, names),
        option('customWp', t('customWp'), '', openCustom),
        choice('scores', t('showScores'), [true, false], [t('on'), t('off')]),
        choice('motion', t('animations'), [true, false], [t('on'), t('off')])
      ].concat(count ? [option('apps', t('manageApps'), '', openPicker)] : [], [
        option('tv', t('thisTv'), '', openReport),
        option('reset', t('reset'), '', askReset)
      ]));
    };
    view.draw();
    open(view);
  }

  function openPicker() {
    var view = panel('');
    view.draw = function () {
      /* Uninstalled apps are dropped here, so they can't use up the limit unseen. */
      var pins = store.get('pinned').filter(function (p) { return installed(p.id); });
      function isPinned(id) { return pins.some(function (p) { return p.id === id; }); }
      view.setTitle(t('manageApps'), t('manageHint'));
      fill(view, bridge.apps().map(function (a) {
        return option('p:' + a.id, a.name, isPinned(a.id) ? t('pinned') : '', function () {
          if (isPinned(a.id)) {
            change('pinned', pins.filter(function (p) { return p.id !== a.id; }));
          } else if (pins.length >= E.store.MAX_PINS) {
            toast(t('pinLimit', { n: E.store.MAX_PINS }));
          } else {
            change('pinned', pins.concat([{ id: a.id, name: a.name }]));
          }
        });
      }));
    };
    view.draw();
    open(view);
  }

  function openReport() {
    var view = makeView(h('div', 'panel'));
    view.draw = function () {
      var ua = navigator.userAgent, m = /Chrom(?:e|ium)\/(\d+)/.exec(ua), b = bridge.state(), s = scores.state;
      var table = h('div', 'facts'), done = h('div', 'btn', t('done'));
      function fact(label, value, tone) {
        add(table, add(h('div', 'fact'), h('span', 'fact-label', label), h('span', 'fact-value ' + (tone || ''), value)));
      }
      function live(state) {
        fact(state[0], state[1] === 'ok' ? t('ok') : state[1] === 'waiting' ? t('waiting') : t('no'),
          state[1] === 'ok' ? 'is-ok' : state[1] === 'waiting' ? '' : 'is-off');
      }
      fact(t('tEngine'), m ? 'Chromium ' + m[1] : ua.slice(0, 48));
      fact(t('tScreen'), window.innerWidth + ' × ' + window.innerHeight + ' @' + (window.devicePixelRatio || 1) + 'x');
      fact(t('tStorage'), t(store.isPersistent() ? 'ok' : 'storageMem'), store.isPersistent() ? 'is-ok' : 'is-off');
      live([t('tBrew'), brew.state()]);
      if (b === 'ok') {
        fact(t('tLaunch'), t('appsFound', { n: bridge.apps().length }), 'is-ok');
      } else if (b === 'denied') {
        fact(t('tLaunch'), t('appsDenied'), 'is-off');
      } else {
        live([t('tLaunch'), b]);
      }
      if (store.get('scores')) {
        live([t('tScores'), s === 'loading' ? 'waiting' : s]);
      } else {
        fact(t('tScores'), t('offByYou'));
      }
      fact(t('tLive'), t('liveWhy'), 'is-off');
      fact(t('tHdmi'), t('hdmiWhy'), 'is-off');
      fact(t('tPc'), t('pcWhy'), 'is-off');
      empty(view.el);
      add(view.el, h('h1', 'panel-title', t('thisTv')), table, add(h('div', 'btns'), done));
      setRows(view, [{ items: [{ el: done, key: 'done', run: close }] }]);
    };
    view.draw();
    open(view);
  }

  function ask(title, body, yes, run) {
    var view, no = h('div', 'btn', t(yes === 'leave' ? 'stay' : 'cancel')), go = h('div', 'btn', t(yes));
    view = makeView(add(h('div', 'dialog'), h('h1', 'panel-title', t(title)), h('p', 'dialog-body', t(body)),
      add(h('div', 'btns'), no, go)));
    setRows(view, [{ items: [{ el: no, key: 'no', run: close }, { el: go, key: 'yes', run: run }] }]);
    open(view);
  }
  function askReset() {
    ask('resetAsk', 'resetBody', 'reset', function () {
      store.reset();
      scores.data = null;
      scores.tried = 0;
      applyPrefs();
      close();
      refresh();
      loadScores(false);
      toast(t('resetDone'));
    });
  }
  function askExit() {
    ask('exitAsk', 'exitBody', 'leave', function () {
      if (window.history.length > 1) { window.history.back(); }
      /* Still here a moment later means there was no page to go back to. */
      later(function () { toast(t('holdBack')); }, 1500);
    });
  }

  function openCustom() {
    var input = h('input', 'field'), msg = h('div', 'panel-hint'), save = h('div', 'btn', t('save'));
    var cancel = h('div', 'btn', t('cancel')), view, stopLoad = null;
    input.type = 'url';
    input.value = store.get('customUrl') || 'https://';
    input.maxLength = 1024;
    input.setAttribute('aria-label', t('customWpHint'));

    function trySave() {
      var url = E.store.safeImageUrl(input.value);
      /* Pressing Save again replaces the check in progress, so only one picture loads at a time. */
      if (stopLoad) { stopLoad(); stopLoad = null; }
      if (!url) { msg.textContent = t('wpBad'); return; }
      msg.textContent = t('wpLoading');
      stopLoad = E.wallpaper.load(pictures, url, function (err, picture) {
        stopLoad = null;
        if (err) { msg.textContent = t(err); return; }
        store.set('customUrl', url);
        store.set('wallpaper', 'custom');
        wall.adopt(url, picture);
        close();
        toast(t('wpSaved'));
      });
    }
    view = makeView(add(h('div', 'dialog is-wide'), h('h1', 'panel-title', t('customWp')),
      h('p', 'dialog-body', t('customWpHint')), input, msg, add(h('div', 'btns'), save, cancel)));
    view.input = input;
    view.onClose = function () {
      if (stopLoad) { stopLoad(); }
      input.blur();
    };
    setRows(view, [
      { items: [{ el: input, key: 'field', run: function () { input.focus(); } }] },
      { items: [{ el: save, key: 'save', run: trySave }, { el: cancel, key: 'cancel', run: close }] }
    ]);
    open(view);
  }

  /* ---------- Remote control ---------- */

  /* While the on-screen keyboard is up, only the keys that end typing are ours. */
  function typing(view, code) {
    if (!view.input || document.activeElement !== view.input) { return false; }
    if (code === KEY.OK || code === KEY.IME_DONE || ARROWS[code] === 'down') {
      view.input.blur();
      view.nav.set(1, 0);
      paint(view);
      return 'handled';
    }
    if (code === KEY.BACK || code === KEY.ESC || code === KEY.IME_CANCEL) {
      view.input.blur();
      return 'handled';
    }
    return 'typing';
  }
  function onKey(e) {
    var code = e.keyCode, view = current(), dir = ARROWS[code], item = itemAt(view), typed = typing(view, code);
    if (typed === 'typing') { return; }
    if (typed === 'handled') { e.preventDefault(); return; }
    if (dir) {
      touched = true;
      if (item && item.adjust && (dir === 'left' || dir === 'right')) {
        item.adjust(dir === 'right' ? 1 : -1);
      } else if (view.nav.move(dir)) {
        paint(view);
      }
    } else if (code === KEY.OK) {
      touched = true;
      /* Holding OK must not open something twice. */
      if (item && item.run && !e.repeat) { item.run(); }
    } else if (code === KEY.BACK || code === KEY.ESC) {
      if (stack.length > 1) { close(); } else { askExit(); }
    } else {
      return;
    }
    e.preventDefault();
  }

  /* ---------- Start ---------- */

  function applyPrefs() {
    E.i18n.setLang(store.get('lang'));
    document.documentElement.lang = store.get('lang');
    document.body.classList.toggle('no-motion', !store.get('motion'));
    wall.show(store.get('wallpaper'), store.get('customUrl'));
  }
  /* The layout is drawn at 1920 x 1080 and scaled to whatever the TV reports. */
  function fit() {
    var k = Math.min(window.innerWidth / W, window.innerHeight / H) || 1;
    var x = Math.round((window.innerWidth - W * k) / 2), y = Math.round((window.innerHeight - H * k) / 2);
    stage.style.transform = k === 1 && !x && !y ? 'none' : 'translate(' + x + 'px,' + y + 'px) scale(' + k + ')';
  }

  stack.push(home);
  if (wall.crashed()) {
    /* Keep the address, so it can be corrected, but stop loading it at start. */
    store.set('wallpaper', 'onyx');
    applyPrefs();
    toast(t('wpCrashed'));
  } else {
    applyPrefs();
  }
  fit();
  scores.data = store.loadScores();
  if (!E.scores.valid(scores.data)) { scores.data = null; }
  if (scores.data) { scores.state = 'ok'; }
  home.draw();

  window.addEventListener('resize', fit);
  window.addEventListener('pagehide', wall.leaving);
  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { wall.leaving(); return; }
    busy = false;
    window.clearTimeout(busyTimer);
    hideToast();
    tick();
    if (Date.now() - scores.tried > SCORES_EVERY) { loadScores(false); }
  });
  brew.start();
  bridge.start();
  loadScores(false);
  window.setInterval(function () { if (!document.hidden) { loadScores(false); } }, SCORES_EVERY);
})();
