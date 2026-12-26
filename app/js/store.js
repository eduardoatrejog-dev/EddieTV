/* Preferences in localStorage. Everything read back is validated, because the
   origin (127.0.0.1:8081) is shared with other TizenBrew app modules. */
(function (root) {
  'use strict';
  var E = root.Eddie = root.Eddie || {};
  var KEY = 'eddietv.prefs', SCORES = 'eddietv.scores', PROBE = 'eddietv.probe', GUARD = 'eddietv.wallpaper-tries';
  var WALLPAPERS = ['onyx', 'ember', 'tide', 'dusk', 'pine', 'slate'];
  var MAX_PINS = 24;
  var ID = /^[A-Za-z0-9._-]{1,128}$/;
  var IMG = /^https?:\/\/([A-Za-z0-9.-]{1,253})(?::(\d{1,5}))?\/[^\s"'\\()<>]+$/;
  var LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
  var BYTE = /^(0|[1-9]\d?|1\d\d|2[0-4]\d|25[0-5])$/;

  function defaults(browserLang) {
    return {
      lang: /^es/i.test(browserLang || '') ? 'es' : 'en',
      clock: '12', wallpaper: 'onyx', customUrl: '',
      motion: true, scores: true, pinned: []
    };
  }

  /* A real host name or IPv4 address, but never the TV itself. Browsers also read
     odd forms such as 2130706433 or 0x7f.1 as addresses, so a host that ends in a
     number must be a plain four-part address. */
  function safeHost(host) {
    var parts = host.toLowerCase().split('.'), last = parts[parts.length - 1];
    if (/^\d/.test(last)) {
      return parts.length === 4 && parts.every(function (p) { return BYTE.test(p); }) &&
        parts[0] !== '127' && parts[0] !== '0';
    }
    return last !== 'localhost' && parts.every(function (p) { return LABEL.test(p); });
  }
  /* Returns the trimmed address if it can be used as a wallpaper, or ''. */
  function safeImageUrl(u) {
    var m;
    u = String(u || '').replace(/^\s+|\s+$/g, '');
    m = u.length <= 1024 && IMG.exec(u);
    if (!m || !safeHost(m[1])) { return ''; }
    return m[2] === undefined || (+m[2] > 0 && +m[2] < 65536) ? u : '';
  }

  function clean(raw, browserLang) {
    var d = defaults(browserLang), seen = {}, i, p;
    if (!raw || typeof raw !== 'object') { return d; }
    if (raw.lang === 'en' || raw.lang === 'es') { d.lang = raw.lang; }
    if (raw.clock === '12' || raw.clock === '24') { d.clock = raw.clock; }
    if (typeof raw.customUrl === 'string') { d.customUrl = safeImageUrl(raw.customUrl); }
    if (WALLPAPERS.indexOf(raw.wallpaper) >= 0) { d.wallpaper = raw.wallpaper; }
    if (raw.wallpaper === 'custom' && d.customUrl) { d.wallpaper = 'custom'; }
    if (typeof raw.motion === 'boolean') { d.motion = raw.motion; }
    if (typeof raw.scores === 'boolean') { d.scores = raw.scores; }
    if (Object.prototype.toString.call(raw.pinned) === '[object Array]') {
      for (i = 0; i < raw.pinned.length && d.pinned.length < MAX_PINS; i++) {
        p = raw.pinned[i];
        if (p && typeof p.id === 'string' && ID.test(p.id) && typeof p.name === 'string' && !seen['$' + p.id]) {
          seen['$' + p.id] = 1;
          d.pinned.push({ id: p.id, name: p.name.slice(0, 60) });
        }
      }
    }
    return d;
  }

  function create(storage, browserLang) {
    var persistent = false, prefs, parsed = null;
    try {
      storage.setItem(PROBE, '1');
      persistent = storage.getItem(PROBE) === '1';
      storage.removeItem(PROBE);
      parsed = JSON.parse(storage.getItem(KEY));
    } catch (e) { parsed = null; }
    prefs = clean(parsed, browserLang);

    function save() {
      try { storage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { persistent = false; }
    }
    return {
      get: function (k) { return prefs[k]; },
      set: function (k, v) {
        var next = {}, p;
        for (p in prefs) { if (prefs.hasOwnProperty(p)) { next[p] = prefs[p]; } }
        next[k] = v;
        prefs = clean(next, browserLang);
        save();
      },
      reset: function () {
        try {
          storage.removeItem(KEY);
          storage.removeItem(SCORES);
          storage.removeItem(GUARD);
        } catch (e) { /* nothing stored */ }
        prefs = defaults(browserLang);
      },
      isPersistent: function () { return persistent; },
      loadScores: function () {
        try { return JSON.parse(storage.getItem(SCORES)); } catch (e) { return null; }
      },
      saveScores: function (v) {
        try { storage.setItem(SCORES, JSON.stringify(v)); } catch (e) { /* only a cache */ }
      },
      /* A small counter used by wallpaper.js to notice repeated crashes. */
      wallpaperTries: {
        get: function () {
          try { return Math.min(9, parseInt(storage.getItem(GUARD), 10) || 0); } catch (e) { return 0; }
        },
        set: function (n) {
          try {
            if (n) { storage.setItem(GUARD, String(n)); } else { storage.removeItem(GUARD); }
          } catch (e) { /* no protection without storage */ }
        }
      }
    };
  }

  E.store = { create: create, clean: clean, safeImageUrl: safeImageUrl, WALLPAPERS: WALLPAPERS, MAX_PINS: MAX_PINS };
})(typeof window !== 'undefined' ? window : this);
