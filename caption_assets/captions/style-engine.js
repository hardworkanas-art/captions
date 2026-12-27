/**
 * style-engine.js — one description of a caption style, drawn identically
 * in the preview, the editor, the review step and After Effects.
 * ─────────────────────────────────────────────────────────────────────────
 * A style is a small JSON document ("capkit-style/1", see style-prompt.js for
 * the full reference given to the AI). This file does four things with it:
 *
 *   parse(text)        pasted text → checked, normalised spec (or friendly errors)
 *   buildScene(...)    spec + one caption + comp size → SCENE: a flat list of
 *                      positioned elements (text / rect / ring / line) in comp px
 *   draw(ctx, ...)     SCENE → canvas, at any time t (word reveals, animation)
 *   animAt(...)        the one place animation maths lives; the After Effects
 *                      builder keys the very same numbers
 *
 * Because the preview and After Effects both consume the SAME scene, what you
 * see is what gets placed. The scene holds comp-pixel positions; text widths
 * come from a pluggable measure() (canvas in the panel) and After Effects
 * re-flows each row with its own measured widths so gaps stay true.
 *
 * Units: sizes are "u" = 1% of the comp's SHORTER side (7 ≈ 76px on 1080).
 * Small distances (padding, offsets, stroke…) are fractions of the font size.
 */
'use strict';

