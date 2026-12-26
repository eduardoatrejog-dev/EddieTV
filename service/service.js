/* EddieTV launcher service. TizenBrew runs this file inside its Node.js service
 * (Node 4 on older TVs), where the `tizen` object is available.
 *
 * It does two things: list the apps installed on this TV, and open one of them.
 *  - Listens on 127.0.0.1 only, so other devices on the network can't reach it.
 *  - Answers only pages served by TizenBrew itself (Host and Origin checks).
 *  - Opens only app IDs that the TV has just listed.
 *  - Opens one app at a time, and never for a request that has already ended.
 *  - Reads no files, stores nothing and makes no network requests.
 */
(function () {
  'use strict';
  var http = require('http');
  var HOST = '127.0.0.1', PORT = 8791;
  var ORIGIN = 'http://127.0.0.1:8081';
  var ID = /^[A-Za-z0-9._-]{1,128}$/;
  var MAX_BODY = 512, MAX_APPS = 200;
  var ANSWER_MS = 8000;  /* Every request is answered within this time. */
  var HOLD_MS = 20000;   /* How long a silent launch blocks another one. */
  var active = null;     /* The launch in progress, if any. */

  function reply(res, code, data) {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': ORIGIN,
      'Vary': 'Origin',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(JSON.stringify(data));
  }

  /* Tizen may call back late, twice or never. Exactly one answer goes out.
     send.open() turns false once the request is answered, timed out or abandoned. */
  function once(res) {
    var open = true, timer;
    function send(code, data) {
      if (!open) { return; }
      open = false;
      clearTimeout(timer);
      try { reply(res, code, data); } catch (e) { /* the page went away */ }
    }
    send.open = function () { return open; };
    send.issued = false;
    /* "slow" means Tizen was already asked, so the app may still appear. */
    timer = setTimeout(function () { send(504, { error: send.issued ? 'slow' : 'timeout' }); }, ANSWER_MS);
    res.on('close', function () { open = false; clearTimeout(timer); });
    return send;
  }

  function errName(e) { return String((e && e.name) || 'UnknownError').slice(0, 40); }

  function ownPackage() {
    try { return tizen.application.getAppInfo().packageId; } catch (e) { return null; }
  }

  /* Calls exactly one of ok or fail, at most once. */
  function listApps(onList, onError) {
    var own = ownPackage(), over = false;
    function ok(apps) { if (!over) { over = true; onList(apps); } }
    function fail(name) { if (!over) { over = true; onError(name); } }
    function collect(infos) {
      var out = [], i, a;
      for (i = 0; i < infos.length && out.length < MAX_APPS; i++) {
        a = infos[i];
        if (a.show === false || !a.name || !ID.test(a.id) || (own && a.packageId === own)) { continue; }
        out.push({ id: String(a.id), name: String(a.name).slice(0, 60) });
      }
      out.sort(function (x, y) {
        var p = x.name.toLowerCase(), q = y.name.toLowerCase();
        return p < q ? -1 : (p > q ? 1 : 0);
      });
      return out;
    }
    try {
      tizen.application.getAppsInfo(function (infos) {
        var apps;
        try { apps = collect(infos); } catch (e) { fail(errName(e)); return; }
        ok(apps);
      }, function (e) { fail(errName(e)); });
    } catch (e) { fail(errName(e)); }
  }

  function launch(id, send) {
    var job = {};
    function release() { if (active === job) { active = null; } }
    function finish(code, data) { release(); send(code, data); }

    if (!send.open()) { return; }
    if (active) { send(409, { error: 'busy' }); return; }
    active = job;
    /* If the app list never arrives, let the next request try. */
    setTimeout(function () { if (!send.issued) { release(); } }, ANSWER_MS);

    listApps(function (apps) {
      var known = apps.some(function (a) { return a.id === id; });
      /* The list can arrive after the page was told "failed". Opening the app
         then would surprise the user, or open it twice after a retry. */
      if (active !== job || !send.open()) { release(); return; }
      if (!known) { finish(404, { error: 'missing' }); return; }
      send.issued = true;
      setTimeout(release, HOLD_MS);
      try {
        tizen.application.launch(id,
          function () { finish(200, { ok: true }); },
          function (e) { finish(502, { error: errName(e) }); });
      } catch (e) { finish(502, { error: errName(e) }); }
    }, function (name) { finish(502, { error: name }); });
  }

  function readId(req, cb) {
    var body = '', over = false;
    req.on('data', function (chunk) {
      if (over) { return; }
      body += chunk;
      if (body.length > MAX_BODY) { over = true; cb(null); }
    });
    req.on('end', function () {
      var data;
      if (over) { return; }
      try { data = JSON.parse(body); } catch (e) { cb(null); return; }
      cb(data && typeof data.id === 'string' && ID.test(data.id) ? data.id : null);
    });
  }

  function handle(req, res) {
    var h = req.headers, send;
    if (h.host !== HOST + ':' + PORT || h.origin !== ORIGIN) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': ORIGIN,
        'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Vary': 'Origin'
      });
      res.end();
      return;
    }
    send = once(res);
    if (req.method === 'GET' && req.url === '/v1/apps') {
      listApps(function (apps) { send(200, { apps: apps }); },
        function (name) { send(502, { error: name }); });
    } else if (req.method === 'POST' && req.url === '/v1/launch' &&
        /^application\/json\b/.test(h['content-type'] || '')) {
      readId(req, function (id) {
        if (id) { launch(id, send); } else { send(400, { error: 'badrequest' }); }
      });
    } else {
      send(404, { error: 'notfound' });
    }
  }

  var server = http.createServer(function (req, res) {
    /* An uncaught error here would take TizenBrew's own service down with it. */
    try { handle(req, res); } catch (e) {
      try { res.end(); } catch (e2) { /* already closed */ }
    }
  });
  server.on('error', function () { /* Port in use: an earlier copy is still running. */ });
  server.listen(PORT, HOST);
})();
