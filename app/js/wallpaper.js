/* Wallpaper display, with limits on what a custom picture may cost the TV.

   A custom picture is checked, drawn once onto a 1920 x 1080 canvas, and then
   released. That caps what stays in memory at about 8 MB whatever the source,
   stops animated pictures from running, and shows exactly the picture that was
   checked, with no second download. */
(function (root) {
  'use strict';
  var E = root.Eddie = root.Eddie || {};
  var W = 1920, H = 1080;
  var MAX_PIXELS = 2560 * 1440, MAX_SIDE = 4096;  /* About 15 MB while decoding. */
  var LOAD_MS = 15000, SETTLE_MS = 4000;
  var RETRY_MS = [20000, 60000];
  var MAX_CRASHES = 2;

  /* The centred part of a w x h picture that fills the screen: [x, y, width, height]. */
  function cover(w, h) {
    var k = Math.max(W / w, H / h), sw = W / k, sh = H / k;
    return [(w - sw) / 2, (h - sh) / 2, sw, sh];
  }

  function release(canvas) {
    if (!canvas) { return; }
    if (canvas.parentNode) { canvas.parentNode.removeChild(canvas); }
    canvas.width = canvas.height = 0;
  }

  /* Calls cb(error, canvas) once. Returns a function that cancels the download. */
  function load(opt, url, cb) {
    var img = new opt.Image(), timer, over = false;

    function stop() {
      if (over) { return false; }
      over = true;
      opt.clearTimeout(timer);
      img.onload = img.onerror = null;
      img.src = '';
      img = null;
      return true;
    }
    function end(err, canvas) { if (stop()) { cb(err, canvas || null); } }

    img.onload = function () {
      var w = img.naturalWidth, h = img.naturalHeight, canvas = null, r;
      if (!w || !h) { end('wpFail'); return; }
      if (w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_PIXELS) { end('wpBig'); return; }
      try {
        canvas = opt.createCanvas();
        canvas.width = W;
        canvas.height = H;
        r = cover(w, h);
        canvas.getContext('2d').drawImage(img, r[0], r[1], r[2], r[3], 0, 0, W, H);
      } catch (e) {
        release(canvas);
        end('wpFail');
        return;
      }
      end(null, canvas);
    };
    img.onerror = function () { end('wpFail'); };
    timer = opt.setTimeout(function () { end('wpFail'); }, LOAD_MS);
    img.src = url;
    return stop;
  }

  /* opt.guard remembers, across restarts, that a picture was being shown and
     nothing had confirmed it went well. Two in a row means it may be crashing the TV. */
  function create(opt) {
    var wanted = '', canvas = null, cancel = null, retryTimer = 0, settleTimer = 0;

    function clear() {
      if (cancel) { cancel(); cancel = null; }
      opt.clearTimeout(retryTimer);
      opt.clearTimeout(settleTimer);
      release(canvas);
      canvas = null;
      wanted = '';
    }
    function put(picture) {
      canvas = picture;
      opt.el.appendChild(canvas);
      opt.el.className = 'wp-custom';
      settleTimer = opt.setTimeout(function () { opt.guard.set(0); }, SETTLE_MS);
    }
    function attempt(n) {
      opt.guard.set(opt.guard.get() + 1);
      cancel = load(opt, wanted, function (err, picture) {
        cancel = null;
        if (!err) { put(picture); return; }
        opt.guard.set(0);
        if (err === 'wpBig' || n >= RETRY_MS.length) { opt.onProblem(); return; }
        retryTimer = opt.setTimeout(function () { attempt(n + 1); }, RETRY_MS[n]);
      });
    }

    return {
      show: function (name, url) {
        if (name === 'custom' && wanted === url) { return; }
        if (wanted) { opt.guard.set(0); }
        clear();
        if (name !== 'custom') { opt.el.className = 'wp-' + name; return; }
        /* Black until the picture is ready, and if it never is. */
        opt.el.className = 'wp-onyx';
        wanted = url;
        attempt(0);
      },
      /* Use a picture that load() has just checked, without downloading it again. */
      adopt: function (url, picture) {
        clear();
        wanted = url;
        opt.guard.set(1);
        put(picture);
      },
      /* True if the last two starts ended while a custom picture was loading. */
      crashed: function () {
        if (opt.guard.get() < MAX_CRASHES) { return false; }
        opt.guard.set(0);
        return true;
      },
      leaving: function () { if (wanted) { opt.guard.set(0); } }
    };
  }

  E.wallpaper = { create: create, load: load, cover: cover };
})(typeof window !== 'undefined' ? window : this);
