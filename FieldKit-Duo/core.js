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
  // Each fixture lists the manufacturer's published lux on axis, by modifier ("mode"),
  // colour temperature and distance in metres: data[K] = [[metres, lux], ...].
  // Between published distances the fall-off follows the published numbers (log-log), so
  // tubes and close-range reflectors that don't obey inverse-square are still right at the
  // published points. Beyond the farthest point it falls off by inverse-square; nearer than
  // the closest point it continues the first measured slope. Between published colour
  // temperatures, output is blended on the mired scale; outside them, the nearest is used.
  var D = function (dists, rows) { // rows: {K: [lux...]} -> {K: [[d, lux], ...]}
    var out = {}, k;
    for (k in rows) out[k] = rows[k].map(function (v, i) { return [dists[i], v]; });
    return out;
  };
  var A600 = [1, 2, 3, 5, 7], A3 = [1, 3, 5], A1200 = [3, 5, 7, 9], NT = [1, 2, 3];
  // Turn a printed table into per-modifier curves. rows: {K: [[values at dists[0]], [values at dists[1]], ...]};
  // returns one {K: [[d, lux], ...]} per column; null cells (not published) are skipped.
  var TBL = function (dists, rows) {
    var first = rows[Object.keys(rows)[0]][0], cols = [], j, k, i;
    for (j = 0; j < first.length; j++) {
      var o = {};
      for (k in rows) { var pts = []; for (i = 0; i < dists.length; i++) { var v = rows[k][i][j]; if (v !== null && v !== undefined) pts.push([dists[i], v]); } if (pts.length) o[k] = pts; }
      cols.push(o);
    }
    return cols;
  };
  // Electro Storm column order: bare, reflector 50/35/20, Spotlight Max 50/36/19, F14 Fresnel 18/50.
  var ELECTRO = function (c) {
    return [
      { n: 'Medium reflector 35°', deg: 35, data: c[2] }, { n: 'Wide reflector 50°', deg: 50, data: c[1] }, { n: 'Narrow reflector 20°', deg: 20, data: c[3] },
      { n: 'F14 Fresnel spot 18°', deg: 18, data: c[7] }, { n: 'F14 Fresnel flood 50°', deg: 50, data: c[8] },
      { n: 'Spotlight Max 19°', deg: 19, data: c[6] }, { n: 'Spotlight Max 36°', deg: 36, data: c[5] }, { n: 'Spotlight Max 50°', deg: 50, data: c[4] },
      { n: 'Bare bulb', data: c[0] }];
  };
  FK.FIXTURES = [
    // ARRI M40: ARRI M-Series M40 data sheet. Beam size from ARRI's published diameters.
    { id: 'm40', brand: 'ARRI', series: 'M-Series (HMI)', name: 'M40', kind: '4 kW HMI, open face', cct: [5600, 5600], def: 5600,
      modes: [
        { n: 'Spot 18°', deg: 18, dia: [[7, 2.2], [10, 3.1], [15, 4.7]], data: D([7, 10, 15], { 5600: [40300, 19700, 8750] }) },
        { n: 'Medium 30°', deg: 30, dia: [[7, 3.6], [10, 5.2], [15, 7.8]], data: D([7, 10, 15], { 5600: [13500, 6500, 2900] }) },
        { n: 'Flood 52°', deg: 52, dia: [[7, 6.1], [10, 8.8], [15, 13.2]], data: D([7, 10, 15], { 5600: [5000, 2450, 1075] }) }
      ] },
    // ---------- Aputure STORM series (newest) and Electro Storm, with their own modifiers ----------
    // Sources: Aputure help centre and product pages (CS32, 1200x, 1000c, 700x, 400x, 80c),
    // STORM XT52 Manual V1.0, Electro Storm XT26 / CS15 help pages (normal mode, not high-speed).
    { id: 'cs32', brand: 'Aputure', series: 'STORM', name: 'STORM CS32', kind: '2,600 W RGB point source, Aputure Mount', cct: [1800, 20000], def: 5600,
      modes: (function () {
        var c = TBL([3, 5, 10], {
          1800: [[7150, 129400, 65100, 50200, 38800, 18700, 62000, 11600], [3000, 51700, 25700, 17700, 13000, 7240, 25800, 4430], [750, 12925, 6425, 4425, 3250, 1810, 6650, 1253]],
          2500: [[12400, 221700, 113000, 87000, 67300, 33500, 109000, 20200], [5000, 87000, 44200, 30000, 22500, 12300, 43600, 7630], [1250, 21750, 11050, 7500, 5625, 3075, 10960, 2123]],
          3200: [[14800, 261800, 135000, 103000, 80400, 40600, 130000, 24000], [5800, 101000, 52100, 35000, 26600, 14500, 50900, 9000], [1450, 25250, 13025, 8750, 6650, 3625, 12610, 2487]],
          4300: [[15100, 268700, 140000, 106000, 83000, 42100, 135000, 24700], [5900, 105000, 54000, 36000, 27500, 14900, 52600, 9290], [1475, 26250, 13500, 9000, 6875, 3725, 12980, 2513]],
          5600: [[15000, 264200, 138000, 106000, 82000, 41700, 133000, 24500], [5850, 104000, 53400, 35500, 27100, 14700, 52000, 9220], [1463, 26000, 13350, 8875, 6775, 3675, 12760, 2507]],
          6500: [[14700, 259600, 137000, 104000, 80700, 41100, 132000, 24200], [5720, 102000, 52500, 34800, 26800, 14500, 50900, 9050], [1430, 25500, 13125, 8700, 6700, 3625, 12550, 2467]],
          10000: [[13500, 234700, 124000, 94400, 73500, 37400, 121000, 22100], [5270, 92500, 47700, 31700, 24300, 13200, 46400, 8280], [1318, 23125, 11925, 7925, 6075, 3300, 11330, 2237]]
        });
        var pb = { 1800: [31300, 30300, 16460, 1829, 165], 2500: [54500, 51700, 27330, 3037, 273], 3200: [64600, 60800, 31800, 3533, 318], 4300: [66300, 61900, 32600, 3622, 326],
          5600: [65800, 61500, 32100, 3567, 321], 6500: [65000, 60600, 31500, 3500, 315], 10000: [59600, 55700, 28600, 3178, 286] };
        return [
          { n: '30° reflector', deg: 30, data: c[3] }, { n: '20° Ext reflector', deg: 20, data: c[1] }, { n: '25° reflector', deg: 25, data: c[2] },
          { n: '35° reflector', deg: 35, data: c[4] }, { n: '50° reflector', deg: 50, data: c[5] },
          { n: 'Parallel Beam 70', data: D([3, 5, 10, 30, 50], pb) },
          { n: 'CF16 Fresnel spot 18°', deg: 18, data: c[6] }, { n: 'CF16 Fresnel flood 50°', deg: 50, data: c[7] },
          { n: 'Bare bulb', deg: 78, data: c[0] }];
      })() },
    { id: 'xt52', brand: 'Aputure', series: 'STORM', name: 'STORM XT52', kind: '5,200 W tunable white point source, Aputure Mount', cct: [2500, 10000], def: 5600,
      modes: (function () {
        var c = TBL([3, 5], {
          2500: [[15950, null, 151200, 90900, 47800], [5990, 93200, 52500, 31300, 17500]],
          3200: [[19170, null, 182300, 109900, 57800], [7200, 112300, 63400, 37800, 21140]],
          4300: [[22830, null, 218800, 131300, 69300], [8620, 134500, 75900, 45300, 25340]],
          5600: [[22530, null, 214600, 129400, 68200], [8460, 132300, 74700, 44600, 24900]],
          6500: [[22020, null, 210000, 126700, 66800], [8280, 129500, 73000, 43600, 24410]],
          7500: [[20910, null, 199200, 120200, 63300], [7850, 122700, 69100, 41400, 23110]],
          10000: [[17140, null, 163000, 98600, 51900], [6420, 100600, 56800, 33900, 18970]]
        });
        var f = TBL([3, 5], {
          2500: [[127100, 23280], [45800, 8380]], 3200: [[151000, 26760], [56000, 10310]], 4300: [[184500, 33900], [66300, 12230]],
          5600: [[177500, 31700], [65900, 12170]], 6500: [[175500, 32400], [63000, 11680]], 10000: [[130300, 24150], [46700, 8690]]
        });
        return [
          { n: '35° reflector', deg: 35, data: c[3] }, { n: '20° Ext reflector', deg: 20, data: c[1] }, { n: '25° reflector', deg: 25, data: c[2] },
          { n: '50° reflector', deg: 50, data: c[4] },
          { n: 'CF16 Fresnel spot 18°', deg: 18, data: f[0] }, { n: 'CF16 Fresnel flood 50°', deg: 50, data: f[1] },
          { n: 'Bare bulb', data: c[0] }];
      })() },
    { id: 's1200x', brand: 'Aputure', series: 'STORM', name: 'STORM 1200x', kind: '1,200 W tunable white point source', cct: [2500, 10000], def: 5600,
      modes: (function () {
        var c = TBL([3, 5], {
          2500: [[6570, 74000, 32200, 15300], [2510, 25600, 10900, 5420]], 3200: [[8370, 94600, 41100, 19500], [3170, 30900, 13800, 6910]],
          4300: [[8620, 97400, 42400, 20100], [3280, 33600, 14300, 7130]], 5600: [[8490, 96100, 41800, 22500], [3230, 33300, 14100, 7070]],
          6500: [[8370, 94700, 41200, 19500], [3180, 32700, 13900, 6910]], 7500: [[8200, 92800, 40400, 19100], [3120, 32000, 13600, 6800]],
          10000: [[7790, 87900, 38400, 18200], [2960, 30400, 12900, 6470]]
        });
        var f = TBL([3, 5], { // CF12; Aputure's 10,000 K row repeats another light's numbers, so it is left out
          2500: [[64300, 13000], [22400, 4760]], 3200: [[82500, 16500], [28600, 6070]], 4300: [[85300, 17100], [29600, 6280]],
          5600: [[84400, 16900], [29300, 6230]], 6500: [[83300, 16700], [28900, 6120]], 7500: [[81900, 16300], [28400, 6010]]
        });
        return [
          { n: '45° reflector', deg: 45, data: c[3] }, { n: '15° reflector', deg: 15, data: c[1] }, { n: '30° reflector', deg: 30, data: c[2] },
          { n: 'CF12 Fresnel spot 15°', deg: 15, data: f[0] }, { n: 'CF12 Fresnel flood 45°', deg: 45, data: f[1] },
          { n: 'Bare bulb', data: c[0] }];
      })() },
    { id: 's1000c', brand: 'Aputure', series: 'STORM', name: 'STORM 1000c', kind: '1,000 W RGB point source', cct: [1800, 20000], def: 5600,
      modes: (function () {
        var c = TBL([3, 5], {
          1800: [[3500, 39000, 16800, 7900], [1350, 13300, 5500, 2700]], 3200: [[6500, 72000, 31000, 14500], [2500, 24500, 10000, 5100]],
          4300: [[6600, 73000, 31000, 14700], [2550, 25000, 10500, 5200]], 5600: [[6300, 70000, 31000, 14200], [2450, 24000, 10000, 5000]],
          6500: [[6200, 68000, 30000, 14000], [2350, 23500, 9800, 4900]], 10000: [[5200, 57000, 25000, 11500], [2000, 20000, 8200, 4000]],
          20000: [[3900, 43000, 19000, 8800], [1500, 14500, 6200, 3100]]
        });
        var f = TBL([3, 5], {
          1800: [[32500, 6800], [11200, 2500]], 3200: [[52022, 11000], [18000, 4000]], 4300: [[60000, 12500], [20500, 4600]],
          5600: [[61000, 13000], [21000, 4700]], 6500: [[58500, 12500], [20000, 4500]], 10000: [[57000, 12000], [19500, 4300]],
          20000: [[47000, 10000], [16000, 3600]]
        });
        return [
          { n: '45° reflector', deg: 45, data: c[3] }, { n: '15° reflector', deg: 15, data: c[1] }, { n: '30° reflector', deg: 30, data: c[2] },
          { n: 'CF12 Fresnel spot 15°', deg: 15, data: f[0] }, { n: 'CF12 Fresnel flood 45°', deg: 45, data: f[1] },
          { n: 'Bare bulb', data: c[0] }];
      })() },
    { id: 's700x', brand: 'Aputure', series: 'STORM', name: 'STORM 700x', kind: '700 W tunable white point source', cct: [2500, 10000], def: 5600,
      modes: (function () {
        var c = TBL([3, 5], {
          2500: [[4200, 12480, 18120, 37400, 7850], [1588, 3800, 5450, 13020, 3030]], 3200: [[4870, 14430, 20950, 43300, 9990], [1839, 4430, 6350, 15050, 3510]],
          4300: [[6210, 18120, 26430, 54700, 11590], [2330, 5260, 7404, 19000, 4440]], 5600: [[6370, 18670, 27190, 56200, 11900], [2394, 5390, 7700, 19550, 4570]],
          6500: [[6190, 18250, 26520, 54700, 11570], [2333, 4818, 7235, 19050, 4460]], 7500: [[5660, 16760, 24300, 50100, 10610], [2136, 4793, 7087, 17470, 4080]],
          10000: [[4720, 13930, 20200, 41700, 8850], [1778, 4430, 6300, 14520, 3400]]
        });
        return [
          { n: '35° reflector', deg: 35, data: c[1] }, { n: '25° reflector', deg: 25, data: c[2] },
          { n: 'CF10 Fresnel spot 15°', deg: 15, data: c[3] }, { n: 'CF10 Fresnel flood 40°', deg: 40, data: c[4] },
          { n: 'Bare bulb', data: c[0] }];
      })() },
    { id: 's400x', brand: 'Aputure', series: 'STORM', name: 'STORM 400x', kind: '400 W tunable white point source', cct: [2500, 10000], def: 5600,
      modes: (function () {
        var c = TBL([1, 3, 5], {
          2500: [[20590, 49200, 70800, 179800, 40600], [2361, 3850, 7180, 17700, 4780], [880, 1334, 2510, 6270, 1773]],
          3200: [[25600, 61600, 89000, 225200, 51000], [2964, 4850, 8990, 22210, 6020], [1105, 1677, 3150, 7860, 2232]],
          4300: [[27350, 65400, 93600, 237300, 53900], [3140, 5120, 9510, 23470, 6400], [1170, 1780, 3340, 8310, 2376]],
          5600: [[27100, 64600, 93000, 236700, 53900], [3110, 5090, 9430, 23260, 6380], [1161, 1769, 3310, 8220, 2367]],
          6500: [[26500, 63300, 90800, 228700, 52700], [3040, 4970, 9200, 22690, 6240], [1134, 1729, 3230, 8020, 2317]],
          7500: [[25700, 61600, 88400, 225200, 51500], [2960, 4840, 8970, 22110, 6100], [1105, 1685, 3140, 7810, 2262]],
          10000: [[24160, 57800, 83100, 212600, 48500], [2790, 4550, 8420, 20760, 5740], [1038, 1585, 2950, 7330, 2131]]
        });
        return [
          { n: '35° Hyper Reflector', deg: 35, data: c[1] }, { n: '30° Hyper Reflector', deg: 30, data: c[2] },
          { n: 'CF7 Fresnel spot 15°', deg: 15, data: c[3] }, { n: 'CF7 Fresnel flood 40°', deg: 40, data: c[4] },
          { n: 'Bare bulb', data: c[0] }];
      })() },
    { id: 's80c', brand: 'Aputure', series: 'STORM', name: 'STORM 80c', kind: '80 W RGB compact point source', cct: [1800, 20000], def: 5600,
      modes: [
        { n: 'Hyper Reflector 35°', deg: 35, data: { 1800: [[1, 13915], [3, 1391]], 3200: [[1, 19443], [3, 1942]], 5600: [[1, 19850], [3, 1924]], 20000: [[1, 15391], [3, 1540]] } },
        { n: 'Mini Lantern diffuser', data: { 1800: [[1, 875], [3, 98]], 3200: [[1, 1203], [3, 137]], 20000: [[1, 944], [3, 108]] } },
        { n: 'Bare bulb', data: { 1800: [[1, 4827], [3, 524]], 3200: [[1, 6607], [3, 729]], 20000: [[1, 5633], [3, 576]] } }
      ] },
    { id: 'xt26', brand: 'Aputure', series: 'Electro Storm', name: 'Electro Storm XT26', kind: '2,600 W bi-colour point source, Aputure Mount', cct: [2700, 6500], def: 5600,
      modes: (function () {
        var c = TBL([3, 5], {
          2700: [[6210, 18720, 36300, 107300, 2630, 5820, 11420, 52100, 12520], [2552, 7070, 12720, 36200, 1030, 2178, 4150, 20450, 5080]],
          3200: [[7460, 22350, 44100, 129800, 3150, 7050, 13320, 62900, 15130], [3080, 8360, 15360, 43600, 1238, 2632, 5010, 24720, 6160]],
          4300: [[8960, 27380, 52800, 156300, 3730, 8460, 16470, 75900, 18280], [3710, 10260, 18390, 52600, 1489, 3150, 5980, 29630, 7440]],
          5600: [[10040, 30500, 58600, 173900, 4210, 9380, 18270, 84400, 20460], [4110, 11170, 20530, 58000, 1644, 3500, 6670, 33000, 8330]],
          6500: [[9130, 28100, 54300, 159800, 3870, 8520, 16960, 78000, 18950], [3770, 10500, 19080, 54000, 1511, 3220, 6040, 30500, 7720]]
        });
        return ELECTRO(c);
      })() },
    { id: 'cs15', brand: 'Aputure', series: 'Electro Storm', name: 'Electro Storm CS15', kind: '1,500 W RGB point source, Aputure Mount', cct: [2000, 10000], def: 5600,
      modes: (function () {
        var c = TBL([3, 5], {
          2000: [[1818, 5310, 10340, 30100, 762, 1640, 3150, 14400, 3410], [712, 2034, 3710, 10450, 300, 633, 1195, 5840, 1418]],
          2700: [[4330, 13270, 25730, 76300, 1801, 3880, 7660, 34900, 8870], [1680, 5070, 9260, 26450, 670, 1476, 2840, 14150, 3680]],
          3200: [[5040, 15210, 28880, 85400, 2060, 4400, 8840, 40200, 10100], [1827, 5760, 10610, 30100, 781, 1705, 3260, 16270, 4200]],
          4300: [[5210, 15980, 31100, 91800, 2131, 4670, 9150, 42200, 10380], [2056, 6120, 11080, 31600, 824, 1787, 3350, 17060, 4310]],
          5600: [[5540, 16740, 32600, 94500, 2200, 4830, 9260, 43800, 10590], [2143, 6420, 11650, 33100, 853, 1824, 3470, 17750, 4410]],
          6500: [[5650, 14670, 28600, 83900, 2282, 4950, 9600, 45100, 10850], [2227, 5630, 10220, 29100, 881, 1895, 3590, 18270, 4500]],
          7500: [[5140, 14850, 28100, 84700, 2032, 4450, 8580, 40300, 9710], [1967, 5650, 10170, 29500, 802, 1701, 3130, 16380, 4010]],
          10000: [[4870, 14420, 27500, 82400, 1938, 4210, 8150, 38500, 9180], [1911, 5530, 10050, 28600, 752, 1622, 3020, 15690, 3800]]
        });
        return ELECTRO(c);
      })() },
    // Aputure LS 300x: Aputure data sheet (3200 / 4300 / 5500 K published).
    { id: 'ls300x', brand: 'Aputure', series: 'Light Storm (LS)', name: 'LS 300x', kind: '300 W bi-colour point source', cct: [2700, 6500], def: 5500,
      modes: [
        { n: 'Hyper Reflector', deg: 55, data: D(A3, { 3200: [16200, 1300, 450], 4300: [24300, 2100, 700], 5500: [20500, 1700, 550] }) },
        { n: 'Bare bulb', deg: 105, data: D(A3, { 3200: [5100, 580, 220], 4300: [7500, 800, 350], 5500: [6300, 700, 250] }) },
        { n: 'Fresnel 2X flood 40°', deg: 40, data: D(A3, { 3200: [16800, 2200, 830], 4300: [25500, 3400, 1250], 5500: [20700, 2800, 1000] }) },
        { n: 'Fresnel 2X spot 12°', deg: 12, data: D(A3, { 3200: [37000, 4600, 1700], 4300: [56000, 7000, 2600], 5500: [46000, 5700, 2100] }) }
      ] },
    // Aputure LS 600x Pro: Aputure LS 600x Pro photometrics (2700-6500 K, 1-7 m).
    { id: 'ls600x', brand: 'Aputure', series: 'Light Storm (LS)', name: 'LS 600x Pro', kind: '600 W bi-colour point source', cct: [2700, 6500], def: 5600,
      modes: [
        { n: 'Hyper Reflector', deg: 55, data: D(A600, { 2700: [36500, 7760, 3220, 1150, 583], 3200: [45300, 9650, 4010, 1426, 722], 4300: [62900, 13390, 5560, 1978, 1002], 5600: [63900, 13530, 5610, 1996, 1012], 6500: [55300, 11750, 4880, 1731, 878] }) },
        { n: 'Bare bulb', data: D(A600, { 2700: [9420, 2427, 1104, 423, 230], 3200: [11630, 2995, 1364, 524, 285], 4300: [16040, 4130, 1874, 724, 391], 5600: [16060, 4150, 1880, 728, 393], 6500: [13890, 3590, 1628, 629, 340] }) },
        { n: 'F10 Fresnel flood 45°', deg: 45, data: D(A600, { 2700: [32300, 8810, 4070, 1530, 808], 3200: [39800, 10950, 5060, 1898, 1001], 4300: [55100, 15150, 7010, 2629, 1374], 5600: [55800, 15280, 7070, 2653, 1398], 6500: [48300, 13250, 6150, 2301, 1215] }) },
        { n: 'F10 Fresnel spot 15°', deg: 15, data: D(A600, { 2700: [79100, 22160, 10740, 3900, 2037], 3200: [98500, 27550, 13270, 4840, 2526], 4300: [135300, 38200, 18370, 6690, 3490], 5600: [137000, 38600, 18510, 6730, 3530], 6500: [119200, 33600, 16060, 5850, 3060] }) }
      ] },
    // Aputure LS 600c Pro (first version): Aputure help centre photometrics (2300-10000 K).
    { id: 'ls600c', brand: 'Aputure', series: 'Light Storm (LS)', name: 'LS 600c Pro', kind: '600 W RGBWW point source', cct: [2300, 10000], def: 5600,
      modes: [
        { n: 'Hyper Reflector', deg: 55, data: D(A3, { 2300: [39500, 3770, 1444], 3200: [42800, 4160, 1586], 4300: [46800, 4570, 1728], 5600: [51100, 5020, 1889], 7500: [50700, 5030, 1877], 10000: [44300, 4500, 1651] }) },
        { n: 'Bare bulb', data: D(A3, { 2300: [12460, 1481, 608], 3200: [13700, 1638, 668], 4300: [15030, 1778, 743], 5600: [16450, 1937, 817], 7500: [16440, 1935, 819], 10000: [14300, 1686, 721] }) },
        { n: 'F10 Fresnel flood 45°', deg: 45, data: D(A3, { 2300: [19930, 2517, 1007], 3200: [21570, 2770, 1085], 4300: [23490, 3030, 1169], 5600: [25500, 3320, 1254], 7500: [25300, 3320, 1245], 10000: [22280, 2950, 1099] }) },
        { n: 'F10 Fresnel spot 15°', deg: 15, data: D(A3, { 2300: [44300, 5710, 2265], 3200: [48700, 6270, 2490], 4300: [52700, 6840, 2740], 5600: [57300, 7440, 3010], 7500: [57000, 7420, 3010], 10000: [50200, 6530, 2685] }) }
      ] },
    // Aputure LS 1200d Pro: Aputure photometrics (5600 K, 3-9 m).
    { id: 'ls1200d', brand: 'Aputure', series: 'Light Storm (LS)', name: 'LS 1200d Pro', kind: '1200 W daylight point source', cct: [5600, 5600], def: 5600,
      modes: [
        { n: 'Hyper Reflector medium 30°', deg: 30, data: D(A1200, { 5600: [22400, 8200, 4660, 2880] }) },
        { n: 'Hyper Reflector narrow 15°', deg: 15, data: D(A1200, { 5600: [83100, 28340, 15200, 8580] }) },
        { n: 'Hyper Reflector wide 55°', deg: 55, data: D(A1200, { 5600: [13010, 4800, 2706, 1775] }) },
        { n: 'Bare bulb', data: D(A1200, { 5600: [6380, 2802, 1538, 964] }) },
        { n: 'F10 Fresnel flood', data: D(A1200, { 5600: [14470, 5590, 2840, 1920] }) },
        { n: 'F10 Fresnel spot', data: D(A1200, { 5600: [32410, 12090, 6160, 3940] }) }
      ] },
    // Nanlite PavoTube II XR: Nanlite technical data (15XR/30XR/60XR tables, 6XR launch figures).
    { id: 'pt6xr', brand: 'Nanlite', series: 'PavoTube II XR', name: 'PavoTube II 6XR', kind: '10 in RGBWW pixel tube', cct: [2700, 12000], def: 5600, tube: 1,
      modes: [{ n: 'Bare tube', data: { 3200: [[0.5, 519], [1, 130], [2, 33]], 5600: [[0.5, 562], [1, 139]] } }] },
    { id: 'pt15xr', brand: 'Nanlite', series: 'PavoTube II XR', name: 'PavoTube II 15XR', kind: '2 ft RGBWW pixel tube', cct: [2700, 12000], def: 5600, tube: 1,
      modes: [{ n: 'Bare tube', data: D(NT, { 2700: [343, 86, 38], 3200: [350, 87, 39], 5600: [377, 94, 42], 6500: [386, 97, 43] }) }] },
    { id: 'pt30xr', brand: 'Nanlite', series: 'PavoTube II XR', name: 'PavoTube II 30XR', kind: '4 ft RGBWW pixel tube', cct: [2700, 12000], def: 5600, tube: 1,
      modes: [{ n: 'Bare tube', data: D(NT, { 2700: [686, 174, 78], 3200: [688, 175, 78], 5600: [746, 189, 84], 6500: [770, 194, 87] }) }] },
    { id: 'pt60xr', brand: 'Nanlite', series: 'PavoTube II XR', name: 'PavoTube II 60XR', kind: '8 ft RGBWW pixel tube', cct: [2700, 12000], def: 5600, tube: 1,
      modes: [{ n: 'Bare tube', data: { 2700: [[0.5, 2114], [1, 900], [2, 336], [3, 180]], 3200: [[0.5, 2176], [1, 928], [2, 345], [3, 184]], 5600: [[0.5, 2324], [1, 991], [2, 369], [3, 194]], 6500: [[1, 1024], [2, 380], [3, 201]] } }] }
  ];
  FK.fixture = function (id) { for (var i = 0; i < FK.FIXTURES.length; i++) if (FK.FIXTURES[i].id === id) return FK.FIXTURES[i]; return FK.FIXTURES[0]; };
  // Lux at d metres along one published curve.
  FK.curveAt = function (pts, d) {
    var a, b, i, last = pts[pts.length - 1];
    if (pts.length === 1 || d >= last[0]) { a = d >= last[0] ? last : pts[0]; return a[1] * Math.pow(a[0] / d, 2); }
    if (d <= pts[0][0]) { a = pts[0]; b = pts[1]; }
    else for (i = 1; i < pts.length; i++) if (d <= pts[i][0]) { a = pts[i - 1]; b = pts[i]; break; }
    return a[1] * Math.pow(d / a[0], Math.log(b[1] / a[1]) / Math.log(b[0] / a[0]));
  };
  // Lux on axis for one modifier at colour temperature k and d metres, plus notes on how sure it is.
  FK.throwAt = function (fix, mi, dM, k) {
    var m = fix.modes[mi] || fix.modes[0], ks = Object.keys(m.data).map(Number).sort(function (a, b) { return a - b; });
    var lux, kLo = ks[0], kHi = ks[ks.length - 1], kUsed = Math.min(Math.max(k, kLo), kHi), i;
    if (ks.length === 1 || kUsed <= kLo) lux = FK.curveAt(m.data[kLo], dM);
    else if (kUsed >= kHi) lux = FK.curveAt(m.data[kHi], dM);
    else for (i = 1; i < ks.length; i++) if (kUsed <= ks[i]) {
      var t = (FK.mired(kUsed) - FK.mired(ks[i - 1])) / (FK.mired(ks[i]) - FK.mired(ks[i - 1]));
      lux = FK.curveAt(m.data[ks[i - 1]], dM) * (1 - t) + FK.curveAt(m.data[ks[i]], dM) * t; break;
    }
    var near = Infinity, far = 0, beamM = null;
    ks.forEach(function (c) { m.data[c].forEach(function (p) { near = Math.min(near, p[0]); far = Math.max(far, p[0]); }); });
    if (m.dia) { var r = 0; m.dia.forEach(function (p) { r += p[1] / p[0]; }); beamM = dM * r / m.dia.length; }
    else if (m.deg && !fix.tube) beamM = 2 * dM * Math.tan(m.deg * Math.PI / 360);
    return { lux: lux, beamM: beamM, beamExact: !!m.dia, near: near, far: far, kUsed: kUsed, kLo: kLo, kHi: kHi };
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
    { id: '216', g: 'Diffusion', n: 'Full White (216)', t: 36, soft: 90 }, { id: '400', g: 'Diffusion', n: 'LEELux (400)', t: 36, soft: 90 },
    { id: '416', g: 'Diffusion', n: '3/4 White (416)', t: 50, soft: 75 }, { id: '250', g: 'Diffusion', n: '1/2 White (250)', t: 60, soft: 60 },
    { id: '450', g: 'Diffusion', n: '3/8 White (450)', t: 63, soft: 50 }, { id: '410', g: 'Diffusion', n: 'Opal Frost (410)', t: 71, soft: 30 },
    { id: '251', g: 'Diffusion', n: '1/4 White (251)', t: 80, soft: 38 }, { id: '252', g: 'Diffusion', n: '1/8 White (252)', t: 87, approx: 1, soft: 22 },
    { id: '253', g: 'Diffusion', n: 'Hampshire Frost (253)', t: 88, approx: 1, soft: 15 }, { id: '452', g: 'Diffusion', n: '1/16 White (452)', t: 90, approx: 1, soft: 12 },
    // LEE 269 Heat Shield: clear film that protects gels; colour-neutral, 91% (Source C).
    { id: '269', g: 'Heat Shield', n: 'Heat Shield (269)', t: 91, shield: 1 }
  ];
  // Softness 0-100 for the stack. Each diffusion's score follows LEE's own strength wording
  // (strong, strong to medium, medium, medium/weak, weak, light); colour gels, ND and the
  // heat shield are 0. Stacking: each layer softens what is left, 1 - (1 - a)(1 - b)...
  // Diffusion strength of the stack alone (0-100): how evenly it fills the frame.
  FK.diffusion = function (ids) {
    var hard = 1;
    ids.forEach(function (id) { var f = FK.filter(id); if (f && f.soft) hard *= 1 - f.soft / 100; });
    return Math.round((1 - hard) * 100);
  };
  // Softness at the subject. The diffusion sits in a 48 x 48 in (1.22 m) frame; how soft it looks
  // depends on how wide that frame appears from the subject. A frame filling about 60 degrees
  // (a 4x4 roughly 1 m / 3.5 ft away) counts as full size; farther away it gets proportionally harder.
  FK.FRAME_M = 48 * 0.0254;
  FK.FULL_DEG = 60;
  FK.softness = function (ids, frameM) {
    var fill = FK.diffusion(ids), d = Math.max(frameM || 0, 0.05);
    var ang = 2 * Math.atan(FK.FRAME_M / 2 / d) * 180 / Math.PI, size = Math.min(1, ang / FK.FULL_DEG);
    return { v: Math.round(fill * size), fill: fill, ang: ang, size: size };
  };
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

  // ---------- Light through the 4x4 frame ----------
  // The stack sits in a 48 x 48 in frame between the light and the subject. Colour gels and ND
  // only cut the light, wherever they are. Diffusion splits what gets through: the part it
  // scatters makes the frame glow as an even (Lambertian) source, and the rest carries on
  // straight from the lamp. The diffusion's strength score sets how much it scatters.
  // Glowing square of side a at distance d, on axis: view factor from the subject to the frame.
  FK.squareView = function (a, d) {
    var x = a / 2 / d, q = Math.sqrt(1 + x * x);
    return 4 / (2 * Math.PI) * 2 * (x / q * Math.atan(x / q));
  };
  FK.discView = function (r, d) { return r * r / (r * r + d * d); };
  FK.throughFrame = function (fix, mi, k, dM, fdM, ids) {
    var tot = FK.stackTotals(ids), s = FK.diffusion(ids) / 100, bare = FK.throwAt(fix, mi, dM, k);
    var out = { bare: bare, T: tot.T, s: s, lux: bare.lux * tot.T, direct: bare.lux * tot.T, scat: 0, moved: false };
    if (!(s > 0)) return out;
    // The frame can't sit behind the light: keep at least 15 cm between them.
    var gap = Math.max(dM - fdM, 0.15), fd = Math.max(dM - gap, 0.05);
    out.moved = fd < fdM - 1e-6; out.fd = fd; out.gap = gap;
    var atF = FK.throwAt(fix, mi, gap, k), view = FK.squareView(FK.FRAME_M, fd), h = FK.FRAME_M / 2, eF = atF.lux;
    out.close = gap < atF.near - 1e-6; out.beamAtFrame = atF.beamM;
    if (atF.beamM !== null) {
      // Work from the light in the whole beam, taken where the maker measured it, so a frame
      // right up against the lamp doesn't run off the end of the published figures.
      var ref = out.close ? FK.throwAt(fix, mi, atF.near, k) : atF, rr = ref.beamM / 2, r = Math.max(atF.beamM / 2, 1e-3);
      eF = ref.lux * rr * rr / (r * r);
      // A beam narrower than the frame lights only a disc of it.
      if (r < h * Math.SQRT2) view = r <= h ? FK.discView(r, fd) : Math.min(view, FK.discView(r, fd));
      out.part = r <= h;
    }
    out.onFrame = eF;
    out.direct = bare.lux * tot.T * (1 - s);
    out.scat = eF * tot.T * s * view;
    // Spreading light out can't make the middle of it brighter than the bare light through the
    // same stack (it matters for tubes, which already throw light everywhere).
    if (out.direct + out.scat > bare.lux * tot.T) { out.scat = bare.lux * tot.T - out.direct; out.capped = true; }
    out.lux = out.direct + out.scat;
    return out;
  };

  // ---------- Exposure ----------
  // Incident key light to f-stop, the ASC Manual way: foot-candles = 25 x f^2 / (ISO x t).
  // In lux that's f^2 = lux x ISO x t / (25 x 10.76). Camera ND takes 1 stop per 0.3.
  FK.EXPO_C = 25 * FK.FC;
  FK.shutterT = function (angle, fps) { return angle / 360 / fps; };
  FK.fstop = function (lux, iso, angle, fps, nd) {
    var t = FK.shutterT(angle, fps), e = lux * Math.pow(10, -(nd || 0));
    return Math.sqrt(e * iso * t / FK.EXPO_C);
  };
  FK.FULL_STOPS = ['0.5', '0.7', '1', '1.4', '2', '2.8', '4', '5.6', '8', '11', '16', '22', '32', '45', '64'];
  // Nearest third of a stop, the way a meter shows it: whole stop plus 0, 1/3 or 2/3.
  FK.thirds = function (n) {
    var s = Math.round(2 * Math.log(n) / Math.LN2 * 3) / 3, w = Math.floor(s + 1e-9), th = Math.round((s - w) * 3);
    if (th === 3) { w++; th = 0; }
    var i = w + 2;
    return { stops: s, whole: i >= 0 && i < FK.FULL_STOPS.length ? FK.FULL_STOPS[i] : null, third: th };
  };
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
