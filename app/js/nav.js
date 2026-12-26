/* D-pad focus model: rows of items. Empty rows are skipped and each row
   remembers its own position. No DOM access, so it can be tested alone. */
(function (root) {
  'use strict';
  var E = root.Eddie = root.Eddie || {};

  function create(sizes) {
    var n = { sizes: sizes.slice(), cols: [], row: 0 };

    function clampAll() {
      var i, cols = [];
      for (i = 0; i < n.sizes.length; i++) {
        cols[i] = Math.max(0, Math.min(n.cols[i] || 0, n.sizes[i] - 1));
      }
      n.cols = cols;
      if (n.row >= n.sizes.length) { n.row = Math.max(0, n.sizes.length - 1); }
      if (!n.sizes[n.row]) {
        for (i = 0; i < n.sizes.length; i++) {
          if (n.sizes[i]) { n.row = i; break; }
        }
      }
    }

    clampAll();
    n.resize = function (s) { n.sizes = s.slice(); clampAll(); };
    n.col = function () { return n.cols[n.row] || 0; };
    n.set = function (r, c) {
      if (n.sizes[r]) { n.row = r; n.cols[r] = c || 0; clampAll(); }
    };
    n.move = function (dir) {
      var r, step, c;
      if (!n.sizes[n.row]) { return false; }
      if (dir === 'left' || dir === 'right') {
        c = n.cols[n.row] + (dir === 'right' ? 1 : -1);
        if (c < 0 || c >= n.sizes[n.row]) { return false; }
        n.cols[n.row] = c;
        return true;
      }
      step = dir === 'down' ? 1 : -1;
      for (r = n.row + step; r >= 0 && r < n.sizes.length; r += step) {
        if (n.sizes[r]) { n.row = r; return true; }
      }
      return false;
    };
    return n;
  }

  /* New scroll offset so that [start, start + size] is visible with a margin. */
  function reveal(offset, start, size, view, total, margin) {
    var max = Math.max(0, total - view);
    if (start - margin < offset) { offset = start - margin; }
    if (start + size + margin > offset + view) { offset = start + size + margin - view; }
    return Math.max(0, Math.min(max, offset));
  }

  E.nav = { create: create, reveal: reveal };
})(typeof window !== 'undefined' ? window : this);