var StyleEngine = (function () {

  var SCHEMA = 'capkit-style/1';
  var CAP = 0.72;       // cap-height / font-size (good average for display faces)
  var XH  = 0.52;       // x-height / font-size
  var DESC = 0.22;

  // ── complex scripts (Bangla, Devanagari, Arabic, Thai …) ─────────────────────────────────
  // These must be shaped as WHOLE WORDS: drawing them letter by letter (what letter-spacing does) splits
  // vowel signs and conjuncts from their base letter — the dotted circles / broken joins. So for them:
  //   · tracking is ignored, text is always drawn / measured / typed-on in whole clusters;
  //   · layout uses the font's real ink extents (Bangla reaches ≈1.0 em above and ≈0.35 em below the baseline,
  //     far more than the Latin 0.72 / 0.22 the presets were tuned for) so lines never collide;
  //   · the font comes from the Bangla font setting when the style's own font has no Bangla glyphs.
  var CX_RE = /[\u0600-\u06FF\u0750-\u077F\u0900-\u0DFF\u0E00-\u0EFF\u1780-\u17FF]/;
  function isComplex(s) { return CX_RE.test(String(s)); }
  var _seg = null;
  function clusters(str) {
    try { if (_seg === null) _seg = (typeof Intl !== 'undefined' && Intl.Segmenter) ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : false; } catch (e) { _seg = false; }
    if (_seg) { var o = [], it = _seg.segment(str); for (var x of it) o.push(x.segment); return o; }
    return Array.from(str);
  }
  var _bn = null;                                   // set by the library: { font(ps), metrics(ps), scale(ps) }
  function setBangla(h) { _bn = h || null; }

  // ── helpers ──────────────────────────────────────────────────────────
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
  function merge(a, b) {                       // deep merge, b wins, arrays replaced
    if (!isObj(b)) return a;
    var out = isObj(a) ? clone(a) : {};
    Object.keys(b).forEach(function (k) {
      out[k] = (isObj(b[k]) && isObj(out[k])) ? merge(out[k], b[k]) : clone(b[k]);
    });
    return out;
  }
  function num(v, d, lo, hi) {
    v = parseFloat(v);
    if (isNaN(v)) return d;
    if (lo != null && v < lo) v = lo;
    if (hi != null && v > hi) v = hi;
    return v;
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function r1(v) { return Math.round(v * 10) / 10; }
  function hexOk(c) { return typeof c === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c); }
  function hex6(c) { c = String(c); return c.length === 4 ? '#' + c[1] + c[1] + c[2] + c[2] + c[3] + c[3] : c; }

  // ── defaults ─────────────────────────────────────────────────────────
  var ROLE_DEF = { font: 'Poppins-SemiBold', fallback: 'Arial-BoldMT', size: 7, color: '#FFFFFF', 'case': 'none',
                   tracking: 0, opacity: 100, dy: 0, rot: 0 };
  var ARRANGE = { row: 1, stack: 1, split: 1 };
  // base = normal words, key = keyword style, alt = 3rd style, x1…x12 = any number of extra named styles
  // The preset's own stacking options (see style-stacks.js). Roles may be real role names or the letters s / b / m.
  function normalizeStacks(arr, s, w) {
    var out = [];
    if (!Array.isArray(arr)) return out;
    arr.slice(0, 60).forEach(function (d, i) {
      if (!isObj(d)) return;
      var o = { label: String(d.label || ('Stack ' + (i + 1))).substring(0, 40) };
      function roleOk(r) { return r === 's' || r === 'b' || r === 'm' || isRoleName(r); }
      if (isObj(d.cycle) && Array.isArray(d.cycle.roles)) {
        var rs = d.cycle.roles.filter(roleOk).slice(0, 8); if (!rs.length) return;
        o.cycle = { roles: rs, per: Math.max(1, Math.min(4, parseInt(d.cycle.per, 10) || 1)), al: (d.cycle.al === 'alt' || d.cycle.al === 'l' || d.cycle.al === 'r') ? d.cycle.al : 'c' };
      } else if (d.arrange !== 'split') {
        if (!Array.isArray(d.lines) || !d.lines.length) return;
        o.lines = [];
        d.lines.slice(0, 10).forEach(function (l) {
          if (!Array.isArray(l) || !roleOk(l[0])) return;
          var c = l[1] === '*' ? '*' : Math.max(1, Math.min(12, parseInt(l[1], 10) || 1));
          var ln = [l[0], c, (l[2] === 'l' || l[2] === 'r' || l[2] === 'c') ? l[2] : undefined];
          if (isObj(l[3])) { var ex = {}; ['rot', 'size', 'dx', 'dy'].forEach(function (k) { if (typeof l[3][k] === 'number' && isFinite(l[3][k])) ex[k] = l[3][k]; }); ln[3] = ex; }
          o.lines.push(ln);
        });
        if (!o.lines.length) return;
      }
      if (d.arrange === 'row' || d.arrange === 'split' || d.arrange === 'stack') o.arrange = d.arrange;
      if (d.arrange === 'split') { o.hero = (d.hero === 'mid' || d.hero == null) ? 'mid' : Math.max(0, parseInt(d.hero, 10) || 0); if (roleOk(d.heroRole)) o.heroRole = d.heroRole; if (typeof d.lead === 'string') o.lead = d.lead; if (typeof d.tail === 'string') o.tail = d.tail; }
      if (d.wrap === 'half' || typeof d.wrap === 'number') o.wrap = d.wrap;
      if (isObj(d.layout)) { o.layout = {}; ['overlap', 'lineGap', 'gap', 'align'].forEach(function (k) { if (d.layout[k] != null) o.layout[k] = d.layout[k]; }); }
      if (Array.isArray(d.altRot)) o.altRot = d.altRot.filter(function (x) { return typeof x === 'number'; }).slice(0, 4);
      var mn = parseInt(d.min, 10), mx = parseInt(d.max, 10);
      if (mn >= 1) o.min = Math.min(12, mn); if (mx >= 1) o.max = mx >= 7 ? 99 : mx;       // 7 means "7 or more"
      out.push(o);
    });
    return out;
  }
  function isRoleName(k) { return k === 'base' || k === 'key' || k === 'alt' || /^x([1-9]|1[0-2])$/.test(String(k)); }
  var CASES = { none: 1, upper: 1, lower: 1, capitalize: 1 };
  var SHAPES = { rect: 1, ring: 1, line: 1 };
  var EASES = { linear: 1, out: 1, 'in': 1, inout: 1, back: 1 };

  // Named entrance types → parameters. "custom" takes whatever `from` says.
  // from.y / from.x are in font-sizes (positive y = starts lower, rises).
  var ANIM_TYPES = {
    cut:   { dur: 0,    from: {} },
    fade:  { dur: 0.16, from: { opacity: 0 } },
    pop:   { dur: 0.15, from: { opacity: 0, scale: 88, y: 0.14 }, ease: 'out' },
    punch: { dur: 0.13, from: { opacity: 0, scale: 130 }, ease: 'out' },
    rise:  { dur: 0.24, from: { opacity: 0, y: 0.55 }, ease: 'out' },
    slide: { dur: 0.20, from: { opacity: 0, x: -0.7 }, ease: 'out' },
    drop:  { dur: 0.22, from: { opacity: 0, y: -0.6 }, ease: 'back' },
    type:  { dur: 0.35, from: {}, chars: true },
    custom:{ dur: 0.2,  from: { opacity: 0 }, ease: 'out' }
  };

  // ── parse + normalise ────────────────────────────────────────────────
  // Accepts raw chatbot output: fenced blocks, prose around the JSON, smart
  // quotes, trailing commas. Returns {ok, spec, errors[], warnings[]}.
  function extractJSON(text) {
    var t = String(text == null ? '' : text);
    var fence = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(t);
    if (fence) t = fence[1];
    var a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    t = t.substring(a, b + 1);
    t = t.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");
    t = t.replace(/\/\/[^\n"]*$/gm, '');                 // // line comments (outside strings, best effort)
    t = t.replace(/,\s*([}\]])/g, '$1');                 // trailing commas
    return t;
  }

  function parse(text) {
    var res = { ok: false, spec: null, errors: [], warnings: [] };
    var raw = extractJSON(text);
    if (!raw) { res.errors.push('No JSON found. Paste the whole code the AI gave you (it starts with { and ends with }).'); return res; }
    var obj;
    try { obj = JSON.parse(raw); }
    catch (e) {
      var m = /position (\d+)/.exec(String(e.message));
      var where = '';
      if (m) { var p = parseInt(m[1], 10); where = ' near: “' + raw.substring(Math.max(0, p - 25), p + 25).replace(/\s+/g, ' ') + '”'; }
      res.errors.push('The code is not valid JSON' + where + '. Ask the AI to “fix the JSON syntax”.');
      return res;
    }
    return normalize(obj);
  }

  function normalizeRole(r, name, w) {
    var o = merge(ROLE_DEF, isObj(r) ? r : {});
    if (typeof o.font !== 'string' || !o.font) { o.font = ROLE_DEF.font; w.push('roles.' + name + '.font missing — used ' + o.font); }
    if (typeof o.fallback !== 'string') o.fallback = ROLE_DEF.fallback;
    o.size = num(o.size, 7, 0.5, 60);
    if (!hexOk(o.color)) { w.push('roles.' + name + '.color is not a #hex colour — used white'); o.color = '#FFFFFF'; }
    o.color = hex6(o.color).toUpperCase();
    if (!CASES[o['case']]) o['case'] = 'none';
    o.tracking = num(o.tracking, 0, -300, 800);
    o.opacity = num(o.opacity, 100, 0, 100);
    o.dy = num(o.dy, 0, -3, 3);
    o.rot = num(o.rot, 0, -180, 180);
    if (o.stroke) {
      if (!isObj(o.stroke)) o.stroke = null;
      else { o.stroke.w = num(o.stroke.w, 0.06, 0, 0.5); o.stroke.color = hexOk(o.stroke.color) ? hex6(o.stroke.color) : '#000000'; if (o.stroke.on === undefined) o.stroke.on = o.stroke.w > 0; }
    }
    if (o.shadow) {
      if (!isObj(o.shadow)) o.shadow = null;
      else { o.shadow.color = hexOk(o.shadow.color) ? hex6(o.shadow.color) : '#000000'; o.shadow.opacity = num(o.shadow.opacity, 50, 0, 100);
             o.shadow.dist = num(o.shadow.dist, 0.05, 0, 1); o.shadow.blur = num(o.shadow.blur, 0.15, 0, 2); if (o.shadow.on === undefined) o.shadow.on = true; }
    }
    if (o.glow) {
      if (!isObj(o.glow)) o.glow = null;
      else { o.glow.color = hexOk(o.glow.color) ? hex6(o.glow.color) : o.color; o.glow.intensity = num(o.glow.intensity, 70, 0, 100);
             o.glow.radius = num(o.glow.radius, 0.3, 0, 2); if (o.glow.on === undefined) o.glow.on = true; }
    }
    if (o.gradient) {
      var g = o.gradient;
      if (Array.isArray(g) && g.length >= 2 && hexOk(g[0]) && hexOk(g[1])) o.gradient = { on: true, colors: [hex6(g[0]), hex6(g[1])] };
      else if (isObj(g) && Array.isArray(g.colors) && g.colors.length >= 2 && hexOk(g.colors[0]) && hexOk(g.colors[1])) o.gradient = { on: g.on !== false, colors: [hex6(g.colors[0]), hex6(g.colors[1])] };
      else { o.gradient = null; w.push('roles.' + name + '.gradient needs two #hex colours — ignored'); }
    }
    if (o.anim && !isObj(o.anim)) o.anim = null;
    return o;
  }

  var WFX_ROLE_KEYS = ['font', 'fallback', 'size', 'color', 'case', 'tracking', 'opacity', 'rot', 'dy', 'glow', 'shadow', 'stroke', 'gradient', 'ffx'];
  function normalizeWordFx(o) {
    var out = {};
    WFX_ROLE_KEYS.forEach(function (k) { if (o[k] !== undefined && o[k] !== null) out[k] = (isObj(o[k]) ? clone(o[k]) : o[k]); });
    if (o.dx !== undefined) out.dx = num(o.dx, 0, -3, 3);
    // mx / my: the word's FREE position (font sizes; my + = up). Applied after the whole block is laid out and placed,
    // so moving one word never re-flows, re-centres or pushes any other word.
    if (o.mx !== undefined) out.mx = num(o.mx, 0, -8, 8);
    // tIn / tOut: this word's own text animation (an id of text-anims.js, or 'none'); absent = the panel's / the style's choice
    if (typeof o.tIn === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(o.tIn)) out.tIn = o.tIn;
    if (typeof o.tOut === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(o.tOut)) out.tOut = o.tOut;
    if (o.my !== undefined) out.my = num(o.my, 0, -8, 8);
    if (isRoleName(o.role)) out.role = o.role;
    if (o.breakBefore === true || o.breakBefore === false) out.breakBefore = o.breakBefore;
    if (o.al === 'left' || o.al === 'right' || o.al === 'center') out.al = o.al;   // line alignment inside a stack
    return out;
  }

  function normalizeShape(s, i, w) {
    if (!isObj(s)) return null;
    var o = clone(s);
    if (!SHAPES[o.type]) { w.push('shapes[' + i + '].type “' + o.type + '” unknown — shape skipped'); return null; }
    o.id = (typeof o.id === 'string' && o.id) ? o.id.replace(/[^\w-]/g, '') : ('shape' + (i + 1));
    o.target = typeof o.target === 'string' ? o.target : 'key';
    if (!hexOk(o.color)) o.color = '#FFFFFF'; o.color = hex6(o.color).toUpperCase();
    o.padX = num(o.padX, 0.3, -0.5, 3); o.padY = num(o.padY, 0.18, -0.5, 3);
    // padding floors: a box needs side padding, a ring must clear the words it circles
    if (o.type === 'rect' && o.padX >= 0 && o.padX < 0.12) o.padX = 0.12;
    if (o.type === 'ring') { if (o.padX < 0.3) o.padX = 0.3; if (o.padY < 0.25) o.padY = 0.25; }
    o.round = num(o.round, 0, 0, 1);
    o.rot = num(o.rot, 0, -180, 180);
    o.opacity = num(o.opacity, 100, 0, 100);
    o.w = num(o.w, 0.07, 0.005, 1);              // stroke thickness (ring/line), × font size
    o.offset = num(o.offset, 0.12, -2, 3);       // line: distance below baseline
    o.len = num(o.len, 0.85, 0.1, 2);            // line: length × target width
    o.draw = num(o.draw, 0.3, 0, 2);             // ring/line draw-on seconds
    o.behind = o.behind !== false && o.type === 'rect';
    o.label = typeof o.label === 'string' ? o.label : '';
    o.rotText = o.rotText !== false;
    o.perLine = o.perLine === true && o.type === 'rect';      // one box behind EACH line of the target words, not one around all of them
    o.dx = num(o.dx, 0, -6, 6);                  // nudge sideways, × font size (set by dragging a single layer)
    o.dy = num(o.dy, 0, -6, 6);                  // nudge down (+) / up (−), × font size
    return o;
  }

  function normalizeAnimSpec(a) {
    var out = { type: 'pop', dur: null, ease: null, from: null, by: 'word', stagger: 0, out: { type: 'fade', dur: 0.12 } };
    if (!isObj(a)) return out;
    // accepts both the authored form ({ in: {…}, out: {…} }) and its own normalised output ({ type, dur, ease, from, out })
    var inn = isObj(a['in']) ? a['in'] : (typeof a['in'] === 'string' ? { type: a['in'] } : (a.type ? a : {}));
    out.type = ANIM_TYPES[inn.type] ? inn.type : (inn.type ? 'pop' : 'pop');
    if (inn.dur != null) out.dur = num(inn.dur, null, 0, 2);
    if (EASES[inn.ease]) out.ease = inn.ease;
    if (isObj(inn.from)) out.from = inn.from;
    out.by = (a.by === 'caption' || a.by === 'line' || a.by === 'word') ? a.by : 'word';
    out.stagger = num(a.stagger, 0, 0, 1);
    // the style's own text animation (letter / word / line motion): '' = none, an id of text-anims.js, or 'random'; tTo: which text
    ['tIn', 'tOut'].forEach(function (k) { out[k] = (typeof a[k] === 'string' && (a[k] === 'random' || a[k] === 'none' || /^[A-Za-z0-9_-]{1,24}$/.test(a[k]))) ? a[k] : ''; });
    out.tTo = (a.tTo === 'key' || a.tTo === 'base') ? a.tTo : 'all';
    out.hl = a.hl === true;       // the word being spoken takes the key colour (Karaoke / Creator Caps); every word is its own element
    if (isObj(a.out)) { out.out = { type: a.out.type === 'cut' ? 'cut' : 'fade', dur: num(a.out.dur, 0.12, 0, 1) }; }
    else if (a.out === 'cut' || a.out === false) out.out = { type: 'cut', dur: 0 };
    return out;
  }

  function normalize(obj) {
    var res = { ok: false, spec: null, errors: [], warnings: [] }, w = res.warnings;
    if (!isObj(obj)) { res.errors.push('The code must be a JSON object { … }.'); return res; }
    var s = {};
    if (obj.schema && String(obj.schema).indexOf('capkit-style/') !== 0) w.push('schema “' + obj.schema + '” is not capkit-style/1 — read as v1');
    s.schema = SCHEMA;
    s.name = (typeof obj.name === 'string' && obj.name.trim()) ? obj.name.trim().substring(0, 48) : 'My style';
    s.description = typeof obj.description === 'string' ? obj.description.substring(0, 300) : '';
    s.author = typeof obj.author === 'string' ? obj.author.substring(0, 60) : '';

    var rolesIn = isObj(obj.roles) ? obj.roles : {};
    if (!isObj(rolesIn.base)) { res.errors.push('roles.base is required — it styles the normal words.'); return res; }
    s.roles = {};
    Object.keys(rolesIn).forEach(function (k) {
      if (!isRoleName(k)) { w.push('roles.' + k + ' ignored (styles are base, key, alt and x1 … x12)'); return; }
      if (isObj(rolesIn[k])) s.roles[k] = normalizeRole(rolesIn[k], k, w);
    });
    // display names for the styles, shown in the editor ("Normal", "Keyword", …)
    s.roleLabels = {};
    if (isObj(obj.roleLabels)) Object.keys(obj.roleLabels).forEach(function (k) {
      if (isRoleName(k) && s.roles[k] && typeof obj.roleLabels[k] === 'string' && obj.roleLabels[k].trim()) s.roleLabels[k] = obj.roleLabels[k].trim().substring(0, 24);
    });

    var keys = isObj(obj.keys) ? obj.keys : {};
    // keys.pair — what two key words do: 'auto' (apart when far, never adjacent), 'joined' (always the
    // same line, as one phrase) or 'separate' (each on its own line).
    s.keys = { count: Math.round(num(keys.count, s.roles.key ? 1 : 0, 0, 2)), alt: !!keys.alt && !!s.roles.alt, single: keys.single !== false,
               pair: ['auto', 'joined', 'separate'].indexOf(keys.pair) >= 0 ? keys.pair : 'auto' };

    s.bn = {};                                   // optional per-preset Bangla settings: { font: 'PostScriptName', scale: 1 }
    if (isObj(obj.bn)) { if (typeof obj.bn.font === 'string' && obj.bn.font) s.bn.font = obj.bn.font.substring(0, 80); if (typeof obj.bn.scale === 'number' && isFinite(obj.bn.scale)) s.bn.scale = Math.max(0.6, Math.min(1.6, obj.bn.scale)); }
    s.stacks = normalizeStacks(obj.stacks, s, w);
    s.cycle = Array.isArray(obj.cycle) ? obj.cycle.filter(function (k) { return isRoleName(k) && s.roles[k]; }).slice(0, 12) : [];
    var L = isObj(obj.layout) ? obj.layout : {};
    // SAFE DISTANCES — floors that stop AI-written styles from colliding:
    //   width   ≤ 0.92  keeps text inside the left/right safe margin
    //   gap     ≥ 0.12  (or a deliberate tight overlap ≤ -0.02) so differently-styled words never touch
    //   lineGap ≥ -0.15 and overlap ≤ 0.35 so stacked lines never sit on top of each other
    var gapIn = num(L.gap, 0.22, -0.3, 3);
    if (gapIn > -0.02 && gapIn < 0.12) { w.push('layout.gap raised to 0.12 so words do not touch'); gapIn = 0.12; }
    var ovIn = num(L.overlap, 0, -1, 0.8);
    if (ovIn > 0.35) { w.push('layout.overlap lowered to 0.35 so lines stay readable'); ovIn = 0.35; }
    s.layout = {
      arrange: ARRANGE[L.arrange] ? L.arrange : 'row',
      width: num(L.width, 0.9, 0.3, 0.92),
      align: (L.align === 'left' || L.align === 'right') ? L.align : 'center',
      gap: gapIn,
      lineGap: num(L.lineGap, 0.1, -0.15, 3),
      overlap: ovIn,
      wrap: Math.round(num(L.wrap, 0, 0, 12)),
      lead: ['above', 'above-left', 'inline'].indexOf(L.lead) >= 0 ? L.lead : 'above',
      tail: ['below', 'above-right', 'inline'].indexOf(L.tail) >= 0 ? L.tail : 'below',
      splitLead: L.splitLead !== false,
      leadRole: isRoleName(L.leadRole) ? L.leadRole : 'base',
      tailRole: isRoleName(L.tailRole) ? L.tailRole : 'base'
    };
    if (L.arrange && !ARRANGE[L.arrange]) w.push('layout.arrange “' + L.arrange + '” unknown — used row');

    s.shapes = [];
    (Array.isArray(obj.shapes) ? obj.shapes : []).forEach(function (sh, i) { var n = normalizeShape(sh, i, w); if (n) s.shapes.push(n); });

    s.anim = normalizeAnimSpec(obj.anim);

    s.options = [];
    (Array.isArray(obj.options) ? obj.options : []).forEach(function (op, i) {
      if (!isObj(op) || typeof op.id !== 'string') return;
      s.options.push({ id: op.id.replace(/[^\w-]/g, ''), label: String(op.label || op.id).substring(0, 28),
        'default': op['default'] !== false, off: Array.isArray(op.off) ? op.off.map(String) : [],
        on: Array.isArray(op.on) ? op.on.map(String) : [] });     // on: parts that are saved switched off and come ON with the option ("fx:key.gradient")
    });

    s.grouping = { words: Math.round(num(isObj(obj.grouping) ? obj.grouping.words : 0, 0, 0, 12)) };
    s.scale = num(obj.scale, 1, 0.3, 2.5);
    s.pos = { x: num(isObj(obj.pos) ? obj.pos.x : 0, 0, -0.5, 0.5), y: num(isObj(obj.pos) ? obj.pos.y : 0, 0, -0.5, 0.5) };

    // wordFx — per-word overrides, keyed by the word's position in the caption ("0" = first word).
    // Any role field (font, size, color, case, tracking, opacity, rot, dy, glow, shadow, stroke, gradient)
    // plus dx (sideways nudge, in font sizes), role ('base' | 'key' | 'alt') and breakBefore (true = start a
    // new line here, false = stay on the line before).
    s.wordFx = {};
    if (isObj(obj.wordFx)) Object.keys(obj.wordFx).forEach(function (k) {
      if (/^\d{1,2}$/.test(k) && isObj(obj.wordFx[k])) s.wordFx[k] = normalizeWordFx(obj.wordFx[k]);
    });

    s.modes = {};
    if (isObj(obj.modes)) {
      Object.keys(obj.modes).forEach(function (k) {
        if (/^[1-7]$/.test(k) && isObj(obj.modes[k])) s.modes[k] = clone(obj.modes[k]);
        else w.push('modes.' + k + ' ignored (use "1" to "7"; "7" also covers longer captions)');
      });
    }
    var pv = isObj(obj.preview) ? obj.preview : {};
    s.preview = { text: typeof pv.text === 'string' && pv.text.trim() ? pv.text.trim().substring(0, 120) : 'this changes everything today',
                  keyWords: Array.isArray(pv.keyWords) ? pv.keyWords.filter(function (x) { return typeof x === 'number'; }) : [] };
    res.ok = true; res.spec = s;
    return res;
  }

  // Effective spec for a caption with n words: base + the matching mode override.
  function resolve(spec, n) {
    var key = String(Math.min(Math.max(n, 1), 7));
    var ov = spec.modes && spec.modes[key];
    if (!ov) return spec;
    var out = merge(spec, ov);
    Object.keys(out.roles).forEach(function (k) { out.roles[k] = normalizeRole(out.roles[k], k, []); });
    return out;
  }

  // Switch parts off (options sheet): "shape:<id>", "fx:<role>.<glow|shadow|stroke|gradient>", "role:<role>"
  function applyOptions(spec, optState) {
    if (!optState || !spec.options || !spec.options.length) return spec;
    var out = clone(spec);
    spec.options.forEach(function (op) {
      var on = optState[op.id] === undefined ? op['default'] : !!optState[op.id];
      if (on) {
        (op.on || []).forEach(function (t) { var m = /^fx:(\w+)\.(\w+)$/.exec(t); if (m) { var r = out.roles[m[1]]; if (r && r[m[2]]) r[m[2]].on = true; } });
        return;
      }
      op.off.forEach(function (t) {
        var m;
        if ((m = /^shape:(.+)$/.exec(t))) out.shapes = out.shapes.filter(function (s) { return s.id !== m[1]; });
        else if ((m = /^fx:(\w+)\.(\w+)$/.exec(t))) { var r = out.roles[m[1]]; if (r && r[m[2]]) { if (m[2] === 'gradient') r.gradient = null; else r[m[2]].on = false; } }
        else if ((m = /^role:(\w+)$/.exec(t))) { if (m[1] !== 'base' && out.roles[m[1]]) { out.roles['base'] = out.roles['base']; delete out.roles[m[1]]; } }
      });
    });
    return out;
  }

  // ── measuring ────────────────────────────────────────────────────────
  var _measure = null;                       // set by the panel: (text, el) → px width
  function setMeasure(fn) { _measure = fn; }
  function measureText(str, fnt, size, trk) {
    if (_measure) return _measure(str, fnt, size, trk);
    return str.length * size * 0.56 + (trk ? trk / 1000 * size * Math.max(0, str.length - 1) : 0);
  }

  // ── scene building ───────────────────────────────────────────────────
  function tokenise(cap) {
    var t = String(cap && cap.text != null ? cap.text : '').replace(/\s+/g, ' ').replace(/^ | $/g, '');
    return t ? t.split(' ') : [];
  }

  function applyCase(s, c) {
    if (c === 'upper') return s.toUpperCase();
    if (c === 'lower') return s.toLowerCase();
    if (c === 'capitalize') return s.replace(/(^|\s)(\S)/g, function (m, a, b) { return a + b.toUpperCase(); });
    return s;
  }

  function resolveAnimFor(spec, role, animOpts) {
    var A = spec.anim, rolesAnim = role && role.anim;
    var typeName = A.type, base = ANIM_TYPES[typeName] || ANIM_TYPES.pop;
    var inn = { type: typeName, dur: base.dur, ease: base.ease || 'out', from: clone(base.from), chars: !!base.chars };
    if (A.dur != null) inn.dur = A.dur;
    if (A.ease) inn.ease = A.ease;
    if (A.from) inn.from = merge(inn.from, A.from);
    if (rolesAnim) {
      var rt = ANIM_TYPES[rolesAnim.type];
      if (rt) { inn.type = rolesAnim.type; inn.dur = rt.dur; inn.from = clone(rt.from); inn.ease = rt.ease || inn.ease; inn.chars = !!rt.chars; }
      if (rolesAnim.dur != null) inn.dur = num(rolesAnim.dur, inn.dur, 0, 2);
      if (EASES[rolesAnim.ease]) inn.ease = rolesAnim.ease;
      if (isObj(rolesAnim.from)) inn.from = merge(inn.from, rolesAnim.from);
    }
    var out = clone(A.out);
    if (animOpts && animOpts.anim === false) { inn = { type: 'cut', dur: 0, ease: 'out', from: {}, chars: false }; }
    if (animOpts && animOpts.fade === false) { delete inn.from.opacity; out = { type: 'cut', dur: 0 }; if (inn.type === 'fade') inn.dur = 0; }
    return { 'in': inn, out: out, by: A.by, stagger: A.stagger };
  }

  // Role letter per word. 'key' (first emphasised word), 'alt' (second, if the
  // style has an alt role), else 'base'.
  function assignRoles(spec, words, cap) {
    var n = words.length, roles = [], i;
    for (i = 0; i < n; i++) roles.push('base');
    roles.brk = {};
    // cycle: the normal words take turns through a list of styles (multi-colour / multi-font looks)
    if (spec.cycle && spec.cycle.length) for (i = 0; i < n; i++) { var cr = spec.cycle[i % spec.cycle.length]; if (spec.roles[cr]) roles[i] = cr; }
    if (!spec.roles.key || !spec.keys.count) return roles;
    var emph = (cap && cap.emph && cap.emph.length) ? cap.emph.slice() : (typeof EmphasisWords !== 'undefined' ? EmphasisWords.pick(words.join(' ')) : [n - 1]);
    emph = emph.filter(function (e) { return e >= 0 && e < n; });
    if (!emph.length) emph = [n - 1];
    if (n === 1 && !spec.keys.single) return roles;
    roles[emph[0]] = 'key';
    var pair = spec.keys.pair || 'auto';
    if (spec.keys.count >= 2 && n >= 2 && pair !== 'auto') {
      var second = emph[1];
      if (pair === 'joined') {
        // the 2nd key word is the neighbour of the 1st, so both read as one phrase on one line
        if (second === undefined || Math.abs(second - emph[0]) !== 1) second = (emph[0] + 1 < n) ? emph[0] + 1 : emph[0] - 1;
      } else if (second === undefined || second === emph[0]) {
        second = emph[0] < n - 1 ? n - 1 : 0;
      }
      if (second >= 0 && second < n && second !== emph[0]) {
        roles[second] = (pair === 'separate' && spec.keys.alt && spec.roles.alt) ? 'alt' : 'key';
        if (pair === 'separate') roles.brk[Math.max(second, emph[0])] = 1;     // each key word on its own line
      }
      return roles;
    }
    if (emph[1] !== undefined && n >= 4) {
      if (spec.keys.alt && spec.roles.alt && n >= 5) roles[emph[1]] = 'alt';
      else if (spec.keys.count >= 2 && Math.abs(emph[1] - emph[0]) >= 2) roles[emph[1]] = 'key';
    }
    return roles;
  }

  // Break an ordered word-index list into 1-3 lines at natural phrase boundaries,
  // never reordering and never stranding an article / preposition at a line end.
  var NO_END = { a:1, an:1, the:1, of:1, to:1, 'in':1, on:1, at:1, 'with':1, 'for':1, from:1, and:1, or:1, but:1, my:1, your:1, his:1, her:1, our:1, their:1,
                 is:1, are:1, was:1, were:1, 'this':1, 'that':1, these:1, those:1, by:1, as:1, into:1, than:1, 'so':1, 'if':1 };
  var BREAK_BEFORE = { and:1, or:1, but:1, of:1, to:1, 'in':1, on:1, at:1, 'with':1, 'for':1, from:1, under:1, over:1, 'that':1, which:1, when:1, 'while':1,
                       because:1, as:1, into:1, by:1, behind:1, between:1 };
  function wkey(w) { return String(w).toLowerCase().replace(/[^a-z0-9']/g, ''); }
  function splitLines(idx, words, perLine) {
    var n = idx.length;
    if (n <= perLine) return [idx.slice()];
    var parts = n > perLine * 2 ? 3 : 2, cuts = [], start = 0, k;
    for (k = 1; k < parts; k++) {
      var ideal = start + (n - start) / (parts - k + 1), bi = -1, bs = -1e9;
      for (var i = start + 1; i <= n - (parts - k); i++) {
        var sc = -Math.abs(ideal - i);
        if (/[,.;:!?]$/.test(words[idx[i - 1]])) sc += 3;
        if (BREAK_BEFORE[wkey(words[idx[i]])]) sc += 2;
        if (NO_END[wkey(words[idx[i - 1]])]) sc -= 4;
        if (sc > bs) { bs = sc; bi = i; }
      }
      if (bi < 0) bi = Math.min(n - 1, start + 1);
      cuts.push(bi); start = bi;
    }
    var out = [], a = 0;
    cuts.forEach(function (c) { out.push(idx.slice(a, c)); a = c; });
    out.push(idx.slice(a));
    return out;
  }

  // Per-caption edits made in the Review panel (cap.ov):
  //   stack  : a stacking variant id (see StyleStacks)
  //   words  : { index: { role, color, gradient, size, … } }  — one word's own style
  //   shapes : { id: { color, opacity, hidden, sizeScale } }   — one shape's colour / size
  //   dx, dy : this caption's own offset, as a fraction of the comp width / height
  function applyOverrides(spec, ov, n) {
    var out = spec;
    if (ov.stack && typeof StyleStacks !== 'undefined') out = StyleStacks.applyTo(out, n, ov.stack);
    else out = clone(out);
    if (isObj(ov.words)) Object.keys(ov.words).forEach(function (k) {
      if (!isObj(ov.words[k])) return;
      var w = normalizeWordFx(ov.words[k]);
      if (!out.wordFx) out.wordFx = {};
      out.wordFx[k] = merge(out.wordFx[k] || {}, w);
    });
    if (isObj(ov.shapes)) {
      out.shapes = (out.shapes || []).filter(function (sh) { return !(ov.shapes[sh.id] && ov.shapes[sh.id].hidden); }).map(function (sh) {
        var o = ov.shapes[sh.id]; if (!o) return sh;
        var c = clone(sh); if (hexOk(o.color)) c.color = o.color; if (typeof o.opacity === 'number') c.opacity = o.opacity;
        if (typeof o.dx === 'number') c.dx = (c.dx || 0) + o.dx; if (typeof o.dy === 'number') c.dy = (c.dy || 0) + o.dy;
        if (typeof o.sizeScale === 'number' && isFinite(o.sizeScale)) {
          var f = Math.max(0.5, Math.min(2.5, o.sizeScale));
          function scaledPad(v, lo, hi) { v = Number(v) || 0; v = v >= 0 ? v * f : v / f; return Math.max(lo, Math.min(hi, v)); }
          if (c.type === 'rect') { c.padX = scaledPad(c.padX, -0.5, 3); c.padY = scaledPad(c.padY, -0.5, 3); }
          else if (c.type === 'ring') { c.padX = Math.max(0.3, Math.min(3, (c.padX || 0.3) * f)); c.padY = Math.max(0.25, Math.min(3, (c.padY || 0.25) * f)); c.w = Math.max(0.005, Math.min(1, (c.w || 0.07) * f)); }
          else if (c.type === 'line') { c.len = Math.max(0.1, Math.min(2, (c.len || 0.85) * f)); c.w = Math.max(0.005, Math.min(1, (c.w || 0.07) * f)); }
        }
        return c;
      });
    }
    return out;
  }

  // Review can swap the font of a role (Main text / Key word ...) for every caption without touching the saved style.
  function applyFontOv(spec, ov) {
    if (!ov) return spec; var keys = Object.keys(ov); if (!keys.length) return spec;
    var out = Object.assign({}, spec); out.roles = Object.assign({}, spec.roles);
    keys.forEach(function (k) { var r = out.roles[k]; if (r && ov[k] && r.font !== ov[k]) out.roles[k] = Object.assign({}, r, { font: ov[k] }); });
    return out;
  }
  function buildCore(spec0, cap, W, H, opts) {
    opts = opts || {};
    var words = tokenise(cap);
    var n = words.length;
    var scene = { W: W, H: H, els: [], bbox: { x: 0, y: 0, w: 0, h: 0 }, n: n, mode: Math.min(Math.max(n, 1), 7) };
    if (!n) return scene;

    var spec = applyFontOv(resolve(applyOptions(spec0, opts.options), n), opts.fontOv);
    if (cap.ov) spec = applyOverrides(spec, cap.ov, n);
    var u = Math.min(W, H) / 100 * (spec.scale || 1) * (opts.blockScale || 1);
    var maxW = W * spec.layout.width * (opts.widthMul || 1);
    var rolesOf = assignRoles(spec, words, cap);
    var brk = {}, noBrk = {}; (cap.br || []).forEach(function (i) { brk[i] = 1; });
    Object.keys(rolesOf.brk || {}).forEach(function (i) { brk[i] = 1; });

    // Per-word overrides (spec.wordFx). A word with its own look becomes its own run, keyed "role#index".
    var wfx = spec.wordFx || {}, wfRole = {}, wfDx = {}, wfAl = {}, wfMv = {}, wfTa = {}, anyMove = false, wi0;
    for (wi0 = 0; wi0 < n; wi0++) {
      var wo = wfx[String(wi0)];
      if (!wo) continue;
      if (wo.role && spec.roles[wo.role]) rolesOf[wi0] = wo.role;
      if (wo.breakBefore === true) brk[wi0] = 1; else if (wo.breakBefore === false) { noBrk[wi0] = 1; delete brk[wi0]; }
      var own = false, mo = {};
      WFX_ROLE_KEYS.forEach(function (k) { if (wo[k] !== undefined) { mo[k] = wo[k]; own = true; } });
      if (wo.dx) { wfDx[wi0] = wo.dx; own = true; }
      if (wo.mx || wo.my) { wfMv[wi0] = { x: wo.mx || 0, y: wo.my || 0 }; anyMove = true; }
      if (wo.tIn || wo.tOut) { wfTa[wi0] = { i: wo.tIn, o: wo.tOut }; own = true; }      // its own text animation: the word gets its own layer      // a move alone never changes the layout: the word stays in its run until placement
      if (wo.al) wfAl[wi0] = wo.al;
      if (own) {
        wfRole[wi0] = normalizeRole(merge(spec.roles[rolesOf[wi0]] || spec.roles.base, mo), rolesOf[wi0], []);
        rolesOf[wi0] = rolesOf[wi0] + '#' + wi0;
      }
    }
    // active-word highlight: every word becomes its own element so its colour can change while it is spoken
    var hlColor = null;
    if (spec.anim && spec.anim.hl) {
      hlColor = (spec.roles.key || spec.roles.base).color;
      for (wi0 = 0; wi0 < n; wi0++) if (String(rolesOf[wi0]).indexOf('#') < 0) { wfRole[wi0] = normalizeRole(clone(spec.roles[rolesOf[wi0]] || spec.roles.base), rolesOf[wi0], []); rolesOf[wi0] = rolesOf[wi0] + '#' + wi0; }
    }
    function baseRole(key) { var h = String(key).indexOf('#'); return h > 0 ? key.slice(0, h) : key; }

    function R(name) {
      var h = String(name).indexOf('#');
      if (h > 0) return wfRole[parseInt(name.slice(h + 1), 10)] || R(name.slice(0, h));
      return spec.roles[name] || spec.roles.base;
    }
    function px(name) { return R(name).size * u; }
    function mkText(roleName, text, wi, wn, extra) {
      var r = R(roleName), size = px(roleName);
      var t = applyCase(text, r['case']);
      var el = { k: 'text', role: baseRole(roleName), t: t, ps: r.font, fb: r.fallback, size: size, color: r.color, trk: r.tracking,
                 op: r.opacity, rot: r.rot, x: 0, y: 0, w: 0, wi: wi, wn: wn,
                 anim: resolveAnimFor(spec, r, opts) };
      if (r.glow && r.glow.on !== false) el.glow = clone(r.glow);
      if (r.shadow && r.shadow.on !== false) el.shadow = clone(r.shadow);
      if (r.stroke && r.stroke.on !== false && r.stroke.w > 0) el.stroke = clone(r.stroke);
      if (r.gradient && r.gradient.on !== false) el.grad = r.gradient.colors.slice();
      if (typeof r.ffx === 'string' && r.ffx) el.ffx = r.ffx;      // an After Effects animation preset (relative to the preset folder) that animates this text instead of the built-in motion
      if (String(roleName).indexOf('#') > 0) { el.solo = true; if (hlColor) el.hl = hlColor; if (wfDx[wi]) el.dx = wfDx[wi] * size; if (wfMv[wi]) el.mv = wfMv[wi]; if (wfTa[wi]) el.taw = wfTa[wi]; }
      if (extra) Object.keys(extra).forEach(function (k) { el[k] = extra[k]; });
      if (isComplex(el.t)) {
        // Bangla & co.: the Bangla font, no tracking, optical size + the font's real ink extents
        var bf = r.fontBn || (spec.bn && spec.bn.font) || (_bn && _bn.font ? _bn.font(r.font, el.t) : r.font);
        var bm = (_bn && _bn.metrics) ? _bn.metrics(bf) : null;
        el.ps = bf; el.fb = r.fallbackBn || el.fb; el.trk = 0; el.cx = true;
        el.topK = bm ? bm.top : 1.0; el.botK = bm ? bm.bot : 0.34;
        var osz = ((spec.bn && spec.bn.scale) || 1) * ((_bn && _bn.scale) ? _bn.scale(bf) : 1);
        if (osz !== 1) el.size = el.size * osz;
        el.w = measureText(el.t, el, el.size, 0);
        return el;
      }
      el.w = measureText(el.t, el, el.size, el.trk);
      return el;
    }
    function fit(el, limit) {
      if (el.w > limit && el.w > 0) { var f = limit / el.w; el.size = Math.max(6, Math.floor(el.size * f)); el.w = measureText(el.t, el, el.size, el.trk); }
    }
    function capH(el) { return el.cx ? el.size * Math.max(CAP, el.topK + el.botK - DESC) : el.size * CAP; }

    var L = spec.layout, els = [], A = L.arrange;

    // ── ROW: words flow left→right, wrapping by width / word count / manual breaks ──
    if (A === 'row') {
      var lines = [], cur = [], curW = 0;
      for (var i = 0; i < n; i++) {
        var rn = rolesOf[i], rr = R(rn);
        var ww = measureText(applyCase(words[i], rr['case']), { ps: rr.font, fb: rr.fallback }, rr.size * u, rr.tracking);
        var gap = L.gap * px('base');
        var startNew = cur.length && (brk[i] || (!noBrk[i] && ((L.wrap && cur.length >= L.wrap) || (curW + gap + ww > maxW))));
        if (startNew) { lines.push(cur); cur = []; curW = 0; }
        cur.push({ i: i, role: rn, w: ww });
        curW += (cur.length > 1 ? gap : 0) + ww;
      }
      if (cur.length) lines.push(cur);
      var lineEls = [], y = 0, prevDesc = 0;
      lines.forEach(function (ln, li) {
        // runs of same role
        var runs = [];
        ln.forEach(function (w) {
          var last = runs[runs.length - 1];
          if (last && last.role === w.role && String(w.role).indexOf('#') < 0) last.idx.push(w.i); else runs.push({ role: w.role, idx: [w.i] });
        });
        var rowRoleOf = function (e) { return String(rolesOf[e.wi]).indexOf('#') > 0 && e.solo ? rolesOf[e.wi] : e.role; };
        var rowEls = runs.map(function (run, ri) {
          var txt = run.idx.map(function (k) { return words[k]; }).join(' ');
          var e = mkText(run.role, txt, run.idx[0], run.idx.length, { rowId: 'r' + li });
          return e;
        });
        var total = 0, gaps = [];
        // a tilted word swings its corners sideways: add that much clearance to the gap beside it
        var tiltPad = function (e) { return Math.abs(e.rot || 0) > 1 ? e.size * 0.36 * Math.sin(Math.abs(e.rot) * Math.PI / 180) : 0; };
        rowEls.forEach(function (e, ri) { var g = ri ? Math.max(0, L.gap) * Math.min(rowEls[ri - 1].size, e.size) : 0; if (ri && L.gap < 0) g = L.gap * Math.min(rowEls[ri - 1].size, e.size); if (ri) g += tiltPad(rowEls[ri - 1]) + tiltPad(e); gaps.push(g); total += e.w + g; });
        if (total > maxW) {                                   // shrink the row to fit
          var f = maxW / total; total = 0;
          rowEls.forEach(function (e, ri) { e.size = Math.max(6, Math.floor(e.size * f)); e.w = measureText(e.t, e, e.size, e.trk); gaps[ri] *= f; total += e.w + gaps[ri]; });
        }
        var maxSize = Math.max.apply(null, rowEls.map(function (e) { return e.size; }));
        var lineH = maxSize * 1.08 + L.lineGap * px('base');
        if (li > 0) y += lineH;
        var x0 = L.align === 'left' ? -maxW / 2 : (L.align === 'right' ? maxW / 2 - total : -total / 2);
        var xx = x0;
        rowEls.forEach(function (e, ri) {
          xx += gaps[ri];
          var rdef = R(rowRoleOf(e));
          e.x = xx + e.w / 2; e.y = y - rdef.dy * e.size; e.gapBefore = gaps[ri]; e.rowCx = x0 + total / 2; e.rowTotal = total;
          xx += e.w; els.push(e);
        });
      });
    }

    // ── STACK: role runs form separate lines until a word-level edit locks the original rows.
    // When size / glow / colour is changed on individual words, their roles gain a unique
    // per-word suffix. Treating those suffixes as new stack rows used to break a phrase apart.
    // Explicit breakBefore flags now preserve the original row membership and let differently
    // styled words remain side-by-side on that same row.
    else if (A === 'stack') {
      var hasStackLineLocks = false;
      for (var sl = 0; sl < n; sl++) {
        var slw = wfx[String(sl)];
        if (slw && (slw.breakBefore === true || slw.breakBefore === false)) { hasStackLineLocks = true; break; }
      }
      if (hasStackLineLocks) {
        var stackLines = [], currentLine = [];
        for (var sj = 0; sj < n; sj++) {
          if (sj > 0 && brk[sj] && currentLine.length) { stackLines.push(currentLine); currentLine = []; }
          currentLine.push(sj);
        }
        if (currentLine.length) stackLines.push(currentLine);
        var yStack = 0, prevLineCap = 0, lockedRows = [];
        stackLines.forEach(function (lineWords, li) {
          var lineRuns = [];
          lineWords.forEach(function (wi) {
            var roleName = rolesOf[wi], lastRun = lineRuns[lineRuns.length - 1];
            if (lastRun && lastRun.role === roleName && String(roleName).indexOf('#') < 0) lastRun.idx.push(wi);
            else lineRuns.push({ role: roleName, idx: [wi] });
          });
          var rowEls = lineRuns.map(function (run) {
            var e = mkText(run.role, run.idx.map(function (k) { return words[k]; }).join(' '), run.idx[0], run.idx.length, { rowId: 's' + li });
            e._al = wfAl[run.idx[0]] || null;
            return e;
          });
          var total = 0, rowGaps = [];
          rowEls.forEach(function (e, ri) {
            var gap = ri ? L.gap * Math.min(rowEls[ri - 1].size, e.size) : 0;
            rowGaps.push(gap); total += e.w + gap;
          });
          if (total > maxW && total > 0) {
            var rowScale = maxW / total; total = 0;
            rowEls.forEach(function (e, ri) {
              e.size = Math.max(6, Math.floor(e.size * rowScale));
              e.w = measureText(e.t, e, e.size, e.trk);
              rowGaps[ri] *= rowScale; total += e.w + rowGaps[ri];
            });
          }
          var lineCap = Math.max.apply(null, rowEls.map(function (e) { return capH(e); }));
          if (li > 0) yStack += Math.max(prevLineCap * 0.62, prevLineCap * (1 - L.overlap) + L.lineGap * px('base') * 0.6);
          var xStart = L.align === 'left' ? -maxW / 2 : (L.align === 'right' ? maxW / 2 - total : -total / 2);
          var xxStack = xStart;
          rowEls.forEach(function (e, ri) {
            xxStack += rowGaps[ri];
            e.x = xxStack + e.w / 2;
            e.y = yStack - R(rolesOf[e.wi]).dy * e.size;
            e.gapBefore = rowGaps[ri]; e.rowCx = xStart + total / 2; e.rowTotal = total;
            xxStack += e.w; els.push(e);
          });
          lockedRows.push(rowEls);
          prevLineCap = lineCap;
        });
        // Preserve intentional per-line alignment authored by stacks that use left/center/right roles.
        if (els.some(function (e) { return e._al; })) {
          var lockedMaxW = 0; els.forEach(function (e) { lockedMaxW = Math.max(lockedMaxW, e.w); });
          els.forEach(function (e) {
            if (e._al === 'left') e.x = -lockedMaxW / 2 + e.w / 2;
            else if (e._al === 'right') e.x = lockedMaxW / 2 - e.w / 2;
            else if (e._al === 'center') e.x = 0;
            delete e._al;
          });
        } else els.forEach(function (e) { delete e._al; });
      } else {
        var runs2 = [];
        for (var j = 0; j < n; j++) {
          var last2 = runs2[runs2.length - 1];
          if (last2 && last2.role === rolesOf[j] && !brk[j] && String(rolesOf[j]).indexOf('#') < 0) last2.idx.push(j);
          else runs2.push({ role: rolesOf[j], idx: [j] });
        }
        var y2 = 0;
        runs2.forEach(function (run, ri) {
          var e = mkText(run.role, run.idx.map(function (k) { return words[k]; }).join(' '), run.idx[0], run.idx.length, { rowId: 's' + ri });
          fit(e, maxW);
          if (ri > 0) y2 += Math.max(capH(e) * 0.62, capH(e) * (1 - L.overlap) + L.lineGap * px('base') * 0.6);
          e.y = y2 - R(run.role).dy * e.size;
          e.x = L.align === 'left' ? -maxW / 2 + e.w / 2 : (L.align === 'right' ? maxW / 2 - e.w / 2 : 0);
          e._al = wfAl[run.idx[0]] || null;
          els.push(e);
        });
        if (els.some(function (e) { return e._al; })) {
          var bw3 = 0; els.forEach(function (e) { bw3 = Math.max(bw3, e.w); });
          els.forEach(function (e) {
            if (e._al === 'left') e.x = -bw3 / 2 + e.w / 2; else if (e._al === 'right') e.x = bw3 / 2 - e.w / 2; else if (e._al === 'center') e.x = 0;
            delete e._al;
          });
        } else els.forEach(function (e) { delete e._al; });
      }
    }

    // ── SPLIT: one hero word with its lead-in / tail placed around it ──
    else {
      var heroI = -1, altI = -1;
      for (var q = 0; q < n; q++) { var bq = baseRole(rolesOf[q]); if (bq === 'key' && heroI < 0) heroI = q; if (bq === 'alt' && altI < 0) altI = q; }
      if (heroI < 0) heroI = n - 1;
      var lead = [], tail = [];
      for (var z = 0; z < n; z++) { if (z === heroI || z === altI) continue; (z < heroI ? lead : tail).push(z); }
      var leadSide = null, tailSide = null;
      var leadPlace = L.lead, tailPlace = L.tail;
      if (!tail.length && lead.length >= 3 && L.splitLead && leadPlace === 'above-left') {
        var kk = Math.ceil(lead.length * 0.6);
        tail = lead.slice(kk); lead = lead.slice(0, kk); tailPlace = 'above-right';
      }
      var heroRole = baseRole(rolesOf[heroI]) === 'key' ? rolesOf[heroI] : 'base';
      var hero = mkText(heroRole, words[heroI], heroI, 1, { slot: 'hero' });
      fit(hero, maxW);
      var smallRole = 'base';
      function joinIdx(a) { return a.map(function (k) { return words[k]; }).join(' '); }
      var leadEl = lead.length ? mkText(L.leadRole, joinIdx(lead), lead[0], lead.length, { slot: 'lead' }) : null;
      var tailEl = tail.length ? mkText(L.tailRole, joinIdx(tail), tail[0], tail.length, { slot: 'tail' }) : null;
      var altEl = altI >= 0 ? mkText(rolesOf[altI], words[altI], altI, 1, { slot: 'alt' }) : null;
      var gapPx = L.lineGap * px('base');
      var yy = 0, topEls = [];
      if (altEl) { fit(altEl, maxW); altEl.y = 0; yy = 0; topEls.push(altEl); }
      function stepTo(e, prevCap) { return yy + (prevCap ? prevCap : 0) + gapPx; }
      var cursor = altEl ? capH(altEl) * 0.25 : 0;    // baseline of the previous row, rebuilt below
      var baseY = 0;
      if (altEl) { altEl.y = 0; baseY = 0; }
      var rows = [];
      if (altEl) rows.push({ e: [altEl], cap: capH(altEl) });
      // lead / tail runs longer than 4 words wrap onto 2-3 tight lines (reading order kept)
      function pushWrapped(arr, role, slot, tightFirst) {
        var lines = splitLines(arr, words, 4), els2 = lines.map(function (ln) { return mkText(role, joinIdx(ln), ln[0], ln.length, { slot: slot }); }), fq2 = 1;
        els2.forEach(function (e) { if (e.w > maxW * 0.9) fq2 = Math.min(fq2, maxW * 0.9 / e.w); });
        els2.forEach(function (e, ei) {
          if (fq2 < 1) { e.size = Math.max(6, Math.floor(e.size * fq2)); e.w = measureText(e.t, e, e.size, e.trk); }
          rows.push({ e: [e], cap: capH(e), tight: ei > 0 });
        });
      }
      if (leadEl && leadPlace === 'above') { if (lead.length > 4) pushWrapped(lead, L.leadRole, 'lead'); else { fit(leadEl, maxW * 0.9); rows.push({ e: [leadEl], cap: capH(leadEl) }); } }
      // hero row (with inline lead/tail if asked)
      var heroRow = { e: [hero], cap: capH(hero), hero: true };
      var inlineL = leadEl && leadPlace === 'inline', inlineT = tailEl && tailPlace === 'inline';
      if (inlineL || inlineT) {
        var inl = [];
        if (inlineL) inl.push(leadEl);
        inl.push(hero);
        if (inlineT) inl.push(tailEl);
        var tot2 = 0, g2 = L.gap * px('base');
        inl.forEach(function (e, ii) { tot2 += e.w + (ii ? g2 : 0); });
        if (tot2 > maxW) { var f2 = maxW / tot2; inl.forEach(function (e) { e.size = Math.max(6, Math.floor(e.size * f2)); e.w = measureText(e.t, e, e.size, e.trk); }); tot2 = 0; inl.forEach(function (e, ii) { tot2 += e.w + (ii ? g2 : 0); }); }
        var xx2 = -tot2 / 2;
        inl.forEach(function (e, ii) { if (ii) xx2 += g2; e.x = xx2 + e.w / 2; xx2 += e.w; e.rowId = 'rh'; e.gapBefore = ii ? g2 : 0; e.rowCx = 0; e.rowTotal = tot2; });
        heroRow.e = inl; heroRow.cap = capH(hero);
      }
      rows.push(heroRow);
      if (tailEl && tailPlace === 'below') { if (tail.length > 4) pushWrapped(tail, L.tailRole, 'tail'); else { fit(tailEl, maxW * 0.9); rows.push({ e: [tailEl], cap: capH(tailEl) }); } }
      var yb = 0;
      rows.forEach(function (row, ri) {
        if (ri > 0) yb += row.cap * (1 - L.overlap) + (row.tight ? gapPx * 0.3 : gapPx) + (rows[ri - 1].hero ? 0.12 * px('base') : 0);
        row.e.forEach(function (e) { e.y = yb - (R(e.solo ? rolesOf[e.wi] : e.role).dy || 0) * e.size; if (e.rowId !== 'rh') e.x = 0; });
        row.e.forEach(function (e) { els.push(e); });
        row.baseline = yb;
      });
      // flanking texts beside the hero's tall letters
      var flank = [];
      if (leadEl && leadPlace === 'above-left') flank.push(['L', leadEl]);
      if (tailEl && tailPlace === 'above-right') flank.push(['R', tailEl]);
      if (flank.length) {
        var each = flank.length === 2 ? hero.w * 0.44 : hero.w * 0.9;
        var fq = 1; flank.forEach(function (f) { if (f[1].w > each) fq = Math.min(fq, each / f[1].w); });
        if (fq < 1) flank.forEach(function (f) { f[1].size = Math.max(6, Math.floor(f[1].size * fq)); f[1].w = measureText(f[1].t, f[1], f[1].size, f[1].trk); });
        // A flank sits ABOVE the hero's letters under it: it clears the tallest of them (an ascender, a capital,
        // or — for Bangla — the vowel signs on top), plus its own descender.
        var hc = hero.cx ? null : clusters(hero.t);
        function topUnder(side, span) {
          if (hero.cx) return hero.topK;
          var n = hc.length, per = hero.w / Math.max(1, n), cnt = Math.max(1, Math.min(n, Math.ceil(span / per))), top = XH;
          for (var q = 0; q < cnt; q++) { var ch = side === 'L' ? hc[q] : hc[n - 1 - q]; if (/[A-Z0-9bdfhijklt!?\u00C0-\u00DE]/.test(ch)) top = Math.max(top, 0.76); }
          return top;
        }
        flank.forEach(function (f) {
          var e = f[1], sb = hero.y - hero.size * topUnder(f[0], e.w) - 0.14 * px('base') - e.size * (e.cx ? e.botK : 0.12);
          e.y = sb; e.flank = true;
          e.x = f[0] === 'L' ? hero.x - hero.w / 2 + e.w / 2 : hero.x + hero.w / 2 - e.w / 2;
          els.push(e);
        });
        // the small text sits above the hero: pull the whole block up so nothing is cut
      }
    }

    // ── shapes ──
    function targetEls(tg) {
      var m;
      if (tg === 'all') return els.filter(function (e) { return e.k === 'text'; });
      if ((m = /^slot:(\w+)$/.exec(tg))) return els.filter(function (e) { return e.slot === m[1]; });
      if (tg === 'hero' || tg === 'lead' || tg === 'tail' || tg === 'alt') {
        var bySlot = els.filter(function (e) { return e.slot === tg; });
        if (bySlot.length) return bySlot;
        if (tg === 'hero') return els.filter(function (e) { return e.role === 'key'; });
        if (tg === 'alt') return els.filter(function (e) { return e.role === 'alt'; });
        return [];
      }
      return els.filter(function (e) { return e.k === 'text' && e.role === tg; });
    }
    // an underline sits closer to Bangla (its ink already reaches far below the baseline)
    function lineOffset(sh, tl) { return tl.length && tl.every(function (e) { return e.cx; }) ? sh.offset * 0.35 : sh.offset; }
    function bounds(list, full) {
      var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      list.forEach(function (e) {
        x0 = Math.min(x0, e.x - e.w / 2); x1 = Math.max(x1, e.x + e.w / 2);
        y0 = Math.min(y0, e.y - e.size * (e.cx ? e.topK : (full ? 0.78 : CAP))); y1 = Math.max(y1, e.y + (e.cx ? e.size * e.botK * (full ? 1 : 0.8) : (full ? e.size * DESC : 0)));
      });
      return { x0: x0, x1: x1, y0: y0, y1: y1 };
    }
    // ── NO-COLLISION PASS ──────────────────────────────────────────────
    // Rows never touch: each row's ink (including descenders and the padding of
    // any box / ring / underline that belongs to it) must clear the row above.
    // Rows that would collide are pushed down; flanking text follows its hero.
    (function separate() {
      var flank = els.filter(function (e) { return e.flank; });
      var main = els.filter(function (e) { return !e.flank && e.k === 'text'; });
      if (main.length < 2) return;
      var rowsB = [];
      main.slice().sort(function (a, b) { return a.y - b.y; }).forEach(function (e) {
        var r = rowsB[rowsB.length - 1];
        // same row = about the same height AND side by side. Lines of different sizes that sit one under the other
        // (a big word over a small one) overlap in x, so they stay separate rows and get cleared from each other.
        var sameBand = r && Math.abs(r.y - e.y) < Math.max(e.size, r.maxSize) * 0.45;
        var stacked = sameBand && r.els.some(function (o) { var ox = Math.min(o.x + o.w / 2, e.x + e.w / 2) - Math.max(o.x - o.w / 2, e.x - e.w / 2); return ox > Math.min(o.w, e.w) * 0.3 && Math.abs(o.y - e.y) > Math.min(o.size, e.size) * 0.5; });
        if (sameBand && !stacked) { r.els.push(e); r.maxSize = Math.max(r.maxSize, e.size); }
        else rowsB.push({ y: e.y, els: [e], maxSize: e.size });
      });
      if (rowsB.length < 2) return;
      function inkTop(e) { return e.y - e.size * (e.cx ? e.topK : (/[a-z]/.test(e.t) ? 0.78 : CAP)); }
      function inkBot(e) { return e.y + (e.cx ? e.size * e.botK : (/[gjpqyQ,;()]/.test(e.t) ? e.size * DESC : e.size * 0.03)); }
      rowsB.forEach(function (r) {
        r.top = Math.min.apply(null, r.els.map(inkTop)); r.bot = Math.max.apply(null, r.els.map(inkBot));
        r.cap = Math.max.apply(null, r.els.map(capH));
      });
      function rowIndexOf(e) { for (var i = 0; i < rowsB.length; i++) if (rowsB[i].els.indexOf(e) >= 0) return i; return -1; }
      // what each shape adds above its first row / below its last row
      (spec.shapes || []).forEach(function (sh) {
        var tl0 = targetEls(sh.target);
        if (!tl0.length) return;
        (sh.perLine ? lineGroups(tl0) : [tl0]).forEach(function (tl) {
          var ref = Math.max.apply(null, tl.map(function (e) { return e.size; })), b = bounds(tl, sh.type === 'ring');
          var idx = tl.map(rowIndexOf).filter(function (v) { return v >= 0; });
          if (!idx.length) return;
          var first = Math.min.apply(null, idx), last = Math.max.apply(null, idx), sy0, sy1;
          if (sh.type === 'rect') { sy0 = b.y0 - sh.padY * ref; sy1 = b.y1 + sh.padY * ref; }
          else if (sh.type === 'ring') { sy0 = b.y0 - sh.padY * ref - sh.w * ref; sy1 = b.y1 + sh.padY * ref + sh.w * ref; }
          else { var ly = b.y1 + lineOffset(sh, tl) * ref + (sh.padY || 0) * ref; sy0 = ly - sh.w * ref; sy1 = ly + sh.w * ref; }
          rowsB[first].top = Math.min(rowsB[first].top, sy0); rowsB[last].bot = Math.max(rowsB[last].bot, sy1);
        });
      });
      var cum = 0, heroEl = null;
      els.forEach(function (e) { if (e.slot === 'hero') heroEl = e; });
      var heroY0 = heroEl ? heroEl.y : 0;
      for (var ri = 1; ri < rowsB.length; ri++) {
        var allow = Math.max(0, L.overlap) * 0.6 * Math.min(rowsB[ri - 1].cap, rowsB[ri].cap);
        var minGap = 0.05 * px('base') - allow;
        var need = (rowsB[ri - 1].bot + cum) + minGap - (rowsB[ri].top + cum);
        if (need > 0.5) cum += need;
        rowsB[ri].shift = cum;
      }
      rowsB.forEach(function (r) { if (r.shift) r.els.forEach(function (e) { e.y += r.shift; }); });
      if (heroEl && heroEl.y !== heroY0) flank.forEach(function (e) { e.y += heroEl.y - heroY0; });
    })();
    // A word that is only MOVED stayed inside its run so the layout is untouched; now cut it out of the run
    // (the pieces keep their exact places) so it can move alone.
    if (anyMove) {
      var cutOut = [];
      els.forEach(function (e) {
        // a word that is a whole element of its own (not part of a longer run) simply takes its move
        if (e.k === 'text' && !e.mv && (e.wn || 1) < 2 && wfMv[e.wi]) e.mv = wfMv[e.wi];
        if (e.k !== 'text' || e.mv || (e.wn || 1) < 2) { cutOut.push(e); return; }
        var ws = String(e.t).split(' '), hit = false, k0;
        if (ws.length !== e.wn) { cutOut.push(e); return; }
        for (k0 = 0; k0 < ws.length; k0++) if (wfMv[e.wi + k0]) hit = true;
        if (!hit) { cutOut.push(e); return; }
        var groups = [], cur = [];
        ws.forEach(function (w, k) {
          if (wfMv[e.wi + k]) { if (cur.length) { groups.push({ a: cur[0], b: cur[cur.length - 1] }); cur = []; } groups.push({ a: k, b: k, mv: wfMv[e.wi + k] }); }
          else cur.push(k);
        });
        if (cur.length) groups.push({ a: cur[0], b: cur[cur.length - 1] });
        var x0 = e.x - e.w / 2, spaceW = measureText('a a', e, e.size, e.trk) - measureText('aa', e, e.size, e.trk);
        groups.forEach(function (g, gi) {
          var txt = ws.slice(g.a, g.b + 1).join(' ');
          var pre = g.a > 0 ? measureText(ws.slice(0, g.a).join(' ') + ' ', e, e.size, e.trk) : 0;
          var ne = Object.assign({}, e);
          ne.t = txt; ne.w = measureText(txt, ne, ne.size, ne.trk); ne.wi = e.wi + g.a; ne.wn = g.b - g.a + 1; ne.x = x0 + pre + ne.w / 2;
          if (g.mv) { ne.mv = g.mv; ne.solo = true; }
          if (e.rowId != null) ne.gapBefore = gi === 0 ? e.gapBefore : spaceW;
          cutOut.push(ne);
        });
      });
      els = cutOut;
    }
    // text animations (letter / word / line motion, After Effects): this word's own → the panel's (when on) → the style's own.
    (function resolveTextAnims() {
      var G = opts.ta || {}, A = spec.anim || {}, seedKey = String(cap.text || '') + '|' + (G.seed || 0);
      function fnv(str) { var h = 2166136261; str = String(str); for (var q = 0; q < str.length; q++) { h ^= str.charCodeAt(q); h = Math.imul(h, 16777619); } return h >>> 0; }
      els.forEach(function (e) {
        if (e.k !== 'text' || e.ffx) return;
        function one(dir) {
          var w = e.taw && (dir === 'in' ? e.taw.i : e.taw.o);
          if (w === 'none') return null;
          if (w) return w;
          var id, to;
          if (G[dir] && G[dir].on) { id = G[dir].id || 'random'; to = G.to || 'all'; }
          else { id = dir === 'in' ? A.tIn : A.tOut; to = A.tTo || 'all'; }
          if (!id || id === 'none') return null;
          var kw = e.role !== 'base';
          if ((to === 'key' && !kw) || (to === 'base' && kw)) return null;
          if (id === 'random') { var pool = G.pool && G.pool[dir]; return (pool && pool.length) ? pool[fnv(dir + '|' + seedKey + '|' + e.wi) % pool.length] : null; }
          return id;
        }
        var ti = one('in'), to2 = one('out');
        if (!ti && !to2) return;
        e.ta = {}; if (ti) e.ta['in'] = ti; if (to2) e.ta.out = to2;
        // the text animation replaces the style's own entrance / exit on this word
        e.anim = clone(e.anim || {});
        if (ti) e.anim['in'] = { type: 'cut', dur: 0, from: {} };
        if (to2) e.anim.out = { type: 'cut', dur: 0 };
      });
    })();
    // per-word sideways nudges (after layout, so shapes follow the word)
    els.forEach(function (e) { if (e.dx) e.x += e.dx; });
    // free moves: after layout, collision clearing and block sizing — they only move the word (shapes follow it)
    els.forEach(function (e) {
      if (!e.mv) return;
      if (opts._probe) return;
      e.mvx = e.mv.x * e.size; e.mvy = -e.mv.y * e.size;
      e.x += e.mvx; e.y += e.mvy;
    });
    scene._moved = anyMove;
    scene.taOv = (opts.ta && opts.ta.ov && opts.ta.ov.on) ? Math.max(0, Math.min(1.5, +opts.ta.ov.sec || 0)) : 0;   // text animations start / end this many seconds early / late

    var shapeEls = [], behind = [];
    // the text elements of one target split into lines (same baseline = same line)
    function lineGroups(list) {
      var sorted = list.slice().sort(function (p, q) { return p.y - q.y || p.x - q.x; }), out = [];
      sorted.forEach(function (e) {
        var g = out[out.length - 1];
        if (g && Math.abs(g.y - e.y) < Math.max(g.size, e.size) * 0.45) { g.els.push(e); g.size = Math.max(g.size, e.size); }
        else out.push({ y: e.y, size: e.size, els: [e] });
      });
      return out.map(function (g) { return g.els; });
    }
    (spec.shapes || []).forEach(function (sh) {
      var tl0 = targetEls(sh.target);
      if (!tl0.length) return;
      (sh.perLine ? lineGroups(tl0) : [tl0]).forEach(function (tl) {
      var ref = Math.max.apply(null, tl.map(function (e) { return e.size; }));
      var b = bounds(tl, sh.type === 'ring');
      var wi = Math.min.apply(null, tl.map(function (e) { return e.wi; }));
      var el = { k: sh.type, id: sh.id, color: sh.color, op: sh.opacity, rot: sh.rot, wi: wi, size: ref, draw: (opts.draw === false ? 0 : sh.draw),
                 anim: { 'in': { type: sh.type === 'rect' ? 'pop' : 'cut', dur: sh.type === 'rect' ? 0.12 : 0, ease: 'out', from: sh.type === 'rect' ? { opacity: 0, scale: 92 } : {} }, out: clone(spec.anim.out), by: 'word', stagger: 0 } };
      if (opts.anim === false || (spec.anim.type === 'cut')) { if (sh.type === 'rect') el.anim['in'] = { type: 'cut', dur: 0, ease: 'out', from: {} }; }
      if (opts.fade === false) { el.anim.out = { type: 'cut', dur: 0 }; if (el.anim['in'].from) delete el.anim['in'].from.opacity; }
      var bw = b.x1 - b.x0, bh = b.y1 - b.y0;
      if (sh.type === 'rect') {
        el.w = bw + 2 * sh.padX * ref; el.h = bh + 2 * sh.padY * ref;
        el.x = (b.x0 + b.x1) / 2; el.y = (b.y0 + b.y1) / 2; el.round = sh.round;
      } else if (sh.type === 'ring') {
        el.w = bw + 2 * sh.padX * ref; el.h = bh + 2 * sh.padY * ref; el.x = (b.x0 + b.x1) / 2; el.y = (b.y0 + b.y1) / 2; el.thick = Math.max(2, sh.w * ref);
      } else {
        el.w = bw * sh.len; el.h = 0; el.x = (b.x0 + b.x1) / 2; el.y = b.y1 + lineOffset(sh, tl) * ref + (sh.padY || 0) * ref; el.thick = Math.max(2, sh.w * ref);
      }
      if (sh.dx) el.x += sh.dx * ref;
      if (sh.dy) el.y += sh.dy * ref;
      // a tilted label tilts the words on it too (set "rotText": false to keep them level)
      if (sh.type === 'rect' && sh.rot && sh.rotText !== false) tl.forEach(function (e) { e.rot = (e.rot || 0) + sh.rot; });
      (sh.behind ? behind : shapeEls).push(el);
      });
    });
    var all = behind.concat(els, shapeEls);
    if (opts._raw) { scene.els = all; return scene; }
    placeBlock(all, spec, cap, opts, W, H, scene);
    return scene;
  }


  // ── placing a laid-out block in the comp ───────────────────────────────
  // `fixed` (a previous placement) keeps the block exactly where it was: free-moved words are measured out of it.
  function blockBounds(all) {
    var bx0 = 1e9, bx1 = -1e9, by0 = 1e9, by1 = -1e9;
    all.forEach(function (e) {
      var hw = e.w / 2, top, bot;
      if (e.k === 'text') { top = e.y - e.size * (e.cx ? e.topK : 0.78); bot = e.y + e.size * (e.cx ? e.botK : DESC); }
      else if (e.k === 'line') { top = e.y - e.thick; bot = e.y + e.thick; }
      else { top = e.y - e.h / 2; bot = e.y + e.h / 2; }
      bx0 = Math.min(bx0, e.x - hw); bx1 = Math.max(bx1, e.x + hw); by0 = Math.min(by0, top); by1 = Math.max(by1, bot);
    });
    return { x0: bx0, x1: bx1, y0: by0, y1: by1 };
  }
  function placeBlock(all, spec, cap, opts, W, H, scene) {
    var bb = blockBounds(all), bx0 = bb.x0, bx1 = bb.x1, by0 = bb.y0, by1 = bb.y1;
    var bw2 = bx1 - bx0, bh2 = by1 - by0;
    var pos = opts.posY || 'bottom';
    var ovx = (cap.ov && cap.ov.dx) || 0, ovy = (cap.ov && cap.ov.dy) || 0;
    var offX = (opts.dx || 0) + (spec.pos.x || 0) + ovx, offY = (opts.dy || 0) + (spec.pos.y || 0) + ovy;
    var shrink, tx, ty, fx = opts._fixed;
    if (fx) { shrink = fx.shrink; tx = fx.tx; ty = fx.ty; }
    else {
      shrink = bw2 > W * 0.96 ? (W * 0.96) / bw2 : 1;
      var cx = (bx0 + bx1) / 2;
      if (pos === 'top') ty = H * 0.11 - by0;
      else if (pos === 'center' || pos === 'middle') ty = H * 0.5 - (by0 + by1) / 2;
      else ty = H * 0.84 - by1;
      // keep the whole block inside a 5% top / bottom safe margin
      var safeTop = H * 0.05, safeBot = H * 0.95;
      if (by0 + ty + (opts.dy || 0) * H < safeTop && pos !== 'top') ty = safeTop - by0 - (opts.dy || 0) * H;
      if (by1 + ty + (opts.dy || 0) * H > safeBot) ty = safeBot - by1 - (opts.dy || 0) * H;
      tx = W / 2 - cx;
    }
    scene._place = { tx: tx, ty: ty, shrink: shrink };
    all.forEach(function (e) {
      e.x = r1(e.x + tx + offX * W); e.y = r1(e.y + ty + offY * H);
      e.w = r1(e.w); if (e.h != null) e.h = r1(e.h); e.size = r1(e.size);
      if (e.rowCx != null) { e.rowCx = r1(e.rowCx + tx + offX * W); }
    });
    if (shrink < 1) {
      all.forEach(function (e) {
        e.x = r1(W / 2 + (e.x - W / 2) * shrink); e.y = r1(e.y); e.w = r1(e.w * shrink); e.size = r1(e.size * shrink); if (e.h != null) e.h = r1(e.h * shrink);
        if (e.mvx != null) { e.mvx = r1(e.mvx * shrink); e.mvy = r1(e.mvy * shrink); }
      });
    }
    scene.els = all;
    scene.bbox = { x: r1(bx0 + tx + offX * W), y: r1(by0 + ty + offY * H), w: r1(bw2 * shrink), h: r1(bh2) };
  }

  // ── SPLIT: one caption becomes two groups at two places on screen ──────────
  // The words are divided in two (at a natural pause), each half is laid out by the preset exactly like a caption
  // of its own length (so a 6-word caption uses the 3-word layout twice), then the halves are spread left / right
  // on the same level.
  function splitPoint(words) {
    var n = words.length; if (n < 2) return 0; if (n === 2) return 1;
    var best = 1, bs = -1e9, ideal = n / 2;
    for (var i = 1; i < n; i++) {
      var sc = -Math.abs(i - ideal);
      if (/[,.;:!?]$/.test(words[i - 1])) sc += 2.5;
      if (NO_END[wkey(words[i - 1])]) sc -= 3;
      if (BREAK_BEFORE[wkey(words[i])]) sc += 1.5;
      if (sc > bs) { bs = sc; best = i; }
    }
    return best;
  }
  function subCap(cap, a, b, words) {
    var o = { text: words.slice(a, b).join(' ') };
    if (cap.words) o.words = cap.words.slice(a, b);
    if (cap.br) o.br = cap.br.filter(function (i) { return i > a && i < b; }).map(function (i) { return i - a; });
    if (cap.emph && cap.emph.length) { var em = cap.emph.filter(function (i) { return i >= a && i < b; }).map(function (i) { return i - a; }); if (em.length) o.emph = em; }
    if (cap.ov) {
      var ov = {};
      if (cap.ov.words) { ov.words = {}; Object.keys(cap.ov.words).forEach(function (k) { var q = parseInt(k, 10); if (q >= a && q < b) ov.words[q - a] = cap.ov.words[k]; }); }
      if (cap.ov.shapes) ov.shapes = cap.ov.shapes;
      o.ov = ov;
    }
    return o;
  }
  function buildSplit(spec0, cap, W, H, opts) {
    var words = tokenise(cap), n = words.length, s = splitPoint(words);
    var spec = applyFontOv(resolve(applyOptions(spec0, opts.options), n), opts.fontOv);
    var capP = cap; if (cap.ov && cap.ov.stack) { capP = Object.assign({}, cap); capP.ov = Object.assign({}, cap.ov); delete capP.ov.stack; }
    if (capP.ov) spec = applyOverrides(spec, capP.ov, n);
    var ho = Object.assign({}, opts, { _raw: true, _fixed: null, widthMul: (opts.widthMul || 1) * 0.46, dx: 0, dy: 0 });
    var A = buildCore(spec0, subCap(capP, 0, s, words), W, H, ho), B = buildCore(spec0, subCap(capP, s, n, words), W, H, ho);
    var scene = { W: W, H: H, els: [], bbox: { x: 0, y: 0, w: 0, h: 0 }, n: n, mode: Math.min(Math.max(n, 1), 7), split: s,
                  taOv: (opts.ta && opts.ta.ov && opts.ta.ov.on) ? Math.max(0, Math.min(1.5, +opts.ta.ov.sec || 0)) : 0 };
    var fx = opts._fixed, sh = fx && fx.sh;
    if (!sh) {
      var bA = blockBounds(A.els), bB = blockBounds(B.els);
      // both groups share ONE level: their vertical centres line up
      sh = { A: { x: -0.23 * W - (bA.x0 + bA.x1) / 2, y: -(bA.y0 + bA.y1) / 2 },
             B: { x: 0.23 * W - (bB.x0 + bB.x1) / 2, y: -(bB.y0 + bB.y1) / 2 } };
    }
    function move(list, d, tag, wiAdd) {
      list.forEach(function (e) {
        e.x += d.x; e.y += d.y; if (e.rowCx != null) e.rowCx += d.x;
        if (e.rowId) e.rowId = tag + e.rowId;
        e.wi = (e.wi || 0) + wiAdd;
      });
    }
    move(A.els, sh.A, 'A', 0); move(B.els, sh.B, 'B', s);
    var all = A.els.concat(B.els);
    placeBlock(all, spec, capP, Object.assign({}, opts, { _fixed: fx ? { tx: fx.tx, ty: fx.ty, shrink: fx.shrink } : null }), W, H, scene);
    scene._place.sh = sh; scene._moved = !!(A._moved || B._moved);
    return scene;
  }

  // The public builder. A caption with free-moved words is laid out and placed WITHOUT the moves first, then built
  // again with the same placement, so a moved word only moves itself.
  function buildScene(spec0, cap, W, H, opts) {
    opts = opts || {};
    var n = tokenise(cap).length;
    var split = !!opts.split && n >= 2;
    function once(o) { return split ? buildSplit(spec0, cap, W, H, o) : buildCore(spec0, cap, W, H, o); }
    var probe = once(Object.assign({}, opts, { _probe: true, _fixed: null }));
    if (!probe._moved) return probe;
    return once(Object.assign({}, opts, { _probe: false, _fixed: probe._place }));
  }

  // ── time ─────────────────────────────────────────────────────────────
  // When each word is spoken (comp time). Mirrors the host's reveal logic.
  function revealTimes(cap, n, tIn, tOut) {
    var out = [], cw = cap.words, dur = Math.max(0.2, tOut - tIn), ok = !!(cw && cw.length === n);
    for (var i = 0; i < n; i++) {
      var t = ok ? parseFloat(cw[i].start) : NaN;
      if (isNaN(t)) t = tIn + dur * 0.6 * (i / Math.max(1, n));
      t = Math.max(tIn, Math.min(t, tOut - 0.12));
      if (i > 0 && t < out[i - 1]) t = out[i - 1];
      out.push(t);
    }
    return out;
  }

  function ease(p, kind) {
    p = clamp(p, 0, 1);
    if (kind === 'linear') return p;
    if (kind === 'in') return p * p * p;
    if (kind === 'inout') return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    if (kind === 'back') { var c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2); }
    return 1 - Math.pow(1 - p, 3);          // out
  }
  function lerp(a, b, t) { return a + (b - a) * t; }

  // Animation state of one element at time t. rev = its reveal time.
  function animAt(el, t, rev, tOut) {
    var A = el.anim || {}, I = A['in'] || { dur: 0, from: {} }, O = A.out || { dur: 0 };
    var s = { op: 1, dx: 0, dy: 0, sc: 1, rot: 0, chars: 1, draw: 1, vis: true };
    if (t < rev) { s.vis = false; return s; }
    var p = I.dur > 0 ? clamp((t - rev) / I.dur, 0, 1) : 1, e = ease(p, I.ease), f = I.from || {};
    s.op = lerp(f.opacity != null ? f.opacity / 100 : 1, 1, e);
    s.dx = lerp(f.x || 0, 0, e) * el.size;
    s.dy = lerp(f.y || 0, 0, e) * el.size;
    s.sc = lerp(f.scale != null ? f.scale / 100 : 1, 1, e);
    s.rot = lerp(f.rot || 0, 0, e);
    if (I.chars) s.chars = p;
    if (el.k === 'ring' || el.k === 'line') s.draw = el.draw > 0 ? clamp((t - rev) / el.draw, 0, 1) : 1;
    if (O.type === 'fade' && O.dur > 0 && t > tOut - O.dur) s.op *= clamp((tOut - t) / O.dur, 0, 1);
    if (t >= tOut) s.vis = false;
    return s;
  }

  // ── fonts for canvas ─────────────────────────────────────────────────
  // The panel installs a resolver (PostScript name → CSS font); default is the PS name.
  var _fontResolver = null;
  function setFontResolver(fn) { _fontResolver = fn; }
  function cssFont(el, size) {
    var f = _fontResolver ? _fontResolver(el.ps, el.fb) : { family: '"' + el.ps + '", "' + (el.fb || 'Arial') + '", sans-serif', weight: 400, style: 'normal' };
    return f.style + ' ' + f.weight + ' ' + Math.max(1, size) + 'px ' + f.family;
  }

  // Tracking spaces LETTERS apart — only meaningful for Latin-style scripts. Complex scripts are always one run.
  function trackedWidth(ctx, str, trkPx) {
    if (!trkPx || isComplex(str)) return ctx.measureText(str).width;
    var g = clusters(str), w = 0;
    for (var i = 0; i < g.length; i++) w += ctx.measureText(g[i]).width + (i < g.length - 1 ? trkPx : 0);
    return w;
  }
  function fillTracked(ctx, str, x, y, trkPx, stroke) {
    if (!trkPx || isComplex(str)) { stroke ? ctx.strokeText(str, x, y) : ctx.fillText(str, x, y); return; }
    var g = clusters(str), cx = x;
    for (var i = 0; i < g.length; i++) { stroke ? ctx.strokeText(g[i], cx, y) : ctx.fillText(g[i], cx, y); cx += ctx.measureText(g[i]).width + trkPx; }
  }

  // Draws one frame. times = {rev:[per word], tOut}. sel = ids/roles to outline.
  function draw(ctx, scene, t, times, scale, extra) {
    extra = extra || {};
    ctx.save();
    ctx.scale(scale, scale);
    var rev = times.rev, tOut = times.tOut;
    scene.els.forEach(function (el) {
      var rv0 = (el.anim && el.anim.by === 'caption') ? rev[0] : rev[Math.min(el.wi, rev.length - 1)];
      // text animation (letter / word / line motion): it may start before the word is said and end after the caption goes
      var ta = null, ov = scene.taOv || 0, tOutE = tOut, rvE = rv0 || 0;
      if (el.k === 'text' && el.ta && typeof TextAnims !== 'undefined') {
        // Overlap moves the animation's KEYFRAMES, not the layer: the entrance starts `ov` s before the word's start (so it is
        // already under way when the word shows) and the exit's last keyframe lies `ov` s after the caption's end (so it is cut off).
        ta = {};
        if (el.ta['in'] && TextAnims.has(el.ta['in'])) { var dI = TextAnims.duration(el.ta['in']), kI = (rv0 || 0) - ov; ta['in'] = { id: el.ta['in'], p: clamp((t - kI) / dI, 0, 1), time: t - kI }; }
        if (el.ta.out && TextAnims.has(el.ta.out) && isFinite(tOut)) { var dO = TextAnims.duration(el.ta.out), kO = tOut + ov - dO; ta.out = { id: el.ta.out, p: clamp((t - kO) / dO, 0, 1), time: t - kO }; }
        if (!ta['in'] && !ta.out) ta = null;
      }
      var st = animAt(el, t, rvE, tOutE);
      if (ta) st.ta = ta;
      if (el.hl) { var hA = rev[Math.min(el.wi, rev.length - 1)], hB = el.wi + 1 < rev.length ? rev[el.wi + 1] : Infinity; st.hlOn = t >= hA && t < hB; }
      if (!st.vis || st.op <= 0.001) return;
      ctx.save();
      ctx.globalAlpha = clamp(st.op * (el.op / 100), 0, 1);
      var rotDeg = (el.rot || 0) + st.rot;
      ctx.translate(el.x + st.dx, el.y + st.dy);
      if (rotDeg) ctx.rotate(rotDeg * Math.PI / 180);
      if (st.sc !== 1) ctx.scale(st.sc, st.sc);
      if (el.k === 'text') drawText(ctx, el, st, scale);
      else if (el.k === 'rect') {
        ctx.fillStyle = el.color;
        var rw = el.w, rh = el.h, rad = Math.min(rw, rh) / 2 * (el.round || 0);
        ctx.beginPath();
        if (rad > 0.5) { ctx.moveTo(-rw / 2 + rad, -rh / 2); ctx.arcTo(rw / 2, -rh / 2, rw / 2, rh / 2, rad); ctx.arcTo(rw / 2, rh / 2, -rw / 2, rh / 2, rad); ctx.arcTo(-rw / 2, rh / 2, -rw / 2, -rh / 2, rad); ctx.arcTo(-rw / 2, -rh / 2, rw / 2, -rh / 2, rad); ctx.closePath(); }
        else ctx.rect(-rw / 2, -rh / 2, rw, rh);
        ctx.fill();
      } else if (el.k === 'ring') {
        ctx.strokeStyle = el.color; ctx.lineWidth = el.thick; ctx.lineCap = 'round';
        var a0 = -Math.PI * 0.55, sweep = Math.PI * 2 * 0.94 * st.draw;
        ctx.beginPath(); ctx.ellipse(0, 0, el.w / 2, el.h / 2, 0, a0, a0 + sweep); ctx.stroke();
      } else if (el.k === 'line') {
        ctx.strokeStyle = el.color; ctx.lineWidth = el.thick; ctx.lineCap = 'round';
        var hw = el.w / 2, endX = -hw + el.w * st.draw;
        ctx.beginPath(); ctx.moveTo(-hw, 3); ctx.quadraticCurveTo(-hw * 0.1, -el.thick * 1.1, endX, lerp(3, 1, st.draw)); ctx.stroke();
      }
      ctx.restore();
    });
    if (extra.selected) outlineSelection(ctx, scene, extra.selected, scale);
    if (extra.guides) drawGuides(ctx, scene, scale);
    ctx.restore();
  }

  function drawText(ctx, el, st, scale) {
    var size = el.size, trkPx = (el.trk && !el.cx) ? el.trk / 1000 * size : 0;
    ctx.font = cssFont(el, size);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    var str = el.t;
    if (st.chars < 1) { var cl = clusters(str); str = cl.slice(0, Math.max(0, Math.ceil(cl.length * st.chars))).join(''); }
    var wFull = trackedWidth(ctx, el.t, trkPx);
    if (st.ta) { drawTextAnimated(ctx, el, st, scale, str, wFull, trkPx); return; }
    paintText(ctx, el, str, -wFull / 2, 0, trkPx, scale, (el.hl && st.hlOn) ? el.hl : null);
  }

  // Letters / words / lines each move on their own (text animations). The pieces sit exactly where the whole text would;
  // scale and turn happen about the middle of the piece's own unit (a letter, a word or the line).
  function drawTextAnimated(ctx, el, st, scale, str, wFull, trkPx) {
    var size = el.size, cl = clusters(str), full = clusters(el.t), x0 = -wFull / 2;
    var A = st.ta, anims = [];
    if (A['in']) anims.push({ dir: 'in', a: A['in'] });
    if (A.out) anims.push({ dir: 'out', a: A.out });
    // piece geometry (prefix widths keep the font's own shaping / kerning)
    var pieces = [], word = -1, inW = false, ci = -1, px = [], pw = [], i, pre;
    for (i = 0; i < full.length; i++) {
      pre = full.slice(0, i).join(''); px[i] = ctx.measureText(pre).width + (trkPx && !isComplex(el.t) ? trkPx * i : 0);
      pw[i] = ctx.measureText(pre + full[i]).width + (trkPx && !isComplex(el.t) ? trkPx * i : 0) - px[i];
      var sp = /^\s+$/.test(full[i]);
      if (!sp && !inW) word++;
      inW = !sp; if (!sp) ci++;
      pieces.push({ s: full[i], x: x0 + px[i], w: pw[i], sp: sp, wi: sp ? -1 : word, ci: sp ? -1 : ci });
    }
    var nChars = ci + 1, nWords = word + 1;
    // extent of each unit (for the pivot) per animation
    anims.forEach(function (an) {
      var u = TextAnims.unitOf(an.a.id), ext = {};
      pieces.forEach(function (p) { if (p.sp) return; var k = u === 3 ? p.wi : (u === 4 ? 0 : p.ci); var e = ext[k] || (ext[k] = { a: 1e9, b: -1e9 }); e.a = Math.min(e.a, p.x); e.b = Math.max(e.b, p.x + p.w); });
      an.u = u; an.ext = ext; an.N = u === 3 ? Math.max(1, nWords) : (u === 4 ? 1 : Math.max(1, nChars));
    });
    var shown = cl.length;                          // the typed-on count (st.chars)
    var midY = -size * 0.36;
    pieces.forEach(function (p, idx) {
      if (p.sp || idx >= shown) return;
      ctx.save();
      var op = 1, blur = 0;
      anims.forEach(function (an) {
        var k = an.u === 3 ? p.wi : (an.u === 4 ? 0 : p.ci), e = an.ext[k], cx = (e.a + e.b) / 2;
        var c = TextAnims.compute(an.a.id, an.dir, an.a.p, an.a.time, k, an.N);
        ctx.translate(c.dx * size, c.dy * size);
        ctx.translate(cx, midY); if (c.rot) ctx.rotate(c.rot * Math.PI / 180); if (c.sc !== 1) ctx.scale(c.sc, c.sc); ctx.translate(-cx, -midY);
        op *= c.op; blur += c.blur * size;
      });
      if (op <= 0.003) { ctx.restore(); return; }
      ctx.globalAlpha *= clamp(op, 0, 1);
      if (blur > 0.4) { try { ctx.filter = 'blur(' + (blur * scale * 0.5).toFixed(1) + 'px)'; } catch (eF) {} }
      paintText(ctx, el, p.s, p.x, 0, 0, scale, (el.hl && st.hlOn) ? el.hl : null);
      ctx.restore();
    });
  }

  // glow, shadow, outline and fill of one run of text at (x, y) — the same for a whole text and for one animated piece
  function paintText(ctx, el, str, x, y, trkPx, scale, fillOv) {
    var size = el.size;
    var fill = fillOv || el.color;
    if (el.grad && !fillOv) { var g = el.cx ? ctx.createLinearGradient(0, -size * el.topK * 0.9, 0, size * el.botK * 0.35) : ctx.createLinearGradient(0, -size * CAP, 0, 0); g.addColorStop(0, el.grad[0]); g.addColorStop(1, el.grad[1]); fill = g; }
    if (el.glow && el.glow.intensity > 0) {
      var gl = el.glow, a = gl.intensity / 100;
      ctx.save();
      ctx.shadowColor = gl.color; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
      [1, 0.4].forEach(function (m) { ctx.shadowBlur = gl.radius * size * m * scale * 1.6; ctx.globalAlpha *= Math.min(1, a * 1.2); ctx.fillStyle = gl.color; fillTracked(ctx, str, x, y, trkPx); });
      ctx.restore();
    }
    if (el.shadow && el.shadow.opacity > 0) {
      var sh = el.shadow;
      ctx.save();
      ctx.shadowColor = hexA(sh.color, sh.opacity / 100); ctx.shadowBlur = sh.blur * size * scale; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = sh.dist * size * scale;
      ctx.fillStyle = 'rgba(0,0,0,0.01)'; fillTracked(ctx, str, x, y, trkPx);
      ctx.restore();
    }
    if (el.stroke) {
      ctx.save(); ctx.lineJoin = 'round'; ctx.miterLimit = 2; ctx.lineWidth = el.stroke.w * size; ctx.strokeStyle = el.stroke.color;
      fillTracked(ctx, str, x, y, trkPx, true); ctx.restore();
    }
    ctx.fillStyle = fill;
    fillTracked(ctx, str, x, y, trkPx);
  }

  function hexA(hex, a) {
    hex = hex6(hex);
    return 'rgba(' + parseInt(hex.substr(1, 2), 16) + ',' + parseInt(hex.substr(3, 2), 16) + ',' + parseInt(hex.substr(5, 2), 16) + ',' + a + ')';
  }

  // Part id of an element: role name for text, shape id for shapes.
  function partOf(el) { return el.k === 'text' ? el.role : 'shape:' + el.id; }

  // Does this element belong to a part id? 'base' | 'key' | 'alt' | 'shape:<id>' | 'word:<index>'.
  function hasPart(el, part) {
    var m = /^word:(\d+)$/.exec(part);
    if (m) { var i = parseInt(m[1], 10); return el.k === 'text' && el.wi <= i && i < el.wi + (el.wn || 1); }
    return partOf(el) === part;
  }

  function elBox(el) {
    if (el.k === 'text') return { x0: el.x - el.w / 2, x1: el.x + el.w / 2, y0: el.y - el.size * (el.cx ? el.topK : 0.8), y1: el.y + el.size * (el.cx ? el.botK : DESC) };
    if (el.k === 'line') return { x0: el.x - el.w / 2, x1: el.x + el.w / 2, y0: el.y - el.thick, y1: el.y + el.thick };
    return { x0: el.x - el.w / 2, x1: el.x + el.w / 2, y0: el.y - el.h / 2, y1: el.y + el.h / 2 };
  }

  // The visual box for one word inside a shared text run. Using the same text
  // measurer as layout keeps hit targets and selection handles aligned with
  // rendered glyphs (including tracking and custom fonts).
  function wordBox(el, index) {
    if (!el || el.k !== 'text' || index < el.wi || index >= el.wi + (el.wn || 1)) return null;
    var base = elBox(el), local = index - el.wi, words = String(el.t || '').split(/\s+/);
    if (words.length <= 1 || words.length !== (el.wn || 1)) return base;
    var before = local ? words.slice(0, local).join(' ') + ' ' : '';
    var through = words.slice(0, local + 1).join(' ');
    var left = el.x - el.w / 2;
    var x0 = left + measureText(before, el, el.size, el.trk);
    var x1 = left + measureText(through, el, el.size, el.trk);
    if (!isFinite(x0) || !isFinite(x1) || x1 <= x0) {
      var widths = words.map(function (w) { return Math.max(1, measureText(w, el, el.size, el.trk)); });
      var total = widths.reduce(function (a, b) { return a + b; }, 0) + Math.max(0, words.length - 1) * Math.max(0, measureText(' ', el, el.size, el.trk));
      var unit = total > 0 ? el.w / total : 1, gap = Math.max(0, measureText(' ', el, el.size, el.trk)) * unit;
      x0 = left; for (var i = 0; i < local; i++) x0 += widths[i] * unit + gap;
      x1 = x0 + widths[local] * unit;
    }
    return { x0: Math.max(base.x0, x0), x1: Math.min(base.x1, x1), y0: base.y0, y1: base.y1 };
  }

  // One entry per word, even when several words share a single layout element.
  function wordBoxes(scene) {
    var out = [];
    if (!scene || !scene.els) return out;
    scene.els.forEach(function (el) {
      if (el.k !== 'text') return;
      for (var i = el.wi; i < el.wi + (el.wn || 1); i++) {
        var b = wordBox(el, i);
        if (b) out.push({ index: i, x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 });
      }
    });
    return out;
  }

  function drawSelectionBox(ctx, b, scale) {
    var pad = 4 / scale, x0 = b.x0 - pad, y0 = b.y0 - pad;
    var w = b.x1 - b.x0 + pad * 2, h = b.y1 - b.y0 + pad * 2;
    ctx.strokeRect(x0, y0, w, h);
    // Eight compact handles make a word-sized selection unmistakable.
    var hs = 6 / scale, hh = hs / 2;
    var pts = [[x0,y0],[x0+w/2,y0],[x0+w,y0],[x0,y0+h/2],[x0+w,y0+h/2],[x0,y0+h],[x0+w/2,y0+h],[x0+w,y0+h]];
    ctx.setLineDash([]); ctx.fillStyle = '#2DD4FF';
    pts.forEach(function (pt) { ctx.fillRect(pt[0]-hh, pt[1]-hh, hs, hs); });
    ctx.setLineDash([6 / scale, 4 / scale]);
  }

  function outlineSelection(ctx, scene, part, scale) {
    var parts = Array.isArray(part) ? part : [part];
    ctx.save(); ctx.strokeStyle = '#2DD4FF'; ctx.lineWidth = 2 / scale; ctx.setLineDash([6 / scale, 4 / scale]);
    scene.els.forEach(function (el) {
      var drew = false;
      parts.forEach(function (pt) {
        if (typeof pt !== 'string') return;
        var m = /^word:(\d+)$/.exec(pt);
        if (m && el.k === 'text') {
          var b = wordBox(el, parseInt(m[1], 10));
          if (b) { drawSelectionBox(ctx, b, scale); drew = true; }
        }
      });
      if (!drew && parts.some(function (pt) { return pt && pt.indexOf('word:') !== 0 && hasPart(el, pt); })) drawSelectionBox(ctx, elBox(el), scale);
    });
    ctx.restore();
  }

  function drawGuides(ctx, scene, scale) {
    var W = scene.W, H = scene.H;
    ctx.save(); ctx.lineWidth = 1 / scale; ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.setLineDash([8 / scale, 8 / scale]);
    ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.strokeRect(W * 0.05, H * 0.05, W * 0.9, H * 0.9);
    ctx.restore();
  }

  // Topmost element under a point (comp px), for click-to-select.
  function hit(scene, x, y) {
    for (var i = scene.els.length - 1; i >= 0; i--) {
      var el = scene.els[i], b = elBox(el), pad = el.k === 'line' ? 12 : 4;
      if (x >= b.x0 - pad && x <= b.x1 + pad && y >= b.y0 - pad && y <= b.y1 + pad) return el;
    }
    return null;
  }

  return {
    SCHEMA: SCHEMA, ANIM_TYPES: ANIM_TYPES, CAP: CAP,
    parse: parse, normalize: normalize, resolve: resolve, applyOptions: applyOptions,
    buildScene: buildScene, revealTimes: revealTimes, animAt: animAt, draw: draw, hit: hit, partOf: partOf, hasPart: hasPart, measure: measureText, wordBoxes: wordBoxes,
    setMeasure: setMeasure, setBangla: setBangla, isComplex: isComplex, clusters: clusters, setFontResolver: setFontResolver, cssFont: cssFont, trackedWidth: trackedWidth,
    splitPoint: splitPoint, clone: clone, merge: merge, applyOverrides: applyOverrides, tokenise: tokenise, assignRoles: assignRoles, isRoleName: isRoleName
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = StyleEngine;
