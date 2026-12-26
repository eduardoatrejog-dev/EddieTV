/* Results and fixtures from TheSportsDB's documented free API (public key "123").
   The free tier has no live scores and caps each list, so nothing here says "live". */
(function (root) {
  'use strict';
  var E = root.Eddie = root.Eddie || {};
  var BASE = 'https://www.thesportsdb.com/api/v1/json/123/';
  var BARCA = '133739', NBA = '4387';
  var DAY = 864e5;
  var DONE = { FT: 1, AOT: 1, AET: 1, PEN: 1, 'Match Finished': 1 };

  /* The API's timestamps are UTC but carry no zone marker. */
  function stamp(ev) {
    var s = ev.strTimestamp || (ev.dateEvent ? ev.dateEvent + 'T' + (ev.strTime || '00:00:00') : '');
    var m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(s);
    return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) : 0;
  }
  function score(v) {
    return v !== null && v !== undefined && /^\d{1,3}$/.test(String(v)) ? Number(v) : null;
  }
  function norm(ev) {
    var hs, as;
    if (!ev || !ev.strHomeTeam || !ev.strAwayTeam) { return null; }
    hs = score(ev.intHomeScore);
    as = score(ev.intAwayScore);
    return {
      id: String(ev.idEvent), home: String(ev.strHomeTeam), away: String(ev.strAwayTeam),
      hs: hs, as: as, played: hs !== null && as !== null, ts: stamp(ev),
      status: String(ev.strStatus || '').slice(0, 16),
      done: DONE.hasOwnProperty(ev.strStatus), postponed: ev.strPostponed === 'yes'
    };
  }
  /* Most endpoints answer { events: [...] }, eventslast answers { results: [...] }. */
  function list(json) {
    var raw = json && (json.events || json.results), out = [], seen = {}, i, e;
    for (i = 0; raw && i < raw.length; i++) {
      e = norm(raw[i]);
      if (e && !seen['$' + e.id]) { seen['$' + e.id] = 1; out.push(e); }
    }
    return out;
  }
  function day(ms) { return new Date(ms).toISOString().slice(0, 10); }

  function urls(now) {
    return [
      BASE + 'eventslast.php?id=' + BARCA,
      BASE + 'eventsnext.php?id=' + BARCA,
      BASE + 'eventsday.php?d=' + day(now) + '&l=' + NBA,
      BASE + 'eventsday.php?d=' + day(now - DAY) + '&l=' + NBA,
      BASE + 'eventsnextleague.php?id=' + NBA
    ];
  }
  function played(e) { return e.played; }
  function upcoming(evs, now) {
    var i;
    for (i = 0; i < evs.length; i++) {
      if (!evs[i].played && !evs[i].postponed && evs[i].ts > now - 3 * 36e5) { return evs[i]; }
    }
    return null;
  }
  function build(res, now) {
    var games = list(res[2]).concat(list(res[3])).filter(played);
    games.sort(function (a, b) { return b.ts - a.ts; });
    return {
      at: now,
      barca: { last: list(res[0]).filter(played)[0] || null, next: upcoming(list(res[1]), now) },
      nba: { games: games.slice(0, 3), next: upcoming(list(res[4]).concat(list(res[2])), now) }
    };
  }

  /* A cached copy is only used if it still has the expected shape. */
  function okGame(g) {
    return g === null || !!(g && typeof g.home === 'string' && typeof g.away === 'string' && typeof g.ts === 'number');
  }
  function valid(d) {
    return !!(d && typeof d.at === 'number' && d.barca && d.nba &&
      okGame(d.barca.last) && okGame(d.barca.next) && okGame(d.nba.next) &&
      Object.prototype.toString.call(d.nba.games) === '[object Array]' &&
      d.nba.games.every(function (g) { return g && okGame(g); }));
  }

  function nick(name) {
    return /Trail Blazers$/.test(name) ? 'Trail Blazers' : name.split(' ').pop();
  }

  function load(XHR, now, cb) {
    var u = urls(now), res = [], left = u.length, failed = false, i;
    function one(n) {
      var x = new XHR(), over = false;
      function end(ok) {
        if (over) { return; }
        over = true;
        if (!ok) { failed = true; }
        left--;
        if (left === 0) { cb(failed ? null : build(res, now)); }
      }
      x.open('GET', u[n], true);
      x.timeout = 12000;
      x.onload = function () {
        if (x.status !== 200) { end(false); return; }
        try { res[n] = JSON.parse(x.responseText); } catch (e) { end(false); return; }
        end(true);
      };
      x.onerror = function () { end(false); };
      x.ontimeout = function () { end(false); };
      x.send();
    }
    for (i = 0; i < u.length; i++) { one(i); }
  }

  E.scores = { load: load, build: build, urls: urls, valid: valid, nick: nick };
})(typeof window !== 'undefined' ? window : this);
