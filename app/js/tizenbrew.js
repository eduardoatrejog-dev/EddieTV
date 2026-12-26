/* Talks to TizenBrew's own localhost socket, using the same two messages
   its home screen uses: GetModules (4) and LaunchModule (5). */
(function (root) {
  'use strict';
  var E = root.Eddie = root.Eddie || {};
  var GET_MODULES = 4, LAUNCH = 5;
  /* Worst case before giving up: TRIES * (CONNECT_MS + REPLY_MS + WAIT_MS), about a minute. */
  var TRIES = 6, WAIT_MS = 1500, CONNECT_MS = 4000, REPLY_MS = 5000, LAUNCH_MS = 8000;

  /* "/module/npm%2Feddietv/app/index.html" -> "npm/eddietv" */
  function selfName(pathname) {
    var parts = String(pathname || '').split('/');
    if (parts[1] !== 'module' || !parts[2]) { return ''; }
    try { return decodeURIComponent(parts[2]); } catch (e) { return ''; }
  }

  /* Keep modules that can be opened, and never list EddieTV inside itself.
     Modules flagged evaluateScriptOnDocumentStart are left out: TizenBrew's own
     home screen doesn't navigate to them, and how they open is not established. */
  function usable(list, self) {
    var out = [], i, m;
    if (Object.prototype.toString.call(list) !== '[object Array]') { return out; }
    for (i = 0; i < list.length; i++) {
      m = list[i];
      if (m && typeof m.fullName === 'string' && typeof m.appName === 'string' && m.appName &&
          typeof m.appPath === 'string' && /^https?:\/\//.test(m.appPath) &&
          m.fullName !== self && !m.evaluateScriptOnDocumentStart) {
        out.push(m);
      }
    }
    return out;
  }

  /* Detach before closing, so an abandoned socket can never call back. */
  function shut(socket) {
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    try { socket.close(); } catch (e) { /* already closed */ }
  }

  function create(opt) {
    var ws = null, dropCurrent = null, state = 'waiting', tries = 0, got = false, asked = 0;

    function retry(fn) {
      if (got || state === 'no') { return; }
      tries++;
      if (tries >= TRIES) { state = 'no'; opt.onChange([]); return; }
      opt.setTimeout(fn, WAIT_MS);
    }
    function ask() {
      var n;
      if (got || !ws || ws.readyState !== 1) { return; }
      n = ++asked;
      ws.send(JSON.stringify({ type: GET_MODULES, payload: false }));
      opt.setTimeout(function () { if (!got && n === asked && dropCurrent) { dropCurrent(); } }, REPLY_MS);
    }
    function connect() {
      var mine, opened = false, dead = false;
      function drop() {
        if (dead) { return; }
        dead = true;
        asked++;
        shut(mine);
        if (ws === mine) { ws = null; dropCurrent = null; }
        retry(connect);
      }
      try { mine = new opt.WebSocket(opt.url); } catch (e) { retry(connect); return; }
      ws = mine;
      dropCurrent = drop;
      mine.onopen = function () { opened = true; ask(); };
      mine.onerror = drop;
      mine.onclose = drop;
      mine.onmessage = function (ev) {
        var msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (!msg || msg.type !== GET_MODULES || got) { return; }
        asked++;
        /* TizenBrew answers null until its own module list has finished loading. */
        if (!msg.payload) { retry(ask); return; }
        got = true;
        state = 'ok';
        opt.onChange(usable(msg.payload, opt.self));
      };
      opt.setTimeout(function () { if (!opened) { drop(); } }, CONNECT_MS);
    }
    function send(socket, mod) {
      /* TizenBrew must know the current module before its page loads, because
         its debugger injects that module's script into the next page. */
      socket.send(JSON.stringify({ type: LAUNCH, payload: mod }));
      opt.setTimeout(function () { opt.navigate(mod.appPath); }, 150);
    }

    return {
      start: connect,
      state: function () { return state; },
      launch: function (mod, onFail) {
        var again, over = false;
        if (ws && ws.readyState === 1) { send(ws, mod); return; }
        /* The socket can drop while the TV sleeps: reconnect once, then launch. */
        function failed() {
          if (over) { return; }
          over = true;
          shut(again);
          onFail();
        }
        try { again = new opt.WebSocket(opt.url); } catch (e) { onFail(); return; }
        again.onopen = function () {
          if (over) { return; }
          over = true;
          ws = again;
          send(again, mod);
        };
        again.onerror = failed;
        again.onclose = failed;
        opt.setTimeout(failed, LAUNCH_MS);
      }
    };
  }

  E.tizenbrew = { create: create, usable: usable, selfName: selfName };
})(typeof window !== 'undefined' ? window : this);
