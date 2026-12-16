/* ==========================================================================
   مِحراب الحديث — منطق الموقع
   ملف واحد، بلا أدوات بناء ولا خادم. يعمل أيضًا بدون قاعدة بيانات (وضع تجريبي).
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------- 1) الإعدادات ------------------------------ */

  var CFG = Object.assign({
    siteName: 'مِحراب الحديث',
    siteTagline: '',
    supabaseUrl: '',
    supabaseAnonKey: ''
  }, window.SITE_CONFIG || {});

  // إن لم تكن مفاتيح قاعدة البيانات موجودة، يعمل الموقع بالوضع التجريبي تلقائيًا.
  var DEMO = window.FORCE_DEMO === true || !CFG.supabaseUrl || !CFG.supabaseAnonKey;

  // تعريف النقاط (رقم واحد لكل نوع، والشرح مكتوب في صفحة المتصدرين).
  var PTS = { hadith: 10, page: 10, morning: 15, evening: 15 };
  var MAX_HADITH = 500;
  var MAX_PAGES = 200;
  var PAGE_SIZE = 20;

  var SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

  /* ------------------------------- 2) أدوات مساعدة -------------------------- */

  var nf = new Intl.NumberFormat('ar-EG');

  function n(v) { return nf.format(Number(v) || 0); }

  // صيغ الجمع العربية (١ / ٢ / ٣-١٠ / ١١+)
  var AR = {
    days: ['يوم واحد', 'يومان', 'أيام', 'يومًا'],
    hadiths: ['حديث واحد', 'حديثان', 'أحاديث', 'حديثًا'],
    pages: ['صفحة واحدة', 'صفحتان', 'صفحات', 'صفحة'],
    adhkar: ['ذكر واحد', 'ذكران', 'أذكار', 'ذكرًا'],
    mins: ['دقيقة واحدة', 'دقيقتان', 'دقائق', 'دقيقة'],
    hours: ['ساعة واحدة', 'ساعتان', 'ساعات', 'ساعة']
  };

  function arNum(c, forms) {
    var v = Number(c) || 0;
    if (v === 1) return forms[0];
    if (v === 2) return forms[1];
    if (v >= 3 && v <= 10) return n(v) + ' ' + forms[2];
    return n(v) + ' ' + forms[3];
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var toastTimer = null;
  function toast(msg) {
    var box = $('#toast');
    $('#toastText').textContent = msg;
    box.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { box.classList.remove('show'); }, 2600);
  }

  /* --------------------- 3.5) التاريخ الهجري ورمضان ------------------------ */

  var HIJRI_MONTHS = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة',
    'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];

  var hijriFmt = null;
  try {
    hijriFmt = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'numeric', year: 'numeric' });
  } catch (e) { hijriFmt = null; }

  // أجزاء التاريخ الهجري (أم القرى) لليوم المعطى: {d, m, y}
  function hijriParts(date) {
    if (!hijriFmt) return null;
    var parts = hijriFmt.formatToParts(date), out = {};
    parts.forEach(function (p) {
      if (p.type === 'day' || p.type === 'month' || p.type === 'year') {
        out[p.type] = parseInt(String(p.value).replace(/[^\d]/g, ''), 10);
      }
    });
    if (!out.day || !out.month || !out.year) return null;
    return { d: out.day, m: out.month, y: out.year };
  }

  var yearFmt = new Intl.NumberFormat('ar-EG', { useGrouping: false });
  function nYear(v) { return yearFmt.format(Number(v) || 0); }

  function hijriText(date) {
    var h = hijriParts(date);
    if (!h) return '';
    return n(h.d) + ' ' + HIJRI_MONTHS[h.m - 1] + ' ' + nYear(h.y) + 'هـ';
  }

  var ramadanMemo = null;
  // عدّاد رمضان محسوب من التقويم الهجري نفسه (لا تاريخ ثابت).
  function ramadanInfo() {
    var key = todayISO();
    if (ramadanMemo && ramadanMemo.key === key) return ramadanMemo.val;
    var now = new Date();
    var base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var h = hijriParts(base);
    var val = null;
    if (h) {
      if (h.m === 9) {
        val = { inRamadan: true, year: h.y, day: h.d };
      } else {
        for (var i = 1; i <= 400; i++) {
          var day = addDays(base, i);
          var x = hijriParts(day);
          if (x && x.m === 9 && x.d === 1) {
            val = { inRamadan: false, year: x.y, days: daysBetween(base, day) };
            break;
          }
        }
      }
    }
    ramadanMemo = { key: key, val: val };
    return val;
  }

  /* ------------------------------ 3.6) الوضع الليلي ------------------------ */

  var THEME_KEY = 'mihrab_theme_v1';

  function storedTheme() {
    var t = null;
    try { t = localStorage.getItem(THEME_KEY); } catch (e) { t = null; }
    return (t === 'dark' || t === 'light') ? t : null;
  }

  function applyTheme(t) {
    var dark = t === 'dark';
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#10130f' : '#1f6b57');
    var btn = $('#themeBtn');
    if (btn) {
      btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
      btn.setAttribute('aria-label', dark ? 'الوضع النهاري' : 'الوضع الليلي');
      btn.innerHTML = dark ? ICONS.sun : ICONS.moon;
    }
  }

  function initTheme() {
    var t = storedTheme();
    if (!t) t = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    applyTheme(t);
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () { if (!storedTheme()) applyTheme(mq.matches ? 'dark' : 'light'); };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  }

  function toggleTheme() {
    var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* تجاهل */ }
    applyTheme(next);
  }

  /* --------------------------- 3.7) مواقيت الصلاة -------------------------- */

  var PLACE_KEY = 'mihrab_place_v1';
  var NOTIF_KEY = 'mihrab_notif_v1';
  var NOTIFIED_KEY = 'mihrab_notified_v1';

  // مدينة بديلة عند رفض تحديد الموقع (مصر أولًا ثم مدن عربية وأخرى).
  var CITIES = [
    ['القاهرة', 30.0444, 31.2357], ['الجيزة', 30.0131, 31.2089], ['الإسكندرية', 31.2001, 29.9187],
    ['طنطا', 30.7865, 31.0004], ['المنصورة', 31.0409, 31.3785], ['الزقازيق', 30.5877, 31.5020],
    ['دمنهور', 31.0341, 30.4682], ['كفر الشيخ', 31.1107, 30.9388], ['بورسعيد', 31.2653, 32.3019],
    ['الإسماعيلية', 30.5965, 32.2715], ['السويس', 29.9668, 32.5498], ['الفيوم', 29.3084, 30.8428],
    ['بني سويف', 29.0661, 31.0994], ['المنيا', 28.1099, 30.7503], ['أسيوط', 27.1809, 31.1837],
    ['سوهاج', 26.5591, 31.6957], ['قنا', 26.1551, 32.7160], ['الأقصر', 25.6872, 32.6396],
    ['أسوان', 24.0889, 32.8998], ['الغردقة', 27.2579, 33.8116], ['شرم الشيخ', 27.9158, 34.3300],
    ['مرسى مطروح', 31.3543, 27.2373], ['مكة المكرمة', 21.4225, 39.8262], ['المدينة المنورة', 24.4672, 39.6111],
    ['الرياض', 24.7136, 46.6753], ['جدة', 21.4858, 39.1925], ['دبي', 25.2048, 55.2708],
    ['الدوحة', 25.2854, 51.5310], ['الكويت', 29.3759, 47.9774], ['المنامة', 26.2285, 50.5860],
    ['مسقط', 23.5880, 58.3829], ['عمّان', 31.9454, 35.9284], ['بيروت', 33.8938, 35.5018],
    ['دمشق', 33.5138, 36.2765], ['بغداد', 33.3152, 44.3661], ['الخرطوم', 15.5007, 32.5599],
    ['تونس', 36.8065, 10.1815], ['الجزائر', 36.7538, 3.0588], ['الرباط', 34.0209, -6.8416],
    ['إستانبول', 41.0082, 28.9784], ['لندن', 51.5074, -0.1278], ['برلين', 52.5200, 13.4050],
    ['باريس', 48.8566, 2.3522], ['نيويورك', 40.7128, -74.0060], ['تورونتو', 43.6532, -79.3832]
  ];

  var PRAYER_NAMES = [['fajr', 'الفجر'], ['sunrise', 'الشروق'], ['dhuhr', 'الظهر'],
    ['asr', 'العصر'], ['maghrib', 'المغرب'], ['isha', 'العشاء']];

  function placeInfo() {
    var p = readJSON(PLACE_KEY);
    if (!p || typeof p.lat !== 'number' || typeof p.lng !== 'number') return null;
    return p;
  }

  function setPlaceInfo(p) { writeJSON(PLACE_KEY, p); }

  function dtr(d) { return d * Math.PI / 180; }
  function rtd(r) { return r * 180 / Math.PI; }
  function dsin(d) { return Math.sin(dtr(d)); }
  function dcos(d) { return Math.cos(dtr(d)); }
  function dtan(d) { return Math.tan(dtr(d)); }
  function darcsin(x) { return rtd(Math.asin(x)); }
  function darccos(x) { return rtd(Math.acos(x)); }
  function darctan2(y, x) { return rtd(Math.atan2(y, x)); }
  function darccot(x) { return rtd(Math.atan(1 / x)); }
  function fixNum(a, b) { a = a - b * Math.floor(a / b); return a < 0 ? a + b : a; }
  function fixAngle(a) { return fixNum(a, 360); }
  function fixHour(a) { return fixNum(a, 24); }

  function julianDay(y, m, d) {
    if (m <= 2) { y -= 1; m += 12; }
    var A = Math.floor(y / 100);
    var B = 2 - A + Math.floor(A / 4);
    return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
  }

  function sunPosition(jd) {
    var D = jd - 2451545.0;
    var g = fixAngle(357.529 + 0.98560028 * D);
    var q = fixAngle(280.459 + 0.98564736 * D);
    var L = fixAngle(q + 1.915 * dsin(g) + 0.020 * dsin(2 * g));
    var e = 23.439 - 0.00000036 * D;
    var RA = fixHour(darctan2(dcos(e) * dsin(L), dcos(L)) / 15);
    return { decl: darcsin(dsin(e) * dsin(L)), eqt: q / 15 - RA };
  }

  // طريقة الهيئة المصرية العامة للمساحة: الفجر ١٩.٥°، العشاء ١٧.٥°، العصر قياسي (الشافعي).
  function prayerTimes(date, lat, lng) {
    var tz = -date.getTimezoneOffset() / 60;
    var jd = julianDay(date.getFullYear(), date.getMonth() + 1, date.getDate()) - lng / (15 * 24);
    var sp = sunPosition(jd);
    var dhuhr = fixHour(12 + tz - lng / 15 - sp.eqt);
    function angleTime(angle, before) {
      var c = (-dsin(angle) - dsin(sp.decl) * dsin(lat)) / (dcos(sp.decl) * dcos(lat));
      if (c > 1 || c < -1) return null;
      var h = darccos(c) / 15;
      return before ? dhuhr - h : dhuhr + h;
    }
    var asrAngle = -darccot(1 + dtan(Math.abs(lat - sp.decl)));
    var raw = {
      fajr: angleTime(19.5, true),
      sunrise: angleTime(0.833, true),
      dhuhr: dhuhr,
      asr: angleTime(asrAngle, false),
      maghrib: angleTime(0.833, false),
      isha: angleTime(17.5, false)
    };
    var base = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    var out = {};
    Object.keys(raw).forEach(function (k) {
      out[k] = raw[k] == null ? null : new Date(base.getTime() + Math.round(raw[k] * 60) * 60000);
    });
    return out;
  }

  function nextPrayer() {
    var p = placeInfo();
    if (!p) return null;
    var now = new Date();
    var t = prayerTimes(now, p.lat, p.lng);
    for (var i = 0; i < PRAYER_NAMES.length; i++) {
      var k = PRAYER_NAMES[i][0];
      if (k === 'sunrise') continue;
      if (t[k] && t[k] > now) return { key: k, label: PRAYER_NAMES[i][1], t: t[k] };
    }
    var tm = prayerTimes(addDays(now, 1), p.lat, p.lng);
    if (!tm.fajr) return null;
    return { key: 'fajr', label: 'الفجر', t: tm.fajr, tomorrow: true };
  }

  var timeFmt = new Intl.DateTimeFormat('ar-EG', { hour: 'numeric', minute: '2-digit' });
  function fmtTime(d) { return timeFmt.format(d); }

  function untilText(t) {
    var mins = Math.round((t - new Date()) / 60000);
    if (mins <= 0) return 'الآن';
    if (mins < 60) return 'بعد ' + arNum(mins, AR.mins);
    var h = Math.floor(mins / 60), m = mins % 60;
    return 'بعد ' + arNum(h, AR.hours) + (m ? ' و' + arNum(m, AR.mins) : '');
  }

  function notifSupported() { return typeof window.Notification !== 'undefined'; }
  function notifState() {
    if (!notifSupported()) return 'unsupported';
    return window.Notification.permission;
  }
  function notifSnoozed() {
    var v = readJSON(NOTIF_KEY);
    return !!(v && v.later && (Date.now() - v.later) < 3 * 86400000);
  }

  function notifyNow(title, body) {
    if (notifState() !== 'granted') return;
    try { new window.Notification(title, { body: body, lang: 'ar', dir: 'rtl', tag: 'mihrab' }); } catch (e) { /* تجاهل */ }
  }

  var notified = {};
  function prayerWatch() {
    var p = placeInfo();
    if (!p) return;
    var now = new Date();
    var t = prayerTimes(now, p.lat, p.lng);
    PRAYER_NAMES.forEach(function (pn) {
      if (pn[0] === 'sunrise') return;
      var at = t[pn[0]];
      if (!at) return;
      var diff = now - at;
      var id = iso(now) + '-' + pn[0];
      if (diff >= 0 && diff < 65000 && !notified[id]) {
        notified[id] = 1;
        onPrayerTime(pn[1]);
      }
    });
    var pill = $('#prayerPill');
    var np = nextPrayer();
    if (pill) {
      if (np) pill.textContent = np.label + ' ' + fmtTime(np.t);
      else pill.textContent = '';
    }
  }

  function onPrayerTime(name) {
    toast('حان وقت ' + name + ' — اقرأ وردك الصغير بعد الصلاة');
    notifyNow('مِحراب الحديث — ' + name, 'حان وقت ' + name + '. اقرأ وردك الصغير من المصحف والأحاديث.');
  }

  /* ------------------------------ 3.8) الختمات ----------------------------- */

  var KH_TOTAL = 604;
  var KH_KEY = 'mihrab_khatma_v1';
  var KH = { row: null, chain: Promise.resolve() };

  function khBlank() {
    return { pages: [], khatmas: 0, wird_days: 0, adhkar_days: 0, last_wird: '', last_adhkar: '' };
  }

  function khLocal() {
    var x = readJSON(KH_KEY);
    if (!x || x.u !== deviceUser()) return null;
    var out = khBlank();
    Object.keys(out).forEach(function (k) { if (x[k] != null) out[k] = x[k]; });
    if (!Array.isArray(out.pages)) out.pages = [];
    out.pages = out.pages.map(Number).filter(function (p) { return p >= 1 && p <= KH_TOTAL; });
    return out;
  }

  function khLocalSave(row) {
    var copy = {};
    Object.keys(row).forEach(function (k) { copy[k] = row[k]; });
    copy.u = deviceUser();
    writeJSON(KH_KEY, copy);
  }

  function khLoad(force) {
    if (!force && KH.row) return Promise.resolve(KH.row);
    if (DEMO || !Store.user) {
      KH.row = khLocal() || khBlank();
      return Promise.resolve(KH.row);
    }
    return Store.progress().then(function (row) {
      KH.row = row || khBlank();
      if (!Array.isArray(KH.row.pages)) KH.row.pages = [];
      khLocalSave(KH.row);
      return KH.row;
    }).catch(function (e) {
      console.warn('تعذّر تحميل الختمات', e);
      KH.row = KH.row || khLocal() || khBlank();
      return KH.row;
    });
  }

  function khSave(mut) {
    var row = KH.row || khBlank();
    if (mut) mut(row);
    KH.row = row;
    khLocalSave(row);
    if (!DEMO && Store.user) {
      var copy = JSON.parse(JSON.stringify(row));
      KH.chain = KH.chain.then(function () {
        return Store.saveProgress(copy).catch(function (e) { console.warn('تعذّر حفظ الختمات', e); });
      });
    }
    return row;
  }

  function khAddPage(page) {
    var row = KH.row || khBlank();
    if (!page || page < 1 || page > KH_TOTAL) return;
    if (row.pages.indexOf(page) !== -1) return;
    row.pages.push(page);
    var done = row.pages.length >= KH_TOTAL;
    if (done) { row.khatmas += 1; row.pages = []; }
    khSave();
    if (done) {
      toast('ختمة جديدة! تقبل الله');
      notifyNow('ختمة جديدة', 'أتممت ختمة كاملة من المصحف. تقبل الله.');
    }
    refreshKhatma();
  }

  function khMilestones() {
    var row = Ledger.row;
    if (!row) return;
    var t = todayISO();
    var tg = wirdTarget();
    var k = KH.row;
    if (!k) return;
    var changed = false;
    if (row.date === t) {
      var met = (tg.p === 0 || (Number(row.p) || 0) >= tg.p) && (tg.h === 0 || (Number(row.h) || 0) >= tg.h);
      if (met && k.last_wird !== t) { k.wird_days += 1; k.last_wird = t; changed = true; }
      if (row.m && row.e && k.last_adhkar !== t) { k.adhkar_days += 1; k.last_adhkar = t; changed = true; }
    }
    if (changed) {
      khSave();
      refreshKhatma();
    }
  }

  /* --------------------------- 3.9) الموضع والعلامة ------------------------ */

  var POS_KEY = 'mihrab_pos_v1';
  var BM_KEY = 'mihrab_bookmark_v1';

  function readJSON(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* المتصفح يمنع التخزين */ }
  }

  function posState() { return readJSON(POS_KEY) || {}; }
  function savePos(patch) {
    var p = posState();
    Object.keys(patch).forEach(function (k) { p[k] = patch[k]; });
    p.t = Date.now();
    writeJSON(POS_KEY, p);
  }
  function bookmarkInfo() { return readJSON(BM_KEY); }
  function setBookmarkInfo(b) { writeJSON(BM_KEY, b); }

  /* ------------------------------- 3) التواريخ ------------------------------- */

  function pad(x) { return (x < 10 ? '0' : '') + x; }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseISO(s) {
    var p = String(s).split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }
  function addDays(d, k) {
    var x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() + k);
    return x;
  }
  function todayISO() { return iso(new Date()); }
  function daysBetween(a, b) { return Math.round((b - a) / 86400000); }

  // الأسبوع يبدأ السبت وينتهي الجمعة (المعتاد في مصر).
  function startOfWeek(d) {
    var x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var diff = (x.getDay() + 1) % 7; // السبت = 0، الأحد = 1، ... الجمعة = 6
    return addDays(x, -diff);
  }
  function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
  function startOfYear(d) { return new Date(d.getFullYear(), 0, 1); }

  var dateFmt = new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' });
  var shortFmt = new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long' });
  function fmtDate(d) { return dateFmt.format(d); }
  function fmtShort(d) { return shortFmt.format(d); }

  /* ------------------------------- 4) النقاط -------------------------------- */

  function scoreOf(row) {
    if (!row) return 0;
    return (Number(row.h) || 0) * PTS.hadith
      + (Number(row.p) || 0) * PTS.page
      + (row.m ? PTS.morning : 0)
      + (row.e ? PTS.evening : 0);
  }
  function hasActivity(row) { return scoreOf(row) > 0; }

  function sumRows(rows) {
    var out = { points: 0, hadiths: 0, pages: 0, morning: 0, evening: 0, days: 0 };
    rows.forEach(function (r) {
      out.points += scoreOf(r);
      out.hadiths += Number(r.h) || 0;
      out.pages += Number(r.p) || 0;
      out.morning += r.m ? 1 : 0;
      out.evening += r.e ? 1 : 0;
      if (hasActivity(r)) out.days += 1;
    });
    return out;
  }

  // سلسلة الأيام: أيام متتالية فيها نشاط، تنتهي اليوم أو أمس.
  function streakOf(rows) {
    var map = {};
    rows.forEach(function (r) { if (hasActivity(r)) map[r.date] = true; });
    var cursor = new Date();
    if (!map[iso(cursor)]) {
      cursor = addDays(cursor, -1);
      if (!map[iso(cursor)]) return 0;
    }
    var count = 0;
    while (map[iso(cursor)]) { count += 1; cursor = addDays(cursor, -1); }
    return count;
  }

  function rowsInRange(rows, from, to) {
    return rows.filter(function (r) {
      var d = parseISO(r.date);
      return d >= from && d <= to;
    });
  }

  /* ------------------------------- 5) بيانات الأحاديث ----------------------- */

  var DATA = {
    byCol: {},
    items: [],
    loaded: {},
    pending: {},
    totalShards: 0,
    loadedShards: 0
  };

  function collections() { return window.HADITH_COLLECTIONS || []; }

  function colName(id) {
    var c = collections().filter(function (x) { return x.id === id; })[0];
    return c ? c.name : id;
  }

  function colOrder(id) {
    var c = collections().filter(function (x) { return x.id === id; })[0];
    return c ? (c.order || 99) : 99;
  }

  function byBook(a, b) { return a.o - b.o || a.num - b.num; }

  function absorb(key) {
    var pack = window.HD && window.HD[key];
    if (!pack || DATA.loaded[key]) return;
    DATA.loaded[key] = true;
    DATA.loadedShards += 1;
    var ord = colOrder(pack.c);
    var arr = DATA.byCol[pack.c] || (DATA.byCol[pack.c] = []);
    pack.items.forEach(function (it) {
      var item = { c: pack.c, num: it[0], text: it[1], o: ord };
      arr.push(item);
      DATA.items.push(item);
    });
    // ترتيب ثابت: الكتب بترتيبها المعتاد ثم رقم الحديث، مهما كان ترتيب وصول الأجزاء.
    arr.sort(byBook);
    DATA.items.sort(byBook);
  }

  function loadShard(cid, idx) {
    var key = cid + '-' + idx;
    if (DATA.loaded[key]) return Promise.resolve();
    if (DATA.pending[key]) return DATA.pending[key];
    DATA.pending[key] = new Promise(function (resolve) {
      if (window.PREVIEW_BOOKS) { absorb(key); resolve(); return; }
      var s = document.createElement('script');
      s.src = 'data/' + key + '.js';
      s.async = true;
      s.onload = function () { absorb(key); resolve(); };
      s.onerror = function () { DATA.loaded[key] = true; DATA.loadedShards += 1; resolve(); }; // لا نُعطّل الموقع إن فشل ملف واحد
      document.head.appendChild(s);
    });
    return DATA.pending[key];
  }

  function loadCollection(cid) {
    var col = collections().filter(function (x) { return x.id === cid; })[0];
    if (!col) return Promise.resolve();
    var jobs = [];
    for (var i = 0; i < col.shards; i++) jobs.push(loadShard(cid, i));
    return Promise.all(jobs);
  }

  var allPromise = null;
  function loadAll() {
    if (allPromise) return allPromise;
    var queue = [];
    collections().forEach(function (c) {
      for (var i = 0; i < c.shards; i++) queue.push([c.id, i]);
    });
    allPromise = (function next(i) {
      if (i >= queue.length) return Promise.resolve();
      return loadShard(queue[i][0], queue[i][1]).then(function () { return next(i + 1); });
    })(0);
    return allPromise;
  }

  function dataProgress() {
    if (!DATA.totalShards) return 1;
    return Math.min(1, DATA.loadedShards / DATA.totalShards);
  }

  // تطبيع النص العربي للبحث: بلا تشكيل، وتوحيد الألف والياء والتاء المربوطة.
  function normAr(s) {
    return String(s)
      .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
      .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/\u0624/g, '\u0648')
      .replace(/\u0626/g, '\u064A')
      .replace(/[^\u0621-\u064A\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matchAll(words) {
    var out = [];
    for (var i = 0; i < DATA.items.length; i++) {
      var it = DATA.items[i];
      if (!it._q) it._q = normAr(it.text);
      var ok = true;
      for (var w = 0; w < words.length; w++) {
        if (it._q.indexOf(words[w]) === -1) { ok = false; break; }
      }
      if (ok) { out.push(it); if (out.length >= 300) break; }
    }
    return out;
  }

  // تبسيط الكلمة للبحث التقريبي: نقص «ال» التعريف ولواحق شائعة.
  function stemWord(w) {
    var x = w.replace(/^ال/, '');
    x = x.replace(/(ات|ون|ين|ان|ها|هم|هن|كم|نا|ه)$/, '');
    return x.length >= 2 ? x : w;
  }

  var lastSearch = { q: null, loaded: -1, items: [], fuzzy: false };

  function searchItems(query) {
    if (lastSearch.q === query && lastSearch.loaded === DATA.loadedShards) return lastSearch;
    var words = normAr(query).split(' ').filter(Boolean);
    var res = { q: query, loaded: DATA.loadedShards, items: [], fuzzy: false };
    if (words.length) {
      var exact = matchAll(words);
      if (exact.length) {
        res.items = exact;
      } else {
        var stems = words.map(stemWord);
        if (stems.join(' ') !== words.join(' ')) {
          var loose = matchAll(stems);
          if (loose.length) { res.items = loose; res.fuzzy = true; }
        }
      }
    }
    lastSearch = res;
    return res;
  }

  /* ------------------------------- 6) التخزين ------------------------------- */
  /* وضعان: تجريبي (localStorage) وحقيقي (Supabase). نفس الواجهة في الحالتين. */

  var DEMO_KEY = 'mihrab_demo_v1';
  var demo = null;

  function lcg(seed) {
    var x = seed % 2147483647;
    if (x <= 0) x += 2147483646;
    return function () { x = (x * 16807) % 2147483647; return (x - 1) / 2147483646; };
  }

  var DEMO_NAMES = ['أحمد المصري', 'فاطمة الزهراء', 'يوسف عبد الرحمن', 'مريم حسن', 'خالد السيد',
    'سارة إبراهيم', 'عمر فاروق', 'نور الهدى', 'مصطفى كامل', 'هدى محمود', 'عبد الله الشافعي', 'رقية علي'];

  function demoSeed() {
    var rand = lcg(20261216);
    var today = new Date();
    var others = DEMO_NAMES.map(function (name, i) {
      var logs = {};
      var activity = 0.3 + rand() * 0.65;
      for (var back = 40; back >= 0; back--) {
        if (rand() > activity) continue;
        var d = addDays(today, -back);
        logs[iso(d)] = {
          h: Math.floor(rand() * 7) + (rand() > 0.75 ? 5 : 0),
          p: rand() > 0.45 ? Math.floor(rand() * 5) + 1 : 0,
          m: rand() > 0.3,
          e: rand() > 0.4
        };
      }
      return { id: 'demo-' + (i + 1), name: name, logs: logs };
    });
    var me = { id: 'demo-me', name: 'مستخدم تجريبي', logs: {} };
    for (var back2 = 6; back2 >= 1; back2--) {
      var d2 = addDays(today, -back2);
      me.logs[iso(d2)] = { h: 2 + (back2 % 4), p: back2 % 2 ? 2 : 0, m: true, e: back2 % 2 === 0 };
    }
    return { me: me, others: others, seeded: todayISO() };
  }

  function demoLoad() {
    try { demo = JSON.parse(localStorage.getItem(DEMO_KEY)); } catch (e) { demo = null; }
    var stale = true;
    if (demo && demo.me && demo.me.logs) {
      var keys = Object.keys(demo.me.logs).sort();
      var newest = keys.length ? keys[keys.length - 1] : null;
      stale = !newest || daysBetween(parseISO(newest), new Date()) > 3;
    }
    if (stale) { demo = demoSeed(); demoSave(); }
    return demo;
  }

  function demoSave() {
    try { localStorage.setItem(DEMO_KEY, JSON.stringify(demo)); } catch (e) { /* المتصفح يمنع التخزين */ }
  }

  function demoRowsFor(user, from) {
    var out = [];
    Object.keys(user.logs || {}).forEach(function (k) {
      if (from && k < from) return;
      var L = user.logs[k];
      out.push({ date: k, h: L.h || 0, p: L.p || 0, m: !!L.m, e: !!L.e });
    });
    return out.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  }

  function demoBoard(period) {
    var now = new Date();
    var start = period === 'week' ? startOfWeek(now)
      : period === 'month' ? startOfMonth(now) : startOfYear(now);
    var from = iso(start);
    var rows = [demo.me].concat(demo.others).map(function (u) {
      var s = sumRows(demoRowsFor(u, from));
      return {
        user_id: u.id, display_name: u.name, points: s.points,
        hadiths: s.hadiths, pages: s.pages,
        morning_days: s.morning, evening_days: s.evening, active_days: s.days
      };
    }).filter(function (r) { return r.points > 0; })
      .sort(function (a, b) { return b.points - a.points || a.display_name.localeCompare(b.display_name, 'ar'); });

    rows.forEach(function (r, i) {
      r.rank = i > 0 && rows[i - 1].points === r.points ? rows[i - 1].rank : i + 1;
    });
    return rows;
  }

  var Store = {
    mode: DEMO ? 'demo' : 'supabase',
    user: null,
    _sb: null,
    _session: null,

    sb: function () {
      var self = this;
      if (self._sb) return Promise.resolve(self._sb);
      return import(SUPABASE_JS).then(function (mod) {
        self._sb = mod.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' }
        });
        return self._sb;
      });
    },

    init: async function () {
      if (DEMO) {
        demoLoad();
        this.user = { id: demo.me.id, name: demo.me.name, email: '' };
        return;
      }
      try {
        var sb = await this.sb();
        var res = await sb.auth.getSession();
        if (res && res.data && res.data.session) await this.useSession(res.data.session);
        sb.auth.onAuthStateChange(function (evt, session) {
          setTimeout(function () {
            if (session) {
              Store.useSession(session).then(function () {
                if (evt === 'SIGNED_IN') { location.hash = '#/log'; }
                else render();
              });
            } else { Store.user = null; render(); }
          }, 0);
        });
      } catch (e) {
        console.warn('تعذّر الاتصال بقاعدة البيانات', e);
      }
    },

    useSession: async function (session) {
      this._session = session;
      var u = session.user;
      var name = (u.user_metadata && u.user_metadata.display_name) || String(u.email || '').split('@')[0];
      try {
        var r = await this._sb.from('profiles').select('display_name').eq('id', u.id).maybeSingle();
        if (r.data && r.data.display_name) {
          name = r.data.display_name;
        } else {
          var ins = await this._sb.from('profiles')
            .insert({ id: u.id, display_name: String(name).slice(0, 40) })
            .select('display_name').maybeSingle();
          if (ins.data && ins.data.display_name) name = ins.data.display_name;
        }
      } catch (e) { /* الملف الشخصي يُنشأ تلقائيًا عند التسجيل */ }
      this.user = { id: u.id, name: name, email: u.email || '' };
    },

    /* إنشاء حساب بالبريد وكلمة المرور. مع إيقاف تأكيد البريد في المشروع
       تُفتح الجلسة فورًا، فيدخل المستخدم بلا انتظار أي رسالة. */
    signUp: async function (email, password, name) {
      var clean = String(name || '').trim().slice(0, 40);
      if (DEMO) {
        demo.me.name = clean || demo.me.name;
        demoSave();
        this.user = { id: demo.me.id, name: demo.me.name, email: email || '' };
        return { demo: true };
      }
      var sb = await this.sb();
      var res = await sb.auth.signUp({
        email: email,
        password: password,
        options: { data: { display_name: clean } }
      });
      if (res.error) throw res.error;
      var session = res.data && res.data.session;
      if (!session) {
        var e1 = new Error('no_session');
        e1.code = 'no_session';
        throw e1;
      }
      await this.useSession(session);
      return { user: this.user };
    },

    /* الدخول بالبريد وكلمة المرور. */
    signInPassword: async function (email, password) {
      if (DEMO) {
        this.user = { id: demo.me.id, name: demo.me.name, email: email || '' };
        return { demo: true };
      }
      var sb = await this.sb();
      var res = await sb.auth.signInWithPassword({ email: email, password: password });
      if (res.error) throw res.error;
      if (!res.data || !res.data.session) {
        var e2 = new Error('no_session');
        e2.code = 'no_session';
        throw e2;
      }
      await this.useSession(res.data.session);
      return { user: this.user };
    },

    /* تعيين كلمة مرور لحساب قائم (لمن أنشأ حسابه قديمًا برابط البريد). */
    setPassword: async function (password) {
      if (DEMO) return;
      var res = await this._sb.auth.updateUser({ password: password });
      if (res.error) throw res.error;
    },

    /* بديل ثانوي: رابط دخول بالبريد. خادم البريد المجاني يسمح برسالتين في
       الساعة فقط، لذلك يبقى خيارًا احتياطيًا لا الطريق الأساسي. */
    sendMagicLink: async function (email, name) {
      if (DEMO) {
        demo.me.name = name || demo.me.name;
        demoSave();
        this.user = { id: demo.me.id, name: demo.me.name, email: email || '' };
        return { demo: true };
      }
      var sb = await this.sb();
      var redirect = location.origin + location.pathname;
      var res = await sb.auth.signInWithOtp({
        email: email,
        options: { emailRedirectTo: redirect, data: { display_name: String(name || '').slice(0, 40) } }
      });
      if (res.error) throw res.error;
      return { sent: true };
    },

    signOut: async function () {
      if (DEMO) { this.user = { id: demo.me.id, name: demo.me.name, email: '' }; return; }
      try { await this._sb.auth.signOut(); } catch (e) { /* تجاهل */ }
      this.user = null;
    },

    rename: async function (name) {
      var clean = String(name || '').trim().slice(0, 40);
      if (clean.length < 2) throw new Error('الاسم قصير جدًا');
      if (DEMO) {
        demo.me.name = clean;
        demoSave();
        this.user.name = clean;
        return;
      }
      var res = await this._sb.from('profiles').update({ display_name: clean }).eq('id', this.user.id);
      if (res.error) throw res.error;
      this.user.name = clean;
    },

    listMyLogs: async function (fromDate) {
      if (DEMO) return demoRowsFor(demo.me, fromDate);
      var res = await this._sb.from('daily_logs')
        .select('log_date,hadiths_read,quran_pages,morning_adhkar,evening_adhkar')
        .eq('user_id', this.user.id)
        .gte('log_date', fromDate)
        .order('log_date', { ascending: true });
      if (res.error) throw res.error;
      return (res.data || []).map(function (r) {
        return {
          date: r.log_date, h: r.hadiths_read || 0, p: r.quran_pages || 0,
          m: !!r.morning_adhkar, e: !!r.evening_adhkar
        };
      });
    },

    saveLog: async function (row) {
      var payload = {
        h: Math.max(0, Math.min(MAX_HADITH, Number(row.h) || 0)),
        p: Math.max(0, Math.min(MAX_PAGES, Number(row.p) || 0)),
        m: !!row.m,
        e: !!row.e
      };
      if (DEMO) {
        demo.me.logs[row.date] = payload;
        demoSave();
        return;
      }
      var res = await this._sb.from('daily_logs').upsert({
        user_id: this.user.id,
        log_date: row.date,
        hadiths_read: payload.h,
        quran_pages: payload.p,
        morning_adhkar: payload.m,
        evening_adhkar: payload.e,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id,log_date' });
      if (res.error) throw res.error;
    },

    progress: async function () {
      if (DEMO) return khLocal() || khBlank();
      var res = await this._sb.from('reading_progress')
        .select('pages,khatmas,wird_days,adhkar_days,last_wird,last_adhkar')
        .eq('user_id', this.user.id)
        .maybeSingle();
      if (res.error) throw res.error;
      return res.data || null;
    },

    saveProgress: async function (row) {
      if (DEMO) { khLocalSave(row); return; }
      var res = await this._sb.from('reading_progress').upsert({
        user_id: this.user.id,
        pages: row.pages || [],
        khatmas: Number(row.khatmas) || 0,
        wird_days: Number(row.wird_days) || 0,
        adhkar_days: Number(row.adhkar_days) || 0,
        last_wird: row.last_wird || null,
        last_adhkar: row.last_adhkar || null,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' });
      if (res.error) throw res.error;
    },

    leaderboard: async function (period) {
      if (DEMO) return demoBoard(period);
      var res = await this._sb.from('leaderboard').select('*')
        .eq('period', period)
        .order('points', { ascending: false })
        .order('display_name', { ascending: true })
        .limit(100);
      if (res.error) throw res.error;
      return res.data || [];
    }
  };

  /* ------------------------------- 7) ذاكرة الصفحة -------------------------- */

  var S = {
    route: 'browse',
    routeArg: '',
    routeArg2: '',
    q: '',
    quranQ: '',
    collection: 'all',
    shown: PAGE_SIZE,
    logDate: todayISO(),
    period: 'day',
    board: null,
    boardLoading: false,
    placeEdit: false,
    mushafSurah: null,
    mushafPage: null,
    restorePage: null,
    logs: null,
    logsFrom: null,
    authTab: 'up',
    authDraft: { name: '', email: '' }
  };

  var logsCache = { rows: null, from: null };

  async function myLogs(force) {
    var from = iso(startOfYear(new Date()));
    if (!force && logsCache.rows && logsCache.from === from) return logsCache.rows;
    var rows = await Store.listMyLogs(from);
    logsCache = { rows: rows, from: from };
    return rows;
  }

  function invalidateLogs() { logsCache = { rows: null, from: null }; }

  /* ------------------------------- 8) الهيكل العام -------------------------- */

  var ICONS = {
    book: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v14H6.5A2.5 2.5 0 0 0 4 19.5z"/><path d="M19 17v4H6.5A2.5 2.5 0 0 1 4 18.5"/></svg>',
    pen: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L20 8l-4-4L4 16z"/><path d="M14 6l4 4"/></svg>',
    user: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>',
    cup: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 5H5.5a2.5 2.5 0 0 0 2.5 4"/><path d="M16 5h2.5a2.5 2.5 0 0 1-2.5 4"/><path d="M12 13v4"/><path d="M8.5 20h7"/></svg>',
    quran: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6.4C10.6 4.9 8.7 4.3 6 4.3H4v13.2h2c2.7 0 4.6.6 6 2.1 1.4-1.5 3.3-2.1 6-2.1h2V4.3h-2c-2.7 0-4.6.6-6 2.1z"/><path d="M12 6.4v13.2"/></svg>',
    sun: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/></svg>',
    moon: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a7.5 7.5 0 1 0 10.5 10.5z"/></svg>',
    pin: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s6.5-6.2 6.5-11a6.5 6.5 0 1 0-13 0C5.5 14.8 12 21 12 21z"/><circle cx="12" cy="10" r="2.4"/></svg>',
    bookmark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h12v17l-6-4.2-6 4.2z"/></svg>',
    beads: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="4.4" r="1.7"/><circle cx="6.6" cy="7.2" r="1.7"/><circle cx="17.4" cy="7.2" r="1.7"/><circle cx="4.4" cy="12.6" r="1.7"/><circle cx="19.6" cy="12.6" r="1.7"/><circle cx="6.6" cy="18" r="1.7"/><circle cx="17.4" cy="18" r="1.7"/><circle cx="12" cy="20.4" r="1.7"/></svg>'
  };

  var TABS = [
    { id: 'browse', label: 'الأحاديث', icon: 'book' },
    { id: 'quran', label: 'المصحف', icon: 'quran' },
    { id: 'adhkar', label: 'الأذكار', icon: 'beads' },
    { id: 'log', label: 'سجلّي', icon: 'pen' },
    { id: 'me', label: 'صفحتي', icon: 'user' },
    { id: 'leaderboard', label: 'المتصدرون', icon: 'cup' }
  ];

  function applyConfig() {
    var name = CFG.siteName || 'مِحراب الحديث';
    document.title = name;
    $('#brandName').textContent = name;
    var sub = $('#brandSub');
    if (CFG.siteTagline) { sub.textContent = CFG.siteTagline; sub.hidden = false; }
    else { sub.hidden = true; }
    $('#userChipName').textContent = Store.user ? Store.user.name : 'دخول';
    paintHeader();
  }

  function paintHeader() {
    var hp = $('#hijriPill');
    if (hp) hp.textContent = hijriText(new Date());

    var rp = $('#ramadanPill');
    if (rp) {
      var r = ramadanInfo();
      if (r && r.inRamadan) {
        rp.textContent = 'رمضان ' + nYear(r.year) + 'هـ • اليوم ' + n(r.day);
        rp.className = 'dpill dpill-gold';
      } else if (r) {
        rp.textContent = 'باقي ' + arNum(r.days, AR.days) + ' على رمضان ' + nYear(r.year) + 'هـ';
        rp.className = 'dpill';
      } else {
        rp.textContent = '';
      }
    }

    var pp = $('#prayerPill');
    if (pp) {
      var np = nextPrayer();
      pp.textContent = np ? (np.label + ' ' + fmtTime(np.t)) : '';
    }

    var btn = $('#themeBtn');
    if (btn) applyTheme(document.documentElement.getAttribute('data-theme') || 'light');
  }

  function renderTabs() {
    $('#tabbar').innerHTML = TABS.map(function (t) {
      var cur = S.route === t.id ? ' aria-current="page"' : '';
      return '<button class="tab" type="button" data-act="go" data-href="#/' + t.id + '"' + cur + '>' +
        '<span class="ic" aria-hidden="true">' + ICONS[t.icon] + '</span><span>' + t.label + '</span></button>';
    }).join('');
  }

  function demoBanner() {
    if (!DEMO) return '';
    return '<div class="banner"><span class="b-ic" aria-hidden="true">★</span>' +
      '<span>نسخة تجريبية: كل شيء يعمل، لكن البيانات وهمية ومحفوظة في هذا المتصفح فقط. ' +
      'لتشغيل الحسابات الحقيقية، اتبع خطوات ملف الإعداد المرفق مع المشروع.</span></div>';
  }

  function viewNeedAuth() {
    return '<div class="stack">' +
      '<div class="card center">' +
      '<div class="section-title">هذه الصفحة تحتاج حسابًا</div>' +
      '<p class="small muted" style="margin-top:6px">سجّل الدخول ببريدك لتحفظ وردك اليومي وتظهر في لوحة المتصدرين.</p>' +
      '<button class="btn btn-block" style="margin-top:16px" data-act="go" data-href="#/auth">تسجيل الدخول</button>' +
      '</div></div>';
  }


  /* --------------------- 8.5) بطاقة الصلاة والورد والختمات ------------------ */

  function cityOptions(sel) {
    return '<option value="">اختر مدينة…</option>' + CITIES.map(function (c) {
      var on = sel && sel.label === c[0] ? ' selected' : '';
      return '<option value="' + esc(c[0]) + '"' + on + '>' + esc(c[0]) + '</option>';
    }).join('');
  }

  function prayerSlotsHtml() {
    var p = placeInfo();
    if (!p) return '';
    var t = prayerTimes(new Date(), p.lat, p.lng);
    var np = nextPrayer();
    return PRAYER_NAMES.map(function (pn) {
      var at = t[pn[0]];
      if (!at) return '';
      var next = (np && np.key === pn[0] && !np.tomorrow) ? ' is-next' : '';
      return '<div class="prayer-slot' + next + '"><span class="ps-n">' + pn[1] + '</span>' +
        '<span class="ps-t">' + fmtTime(at) + '</span></div>';
    }).join('');
  }

  function prayerCardHtml() {
    var p = placeInfo();
    var np = p ? nextPrayer() : null;
    var tg = wirdTarget();
    var row = Ledger.row || { p: 0, h: 0 };
    var wp = Math.min(tg.p, Number(row.p) || 0);
    var wh = Math.min(tg.h, Number(row.h) || 0);
    var met = (tg.p === 0 || wp >= tg.p) && (tg.h === 0 || wh >= tg.h);
    var total = tg.p + tg.h;
    var pct = total > 0 ? Math.min(100, Math.round(((wp + wh) / total) * 100)) : 100;

    var html = '<div class="card prayer-card">';
    if (np) {
      html += '<div class="prayer-head">' +
        '<div><div class="section-title">الصلاة القادمة</div>' +
        '<div class="prayer-next"><b>' + np.label + '</b><span class="pl-name">' + fmtTime(np.t) + '</span>' +
        '<span class="pl-in">' + untilText(np.t) + '</span></div></div>' +
        '<button class="btn btn-quiet btn-sm" type="button" data-act="place-edit">' + ICONS.pin + ' ' + esc(p.label) + '</button>' +
        '</div>' +
        '<div class="prayer-list">' + prayerSlotsHtml() + '</div>';
    } else {
      html += '<div class="section-title">مواقيت الصلاة</div>' +
        '<p class="section-sub" style="margin-bottom:0">حدّد موقعك مرة واحدة لنعرض مواقيت الصلاة ونذكّرك بالورد. ' +
        'الحساب يجري على جهازك، ولا يُرسل موقعك إلى أي مكان.</p>';
    }

    if (!p || S.placeEdit) {
      html += '<div class="prayer-setup">' +
        '<button class="btn btn-sm" type="button" data-act="place-geo">' + ICONS.pin + ' استخدم موقعي</button>' +
        '<select class="input" id="citySel" aria-label="اختيار المدينة">' + cityOptions(p) + '</select>' +
        '</div>' +
        '<p class="hint">«استخدم موقعي» يعطي مواقيت أدق، أو اختر مدينتك من القائمة.</p>';
    }

    html += '<div class="wird-remind">' +
      '<div class="wird-line"><span>ورد اليوم</span><span><b>' + n(wp) + '</b> / ' + n(tg.p) + ' صفحة • <b>' +
      n(wh) + '</b> / ' + n(tg.h) + ' حديث</span></div>' +
      '<div class="wird-bar"><span style="width:' + pct + '%"></span></div>' +
      '<div class="row-between" style="margin-top:10px;gap:8px">' +
      '<span class="tiny muted" style="flex:1 1 auto">' + (met ? 'أتممت ورد اليوم ✓' : 'تذكير: اقرأ وردك الصغير الآن') + '</span>' +
      '<button class="btn btn-sm" type="button" data-act="go" data-href="#/quran">اقرأ وردك</button>' +
      '</div></div>';

    if (notifSupported() && notifState() === 'default' && !notifSnoozed()) {
      html += '<div class="notif-ask">' +
        '<div>فعّل تنبيهات المتصفح ليصلك تذكير الصلاة والورد حتى وأنت خارج الموقع.</div>' +
        '<div class="row"><button class="btn btn-sm" type="button" data-act="notif-ask">فعّل التنبيهات</button>' +
        '<button class="btn btn-quiet btn-sm" type="button" data-act="notif-later">لاحقًا</button></div>' +
        '</div>';
    } else if (notifState() === 'granted') {
      html += '<p class="hint">التنبيهات مفعّلة ✓ — يصلك تذكير عند كل صلاة ما دام المتصفح يسمح بها.</p>';
    } else if (notifState() === 'denied') {
      html += '<p class="hint">المتصفح رفض التنبيهات، لذا يظهر التذكير داخل الموقع فقط. يمكنك تغيير ذلك من إعدادات الموقع في المتصفح.</p>';
    }

    html += '</div>';
    return html;
  }

  function refreshPrayer() {
    var box = $('#prayerCard');
    if (box) box.innerHTML = prayerCardHtml();
    var pp = $('#prayerPill');
    var np = nextPrayer();
    if (pp) pp.textContent = np ? (np.label + ' ' + fmtTime(np.t)) : '';
  }

  function scoreTableHtml() {
    return '<table class="score-table">' +
      '<tr><th>العمل</th><th>النقاط</th></tr>' +
      '<tr><td>كل حديث تقرأه</td><td>' + n(PTS.hadith) + '</td></tr>' +
      '<tr><td>كل صفحة قرآن</td><td>' + n(PTS.page) + '</td></tr>' +
      '<tr><td>أذكار الصباح (لكل يوم)</td><td>' + n(PTS.morning) + '</td></tr>' +
      '<tr><td>أذكار المساء (لكل يوم)</td><td>' + n(PTS.evening) + '</td></tr>' +
      '</table>';
  }

  function khatmaRowHtml(title, value, unit, sub, pct) {
    return '<div class="khatma-row">' +
      '<div class="khatma-top"><span class="khatma-k">' + title + '</span>' +
      '<span class="khatma-v">' + value + ' <small>' + unit + '</small></span></div>' +
      '<div class="wird-bar"><span style="width:' + pct + '%"></span></div>' +
      '<div class="khatma-sub">' + sub + '</div></div>';
  }

  function khatmaCardHtml() {
    var k = KH.row || khBlank();
    var pages = (k.pages || []).length;
    var khatmas = Number(k.khatmas) || 0;
    var wd = Number(k.wird_days) || 0;
    var ad = Number(k.adhkar_days) || 0;
    return '<div class="card" id="khatmaCard">' +
      '<div class="section-title">ختمات</div>' +
      '<p class="section-sub">ثلاثة عدّادات من قراءتك الفعلية، محفوظة في حسابك.</p>' +
      khatmaRowHtml('ختمات القرآن', n(khatmas), 'ختمة',
        'صفحات الختمة الحالية: ' + n(pages) + ' / ' + n(KH_TOTAL),
        Math.round((pages / KH_TOTAL) * 100)) +
      khatmaRowHtml('أيام الورد', n(wd), 'يوم',
        'باقي ' + n(30 - (wd % 30)) + ' يومًا على ٣٠ يومًا', Math.round(((wd % 30) / 30) * 100)) +
      khatmaRowHtml('أيام الأذكار', n(ad), 'يوم',
        'يوم اكتمل فيه الصباح والمساء — باقي ' + n(30 - (ad % 30)) + ' يومًا على ٣٠ يومًا',
        Math.round(((ad % 30) / 30) * 100)) +
      '</div>';
  }

  function refreshKhatma() {
    var el = $('#khatmaCard');
    if (!el || !el.parentNode) return;
    var wrap = document.createElement('div');
    wrap.innerHTML = khatmaCardHtml();
    el.parentNode.replaceChild(wrap.firstChild, el);
  }

  /* ------------------------------- 9) صفحة الأحاديث ------------------------- */

  function hadithCard(it) {
    var key = it.c + ':' + it.num;
    return '<article class="card hadith-card" data-hadith-key="' + esc(key) + '">' +
      '<div class="hadith-head">' +
      '<span class="badge">' + esc(colName(it.c)) + '</span>' +
      '<span class="hadith-num">الحديث ' + n(it.num) + '</span>' +
      '</div>' +
      '<p class="hadith-text">' + esc(it.text) + '</p>' +
      '<div class="hadith-foot"><span class="hadith-state tiny muted">يُحتسب تلقائيًا عند قراءته</span></div>' +
      '</article>';
  }

  function viewBrowse() {
    var chips = [{ id: 'all', name: 'كل المجموعات' }].concat(collections().map(function (c) {
      return { id: c.id, name: c.name };
    }));
    var chipsHtml = chips.map(function (c) {
      var on = S.collection === c.id ? ' aria-pressed="true"' : ' aria-pressed="false"';
      return '<button class="chip" type="button" data-act="collection" data-id="' + c.id + '"' + on + '>' + esc(c.name) + '</button>';
    }).join('');

    return '<div class="stack">' +
      demoBanner() +
      '<div id="prayerCard">' + prayerCardHtml() + '</div>' +
      '<div class="search-wrap">' +
      '<span class="search-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M16.2 16.2 20 20"/></svg></span>' +
      '<input class="input input-search" id="q" type="search" autocomplete="off" ' +
      'placeholder="ابحث في نص الأحاديث…" aria-label="بحث في الأحاديث" value="' + esc(S.q) + '">' +
      '</div>' +
      '<div class="chips" id="chips">' + chipsHtml + '</div>' +
      '<div id="browseStatus" class="tiny muted"></div>' +
      '<div id="browseList"></div>' +
      '<div id="browseMore"></div>' +
      '<p class="tiny muted center" style="margin-top:18px">نصوص الأحاديث من مجموعة بيانات مفتوحة برخصة حرة. راجع أصل الحديث في مصدره عند الحاجة.</p>' +
      '</div>';
  }

  function allLoaded() { return DATA.totalShards > 0 && DATA.loadedShards >= DATA.totalShards; }

  function browseItems() {
    if (S.collection === 'all') return DATA.items;
    return DATA.byCol[S.collection] || [];
  }

  var browseBusy = false;

  function paintBrowse() {
    var listEl = $('#browseList');
    if (!listEl) return;
    var q = S.q.trim();
    var searching = q.length >= 2;

    if (searching && !allLoaded() && !browseBusy) {
      browseBusy = true;
      loadAll().then(function () { browseBusy = false; paintBrowse(); });
    }

    var res = searching ? searchItems(q) : null;
    var items = searching ? res.items : browseItems();
    var slice = items.slice(0, S.shown);
    var status = $('#browseStatus');
    var more = $('#browseMore');

    if (searching) {
      status.innerHTML = 'عدد النتائج: <b>' + n(items.length) + '</b>' +
        (res.fuzzy ? ' &nbsp;•&nbsp; بحث تقريبي (أقرب الصيغ لكلمة البحث)' : '') +
        (allLoaded() ? '' : ' &nbsp;•&nbsp; جارٍ البحث في بقية الأحاديث… ' + Math.round(dataProgress() * 100) + '٪');
    } else if (S.collection === 'all') {
      status.innerHTML = 'إجمالي الأحاديث المتاحة: <b>' + n(collections().reduce(function (a, c) { return a + c.count; }, 0)) + '</b>' +
        (allLoaded() ? '' : ' &nbsp;•&nbsp; جارٍ التحميل… ' + Math.round(dataProgress() * 100) + '٪');
    } else {
      var col = collections().filter(function (c) { return c.id === S.collection; })[0];
      status.innerHTML = col ? (esc(col.author) + ' &nbsp;•&nbsp; ' + n(col.count) + ' حديثًا') : '';
    }

    if (!slice.length) {
      listEl.innerHTML = '<div class="card empty"><span class="em-ic" aria-hidden="true">۞</span>' +
        (searching ? (allLoaded() ? 'لا توجد أحاديث مطابقة. جرّب كلمة أخرى.' : 'جارٍ البحث…') : 'جارٍ تحميل الأحاديث…') +
        '</div>';
      more.innerHTML = '';
      return;
    }

    listEl.innerHTML = slice.map(hadithCard).join('');
    watchHadiths();

    if (items.length > S.shown) {
      more.innerHTML = '<button class="btn btn-ghost btn-block loadmore" data-act="load-more">تحميل المزيد</button>';
    } else if (!searching && !allLoaded()) {
      more.innerHTML = '<button class="btn btn-ghost btn-block loadmore" data-act="load-more">تحميل المزيد</button>';
    } else {
      more.innerHTML = '';
    }
  }

  function mountBrowse() {
    var input = $('#q');
    if (input) {
      input.addEventListener('input', function () {
        S.q = input.value;
        S.shown = PAGE_SIZE;
        paintBrowse();
      });
    }
    paintBrowse();
  }

  /* ------------------------------- 10) صفحة السجل --------------------------- */

  function dateOptions() {
    var out = [];
    for (var i = 0; i < 14; i++) {
      var d = addDays(new Date(), -i);
      var label = i === 0 ? 'اليوم — ' + fmtDate(d) : (i === 1 ? 'أمس — ' + fmtDate(d) : fmtDate(d));
      out.push({ v: iso(d), label: label });
    }
    return out;
  }

  function viewLog() {
    return '<div class="stack" id="logRoot">' +
      '<div class="card"><div class="section-title">سجلّي</div>' +
      '<p class="section-sub">العدّ تلقائي بالكامل: حديث يبقى أمامك ثانيتين، أو صفحة مصحف تمرّ عليها، أو مجموعة أذكار تُتمّها. لا يوجد إدخال يدوي ولا أزرار زيادة.</p>' +
      '<div id="logForm"><div class="skeleton" style="height:160px;margin-top:10px"></div></div></div>' +
      '<div class="card"><div class="section-title">كيف تُحسب النقاط؟</div>' + scoreTableHtml() +
      '<p class="hint">تُجمع نقاطك لكل فترة على حدة، والأسبوع يبدأ السبت وينتهي الجمعة.</p></div>' +
      '<div id="logWeek"></div>' +
      '</div>';
  }

  function paintLog(rows) {
    var formEl = $('#logForm');
    if (!formEl) return;
    var byDate = {};
    rows.forEach(function (r) { byDate[r.date] = r; });
    var cur = byDate[S.logDate] || { date: S.logDate, h: 0, p: 0, m: false, e: false };

    var opts = dateOptions().map(function (o) {
      return '<option value="' + o.v + '"' + (o.v === S.logDate ? ' selected' : '') + '>' + esc(o.label) + '</option>';
    }).join('');

    formEl.innerHTML =
      '<label class="field"><span class="field-label">اليوم</span>' +
      '<select class="input" id="logDate" aria-label="اختيار اليوم">' + opts + '</select></label>' +
      '<div class="log-item" style="margin-top:8px">' +
      '<div class="lbl">أحاديث قرأتها <small>كل حديث = ' + n(PTS.hadith) + ' نقاط</small></div>' +
      '<b>' + n(cur.h) + '</b></div>' +
      '<div class="log-item">' +
      '<div class="lbl">صفحات القرآن <small>كل صفحة = ' + n(PTS.page) + ' نقاط</small></div>' +
      '<b>' + n(cur.p) + '</b></div>' +
      '<div class="log-item">' +
      '<div class="lbl">أذكار الصباح <small>' + n(PTS.morning) + ' نقطة</small></div>' +
      '<b>' + (cur.m ? '✓ تم' : '—') + '</b></div>' +
      '<div class="log-item">' +
      '<div class="lbl">أذكار المساء <small>' + n(PTS.evening) + ' نقطة</small></div>' +
      '<b>' + (cur.e ? '✓ تم' : '—') + '</b></div>' +
      '<div class="row-between" style="margin-top:16px">' +
      '<span class="points-pill">نقاط اليوم <b id="dayPoints">' + n(scoreOf(cur)) + '</b></span>' +
      '<span class="tiny muted">يُحدَّث تلقائيًا</span>' +
      '</div>';

    var sel = $('#logDate');
    if (sel) sel.addEventListener('change', function (e) { S.logDate = e.target.value; paintLog(rows); });
    paintWeek(rows);
  }

  function paintWeek(rows) {
    var box = $('#logWeek');
    if (!box) return;
    var now = new Date();
    var week = rowsInRange(rows, startOfWeek(now), addDays(now, 0))
      .sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    var s = sumRows(week);
    var html = '<div class="card"><div class="row-between">' +
      '<div class="section-title">هذا الأسبوع</div>' +
      '<span class="points-pill">' + n(s.points) + ' نقطة</span></div>' +
      '<div class="section-sub">' + arNum(s.days, AR.days) + ' فيها نشاط • ' +
      arNum(s.hadiths, AR.hadiths) + ' • ' + arNum(s.pages, AR.pages) + '</div>';
    if (!week.length) {
      html += '<p class="small muted">لا يوجد نشاط هذا الأسبوع بعد. اقرأ حديثًا أو صفحة ليظهر هنا.</p>';
    } else {
      html += week.map(function (r) {
        return '<div class="day-row"><span class="d">' + esc(fmtDate(parseISO(r.date))) + '</span>' +
          '<span>' + n(scoreOf(r)) + ' نقطة</span></div>';
      }).join('');
    }
    html += '</div>';
    box.innerHTML = html;
  }

  function mountLog() {
    myLogs().then(function (rows) { paintLog(rows); })
      .catch(function (e) { console.warn(e); toast('تعذّر تحميل السجل'); });
  }

  /* ------------------------------- 11) صفحتي ------------------------------- */

  function viewMe() {
    return '<div class="stack" id="meRoot"><div class="card"><div class="skeleton" style="height:150px"></div></div></div>';
  }

  function statCard(title, s) {
    return '<div class="stat">' +
      '<div class="stat-body"><div class="stat-k">' + title + '</div>' +
      '<div class="stat-sub">' + arNum(s.hadiths, AR.hadiths) + ' • ' + arNum(s.pages, AR.pages) + ' • ' +
      arNum(s.morning + s.evening, AR.adhkar) + '</div></div>' +
      '<div class="stat-v">' + n(s.points) + ' <small>نقطة</small></div>' +
      '</div>';
  }

  function paintMe(rows) {
    var root = $('#meRoot');
    if (!root) return;
    var now = new Date();
    var wk = sumRows(rowsInRange(rows, startOfWeek(now), now));
    var mo = sumRows(rowsInRange(rows, startOfMonth(now), now));
    var yr = sumRows(rowsInRange(rows, startOfYear(now), now));
    var st = streakOf(rows);

    var last7 = [];
    for (var i = 6; i >= 0; i--) {
      var d = addDays(now, -i);
      var row = rows.filter(function (r) { return r.date === iso(d); })[0];
      last7.push({ d: d, row: row });
    }

    root.innerHTML =
      '<div class="card center" style="padding-bottom:18px">' +
      '<div class="section-title">' + esc(Store.user ? Store.user.name : '') + '</div>' +
      '<p class="section-sub" style="margin-bottom:0">مجموع نقاطك من قراءتك</p>' +
      '</div>' +

      '<div class="stats">' +
      statCard('هذا الأسبوع', wk) + statCard('هذا الشهر', mo) + statCard('هذه السنة', yr) +
      '</div>' +

      '<div class="card streak-card">' +
      '<span class="streak-flame" aria-hidden="true">◆</span>' +
      '<div class="grow"><div class="streak-num">' + n(st) + '</div>' +
      '<div class="streak-txt">' + (st === 1 ? 'يوم متصل' : 'أيام متصلة') + ' فيها نشاط</div></div>' +
      '</div>' +

      wirdCard() +
      khatmaCardHtml() +

      '<div class="card"><div class="section-title">آخر ٧ أيام</div>' +
      '<div style="margin-top:8px">' +
      last7.map(function (x) {
        var label = esc(fmtDate(x.d));
        var val = x.row && hasActivity(x.row)
          ? n(scoreOf(x.row)) + ' نقطة'
          : '<span class="muted">لا شيء</span>';
        return '<div class="day-row"><span class="d">' + label + '</span><span>' + val + '</span></div>';
      }).join('') +
      '</div></div>' +

      '<div class="card"><div class="section-title">اسمك في المتصدرين</div>' +
      '<div class="row" style="margin-top:10px">' +
      '<input class="input grow" id="nameInput" maxlength="40" value="' + esc(Store.user ? Store.user.name : '') + '" aria-label="الاسم">' +
      '<button class="btn btn-sm" type="button" data-act="rename">حفظ</button>' +
      '</div>' +
      '<p class="hint">هذا الاسم فقط هو ما يراه الآخرون، مع مجموع نقاطك.</p>' +
      '</div>' +

      '<div class="card"><div class="section-title">كلمة المرور</div>' +
      '<p class="section-sub">عيّن كلمة مرور لحسابك لتدخل بها من أي جهاز بلا انتظار رابط بريد.</p>' +
      '<div class="row" style="margin-top:10px">' +
      '<input class="input grow" id="pwInput" type="password" autocomplete="new-password" dir="ltr" style="text-align:left" placeholder="كلمة مرور جديدة (6 أحرف على الأقل)" aria-label="كلمة مرور جديدة">' +
      '<button class="btn btn-sm" type="button" data-act="set-password">حفظ</button>' +
      '</div>' +
      '<div id="pwMsg"></div>' +
      '</div>' +

      '<div class="card"><button class="btn btn-ghost btn-block" type="button" data-act="sign-out">تسجيل الخروج</button></div>';
  }

  function mountMe() {
    Promise.all([myLogs(), khLoad()]).then(function (res) {
      var rows = res[0];
      var t = todayISO();
      var found = rows.filter(function (r) { return r.date === t; })[0];
      Ledger.row = found
        ? { date: t, h: found.h, p: found.p, m: found.m, e: found.e }
        : { date: t, h: 0, p: 0, m: false, e: false };
      paintMe(rows);
    }).catch(function (e) { console.warn(e); toast('تعذّر تحميل بياناتك'); });
  }

  /* ------------------------------- 12) المتصدرون ---------------------------- */

  var PERIODS = [['day', 'اليوم'], ['week', 'هذا الأسبوع'], ['month', 'هذا الشهر'], ['year', 'هذه السنة']];

  function periodRange(period) {
    var now = new Date();
    if (period === 'day') return { from: now, to: now };
    if (period === 'week') {
      var s = startOfWeek(now);
      return { from: s, to: addDays(s, 6) };
    }
    if (period === 'month') return { from: startOfMonth(now), to: addDays(new Date(now.getFullYear(), now.getMonth() + 1, 1), -1) };
    return { from: startOfYear(now), to: new Date(now.getFullYear(), 11, 31) };
  }

  function viewBoard() {
    var chips = PERIODS.map(function (p) {
      return '<button class="chip" type="button" data-act="period" data-period="' + p[0] + '" aria-pressed="' +
        (S.period === p[0] ? 'true' : 'false') + '">' + p[1] + '</button>';
    }).join('');

    return '<div class="stack">' +
      '<div id="winnerCard"></div>' +
      '<div class="chips" id="periodChips">' + chips + '</div>' +
      '<div id="boardCard"><div class="card"><div class="skeleton" style="height:160px"></div></div></div>' +
      '<details class="card explain">' +
      '<summary>كيف تُحسب النقاط؟</summary>' +
      scoreTableHtml() +
      '<p class="small muted" style="margin-top:10px">النقاط تأتي من القراءة الفعلية فقط، بلا إدخال يدوي. ' +
      'الأعلى قراءة اليوم هو صاحب أعلى مجموع اليوم بتوقيت القاهرة، واللوحة تُظهر أفضل ١٠٠ قارئ. ' +
      'عند التعادل يتساوى الترتيب. والأسبوع يبدأ السبت وينتهي الجمعة.</p>' +
      '</details>' +
      '</div>';
  }

  function paintBoard(rows) {
    var range = periodRange(S.period);
    var label = S.period === 'day' ? 'الأعلى قراءة اليوم'
      : S.period === 'week' ? 'الأعلى قراءة هذا الأسبوع'
        : S.period === 'month' ? 'الأعلى قراءة هذا الشهر' : 'الأعلى قراءة هذه السنة';
    var win = rows[0];

    var winnerEl = $('#winnerCard');
    if (winnerEl) {
      if (win) {
        winnerEl.innerHTML = '<div class="card winner"><div class="row-between">' +
          '<div class="grow"><div class="winner-label">' + label + '</div>' +
          '<div class="winner-name">' + esc(win.display_name) + '</div>' +
          '<div class="winner-points"><b>' + n(win.points) + '</b><span>نقطة</span></div>' +
          '<div class="winner-meta">' + arNum(win.hadiths, AR.hadiths) + ' • ' + arNum(win.pages, AR.pages) + ' • ' +
          arNum((win.morning_days || 0) + (win.evening_days || 0), AR.adhkar) + '<br>من ' + fmtDate(range.from) + ' إلى ' + fmtDate(range.to) + '</div>' +
          '</div><span aria-hidden="true" style="color:#fff;opacity:.85">' + ICONS.cup + '</span>' +
          '</div></div>';
      } else {
        winnerEl.innerHTML = '<div class="card center"><div class="section-title">لا أحد على اللوحة بعد</div>' +
          '<p class="small muted">لم يُسجَّل نشاط في هذه الفترة. ابدأ القراءة وستظهر هنا تلقائيًا.</p>' +
          '<button class="btn btn-block" style="margin-top:14px" data-act="go" data-href="#/browse">ابدأ القراءة</button></div>';
      }
    }

    var card = $('#boardCard');
    if (!card) return;
    var me = Store.user ? Store.user.id : null;
    var listHtml = rows.map(function (r) {
      var top = r.rank <= 3 ? ' data-top="' + r.rank + '"' : '';
      var mine = r.user_id === me ? ' lb-me' : '';
      var name = esc(r.display_name) + (r.user_id === me ? ' <span class="tiny muted">(أنت)</span>' : '');
      return '<div class="lb-row' + mine + '"' + top + '>' +
        '<div class="lb-rank">' + n(r.rank) + '</div>' +
        '<div class="grow"><div class="lb-name">' + name + '</div>' +
        '<div class="lb-sub">' + arNum(r.hadiths, AR.hadiths) + ' • ' + arNum(r.pages, AR.pages) + ' • ' +
        arNum((r.morning_days || 0) + (r.evening_days || 0), AR.adhkar) + '</div></div>' +
        '<div class="lb-points">' + n(r.points) + ' <small>نقطة</small></div>' +
        '</div>';
    }).join('');

    var periodName = S.period === 'day' ? 'اليوم'
      : S.period === 'week' ? 'هذا الأسبوع' : (S.period === 'month' ? 'هذا الشهر' : 'هذه السنة');
    var rangeText = S.period === 'day'
      ? 'أفضل ١٠٠ قارئ اليوم — ' + fmtDate(range.from)
      : 'من ' + fmtDate(range.from) + ' إلى ' + fmtDate(range.to);
    card.innerHTML = '<div class="card"><div class="section-title">ترتيب ' + periodName + '</div>' +
      '<div class="section-sub">' + rangeText + '</div>' +
      (rows.length ? '<div class="lb-list">' + listHtml + '</div>'
        : '<p class="small muted">لا أحد على اللوحة بعد.</p>') +
      '</div>';
  }

  function mountBoard() {
    Store.leaderboard(S.period).then(paintBoard).catch(function (e) {
      console.warn(e);
      var card = $('#boardCard');
      if (card) card.innerHTML = '<div class="card"><p class="small muted">تعذّر تحميل اللوحة. تحقّق من الاتصال وحاول تحديث الصفحة.</p></div>';
    });
  }

  /* ------------------------------- 13) الدخول ------------------------------- */

  function viewAuth() {
    if (Store.user && !DEMO) {
      return '<div class="stack"><div class="card center"><div class="section-title">أنت داخل باسم ' +
        esc(Store.user.name) + '</div><p class="small muted" style="margin-top:6px">' +
        esc(Store.user.email || '') + '</p>' +
        '<button class="btn btn-block" style="margin-top:16px" data-act="go" data-href="#/log">إلى سجلّي</button>' +
        '</div></div>';
    }
    if (DEMO) {
      return '<div class="stack">' + demoBanner() +
        '<div class="card"><div class="section-title">الوضع التجريبي</div>' +
        '<p class="small muted" style="margin-top:6px">لا حاجة لتسجيل الدخول الآن. أنت داخل باسم «' +
        esc(Store.user ? Store.user.name : '') + '»، وكل شيء يعمل.</p>' +
        '<button class="btn btn-block" style="margin-top:16px" data-act="go" data-href="#/log">سجّل يومك</button>' +
        '</div></div>';
    }
    var signup = S.authTab !== 'in';
    var draft = S.authDraft || { name: '', email: '' };
    return '<div class="stack">' +
      '<div class="card">' +
      '<div class="chips" style="margin-bottom:14px">' +
        '<button class="chip" type="button" data-act="auth-tab" data-tab="up" aria-pressed="' + (signup ? 'true' : 'false') + '">حساب جديد</button>' +
        '<button class="chip" type="button" data-act="auth-tab" data-tab="in" aria-pressed="' + (signup ? 'false' : 'true') + '">لديّ حساب</button>' +
      '</div>' +
      '<div class="section-title">' + (signup ? 'إنشاء حساب' : 'تسجيل الدخول') + '</div>' +
      '<p class="section-sub">' + (signup
        ? 'اسم وبريد وكلمة مرور — وتدخل فورًا بلا انتظار رسالة.'
        : 'أدخل بريدك وكلمة المرور للدخول.') + '</p>' +
      (signup ? '<label class="field"><span class="field-label">الاسم الذي يظهر في المتصدرين</span>' +
        '<input class="input" id="authName" maxlength="40" autocomplete="name" placeholder="مثال: أحمد المصري" value="' + esc(draft.name) + '"></label>' : '') +
      '<label class="field"><span class="field-label">البريد الإلكتروني</span>' +
      '<input class="input" id="authEmail" type="email" inputmode="email" autocomplete="email" dir="ltr" style="text-align:left" placeholder="name@example.com" value="' + esc(draft.email) + '"></label>' +
      '<label class="field"><span class="field-label">كلمة المرور</span>' +
      '<input class="input" id="authPassword" type="password" autocomplete="' + (signup ? 'new-password' : 'current-password') + '" dir="ltr" style="text-align:left" placeholder="' + (signup ? '6 أحرف على الأقل' : 'كلمة المرور') + '"></label>' +
      '<button class="btn btn-block" style="margin-top:16px" type="button" data-act="auth-submit" id="authSubmitBtn">' +
        (signup ? 'إنشاء الحساب' : 'دخول') + '</button>' +
      '<div id="authMsg"></div>' +
      '<div class="center" style="margin-top:16px">' +
        '<button class="btn btn-quiet btn-sm" type="button" data-act="send-link">بديل: الدخول برابط البريد</button>' +
      '</div>' +
      '<p class="tiny muted center" style="margin-top:8px">رابط البريد يتأخر لأن الخادم المجاني يرسل رسالتين في الساعة فقط. الدخول بكلمة المرور أسرع وأضمن.</p>' +
      '</div>' +
      '<p class="tiny muted center">اسمك ونقاطك تظهر للآخرين في لوحة المتصدرين. تفاصيل أيامك تبقى خاصة بك.</p>' +
      '</div>';
  }

  function mountAuth() { /* لا شيء */ }

  /* ================= العدّاد التلقائي والورد والمصحف والأذكار ================= */
  /*  كل شيء يُحتسب تلقائيًا: صفحة المصحف عند قراءتها، والحديث من بطاقته،
      ومجموعة الأذكار عند إتمامها. نحفظ في هذا المتصفح ما عُدّ اليوم حتى
      لا يُحسب الشيء الواحد مرتين، وقاعدة البيانات هي المرجع في المجموع.      */

  var COUNT_KEY = 'mihrab_count_v1';

  function deviceUser() { return Store.user ? Store.user.id : 'anon'; }

  function countState() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(COUNT_KEY)); } catch (e) { s = null; }
    if (!s || s.date !== todayISO() || s.u !== deviceUser()) {
      s = { date: todayISO(), u: deviceUser(), hadiths: {}, pages: {}, m: false, e: false };
    }
    if (!s.hadiths) s.hadiths = {};
    if (!s.pages) s.pages = {};
    return s;
  }

  function countSave(s) {
    try { localStorage.setItem(COUNT_KEY, JSON.stringify(s)); } catch (e) { /* المتصفح يمنع التخزين */ }
  }

  var Ledger = {
    row: null,
    chain: Promise.resolve(),
    hintShown: false,

    load: function (force) {
      var self = this;
      if (!force && self.row && self.row.date === todayISO()) return Promise.resolve(self.row);
      if (!Store.user) {
        if (!self.row || self.row.date !== todayISO()) {
          self.row = { date: todayISO(), h: 0, p: 0, m: false, e: false };
        }
        return Promise.resolve(self.row);
      }
      return myLogs(force).then(function (rows) {
        var t = todayISO();
        var f = rows.filter(function (r) { return r.date === t; })[0];
        self.row = f ? { date: t, h: f.h, p: f.p, m: f.m, e: f.e }
          : { date: t, h: 0, p: 0, m: false, e: false };
        return self.row;
      });
    },

    // mut يعدّل صف اليوم، ثم يُحفظ. الطلبات تصطف واحدًا بعد الآخر.
    apply: function (mut) {
      var self = this;
      self.chain = self.chain.then(function () {
        return self.load().then(function (row) {
          var next = { date: row.date, h: row.h, p: row.p, m: row.m, e: row.e };
          mut(next);
          next.h = Math.max(0, Math.min(MAX_HADITH, next.h));
          next.p = Math.max(0, Math.min(MAX_PAGES, next.p));
          self.row = next;
          if (!Store.user) { needAccountHint(); refreshWird(); return; }
          return Store.saveLog(next).then(function () {
            invalidateLogs();
            refreshWird();
            khMilestones();
            refreshPrayer();
          }).catch(function (e) { console.warn('تعذّر حفظ الورد', e); });
        }).catch(function (e) { console.warn(e); });
      });
      return self.chain;
    }
  };

  function needAccountHint() {
    if (Ledger.hintShown) return;
    Ledger.hintShown = true;
    toast('سجّل الدخول ليُحفظ وردك في حسابك');
  }

  /* ------------------------- عدّ الأحاديث من البطاقات ----------------------- */

  var hadithIO = null;
  var hadithTimers = {};

  function hadithStateText(el, on) {
    var box = el ? el.querySelector('.hadith-state') : null;
    if (!box) return;
    box.textContent = on ? '✓ محتسب في ورد اليوم' : 'يُحتسب تلقائيًا عند قراءته';
    box.className = 'hadith-state tiny ' + (on ? '' : 'muted');
  }

  function countHadith(key, el) {
    var s = countState();
    if (s.hadiths[key]) { hadithStateText(el, true); return; }
    if (!Store.user) { needAccountHint(); hadithStateText(el, false); return; }
    s.hadiths[key] = 1;
    countSave(s);
    hadithStateText(el, true);
    Ledger.apply(function (row) { row.h += 1; });
    toast('احتسبنا حديثًا في ورد اليوم');
  }

  function watchHadiths() {
    if (!window.IntersectionObserver) return;
    if (!hadithIO) {
      hadithIO = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          var key = en.target.getAttribute('data-hadith-key');
          if (!key) return;
          if (en.isIntersecting && en.intersectionRatio >= 0.6) {
            if (hadithTimers[key]) return;
            hadithTimers[key] = setTimeout(function () {
              delete hadithTimers[key];
              countHadith(key, en.target);
            }, 2000);
          } else if (hadithTimers[key]) {
            clearTimeout(hadithTimers[key]);
            delete hadithTimers[key];
          }
        });
      }, { threshold: [0.6] });
    }
    var s = countState();
    $$('#browseList [data-hadith-key]').forEach(function (el) {
      if (el.getAttribute('data-watched')) return;
      el.setAttribute('data-watched', '1');
      hadithStateText(el, !!s.hadiths[el.getAttribute('data-hadith-key')]);
      hadithIO.observe(el);
    });
  }

  /* --------------------------------- الورد --------------------------------- */

  var WIRD_KEY = 'mihrab_wird_v1';
  var WIRD_DEFAULT = { p: 4, h: 10 };

  function wirdTarget() {
    var d = null;
    try { d = JSON.parse(localStorage.getItem(WIRD_KEY)); } catch (e) { d = null; }
    var out = { p: WIRD_DEFAULT.p, h: WIRD_DEFAULT.h };
    if (d && typeof d === 'object' && d.u === deviceUser()) {
      if (Number(d.p) >= 0 && Number(d.p) <= MAX_PAGES) out.p = Math.floor(Number(d.p));
      if (Number(d.h) >= 0 && Number(d.h) <= MAX_HADITH) out.h = Math.floor(Number(d.h));
    }
    return out;
  }

  function saveWird(p, h) {
    try { localStorage.setItem(WIRD_KEY, JSON.stringify({ u: deviceUser(), p: p, h: h })); } catch (e) { /* تجاهل */ }
  }

  function wirdBar(done, target) {
    var pct = target > 0 ? Math.min(100, Math.round((done / target) * 100)) : 100;
    return '<div class="wird-bar"><span style="width:' + pct + '%"></span></div>';
  }

  function wirdInner(t, row) {
    var pages = Math.min(t.p, Number(row.p) || 0);
    var had = Math.min(t.h, Number(row.h) || 0);
    var pagesDone = t.p === 0 || pages >= t.p;
    var hadDone = t.h === 0 || had >= t.h;
    var all = pagesDone && hadDone;
    return '<div class="row-between">' +
      '<div class="section-title">ورد اليوم</div>' +
      '<span class="badge' + (all ? '' : ' badge-gold') + '">' + (all ? 'تم الورد ✓' : 'جارٍ') + '</span>' +
      '</div>' +
      '<div class="section-sub">هدفك اليومي من المصحف والأحاديث. يُعدّل هنا ويُحفظ على هذا الجهاز.</div>' +
      '<div class="wird-item">' +
      '<div class="wird-line"><span>صفحات القرآن</span><span><b>' + n(pages) + '</b> / ' + n(t.p) + '</span></div>' +
      wirdBar(pages, t.p) +
      '</div>' +
      '<div class="wird-item">' +
      '<div class="wird-line"><span>الأحاديث</span><span><b>' + n(had) + '</b> / ' + n(t.h) + '</span></div>' +
      wirdBar(had, t.h) +
      '</div>' +
      '<details class="explain" style="margin-top:14px"><summary>تعديل الورد</summary>' +
      '<div class="wird-edit">' +
      '<label>صفحات القرآن<input class="input" id="wirdP" type="number" inputmode="numeric" min="0" max="' + MAX_PAGES + '" value="' + t.p + '"></label>' +
      '<label>الأحاديث<input class="input" id="wirdH" type="number" inputmode="numeric" min="0" max="' + MAX_HADITH + '" value="' + t.h + '"></label>' +
      '<button class="btn btn-sm" type="button" data-act="save-wird">حفظ</button>' +
      '</div></details>';
  }

  function wirdCard() {
    return '<div class="card" id="wirdCard">' + wirdInner(wirdTarget(), Ledger.row || { p: 0, h: 0 }) + '</div>';
  }

  function refreshWird() {
    var el = $('#wirdCard');
    if (!el) return;
    var open = el.querySelector('details.explain');
    var wasOpen = !!(open && open.hasAttribute('open'));
    el.innerHTML = wirdInner(wirdTarget(), Ledger.row || { p: 0, h: 0 });
    if (wasOpen) {
      var d2 = el.querySelector('details.explain');
      if (d2) d2.setAttribute('open', '');
    }
  }

  function doSaveWird(btn) {
    var p = parseInt($('#wirdP') ? $('#wirdP').value : '', 10);
    var h = parseInt($('#wirdH') ? $('#wirdH').value : '', 10);
    if (isNaN(p) || p < 0 || p > MAX_PAGES || isNaN(h) || h < 0 || h > MAX_HADITH) {
      toast('أدخل أرقامًا صحيحة');
      return;
    }
    saveWird(p, h);
    refreshWird();
    toast('تم حفظ هدف الورد');
  }

  /* --------------------------------- المصحف -------------------------------- */

  var QURAN_DIR = 'data/quran/';
  var Q = { meta: null, metaP: null, loaded: {}, pending: {}, allP: null, index: null };

  function loadQuranMeta() {
    if (Q.meta) return Promise.resolve(Q.meta);
    if (Q.metaP) return Q.metaP;
    Q.metaP = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = QURAN_DIR + 'meta.js';
      s.async = true;
      s.onload = function () { Q.meta = window.QURAN_META; resolve(Q.meta); };
      s.onerror = function () { Q.metaP = null; reject(new Error('quran meta')); };
      document.head.appendChild(s);
    });
    return Q.metaP;
  }

  function loadQShard(i) {
    if (Q.loaded[i]) return Promise.resolve();
    if (Q.pending[i]) return Q.pending[i];
    Q.pending[i] = new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = QURAN_DIR + 's' + i + '.js';
      s.async = true;
      s.onload = function () { Q.loaded[i] = true; resolve(); };
      s.onerror = function () { Q.loaded[i] = true; resolve(); };
      document.head.appendChild(s);
    });
    return Q.pending[i];
  }

  function loadQuranAll() {
    if (Q.allP) return Q.allP;
    var total = Q.meta ? Q.meta.shards.length : 10;
    Q.allP = (function next(i) {
      if (i >= total) return Promise.resolve();
      return loadQShard(i).then(function () { return next(i + 1); });
    })(0);
    return Q.allP;
  }

  function surahMeta(sn) { return Q.meta ? Q.meta.surahs[sn - 1] : null; }

  function surahAyat(sn) {
    var sm = surahMeta(sn);
    if (!sm || !window.QURAN_S) return null;
    var pack = window.QURAN_S[sm.shard];
    return pack ? pack[String(sn)] : null;
  }

  function basmalaOf(sm) { return sm && sm.bas ? sm.bas : (Q.meta ? Q.meta.bas : ''); }

  function quranIndex() {
    if (Q.index) return Q.index;
    var out = [];
    if (!Q.meta || !window.QURAN_S) return out;
    Q.meta.surahs.forEach(function (sm) {
      var pack = window.QURAN_S[sm.shard];
      var arr = pack && pack[String(sm.n)];
      if (!arr) return;
      for (var i = 0; i < arr.length; i++) out.push({ s: sm.n, a: i + 1, t: arr[i], q: normAr(arr[i]) });
    });
    Q.index = out;
    return out;
  }

  function searchQuran(query) {
    var words = normAr(query).split(' ').filter(Boolean);
    if (!words.length) return [];
    var idx = quranIndex(), out = [];
    for (var i = 0; i < idx.length; i++) {
      var ok = true;
      for (var w = 0; w < words.length; w++) {
        if (idx[i].q.indexOf(words[w]) === -1) { ok = false; break; }
      }
      if (ok) { out.push(idx[i]); if (out.length >= 200) break; }
    }
    return out;
  }

  function rememberSurah(sn) {
    try { localStorage.setItem('mihrab_last_surah', String(sn)); } catch (e) { /* تجاهل */ }
  }

  function viewQuran() {
    return '<div class="stack" id="quranRoot">' +
      '<div class="card"><div class="section-title">المصحف</div>' +
      '<p class="section-sub">نص المصحف العثماني كاملًا: ١١٤ سورة، ٦٢٣٦ آية.</p>' +
      '</div>' +
      '<div id="quranBody"><div class="card"><div class="skeleton" style="height:240px"></div></div></div>' +
      '</div>';
  }

  function surahRowsHtml() {
    var last = null;
    try { last = parseInt(localStorage.getItem('mihrab_last_surah'), 10); } catch (e) { last = null; }
    var html = '';
    if (last >= 1 && last <= 114) {
      var lm = surahMeta(last);
      if (lm) {
        html += '<button class="surah-row" type="button" data-act="go" data-href="#/surah/' + last + '">' +
          '<span class="surah-no">' + n(last) + '</span>' +
          '<span><span class="surah-name">سورة ' + esc(lm.name) + '</span>' +
          '<span class="surah-sub">متابعة القراءة</span></span>' +
          '<span class="surah-ayat">' + n(lm.ayat) + ' آية</span></button>' +
          '<div class="divider"></div>';
      }
    }
    Q.meta.surahs.forEach(function (sm) {
      html += '<button class="surah-row" type="button" data-act="go" data-href="#/surah/' + sm.n + '">' +
        '<span class="surah-no">' + n(sm.n) + '</span>' +
        '<span><span class="surah-name">سورة ' + esc(sm.name) + '</span>' +
        '<span class="surah-sub">' + sm.type + '</span></span>' +
        '<span class="surah-ayat">' + n(sm.ayat) + ' آية</span></button>';
    });
    return html;
  }

  function quranCredit() {
    return '<div class="card quran-foot">نص المصحف العثماني من ' +
      '<a href="https://tanzil.net" target="_blank" rel="noopener">Tanzil.net</a> (quran-uthmani)<br>' +
      '١١٤ سورة • ٦٢٣٦ آية • ٦٠٤ صفحات</div>';
  }

  function mountQuran() {
    loadQuranMeta().then(function () {
      if (S.route !== 'quran') return;
      var body = $('#quranBody');
      if (!body) return;
      body.innerHTML =
        bookmarkCardHtml() +
        '<div class="card">' +
        '<div class="search-wrap">' +
        '<span class="search-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M16.2 16.2 20 20"/></svg></span>' +
        '<input class="input input-search" id="qq" type="search" autocomplete="off" ' +
        'placeholder="ابحث في نص القرآن…" aria-label="بحث في القرآن" value="' + esc(S.quranQ) + '">' +
        '</div>' +
        '<div id="qStatus" class="tiny muted" style="margin-top:8px"></div>' +
        '</div>' +
        '<div id="qResults"></div>' +
        '<div class="card" id="surahList">' + surahRowsHtml() + '</div>' +
        quranCredit();
      var input = $('#qq');
      if (input) {
        input.addEventListener('input', function () {
          S.quranQ = input.value;
          paintQuranSearch();
        });
      }
      paintQuranSearch();
    }).catch(function (e) {
      console.warn(e);
      var body = $('#quranBody');
      if (body) {
        body.innerHTML = '<div class="card"><p class="small muted">تعذّر تحميل فهرس المصحف. تحقّق من الاتصال ثم حدّث الصفحة.</p></div>';
      }
    });
  }

  function paintQuranSearch() {
    var res = $('#qResults');
    if (!res) return;
    var list = $('#surahList');
    var st = $('#qStatus');
    var q = String(S.quranQ || '').trim();
    if (q.length < 2) {
      res.innerHTML = '';
      if (list) list.hidden = false;
      if (st) st.innerHTML = 'اكتب كلمتين أو أكثر للبحث في المصحف كله.';
      return;
    }
    if (!Q.allP) {
      if (st) st.innerHTML = 'جارٍ تحميل نص المصحف للبحث…';
      loadQuranAll().then(function () {
        if (S.route === 'quran' && String(S.quranQ || '').trim() === q) paintQuranSearch();
      });
      return;
    }
    var items = searchQuran(q);
    if (list) list.hidden = true;
    if (st) {
      st.innerHTML = 'عدد النتائج: <b>' + n(items.length) + '</b>' +
        (items.length >= 200 ? ' (أول ٢٠٠ نتيجة)' : '');
    }
    if (!items.length) {
      res.innerHTML = '<div class="card empty"><span class="em-ic" aria-hidden="true">۞</span>لا توجد آية مطابقة. جرّب كلمة أخرى.</div>';
      return;
    }
    res.innerHTML = items.map(function (r) {
      var sm = surahMeta(r.s);
      return '<button class="card hadith-card" type="button" data-act="go" ' +
        'data-href="#/surah/' + r.s + '/' + r.a + '" style="width:100%;text-align:start;font-family:inherit;cursor:pointer">' +
        '<div class="hadith-head"><span class="badge">سورة ' + esc(sm.name) + ' • آية ' + n(r.a) + '</span></div>' +
        '<p class="hadith-text">' + esc(r.t) + '</p></button>';
    }).join('');
  }

  function viewSurah() {
    return '<div class="stack" id="surahRoot">' +
      '<div class="card"><div class="skeleton" style="height:260px"></div></div>' +
      '</div>';
  }

  function mountSurah() {
    var sn = parseInt(S.routeArg, 10);
    if (!(sn >= 1 && sn <= 114)) { location.hash = '#/quran'; return; }
    loadQuranMeta().then(function () {
      var sm = surahMeta(sn);
      return loadQShard(sm.shard).then(function () {
        if (S.route === 'surah' && parseInt(S.routeArg, 10) === sn) paintSurah(sn);
      });
    }).catch(function (e) {
      console.warn(e);
      var root = $('#surahRoot');
      if (root) root.innerHTML = '<div class="card"><p class="small muted">تعذّر تحميل السورة. تحقّق من الاتصال ثم حدّث الصفحة.</p></div>';
    });
  }

  function paintSurah(sn) {
    var root = $('#surahRoot');
    if (!root) return;
    var sm = surahMeta(sn);
    var ayat = surahAyat(sn);
    if (!sm || !ayat) {
      root.innerHTML = '<div class="card"><p class="small muted">تعذّر تحميل نص السورة.</p></div>';
      return;
    }
    var bas = basmalaOf(sm);
    var showBas = sn !== 1 && sn !== 9;
    var cs = countState();

    var html = '<div class="card mushaf-head">' +
      '<div><div class="mushaf-title">سورة ' + esc(sm.name) + '</div>' +
      '<div class="mushaf-meta">' + sm.type + ' • ' + n(sm.ayat) + ' آية • تبدأ في الصفحة ' + n(sm.pages[0][0]) + '</div></div>' +
      '<div class="row" id="mushafBmRow" style="gap:6px;flex-wrap:wrap;justify-content:flex-end">' +
      bmButtonsHtml(sn) + '</div>' +
      '</div>';

    html += '<article class="card mushaf">';
    if (showBas) html += '<div class="basmala">' + esc(bas) + '</div>';
    sm.pages.forEach(function (g) {
      var page = g[0], from = g[1], to = g[2];
      var counted = !!cs.pages[page];
      html += '<div class="mushaf-page" data-page="' + page + '" data-counted="' + (counted ? '1' : '0') + '">' +
        '<button class="page-tag" type="button" data-act="page-toggle" data-counted="' + (counted ? '1' : '0') + '" ' +
        'aria-label="تعليم الصفحة ' + page + ' كمقروءة">صفحة ' + n(page) +
        '<span class="pg-state">' + (counted ? ' ✓ مقروءة' : '') + '</span></button>' +
        '<div class="mushaf-text">';
      for (var a = from; a <= to; a++) {
        var t = ayat[a - 1];
        if (a === 1 && showBas && t.indexOf(bas) === 0) {
          t = t.slice(bas.length).replace(/^\s+/, '');
        }
        html += '<span class="ay" id="a' + a + '">' + esc(t) +
          ' <span class="an">' + n(a) + '</span></span> ';
      }
      html += '</div></div>';
    });
    html += '</article>';

    html += '<div class="card"><div class="row-between">' +
      (sn > 1 ? '<button class="btn btn-ghost btn-sm" type="button" data-act="go" data-href="#/surah/' + (sn - 1) + '">السابقة</button>' : '<span></span>') +
      '<button class="btn btn-ghost btn-sm" type="button" data-act="go" data-href="#/quran">الفهرس</button>' +
      (sn < 114 ? '<button class="btn btn-ghost btn-sm" type="button" data-act="go" data-href="#/surah/' + (sn + 1) + '">التالية</button>' : '<span></span>') +
      '</div></div>';

    html += '<div class="card quran-foot">' +
      'نص المصحف العثماني من <a href="https://tanzil.net" target="_blank" rel="noopener">Tanzil.net</a> (quran-uthmani)<br>' +
      'تُحتسب الصفحة في ورد اليوم تلقائيًا عند قراءتها.' +
      '</div>';

    root.innerHTML = html;
    rememberSurah(sn);
    var firstPage = sm.pages[0][0];
    if (S.mushafSurah !== sn) { S.mushafSurah = sn; S.mushafPage = firstPage; }
    if (!S.mushafPage) S.mushafPage = firstPage;
    savePos({ tab: 'surah', surah: sn, page: S.mushafPage });
    watchMushaf();

    if (S.restorePage) {
      var want = S.restorePage;
      S.restorePage = null;
      setTimeout(function () { scrollToPage(want); }, 60);
    }

    if (S.routeArg2) {
      var target = document.getElementById('a' + parseInt(S.routeArg2, 10));
      if (target) {
        target.classList.add('flash');
        try { target.scrollIntoView({ block: 'center' }); } catch (e) { /* المتصفح لا يدعم */ }
      }
    }
  }

  var mushafScroll = null;

  function watchMushaf() {
    if (mushafScroll) { window.removeEventListener('scroll', mushafScroll); mushafScroll = null; }
    var blocks = $$('#surahRoot .mushaf-page');
    if (!blocks.length) return;
    var queued = false;
    function check() {
      queued = false;
      if (S.route !== 'surah') return;
      var vh = window.innerHeight || 800;
      var current = null;
      blocks.forEach(function (b) {
        var r0 = b.getBoundingClientRect();
        if (r0.top <= vh * 0.35 && r0.bottom > vh * 0.35) current = +b.getAttribute('data-page');
      });
      if (current && current !== S.mushafPage) {
        S.mushafPage = current;
        savePos({ tab: 'surah', surah: parseInt(S.routeArg, 10) || null, page: current });
      }
      blocks.forEach(function (b) {
        var r = b.getBoundingClientRect();
        // الصفحة تُحتسب فقط بعد أن تكون ظهرت فعلًا ثم تجاوزها القارئ
        if (r.top < vh && r.bottom > vh * 0.2) {
          b.setAttribute('data-seen', '1');
          return;
        }
        if (b.getAttribute('data-counted') === '1') return;
        if (b.getAttribute('data-seen') === '1' && r.bottom < vh * 0.9) {
          markPage(+b.getAttribute('data-page'), b, true);
        }
      });
    }
    mushafScroll = function () {
      if (queued) return;
      queued = true;
      setTimeout(check, 140);
    };
    window.addEventListener('scroll', mushafScroll, { passive: true });
    setTimeout(check, 500);
  }

  function markPage(page, block, on) {
    var s = countState();
    var was = !!s.pages[page];
    if (on && was) return;
    if (!on && !was) return;
    if (on) {
      if (!Store.user) { needAccountHint(); return; }
      s.pages[page] = 1;
      countSave(s);
      Ledger.apply(function (row) { row.p += 1; });
      khAddPage(page);
      toast('احتسبنا صفحة في ورد اليوم');
    } else {
      delete s.pages[page];
      countSave(s);
      Ledger.apply(function (row) { row.p -= 1; });
      if (KH.row && KH.row.pages && KH.row.pages.indexOf(page) !== -1) {
        KH.row.pages = KH.row.pages.filter(function (p) { return p !== page; });
        khSave();
        refreshKhatma();
      }
    }
    $$('#surahRoot .mushaf-page').forEach(function (b) {
      if (+b.getAttribute('data-page') !== page) return;
      b.setAttribute('data-counted', on ? '1' : '0');
      var tag = b.querySelector('.page-tag');
      if (tag) {
        tag.setAttribute('data-counted', on ? '1' : '0');
        var st = tag.querySelector('.pg-state');
        if (st) st.textContent = on ? ' ✓ مقروءة' : '';
      }
    });
  }

  function togglePage(tag) {
    var block = tag.closest ? tag.closest('.mushaf-page') : null;
    if (!block) return;
    var page = +block.getAttribute('data-page');
    var on = block.getAttribute('data-counted') !== '1';
    markPage(page, block, on);
  }

  /* --------------------------------- الأذكار -------------------------------- */

  var ADH_KEY = 'mihrab_adhkar_v1';
  var ADH = { data: null, dataP: null, set: 'morning' };

  function loadAdhkar() {
    if (ADH.data) return Promise.resolve(ADH.data);
    if (ADH.dataP) return ADH.dataP;
    ADH.dataP = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'data/adhkar.js';
      s.async = true;
      s.onload = function () { ADH.data = window.ADHKAR; resolve(ADH.data); };
      s.onerror = function () { ADH.dataP = null; reject(new Error('adhkar')); };
      document.head.appendChild(s);
    });
    return ADH.dataP;
  }

  function adhState() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(ADH_KEY)); } catch (e) { s = null; }
    if (!s || s.date !== todayISO() || s.u !== deviceUser()) {
      s = { date: todayISO(), u: deviceUser(), morning: {}, evening: {} };
    }
    if (!s.morning) s.morning = {};
    if (!s.evening) s.evening = {};
    return s;
  }

  function adhSave(s) {
    try { localStorage.setItem(ADH_KEY, JSON.stringify(s)); } catch (e) { /* تجاهل */ }
  }

  function adhList(set) { return ADH.data ? (ADH.data[set] || []) : []; }

  function adhCounts(set) {
    var s = adhState();
    return s[set] || {};
  }

  function adhSetDone(set) {
    var list = adhList(set), c = adhCounts(set);
    if (!list.length) return false;
    for (var i = 0; i < list.length; i++) {
      if ((c[i] || 0) < list[i].c) return false;
    }
    return true;
  }

  function adhDoneCount(set) {
    var list = adhList(set), c = adhCounts(set), k = 0;
    for (var i = 0; i < list.length; i++) if ((c[i] || 0) >= list[i].c) k += 1;
    return k;
  }

  function viewAdhkar() {
    return '<div class="stack" id="adhkarRoot">' +
      '<div class="card"><div class="skeleton" style="height:220px"></div></div>' +
      '</div>';
  }

  function mountAdhkar() {
    loadAdhkar().then(function () {
      if (S.route !== 'adhkar') return;
      paintAdhkar();
    }).catch(function (e) {
      console.warn(e);
      var root = $('#adhkarRoot');
      if (root) root.innerHTML = '<div class="card"><p class="small muted">تعذّر تحميل الأذكار. تحقّق من الاتصال ثم حدّث الصفحة.</p></div>';
    });
  }

  function dhikrCard(it, i, c) {
    var done = c >= it.c;
    return '<article class="dhikr' + (done ? ' done' : '') + '" data-act="dhikr-tap" data-i="' + i + '">' +
      '<p class="dhikr-text">' + esc(it.t) + '</p>' +
      '<div class="dhikr-foot">' +
      '<span class="dhikr-need">' + esc(it.cd || ('التكرار: ' + n(it.c))) + '</span>' +
      '<span class="tap-btn"><span class="tap-n">' + (done ? '✓' : n(c) + ' / ' + n(it.c)) + '</span>' +
      '<span class="tap-l">' + (done ? 'خلصت' : 'اضغط') + '</span></span>' +
      '</div>' +
      '<div class="dhikr-src-row"><button class="src-btn" type="button" data-act="dhikr-src" data-i="' + i + '">المصدر</button>' +
      '<p class="dhikr-src tiny muted" id="src' + i + '" hidden>' + esc(it.s || '') + '</p></div>' +
      '</article>';
  }

  function adhProgressHtml(set) {
    var list = adhList(set);
    var doneN = adhDoneCount(set);
    var pct = list.length ? Math.round((doneN / list.length) * 100) : 0;
    return '<div class="wird-line" style="margin-top:12px"><span>' +
      (set === 'morning' ? 'أذكار الصباح' : 'أذكار المساء') + '</span>' +
      '<span><b>' + n(doneN) + '</b> / ' + n(list.length) + '</span></div>' +
      '<div class="wird-bar"><span style="width:' + pct + '%"></span></div>';
  }

  function adhBannerHtml(set) {
    return '<div class="adhkar-done"><span class="big" aria-hidden="true">✓</span><div>' +
      '<div style="font-weight:700">خلصت ' + (set === 'morning' ? 'أذكار الصباح' : 'أذكار المساء') + '</div>' +
      '<div class="tiny" style="opacity:.9">سُجّلت في سجل اليوم تلقائيًا' +
      (Store.user ? '' : ' بعد تسجيل الدخول') + '</div></div></div>';
  }

  function paintAdhkar() {
    var root = $('#adhkarRoot');
    if (!root) return;
    var set = ADH.set;
    var list = adhList(set);
    var counts = adhCounts(set);
    var done = adhSetDone(set);

    var html = '<div class="card">' +
      '<div class="chips" id="adhChips">' +
      '<button class="chip" type="button" data-act="adh-set" data-set="morning" aria-pressed="' +
      (set === 'morning' ? 'true' : 'false') + '">أذكار الصباح</button>' +
      '<button class="chip" type="button" data-act="adh-set" data-set="evening" aria-pressed="' +
      (set === 'evening' ? 'true' : 'false') + '">أذكار المساء</button>' +
      '</div>' +
      '<div id="adhProg">' + adhProgressHtml(set) + '</div>' +
      '<p class="hint">اضغط على الذكر بعد كل مرة. عند إتمام المجموعة يُسجَّل تلقائيًا في سجل اليوم.</p>' +
      '</div>' +
      '<div id="adhBanner">' + (done ? adhBannerHtml(set) : '') + '</div>' +
      '<div id="adhList">' +
      list.map(function (it, i) { return dhikrCard(it, i, counts[i] || 0); }).join('') +
      '</div>' +
      '<div class="card quran-foot">المصدر: ' + esc(ADH.data.source) + '</div>';

    root.innerHTML = html;

    // إن كانت المجموعة مكتملة من قبل ولم تُسجَّل بعد في سجل اليوم
    if (done) completeAdhkarSet(set);
  }

  function tapDhikr(el) {
    var i = parseInt(el.getAttribute('data-i'), 10);
    var set = ADH.set;
    var list = adhList(set);
    var it = list[i];
    if (!it) return;
    var s = adhState();
    var cur = s[set][i] || 0;
    if (cur >= it.c) return;
    cur += 1;
    s[set][i] = cur;
    adhSave(s);

    var done = cur >= it.c;
    el.className = 'dhikr' + (done ? ' done' : '');
    var num = el.querySelector('.tap-n');
    var lbl = el.querySelector('.tap-l');
    if (num) num.textContent = done ? '✓' : (n(cur) + ' / ' + n(it.c));
    if (lbl) lbl.textContent = done ? 'خلصت' : 'اضغط';

    var prog = $('#adhProg');
    if (prog) prog.innerHTML = adhProgressHtml(set);

    if (done && adhSetDone(set)) {
      var banner = $('#adhBanner');
      if (banner) banner.innerHTML = adhBannerHtml(set);
      completeAdhkarSet(set);
    }
  }

  function completeAdhkarSet(set) {
    var cs = countState();
    var flag = set === 'morning' ? 'm' : 'e';
    if (cs[flag]) return;
    if (!Store.user) { needAccountHint(); return; }
    cs[flag] = true;
    countSave(cs);
    Ledger.apply(function (row) {
      if (flag === 'm') row.m = true; else row.e = true;
    });
    toast(set === 'morning' ? 'سُجّلت أذكار الصباح في سجل اليوم' : 'سُجّلت أذكار المساء في سجل اليوم');
  }

  /* ------------------------------- 14) الأفعال ------------------------------ */

  function scrollToPage(page) {
    var el = document.querySelector('#surahRoot .mushaf-page[data-page="' + page + '"]');
    if (!el) return;
    try { el.scrollIntoView({ block: 'start' }); } catch (e) { window.scrollTo(0, el.offsetTop || 0); }
    el.classList.add('flash');
    setTimeout(function () { el.classList.remove('flash'); }, 1800);
  }

  function bmButtonsHtml(sn) {
    var b = bookmarkInfo();
    var out = '<button class="btn btn-ghost btn-sm" type="button" data-act="bookmark">' +
      ICONS.bookmark + ' احفظ موضعي</button>';
    if (b && b.s) {
      var sm2 = surahMeta(b.s);
      out += '<button class="btn btn-ghost btn-sm" type="button" data-act="bookmark-go">↩ موضعي' +
        (b.s === sn ? ' (ص ' + n(b.p) + ')' : '') + '</button>';
    }
    out += '<button class="btn btn-ghost btn-sm" type="button" data-act="go" data-href="#/quran">الفهرس</button>';
    return out;
  }

  function bookmarkCardHtml() {
    var b = bookmarkInfo();
    if (!b || !b.s || !b.p) return '';
    var sm = surahMeta(b.s);
    return '<div class="card bm-card">' +
      '<span class="bm-ic" aria-hidden="true">' + ICONS.bookmark + '</span>' +
      '<div class="grow"><div class="bm-line">موضعك المحفوظ: سورة ' + esc(sm ? sm.name : '') +
      ' — صفحة ' + n(b.p) + '</div>' +
      '<div class="bm-sub">اضغط للعودة إليه في لمحة</div></div>' +
      '<button class="btn btn-sm" type="button" data-act="bookmark-go">عُد إلى موضعي</button>' +
      '</div>';
  }

  function doBookmark() {
    var sn = parseInt(S.routeArg, 10);
    var sm = surahMeta(sn);
    var page = S.mushafPage || (sm && sm.pages[0][0]);
    if (!page) return;
    setBookmarkInfo({ s: sn, p: page, at: Date.now() });
    var rowEl = $('#mushafBmRow');
    if (rowEl) rowEl.innerHTML = bmButtonsHtml(sn);
    toast('حفظنا موضعك: سورة ' + (sm ? sm.name : '') + ' — صفحة ' + n(page));
  }

  function doBookmarkGo() {
    var b = bookmarkInfo();
    if (!b || !b.s || !b.p) { toast('لا يوجد موضع محفوظ بعد'); return; }
    if (S.route === 'surah' && parseInt(S.routeArg, 10) === b.s) {
      scrollToPage(b.p);
      return;
    }
    S.restorePage = b.p;
    location.hash = '#/surah/' + b.s;
  }

  function doPlaceGeo() {
    if (!navigator.geolocation) {
      S.placeEdit = true;
      refreshPrayer();
      toast('المتصفح لا يدعم تحديد الموقع — اختر مدينتك');
      return;
    }
    toast('جارٍ تحديد موقعك…');
    navigator.geolocation.getCurrentPosition(function (pos) {
      setPlaceInfo({
        lat: pos.coords.latitude, lng: pos.coords.longitude,
        label: 'موقعي', src: 'geo'
      });
      S.placeEdit = false;
      refreshPrayer();
      toast('ضبطنا مواقيت الصلاة على موقعك');
    }, function () {
      S.placeEdit = true;
      refreshPrayer();
      toast('تعذّر تحديد الموقع — اختر مدينتك من القائمة');
    }, { timeout: 10000, maximumAge: 3600000 });
  }

  function doPlaceCity(name) {
    var c = null;
    CITIES.forEach(function (x) { if (x[0] === name) c = x; });
    if (!c) return;
    setPlaceInfo({ lat: c[1], lng: c[2], label: c[0], src: 'city' });
    S.placeEdit = false;
    refreshPrayer();
    toast('ضبطنا المواقيت على ' + c[0]);
  }

  function doNotifAsk() {
    if (!notifSupported()) { toast('هذا المتصفح لا يدعم التنبيهات'); return; }
    var done = function (perm) {
      if (perm === 'granted') {
        toast('التنبيهات مفعّلة');
        notifyNow('تم تفعيل التنبيهات', 'سيصلك تذكير الصلاة والورد بإذن الله.');
      } else if (perm === 'denied') {
        toast('رفض المتصفح التنبيهات — سيظهر التذكير داخل الموقع فقط');
      } else {
        toast('لم يتم تفعيل التنبيهات');
      }
      refreshPrayer();
    };
    try {
      var p = window.Notification.requestPermission(done);
      if (p && p.then) p.then(done);
    } catch (e) { toast('تعذّر طلب الإذن'); }
  }

  function doNotifLater() {
    writeJSON(NOTIF_KEY, { later: Date.now() });
    refreshPrayer();
    toast('سنعيد السؤال لاحقًا — والتذكير داخل الموقع يعمل');
  }

  async function doRename(btn) {
    var input = $('#nameInput');
    if (!input) return;
    btn.disabled = true;
    try {
      await Store.rename(input.value);
      applyConfig();
      toast('تم تحديث الاسم');
    } catch (e) {
      toast('الاسم غير صالح، جرّب اسمًا من حرفين على الأقل');
    } finally {
      btn.disabled = false;
    }
  }

  async function doSignOut() {
    try { await Store.signOut(); } catch (e) { /* تجاهل */ }
    invalidateLogs();
    toast('تم تسجيل الخروج');
    location.hash = '#/browse';
    render();
  }

  function authMsg(html) {
    var box = $('#authMsg');
    if (box) box.innerHTML = html;
  }

  function authErrorText(e) {
    var m = String((e && (e.message || e.error_description)) || '');
    var code = String((e && e.code) || '');
    if (code === 'no_session') {
      return 'لم تُفتح الجلسة. إن كان لك حساب بهذا البريد فاختر «لديّ حساب»، وإن كنت جديدًا فأعد المحاولة بعد قليل.';
    }
    if (/invalid login credentials/i.test(m)) return 'البريد أو كلمة المرور غير صحيحة.';
    if (/email not confirmed/i.test(m)) {
      return 'هذا الحساب قديم أُنشئ برابط البريد ولم تُضبط له كلمة مرور. ادخل برابط البريد مرة واحدة، ثم عيّن كلمة مرور من صفحتك.';
    }
    if (/already registered|already been registered/i.test(m)) return 'هذا البريد مسجّل بالفعل — اختر «لديّ حساب».';
    if (/different from the old password/i.test(m)) return 'كلمة المرور الجديدة يجب أن تختلف عن الحالية.';
    if (/weak password|password is too weak/i.test(m)) return 'كلمة المرور ضعيفة — استخدم مزيجًا من حروف وأرقام.';
    if (/rate limit|too many/i.test(m)) return 'محاولات كثيرة في وقت قصير. انتظر دقيقة ثم أعد المحاولة.';
    if (/password/i.test(m) && /(least|short|length)/i.test(m)) return 'كلمة المرور قصيرة — استخدم 6 أحرف على الأقل.';
    if (/signups? (not allowed|disabled)|signup is disabled/i.test(m)) return 'التسجيل مغلق حاليًا في إعدادات المشروع.';
    return 'تعذّر إتمام العملية. تحقّق من الاتصال وحاول مرة أخرى.';
  }

  async function doSetPassword(btn) {
    var input = $('#pwInput');
    var box = $('#pwMsg');
    if (!input) return;
    var pw = input.value || '';
    if (pw.length < 6) { if (box) box.innerHTML = '<div class="err">كلمة المرور تحتاج 6 أحرف على الأقل.</div>'; return; }
    btn.disabled = true;
    if (box) box.innerHTML = '';
    try {
      await Store.setPassword(pw);
      input.value = '';
      toast('تم حفظ كلمة المرور — يمكنك الدخول بها من أي جهاز');
    } catch (e) {
      console.warn(e);
      if (box) box.innerHTML = '<div class="err">' + authErrorText(e) + '</div>';
    } finally {
      btn.disabled = false;
    }
  }

  async function doAuthSubmit(btn) {
    var signup = S.authTab !== 'in';
    var name = (($('#authName') || {}).value || '').trim();
    var email = (($('#authEmail') || {}).value || '').trim();
    var password = ($('#authPassword') || {}).value || '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { authMsg('<div class="err">اكتب بريدًا إلكترونيًا صحيحًا.</div>'); return; }
    if (signup && name.length < 2) { authMsg('<div class="err">اكتب اسمًا من حرفين على الأقل.</div>'); return; }
    if (password.length < 6) { authMsg('<div class="err">كلمة المرور تحتاج 6 أحرف على الأقل.</div>'); return; }
    btn.disabled = true;
    authMsg('');
    try {
      if (signup) await Store.signUp(email, password, name);
      else await Store.signInPassword(email, password);
      S.authDraft = { name: '', email: '' };
      toast(DEMO ? 'تم الدخول في الوضع التجريبي' : 'تم الدخول باسم ' + Store.user.name);
      location.hash = '#/log';
      render();
    } catch (e) {
      console.warn(e);
      authMsg('<div class="err">' + authErrorText(e) + '</div>');
    } finally {
      btn.disabled = false;
    }
  }

  async function doSendLink(btn) {
    var name = (($('#authName') || {}).value || '').trim();
    var email = (($('#authEmail') || {}).value || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { authMsg('<div class="err">اكتب بريدك الإلكتروني أولًا.</div>'); return; }
    btn.disabled = true;
    authMsg('');
    try {
      var res = await Store.sendMagicLink(email, name);
      if (res && res.demo) {
        toast('تم الدخول في الوضع التجريبي');
        location.hash = '#/log';
        render();
      } else {
        authMsg('<div class="ok-box">أرسلنا رابط الدخول إلى <b dir="ltr">' + esc(email) + '</b>.<br>' +
          'افتح الرسالة من نفس هذا الجهاز واضغط الرابط. الخادم المجاني يسمح برسالتين في الساعة، فإن تأخرت الرسالة فاستخدم كلمة المرور.</div>');
      }
    } catch (e) {
      console.warn(e);
      authMsg('<div class="err">' + authErrorText(e) + '</div>');
    } finally {
      btn.disabled = false;
    }
  }

  function onClick(e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    var act = el.getAttribute('data-act');
    if (act === 'go') { e.preventDefault(); location.hash = el.getAttribute('data-href'); return; }
    if (act === 'user-chip') { location.hash = Store.user ? '#/me' : '#/auth'; return; }
    if (act === 'theme') { toggleTheme(); return; }
    if (act === 'place-geo') { doPlaceGeo(); return; }
    if (act === 'place-edit') { S.placeEdit = !S.placeEdit; refreshPrayer(); return; }
    if (act === 'notif-ask') { doNotifAsk(); return; }
    if (act === 'notif-later') { doNotifLater(); return; }
    if (act === 'bookmark') { doBookmark(); return; }
    if (act === 'bookmark-go') { doBookmarkGo(); return; }
    if (act === 'collection') {
      S.collection = el.getAttribute('data-id');
      S.shown = PAGE_SIZE;
      $$('#chips .chip').forEach(function (c) { c.setAttribute('aria-pressed', c === el ? 'true' : 'false'); });
      if (S.collection !== 'all' && !allLoaded()) loadCollection(S.collection).then(paintBrowse);
      paintBrowse();
      return;
    }
    if (act === 'load-more') {
      S.shown += PAGE_SIZE;
      if (!allLoaded()) {
        var job = S.collection === 'all' ? loadAll() : loadCollection(S.collection);
        job.then(function () { if (S.route === 'browse') paintBrowse(); });
      }
      paintBrowse();
      return;
    }
    if (act === 'adh-set') { ADH.set = el.getAttribute('data-set'); paintAdhkar(); return; }
    if (act === 'dhikr-tap') { tapDhikr(el); return; }
    if (act === 'dhikr-src') {
      var box = document.getElementById('src' + el.getAttribute('data-i'));
      if (box) box.hidden = !box.hidden;
      return;
    }
    if (act === 'page-toggle') { togglePage(el); return; }
    if (act === 'save-wird') { doSaveWird(el); return; }
    if (act === 'rename') { doRename(el); return; }
    if (act === 'sign-out') { doSignOut(); return; }
    if (act === 'send-link') { doSendLink(el); return; }
    if (act === 'auth-submit') { doAuthSubmit(el); return; }
    if (act === 'set-password') { doSetPassword(el); return; }
    if (act === 'auth-tab') {
      var d = {
        name: (($('#authName') || {}).value || ''),
        email: (($('#authEmail') || {}).value || '')
      };
      S.authDraft = d;
      S.authTab = el.getAttribute('data-tab') === 'in' ? 'in' : 'up';
      render();
      return;
    }
    if (act === 'period') {
      S.period = el.getAttribute('data-period');
      $$('#periodChips .chip').forEach(function (c) { c.setAttribute('aria-pressed', c === el ? 'true' : 'false'); });
      mountBoard();
      return;
    }
  }

  /* ------------------------------- 15) التوجيه والتشغيل --------------------- */

  var ROUTES = {
    browse: viewBrowse, quran: viewQuran, surah: viewSurah, adhkar: viewAdhkar,
    log: viewLog, me: viewMe, leaderboard: viewBoard, auth: viewAuth
  };
  var MOUNTS = {
    browse: mountBrowse, quran: mountQuran, surah: mountSurah, adhkar: mountAdhkar,
    log: mountLog, me: mountMe, leaderboard: mountBoard, auth: mountAuth
  };

  function currentRoute() {
    var h = String(location.hash || '').replace(/^#\/?/, '').split('?')[0];
    var parts = h.split('/');
    S.routeArg = parts[1] || '';
    S.routeArg2 = parts[2] || '';
    var name = parts[0] || 'browse';
    return ROUTES[name] ? name : 'browse';
  }

  function saveOnExit() {
    var patch = { y: window.scrollY || 0 };
    if (S.route === 'surah') {
      patch.tab = 'surah';
      patch.surah = parseInt(S.routeArg, 10) || null;
      patch.page = S.mushafPage || null;
    } else if (S.route) {
      patch.tab = S.route;
    }
    savePos(patch);
  }

  function onFieldChange(e) {
    var t = e.target;
    if (t && t.id === 'citySel') doPlaceCity(t.value);
  }

  var lastRender = { name: null, arg: '', arg2: '' };

  function render() {
    var name = currentRoute();
    var sameSpot = lastRender.name === name && lastRender.arg === S.routeArg && lastRender.arg2 === S.routeArg2;
    applyConfig();
    var needAuth = name === 'log' || name === 'me';
    var view = $('#view');
    if (needAuth && !Store.user) {
      view.innerHTML = viewNeedAuth();
      S.route = name;
      renderTabs();
      return;
    }
    view.innerHTML = ROUTES[name]();
    view.classList.remove('view-in');
    void view.offsetWidth;
    view.classList.add('view-in');
    S.route = name;
    if (name !== 'surah') savePos({ tab: name });
    renderTabs();
    if (MOUNTS[name]) MOUNTS[name]();
    if (!sameSpot) window.scrollTo(0, 0);
    lastRender = { name: name, arg: S.routeArg, arg2: S.routeArg2 };
  }

  function setupPreviewData() {
    var books = window.PREVIEW_BOOKS || {};
    window.HD = window.HD || {};
    Object.keys(books).forEach(function (cid) {
      window.HD[cid + '-0'] = { c: cid, s: 0, items: books[cid] };
    });
  }

  function warmData() {
    // نُحمّل أول جزء من كل مجموعة فقط، ليبدأ الموقع سريعًا.
    return Promise.all(collections().map(function (c) { return loadShard(c.id, 0); }));
  }

  // بعد أن تظهر الصفحة، نُكمل تحميل بقية الأحاديث في الخلفية ليكون البحث كاملًا وفوريًا.
  // نتوقف إذا كان المتصفح يطلب ترشيد البيانات.
  function prefetchRest() {
    var conn = navigator.connection;
    if (conn && conn.saveData) return;
    loadAll().then(function () { if (S.route === 'browse') paintBrowse(); });
  }

  function boot() {
    initTheme();
    if (window.PREVIEW_BOOKS) setupPreviewData();
    var cs = collections();
    DATA.totalShards = cs.reduce(function (a, c) { return a + (c.shards || 0); }, 0);
    if (window.PREVIEW_BOOKS) DATA.totalShards = cs.length;

    // استعادة آخر موضع: التبويب، السورة، والصفحة — عند أي عودة إلى الموقع.
    var saved = posState();
    if (!location.hash) {
      var start = null;
      if (saved.tab === 'surah' && saved.surah) {
        S.restorePage = saved.page || null;
        start = '#/surah/' + saved.surah;
      } else if (saved.tab && ROUTES[saved.tab]) {
        start = '#/' + saved.tab;
      }
      // replaceState لا يطلق حدث hashchange، فلا تُرسم الصفحة مرتين وتفقد موضعها.
      if (start) {
        try { history.replaceState(null, '', start); } catch (e) { location.hash = start; }
      }
    }

    document.addEventListener('click', onClick);
    document.addEventListener('change', onFieldChange);
    window.addEventListener('hashchange', render);
    window.addEventListener('pagehide', saveOnExit);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') saveOnExit();
    });

    function start() {
      render();
      prayerWatch();
      setInterval(prayerWatch, 30000);
      khLoad();
      warmData().then(function () {
        if (S.route === 'browse') paintBrowse();
        setTimeout(prefetchRest, 2500);
      });
    }

    Store.init().then(start).catch(function (e) {
      console.warn(e);
      start();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
