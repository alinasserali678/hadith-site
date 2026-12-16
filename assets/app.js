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
    adhkar: ['ذكر واحد', 'ذكران', 'أذكار', 'ذكرًا']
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

  function absorb(key) {
    var pack = window.HD && window.HD[key];
    if (!pack || DATA.loaded[key]) return;
    DATA.loaded[key] = true;
    DATA.loadedShards += 1;
    var arr = DATA.byCol[pack.c] || (DATA.byCol[pack.c] = []);
    pack.items.forEach(function (it) {
      var item = { c: pack.c, num: it[0], text: it[1] };
      arr.push(item);
      DATA.items.push(item);
    });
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

    signIn: async function (email, name) {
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
    q: '',
    collection: 'all',
    shown: PAGE_SIZE,
    logDate: todayISO(),
    period: 'week',
    board: null,
    boardLoading: false,
    logs: null,
    logsFrom: null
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
    cup: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 5H5.5a2.5 2.5 0 0 0 2.5 4"/><path d="M16 5h2.5a2.5 2.5 0 0 1-2.5 4"/><path d="M12 13v4"/><path d="M8.5 20h7"/></svg>'
  };

  var TABS = [
    { id: 'browse', label: 'الأحاديث', icon: 'book' },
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

  /* ------------------------------- 9) صفحة الأحاديث ------------------------- */

  function hadithCard(it) {
    var btn = Store.user
      ? '<button class="btn btn-ghost btn-sm" data-act="read-one">سجّل قراءة هذا الحديث</button>'
      : '<button class="btn btn-ghost btn-sm" data-act="go" data-href="#/auth">سجّل الدخول لتسجيل قراءتك</button>';
    return '<article class="card hadith-card">' +
      '<div class="hadith-head">' +
      '<span class="badge">' + esc(colName(it.c)) + '</span>' +
      '<span class="hadith-num">الحديث ' + n(it.num) + '</span>' +
      '</div>' +
      '<p class="hadith-text">' + esc(it.text) + '</p>' +
      '<div class="hadith-foot">' + btn + '</div>' +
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
      '<div class="card"><div class="section-title">سجلّ اليوم</div>' +
      '<p class="section-sub">سجّل ما أنجزته اليوم، وستُضاف نقاطه إلى حسابك في المسابقة.</p>' +
      '<div id="logForm"><div class="skeleton" style="height:180px;margin-top:10px"></div></div></div>' +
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
      '<div class="stepper">' +
      '<button class="step-btn" type="button" data-act="step" data-field="h" data-dir="1" aria-label="زيادة الأحاديث">+</button>' +
      '<input id="inH" type="number" inputmode="numeric" min="0" max="' + MAX_HADITH + '" value="' + (cur.h || 0) + '" aria-label="عدد الأحاديث">' +
      '<button class="step-btn" type="button" data-act="step" data-field="h" data-dir="-1" aria-label="إنقاص الأحاديث">−</button>' +
      '</div></div>' +

      '<div class="log-item">' +
      '<div class="lbl">صفحات القرآن <small>كل صفحة = ' + n(PTS.page) + ' نقاط</small></div>' +
      '<div class="stepper">' +
      '<button class="step-btn" type="button" data-act="step" data-field="p" data-dir="1" aria-label="زيادة الصفحات">+</button>' +
      '<input id="inP" type="number" inputmode="numeric" min="0" max="' + MAX_PAGES + '" value="' + (cur.p || 0) + '" aria-label="عدد صفحات القرآن">' +
      '<button class="step-btn" type="button" data-act="step" data-field="p" data-dir="-1" aria-label="إنقاص الصفحات">−</button>' +
      '</div></div>' +

      '<div class="log-item">' +
      '<div class="lbl">أذكار الصباح <small>' + n(PTS.morning) + ' نقطة</small></div>' +
      '<label class="switch"><input type="checkbox" id="inM"' + (cur.m ? ' checked' : '') + ' aria-label="أذكار الصباح"><span class="track"></span></label>' +
      '</div>' +

      '<div class="log-item">' +
      '<div class="lbl">أذكار المساء <small>' + n(PTS.evening) + ' نقطة</small></div>' +
      '<label class="switch"><input type="checkbox" id="inE"' + (cur.e ? ' checked' : '') + ' aria-label="أذكار المساء"><span class="track"></span></label>' +
      '</div>' +

      '<div class="row-between" style="margin-top:16px">' +
      '<span class="points-pill">نقاط اليوم <b id="dayPoints">' + n(scoreOf(cur)) + '</b></span>' +
      '<button class="btn" type="button" data-act="save-log" id="saveLogBtn">حفظ السجل</button>' +
      '</div>';

    $('#logDate').addEventListener('change', function (e) {
      S.logDate = e.target.value;
      paintLog(rows);
    });
    ['inH', 'inP', 'inM', 'inE'].forEach(function (id) {
      var el = $('#' + id);
      if (el) el.addEventListener('input', updateDayPoints);
      if (el) el.addEventListener('change', updateDayPoints);
    });
    updateDayPoints();
    paintWeek(rows);
  }

  function readForm() {
    return {
      date: S.logDate,
      h: Math.max(0, Math.min(MAX_HADITH, parseInt($('#inH') ? $('#inH').value : 0, 10) || 0)),
      p: Math.max(0, Math.min(MAX_PAGES, parseInt($('#inP') ? $('#inP').value : 0, 10) || 0)),
      m: $('#inM') ? $('#inM').checked : false,
      e: $('#inE') ? $('#inE').checked : false
    };
  }

  function updateDayPoints() {
    var el = $('#dayPoints');
    if (el) el.textContent = n(scoreOf(readForm()));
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
      html += '<p class="small muted">لا يوجد سجل بعد هذا الأسبوع. ابدأ بتسجيل يومك.</p>';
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
      '<p class="section-sub" style="margin-bottom:0">مجموع نقاطك في المسابقة</p>' +
      '</div>' +

      '<div class="stats">' +
      statCard('هذا الأسبوع', wk) + statCard('هذا الشهر', mo) + statCard('هذه السنة', yr) +
      '</div>' +

      '<div class="card streak-card">' +
      '<span class="streak-flame" aria-hidden="true">◆</span>' +
      '<div class="grow"><div class="streak-num">' + n(st) + '</div>' +
      '<div class="streak-txt">' + (st === 1 ? 'يوم متصل' : 'أيام متصلة') + ' فيها نشاط</div></div>' +
      '</div>' +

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

      '<div class="card"><button class="btn btn-ghost btn-block" type="button" data-act="sign-out">تسجيل الخروج</button></div>';
  }

  function mountMe() {
    myLogs().then(paintMe).catch(function (e) { console.warn(e); toast('تعذّر تحميل بياناتك'); });
  }

  /* ------------------------------- 12) المتصدرون ---------------------------- */

  var PERIODS = [['week', 'هذا الأسبوع'], ['month', 'هذا الشهر'], ['year', 'هذه السنة']];

  function periodRange(period) {
    var now = new Date();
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
      '<table class="score-table">' +
      '<tr><th>العمل</th><th>النقاط</th></tr>' +
      '<tr><td>كل حديث تقرأه</td><td>' + n(PTS.hadith) + '</td></tr>' +
      '<tr><td>كل صفحة قرآن</td><td>' + n(PTS.page) + '</td></tr>' +
      '<tr><td>أذكار الصباح (لكل يوم)</td><td>' + n(PTS.morning) + '</td></tr>' +
      '<tr><td>أذكار المساء (لكل يوم)</td><td>' + n(PTS.evening) + '</td></tr>' +
      '</table>' +
      '<p class="small muted" style="margin-top:10px">تُجمع نقاطك في كل فترة على حدة: الأسبوع يبدأ السبت وينتهي الجمعة، والشهر والسنة ميلاديان. ' +
      'الفائز هو صاحب أعلى مجموع نقاط في الفترة، ويظهر اسمه في الأعلى. عند التعادل يتساوى الترتيب.</p>' +
      '</details>' +
      '</div>';
  }

  function paintBoard(rows) {
    var range = periodRange(S.period);
    var label = S.period === 'week' ? 'فائز الأسبوع' : (S.period === 'month' ? 'متصدر الشهر' : 'متصدر السنة');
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
        winnerEl.innerHTML = '<div class="card center"><div class="section-title">لا يوجد فائز بعد</div>' +
          '<p class="small muted">لم يسجّل أحد نشاطًا في هذه الفترة. كن أول من يسجّل.</p>' +
          '<button class="btn btn-block" style="margin-top:14px" data-act="go" data-href="#/log">سجّل يومك</button></div>';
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

    var periodName = S.period === 'week' ? 'هذا الأسبوع' : (S.period === 'month' ? 'هذا الشهر' : 'هذه السنة');
    card.innerHTML = '<div class="card"><div class="section-title">ترتيب ' + periodName + '</div>' +
      '<div class="section-sub">من ' + fmtDate(range.from) + ' إلى ' + fmtDate(range.to) + '</div>' +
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
    return '<div class="stack">' +
      '<div class="card"><div class="section-title">تسجيل الدخول</div>' +
      '<p class="section-sub">أدخل اسمك وبريدك، وسنرسل لك رابطًا للدخول بلا كلمة مرور. أول دخول ينشئ حسابك تلقائيًا.</p>' +
      '<label class="field"><span class="field-label">الاسم الذي يظهر في المتصدرين</span>' +
      '<input class="input" id="authName" maxlength="40" autocomplete="name" placeholder="مثال: أحمد المصري"></label>' +
      '<label class="field"><span class="field-label">البريد الإلكتروني</span>' +
      '<input class="input" id="authEmail" type="email" inputmode="email" autocomplete="email" dir="ltr" style="text-align:left" placeholder="name@example.com"></label>' +
      '<button class="btn btn-block" style="margin-top:16px" type="button" data-act="send-link" id="sendLinkBtn">أرسل رابط الدخول</button>' +
      '<div id="authMsg"></div>' +
      '</div>' +
      '<p class="tiny muted center">اسمك ونقاطك تظهر للآخرين في لوحة المتصدرين. تفاصيل أيامك تبقى خاصة بك.</p>' +
      '</div>';
  }

  function mountAuth() { /* لا شيء */ }

  /* ------------------------------- 14) الأفعال ------------------------------ */

  async function doStep(el) {
    var field = el.getAttribute('data-field');
    var dir = parseInt(el.getAttribute('data-dir'), 10) || 0;
    var input = field === 'h' ? $('#inH') : $('#inP');
    if (!input) return;
    var max = field === 'h' ? MAX_HADITH : MAX_PAGES;
    var v = (parseInt(input.value, 10) || 0) + dir;
    input.value = Math.max(0, Math.min(max, v));
    updateDayPoints();
  }

  async function doSaveLog(btn) {
    var row = readForm();
    btn.disabled = true;
    try {
      await Store.saveLog(row);
      invalidateLogs();
      toast('تم حفظ سجل ' + fmtDate(parseISO(row.date)));
      var rows = await myLogs(true);
      paintLog(rows);
    } catch (e) {
      console.warn(e);
      toast('تعذّر الحفظ، حاول مرة أخرى');
    } finally {
      btn.disabled = false;
    }
  }

  async function doReadOne(btn) {
    if (!Store.user) { location.hash = '#/auth'; return; }
    var t = todayISO();
    btn.disabled = true;
    try {
      var rows = await myLogs();
      var cur = rows.filter(function (r) { return r.date === t; })[0] || { date: t, h: 0, p: 0, m: false, e: false };
      await Store.saveLog({ date: t, h: (cur.h || 0) + 1, p: cur.p || 0, m: cur.m, e: cur.e });
      invalidateLogs();
      toast('سُجّل حديث واحد في سجل اليوم');
    } catch (e) {
      console.warn(e);
      toast('تعذّر الحفظ، حاول مرة أخرى');
    } finally {
      btn.disabled = false;
    }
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

  async function doSendLink(btn) {
    var name = ($('#authName') || {}).value || '';
    var email = ($('#authEmail') || {}).value || '';
    var box = $('#authMsg');
    name = name.trim();
    email = email.trim();
    if (name.length < 2) { box.innerHTML = '<div class="err">اكتب اسمًا من حرفين على الأقل.</div>'; return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { box.innerHTML = '<div class="err">اكتب بريدًا إلكترونيًا صحيحًا.</div>'; return; }
    btn.disabled = true;
    box.innerHTML = '';
    try {
      var res = await Store.signIn(email, name);
      if (res && res.demo) {
        toast('تم الدخول في الوضع التجريبي');
        location.hash = '#/log';
        render();
      } else {
        box.innerHTML = '<div class="ok-box">أرسلنا رابط الدخول إلى <b dir="ltr">' + esc(email) + '</b>.<br>' +
          'افتح الرسالة من نفس هذا الجهاز واضغط الرابط. إن لم تجدها، تفقّد مجلد الرسائل غير المرغوبة.</div>';
      }
    } catch (e) {
      console.warn(e);
      box.innerHTML = '<div class="err">تعذّر إرسال الرابط. تحقّق من البريد ومن إعدادات الموقع، ثم حاول مرة أخرى.</div>';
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
    if (act === 'step') { doStep(el); return; }
    if (act === 'save-log') { doSaveLog(el); return; }
    if (act === 'read-one') { doReadOne(el); return; }
    if (act === 'rename') { doRename(el); return; }
    if (act === 'sign-out') { doSignOut(); return; }
    if (act === 'send-link') { doSendLink(el); return; }
    if (act === 'period') {
      S.period = el.getAttribute('data-period');
      $$('#periodChips .chip').forEach(function (c) { c.setAttribute('aria-pressed', c === el ? 'true' : 'false'); });
      mountBoard();
      return;
    }
  }

  /* ------------------------------- 15) التوجيه والتشغيل --------------------- */

  var ROUTES = { browse: viewBrowse, log: viewLog, me: viewMe, leaderboard: viewBoard, auth: viewAuth };
  var MOUNTS = { browse: mountBrowse, log: mountLog, me: mountMe, leaderboard: mountBoard, auth: mountAuth };

  function currentRoute() {
    var h = String(location.hash || '').replace(/^#\/?/, '').split('?')[0];
    return ROUTES[h] ? h : 'browse';
  }

  function render() {
    var name = currentRoute();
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
    S.route = name;
    renderTabs();
    if (MOUNTS[name]) MOUNTS[name]();
    window.scrollTo(0, 0);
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
    if (window.PREVIEW_BOOKS) setupPreviewData();
    var cs = collections();
    DATA.totalShards = cs.reduce(function (a, c) { return a + (c.shards || 0); }, 0);
    if (window.PREVIEW_BOOKS) DATA.totalShards = cs.length;

    document.addEventListener('click', onClick);
    window.addEventListener('hashchange', render);

    function start() {
      render();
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
