/* 근본 — 책 관리: 데이터 계층 + 관리 화면
   저장소(db): books/<id> 문서 하나가 책 한 권, config/main 이 선반 설정.
   메인 화면은 window.GBData 로 같은 데이터를 읽어, 저장된 세로·두께로 책을 떨어뜨린다.
   크기 표기: w 가로, h 세로, d 두께 (mm). wS/hS/dS 는 그 값의 근거: 'c' 확인, 'e' 추정, '' 없음. */
(function () {
  'use strict';

  /* ================= 크기 추출·추정 (순수 함수) ================= */
  var FORMATS = [
    { name: '국배판(A4)', w: 210, h: 297, re: /국배판|(^|[^A-Za-z0-9])A4(?![0-9])/i },
    { name: '사륙배판(B5)', w: 188, h: 257, re: /사륙배판|4\s*[·x×*]?\s*6\s*배판|(^|[^A-Za-z0-9])B5(?![0-9])/i },
    { name: '크라운판', w: 176, h: 248, re: /크라운판/ },
    { name: '신국판', w: 152, h: 225, re: /신국판/ },
    { name: '국판(A5)', w: 148, h: 210, re: /국판|(^|[^A-Za-z0-9])A5(?![0-9])/i },
    { name: '사륙판(B6)', w: 127, h: 188, re: /사륙판|4\s*[·x×*]?\s*6\s*판|(^|[^A-Za-z0-9])B6(?![0-9])/i },
    { name: '국반판(A6)', w: 105, h: 148, re: /국반판|(^|[^A-Za-z0-9])A6(?![0-9])/i }
  ];
  var MM_PER_PAGE = 0.055;   // 쪽당 두께 가정 (80~100g 종이 한 장 0.1~0.12mm의 절반)
  var COVER_MM = 2;          // 앞뒤 표지 두께 가정

  function round1(n) { return Math.round(n * 10) / 10; }

  /* 서점 상품 정보나 도서관 서지 문자열에서 치수와 쪽수를 읽는다.
     예) "256쪽 | 152*225*20mm" → 가로 152, 세로 225, 두께 20, 256쪽
         "128 p. : 삽화 ; 26 cm"  → 세로 260, 128쪽 (세로만)
         "21 × 28 × 0.8 cm"       → 가로 210, 세로 280, 두께 8 */
  function parseSize(text) {
    var out = { w: null, h: null, d: null, pages: null, hOnly: false, format: null, notes: [] };
    if (!text) return out;
    var t = String(text).replace(/㎜/g, 'mm').replace(/㎝/g, 'cm').replace(/[＊✕╳]/g, '*');
    var m = t.match(/(\d{2,4})\s*(?:쪽|면|pages?(?![a-z])|p(?![a-z])\.?)/i) || t.match(/(?:^|[^a-z])p\.?\s*(\d{2,4})(?!\d)/i);
    if (m) out.pages = +m[1];

    var num = '(?:[whdWHD]\\s*)?(\\d{1,3}(?:\\.\\d+)?)';
    var sep = '\\s*(?:cm|mm)?\\s*[*x×X]\\s*';
    var m3 = t.match(new RegExp(num + sep + num + '(?:' + sep + num + ')?\\s*(mm|cm)?', 'i'));
    if (m3) {
      var a = +m3[1], b = +m3[2], c = m3[3] != null ? +m3[3] : null, unit = (m3[4] || '').toLowerCase();
      if (!unit) unit = (a < 60 && b < 60) ? 'cm' : 'mm';
      var k = unit === 'cm' ? 10 : 1;
      a *= k; b *= k; if (c != null) c *= k;
      if (a >= 60 && a <= 600 && b >= 60 && b <= 600) {
        out.w = round1(a); out.h = round1(b);
        if (c != null && c > 0 && c <= 150) out.d = round1(c);
        out.notes.push('치수 표기에서 읽음');
      }
    }
    if (out.d == null) {
      var md = t.match(/두께\s*[:：]?\s*(\d{1,3}(?:\.\d+)?)\s*(mm|cm)/i);
      if (md) { out.d = round1(+md[1] * (md[2].toLowerCase() === 'cm' ? 10 : 1)); out.notes.push('두께 표기에서 읽음'); }
    }
    if (out.h == null) {
      var mh = t.match(/(\d{2}(?:\.\d)?)\s*cm/i);
      if (mh) { out.h = round1(+mh[1] * 10); out.hOnly = true; out.notes.push('세로만 읽음 (도서관 서지의 cm는 올림한 값)'); }
    }
    if (out.h == null) {
      for (var i = 0; i < FORMATS.length; i++) {
        if (FORMATS[i].re.test(t)) { out.format = FORMATS[i].name; out.w = FORMATS[i].w; out.h = FORMATS[i].h; out.notes.push(FORMATS[i].name + ' 표준 치수'); break; }
      }
    }
    return out;
  }

  /* 빠진 값을 가정으로 채운다. 채운 값과 그 근거 문장을 돌려준다(저장은 호출한 쪽에서). */
  function estimate(b) {
    var patch = {}, basis = [];
    if (!(b.w > 0) && b.h > 0) {
      var best = null;
      for (var i = 0; i < FORMATS.length; i++) {
        var gap = b.h - FORMATS[i].h;           // 도서관 서지는 올림이라 실제 세로가 조금 작다
        if (gap >= -2 && gap <= 9 && (!best || Math.abs(gap) < Math.abs(b.h - best.h))) best = FORMATS[i];
      }
      if (best) { patch.w = best.w; basis.push('가로: 세로 ' + b.h + 'mm에 가까운 ' + best.name + ' ' + best.w + '×' + best.h + '으로 가정'); }
      else { patch.w = Math.round(b.h * 0.7); basis.push('가로: 세로의 0.7배로 가정'); }
      patch.wS = 'e';
    }
    if (!(b.d > 0)) {
      if (b.spineW > 0 && b.spineH > 0 && b.h > 0) {
        var r = Math.min(b.spineW, b.spineH) / Math.max(b.spineW, b.spineH);
        patch.d = round1(b.h * r); patch.dS = 'e';
        basis.push('두께: 책등 이미지 비율(1:' + round1(1 / r) + ') × 세로 ' + b.h + 'mm');
      } else if (b.pages > 0) {
        patch.d = round1(b.pages * MM_PER_PAGE + COVER_MM); patch.dS = 'e';
        basis.push('두께: ' + b.pages + '쪽 × ' + MM_PER_PAGE + 'mm + 표지 ' + COVER_MM + 'mm');
      }
    }
    return { patch: patch, basis: basis };
  }

  function sizeState(b) {            // 선반에 필요한 값은 세로와 두께
    if (!(b.h > 0) || !(b.d > 0)) return 'none';
    return (b.hS === 'e' || b.dS === 'e') ? 'est' : 'ok';
  }

  var GBSize = { FORMATS: FORMATS, parseSize: parseSize, estimate: estimate, sizeState: sizeState, MM_PER_PAGE: MM_PER_PAGE, COVER_MM: COVER_MM };
  if (typeof module !== 'undefined' && module.exports) { module.exports = GBSize; }
  if (typeof window === 'undefined') return;
  window.GBSize = GBSize;

  /* ================= 데이터 계층 ================= */
  var DECADES = [1970, 1980, 1990, 2000, 2010, 2020];
  var KINDS = ['단행본', '잡지', '학술지', '도록', '작품집', '구술집', '웹', '기타'];
  var SCALE = 0.9;          // 1mm = 0.9px. A4 세로 297mm가 선반 폭 287px 안에 눕는 배율
  var SHELF_H = 830;        // 선반 높이(px)
  var GAP_PX = 4;           // 쌓였을 때 책 사이 틈(px)
  var DEFAULT_D = 12;       // 두께를 모를 때 임시로 쓰는 값(mm)
  var DEFAULT_H = 225;      // 세로를 모를 때 임시로 쓰는 값(mm)

  var S = { db: null, user: null, assets: null, downloads: null, canEdit: false,
    books: [], config: { thick: 1, fill: true }, loaded: false, failed: false, slow: false,
    urls: {}, filter: 'all', editing: null, draft: null, msg: '', busy: false };
  var waiters = [];

  function waitClaude(ms) {
    return new Promise(function (res) {
      var t0 = Date.now();
      (function tick() {
        if (window.claude && typeof window.claude.use === 'function') return res(window.claude);
        if (Date.now() - t0 > ms) return res(null);
        setTimeout(tick, 60);
      })();
    });
  }
  function cap(name) {
    return waitClaude(4000).then(function (c) {
      if (!c) return null;
      return Promise.resolve().then(function () { return c.use(name); }).catch(function () { return null; });
    });
  }
  function num(v) { var n = typeof v === 'number' ? v : parseFloat(v); return isFinite(n) && n > 0 ? n : null; }
  function str(v) { return typeof v === 'string' ? v : (v == null ? '' : String(v)); }
  function flag(v) { return v === 'c' || v === 'e' ? v : ''; }
  function norm(id, x) {
    x = x || {};
    var dec = +x.decade; if (DECADES.indexOf(dec) < 0) dec = 0;
    return { id: id, title: str(x.title), by: str(x.by), pub: str(x.pub), yearText: str(x.yearText), decade: dec,
      kind: str(x.kind) || '단행본', field: str(x.field), onShelf: x.onShelf !== false,
      w: num(x.w), h: num(x.h), d: num(x.d), wS: flag(x.wS), hS: flag(x.hS), dS: flag(x.dS),
      pages: num(x.pages), sizeBasis: str(x.sizeBasis), sizeSrc: str(x.sizeSrc),
      spine: /^[A-Za-z0-9_.~:@+-]{1,200}$/.test(str(x.spine)) ? str(x.spine) : '', spineW: num(x.spineW), spineH: num(x.spineH), spineFlip: x.spineFlip === true,
      order: typeof x.order === 'number' ? x.order : 9999, memo: str(x.memo),
      cover: /^[A-Za-z0-9_.~:@+-]{1,200}$/.test(str(x.cover)) ? str(x.cover) : '', coverW: num(x.coverW), coverH: num(x.coverH), aid: num(x.aid), src: /^https:\/\//.test(str(x.src)) ? str(x.src) : '' };
  }
  function sortBooks(a, b) {
    var da = a.decade || 99999, dbb = b.decade || 99999;
    return da - dbb || a.order - b.order || a.title.localeCompare(b.title, 'ko');
  }
  function flush() { var w = waiters; waiters = []; w.forEach(function (f) { f(); }); }
  function snapshot() { return S.loaded && !S.failed ? { books: S.books.slice(), config: S.config } : null; }

  function init() {
    if (window.__GB_STATIC) {   // GitHub 등 정적 배포본: 내보낸 data.js에서 읽는다
      S.books = (window.__GB_STATIC.books || []).map(function (b) { return norm(b.id, b); }).sort(sortBooks);
      S.config = window.__GB_STATIC.config || S.config; S.loaded = true; flush(); return;
    }
    Promise.all([cap('db'), cap('user')]).then(function (r) {
      S.db = r[0]; S.user = r[1];
      var edit = S.user ? Promise.resolve(S.user.canEdit()).catch(function () { return false; }) : Promise.resolve(false);
      return edit.then(function (ok) { S.canEdit = !!ok; });
    }).then(function () {
      if (!S.db) { S.loaded = true; S.failed = true; flush(); render(); return; }
      var timer = setTimeout(function () { if (!S.loaded) { S.slow = true; render(); } }, 10000);
      S.db.collection('books').limit(1000).onSnapshot(function (snap) {
        S.books = snap.docs.map(function (d) { return norm(d.id, d.data()); }).sort(sortBooks);
        if (!snap.metadata || !snap.metadata.fromCache) { clearTimeout(timer); S.slow = false; }
        S.loaded = true; flush(); render();
      }, function () { clearTimeout(timer); S.loaded = true; S.failed = true; flush(); render(); });
      S.db.doc('config/main').onSnapshot(function (d) {
        if (d.exists) { var c = d.data() || {}; S.config = { thick: num(c.thick) || 1, fill: c.fill !== false }; render(); }
      }, function () {});
      if (S.canEdit) {
        var btn = document.getElementById('cms-open'); if (btn) btn.hidden = false;
        cap('assets').then(function (a) { S.assets = a; render(); });
        cap('downloads').then(function (d) { S.downloads = d; render(); });
        if (location.hash === '#books') openCms();
      }
    });
  }

  function assetUrl(id) { if (window.__GB_STATIC) return 'img/' + id + '.jpg'; return S.urls[id] || ('/_blob/' + id); }
  /* 선반에 실제로 놓이는 크기(px). 값이 없으면 임시 크기를 쓴다. */
  function shelfSize(b, cfg) {
    var T = (cfg && cfg.thick) || 1;
    return { len: Math.min(274, (b.h > 0 ? b.h : DEFAULT_H) * SCALE), th: Math.max(3, (b.d > 0 ? b.d : DEFAULT_D) * SCALE * T) };
  }
  function shelfBooks(dec) { return S.books.filter(function (b) { return b.decade === dec && b.onShelf && b.kind !== '웹'; }); }

  window.GBData = {
    ready: function (ms) {
      if (S.loaded) return Promise.resolve(snapshot());
      return new Promise(function (res) {
        var done = false, fin = function () { if (!done) { done = true; res(snapshot()); } };
        waiters.push(fin); setTimeout(fin, ms || 2500);
      });
    },
    snapshot: snapshot, shelfBooks: shelfBooks, shelfSize: shelfSize, assetUrl: assetUrl,
    SCALE: SCALE, GAP_PX: GAP_PX, DECADES: DECADES
  };

  /* ================= 관리 화면 ================= */
  function $(s) { return document.querySelector(s); }
  function el(tag, props, kids) {
    var e = document.createElement(tag), k;
    if (props) for (k in props) {
      var v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'hidden' || k === 'disabled' || k === 'type' || k === 'id' || k === 'href' || k === 'src' || k === 'title' || k === 'placeholder' || k === 'htmlFor' || k === 'colSpan' || k === 'rows' || k === 'selected') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    if (kids != null) (Array.isArray(kids) ? kids : [kids]).forEach(function (c) {
      if (c == null || c === false) return;
      e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return e;
  }
  function fmt(n) { return n == null ? '' : String(round1(n)); }
  function say(m) { S.msg = m || ''; var s = $('#c-msg'); if (s) { s.textContent = S.msg; s.hidden = !S.msg; } }

  function openCms() {
    var c = $('#cms'); if (!c) return;
    c.hidden = false; document.documentElement.classList.add('cms-on');
    try { if (location.hash !== '#books') location.hash = 'books'; } catch (e) {}
    render();
  }
  function closeCms() {
    var c = $('#cms'); if (!c) return;
    c.hidden = true; document.documentElement.classList.remove('cms-on'); S.editing = null; S.draft = null;
    try { if (location.hash === '#books') location.hash = ''; } catch (e) {}
    if (window.GBApp && window.GBApp.show) window.GBApp.show('main');
  }

  function decadeStats(dec) {
    var list = shelfBooks(dec), ok = 0, est = 0, none = 0, mm = 0, px = 0;
    list.forEach(function (b) {
      var st = sizeState(b); if (st === 'ok') ok++; else if (st === 'est') est++; else none++;
      mm += b.d > 0 ? b.d : DEFAULT_D; px += shelfSize(b, S.config).th + GAP_PX;
    });
    return { n: list.length, ok: ok, est: est, none: none, mm: mm, px: px };
  }

  function render() {
    var root = $('#cms'); if (!root || root.hidden) return;
    var status = $('#c-status');
    if (status) status.textContent = !S.loaded ? (S.slow ? '저장소에서 아직 응답이 없습니다. 연결되면 자동으로 표시됩니다.' : '불러오는 중')
      : S.failed ? '저장소에 연결되지 않았습니다. claude.ai에 로그인한 상태로 열어 주세요.'
      : S.slow ? '표시된 내용이 최신이 아닐 수 있습니다.' : (S.canEdit ? '' : '보기 전용');
    renderSummary(); renderTabs(); renderSettings(); renderTable(); renderActions();
    if (S.editing && !$('#c-editor').firstChild) renderEditor();
    $('#c-editor').hidden = !S.editing;
  }

  function renderSummary() {
    var box = $('#c-summary'); box.textContent = '';
    DECADES.forEach(function (dec) {
      var st = decadeStats(dec), pct = Math.min(100, Math.round(st.px / SHELF_H * 100));
      box.appendChild(el('button', { class: 'c-tile' + (S.filter === dec ? ' on' : ''), type: 'button', onclick: function () { S.filter = S.filter === dec ? 'all' : dec; render(); } }, [
        el('div', { class: 'c-tile-top' }, [el('strong', { text: dec + '년대' }), el('span', { class: 'num', text: st.n + '권' })]),
        el('div', { class: 'c-meter', title: '쌓였을 때 예상 높이 ' + Math.round(st.px) + 'px / 선반 ' + SHELF_H + 'px' }, el('i', { style: 'width:' + pct + '%' })),
        el('div', { class: 'c-tile-line num', text: st.n ? ('예상 높이 ' + Math.round(st.px) + 'px · 선반의 ' + pct + '%') : '책 없음' }),
        el('div', { class: 'c-tile-pills' }, st.n ? [
          el('span', { class: 'pill ok', text: '확인 ' + st.ok }), el('span', { class: 'pill est', text: '추정 ' + st.est }), el('span', { class: 'pill none', text: '없음 ' + st.none })
        ] : null)
      ]));
    });
  }

  function renderTabs() {
    var box = $('#c-tabs'); box.textContent = '';
    var opts = [['all', '전체 ' + S.books.length]].concat(DECADES.map(function (d) { return [d, String(d)]; }));
    if (S.books.some(function (b) { return !b.decade; })) opts.push([0, '연대 없음']);
    opts.push(['todo', '크기 없음']);
    opts.forEach(function (o) {
      box.appendChild(el('button', { type: 'button', class: 'c-tab' + (S.filter === o[0] ? ' on' : ''), text: o[1], onclick: function () { S.filter = o[0]; render(); } }));
    });
  }

  function renderSettings() {
    var box = $('#c-settings'); box.textContent = '';
    var sel = el('select', { id: 'c-thick', disabled: !S.canEdit, onchange: function () { saveConfig({ thick: +sel.value, fill: S.config.fill }); } },
      [1, 1.5, 2, 3].map(function (v) { return el('option', { value: String(v), selected: S.config.thick === v, text: v === 1 ? '실제 비율' : v + '배' }); }));
    var chk = el('input', { type: 'checkbox', id: 'c-fill', checked: S.config.fill, disabled: !S.canEdit, onchange: function () { saveConfig({ thick: S.config.thick, fill: chk.checked }); } });
    box.appendChild(el('label', { class: 'c-set', htmlFor: 'c-thick' }, ['선반에서 책 두께 ', sel]));
    box.appendChild(el('label', { class: 'c-set', htmlFor: 'c-fill' }, [chk, ' 책이 없는 연대는 임시 책으로 채우기']));
    box.appendChild(el('span', { class: 'c-note', text: '배율 1mm = ' + SCALE + 'px. 선반에는 세로와 두께가 쓰입니다.' }));
  }

  function renderActions() {
    var box = $('#c-actions'); box.textContent = '';
    if (S.canEdit && !S.failed) {
      box.appendChild(el('button', { type: 'button', class: 'c-btn pri', text: '책 추가', onclick: function () { startEdit('new'); } }));
      box.appendChild(el('button', { type: 'button', class: 'c-btn', text: '여러 권 붙여넣기', onclick: function () { $('#c-paste').hidden = !$('#c-paste').hidden; } }));
    }
    box.appendChild(el('button', { type: 'button', class: 'c-btn', text: S.downloads ? 'JSON 내려받기' : 'JSON 복사', onclick: function () { exportData('json'); } }));
    box.appendChild(el('button', { type: 'button', class: 'c-btn', text: S.downloads ? 'CSV 내려받기' : 'CSV 복사', onclick: function () { exportData('csv'); } }));
  }

  function visibleBooks() {
    return S.books.filter(function (b) {
      if (S.filter === 'all') return true;
      if (S.filter === 'todo') return b.onShelf && b.kind !== '웹' && sizeState(b) === 'none';
      return b.decade === S.filter;
    });
  }
  /* 표에서는 책등을 눕힌 모양으로 보여 준다 (선반에서 보이는 방향과 같게) */
  function spineThumb(b) {
    var W = 96, portrait = !(b.spineW > 0 && b.spineH > 0) || b.spineH >= b.spineW;
    var long = Math.max(b.spineW || 20, b.spineH || 1), short = Math.min(b.spineW || 20, b.spineH || 1);
    var H = Math.max(6, Math.min(40, Math.round(W * short / long)));
    var st = portrait
      ? 'width:' + H + 'px;height:' + W + 'px;transform:' + (b.spineFlip ? 'rotate(90deg) translateY(-100%)' : 'rotate(-90deg) translateX(-100%)')
      : 'width:' + W + 'px;height:' + H + 'px;' + (b.spineFlip ? 'transform:rotate(180deg);transform-origin:50% 50%' : '');
    return el('span', { class: 'c-spine-thumb', style: 'width:' + W + 'px;height:' + H + 'px' }, el('img', { src: assetUrl(b.spine), alt: '책등', style: st }));
  }
  function dimCell(v, f) { return el('td', { class: 'num' + (f === 'e' ? ' est' : ''), title: f === 'e' ? '추정값' : null, text: v > 0 ? fmt(v) : '–' }); }

  function renderTable() {
    var body = $('#c-rows'); body.textContent = '';
    var list = visibleBooks();
    if (!list.length) {
      body.appendChild(el('tr', null, el('td', { colSpan: 10, class: 'c-empty', text: !S.loaded ? '불러오는 중' : (S.books.length ? '이 조건에 맞는 책이 없습니다.' : '아직 책이 없습니다. 「책 추가」나 「여러 권 붙여넣기」로 시작하세요.') })));
      return;
    }
    list.forEach(function (b) {
      var st = (!b.onShelf || b.kind === '웹') ? 'off' : sizeState(b);
      var label = { ok: '확인', est: '추정', none: '없음', off: '선반 제외' }[st];
      var src = /^https:\/\//.test(b.sizeSrc) ? el('a', { href: b.sizeSrc, target: '_blank', rel: 'noopener', text: '출처', onclick: function (e) { e.stopPropagation(); } }) : null;
      var tr = el('tr', { class: S.editing === b.id ? 'on' : null, tabindex: '0', onclick: function () { startEdit(b.id); }, onkeydown: function (e) { if (e.key === 'Enter') startEdit(b.id); } }, [
        el('td', { class: 'num', text: b.decade ? String(b.decade) : '–' }),
        el('td', { class: 'c-ttl' }, [el('strong', { text: b.title || '(제목 없음)' }), el('span', { text: [b.by, b.pub, b.yearText].filter(Boolean).join(' · ') })]),
        el('td', { text: b.kind }),
        dimCell(b.w, b.wS), dimCell(b.h, b.hS), dimCell(b.d, b.dS),
        el('td', { class: 'num', text: b.pages ? String(b.pages) : '–' }),
        el('td', null, el('span', { class: 'pill ' + st, text: label })),
        el('td', null, src),
        el('td', null, b.spine ? spineThumb(b) : el('span', { class: 'c-dim', text: '없음' }))
      ]);
      body.appendChild(tr);
    });
  }

  /* ---------- 편집 ---------- */
  function blank() {
    return { id: null, title: '', by: '', pub: '', yearText: '', decade: typeof S.filter === 'number' && S.filter ? S.filter : 1970, kind: '단행본', field: '', onShelf: true,
      w: null, h: null, d: null, wS: '', hS: '', dS: '', pages: null, sizeBasis: '', sizeSrc: '', spine: '', spineW: null, spineH: null, spineFlip: false,
      order: S.books.length ? Math.max.apply(null, S.books.map(function (b) { return b.order < 9999 ? b.order : 0; })) + 1 : 1, memo: '' };
  }
  function startEdit(id) {
    if (id !== 'new' && !S.canEdit) return;
    var b = id === 'new' ? blank() : S.books.filter(function (x) { return x.id === id; })[0];
    if (!b) return;
    S.editing = id; S.draft = JSON.parse(JSON.stringify(b)); say('');
    $('#c-editor').textContent = ''; render();
    var first = $('#f-title'); if (first) first.focus();
  }
  function field(id, label, input, wide) { return el('div', { class: 'c-f' + (wide ? ' wide' : '') }, [el('label', { htmlFor: id, text: label }), input]); }
  function textInput(id, key, ph) {
    return el('input', { type: 'text', id: id, value: S.draft[key] || '', placeholder: ph || '', oninput: function (e) { S.draft[key] = e.target.value; } });
  }
  function dimInput(id, key, fkey) {
    var inp = el('input', { type: 'text', inputmode: 'decimal', id: id, value: fmt(S.draft[key]), oninput: function () {
      var n = num(inp.value); S.draft[key] = n; if (!n) { S.draft[fkey] = ''; chk.checked = false; } else if (!S.draft[fkey]) S.draft[fkey] = 'c';
    } });
    var chk = el('input', { type: 'checkbox', id: id + '-e', checked: S.draft[fkey] === 'e', onchange: function () { if (S.draft[key]) S.draft[fkey] = chk.checked ? 'e' : 'c'; else chk.checked = false; } });
    return el('div', { class: 'c-dimbox' }, [inp, el('label', { class: 'c-est', htmlFor: id + '-e' }, [chk, '추정'])]);
  }

  function renderEditor() {
    var d = S.draft, box = $('#c-editor'); box.textContent = '';
    var isNew = S.editing === 'new';
    var decSel = el('select', { id: 'f-decade', onchange: function () { d.decade = +decSel.value; } },
      DECADES.map(function (x) { return el('option', { value: String(x), selected: d.decade === x, text: x + '년대' }); }).concat([el('option', { value: '0', selected: !d.decade, text: '연대 없음' })]));
    var kindSel = el('select', { id: 'f-kind', onchange: function () { d.kind = kindSel.value; } },
      KINDS.map(function (x) { return el('option', { value: x, selected: d.kind === x, text: x }); }));
    var shelfChk = el('input', { type: 'checkbox', id: 'f-shelf', checked: d.onShelf, onchange: function () { d.onShelf = shelfChk.checked; } });
    var paste = el('textarea', { id: 'f-paste', rows: 3, placeholder: '예) 256쪽 | 152*225*20mm   또는   128 p. : 삽화 ; 26 cm' });
    var found = el('p', { class: 'c-note', id: 'f-found' });
    var spineBox = el('div', { class: 'c-spinebox', id: 'f-spinebox' });

    box.appendChild(el('div', { class: 'c-ed-head' }, [el('h2', { text: isNew ? '책 추가' : '책 수정' }), el('button', { type: 'button', class: 'c-btn', text: '닫기', onclick: cancelEdit })]));
    box.appendChild(el('div', { class: 'c-grid' }, [
      field('f-title', '제목', textInput('f-title', 'title'), true),
      field('f-by', '저자·편자', textInput('f-by', 'by')),
      field('f-pub', '출판사·기관', textInput('f-pub', 'pub')),
      field('f-year', '연도', textInput('f-year', 'yearText', '1976 또는 1976~1980')),
      field('f-decade', '연대(선반)', decSel),
      field('f-kind', '유형', kindSel),
      field('f-field', '분야', textInput('f-field', 'field')),
      el('div', { class: 'c-f wide' }, el('label', { class: 'c-check', htmlFor: 'f-shelf' }, [shelfChk, ' 메인 선반에 올리기']))
    ]));

    box.appendChild(el('h3', { text: '크기 (mm)' }));
    box.appendChild(el('div', { class: 'c-grid four' }, [
      field('f-w', '가로', dimInput('f-w', 'w', 'wS')),
      field('f-h', '세로', dimInput('f-h', 'h', 'hS')),
      field('f-d', '두께', dimInput('f-d', 'd', 'dS')),
      field('f-pages', '쪽수', el('input', { type: 'text', inputmode: 'numeric', id: 'f-pages', value: d.pages ? String(d.pages) : '', oninput: function (e) { d.pages = num(e.target.value); } }))
    ]));
    box.appendChild(el('div', { class: 'c-grid' }, [
      field('f-paste', '서지·상품 정보 붙여넣기', paste, true),
      el('div', { class: 'c-row wide' }, [
        el('button', { type: 'button', class: 'c-btn', text: '붙여넣은 글에서 읽기', onclick: function () { applyParse(paste.value, found); } }),
        el('button', { type: 'button', class: 'c-btn', text: '빠진 값 추정으로 채우기', onclick: function () { applyEstimate(found); } }),
        found
      ]),
      field('f-basis', '근거', textInput('f-basis', 'sizeBasis', '어디서 어떻게 얻은 값인지'), true),
      field('f-src', '출처 주소', textInput('f-src', 'sizeSrc', 'https://'), true)
    ]));

    box.appendChild(el('h3', { text: '책등 이미지' }));
    box.appendChild(spineBox); renderSpine();
    box.appendChild(el('div', { class: 'c-grid' }, [field('f-memo', '메모', textInput('f-memo', 'memo'), true)]));

    var del = el('button', { type: 'button', class: 'c-btn danger', text: '이 책 삭제', hidden: isNew, onclick: function () {
      if (del.dataset.arm) removeBook(); else { del.dataset.arm = '1'; del.textContent = '한 번 더 누르면 삭제됩니다'; }
    } });
    box.appendChild(el('div', { class: 'c-ed-foot' }, [
      el('button', { type: 'button', class: 'c-btn pri', id: 'f-save', text: '저장', onclick: saveBook }),
      el('button', { type: 'button', class: 'c-btn', text: '취소', onclick: cancelEdit }), del,
      el('span', { class: 'c-msg', id: 'c-msg', hidden: !S.msg, text: S.msg })
    ]));
  }

  function syncDimInputs() {
    var d = S.draft;
    [['f-w', 'w', 'wS'], ['f-h', 'h', 'hS'], ['f-d', 'd', 'dS']].forEach(function (x) {
      var i = $('#' + x[0]), c = $('#' + x[0] + '-e'); if (i) i.value = fmt(d[x[1]]); if (c) c.checked = d[x[2]] === 'e';
    });
    var p = $('#f-pages'); if (p) p.value = d.pages ? String(d.pages) : '';
    var b = $('#f-basis'); if (b) b.value = d.sizeBasis;
  }
  function applyParse(text, out) {
    var r = parseSize(text), d = S.draft, got = [];
    var fl = r.format ? 'e' : 'c';
    if (r.w) { d.w = r.w; d.wS = fl; got.push('가로 ' + r.w); }
    if (r.h) { d.h = r.h; d.hS = fl; got.push('세로 ' + r.h); }
    if (r.d) { d.d = r.d; d.dS = 'c'; got.push('두께 ' + r.d); }
    if (r.pages) { d.pages = r.pages; got.push(r.pages + '쪽'); }
    out.textContent = got.length ? ('읽은 값: ' + got.join(', ') + (r.notes.length ? ' (' + r.notes.join('; ') + ')' : '')) : '치수나 쪽수를 찾지 못했습니다. "152*225*20mm"나 "128 p. ; 26 cm" 같은 표기가 들어 있어야 합니다.';
    syncDimInputs();
  }
  function applyEstimate(out) {
    var d = S.draft, r = estimate(d);
    if (!r.basis.length) { out.textContent = d.h > 0 ? '추정에 쓸 쪽수나 책등 이미지가 없습니다.' : '세로를 먼저 넣어야 추정할 수 있습니다.'; return; }
    Object.keys(r.patch).forEach(function (k) { d[k] = r.patch[k]; });
    d.sizeBasis = (d.sizeBasis ? d.sizeBasis + ' / ' : '') + r.basis.join(' / ');
    out.textContent = '추정으로 채움: ' + r.basis.join(' / ');
    syncDimInputs();
  }

  function renderSpine() {
    var d = S.draft, box = $('#f-spinebox'); if (!box) return; box.textContent = '';
    if (!S.assets) { box.appendChild(el('p', { class: 'c-note', text: '이 화면에서는 이미지를 올릴 수 없습니다.' })); if (!d.spine) return; }
    if (d.spine) {
      box.appendChild(el('img', { class: 'c-spine-prev', src: assetUrl(d.spine), alt: '올린 책등 이미지' }));
      var flip = el('input', { type: 'checkbox', id: 'f-flip', checked: d.spineFlip, onchange: function () { d.spineFlip = flip.checked; } });
      box.appendChild(el('label', { class: 'c-check', htmlFor: 'f-flip' }, [flip, ' 눕혔을 때 방향 뒤집기']));
      if (d.spineW && d.spineH && d.h > 0 && d.d > 0) {
        var img = Math.max(d.spineW, d.spineH) / Math.min(d.spineW, d.spineH), book = d.h / d.d;
        if (Math.abs(img - book) / book > 0.15) box.appendChild(el('p', { class: 'c-warn', text: '이미지 비율은 1:' + round1(img) + '인데 세로:두께는 1:' + round1(book) + '입니다. 선반에서는 두께에 맞춰 이미지가 잘립니다.' }));
      }
    }
    if (S.assets) {
      var file = el('input', { type: 'file', id: 'f-file', accept: 'image/png,image/jpeg,image/webp', onchange: function () { if (file.files && file.files[0]) uploadSpine(file.files[0]); } });
      box.appendChild(el('label', { class: 'c-btn', htmlFor: 'f-file' }, [d.spine ? '다른 이미지로 바꾸기' : '책등 이미지 올리기', file]));
      if (d.spine) box.appendChild(el('button', { type: 'button', class: 'c-btn', text: '이미지 빼기', onclick: function () { d._oldSpine = d._oldSpine || d.spine; d.spine = ''; d.spineW = d.spineH = null; renderSpine(); } }));
      box.appendChild(el('p', { class: 'c-note', text: '책등만 보이게 잘라 낸 사진을 올리세요. 세로로 찍은 사진은 선반에서 자동으로 눕힙니다.' }));
    }
  }
  function imageSize(file) {
    return new Promise(function (res) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () { res({ w: im.naturalWidth, h: im.naturalHeight }); URL.revokeObjectURL(url); };
      im.onerror = function () { res(null); URL.revokeObjectURL(url); };
      im.src = url;
    });
  }
  function uploadSpine(file) {
    var d = S.draft; if (!S.assets || S.busy) return;
    S.busy = true; say('이미지를 올리는 중');
    Promise.all([imageSize(file), S.assets.upload(file)]).then(function (r) {
      var size = r[0], up = r[1];
      if (d.spine && !d._oldSpine) d._oldSpine = d.spine;
      d.spine = up.id; if (up.url) S.urls[up.id] = up.url;
      d.spineW = size ? size.w : null; d.spineH = size ? size.h : null;
      say('이미지를 올렸습니다. 저장을 눌러야 책에 연결됩니다.');
    }).catch(function (e) { say('이미지를 올리지 못했습니다' + (e && e.code ? ' (' + e.code + ')' : '') + '. 20MB 이하의 PNG·JPEG·WebP 파일인지 확인하세요.'); })
      .then(function () { S.busy = false; renderSpine(); });
  }

  function docOf(d) {
    return { title: d.title.trim(), by: d.by.trim(), pub: d.pub.trim(), yearText: d.yearText.trim(), decade: d.decade || 0, kind: d.kind, field: d.field.trim(), onShelf: !!d.onShelf,
      w: d.w || null, h: d.h || null, d: d.d || null, wS: d.w ? (d.wS || 'c') : '', hS: d.h ? (d.hS || 'c') : '', dS: d.d ? (d.dS || 'c') : '',
      pages: d.pages || null, sizeBasis: d.sizeBasis.trim(), sizeSrc: d.sizeSrc.trim(),
      spine: d.spine || '', spineW: d.spineW || null, spineH: d.spineH || null, spineFlip: !!d.spineFlip, order: d.order, memo: d.memo.trim() };
  }
  function fail(e, what) { say(what + '하지 못했습니다' + (e && e.code ? ' (' + e.code + ')' : '') + '. 잠시 뒤 다시 시도하세요.'); }
  function saveBook() {
    var d = S.draft; if (!d || S.busy || !S.db) return;
    if (!d.title.trim()) { say('제목을 넣어 주세요.'); var t = $('#f-title'); if (t) t.focus(); return; }
    if (d.sizeSrc.trim() && !/^https:\/\//.test(d.sizeSrc.trim())) { say('출처 주소는 https:// 로 시작해야 합니다.'); return; }
    S.busy = true; say('저장하는 중');
    var ref = S.editing === 'new' ? S.db.collection('books').doc() : S.db.doc('books/' + S.editing);
    var old = d._oldSpine;
    ref.set(docOf(d)).then(function () {
      if (old && old !== d.spine && S.assets) return Promise.resolve(S.assets.delete(old)).catch(function () {});
    }).then(function () { S.busy = false; S.editing = null; S.draft = null; say(''); render(); },
      function (e) { S.busy = false; fail(e, '저장'); });
  }
  function removeBook() {
    var id = S.editing, d = S.draft; if (!id || id === 'new' || S.busy || !S.db) return;
    S.busy = true;
    S.db.doc('books/' + id).delete().then(function () {
      var sp = d && (d._oldSpine || d.spine);
      if (sp && S.assets) return Promise.resolve(S.assets.delete(sp)).catch(function () {});
    }).then(function () { S.busy = false; S.editing = null; S.draft = null; render(); }, function (e) { S.busy = false; fail(e, '삭제'); });
  }
  function cancelEdit() { S.editing = null; S.draft = null; say(''); render(); }
  function saveConfig(c) {
    if (!S.db || !S.canEdit) return;
    S.config = c; render();
    S.db.doc('config/main').set({ thick: c.thick, fill: c.fill }).catch(function () {});
  }

  /* ---------- 여러 권 붙여넣기 ---------- */
  var FIELDS = ['디자인 일반', '그래픽·타이포', '산업', '편집', 'UX', 'UX·산업'];
  function parseRows(text) {
    var rows = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var cells = line.split('\t').map(function (c) { return c.trim(); });
      if (cells.length < 2 && line.indexOf(',') >= 0) cells = line.split(',').map(function (c) { return c.trim(); });
      if (!cells.join('')) return;
      var r = { title: '', by: '', pub: '', yearText: '', decade: 0, kind: '단행본', field: '' }, rest = [];
      cells.forEach(function (c) {
        var dm = c.match(/^((?:19|20)\d0)년대$/);
        if (dm) { r.decade = +dm[1]; return; }
        if (c === '연도 없음') return;
        if (!r.yearText && /^(19|20)\d{2}(?!년대)\s*($|[~–\-·(년,])/.test(c)) { r.yearText = c; return; }
        if (KINDS.indexOf(c) >= 0) { r.kind = c; return; }
        if (FIELDS.indexOf(c) >= 0) { r.field = c; return; }
        rest.push(c);                                   // 빈 칸도 자리를 지킨다
      });
      while (rest.length && !rest[0]) rest.shift();
      if (!rest.length || /^(제목|연대|저자\/편자)$/.test(rest[0])) return;   // 머리글 줄
      r.title = rest[0]; r.by = rest[1] || ''; r.pub = rest[2] || '';
      if (!r.decade && r.yearText) { var y = +r.yearText.slice(0, 4); r.decade = Math.min(2020, Math.max(1970, Math.floor(y / 10) * 10)); }
      rows.push(r);
    });
    return rows;
  }
  var pasteRows = [];
  function previewPaste() {
    pasteRows = parseRows($('#p-text').value);
    var box = $('#p-preview'); box.textContent = '';
    if (!pasteRows.length) { box.appendChild(el('p', { class: 'c-note', text: '읽은 줄이 없습니다. 시트에서 제목, 저자, 출판사, 연도 칸을 함께 복사해 붙여넣으세요.' })); $('#p-commit').hidden = true; return; }
    var have = {}; S.books.forEach(function (b) { have[b.title] = 1; });
    box.appendChild(el('table', { class: 'c-table small' }, [
      el('thead', null, el('tr', null, ['연대', '제목', '저자·편자', '출판사', '연도', '유형', '분야', ''].map(function (h) { return el('th', { text: h }); }))),
      el('tbody', null, pasteRows.map(function (r) {
        r.dup = !!have[r.title];
        return el('tr', { class: r.dup ? 'dup' : null }, [r.decade || '–', r.title, r.by, r.pub, r.yearText, r.kind, r.field, r.dup ? '이미 있음 (건너뜀)' : ''].map(function (v) { return el('td', { text: String(v) }); }));
      }))
    ]));
    var n = pasteRows.filter(function (r) { return !r.dup; }).length;
    var btn = $('#p-commit'); btn.hidden = !n; btn.textContent = n + '권 추가';
  }
  function commitPaste() {
    if (S.busy || !S.db) return;
    var list = pasteRows.filter(function (r) { return !r.dup; }), base = blank().order, i = 0, note = $('#p-note');
    S.busy = true;
    (function next() {
      if (i >= list.length) { S.busy = false; note.textContent = list.length + '권을 추가했습니다.'; $('#p-text').value = ''; $('#p-preview').textContent = ''; $('#p-commit').hidden = true; pasteRows = []; return; }
      var r = list[i], d = blank();
      d.title = r.title; d.by = r.by; d.pub = r.pub; d.yearText = r.yearText; d.decade = r.decade; d.kind = r.kind; d.field = r.field; d.onShelf = r.kind !== '웹'; d.order = base + i;
      note.textContent = (i + 1) + ' / ' + list.length + ' 저장하는 중';
      S.db.collection('books').doc().set(docOf(d)).then(function () { i++; setTimeout(next, 120); },
        function (e) { S.busy = false; note.textContent = (i) + '권까지 저장하고 멈췄습니다' + (e && e.code ? ' (' + e.code + ')' : '') + '. 미리보기를 다시 눌러 이어서 추가하세요.'; });
    })();
  }

  /* ---------- 내보내기 ---------- */
  function exportData(kind) {
    var cols = ['decade', 'title', 'by', 'pub', 'yearText', 'kind', 'field', 'onShelf', 'w', 'h', 'd', 'wS', 'hS', 'dS', 'pages', 'sizeBasis', 'sizeSrc', 'spine', 'spineFlip', 'memo'];
    var rows = S.books.map(function (b) { var o = {}; cols.forEach(function (c) { o[c] = b[c]; }); return o; });
    var data, name;
    if (kind === 'json') { data = JSON.stringify(rows, null, 2); name = 'geunbon-books.json'; }
    else {
      var q = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      data = '﻿' + [cols.join(',')].concat(rows.map(function (r) { return cols.map(function (c) { return q(r[c]); }).join(','); })).join('\n'); name = 'geunbon-books.csv';
    }
    var note = $('#c-export-note');
    if (S.downloads) {
      S.downloads.save({ filename: name, data: data }).then(function () { note.textContent = name + ' 저장을 요청했습니다.'; },
        function (e) { note.textContent = e && e.code === 'declined' ? '저장을 취소했습니다.' : '파일을 저장하지 못했습니다' + (e && e.code ? ' (' + e.code + ')' : '') + '.'; });
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(data).then(function () { note.textContent = '클립보드에 복사했습니다.'; }, function () { note.textContent = '복사하지 못했습니다.'; });
    } else note.textContent = '이 화면에서는 내보낼 수 없습니다.';
  }

  /* ---------- 시작 ---------- */
  function boot() {
    var open = $('#cms-open'), close = $('#c-close');
    if (open) open.addEventListener('click', openCms);
    if (close) close.addEventListener('click', closeCms);
    var pv = $('#p-preview-btn'), pc = $('#p-commit');
    if (pv) pv.addEventListener('click', previewPaste);
    if (pc) pc.addEventListener('click', commitPaste);
    window.addEventListener('hashchange', function () {
      if (location.hash === '#books' && S.canEdit) openCms();
      else if (location.hash !== '#books' && $('#cms') && !$('#cms').hidden) closeCms();
    });
    init();
  }
  window.GBCms = { open: openCms, close: closeCms, parseRows: parseRows, state: S };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
