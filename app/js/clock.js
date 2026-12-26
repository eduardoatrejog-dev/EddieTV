/* Date and time text. Names are written out so nothing depends on the TV's locale data. */
(function (root) {
  'use strict';
  var E = root.Eddie = root.Eddie || {};
  var DAYS = {
    en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    es: ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
  };
  var MONTHS = {
    en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
  };

  function two(n) { return n < 10 ? '0' + n : String(n); }

  function time(d, mode, lang) {
    var h = d.getHours(), m = two(d.getMinutes());
    if (mode === '24') { return { main: two(h) + ':' + m, suffix: '' }; }
    return {
      main: (h % 12 || 12) + ':' + m,
      suffix: lang === 'es' ? (h < 12 ? 'a. m.' : 'p. m.') : (h < 12 ? 'AM' : 'PM')
    };
  }
  function timeText(d, mode, lang) {
    var t = time(d, mode, lang);
    return t.suffix ? t.main + ' ' + t.suffix : t.main;
  }
  function longDate(d, lang) {
    var day = DAYS[lang][d.getDay()], month = MONTHS[lang][d.getMonth()];
    return lang === 'es' ? day + ', ' + d.getDate() + ' de ' + month : day + ', ' + month + ' ' + d.getDate();
  }
  function shortDate(d, now, lang, t) {
    /* Compare at noon so daylight-saving changes can't shift the day count. */
    var a = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
    var b = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
    var diff = Math.round((a - b) / 864e5), month = MONTHS[lang][d.getMonth()].slice(0, 3);
    if (diff === 0) { return t('today'); }
    if (diff === 1) { return t('tomorrow'); }
    if (diff === -1) { return t('yesterday'); }
    return lang === 'es' ? d.getDate() + ' ' + month : month + ' ' + d.getDate();
  }

  E.clock = { time: time, timeText: timeText, longDate: longDate, shortDate: shortDate };
})(typeof window !== 'undefined' ? window : this);
