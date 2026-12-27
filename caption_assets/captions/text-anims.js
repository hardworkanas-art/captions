/* Horse Caption · text animations
 *
 * Letter / word / line text animations for the caption layers in After Effects, taken from the Text FX panel:
 * every animation is a text animator whose expression selector reads a "Progress" slider (two keyframes, 0 → 100)
 * and a "Stagger" slider on the layer. This module is the catalog, the expression generator (host code runs the
 * expressions), the deterministic "random" pick and a small canvas preview that runs the same maths.
 *
 *   TextAnims.list('in' | 'out')            → [{ id, name, desc }]
 *   TextAnims.pool('in' | 'out')            → the ids a "Random mix" chooses from
 *   TextAnims.pick(dir, key)                → one id of the pool, always the same for the same key
 *   TextAnims.payload(id, dir)              → what the After Effects side needs to build it
 *   TextAnims.preview(canvas, id, dir, now) → one frame of a looping sample
 *   TextAnims.previewCycle(canvas, { in, out }, now) → the same for an entrance and an exit together (one 3.2 s loop)
 */
'use strict';

var TextAnims = (function () {

  var EZ = {
    expo: 'return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);',
    quint: 'return 1 - Math.pow(1 - t, 5);',
    back: 'var c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);',
    spring: 'return t >= 1 ? 1 : 1 - Math.exp(-6.5 * t) * Math.cos(9.5 * t);',
    elastic: 'return t <= 0 ? 0 : t >= 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * 2.0944) + 1;',
    bounce: 'var n = 7.5625, d = 2.75; if (t < 1 / d) return n * t * t; if (t < 2 / d) { t -= 1.5 / d; return n * t * t + 0.75; } if (t < 2.5 / d) { t -= 2.25 / d; return n * t * t + 0.9375; } t -= 2.625 / d; return n * t * t + 0.984375;',
    step: 'return t > 0 ? 1 : 0;',
    flicker: 'if (t <= 0) return 0; if (t >= 1) return 1; seedRandom(i * 31 + Math.floor(time * 24), true); return random() < t ? 1 : 0;',
    inCubic: 'return t * t * t;',
    inQuint: 'return t * t * t * t * t;',
    inBack: 'var c = 1.7; return (c + 1) * t * t * t - c * t * t;',
  };
  // the easing functions the preview runs (seedRandom / random as After Effects: a fixed number for a given seed)
  var seed = 1;
  function seedRandom(s) { seed = (Math.floor(s) * 2654435761) >>> 0 || 1; }
  function random() { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; }
  var F = {};
  Object.keys(EZ).forEach(function (k) { var f = new Function('t', 'i', 'time', 'seedRandom', 'random', EZ[k]); F[k] = function (t, i, time) { return f(t, i, time, seedRandom, random); }; });

  // [id, name, what it does, in / out, unit (2 letters, 3 words, 4 lines), frames @30, stagger %, order, parts]
  // a part = one animator: pos [x, y] and blur in em (the font size), sc %, rot °, op %, ease, speed (faster part)
  var DEFS = [
    ['fadeUp', 'Lift Fade', 'Each letter rises and fades in', 'in', 2, 18, 12, 'start', [{ pos: [0, 0.5], op: 0, ease: 'expo' }]],
    ['blurIn', 'Blur Resolve', 'Letters come out of a soft blur', 'in', 2, 20, 10, 'start', [{ blur: 0.35, op: 0, sc: 120, ease: 'quint' }]],
    ['pop', 'Pop Scale', 'Letters pop in with a little overshoot', 'in', 2, 16, 12, 'start', [{ sc: 0, ease: 'back' }, { op: 0, ease: 'expo', speed: 2.5 }]],
    ['springUp', 'Spring Lift', 'Letters jump up and settle like a spring', 'in', 2, 22, 10, 'start', [{ pos: [0, 0.8], ease: 'spring' }, { op: 0, ease: 'expo', speed: 3 }]],
    ['drop', 'Drop Settle', 'Letters fall from above and bounce', 'in', 2, 24, 15, 'start', [{ pos: [0, -1.1], ease: 'bounce' }, { op: 0, ease: 'expo', speed: 4 }]],
    ['elastic', 'Elastic Scale', 'Letters grow with an elastic wobble', 'in', 2, 26, 10, 'start', [{ sc: 0, ease: 'elastic' }, { op: 0, ease: 'expo', speed: 4 }]],
    ['zoomIn', 'Zoom Settle', 'Big and blurred letters land in place', 'in', 2, 20, 8, 'start', [{ sc: 260, op: 0, blur: 0.25, ease: 'expo' }]],
    ['slideIn', 'Slide Right', 'Letters slide in from the right', 'in', 2, 18, 8, 'start', [{ pos: [0.9, 0], op: 0, ease: 'expo' }]],
    ['swing', 'Swing Settle', 'Letters turn into place with a small overshoot', 'in', 2, 22, 10, 'start', [{ rot: -35, pos: [0, 0.4], ease: 'back' }, { op: 0, ease: 'expo', speed: 2.5 }]],
    ['fallIn', 'Tilted Drop', 'Letters fall in slightly tilted', 'in', 2, 20, 10, 'start', [{ pos: [0, -0.7], rot: 12, op: 0, ease: 'expo' }]],
    ['converge', 'Center Converge', 'Letters come together from both sides', 'in', 2, 22, 0, 'center', [{ pos: [0.6, 0], ease: 'expo', signed: true }, { op: 0, blur: 0.2, ease: 'expo' }]],
    ['typewriter', 'Letter Type On', 'Letters appear one by one', 'in', 2, 24, 100, 'start', [{ op: 0, ease: 'step' }]],
    ['flicker', 'Random Flicker', 'Letters flicker on in a random order', 'in', 2, 20, 60, 'random', [{ op: 0, ease: 'flicker' }]],
    ['wordRise', 'Word Lift', 'Word by word, up out of a light blur', 'in', 3, 20, 30, 'start', [{ pos: [0, 0.6], op: 0, blur: 0.12, ease: 'expo' }]],
    ['wordPop', 'Word Pop', 'Word by word, with a springy pop', 'in', 3, 18, 30, 'start', [{ sc: 40, ease: 'back' }, { op: 0, ease: 'expo', speed: 2.5 }]],
    ['lineUp', 'Line Reveal', 'Each line rises and fades in', 'in', 4, 22, 45, 'start', [{ pos: [0, 0.7], op: 0, ease: 'expo' }]],
    ['fadeOutUp', 'Lift Fade Out', 'Letters rise and fade away', 'out', 2, 16, 10, 'start', [{ pos: [0, -0.5], op: 0, ease: 'inCubic' }]],
    ['blurOut', 'Blur Dissolve', 'Letters melt into a blur', 'out', 2, 18, 10, 'start', [{ blur: 0.35, op: 0, sc: 120, ease: 'inQuint' }]],
    ['popOut', 'Pop Scale Out', 'Letters shrink away after a small push', 'out', 2, 14, 10, 'end', [{ sc: 0, ease: 'inBack' }, { op: 0, ease: 'inQuint' }]],
    ['wordOut', 'Word Drop Out', 'Word by word, down and away', 'out', 3, 16, 30, 'start', [{ pos: [0, 0.6], op: 0, blur: 0.1, ease: 'inCubic' }]],
  ];
  var BY = {}; DEFS.forEach(function (d) { BY[d[0]] = d; });

  var ORD = { start: 'i', end: 'N - 1 - i', center: 'Math.abs(i - (N - 1) / 2) * 2', random: '(seedRandom(i + 7, true), random() * (N - 1))' };

  function list(dir) { return DEFS.filter(function (d) { return d[3] === dir; }).map(function (d) { return { id: d[0], name: d[1], desc: d[2] }; }); }
  // Out: the real exits, plus every entrance played backwards (After Effects side: progress keys reversed)
  function pool(dir) {
    if (dir === 'in') return DEFS.filter(function (d) { return d[3] === 'in'; }).map(function (d) { return d[0]; });
    return DEFS.filter(function (d) { return d[3] === 'out'; }).concat(DEFS.filter(function (d) { return d[3] === 'in' && d[0] !== 'typewriter' && d[0] !== 'flicker'; })).map(function (d) { return d[0]; });
  }
  function listOut() {
    return DEFS.filter(function (d) { return d[3] === 'out'; }).map(function (d) { return { id: d[0], name: d[1], desc: d[2] }; })
      .concat(DEFS.filter(function (d) { return d[3] === 'in' && d[0] !== 'typewriter' && d[0] !== 'flicker'; }).map(function (d) { return { id: d[0], name: d[1] + ' (out)', desc: d[2] + ' — played backwards' }; }));
  }
  function has(id) { return !!BY[id]; }
  function name(id, dir) { var d = BY[id]; return d ? d[1] + ((dir === 'out' && d[3] === 'in') ? ' (out)' : '') : ''; }

  // a stable number from a string (so the same caption gets the same animation in the preview and when placed)
  function hash(s) { var h = 2166136261; s = String(s); for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function pick(dir, key) { var p = pool(dir); return p[hash(key) % p.length]; }

  function parts(def, dist) {
    var m = (dist == null ? 100 : dist) / 100;
    return def[8].map(function (p) {
      var q = {}; for (var k in p) q[k] = p[k];
      if (p.pos) q.pos = [p.pos[0] * m, p.pos[1] * m];
      if (p.blur) q.blur = p.blur * m;
      if (p.rot) q.rot = p.rot * m;
      if (p.sc != null) q.sc = Math.max(0, 100 + (p.sc - 100) * m);
      return q;
    });
  }
  // the expression of the selector; __P__ becomes the slider prefix of this animation on the layer
  function expr(def, part, order) {
    var L = ['// Horse Caption text animation', 'var P = "__P__";', 'var N = textTotal, i = textIndex - 1;', 'var o = ' + (ORD[order] || 'i') + ';'];
    L.push('function ez(t) { ' + EZ[part.ease] + ' }', 'var p = Math.min(1, Math.max(0, effect(P + "Progress")(1) / 100)), g = Math.min(1, Math.max(0, effect(P + "Stagger")(1) / 100));', 'var t = Math.min(1, Math.max(0, p * (1 + g * (N - 1)) - g * o));');
    if (part.speed) L.push('t = Math.min(1, t * ' + part.speed + ');');
    L.push(def[3] === 'in' ? 'var a = 100 * (1 - ez(t));' : 'var a = 100 * ez(t);');
    if (part.signed) L.push('a = N > 1 ? a * (i - (N - 1) / 2) / ((N - 1) / 2) : 0;');
    L.push('[a, a, a]');
    return L.join('\n');
  }
  // for the After Effects side. dir: where it is used (in / out); an entrance used as an exit runs backwards.
  function payload(id, dir) {
    var d = BY[id]; if (!d) return null;
    var pr = parts(d, 100);
    return { id: id, name: d[1], dir: dir, native: d[3], unit: d[4], frames: d[5], stagger: d[6], reversed: (dir === 'out' && d[3] === 'in'),
             parts: pr.map(function (p) { return { props: { pos: p.pos, sc: p.sc, rot: p.rot, op: p.op, blur: p.blur }, expr: expr(d, p, d[7]) }; }) };
  }

  // seconds one animation takes (its Progress runs 0 → 100 over this long)
  function duration(id) { var d = BY[id]; return d ? Math.max(1, d[5]) / 30 : 0.5; }
  function unitOf(id) { var d = BY[id]; return d ? d[4] : 2; }
  // The look of piece idx (of N pieces of its unit) at linear progress p (0 → 1 over duration(id)) — what After Effects
  // renders from the same animator: { dx, dy (in font sizes), sc (1 = normal), rot (°), op (0–1), blur (font sizes) }.
  function compute(id, dir, p, time, idx, N) {
    var d = BY[id], o = { dx: 0, dy: 0, sc: 1, rot: 0, op: 1, blur: 0 };
    if (!d) return o;
    var pp = (dir === 'out' && d[3] === 'in') ? 1 - p : p, pr = parts(d, 100);
    pr.forEach(function (pt) {
      var a = amount(d, pt, pp, time, idx, N) / 100;
      if (pt.pos) { o.dx += pt.pos[0] * a; o.dy += pt.pos[1] * a; }
      if (pt.sc != null) o.sc *= (100 + (pt.sc - 100) * a) / 100;
      if (pt.rot) o.rot += pt.rot * a;
      if (pt.op != null) o.op *= Math.min(100, Math.max(0, 100 + (pt.op - 100) * a)) / 100;
      if (pt.blur) o.blur += pt.blur * a;
    });
    o.sc = Math.max(0, o.sc);
    return o;
  }

  // ── preview ──
  var SAMPLE = { 2: 'Smooth', 3: 'Hello world', 4: 'Smooth\nmotion' };
  var FONT = '800 {S}px "Arial Black", Arial, Helvetica, sans-serif';
  function taOrder(order, i, N) { if (order === 'end') return N - 1 - i; if (order === 'center') return Math.abs(i - (N - 1) / 2) * 2; if (order === 'random') { seedRandom(i + 7); return random() * (N - 1); } return i; }
  function amount(def, part, p, time, i, N) {
    var g = def[6] / 100, o = taOrder(def[7], i, N), t = Math.min(1, Math.max(0, p * (1 + g * (N - 1)) - g * o));
    if (part.speed) t = Math.min(1, t * part.speed);
    var f = F[part.ease](t, i, time), a = def[3] === 'in' ? 100 * (1 - f) : 100 * f;
    if (part.signed) a = N > 1 ? a * (i - (N - 1) / 2) / ((N - 1) / 2) : 0;
    return a;
  }
  function layout(g, text, fs) {
    g.font = FONT.replace('{S}', fs);
    var lines = String(text).split(/\r\n|\r|\n/), chars = [], ci = 0, wi = -1;
    lines.forEach(function (ln, li) {
      var total = g.measureText(ln).width, inWord = false;
      Array.from(ln).forEach(function (ch, k) {
        var pre = Array.from(ln).slice(0, k).join(''), x = g.measureText(pre).width, w = g.measureText(pre + ch).width - x, sp = /\s/.test(ch);
        if (!sp && !inWord) wi++;
        inWord = !sp;
        chars.push({ ch: ch, x: x - total / 2, w: w, li: li, wi: sp ? -1 : wi, ci: sp ? -1 : ci++, sp: sp });
      });
    });
    return { chars: chars, lines: lines.length, nc: ci, nw: wi + 1 };
  }
  // ── loop preview ──────────────────────────────────────────────────────
  // One fixed 3.2 s cycle for everything, so every preview loops the same way and nothing "jumps":
  //   in only :  blank (0.35 s) → entrance → hold → a short fade → loop
  //   out only:  visible → exit at 1.2 s → blank → loop
  //   both    :  blank → entrance (0.3 s) → hold → exit at 2.0 s → blank → loop
  var CYCLE = 3.2;
  function cycleLength() { return CYCLE; }
  // anims: { in: id | null, out: id | null }; ov = seconds the entrance starts early / the exit ends late (shown as a longer run-up)
  function previewCycle(cv, anims, now, color) {
    if (!cv) return;
    var iId = anims && anims['in'] && BY[anims['in']] ? anims['in'] : null, oId = anims && anims.out && BY[anims.out] ? anims.out : null;
    if (!iId && !oId) return;
    var d = BY[iId || oId], u = d[4];
    var W = cv.clientWidth || cv.width || 140, H = cv.clientHeight || cv.height || 48, dpr = Math.min(2, (typeof devicePixelRatio !== 'undefined' && devicePixelRatio) || 1);
    var pxW = Math.round(W * dpr), pxH = Math.round(H * dpr);
    if (cv.width !== pxW || cv.height !== pxH) { cv.width = pxW; cv.height = pxH; }
    var g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    var c = ((now % CYCLE) + CYCLE) % CYCLE;
    var tIn = iId ? 0.35 : -1, tOut = (iId && oId) ? 2.0 : (oId ? 1.2 : -1), fade = 1;
    var items = [];
    if (iId) { var dI = duration(iId); items.push({ dir: 'in', id: iId, p: Math.min(1, Math.max(0, (c - tIn) / dI)), time: c - tIn, hidden: c < tIn }); }
    if (oId) { var dO = duration(oId); items.push({ dir: 'out', id: oId, p: Math.min(1, Math.max(0, (c - tOut) / dO)), time: c - tOut, done: c >= tOut + dO }); }
    if (iId && !oId && c > CYCLE - 0.3) fade = Math.max(0, (CYCLE - c) / 0.3);          // no exit: a short fade before the loop restarts
    if (items.some(function (i) { return i.hidden || i.done; })) return;                  // before the entrance / after the exit
    var text = SAMPLE[u], nl = text.split('\n').length;
    g.font = FONT.replace('{S}', 100);
    var widest = Math.max.apply(null, text.split('\n').map(function (l) { return g.measureText(l).width; }).concat([1]));
    var fs = Math.max(6, Math.min(H * 0.62 / (nl * 1.15), (W * 0.8) / widest * 100));
    var lay = layout(g, text, Math.round(fs)), lh = fs * 1.15, top = H / 2 - (lay.lines * lh) / 2 + lh * 0.78;
    var ext = {};
    items.forEach(function (it) {
      var uu = BY[it.id][4], e = {};
      lay.chars.forEach(function (ch) { if (ch.sp) return; var k = uu === 3 ? ch.wi : (uu === 4 ? ch.li : ch.ci); var r = e[k] || (e[k] = { a: 1e9, b: -1e9 }); r.a = Math.min(r.a, ch.x); r.b = Math.max(r.b, ch.x + ch.w); });
      it.ext = e; it.u = uu; it.N = uu === 3 ? lay.nw : (uu === 4 ? lay.lines : lay.nc);
    });
    g.font = FONT.replace('{S}', Math.round(fs)); g.textBaseline = 'alphabetic'; g.fillStyle = color || '#FFFFFF';
    lay.chars.forEach(function (ch) {
      if (ch.sp) return;
      var op = fade, blur = 0, g0 = g;
      g.save();
      items.forEach(function (it) {
        var k = it.u === 3 ? ch.wi : (it.u === 4 ? ch.li : ch.ci), e = it.ext[k], cx = W / 2 + (e.a + e.b) / 2, cy = top + ch.li * lh - fs * 0.36;
        var o = compute(it.id, it.dir, it.p, it.time, k, it.N);
        g.translate(o.dx * fs, o.dy * fs); g.translate(cx, cy); if (o.rot) g.rotate(o.rot * Math.PI / 180); if (o.sc !== 1) g.scale(o.sc, o.sc); g.translate(-cx, -cy);
        op *= o.op; blur += o.blur * fs;
      });
      if (op > 0.003) {
        g.globalAlpha = Math.min(1, op);
        if (blur > 0.3) { try { g.filter = 'blur(' + (blur * 0.5).toFixed(1) + 'px)'; } catch (e) {} }
        g.fillText(ch.ch, W / 2 + ch.x, top + ch.li * lh);
      }
      g.restore();
    });
  }
  // a single animation (dir: in | out) — what a picker card shows
  function preview(cv, id, dir, now, color) { var a = {}; a[dir === 'out' ? 'out' : 'in'] = id; previewCycle(cv, a, now, color); }

  return { list: list, listOut: listOut, pool: pool, has: has, name: name, pick: pick, hash: hash, payload: payload, preview: preview, SAMPLE: SAMPLE,
           compute: compute, duration: duration, unitOf: unitOf, previewCycle: previewCycle, cycleLength: cycleLength };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = TextAnims;
