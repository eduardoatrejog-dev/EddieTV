/* Client for service/service.js, which lists and opens apps installed on the TV.
   Until the service answers, the home screen offers no app tiles at all. */
(function (root) {
  'use strict';
  var E = root.Eddie = root.Eddie || {};
  var TRIES = 10, WAIT = 1500;

  function create(opt) {
    var state = 'waiting', apps = [], tries = 0;

    function call(method, path, body, cb) {
      var x = new opt.XHR(), over = false;
      function end(err, data) {
        if (!over) { over = true; cb(err, data); }
      }
      x.open(method, opt.url + path, true);
      x.timeout = 10000;
      x.onload = function () {
        var data = null;
        try { data = JSON.parse(x.responseText); } catch (e) { data = null; }
        if (x.status === 200 && data) { end(null, data); } else { end((data && data.error) || 'refused', null); }
      };
      x.onerror = function () { end('gone', null); };
      x.ontimeout = function () { end('gone', null); };
      if (body) { x.setRequestHeader('Content-Type', 'application/json'); }
      x.send(body ? JSON.stringify(body) : null);
    }

    function start() {
      call('GET', '/v1/apps', null, function (err, data) {
        if (err === 'gone') {
          /* TizenBrew starts the service alongside this page, so give it time to come up. */
          tries++;
          if (tries >= TRIES) { state = 'no'; opt.onChange(); } else { opt.setTimeout(start, WAIT); }
          return;
        }
        apps = !err && data.apps && data.apps.length ? data.apps : [];
        state = apps.length ? 'ok' : 'denied';
        opt.onChange();
      });
    }

    return {
      start: start,
      state: function () { return state; },
      apps: function () { return apps; },
      launch: function (id, cb) { call('POST', '/v1/launch', { id: id }, cb); }
    };
  }

  E.bridge = { create: create };
})(typeof window !== 'undefined' ? window : this);
