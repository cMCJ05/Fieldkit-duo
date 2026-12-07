// Field Kit core math: no DOM, testable in Node.
(function (root) {
  var FK = {};
  FK.mired = function (k) { return 1e6 / k; };
  FK.kelvin = function (m) { return 1e6 / m; };

  // "Make a fixedK light look the way a refLightK light looks at camera WB refWbK."
  // The look is the mired offset between light and camera WB; keep that offset.
  FK.wbMatch = function (fixedK, refLightK, refWbK) {
    var offset = FK.mired(refLightK) - FK.mired(refWbK); // + = warmer than neutral
    var m = FK.mired(fixedK) - offset;
    return {
      offset: offset,
      wbMired: m,
      wbK: m > 0 ? 1e6 / m : null,
      gelShift: FK.mired(refLightK) - FK.mired(fixedK) // gel on the light if WB stays at refWbK
    };
  };
  // Camera WB that renders lightK warmer (+) or cooler (-) than neutral by offset mired.
  FK.wbForOffset = function (lightK, offset) {
    var m = FK.mired(lightK) - offset;
    return m > 0 ? 1e6 / m : null;
  };
  FK.shift = function (fromK, toK) { return FK.mired(toK) - FK.mired(fromK); };
  FK.applyShift = function (k, shift) {
    var m = FK.mired(k) + shift;
    return m > 0 ? 1e6 / m : null;
  };

  // Lee nominal mired shifts.
  FK.GELS = [
    { n: 'Full CTO', s: 159 }, { n: '3/4 CTO', s: 124 }, { n: '1/2 CTO', s: 109 },
    { n: '1/4 CTO', s: 64 }, { n: '1/8 CTO', s: 26 },
    { n: 'Full CTB', s: -137 }, { n: '3/4 CTB', s: -112 }, { n: '1/2 CTB', s: -78 },
    { n: '1/4 CTB', s: -35 }, { n: '1/8 CTB', s: -18 }
  ];
  // Lee C.T. Straw (CTS): warming with a yellow bias. Mired shifts from Lee data sheets 441-444.
  FK.STRAW = [
    { n: 'Full CTS', s: 160 }, { n: '1/2 CTS', s: 81 }, { n: '1/4 CTS', s: 42 }, { n: '1/8 CTS', s: 20 }
  ];
  // Lee Plus Green 244/245/246/278 and Minus Green 247/248/249/279, as CC camera-filter units
  // (+ green, - magenta). Lee rates full = CC30, half = CC15, quarter = CC7.5; eighth is
  // "very slight", taken here as half a quarter. These move tint, not colour temperature.
  FK.GREEN = [
    { n: 'Full', cc: 30 }, { n: '1/2', cc: 15 }, { n: '1/4', cc: 7.5 }, { n: '1/8', cc: 3.75 }
  ];
  // Rough Duv for a CC green value: about 0.004 Duv per eighth (Waveform Lighting measurement).
  FK.ccToDuv = function (cc) { return cc * 0.004 / 3.75; };
  // Closest single gel or pair for a target shift. Prefers one gel when it is within 6 mired.
  FK.bestGel = function (target) {
    if (Math.abs(target) < 9) return { gels: [], sum: 0, err: -target };
    var pool = FK.GELS.filter(function (g) { return (g.s > 0) === (target > 0); });
    var best = null, bestOne = null;
    pool.forEach(function (a) {
      var e1 = Math.abs(a.s - target);
      if (!bestOne || e1 < bestOne.e) bestOne = { gels: [a], sum: a.s, e: e1 };
      pool.forEach(function (b) {
        var e2 = Math.abs(a.s + b.s - target);
        if (!best || e2 < best.e) best = { gels: [a, b], sum: a.s + b.s, e: e2 };
      });
    });
    var pick = (bestOne.e <= 6 || bestOne.e <= best.e) ? bestOne : best;
    return { gels: pick.gels, sum: pick.sum, err: pick.sum - target };
  };

  // Approximate blackbody colour for swatches (Tanner Helland fit).
  FK.bbColor = function (k) {
    var t = Math.max(1000, Math.min(40000, k)) / 100, r, g, b;
    r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = t >= 66 ? 255 : (t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307);
    function c(v) { return Math.round(Math.max(0, Math.min(255, v))); }
    return 'rgb(' + c(r) + ',' + c(g) + ',' + c(b) + ')';
  };

  FK.CHART = [
    [1900, 'Candle flame'], [2200, 'Warm dim LED, sodium-ish'], [2700, 'Household tungsten'],
    [2900, ''], [3200, 'Tungsten film light'], [3400, 'Photoflood'], [3600, ''], [3800, ''],
    [4000, 'Cool white fluorescent'], [4300, 'Mixed / "moonlight" WB'], [4500, ''], [4800, ''],
    [5000, 'D50, horizon daylight'], [5200, ''], [5600, 'Daylight film light, HMI'], [6000, 'Flash'],
    [6500, 'D65, overcast sky'], [7000, ''], [7500, 'Open shade'], [8000, ''], [9000, ''],
    [10000, 'Blue sky skylight'], [12000, ''], [15000, 'Deep blue sky']
  ];

  // ---------- Fixtures ----------
  // Published photometrics: lux on axis at each throw (metres). Intensity in candela is
  // worked out from those (lux x distance squared, averaged), so any distance can be estimated.
  FK.FIXTURES = [
    { id: 'm40', name: 'ARRI M40', kind: '4 kW HMI, open face (MAX reflector)', cct: 5600, rated: 7,
      src: 'ARRI M-Series M40 data sheet',
      modes: [
        { n: 'Spot', deg: 18, lux: [[7, 40300], [10, 19700], [15, 8750]], dia: [2.2, 3.1, 4.7] },
        { n: 'Medium', deg: 30, lux: [[7, 13500], [10, 6500], [15, 2900]], dia: [3.6, 5.2, 7.8] },
        { n: 'Flood', deg: 52, lux: [[7, 5000], [10, 2450], [15, 1075]], dia: [6.1, 8.8, 13.2] }
      ] }
  ];
  FK.candela = function (mode) {
    var t = 0; mode.lux.forEach(function (p) { t += p[1] * p[0] * p[0]; }); return t / mode.lux.length;
  };
  // Lux on axis at dM metres, and beam diameter at that throw (scaled from the published
  // diameters when there are any, otherwise from the beam angle).
  FK.throwAt = function (fix, mi, dM) {
    var m = fix.modes[mi], k = 0;
    if (m.dia) { m.dia.forEach(function (v, i) { k += v / m.lux[i][0]; }); k /= m.dia.length; }
    else k = 2 * Math.tan(m.deg * Math.PI / 360);
    return { lux: FK.candela(m) / (dM * dM), beamM: dM * k };
  };

  // ---------- Gels, ND and diffusion for the stack ----------
  // t = LEE published transmission Y% (Source C, 6774 K, close to an HMI). ms = mired shift,
  // cc = green (+) / magenta (-) in CC units. approx: LEE prints only ">85".
  FK.FILTERS = [
    { id: '204', g: 'CTO', n: 'Full CTO', t: 55.4, ms: 159 }, { id: '285', g: 'CTO', n: '3/4 CTO', t: 61.3, ms: 124 },
    { id: '205', g: 'CTO', n: '1/2 CTO', t: 70.8, ms: 109 }, { id: '206', g: 'CTO', n: '1/4 CTO', t: 79.1, ms: 64 },
    { id: '223', g: 'CTO', n: '1/8 CTO', t: 85.2, ms: 26 },
    { id: '201', g: 'CTB', n: 'Full CTB', t: 34.0, ms: -137 }, { id: '281', g: 'CTB', n: '3/4 CTB', t: 45.5, ms: -112 },
    { id: '202', g: 'CTB', n: '1/2 CTB', t: 54.9, ms: -78 }, { id: '203', g: 'CTB', n: '1/4 CTB', t: 69.2, ms: -35 },
    { id: '218', g: 'CTB', n: '1/8 CTB', t: 81.3, ms: -18 },
    { id: '441', g: 'CT Straw', n: 'Full CTS', t: 57.3, ms: 160 }, { id: '442', g: 'CT Straw', n: '1/2 CTS', t: 71.2, ms: 81 },
    { id: '443', g: 'CT Straw', n: '1/4 CTS', t: 79.8, ms: 42 }, { id: '444', g: 'CT Straw', n: '1/8 CTS', t: 83.1, ms: 20 },
    { id: '244', g: 'Plus Green', n: 'Full Plus Green', t: 74.2, cc: 30 }, { id: '245', g: 'Plus Green', n: '1/2 Plus Green', t: 81.7, cc: 15 },
    { id: '246', g: 'Plus Green', n: '1/4 Plus Green', t: 84.6, cc: 7.5 }, { id: '278', g: 'Plus Green', n: '1/8 Plus Green', t: 87.7, cc: 3.75 },
    { id: '247', g: 'Minus Green', n: 'Full Minus Green', t: 57.8, cc: -30 }, { id: '248', g: 'Minus Green', n: '1/2 Minus Green', t: 72.0, cc: -15 },
    { id: '249', g: 'Minus Green', n: '1/4 Minus Green', t: 82.4, cc: -7.5 }, { id: '279', g: 'Minus Green', n: '1/8 Minus Green', t: 86.5, cc: -3.75 },
    { id: '209', g: 'ND', n: '.3 ND', t: 51.2 }, { id: '210', g: 'ND', n: '.6 ND', t: 23.5 }, { id: '211', g: 'ND', n: '.9 ND', t: 13.7 },
    { id: '216', g: 'Diffusion', n: 'Full White (216)', t: 36 }, { id: '400', g: 'Diffusion', n: 'LEELux (400)', t: 36 },
    { id: '416', g: 'Diffusion', n: '3/4 White (416)', t: 50 }, { id: '250', g: 'Diffusion', n: '1/2 White (250)', t: 60 },
    { id: '450', g: 'Diffusion', n: '3/8 White (450)', t: 63 }, { id: '410', g: 'Diffusion', n: 'Opal Frost (410)', t: 71 },
    { id: '251', g: 'Diffusion', n: '1/4 White (251)', t: 80 }, { id: '252', g: 'Diffusion', n: '1/8 White (252)', t: 87, approx: 1 },
    { id: '253', g: 'Diffusion', n: 'Hampshire Frost (253)', t: 88, approx: 1 }, { id: '452', g: 'Diffusion', n: '1/16 White (452)', t: 90, approx: 1 },
    // LEE 269 Heat Shield: clear film that protects gels; colour-neutral, 91% (Source C).
    { id: '269', g: 'Heat Shield', n: 'Heat Shield (269)', t: 91, shield: 1 }
  ];
  FK.filter = function (id) { for (var i = 0; i < FK.FILTERS.length; i++) if (FK.FILTERS[i].id === id) return FK.FILTERS[i]; return null; };
  // Combine a stack: transmissions multiply, mired and CC shifts add.
  FK.stackTotals = function (ids) {
    var T = 1, ms = 0, cc = 0, approx = false, items = [];
    ids.forEach(function (id) {
      var f = FK.filter(id); if (!f) return;
      T *= f.t / 100; ms += f.ms || 0; cc += f.cc || 0; if (f.approx) approx = true; items.push(f);
    });
    return { items: items, T: T, stops: items.length ? Math.log(1 / T) / Math.LN2 : 0, ms: ms, cc: cc, approx: approx };
  };

  // Light tools
  FK.stops = function (ratio) { return Math.log(ratio) / Math.LN2; };
  FK.invSquare = function (d1, d2) { var r = (d1 * d1) / (d2 * d2); return { ratio: r, stops: FK.stops(r) }; };
  FK.FC = 10.7639; // lux per foot-candle
  FK.toM = function (v, unit) { return unit === 'ft' ? v * 0.3048 : v; };

  // CSV + ZIP (stored, no compression)
  FK.csv = function (rows) {
    return rows.map(function (r) {
      return r.map(function (v) {
        v = (v === null || v === undefined) ? '' : String(v);
        return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(',');
    }).join('\r\n') + '\r\n';
  };
  FK.utf8 = function (s) {
    var out = [], i, c;
    s = unescape(encodeURIComponent(s));
    for (i = 0; i < s.length; i++) { c = s.charCodeAt(i); out.push(c); }
    return out;
  };
  var CRC = null;
  FK.crc32 = function (bytes) {
    var i, j, c;
    if (!CRC) { CRC = []; for (i = 0; i < 256; i++) { c = i; for (j = 0; j < 8; j++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[i] = c >>> 0; } }
    c = 0xFFFFFFFF;
    for (i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  };
  FK.zip = function (files) { // [{name, text}] -> byte array
    var out = [], central = [], n = 0;
    function u16(a, v) { a.push(v & 255, (v >>> 8) & 255); }
    function u32(a, v) { a.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); }
    files.forEach(function (f) {
      var name = FK.utf8(f.name), data = FK.utf8(f.text), crc = FK.crc32(data), off = out.length;
      u32(out, 0x04034b50); u16(out, 20); u16(out, 0x0800); u16(out, 0); u16(out, 0); u16(out, 0x21);
      u32(out, crc); u32(out, data.length); u32(out, data.length); u16(out, name.length); u16(out, 0);
      Array.prototype.push.apply(out, name);
      for (var i = 0; i < data.length; i++) out.push(data[i]);
      u32(central, 0x02014b50); u16(central, 20); u16(central, 20); u16(central, 0x0800); u16(central, 0);
      u16(central, 0); u16(central, 0x21); u32(central, crc); u32(central, data.length); u32(central, data.length);
      u16(central, name.length); u16(central, 0); u16(central, 0); u16(central, 0); u16(central, 0);
      u32(central, 0); u32(central, off);
      Array.prototype.push.apply(central, name);
      n++;
    });
    var cdOff = out.length;
    for (var i = 0; i < central.length; i++) out.push(central[i]);
    u32(out, 0x06054b50); u16(out, 0); u16(out, 0); u16(out, n); u16(out, n);
    u32(out, central.length); u32(out, cdOff); u16(out, 0);
    return out;
  };
  FK.b64 = function (bytes) {
    var s = '', i;
    for (i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.slice(i, i + 8192));
    return btoa(s);
  };
  FK.slug = function (s) { return String(s || 'setup').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'setup'; };

  // Build the export files for one setup. All lengths in metres.
  FK.exportFiles = function (s) {
    var u = s.units || 'ft', id = FK.slug(s.name) + (s.date ? '_' + s.date : '');
    function m(v) { return (v === '' || v === null || v === undefined || isNaN(+v)) ? '' : +FK.toM(+v, u).toFixed(3); }
    var mr = s.main || {};
    var setup = [['key', 'value'], ['setup_id', id], ['name', s.name], ['date', s.date], ['hdri_camera', s.camera],
      ['camera_wb_k', s.wbK], ['exterior', mr.exterior ? 1 : 0],
      ['tripod_from_wall_d_m', m(mr.tripX)], ['tripod_from_wall_a_m', m(mr.tripY)], ['tripod_height_m', m(mr.tripH)],
      ['wall_convention', 'From hero camera facing subject: A=behind subject, B=right, C=behind camera, D=left. Origin = floor corner of walls A and D; +x along A toward B; +y along D toward C; +z up.'],
      ['input_units', u], ['notes', s.notes], ['app', 'Field Kit 0.1']];
    var lights = [['setup_id', 'light_id', 'name', 'type', 'width_m', 'height_m', 'spread_deg', 'beam_deg', 'distance_m', 'nominal_cct_k', 'in_space', 'notes']];
    (s.lights || []).forEach(function (l) {
      lights.push([id, l.id, l.name, l.type, m(l.width), m(l.height), l.spread, l.beam, m(l.distance), l.cct, l.space || 'main', l.notes]);
    });
    var readings = [['setup_id', 'reading_id', 'facing', 'lux', 'cct_k', 'duv', 'cie_x', 'cie_y', 'notes']];
    (s.readings || []).forEach(function (r) {
      readings.push([id, r.id, r.facing, r.lux, r.cct, r.duv, r.x, r.y, r.notes]);
    });
    var spaces = [['setup_id', 'space_id', 'role', 'name', 'kind', 'width_m', 'depth_m', 'height_m', 'via_wall',
      'opening_width_m', 'opening_height_m', 'opening_sill_m', 'opening_offset_m', 'has_own_lights', 'notes']];
    spaces.push([id, 'main', 'main', mr.name || 'Main room', mr.exterior ? 'exterior' : 'room', m(mr.width), m(mr.depth), m(mr.height), '', '', '', '', '', '', mr.notes]);
    (s.spaces || []).forEach(function (b) {
      spaces.push([id, b.id, 'background', b.name, b.kind, m(b.width), m(b.depth), m(b.height), b.wall,
        m(b.openW), m(b.openH), m(b.openSill), m(b.openOff), b.lit === 'yes' ? 1 : 0, b.notes]);
    });
    var readme = 'Field Kit export: ' + id + '\r\n\r\n' +
      'setup.csv     capture info, tripod position, wall convention\r\n' +
      'lights.csv    one row per fixture (sizes in metres)\r\n' +
      'readings.csv  one row per meter reading; "facing" is a light_id or "up"/custom\r\n' +
      'spaces.csv    main room + background spaces seen through openings\r\n\r\n' +
      'Main room = the space the HDRI tripod stands in. Walls: stand at the hero camera facing the subject.\r\n' +
      'A = wall behind the subject, B = right, C = behind camera, D = left (clockwise from above).\r\n' +
      'width = length of walls A/C, depth = length of walls B/D.\r\n' +
      'opening_offset = distance from the left end of that wall (seen from inside, facing it) to the opening.\r\n';
    return { id: id, files: [
      { name: id + '/README.txt', text: readme }, { name: id + '/setup.csv', text: FK.csv(setup) },
      { name: id + '/lights.csv', text: FK.csv(lights) }, { name: id + '/readings.csv', text: FK.csv(readings) },
      { name: id + '/spaces.csv', text: FK.csv(spaces) } ] };
  };

  root.FK = FK;
  if (typeof module !== 'undefined') module.exports = FK;
})(typeof window !== 'undefined' ? window : globalThis);
