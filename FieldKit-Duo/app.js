(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var num = function (v) { v = parseFloat(v); return isFinite(v) ? v : NaN; };
  var fmtK = function (k) { return Math.round(k).toLocaleString('en-US'); };
  var sgn = function (v, d) { return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d || 0); };
  var sw = function (k) { return '<span class="sw" style="background:' + FK.bbColor(k) + '"></span>'; };

  var S;
  try { S = JSON.parse(localStorage.getItem('fk_state') || 'null'); } catch (e) { S = null; }
  if (!S) S = {};
  S.tab = S.tab || 'mired'; S.setups = S.setups || []; S.m = S.m || {}; S.quiz = S.quiz || { best: 0 };
  var open = null, streak = 0, quizQ = null;
  // Only a person's own taps and typing count as edits; drawing the page does not.
  var acted = false;
  document.addEventListener('input', function () { acted = true; }, true);
  document.addEventListener('click', function () { acted = true; }, true);
  function save() {
    if (!acted) return;
    S._at = Date.now();
    try { localStorage.setItem('fk_state', JSON.stringify(S)); } catch (e) {}
    if (cloud) { clearTimeout(cloudTimer); cloudTimer = setTimeout(cloudPush, 800); }
  }

  // ---------- account save (when opened as a Claude link) ----------
  // Keeps setups in this viewer's private store so they survive reloads and
  // follow them between devices. Falls back to the browser's storage alone.
  var cloud = null, cloudBusy = false, cloudTimer = null, cloudLast = null, dlNS = null;
  function body() { return JSON.stringify({ setups: S.setups, m: S.m, quiz: S.quiz, tab: S.tab }); }
  function cloudPush() {
    if (!cloud) return;
    if (cloudBusy) { clearTimeout(cloudTimer); cloudTimer = setTimeout(cloudPush, 800); return; }
    var b = body();
    if (b === cloudLast) return;
    cloudBusy = true;
    cloud.set({ v: 1, state: b, at: S._at || Date.now() }).then(function () { cloudLast = b; }, function (e) {
      var c = e && e.code;
      if (c === 'unavailable' || c === 'resource_exhausted') { clearTimeout(cloudTimer); cloudTimer = setTimeout(cloudPush, 5000); }
      else if (c === 'quota_exceeded') toast('Account storage is full');
      else cloud = null; // view-only or no store: keep browser saves only
    }).then(function () { cloudBusy = false; });
  }
  function cloudStart() {
    var C = window.claude;
    if (!C || typeof C.use !== 'function') return;
    C.use('downloads').then(function (d) { dlNS = d; }, function () {});
    Promise.all([C.use('db'), C.use('user')]).then(function (r) {
      var db = r[0], user = r[1];
      if (!db || !user) return;
      return user.id().then(function (id) {
        if (!id) return;
        var ref = db.collection('data/users/' + id).doc('fieldkit'), done = false;
        var t = setTimeout(function () { if (!done) toast('Working offline: saving on this device only'); }, 10000);
        return ref.get().then(function (snap) {
          done = true; clearTimeout(t); cloud = ref;
          var d = snap.exists ? snap.data() : null, st = null;
          try { st = d && typeof d.state === 'string' ? JSON.parse(d.state) : null; } catch (e) { st = null; }
          if (st && st.setups && (+d.at || 0) >= (S._at || 0)) {
            if ($('sheet').className === 'on') closeSheet();
            S.setups = st.setups; S.m = st.m || {}; S.quiz = st.quiz || { best: 0 }; S.tab = st.tab || S.tab; S._at = +d.at || 0;
            cloudLast = d.state;
            if (open && !setup()) open = null;
            try { localStorage.setItem('fk_state', JSON.stringify(S)); } catch (e) {}
            render();
          } else if (S._at) cloudPush();
        }, function () { done = true; clearTimeout(t); });
      });
    }).catch(function () {});
  }
  function toast(t) { var e = $('toast'); e.textContent = t; e.className = 'on'; clearTimeout(toast.t); toast.t = setTimeout(function () { e.className = ''; }, 2200); }
  window.fkToast = toast;

  // ---------- shared field helpers ----------
  function mv(id, def) { return S.m[id] === undefined ? def : S.m[id]; }
  function kf(id, label, def) {
    return '<label class="f"><span>' + label + '</span><div class="inp"><input id="' + id + '" type="number" inputmode="decimal" value="' + esc(mv(id, def)) + '"><em>K</em></div><small id="' + id + '_m"></small></label>';
  }
  function nf(id, label, def, unit) {
    return '<label class="f"><span>' + label + '</span><div class="inp"><input id="' + id + '" type="number" inputmode="decimal" value="' + esc(mv(id, def)) + '"><em>' + (unit || '') + '</em></div></label>';
  }
  function gv(id) { var e = $(id); if (!e) return NaN; S.m[id] = e.value; return num(e.value); }
  function kv(id) {
    var k = gv(id), s = $(id + '_m');
    if (s) s.innerHTML = k > 0 ? sw(k) + FK.mired(k).toFixed(1) + ' mired' : '';
    return k > 0 ? k : NaN;
  }
  function gelText(shift) {
    var g = FK.bestGel(shift);
    if (!g.gels.length) return 'No gel needed (under 9 mired is hard to see).';
    return g.gels.map(function (x) { return x.n + ' (' + sgn(x.s) + ')'; }).join(' + ') + ' = ' + sgn(g.sum) + ' mired' +
      (Math.abs(g.err) >= 1 ? ', off by ' + sgn(g.err) : ', exact');
  }
  function tone(off) { return Math.abs(off) < 1 ? 'neutral' : off > 0 ? '<span class="warm">' + sgn(off, 1) + ' mired warm</span>' : '<span class="cool">' + sgn(off, 1) + ' mired cool</span>'; }

  // ---------- MIRED TAB ----------
  function viewMired() {
    var h = '', left;
    h += '<div class="card"><h2>White balance match</h2><p class="h">Make the light you have look like another light at another white balance.</p>' +
      kf('a_fix', 'My light is', 5600) +
      '<div class="row">' + kf('a_ref', 'Should look like a light of', 3200) + kf('a_wb', 'seen at camera WB', 4500) + '</div>' +
      '<div class="out" id="a_out"></div></div>';
    h += '<div class="card"><h2>Kelvin ↔ mired</h2><p class="h">Type in either box. Mired = 1,000,000 ÷ Kelvin.</p><div class="row">' +
      kf('b_k', 'Kelvin', 5600) + nf('b_m', 'Mired', 178.6, 'MK⁻¹') + '</div></div>';
    h += '<div class="card"><h2>Shift between two colours</h2><p class="h">How far apart two sources are, and the gel that closes the gap.</p><div class="row">' +
      kf('c_from', 'From', 5600) + kf('c_to', 'To', 3200) + '</div><div class="out" id="c_out"></div></div>';
    var short = function (n) { return n.replace(/ (CTO|CTB|CTS)$/, ''); };
    var gelRow = function (title, cls, list, attr) {
      return '<div class="gset"><span class="gt ' + cls + '">' + title + '</span><div class="chips">' + list.map(function (g) {
        var v = attr === 'cc' ? (cls === 'mag' ? -g.cc : g.cc) : g.s;
        return '<button class="chip" data-' + attr + '="' + v + '">' + short(g.n) + '</button>';
      }).join('') + '</div></div>';
    };
    h += '<div class="card"><h2>Add a gel or shift</h2><p class="h">Tap gels to stack them, or type the numbers. Green and magenta change tint, not Kelvin.</p>' +
      kf('d_k', 'Source', 3200) +
      '<div class="row">' + nf('d_s', 'Shift', 0, 'mired') + nf('d_g', 'Green (+) / magenta (−)', 0, 'CC') + '</div>' +
      gelRow('CTO', 'warm', FK.GELS.filter(function (g) { return g.s > 0; }), 'ms') +
      gelRow('CTB', 'cool', FK.GELS.filter(function (g) { return g.s < 0; }), 'ms') +
      gelRow('CT Straw', 'straw', FK.STRAW, 'ms') +
      gelRow('Plus Green', 'ok', FK.GREEN, 'cc') +
      gelRow('Minus Green', 'mag', FK.GREEN, 'cc') +
      '<div class="chips"><button class="chip" data-clear="1">Clear all</button></div>' +
      '<div class="out" id="d_out"></div></div>';
    h += '<div class="card"><h2>How will it render?</h2><p class="h">A light under a given camera white balance.</p><div class="row">' +
      kf('e_l', 'Light', 3200) + kf('e_wb', 'Camera WB', 4300) + '</div><div class="out" id="e_out"></div></div>';
    h += '<div class="card"><h2>Push warmer or cooler</h2><p class="h">Camera WB that renders a light off-neutral by a set amount. Positive is warmer.</p><div class="row">' +
      kf('f_l', 'Light', 5600) + nf('f_o', 'Offset', 30, 'mired') + '</div><div class="out" id="f_out"></div></div>';
    left = h; h = '';
    h += '<div class="card quiz"><div class="sec"><h2>Learn the pairs</h2><span class="sub" id="q_s"></span></div><div id="q_body"></div></div>';
    h += '<div class="card"><h2>Kelvin and mired chart</h2><p class="h">Δ is the mired gap from the row above. Equal mired gaps look like equal colour changes, which is why 100 K matters a lot at 3200 K and barely at all at 8000 K.</p>' +
      '<table><tr><th>Kelvin</th><th class="r">Mired</th><th class="r">Δ</th><th>Looks like</th></tr>' +
      FK.CHART.map(function (r, i) {
        var m = FK.mired(r[0]), d = i ? m - FK.mired(FK.CHART[i - 1][0]) : 0;
        return '<tr' + (r[0] === 3200 || r[0] === 5600 ? ' class="key"' : '') + '><td>' + sw(r[0]) + fmtK(r[0]) + '</td><td class="r">' + m.toFixed(0) + '</td><td class="r d">' + (i ? d.toFixed(0) : '') + '</td><td class="d">' + esc(r[1]) + '</td></tr>';
      }).join('') + '</table></div>';
    h += '<div class="card"><h2>Gel shifts</h2><p class="h">Nominal Lee values. Real gels vary a little by maker and age.</p><table><tr><th>Gel</th><th class="r">Mired</th><th class="r">3200 K →</th><th class="r">5600 K →</th></tr>' +
      FK.GELS.concat(FK.STRAW).map(function (g) {
        var a = FK.applyShift(3200, g.s), b = FK.applyShift(5600, g.s);
        return '<tr><td>' + g.n + '</td><td class="r ' + (g.s > 0 ? 'warm' : 'cool') + '">' + sgn(g.s) + '</td><td class="r">' + fmtK(a) + '</td><td class="r">' + fmtK(b) + '</td></tr>';
      }).join('') + '</table></div>';
    return { sub: 'colour temperature', left: left, right: h };
  }
  var miredLock = false;
  function calcMired(src) {
    if (!$('a_fix')) return;
    // A: WB match
    var fx = kv('a_fix'), rf = kv('a_ref'), wb = kv('a_wb'), o = $('a_out');
    if (fx && rf && wb) {
      var r = FK.wbMatch(fx, rf, wb), t = '<div class="lbl">Set camera white balance to</div>';
      if (r.wbK === null) t += '<div class="big bad">Not reachable</div><div class="note">The look is ' + tone(r.offset) + ', more than this light can give by white balance alone.</div>';
      else {
        t += '<div class="big">' + sw(r.wbK) + fmtK(r.wbK) + '<i>K</i></div><div class="note">That look is ' + tone(r.offset) + ' of neutral. Your light is ' + FK.mired(fx).toFixed(0) + ' mired, so the camera goes to ' + r.wbMired.toFixed(0) + ' mired.</div>';
        if (r.wbK > 10000 || r.wbK < 2500) t += '<div class="note bad">Many cameras stop around 2,500–10,000 K. Check yours can reach this.</div>';
      }
      if (Math.abs(r.gelShift) >= 9) t += '<div class="note">Or leave the camera at ' + fmtK(wb) + ' K and gel the light ' + sgn(r.gelShift) + ' mired: ' + gelText(r.gelShift) + '</div>';
      o.innerHTML = t;
    } else o.innerHTML = '<div class="lbl">Enter three values</div>';
    // B: converter
    if (!miredLock) {
      miredLock = true;
      if (src === 'b_m') { var mm = gv('b_m'); if (mm > 0) { $('b_k').value = Math.round(FK.kelvin(mm)); } kv('b_k'); }
      else { var bk = kv('b_k'); if (bk) { $('b_m').value = FK.mired(bk).toFixed(1); S.m.b_m = $('b_m').value; } }
      miredLock = false;
    }
    // C: shift
    var cf = kv('c_from'), ct = kv('c_to');
    if (cf && ct) {
      var sh = FK.shift(cf, ct);
      $('c_out').innerHTML = '<div class="lbl">Shift needed</div><div class="big ' + (sh > 0 ? 'warm' : sh < 0 ? 'cool' : '') + '">' + sgn(sh, 1) + '<i>mired ' + (sh > 0 ? 'warmer' : sh < 0 ? 'cooler' : '') + '</i></div><div class="note">Gel: ' + gelText(sh) + '</div>';
    } else $('c_out').innerHTML = '';
    // D: apply
    var dk = kv('d_k'), ds = gv('d_s'), dg = gv('d_g');
    if (!isFinite(dg)) dg = 0;
    if (dk && isFinite(ds)) {
      var res = FK.applyShift(dk, ds);
      var tint = Math.abs(dg) < 0.01 ? '' : '<div class="note">Tint: <span class="' + (dg > 0 ? 'ok' : 'mag') + '">' + (+Math.abs(dg).toFixed(2)) + ' CC ' + (dg > 0 ? 'green' : 'magenta') + '</span>, roughly ' + (dg > 0 ? '+' : '−') + Math.abs(FK.ccToDuv(dg)).toFixed(3) + ' Duv.</div>';
      $('d_out').innerHTML = '<div class="lbl">Result</div>' + (res ? '<div class="big">' + sw(res) + fmtK(res) + '<i>K</i></div><div class="note">' + FK.mired(dk).toFixed(0) + ' ' + sgn(ds) + ' = ' + (FK.mired(dk) + ds).toFixed(0) + ' mired</div>' : '<div class="big bad">Out of range</div>') + tint;
    } else $('d_out').innerHTML = '';
    // E: render
    var el = kv('e_l'), ew = kv('e_wb');
    if (el && ew) {
      var off = FK.mired(el) - FK.mired(ew), e32 = FK.applyShift(3200, off), e56 = FK.applyShift(5600, off);
      $('e_out').innerHTML = '<div class="lbl">It renders</div><div class="big">' + tone(off) + '</div><div class="note">Same look as ' + (e56 ? 'a ' + fmtK(e56) + ' K light at 5600 K WB' : '(out of range at 5600 K WB)') + (e32 ? ', or a ' + fmtK(e32) + ' K light at 3200 K WB.' : '.') + '</div>';
    } else $('e_out').innerHTML = '';
    // F: offset
    var fl = kv('f_l'), fo = gv('f_o');
    if (fl && isFinite(fo)) {
      var fw = FK.wbForOffset(fl, fo);
      $('f_out').innerHTML = '<div class="lbl">Set camera white balance to</div>' + (fw ? '<div class="big">' + sw(fw) + fmtK(fw) + '<i>K</i></div>' : '<div class="big bad">Not reachable</div>');
    } else $('f_out').innerHTML = '';
    save();
  }
  function quizNew() {
    var pool = FK.CHART.map(function (r) { return r[0]; }), k = pool[Math.floor(Math.random() * pool.length)];
    var toM = Math.random() < 0.5, ans = toM ? Math.round(FK.mired(k)) : k, opts = [ans];
    while (opts.length < 4) {
      var k2 = pool[Math.floor(Math.random() * pool.length)], v = toM ? Math.round(FK.mired(k2)) : k2;
      if (opts.indexOf(v) < 0) opts.push(v);
    }
    opts.sort(function () { return Math.random() - 0.5; });
    quizQ = { q: toM ? fmtK(k) + ' K is how many mired?' : Math.round(FK.mired(k)) + ' mired is what Kelvin?', ans: ans, opts: opts, toM: toM, done: false };
    quizDraw();
  }
  function quizDraw() {
    if (!$('q_body')) return;
    if (!quizQ) return quizNew();
    $('q_s').textContent = 'streak ' + streak + ' · best ' + S.quiz.best;
    $('q_body').innerHTML = '<div class="q">' + quizQ.q + '</div><div class="opts">' + quizQ.opts.map(function (o) {
      var c = quizQ.done ? (o === quizQ.ans ? ' class="y"' : o === quizQ.pick ? ' class="n"' : '') : '';
      return '<button data-quiz="' + o + '"' + c + '>' + (quizQ.toM ? o : fmtK(o) + ' K') + '</button>';
    }).join('') + '</div>';
  }
  function quizPick(v) {
    if (quizQ.done) return;
    quizQ.done = true; quizQ.pick = v;
    if (v === quizQ.ans) { streak++; if (streak > S.quiz.best) S.quiz.best = streak; } else streak = 0;
    save(); quizDraw(); setTimeout(quizNew, v === quizQ.ans ? 650 : 1500);
  }

  // ---------- LIGHT TAB ----------
  var CAM = {
    iso: ['100', '125', '160', '200', '250', '320', '400', '500', '640', '800', '1000', '1280', '1600', '2000', '2500', '3200', '4000', '5000', '6400', '8000', '10000', '12800'],
    nd: ['0', '0.3', '0.6', '0.9', '1.2', '1.5', '1.8', '2.1', '2.4'],
    sa: ['11.25', '22.5', '45', '90', '135', '144', '150', '172.8', '180', '216', '270', '360'],
    fps: ['23.976', '24', '25', '29.97', '30', '48', '50', '59.94', '60', '72', '96', '100', '120']
  };
  function camSel(id, label, list, def, txt) {
    var v = String(mv(id, def)); if (list.indexOf(v) < 0) v = def;
    return '<label class="f"><span>' + label + '</span><div class="inp"><select id="' + id + '">' + list.map(function (o) {
      return '<option value="' + o + '"' + (o === v ? ' selected' : '') + '>' + txt(o) + '</option>';
    }).join('') + '</select><em>▾</em></div></label>';
  }
  function camVal(id, list, def) { var e = $(id), v = e ? e.value : String(mv(id, def)); if (list.indexOf(v) < 0) v = def; S.m[id] = v; return +v; }
  // Frame-to-subject distance in metres, read from the slider when it moved.
  function frameDist(src) {
    var el = $('t_fd');
    if (src === 't_fd' && el) S.m.t_fdm = +((el.getAttribute('data-u') === 'm' ? +el.value : +el.value * 0.3048).toFixed(3));
    return +S.m.t_fdm > 0 ? +S.m.t_fdm : 1.8;
  }
  var THIRD = ['', ' ⅓', ' ⅔'];
  function fmtStop(n) { var t = FK.thirds(n); return t.whole === null ? 'f/' + (n < 10 ? n.toFixed(1) : Math.round(n)) : 'f/' + t.whole + THIRD[t.third]; }
  function throwCard() {
    var fx = FK.fixture(S.m.t_f), u = S.m.t_u || 'ft', groups = [];
    FK.FILTERS.forEach(function (f) { if (groups.indexOf(f.g) < 0) groups.push(f.g); });
    return '<div class="card" id="t_card"><h2>Fixture throw</h2><p class="h">Pick a light, its beam and the distance to the subject. Then stack gels and diffusion to see what you lose and how the colour moves.</p>' +
      '<div class="f fx"><span>Fixture</span><button class="pick" id="t_pick" data-pick="1" aria-haspopup="dialog"></button><small id="t_kind"></small></div>' +
      '<div class="chips" id="t_beams"></div>' +
      '<div class="row">' + nf('t_d', 'Distance to subject', u === 'm' ? 10 : 33, '') +
      '<label class="f"><span>Units</span><div class="inp"><select id="t_u"><option value="ft"' + (u === 'ft' ? ' selected' : '') + '>Feet</option><option value="m"' + (u === 'm' ? ' selected' : '') + '>Metres</option></select><em>▾</em></div></label></div>' +
      '<label class="f"><span>Fixture set to</span><div class="inp"><input id="t_k" type="number" inputmode="decimal" value="' + esc(mv('t_k', fx.def)) + '"><em>K</em></div><small id="t_kr"></small></label>' +
      '<div class="out" id="t_out"></div>' +
      '<div class="cam"><h3 class="st">Camera</h3><div class="row">' +
      camSel('t_iso', 'ISO / EI', CAM.iso, '800', function (v) { return v; }) +
      camSel('t_nd', 'ND in camera', CAM.nd, '0', function (v) { return +v ? v + ' · ' + Math.round(v / 0.3) + (Math.round(v / 0.3) === 1 ? ' stop' : ' stops') : 'Clear'; }) +
      '</div><div class="row">' +
      camSel('t_sa', 'Shutter angle', CAM.sa, '180', function (v) { return v + '°'; }) +
      camSel('t_fps', 'Frame rate', CAM.fps, '24', function (v) { return v + ' fps'; }) +
      '</div></div>' +
      '<label class="f" style="margin-top:12px"><span>Add a gel, ND or diffusion</span><div class="inp"><select id="t_add"><option value="">Choose…</option>' +
      groups.map(function (g) {
        return '<optgroup label="' + g + '">' + FK.FILTERS.filter(function (f) { return f.g === g; }).map(function (f) {
          return '<option value="' + f.id + '">' + esc(f.n) + '</option>';
        }).join('') + '</optgroup>';
      }).join('') + '</select><em>▾</em></div></label>' +
      '<div id="t_stack"></div>' +
      '<div class="soft" id="t_soft"><div class="sec"><h3 class="st">Softness</h3><b class="sv" id="t_sv"></b></div>' +
      '<div id="t_meter"></div>' +
      '<label class="fd"><span>Move the 4×4 frame: distance to subject</span><b id="t_fdv"></b><input type="range" id="t_fd" aria-describedby="t_fdv"></label>' +
      '<div id="t_snotes"></div></div></div>';
  }
  function viewLight() {
    var h = throwCard(), left;
    h += '<div class="card"><h2>Move a light</h2><p class="h">Inverse-square law, for sources that are small compared with their distance.</p><div class="row">' +
      nf('g_d1', 'Distance now', 6, '') + nf('g_d2', 'New distance', 12, '') + '</div>' + nf('g_lux', 'Reading now (optional)', '', 'lux') + '<div class="out" id="g_out"></div></div>';
    h += '<div class="card"><h2>Lux ↔ foot-candles</h2><p class="h">Type in either box.</p><div class="row">' + nf('h_lux', 'Lux', 1000, 'lx') + nf('h_fc', 'Foot-candles', 92.9, 'fc') + '</div></div>';
    left = h; h = '';
    h += '<div class="card"><h2>Stops ↔ ratio</h2><p class="h">Compare two readings, or turn a ratio into stops.</p><div class="row">' + nf('i_a', 'Key', 1600, 'lux') + nf('i_b', 'Fill', 400, 'lux') + '</div><div class="out" id="i_out"></div></div>';
    h += '<div class="card"><h2>Stops, light and distance</h2><p class="h">Each stop doubles or halves the light. For a small source, that means moving it by √2, about 1.4×.</p>' +
      '<table><tr><th>Stops</th><th class="r">Light</th><th class="r">Distance ×</th></tr>' +
      [3, 2, 1, 0.5, -0.5, -1, -2, -3].map(function (s) {
        var ratio = Math.pow(2, s), dist = Math.pow(2, -s / 2);
        return '<tr><td class="' + (s > 0 ? 'warm' : 'cool') + '">' + sgn(s, s % 1 ? 1 : 0) + '</td><td class="r">' + (ratio >= 1 ? ratio.toFixed(ratio % 1 ? 2 : 0) + '×' : '1/' + (1 / ratio).toFixed((1 / ratio) % 1 ? 2 : 0)) + '</td><td class="r">' + dist.toFixed(2) + '×</td></tr>';
      }).join('') + '</table></div>';
    return { sub: 'light maths', left: left, right: h };
  }
  // Each filter family gets its swatch-book colour: [swatch, ink for text on it].
  var GEL_COL = { 'CTO': ['#ff9f43', '#1a1208'], 'CTB': ['#4d8bff', '#0a1430'], 'CT Straw': ['#ffd45e', '#221a04'], 'Plus Green': ['#6fd98a', '#0c2414'],
    'Minus Green': ['#ff6fb8', '#2e0a1c'], 'ND': ['#8e8a93', '#121014'], 'Diffusion': ['#f3f0f5', '#121014'], 'Heat Shield': ['#cfc9d6', '#121014'] };
  function gelCol(f) { return GEL_COL[f.g] || GEL_COL.Diffusion; }
  function gelName(f) { return f.n.replace(' (' + f.id + ')', ''); }
  function kRange(f) { return f.cct[0] === f.cct[1] ? fmtK(f.cct[0]) + ' K' : fmtK(f.cct[0]) + '–' + fmtK(f.cct[1]) + ' K'; }
  // Fixture library, laid out like a console's patch list: brand, then series, then the light.
  var pickOpen = null, serOpen = {};
  function openPicker(brand, series) {
    var cur = FK.fixture(S.m.t_f), brands = [], showing = $('sheet').className === 'on' ? $('box').scrollTop : 0;
    FK.FIXTURES.forEach(function (f) { if (brands.indexOf(f.brand) < 0) brands.push(f.brand); });
    if (brand === undefined) { pickOpen = cur.brand; serOpen = {}; serOpen[cur.brand + '|' + cur.series] = true; }
    else if (series === undefined) pickOpen = pickOpen === brand ? null : brand;
    else serOpen[brand + '|' + series] = !serOpen[brand + '|' + series];
    var h = '<h3>Fixture library</h3><p class="h">Pick a brand, then a light from its series.</p>';
    brands.forEach(function (b) {
      var list = FK.FIXTURES.filter(function (f) { return f.brand === b; }), on = pickOpen === b, series = [];
      list.forEach(function (f) { if (series.indexOf(f.series) < 0) series.push(f.series); });
      h += '<button class="pbrand' + (on ? ' on' : '') + '" data-pbrand="' + esc(b) + '" aria-expanded="' + on + '"><b>' + esc(b) + '</b><span>' + list.length + (list.length === 1 ? ' light' : ' lights') + '</span><em>' + (on ? '▴' : '▾') + '</em></button>';
      if (on) series.forEach(function (sr) {
        var key = b + '|' + sr, sOn = series.length === 1 || !!serOpen[key], inSer = list.filter(function (f) { return f.series === sr; });
        h += '<button class="pser' + (sOn ? ' on' : '') + '" data-pbrand="' + esc(b) + '" data-pser="' + esc(sr) + '" aria-expanded="' + sOn + '"><span>' + esc(sr) + '</span><i>' + inSer.length + '</i><em>' + (sOn ? '▴' : '▾') + '</em></button>';
        if (sOn) h += inSer.map(function (f) {
          return '<button class="pfix' + (f.id === cur.id ? ' on' : '') + '" data-pfix="' + f.id + '"><b>' + esc(f.name) + '</b><span>' + esc(f.kind) + ' · ' + kRange(f) + '</span></button>';
        }).join('');
      });
    });
    h += '<button class="btn o" data-act="sheetClose">Cancel</button>';
    $('box').innerHTML = h; $('sheet').className = 'on'; $('box').scrollTop = showing;
  }
  function pickFixture(id) {
    var f = FK.fixture(id), k = num(S.m.t_k);
    S.m.t_f = f.id; S.m.t_b = 0;
    if (f.cct[0] === f.cct[1] || !(k >= f.cct[0] && k <= f.cct[1])) S.m.t_k = String(f.def);
    closeSheet();
    if ($('t_k')) $('t_k').value = S.m.t_k;
    calcLight('t_f');
  }
  function calcThrow(src) {
    if (!$('t_card')) return;
    var fix = FK.fixture(S.m.t_f); S.m.t_f = fix.id;
    var stack = Array.isArray(S.m.t_stack) ? S.m.t_stack : (S.m.t_stack = []);
    if (src === 't_add' && $('t_add').value) {
      var add = $('t_add').value, fa = FK.filter(add);
      // The heat shield sits nearest the lamp, so it always goes first, and only once.
      if (fa && fa.shield) { if (stack.indexOf(add) < 0) stack.unshift(add); } else stack.push(add);
      $('t_add').value = '';
    }
    var u = $('t_u').value === 'm' ? 'm' : 'ft';
    if (src === 't_u' && S.m.t_u && S.m.t_u !== u) { // convert the distance when switching units
      var dv = num($('t_d').value);
      if (dv > 0) $('t_d').value = +(u === 'm' ? dv * 0.3048 : dv / 0.3048).toFixed(1);
    }
    S.m.t_u = u;
    var mi = +S.m.t_b; if (!(mi >= 0 && mi < fix.modes.length)) mi = 0; S.m.t_b = mi;
    var fixed = fix.cct[0] === fix.cct[1];
    $('t_pick').innerHTML = '<span><b>' + esc(fix.brand) + '</b> ' + esc(fix.name) + '</span><em>▾</em>';
    $('t_kind').textContent = fix.kind + ', ' + kRange(fix);
    $('t_beams').innerHTML = fix.modes.length < 2 ? '' : fix.modes.map(function (m, j) {
      return '<button class="chip' + (j === mi ? ' on' : '') + '" data-beam="' + j + '">' + esc(m.n) + '</button>';
    }).join('');
    // Kelvin: a tunable light is limited to its range; a fixed source (HMI, daylight LED) puts out
    // its rated output, and the box is its measured colour, used as the start of the colour maths.
    var kIn = gv('t_k'), kSet = kIn > 0 ? kIn : fix.def, kWarn = '';
    if (!fixed && (kSet < fix.cct[0] || kSet > fix.cct[1])) {
      kWarn = 'This light only goes from ' + kRange(fix) + ', so this uses ' + fmtK(Math.min(Math.max(kSet, fix.cct[0]), fix.cct[1])) + ' K.';
      kSet = Math.min(Math.max(kSet, fix.cct[0]), fix.cct[1]);
    }
    $('t_kr').textContent = fixed ? 'Fixed ' + fmtK(fix.def) + ' K source. Type its measured colour if it reads different; output stays at its rating.' : 'Output changes with colour temperature, so set what the light is dialled to.';
    var d = gv('t_d'), dM = u === 'm' ? d : d * 0.3048, unit = u === 'm' ? 'm' : 'ft';
    var tot = FK.stackTotals(stack), fdM = frameDist(src);
    var iso = camVal('t_iso', CAM.iso, '800'), nd = camVal('t_nd', CAM.nd, '0'), sa = camVal('t_sa', CAM.sa, '180'), fps = camVal('t_fps', CAM.fps, '24');
    if (!(d > 0)) { $('t_out').innerHTML = '<div class="lbl">Enter a distance</div>'; }
    else {
      var tf = FK.throughFrame(fix, mi, kSet, dM, fdM, stack), r = tf.bare, beam = r.beamM === null ? null : (u === 'm' ? r.beamM : r.beamM / 0.3048);
      var lx = tf.lux, k = FK.applyShift(kSet, tot.ms), toU = function (m) { return u === 'm' ? +m.toFixed(1) + ' m' : Math.round(m / 0.3048) + ' ft'; };
      var show = function (m) { return u === 'm' ? m.toFixed(1) + ' m' : (Math.round(m / 0.3048 * 2) / 2) + ' ft'; };
      var fn = FK.fstop(lx, iso, sa, fps, nd), tSec = FK.shutterT(sa, fps), st = FK.thirds(fn), ndStops = Math.round(nd / 0.3);
      var t = (tot.items.length ? '<div class="gtabs" aria-hidden="true">' + tot.items.map(function (f) {
        var c = gelCol(f); return '<span class="gtab" style="background:' + c[0] + ';color:' + c[1] + '">' + esc(f.id + ' ' + gelName(f)) + '</span>';
      }).join('') + '</div>' : '') + '<div class="pair"><div><div class="lbl">' + (!tot.items.length ? 'At the subject' : tf.s > 0 ? 'At the subject, through the 4×4' : 'At the subject, through the stack') + '</div>' +
        '<div class="big">' + fmtK(lx) + '<i>lux</i></div></div>' +
        '<div class="stop"><div class="lbl">Shoot at</div><div class="big">' + fmtStop(fn) + '</div></div></div>' +
        '<div class="note">' + fmtK(lx / FK.FC) + ' fc at ' + fmtK(kSet) + ' K' + (beam === null ? (fix.tube ? ' · soft source, no hard beam edge' : '') : ' · bare beam about ' + beam.toFixed(1) + ' ' + unit + ' across') +
        (tot.items.length ? ' · bare head ' + fmtK(r.lux) + ' lux' : '') + '</div>' +
        '<div class="note">Exposure for this as your key: exact f/' + fn.toFixed(fn < 10 ? 1 : 0) + ' at ISO ' + iso + ', ' + (+sa) + '° at ' + fps + ' fps (1/' + Math.round(1 / tSec) + ' s)' +
        (nd ? ', ND ' + nd + ' in camera (−' + ndStops + (ndStops === 1 ? ' stop' : ' stops') + ')' : ', no ND') + '.</div>';
      if (st.stops < 0) t += '<div class="note bad">That’s wider than f/1. You need about ' + (-st.stops).toFixed(1) + ' more stops of light' + (nd ? ', or take out ND' : '') + ', for a key at f/1.</div>';
      else if (fn > 22) {
        var over = 2 * Math.log(fn / 22) / Math.LN2, add = Math.ceil(over - 1e-6);
        t += '<div class="note bad">Past f/22, where most cine lenses stop. Add about ' + add + (add === 1 ? ' stop' : ' stops') + ' of ND (ND ' + (+((nd + add * 0.3).toFixed(1))) + ' in total), or take some light away.</div>';
      }
      if (tot.items.length) {
        var lost = FK.stops(r.lux / lx), spread = lost - tot.stops;
        t += '<div class="note">Light loss <b class="bad">' + sgn(-lost, 2) + ' stops</b>' + (tf.s > 0 ? ': ' + sgn(-tot.stops, 2) + ' from the stack, ' + sgn(-spread, 2) + ' from the 4×4 spreading it out' : ' (' + (tot.T * 100).toFixed(tot.T < 0.1 ? 1 : 0) + '% gets through)') + '. ' +
          (!tot.ms ? 'Colour stays at ' + fmtK(kSet) + ' K.' : 'Colour ' + (k ? sw(k) + fmtK(kSet) + ' K → <b>' + fmtK(k) + ' K</b>' : '<b class="bad">out of range</b>') + ' (' + sgn(tot.ms) + ' mired).') +
          (Math.abs(tot.cc) >= 0.01 ? ' Tint <span class="' + (tot.cc > 0 ? 'ok' : 'mag') + '">' + (+Math.abs(tot.cc).toFixed(2)) + ' CC ' + (tot.cc > 0 ? 'green' : 'magenta') + '</span>.' : '') + '</div>';
      }
      if (tf.s > 0) {
        var bf = tf.beamAtFrame;
        var sh = function (m) { return u === 'm' ? m.toFixed(1) + ' m' : m < 0.9144 ? Math.round(m / 0.0254) + ' in' : (Math.round(m / 0.3048 * 2) / 2) + ' ft'; };
        t += '<div class="note">The 4×4 is ' + show(tf.fd) + ' from the subject and ' + sh(tf.gap) + ' from the light' +
          (tf.gap < 0.45 ? ', right up against it, so the whole beam lands on the frame' : (bf === null ? '' : ', which the light hits at ' + fmtK(tf.onFrame) + ' lux') +
            (bf === null ? '' : tf.part ? '. The beam is only ' + sh(bf) + ' across there, so it lights part of the frame' : bf > FK.FRAME_M * 1.05 ? '. The beam is ' + sh(bf) + ' across there, so some of it misses the frame' : '')) +
          '. About ' + Math.round(tf.scat / lx * 100) + '% of the reading is the frame glowing; the rest comes straight through the diffusion.' +
          (tf.capped ? ' The light already spreads this wide, so here the 4×4 costs no more than the stack’s rated loss.' : '') +
          (tf.moved ? ' The frame can’t sit behind the light, so this puts it right in front of the lamp.' : '') + '</div>';
      }
      $('t_out').innerHTML = t;
    }
    if (!tot.items.length) $('t_stack').innerHTML = '<div class="empty">No gels or diffusion on the light.</div>';
    else {
      var shift = function (f) {
        return f.ms ? '<span class="' + (f.ms > 0 ? 'warm' : 'cool') + '">' + sgn(f.ms) + '</span>' : f.cc ? '<span class="' + (f.cc > 0 ? 'ok' : 'mag') + '">' + (f.cc > 0 ? '+' : '−') + (+Math.abs(f.cc).toFixed(2)) + ' CC</span>' : '<span class="sub">—</span>';
      };
      $('t_stack').innerHTML = '<table class="stack"><tr><th>In the stack</th><th class="r">Light</th><th class="r">Stops</th><th class="r">Shift</th></tr>' +
        tot.items.map(function (f, j) {
          return '<tr><td><span class="nm"><button class="rm" data-rm="' + j + '" aria-label="Remove ' + esc(f.n) + '">×</button><i class="gsw" style="background:' + gelCol(f)[0] + '"></i><span>' + esc(gelName(f)) + ' <span class="gno">' + esc(f.id) + '</span></span></span></td><td class="r">' + (f.approx ? '≈' : '') + f.t + '%</td><td class="r">' + sgn(-Math.log(100 / f.t) / Math.LN2, 2) + '</td><td class="r">' + shift(f) + '</td></tr>';
        }).join('') +
        '<tr class="key"><td>Total</td><td class="r">' + (tot.approx ? '≈' : '') + (tot.T * 100).toFixed(tot.T < 0.1 ? 1 : 0) + '%</td><td class="r">' + sgn(-tot.stops, 2) + '</td><td class="r">' +
        (tot.ms ? '<span class="' + (tot.ms > 0 ? 'warm' : 'cool') + '">' + sgn(tot.ms) + '</span>' : '') + (tot.ms && tot.cc ? '<br>' : '') +
        (tot.cc ? '<span class="' + (tot.cc > 0 ? 'ok' : 'mag') + '">' + (tot.cc > 0 ? '+' : '−') + (+Math.abs(tot.cc).toFixed(2)) + ' CC</span>' : '') + (!tot.ms && !tot.cc ? '—' : '') + '</td></tr></table>' +
        '<div class="chips"><button class="chip" data-tclear="1">Clear the stack</button></div>' +
        (tot.items.some(function (f) { return f.shield; }) ? '<p class="fine">Heat Shield goes on the lamp, with an air gap, not in the frame.</p>' : '') +
        '<p class="fine">Light % is LEE’s rated transmission. Shift is in mired (orange warmer, blue cooler) or CC (green, magenta). Gels and ND only cut the light, wherever they sit. Diffusion in the 4×4 also spreads it, so the reading drops more the farther the frame is from the light. CT Straw adds a yellow bias that Kelvin alone doesn’t show.</p>';
    }
  }
  // Softness meter: hard (no diffusion) on the left, softest on the right. The diffusion is
  // treated as a 48 x 48 in frame; the slider sets how far that frame is from the subject.
  function softMeter(stack, src) {
    var u = S.m.t_u === 'm' ? 'm' : 'ft', el = $('t_fd'), fdM = frameDist();
    if (el.getAttribute('data-u') !== u) { // set up the slider for the current units (only when they change)
      el.min = u === 'm' ? 0.3 : 1; el.max = u === 'm' ? 9 : 30; el.step = u === 'm' ? 0.1 : 0.5;
      el.value = u === 'm' ? fdM.toFixed(1) : (Math.round(fdM / 0.3048 * 2) / 2);
      el.setAttribute('data-u', u);
    }
    var show = function (m) { return u === 'm' ? m.toFixed(1) + ' m' : (Math.round(m / 0.3048 * 2) / 2) + ' ft'; };
    $('t_fdv').textContent = show(fdM);
    var r = FK.softness(stack, fdM), v = r.v, diffs = FK.FILTERS.filter(function (f) { return f.soft; }), near = null;
    diffs.forEach(function (f) { if (!near || Math.abs(f.soft - r.fill) < Math.abs(near.soft - r.fill)) near = f; });
    var word = v === 0 ? 'Hard' : v < 20 ? 'Barely softened' : v < 45 ? 'Lightly soft' : v < 70 ? 'Medium soft' : v < 85 ? 'Soft' : v < 95 ? 'Very soft' : 'Softest';
    var count = stack.filter(function (id) { var f = FK.filter(id); return f && f.soft; }).length;
    var lightM = (+S.m.t_d > 0) ? (u === 'm' ? +S.m.t_d : +S.m.t_d * 0.3048) : 0;
    $('t_sv').textContent = word;
    $('t_meter').innerHTML =
      '<div class="track" role="meter" aria-label="Softness at the subject" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + v + '" aria-valuetext="' + word + '">' +
      '<div class="fill" style="width:' + v + '%"></div><div class="thumb" style="left:' + v + '%"></div></div>' +
      '<div class="ends"><span>Hard · no diffusion</span><span>Softest</span></div>';
    $('t_snotes').innerHTML = (r.fill === 0 ? '<p class="fine">Nothing on the light diffuses it, so it stays hard at any distance. Colour gels, ND and the Heat Shield don’t diffuse.</p>' :
        '<p class="fine"><b>' + (count > 1 ? 'Stacked diffusion' : 'Diffusion') + ':</b> about as dense as ' + esc(near.n) + (count > 1 ? ' on its own' : '') + '. ' +
        '<b>Frame:</b> from the subject, the 4×4 at ' + show(fdM) + ' looks ' + Math.round(r.ang) + '° wide' +
        (r.size >= 1 ? ', as big as a source gets here.' : ' (full size is about ' + FK.FULL_DEG + '°, roughly ' + show(FK.FRAME_M / 2 / Math.tan(FK.FULL_DEG * Math.PI / 360)) + ' away).') + '</p>' +
        (lightM > 0 && fdM > lightM + 1e-6 ? '<p class="fine bad">The frame is farther from the subject than the light is (' + show(lightM) + '). Move the frame closer or the light back.</p>' : '')) +
      '<p class="fine">Diffusion is ranked from LEE’s own strength descriptions, and the softness is a comparison, not a measurement. Moving the frame changes the lux and stop above too.</p>';
  }
  function calcLight(src) {
    calcThrow(src);
    if ($('t_soft')) softMeter(Array.isArray(S.m.t_stack) ? S.m.t_stack : [], src);
    if (!$('g_d1')) return;
    var d1 = gv('g_d1'), d2 = gv('g_d2'), lx = gv('g_lux');
    if (d1 > 0 && d2 > 0) {
      var r = FK.invSquare(d1, d2);
      $('g_out').innerHTML = '<div class="lbl">Change in brightness</div><div class="big">' + sgn(r.stops, 2) + '<i>stops</i></div><div class="note">' + (r.ratio * 100).toFixed(r.ratio < 0.1 ? 1 : 0) + '% of the light' + (lx > 0 ? ', about ' + fmtK(lx * r.ratio) + ' lux' : '') + '.</div>';
    } else $('g_out').innerHTML = '';
    if (src === 'h_fc') { var fc = gv('h_fc'); if (fc >= 0) { $('h_lux').value = +(fc * FK.FC).toFixed(1); S.m.h_lux = $('h_lux').value; } }
    else { var l = gv('h_lux'); if (l >= 0) { $('h_fc').value = +(l / FK.FC).toFixed(2); S.m.h_fc = $('h_fc').value; } }
    var a = gv('i_a'), b = gv('i_b');
    if (a > 0 && b > 0) {
      var st = FK.stops(a / b), big = a >= b ? a / b : b / a;
      $('i_out').innerHTML = '<div class="lbl">Difference</div><div class="big">' + Math.abs(st).toFixed(2) + '<i>stops</i></div><div class="note">Ratio ' + (a >= b ? big.toFixed(1) + ' : 1' : '1 : ' + big.toFixed(1)) + '</div>';
    } else $('i_out').innerHTML = '';
    save();
  }

  // ---------- LOG TAB ----------
  var TYPES = [['area_rect', 'Rectangle (panel, frame, softbox)'], ['area_disk', 'Round (octa, lantern, dome)'], ['spot', 'Spot / fresnel'], ['bare', 'Bare bulb / practical'], ['window', 'Window or door daylight'], ['sun', 'Sun']];
  var KINDS = [['room', 'Room'], ['hall', 'Hallway'], ['exterior', 'Outside (through window or door)'], ['other', 'Other']];
  var WALLS = [['A', 'A · behind subject'], ['B', 'B · right'], ['C', 'C · behind camera'], ['D', 'D · left'], ['ceiling', 'Ceiling / skylight']];
  function setup() { for (var i = 0; i < S.setups.length; i++) if (S.setups[i].id === open) return S.setups[i]; return null; }
  function nextId(list, p) { var n = 0; list.forEach(function (x) { var v = parseInt(String(x.id).slice(p.length), 10); if (v > n) n = v; }); return p + (n + 1); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function dim(v, u) { return (v === '' || v === undefined || v === null) ? '' : v + ' ' + u; }

  function viewLog() {
    var s = setup();
    if (duo) return { sub: 'light log', left: logList(), right: s ? logDetail(s) : '<div class="card"><h2>No setup open</h2><p class="h">Pick a setup on the left, or tap + New to start one.</p></div>' };
    if (!s) return { sub: 'light log', left: logList(), right: '' };
    return { sub: 'light log', noHead: true, left: '<button class="back" data-act="close">‹ All setups</button>' + logDetail(s), right: '' };
  }
  function logList() {
    var h = '<div class="card"><div class="sec"><h2>Setups</h2><button class="add" data-act="newSetup">+ New</button></div><p class="h">One setup per HDRI capture. Each exports a zip for the Blender add-on.</p>';
    if (!S.setups.length) h += '<div class="empty">Nothing logged yet.</div>';
    S.setups.slice().reverse().forEach(function (x) {
      h += '<div class="li' + (duo && x.id === open ? ' sel' : '') + '" data-act="open" data-id="' + esc(x.id) + '"><div class="t"><b>' + esc(x.name || 'Untitled') + '</b><span>' + esc(x.date || '') + ' · ' + x.lights.length + ' lights · ' + x.readings.length + ' readings</span></div><span class="sub">›</span></div>';
    });
    return h + '</div>';
  }
  function logDetail(s) {
    var u = s.units, mr = s.main, h = '';
    h += '<div class="card"><div class="sec"><h2>' + esc(s.name || 'Untitled') + '</h2><button class="add" data-act="editSetup">Edit</button></div><p class="h">' + esc(s.date || '') + (s.camera ? ' · ' + esc(s.camera) : '') + (s.wbK ? ' · WB ' + esc(s.wbK) + ' K' : '') + ' · lengths in ' + (u === 'ft' ? 'feet' : 'metres') + '</p>' + (s.notes ? '<div class="sub">' + esc(s.notes) + '</div>' : '') + '</div>';

    h += '<div class="card"><div class="sec"><h2>Lights</h2><button class="add" data-act="addLight">+ Light</button></div><p class="h">Every fixture that matters, with its real size.</p>';
    if (!s.lights.length) h += '<div class="empty">No lights yet.</div>';
    s.lights.forEach(function (l) {
      var sz = l.width ? (l.height ? l.width + ' × ' + l.height + ' ' + u : '⌀ ' + l.width + ' ' + u) : 'no size';
      var rd = s.readings.filter(function (r) { return r.facing === l.id; }).length;
      h += '<div class="li" data-act="editLight" data-id="' + esc(l.id) + '"><span class="tag w">' + esc(l.id) + '</span><div class="t"><b>' + esc(l.name || 'Unnamed') + '</b><span>' + sz + (l.space && l.space !== 'main' ? ' · in ' + esc(l.space) : '') + ' · ' + (rd ? rd + ' reading' + (rd > 1 ? 's' : '') : '<span class="bad">no reading</span>') + '</span></div><span class="sub">›</span></div>';
    });
    h += '</div>';

    h += '<div class="card"><div class="sec"><h2>Meter readings</h2><button class="add" data-act="addReading">+ Reading</button></div><p class="h">At the asset position, flat disc aimed square at the light. Add one facing up as a cross-check.</p>';
    if (!s.readings.length) h += '<div class="empty">No readings yet.</div>';
    s.readings.forEach(function (r) {
      var l = s.lights.filter(function (x) { return x.id === r.facing; })[0];
      h += '<div class="li" data-act="editReading" data-id="' + esc(r.id) + '"><span class="tag">' + esc(r.id) + '</span><div class="t"><b>' + (r.lux !== '' && r.lux !== undefined ? esc(r.lux) + ' lux' : 'no lux') + (r.cct ? ' · ' + (num(r.cct) > 0 ? sw(num(r.cct)) : '') + esc(r.cct) + ' K' : '') + '</b><span>facing ' + esc(l ? l.id + ' ' + (l.name || '') : r.facing || '?') + (r.x && r.y ? ' · xy ' + esc(r.x) + ', ' + esc(r.y) : '') + '</span></div><span class="sub">›</span></div>';
    });
    h += '</div>';

    h += '<div class="card"><div class="sec"><h2>Spaces</h2><button class="add" data-act="addSpace">+ Background</button></div><p class="h">The main room is the one the HDRI tripod stands in. Anything you only see through a door, window or opening is a background space.</p>';
    h += planSvg(s);
    h += '<div class="li" data-act="editMain"><span class="tag w">main</span><div class="t"><b>' + esc(mr.name || 'Main room') + '</b><span>' + (mr.exterior ? 'exterior, no walls' : (mr.width && mr.depth ? mr.width + ' × ' + mr.depth + (mr.height ? ' × ' + mr.height : '') + ' ' + u : 'tap to measure')) + (mr.tripH ? ' · tripod ' + dim(mr.tripH, u) + ' high' : '') + '</span></div><span class="sub">›</span></div>';
    s.spaces.forEach(function (b) {
      h += '<div class="li" data-act="editSpace" data-id="' + esc(b.id) + '"><span class="tag">' + esc(b.id) + '</span><div class="t"><b>' + esc(b.name || 'Background') + '</b><span>through wall ' + esc(b.wall || '?') + (b.openW ? ' · opening ' + dim(b.openW, u) : '') + (b.lit === 'yes' ? ' · has its own lights' : '') + '</span></div><span class="sub">›</span></div>';
    });
    h += '</div>';
    h += '<button class="btn g" data-act="export">Export for Blender (.zip)</button><button class="btn d" data-act="delSetup">Delete this setup</button>';
    return h;
  }
  // Top-down sketch of the main room, tripod and openings.
  function planSvg(s) {
    var mr = s.main, W = num(mr.width), D = num(mr.depth);
    if (mr.exterior || !(W > 0) || !(D > 0)) return '';
    var sc = Math.min(260 / W, 150 / D), w = W * sc, d = D * sc, ox = (320 - w) / 2, oy = 22;
    var t = '<svg class="plan" viewBox="0 0 320 ' + (d + 46) + '" width="100%"><rect x="' + ox + '" y="' + oy + '" width="' + w + '" height="' + d + '" fill="#161a21" stroke="#8d95a3" stroke-width="2" rx="2"/>';
    var lab = function (x, y, s2) { return '<text x="' + x + '" y="' + y + '" fill="#8d95a3" font-size="11" font-weight="700" text-anchor="middle">' + s2 + '</text>'; };
    t += lab(160, 14, 'A · behind subject') + lab(160, oy + d + 16, 'C · behind camera') + lab(ox - 9, oy + d / 2 + 4, 'D') + lab(ox + w + 9, oy + d / 2 + 4, 'B');
    s.spaces.forEach(function (b) {
      var ow = num(b.openW), off = num(b.openOff);
      if (!(ow > 0) || !isFinite(off)) return;
      var a = off * sc, l = ow * sc, st = 'stroke="#6cb8ff" stroke-width="5" stroke-linecap="round"';
      if (b.wall === 'A') t += '<line x1="' + (ox + a) + '" y1="' + oy + '" x2="' + (ox + a + l) + '" y2="' + oy + '" ' + st + '/>';
      if (b.wall === 'B') t += '<line x1="' + (ox + w) + '" y1="' + (oy + a) + '" x2="' + (ox + w) + '" y2="' + (oy + a + l) + '" ' + st + '/>';
      if (b.wall === 'C') t += '<line x1="' + (ox + w - a) + '" y1="' + (oy + d) + '" x2="' + (ox + w - a - l) + '" y2="' + (oy + d) + '" ' + st + '/>';
      if (b.wall === 'D') t += '<line x1="' + ox + '" y1="' + (oy + d - a) + '" x2="' + ox + '" y2="' + (oy + d - a - l) + '" ' + st + '/>';
    });
    var tx = num(mr.tripX), ty = num(mr.tripY);
    if (isFinite(tx) && isFinite(ty)) t += '<circle cx="' + (ox + tx * sc) + '" cy="' + (oy + ty * sc) + '" r="6" fill="#ffb057"/><text x="' + (ox + tx * sc + 10) + '" y="' + (oy + ty * sc + 4) + '" fill="#ffb057" font-size="11" font-weight="700">HDRI</text>';
    return t + '</svg>';
  }

  // ---------- sheet (forms) ----------
  var sheetSave = null, sheetDel = null;
  function field(f, v, u) {
    v = v === undefined || v === null ? (f.def === undefined ? '' : f.def) : v;
    var inner;
    if (f.type === 'select') inner = '<select data-k="' + f.k + '">' + f.options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(v) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select><em>▾</em>';
    else if (f.type === 'area') inner = '<textarea data-k="' + f.k + '">' + esc(v) + '</textarea>';
    else if (f.type === 'text' || f.type === 'date') inner = '<input data-k="' + f.k + '" type="' + f.type + '" value="' + esc(v) + '">';
    else inner = '<input data-k="' + f.k + '" type="number" inputmode="decimal" step="any" value="' + esc(v) + '"><em>' + (f.type === 'dim' ? u : (f.unit || '')) + '</em>';
    return '<label class="f"><span>' + f.label + '</span><div class="inp">' + inner + '</div>' + (f.hint ? '<small>' + f.hint + '</small>' : '') + '</label>';
  }
  function sheet(title, hint, fields, obj, u, onSave, onDel) {
    var h = '<h3>' + title + '</h3>' + (hint ? '<p class="h">' + hint + '</p>' : ''), i = 0;
    while (i < fields.length) {
      if (fields[i].half && fields[i + 1] && fields[i + 1].half) { h += '<div class="row">' + field(fields[i], obj[fields[i].k], u) + field(fields[i + 1], obj[fields[i + 1].k], u) + '</div>'; i += 2; }
      else { h += field(fields[i], obj[fields[i].k], u); i++; }
    }
    h += '<button class="btn" data-act="sheetSave">Save</button>' + (onDel ? '<button class="btn d" data-act="sheetDel">Delete</button>' : '') + '<button class="btn o" data-act="sheetClose">Cancel</button>';
    $('box').innerHTML = h; $('sheet').className = 'on'; $('box').scrollTop = 0;
    sheetSave = function () {
      var els = $('box').querySelectorAll('[data-k]'), j;
      for (j = 0; j < els.length; j++) obj[els[j].getAttribute('data-k')] = els[j].value.trim();
      onSave(obj); closeSheet(); save(); render();
    };
    sheetDel = onDel ? function () { onDel(); closeSheet(); save(); render(); } : null;
  }
  function closeSheet() { $('sheet').className = ''; sheetSave = sheetDel = null; }

  var F_SETUP = [
    { k: 'name', label: 'Setup name', type: 'text', hint: 'e.g. Kitchen wide, Sc 12' },
    { k: 'date', label: 'Date', type: 'date', half: 1 }, { k: 'units', label: 'Lengths in', type: 'select', options: [['ft', 'Feet'], ['m', 'Metres']], half: 1 },
    { k: 'camera', label: 'HDRI camera', type: 'text', half: 1 }, { k: 'wbK', label: 'HDRI camera WB', type: 'num', unit: 'K', half: 1 },
    { k: 'notes', label: 'Notes', type: 'area' }];
  function fLight(s) {
    return [
      { k: 'name', label: 'Name', type: 'text', hint: 'What you would call it on set: Key 4×4, Practical lamp' },
      { k: 'type', label: 'Shape', type: 'select', options: TYPES },
      { k: 'width', label: 'Width or diameter', type: 'dim', half: 1 }, { k: 'height', label: 'Height', type: 'dim', half: 1, hint: 'Leave empty if round' },
      { k: 'spread', label: 'Spread', type: 'num', unit: '°', half: 1, hint: 'Open face 180, soft grid ~40–60' }, { k: 'beam', label: 'Beam angle', type: 'num', unit: '°', half: 1, hint: 'Spots and fresnels only' },
      { k: 'distance', label: 'Distance to asset', type: 'dim', half: 1, hint: 'Optional, checks placement' }, { k: 'cct', label: 'Set colour temp', type: 'num', unit: 'K', half: 1 },
      { k: 'space', label: 'Where is it?', type: 'select', options: [['main', 'Main room']].concat(s.spaces.map(function (b) { return [b.id, b.id + ' · ' + (b.name || 'Background')]; })) },
      { k: 'notes', label: 'Notes', type: 'area', hint: 'Diffusion, grid, gels, dimmer level' }];
  }
  function fReading(s) {
    return [
      { k: 'facing', label: 'Meter facing', type: 'select', options: s.lights.map(function (l) { return [l.id, l.id + ' · ' + (l.name || 'Unnamed')]; }).concat([['up', 'Straight up'], ['camera', 'Toward hero camera'], ['other', 'Other (say in notes)']]) },
      { k: 'lux', label: 'Illuminance', type: 'num', unit: 'lux', half: 1 }, { k: 'cct', label: 'CCT', type: 'num', unit: 'K', half: 1 },
      { k: 'x', label: 'CIE x', type: 'num', half: 1 }, { k: 'y', label: 'CIE y', type: 'num', half: 1, hint: 'From the meter’s full-colour mode' },
      { k: 'duv', label: 'Duv / tint', type: 'num', hint: 'Optional. Green is positive.' },
      { k: 'notes', label: 'Notes', type: 'area' }];
  }
  var F_MAIN = [
    { k: 'name', label: 'Name', type: 'text', def: 'Main room' },
    { k: 'exterior', label: 'Kind', type: 'select', options: [['', 'Room with walls'], ['1', 'Exterior, no walls']] },
    { k: 'width', label: 'Width (walls A and C)', type: 'dim', half: 1 }, { k: 'depth', label: 'Depth (walls B and D)', type: 'dim', half: 1 },
    { k: 'height', label: 'Ceiling height', type: 'dim' },
    { k: 'tripX', label: 'Tripod from wall D (left)', type: 'dim', half: 1 }, { k: 'tripY', label: 'Tripod from wall A', type: 'dim', half: 1 },
    { k: 'tripH', label: 'Lens height off floor', type: 'dim' },
    { k: 'notes', label: 'Notes', type: 'area', hint: 'Odd shapes, wall colours, big bounce surfaces' }];
  var F_SPACE = [
    { k: 'name', label: 'Name', type: 'text', hint: 'Hallway, bedroom, back yard' },
    { k: 'kind', label: 'Kind', type: 'select', options: KINDS, half: 1 }, { k: 'wall', label: 'Seen through wall', type: 'select', options: WALLS, half: 1 },
    { k: 'openW', label: 'Opening width', type: 'dim', half: 1 }, { k: 'openH', label: 'Opening height', type: 'dim', half: 1 },
    { k: 'openOff', label: 'Opening starts', type: 'dim', half: 1, hint: 'From the left end of that wall, facing it' }, { k: 'openSill', label: 'Sill height', type: 'dim', half: 1, hint: '0 for a doorway' },
    { k: 'width', label: 'Space width', type: 'dim', half: 1 }, { k: 'depth', label: 'Depth beyond opening', type: 'dim', half: 1 },
    { k: 'height', label: 'Ceiling height', type: 'dim', half: 1 }, { k: 'lit', label: 'Own lights?', type: 'select', options: [['no', 'No, spill only'], ['yes', 'Yes']], half: 1 },
    { k: 'notes', label: 'Notes', type: 'area' }];
  var WALLHINT = 'Stand at the hero camera and face the subject. Wall A is behind the subject, B is on your right, C is behind you, D is on your left.';

  function act(a, id) {
    var s = setup(), x;
    if (a === 'newSetup') {
      x = { id: 's' + Date.now(), name: '', date: today(), units: 'ft', camera: '', wbK: '', notes: '', lights: [], readings: [], main: { name: 'Main room' }, spaces: [] };
      sheet('New setup', 'One per HDRI capture.', F_SETUP, x, 'ft', function () { S.setups.push(x); open = x.id; });
    } else if (a === 'open') { open = id; resetR = true; render(); window.scrollTo(0, 0); }
    else if (a === 'close') { open = null; render(); }
    else if (a === 'sheetSave') { if (sheetSave) sheetSave(); }
    else if (a === 'sheetDel') { if (sheetDel) sheetDel(); }
    else if (a === 'sheetClose') closeSheet();
    else if (!s) return;
    else if (a === 'editSetup') sheet('Setup', '', F_SETUP, s, s.units, function () {});
    else if (a === 'delSetup') {
      if (act.armed === s.id) { S.setups = S.setups.filter(function (q) { return q !== s; }); open = null; act.armed = null; save(); render(); toast('Setup deleted'); }
      else { act.armed = s.id; toast('Tap delete again to confirm'); setTimeout(function () { act.armed = null; }, 3000); }
    } else if (a === 'addLight') {
      x = { id: nextId(s.lights, 'L'), type: 'area_rect', space: 'main' };
      sheet('Light ' + x.id, 'Real size beats the size guessed from the HDRI.', fLight(s), x, s.units, function () { s.lights.push(x); });
    } else if (a === 'editLight') {
      x = s.lights.filter(function (l) { return l.id === id; })[0];
      if (x) sheet('Light ' + x.id, '', fLight(s), x, s.units, function () {}, function () { s.lights = s.lights.filter(function (l) { return l !== x; }); });
    } else if (a === 'addReading') {
      var un = s.lights.filter(function (l) { return !s.readings.some(function (r) { return r.facing === l.id; }); })[0];
      x = { id: nextId(s.readings, 'R'), facing: un ? un.id : 'up' };
      sheet('Reading ' + x.id, 'All lights on, as they are for the take.', fReading(s), x, s.units, function () { s.readings.push(x); });
    } else if (a === 'editReading') {
      x = s.readings.filter(function (r) { return r.id === id; })[0];
      if (x) sheet('Reading ' + x.id, '', fReading(s), x, s.units, function () {}, function () { s.readings = s.readings.filter(function (r) { return r !== x; }); });
    } else if (a === 'editMain') sheet('Main room', WALLHINT, F_MAIN, s.main, s.units, function () {});
    else if (a === 'addSpace') {
      x = { id: nextId(s.spaces, 'S'), kind: 'room', wall: 'A', lit: 'no' };
      sheet('Background ' + x.id, WALLHINT, F_SPACE, x, s.units, function () { s.spaces.push(x); });
    } else if (a === 'editSpace') {
      x = s.spaces.filter(function (b) { return b.id === id; })[0];
      if (x) sheet('Background ' + x.id, WALLHINT, F_SPACE, x, s.units, function () {}, function () {
        s.spaces = s.spaces.filter(function (b) { return b !== x; });
        s.lights.forEach(function (l) { if (l.space === x.id) l.space = 'main'; });
      });
    } else if (a === 'export') {
      var ex = FK.exportFiles(s), bytes = FK.zip(ex.files), name = ex.id + '.zip';
      if (window.Android && window.Android.saveFile) return window.Android.saveFile(name, 'application/zip', FK.b64(bytes));
      if (dlNS) {
        dlNS.save({ filename: name, data: new Uint8Array(bytes) }).then(function () { toast('Export saved'); }, function (e) {
          var c = e && e.code;
          if (c === 'declined') return;
          if (c === 'host_unavailable') toast('Open this in a browser to save files');
          else if (c === 'rate_limited') toast('Finish the open save first');
          else toast('Could not save the export');
        });
        return;
      }
      var blob = new Blob([new Uint8Array(bytes)], { type: 'application/zip' }), file = null;
      try { file = new File([blob], name, { type: 'application/zip' }); } catch (e) {}
      // iPhone / iPad: share sheet -> Save to Files, AirDrop, Messages, Mail.
      if (file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: name }).then(function () { toast('Export shared'); }, function (err) {
          if (!err || err.name !== 'AbortError') download(blob, name);
        });
      } else download(blob, name);
    }
  }
  function download(blob, name) {
    var url = URL.createObjectURL(blob), el = document.createElement('a');
    el.href = url; el.download = name; document.body.appendChild(el); el.click(); el.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
    toast('Downloaded ' + name);
  }

  // ---------- shell ----------
  var ICON = {
    mired: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>',
    light: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M8 14a6 6 0 1 1 8 0c-.8.8-1 1.5-1 2.5H9c0-1-.2-1.700-1-2.500z"/></svg>',
    log: '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.500h6V4M9 10h6M9 14h6M9 18h3"/></svg>'
  };
  // One page fills the whole screen everywhere. On a big screen (the Duo's inner display,
  // 669 or 951 wide, an iPad or a desktop) the column just widens to the full width;
  // the old two-pane split either side of the fold is switched off.
  var duo = false, resetR = false, lastTab = null, lastDuo = null;
  var MQ = window.matchMedia ? window.matchMedia('(min-width: 640px) and (min-height: 460px)') : null;
  // Gel Book mark: three see-through gel swatches fanned out like a swatch book.
  var MARK = '<svg viewBox="0 0 112 112" aria-hidden="true">' +
    '<rect x="44" y="18" width="24" height="76" rx="6" fill="#ff9f43" opacity=".9" transform="rotate(-26 56 86)" style="mix-blend-mode:screen"/>' +
    '<rect x="44" y="18" width="24" height="76" rx="6" fill="#4d8bff" opacity=".9" transform="rotate(26 56 86)" style="mix-blend-mode:screen"/>' +
    '<rect x="44" y="14" width="24" height="80" rx="6" fill="#6fd98a" opacity=".85" style="mix-blend-mode:screen"/></svg>';
  function head(sub) { return '<header><div class="brand">' + MARK + '<h1>field kit</h1></div><span class="sub">' + sub + '</span></header>'; }
  function tabs() {
    return [['mired', 'Colour'], ['light', 'Light'], ['log', 'Log']].map(function (t) {
      return '<button data-tab="' + t[0] + '"' + (S.tab === t[0] ? ' class="on" aria-current="page"' : '') + '>' + ICON[t[0]] + '<span>' + t[1] + '</span></button>';
    }).join('');
  }
  function render() {
    duo = false;
    document.documentElement.classList.toggle('wide', !!(MQ && MQ.matches));
    var keep = lastTab === S.tab && lastDuo === duo, pl = $('paneL'), pr = $('paneR');
    var sl = keep && pl ? pl.scrollTop : 0, sr = keep && pr && !resetR ? pr.scrollTop : 0;
    var v = S.tab === 'light' ? viewLight() : S.tab === 'log' ? viewLog() : viewMired();
    if (duo) {
      $('app').innerHTML = '<div class="pane L" id="paneL"><div class="top">' + head(v.sub) + '<nav class="seg" aria-label="Sections">' + tabs() + '</nav></div>' + v.left + '</div>' +
        '<div class="fold" aria-hidden="true"></div><div class="pane R" id="paneR">' + v.right + '</div>';
      $('nav').innerHTML = '';
      $('paneL').scrollTop = sl; $('paneR').scrollTop = sr;
    } else {
      $('app').innerHTML = (v.noHead ? '' : head(v.sub)) + v.left + v.right;
      $('nav').innerHTML = tabs();
    }
    resetR = false; lastTab = S.tab; lastDuo = duo;
    if (S.tab === 'mired') { calcMired(); quizDraw(); }
    if (S.tab === 'light') calcLight();
  }
  // Folding, unfolding or rotating resizes the page: switch layouts in place.
  if (MQ) {
    var onMQ = function () { render(); };
    if (MQ.addEventListener) MQ.addEventListener('change', onMQ); else if (MQ.addListener) MQ.addListener(onMQ);
  }
  document.addEventListener('input', function (e) {
    if (!e.target.id) return;
    if (S.tab === 'mired') calcMired(e.target.id); else if (S.tab === 'light') calcLight(e.target.id);
  });
  // Some iPhone pickers only send "change" for drop-downs; handling twice is harmless.
  document.addEventListener('change', function (e) {
    var id = e.target.id;
    if (S.tab === 'light' && /^t_(u|add|iso|nd|sa|fps)$/.test(id)) calcLight(id);
  });
  document.addEventListener('click', function (e) {
    var t = e.target, el;
    if (t.id === 'sheet') return closeSheet();
    for (el = t; el && el !== document.body; el = el.parentNode) {
      if (!el.getAttribute) continue;
      if (el.getAttribute('data-tab')) { if (S.tab === el.getAttribute('data-tab')) return; S.tab = el.getAttribute('data-tab'); save(); render(); window.scrollTo(0, 0); return; }
      if (el.getAttribute('data-act')) return act(el.getAttribute('data-act'), el.getAttribute('data-id'));
      if (el.getAttribute('data-quiz')) return quizPick(parseFloat(el.getAttribute('data-quiz')));
      if (el.hasAttribute('data-pick')) { openPicker(); return; }
      if (el.hasAttribute('data-pser')) { openPicker(el.getAttribute('data-pbrand'), el.getAttribute('data-pser')); return; }
      if (el.hasAttribute('data-pbrand')) { openPicker(el.getAttribute('data-pbrand')); return; }
      if (el.hasAttribute('data-pfix')) { pickFixture(el.getAttribute('data-pfix')); return; }
      if (el.hasAttribute('data-beam')) { S.m.t_b = +el.getAttribute('data-beam'); calcLight('t_b'); return; }
      if (el.hasAttribute('data-rm')) { (S.m.t_stack || []).splice(+el.getAttribute('data-rm'), 1); calcLight('t_rm'); return; }
      if (el.hasAttribute('data-tclear')) { S.m.t_stack = []; calcLight('t_rm'); return; }
      if (el.hasAttribute('data-ms') || el.hasAttribute('data-cc') || el.hasAttribute('data-clear')) {
        if (el.hasAttribute('data-clear')) { $('d_s').value = 0; $('d_g').value = 0; }
        else if (el.hasAttribute('data-ms')) $('d_s').value = (num($('d_s').value) || 0) + parseFloat(el.getAttribute('data-ms'));
        else $('d_g').value = Math.round(((num($('d_g').value) || 0) + parseFloat(el.getAttribute('data-cc'))) * 100) / 100;
        calcMired('d_s'); return;
      }
    }
  });
  window.fkBack = function () {
    if ($('sheet').className === 'on') { closeSheet(); return true; }
    if (S.tab === 'log' && open) { open = null; render(); return true; }
    return false;
  };
  render();
  cloudStart();
})();
