/**
 * style-review.js — see the finished captions before they go in the comp.
 * ─────────────────────────────────────────────────────────────────────────
 * Opens after captions are generated (for My styles). Shows every caption in the
 * chosen style on a black canvas, exactly as it will be placed:
 *
 *   scrub / play     the slider and ▶ walk through all captions in time
 *   word tools       tap a word → send it (and what's before it) to the previous
 *                    caption, or it (and what follows) to the next; split here;
 *                    line break; key word on/off; edit; delete.  Undo = Ctrl/⌘+Z
 *   Top/Center/Bottom  three icons — where the caption block sits in the comp
 *   Size + drag      resize the blocks; dragging the preview moves THIS caption (its shapes follow)
 *                    or all captions together (Move: All captions)
 *   Click an element select a word or shape on the preview → change its style (from the preset's
 *                    styles), colour or gradient, size; stack variants per caption
 *   Shift + click    words: select a range (own caption / one line / own line); captions list: merge
 *   Add to comp      builds exactly this
 */
'use strict';

/* The options the engine needs, from the panel's current choices — used by the
   review canvas AND the placement payload so both always agree. */
/* Text animations (letter / word / line motion, After Effects). state.fx.ta = the panel's switches:
   { in: { on, id }, out: { on, id }, to: 'all' | 'key' | 'base', seed } — id is an animation or 'random' (a mix). */
var CK_TA_DEFAULT = { 'in': { on: false, id: 'random' }, out: { on: false, id: 'random' }, to: 'all', seed: 1, ov: { on: false, sec: 0.2 } };
function ckTa() {
  var t = state.fx && state.fx.ta;
  if (!t || typeof t !== 'object') { t = JSON.parse(JSON.stringify(CK_TA_DEFAULT)); if (state.fx) state.fx.ta = t; }
  ['in', 'out'].forEach(function (d) { if (!t[d] || typeof t[d] !== 'object') t[d] = { on: false, id: 'random' }; });
  if (t.to !== 'key' && t.to !== 'base') t.to = 'all';
  if (!(t.seed >= 1)) t.seed = 1;
  if (!t.ov || typeof t.ov !== 'object') t.ov = { on: false, sec: 0.2 };
  t.ov.on = t.ov.on === true; t.ov.sec = Math.max(0, Math.min(0.8, +t.ov.sec || 0));
  return t;
}
function ckTaOpts(forceAE) {
  if (typeof TextAnims === 'undefined') return undefined;
  var t = ckTa(), ae = forceAE === true || state.appType === 'AEFT';
  function ok(d) { return t[d].id === 'random' || TextAnims.has(t[d].id) ? t[d].id : 'random'; }
  return { 'in': { on: ae && t['in'].on === true, id: ok('in') }, out: { on: ae && t.out.on === true, id: ok('out') }, to: t.to, seed: t.seed, ov: { on: ae && t.ov.on === true, sec: t.ov.sec },
           pool: { 'in': TextAnims.pool('in'), out: TextAnims.pool('out') } };
}
// "Match layer timing" (After Effects): every layer of a caption gets the same in point. With the words' own motion off,
// the whole caption therefore cuts in together; with it on each word still waits for its turn.
function ckSyncRev(rev) {
  var fx = state.fx || {}, o = ckSceneOpts();
  if (fx.sync === true && o.anim === false && rev && rev.length) return rev.map(function () { return rev[0]; });
  return rev;
}
function ckSceneOpts(entry, forceAE) {
  var so = (state.style && state.style.specOpts) || { anim: true, fade: true, options: {} };
  // a caption that uses another saved style brings that style's own option switches
  var scale = so.blockScale || 1, fontOv = so.fontOv || null;
  if (entry && typeof StyleUI !== 'undefined' && StyleUI.optsFor) { so = StyleUI.optsFor(entry); so.blockScale = scale; if (!(entry.id && state.style && entry.id === state.style.specId)) fontOv = null; }
  var off = (state.style && state.style.specOffset) || { x: 0, y: 0 };
  var fx = state.fx || {};
  return { posY: state.style.position || 'bottom', options: so.options,
           anim: so.anim !== false && fx.anim !== false, fade: so.fade !== false && fx.fade !== false, draw: fx.draw !== false,
           dx: off.x || 0, dy: off.y || 0, blockScale: so.blockScale || 1, fontOv: fontOv, split: fx.split === true, ta: ckTaOpts(forceAE) };
}
/* The style the captions are drawn with in Review. A saved style: its spec. A built-in preset (Karaoke, Word Appear, a
   look …) has no spec — Review then draws those groups with a plain stand-in made from the Customize settings (font,
   size, colours, outline, case); groups given a saved style or another look through Mix show their own. */
var _ckPlainCache = { key: '', spec: null };
// How each built-in preset looks, as a spec the Review canvas can draw (what After Effects builds for it):
// the type, colours, outline, case and tracking come from the Customize settings; the rest is the preset's own look.
var CK_BUILTIN_LOOK = {
  // how a preset moves — taken from what the host builds (host/index.jsx › _applyCaptionAnimation):
  //   reveal: words come in as they are spoken, the whole caption fades out at the end (0.16 s)
  //   whole:  the caption comes in as one (a fade / pop), then goes out the same way
  //   cut:    appears and disappears with the layer, no fades
  swiss:      { cut: 1 },                                                    // One Word: a hard static cut
  museum:     { reveal: { type: 'cut', dur: 0 }, lines: 3 },                 // Word Stack: words cut in as said, 2–3 lines
  scribble:   { reveal: { type: 'cut', dur: 0 }, lines: 2 },                 // Wiggle Write: words cut in (the letters also wiggle in After Effects)
  safezone:   { cut: 1, twoLine: { mid: 'half', aScale: 'look' } },          // Chalk Lines: a small lead-in over a big payoff, cut in whole
  rise:       { reveal: { type: 'rise', dur: 0.3 }, lines: 2 },              // Blur Rise: words float up out of a blur
  wordappear: { reveal: { type: 'cut', dur: 0 } },
  word:       { reveal: { type: 'rise', dur: 0.16 } },                       // Slide Up
  wordfade:   { reveal: { type: 'fade', dur: 0.2 } },
  karaoke:    { whole: { type: 'fade', dur: 0.2 }, hl: 1 },                  // the whole line, the spoken word lit
  hormozi:    { caps: 1, reveal: { type: 'pop', dur: 0.09, ease: 'back' }, hl: 1 },
  gaming:     { caps: 1, thick: 1, reveal: { type: 'pop', dur: 0.085, ease: 'back' } },
  boxed:      { whole: { type: 'fade', dur: 0.2 }, box: 1 },                 // With Background: black 78% rounded backing
  emphasis:   { whole: { type: 'fade', dur: 0.2 }, twoLine: { mid: 0.4, aScale: 0.55, bScale: 1.05 } },
  fontpair:   { whole: { type: 'fade', dur: 0.2 }, twoLine: { mid: 0.4, aScale: 0.55, bScale: 1.0, pair: 1 } },
  minimal:    { caps: 1, cut: 1, sizeMul: 0.6, track: 120 },
  type:       { whole: { type: 'type', dur: 0.9 } },                         // Typewriter
  bounce:     { whole: { type: 'pop', dur: 0.34, ease: 'back' } },
  none:       { cut: 1 }                                                     // Static
};
// Two-line looks (Emphasis, Font Pair, Chalk Lines): the first words are a small lead-in line, the rest the big payoff.
function ckTwoLineModes(cfg, aRole, bRole) {
  var modes = {};
  for (var n = (cfg.mid === 'half' ? 2 : 3); n <= 7; n++) {
    var mid = cfg.mid === 'half' ? Math.ceil(n / 2) : Math.max(1, Math.min(n - 1, Math.floor(n * cfg.mid))), wf = {};
    for (var i = 0; i < n; i++) wf[String(i)] = { role: i < mid ? aRole : bRole };
    modes[String(n)] = { wordFx: wf, layout: { arrange: 'stack', align: 'center' } };
  }
  return modes;
}
function ckMainSpec() {
  var st = state.style || {};
  if (st.animation === 'spec' && st.spec) return st.spec;
  // Premiere's layered renderer uses the exact starter-style scene for the five design looks.
  // The same samples seed My styles, so this keeps fonts, gradients, glows and shapes in sync.
  var designNames = { labelbox: 'Label Box', scriptacc: 'Script Accent', glowemph: 'Glow Emphasis', poster: 'Poster Stack', giant: 'Giant Word' };
  var designName = designNames[st.animation];
  if (designName && typeof StyleSamples !== 'undefined' && typeof StyleEngine !== 'undefined') {
    for (var si = 0; si < StyleSamples.length; si++) {
      if (StyleSamples[si].name === designName) {
        var normalizedDesign = StyleEngine.normalize(StyleEngine.clone(StyleSamples[si]));
        if (normalizedDesign && normalizedDesign.ok) return normalizedDesign.spec;
      }
    }
  }
  var W = state.seqWidth || 1080, H = state.seqHeight || 1920;
  var key = [st.animation, st.font, st.fontSize, st.textColor, st.highlightColor, st.strokeOn, st.strokeWeight, st.strokeColor, st.textCase, st.tracking, st.lines, st.line1Font, st.line1Scale, st.pairFont, st.pairColor, W, H].join('|');
  if (_ckPlainCache.key === key && _ckPlainCache.spec) return _ckPlainCache.spec;
  var lk = CK_BUILTIN_LOOK[st.animation] || { cut: 1 };
  // size: the chosen px size is defined against a 1080 short edge (as in the host); the engine sizes by % of the width
  var size = Math.max(2.2, Math.min(16, (st.fontSize || 60) * 100 * Math.min(W, H) / (1080 * W))) * (lk.sizeMul || 1);
  var cs = lk.caps ? 'upper' : (st.textCase === 'upper' || st.textCase === 'lower' ? st.textCase : 'none');
  var base = { font: st.font || 'Arial-BoldMT', fallback: 'Arial-BoldMT', size: size, color: st.textColor || '#FFFFFF', 'case': cs, tracking: lk.track != null ? lk.track : (parseFloat(st.tracking) || 0) };
  if (st.strokeOn || lk.thick) base.stroke = { w: (st.strokeWeight === 'bold' || lk.thick) ? 0.14 : 0.07, color: st.strokeColor || '#000000' };
  var roles = { base: base }, keyR = JSON.parse(JSON.stringify(base)); keyR.color = st.highlightColor || '#FFE000'; roles.key = keyR;
  var tl = lk.twoLine, modes = null, lines = parseInt(st.lines, 10) || lk.lines || 0;
  if (tl) {
    // the lead-in line (alt) is smaller; Chalk Lines uses its own sketch face for it, Font Pair its pair font and colour
    var alt = JSON.parse(JSON.stringify(base));
    alt.size = size * (tl.aScale === 'look' ? (parseFloat(st.line1Scale) || 0.62) : tl.aScale);
    if (tl.aScale === 'look' && st.line1Font) alt.font = st.line1Font;
    if (tl.pair) { alt.font = st.pairFont || 'Georgia-Italic'; alt.fallback = 'Georgia-Italic'; alt.color = st.pairColor || base.color; alt['case'] = 'none'; }
    roles.alt = alt;
    if (tl.bScale) base.size = size * tl.bScale;
    modes = ckTwoLineModes(tl, 'alt', 'base');
  }
  var reveal = lk.reveal, whole = lk.whole, by = 'word', inA;
  if (reveal) inA = Object.assign({ type: 'pop', dur: 0.12 }, reveal);
  else if (whole) { inA = Object.assign({ type: 'fade', dur: 0.2 }, whole); by = 'caption'; }
  else { inA = { type: 'cut', dur: 0 }; by = 'caption'; }
  var outA = (lk.cut) ? { type: 'cut' } : { type: 'fade', dur: 0.16 };
  var spec = { schema: 'capkit-style/1', name: 'Built-in look', roles: roles, keys: { count: 0 },
    layout: { arrange: 'row', width: 0.86, wrap: lines === 2 ? 'half' : (lines === 3 ? 3 : 8), gap: 0.28, lineGap: 0.12 },
    anim: { 'in': inA, out: outA, by: by, hl: !!lk.hl }, grouping: { words: 4 } };
  if (modes) spec.modes = modes;
  if (lk.box) spec.shapes = [{ id: 'box', type: 'rect', target: 'all', color: '#000000', opacity: 78, padX: 0.55, padY: 0.3, round: 0.22, behind: true }];
  var r = StyleEngine.normalize(spec);
  _ckPlainCache = { key: key, spec: r.ok ? r.spec : null };
  if (!r.ok && typeof console !== 'undefined') console.warn('[Review] built-in look spec', r.errors);
  return _ckPlainCache.spec;
}
function ckMainName() {
  var st = state.style || {};
  if (st.animation === 'spec' && st.spec) return st.spec.name;
  try { var a = (typeof ANIMS !== 'undefined' ? ANIMS : []).concat(typeof PPRO_ANIMS !== 'undefined' ? PPRO_ANIMS : []).filter(function (x) { return x.id === st.animation; })[0]; if (a) return a.name || a.label || st.animation; } catch (e) {}
  return st.animation || 'Built-in';
}
// The saved style a caption uses (Review › Mix styles), or null = the main style.
function ckStyleEntry(c) {
  if (!c || !c.styleId || typeof StyleUI === 'undefined') return null;
  var en = StyleUI.byId(c.styleId);
  return (en && en.ok && en.id !== state.style.specId) ? en : null;
}
// The spec a caption is drawn with. A style mixed in from another preset takes the MAIN style's scale, so mixed groups
// are the same size as everything around them.
function ckSpecOf(c) {
  var en = ckStyleEntry(c);
  var ms = ckMainSpec();
  if (!en) return ms;
  var sp = Object.assign({}, en.spec);
  sp.scale = (ms && ms.scale) || 1;
  sp.pos = (ms && ms.pos) || { x: 0, y: 0 };      // and the same place on screen
  return sp;
}
// One caption → its scene, using ITS style. forPlace = resolve animation presets to real file paths.
function ckBuildScene(c, W, H, forPlace, forceAE) {
  var en = ckStyleEntry(c), spec = ckSpecOf(c), id = en ? en.id : state.style.specId;
  var sc = StyleEngine.buildScene(spec, ckCapForScene(c), W, H, ckSceneOpts(en, forceAE));
  if (forPlace && sc && sc.els && typeof TextAnims !== 'undefined') {
    // the definitions of the text animations this caption uses (After Effects builds them from these)
    var defs = {};
    sc.els.forEach(function (e) {
      if (!e.ta) return;
      if (e.ta['in'] && !defs['in:' + e.ta['in']]) { var pi = TextAnims.payload(e.ta['in'], 'in'); if (pi) defs['in:' + e.ta['in']] = pi; }
      if (e.ta.out && !defs['out:' + e.ta.out]) { var po = TextAnims.payload(e.ta.out, 'out'); if (po) defs['out:' + e.ta.out] = po; }
    });
    if (Object.keys(defs).length) sc.taDefs = defs;
  }
  if (forPlace && sc && sc.els) {
    sc.els.forEach(function (e) {
      if (!e.ffx) return;
      var abs = (typeof StyleLib !== 'undefined') ? StyleLib.ffxAbs(id, e.ffx) : '';
      if (abs) e.ffx = abs; else delete e.ffx;
    });
  }
  return sc;
}
function ckCapForScene(c) {
  var cap = { text: c.text, words: c.words, br: c.br || [], emph: c.emph };
  if (c.ov) cap.ov = c.ov;                      // this caption's own edits (Review panel)
  if (!c.emphUser || !c.emph || !c.emph.length) cap.emph = EmphasisWords.pick(c.text);
  return cap;
}

var CapReview = (function () {

  var rv = null, root = null, cv, ctx, els = {}, resizeBound = false;

  // Keep one resize handler for the lifetime of the Review panel. The previous
  // anonymous handler was added again every time Review opened and could leave
  // several stale callbacks targeting the next panel instance.
  function handleResize() {
    if (!rv || !cv) return;
    try { sizeCanvas(); refreshAll(); }
    catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[Review] resize failed', e); }
  }

  function isSpec() { return state.style && state.style.animation === 'spec' && state.style.spec; }
  // Words can be styled one by one only where the group is drawn by a saved style (the main one, or one mixed in)
  function capEditable(c) { return !!c && !c.styleAnim && (isSpec() || !!ckStyleEntry(c)); }
  function caps() { return state.captions || []; }
  function totalEnd() { var c = caps(); return c.length ? c[c.length - 1].endTime : 0; }
  function dpr() { return Math.min(2, window.devicePixelRatio || 1); }

  function syncButton() {
    var b = document.getElementById('btnReview');
    if (!b) return;
    b.hidden = !(state.style && state.hasGenerated && caps().length);
  }

  // ── open / close ──
  function open() {
    if (!state.style || !caps().length) {
      if (typeof showToast === 'function') showToast('info', 'No captions to review', 'Generate captions first, then open Review & place.');
      return;
    }
    // open() is also the first call site for close(). close() must therefore be
    // safe when no Review instance exists yet (rv === null).
    close();
    var W = (state.seqWidth && state.appType === 'AEFT') ? state.seqWidth : 1080, H = (state.seqHeight && state.appType === 'AEFT') ? state.seqHeight : 1920;
    rv = { i: 0, sel: -1, range: null, moveSet: [], shape: null, msel: null, T: caps()[0].startTime, playing: false, undo: [], redo: [], W: W, H: H, drag: null, marquee: null, editing: -1,
           layoutEdit: false, unit: 'word', moveAll: (function () { try { return localStorage.getItem('ck_rv_move') === 'all'; } catch (e) { return false; } })() };
    try {
      keysInterest(true);
      build(); sizeCanvas(); goTo(0); refreshAll();
      document.addEventListener('keydown', onKey, true);
      if (!resizeBound) { window.addEventListener('resize', handleResize); resizeBound = true; }
    } catch (e) {
      // Do not leave a half-mounted overlay or key-event capture behind if a
      // host-specific canvas/API issue prevents the editor from initializing.
      if (typeof console !== 'undefined' && console.error) console.error('[Review] could not open', e);
      close();
      try { if (typeof showToast === 'function') showToast('error', 'Review Captions could not open', (e && e.message) ? e.message : String(e)); } catch (toastError) {}
    }
  }
  // After Effects keeps Ctrl/Cmd+Z unless the panel asks for it
  function keysInterest(on) {
    try {
      if (typeof csInterface === 'undefined' || !csInterface.registerKeyEventsInterest) return;
      var k = [];
      if (on) [90, 89].forEach(function (c) { k.push({ keyCode: c, ctrlKey: true }); k.push({ keyCode: c, metaKey: true }); k.push({ keyCode: c, ctrlKey: true, shiftKey: true }); k.push({ keyCode: c, metaKey: true, shiftKey: true }); });
      csInterface.registerKeyEventsInterest(JSON.stringify(k));
    } catch (e) {}
  }
  function close() {
    try { if (els.fontsClose) els.fontsClose(); } catch (e) {}
    // close() is intentionally idempotent: the first open calls it to clear any
    // stale UI, but on that first run rv is null. Guard every instance cleanup.
    if (rv) endLiveEdit();
    stop(); closeCtx();
    if (resizeBound) { window.removeEventListener('resize', handleResize); resizeBound = false; }
    // Stack menus/previews are viewport-level portals so dialog clipping cannot hide them.
    // Remove those portals with the dialog to avoid stale hidden nodes after repeated opens.
    document.querySelectorAll('.rv-stack-menu,.rv-stack-hover').forEach(function (node) { node.remove(); });
    if (root && root.parentNode) root.parentNode.removeChild(root);
    root = null; rv = null; cv = null; ctx = null; els = {};
    keysInterest(false);
    document.removeEventListener('keydown', onKey, true);
  }

  // ── geometry / drawing ──
  function sizeCanvas() {
    var host = cv.parentNode, avail = Math.max(200, host.clientWidth || 340), maxH = Math.max(170, Math.min(300, Math.round((window.innerHeight || 700) * 0.36)));
    var cw = Math.min(avail, maxH * rv.W / rv.H), ch = cw * rv.H / rv.W, d = dpr();
    cv.style.width = Math.round(cw) + 'px'; cv.style.height = Math.round(ch) + 'px';
    cv.width = Math.round(cw * d); cv.height = Math.round(ch * d); rv.scale = cv.width / rv.W;
  }
  function curCap() { return caps()[rv.i]; }
  function buildScene() {
    var c = curCap(); if (!c) { rv.sc = null; return; }
    var cap = ckCapForScene(c);
    rv.sc = ckBuildScene(c, rv.W, rv.H, false);
    rv.rev = ckSyncRev(StyleEngine.revealTimes(cap, rv.sc.n, c.startTime, c.endTime));
  }
  function holdTime() {
    var c = curCap(); if (!c || !rv.rev) return 0;
    return Math.max(c.startTime, Math.min(c.endTime - 0.15, rv.rev[rv.rev.length - 1] + 0.5));
  }
  // Styling a caption must not send the preview to a different frame. Keep the
  // frame the user was inspecting and only clamp it if the caption's duration changed.
  function rebuildPreviewAtCurrentTime() {
    var c = curCap(), at = rv.T;
    buildScene();
    if (c) rv.T = Math.max(c.startTime, Math.min(c.endTime, at));
    if (els.scrub) els.scrub.value = rv.T;
    if (els.time) els.time.textContent = fmt(rv.T);
    paint();
    if (els.fontsRefresh) els.fontsRefresh();
  }
  // Save the current row membership before a per-word size/role change. The
  // row engine then shrinks an over-wide row instead of unexpectedly moving
  // neighbouring words to another line.
  function lockReviewLineBreaks(c) {
    if (!c || !rv.sc) return;
    var o = ovOf(c);
    if (o._hcAutoBreaks) return;
    var rows = [], n = rv.sc.n;
    rv.sc.els.forEach(function (el) {
      if (el.k !== 'text' || el.rowId == null) return;
      for (var i = el.wi; i < el.wi + (el.wn || 1); i++) rows[i] = String(el.rowId);
    });
    for (var q = 0; q < n; q++) if (rows[q] == null) return;
    var prior = {};
    for (var k = 0; k < n; k++) {
      var current = (c.ov.words && c.ov.words[k]) || {};
      prior[k] = { has: current.breakBefore === true || current.breakBefore === false, value: current.breakBefore };
      var w = (o.words = o.words || {})[k] = (o.words && o.words[k]) || {};
      w.breakBefore = k > 0 && rows[k] !== rows[k - 1];
    }
    o._hcAutoBreaks = prior;
  }
  function unlockReviewLineBreaks(c) {
    if (!c || !c.ov || !c.ov._hcAutoBreaks) return;
    var o = c.ov, prior = o._hcAutoBreaks;
    Object.keys(prior).forEach(function (k) {
      var w = o.words && o.words[k];
      if (!w) return;
      if (prior[k].has) w.breakBefore = prior[k].value;
      else delete w.breakBefore;
    });
    delete o._hcAutoBreaks;
    tidy(c);
  }
  function paint() {
    if (!cv || !rv) return;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, cv.width, cv.height);
    var c = curCap();
    if (!c || !rv.sc) return;
    if (rv.T < c.startTime || rv.T > c.endTime) { if (rv.guides) StyleEngine.draw(ctx, { W: rv.W, H: rv.H, els: [] }, 0, { rev: [0], tOut: 1 }, rv.scale, { guides: true }); return; }
    var selPart = rv.shape ? 'shape:' + rv.shape : (rv.sel >= 0 ? 'word:' + rv.sel : null);
    if (!rv.shape && (rv.range || (rv.moveSet && rv.moveSet.length))) {          // several words picked: outline every one
      var pk = {}; if (rv.sel >= 0) pk[rv.sel] = 1;
      if (rv.range) for (var q = rv.range[0]; q <= rv.range[1]; q++) pk[q] = 1;
      (rv.moveSet || []).forEach(function (m) { pk[m] = 1; });
      selPart = Object.keys(pk).map(function (k) { return 'word:' + k; });
    }
    StyleEngine.draw(ctx, rv.sc, rv.T, { rev: rv.rev, tOut: c.endTime }, rv.scale, { guides: rv.guides, selected: selPart });
    if (rv.marquee) {
      var mx = Math.min(rv.marquee.x0, rv.marquee.x1), my = Math.min(rv.marquee.y0, rv.marquee.y1);
      var mw = Math.abs(rv.marquee.x1 - rv.marquee.x0), mh = Math.abs(rv.marquee.y1 - rv.marquee.y0);
      // StyleEngine.draw() saves/restores its scale. Marquee geometry is in comp
      // coordinates, so it must be drawn under the same canvas scale as the scene.
      ctx.save(); ctx.scale(rv.scale, rv.scale); ctx.fillStyle = 'rgba(45,212,255,0.12)'; ctx.strokeStyle = '#2DD4FF'; ctx.lineWidth = 1.5 / rv.scale;
      ctx.setLineDash([5 / rv.scale, 4 / rv.scale]); ctx.fillRect(mx, my, mw, mh); ctx.strokeRect(mx, my, mw, mh); ctx.restore();
    }
  }

  // ── navigation ──
  function goTo(i, keepT) {
    var n = caps().length; i = Math.max(0, Math.min(n - 1, i));
    var changed = i !== rv.i || !rv.sc;
    rv.i = i; if (changed) { rv.sel = -1; rv.range = null; rv.shape = null; } rv.editing = -1;
    buildScene();
    if (!keepT) rv.T = holdTime();
    updateTransport(); renderChips(); paint();
  }
  function indexAt(T) {
    var c = caps(), lo = 0;
    for (var i = 0; i < c.length; i++) { if (c[i].startTime <= T) lo = i; else break; }
    return lo;
  }
  function stop() { if (rv) { rv.playing = false; if (rv.raf) cancelAnimationFrame(rv.raf); rv.raf = 0; } if (els.play) ckMarkup(els.play, CK_IC.play); }
  function play() {
    if (rv.playing) { stop(); return; }
    var c = curCap(); rv.playing = true; ckMarkup(els.play, CK_IC.pause);
    var startIdx = rv.i;
    var t0 = performance.now(), from = (rv.T >= c.endTime - 0.1 || rv.T < c.startTime) ? c.startTime : Math.max(c.startTime, rv.T - 0.001);
    if (rv.T >= c.endTime - 0.3) from = c.startTime;
    (function f() {
      if (!rv || !rv.playing) return;
      var T = from + (performance.now() - t0) / 1000;
      if (T >= totalEnd()) { stop(); goTo(caps().length - 1); return; }
      var idx = indexAt(T);
      if (idx !== rv.i && !(rv.i === startIdx && T < caps()[startIdx].startTime)) { rv.i = idx; rv.sel = -1; buildScene(); renderChips(); updateCounter(); }
      rv.T = T; els.scrub.value = Math.max(0, T); els.time.textContent = fmt(T); paint();
      rv.raf = requestAnimationFrame(f);
    })();
  }
  function fmt(t) { var m = Math.floor(t / 60), s = (t % 60).toFixed(1); return m + ':' + (s < 10 ? '0' : '') + s; }
  function updateCounter() { var c0 = curCap(); els.count.textContent = 'Caption ' + (rv.i + 1) + ' of ' + caps().length + ((c0 && (c0.styleId || c0.styleAnim)) ? '  ·  ' + mixLabel(c0) : ''); }
  function updateTransport() {
    updateCounter(); els.scrub.max = totalEnd().toFixed(2); els.scrub.value = rv.T; els.time.textContent = fmt(rv.T);
    els.undo.disabled = !rv.undo.length; if (els.redo) els.redo.disabled = !rv.redo.length;
  }

  // ── edits ──
  function historyState() {
    var st = state.style || {};
    return JSON.stringify({ c: caps(), i: rv.i, fx: state.fx ? JSON.parse(JSON.stringify(state.fx)) : {}, style: {
      position: st.position || 'bottom',
      specOffset: st.specOffset ? { x: st.specOffset.x || 0, y: st.specOffset.y || 0 } : { x: 0, y: 0 },
      specOpts: st.specOpts ? JSON.parse(JSON.stringify(st.specOpts)) : { anim: true, fade: true, options: {}, blockScale: 1 }
    } });
  }
  function restoreHistory(data) {
    state.captions = data.c; state._baseCaptions = state.captions;
    if (data.fx) {
      // Keep the existing fx and ta objects alive: the open text-animation
      // controls close over state.fx.ta, so replacing the object would leave
      // those controls editing a detached copy after the first undo/redo.
      var fxTarget = state.fx || {}, oldTa = fxTarget.ta, restoredFx = JSON.parse(JSON.stringify(data.fx));
      if (oldTa && restoredFx.ta) {
        Object.keys(oldTa).forEach(function (k) { delete oldTa[k]; });
        Object.keys(restoredFx.ta).forEach(function (k) { oldTa[k] = restoredFx.ta[k]; });
        restoredFx.ta = oldTa;
      }
      Object.keys(fxTarget).forEach(function (k) { delete fxTarget[k]; });
      Object.keys(restoredFx).forEach(function (k) { fxTarget[k] = restoredFx[k]; });
      state.fx = fxTarget;
      try { localStorage.setItem('ck_fx', JSON.stringify(state.fx)); } catch (e0) {}
      try { if (typeof ckFxSync === 'function') ckFxSync(); } catch (e1) {}
      try { if (rv.fxRefresh) rv.fxRefresh(); } catch (e2) {}
      try { if (rv.taSync) rv.taSync(); } catch (e3) {}
    }
    if (data.style && state.style) {
      state.style.position = data.style.position || 'bottom';
      state.style.specOffset = data.style.specOffset ? { x: data.style.specOffset.x || 0, y: data.style.specOffset.y || 0 } : { x: 0, y: 0 };
      state.style.specOpts = data.style.specOpts ? JSON.parse(JSON.stringify(data.style.specOpts)) : { anim: true, fade: true, options: {}, blockScale: 1 };
      try { localStorage.setItem('ck_opts_' + state.style.specId, JSON.stringify(state.style.specOpts)); } catch (e) {}
      try { if (typeof _applyStyleToUI === 'function') _applyStyleToUI(); } catch (e2) {}
    }
    commit(data.i);
    var bs = (state.style && state.style.specOpts && state.style.specOpts.blockScale) || 1;
    if (els.size) els.size.value = Math.round(bs * 100);
    if (els.sizeV) els.sizeV.textContent = Math.round(bs * 100) + '%';
    if (root) root.querySelectorAll('.rv-pos button').forEach(function (b) { b.classList.toggle('on', b.dataset.p === state.style.position); });
    updateReset();
  }
  function syncHistoryButtons() {
    if (els.undo) els.undo.disabled = !rv.undo.length;
    if (els.redo) els.redo.disabled = !rv.redo.length;
  }
  function endLiveEdit() {
    // Review's first open calls close() before rv has been created. Without this
    // guard the panel throws "Cannot read properties of null (reading 'liveT')"
    // and never mounts the editor.
    if (!rv) return;
    if (rv.liveT) clearTimeout(rv.liveT);
    rv.liveT = 0; rv.live = false;
  }
  function beginLiveHistory() {
    if (!rv.live) snapshot();
    rv.live = true; clearTimeout(rv.liveT);
    rv.liveT = setTimeout(function () { rv.live = false; rv.liveT = 0; }, 900);
  }
  function snapshot() {
    var current = historyState(), last = rv.undo.length ? rv.undo[rv.undo.length - 1] : '';
    if (last !== current) rv.undo.push(current);
    if (rv.undo.length > 100) rv.undo.shift();
    rv.redo = []; syncHistoryButtons();
  }
  function undo() {
    if (!rv.undo.length) return;
    endLiveEdit();
    var current = historyState(), prev = JSON.parse(rv.undo.pop());
    if (current !== JSON.stringify(prev)) rv.redo.push(current);
    restoreHistory(prev); syncHistoryButtons();
  }
  function redo() {
    if (!rv.redo.length) return;
    endLiveEdit();
    var current = historyState(), next = JSON.parse(rv.redo.pop());
    rv.undo.push(current); if (rv.undo.length > 100) rv.undo.shift();
    restoreHistory(next); syncHistoryButtons();
  }
  function rebuildCap(c) {
    c.text = c.words.map(function (w) { return w.word; }).join(' ');
    c.startTime = Math.max(0, c.words[0].start - CAPTION_TIMING.LEAD_IN);
    c.endTime = c.words[c.words.length - 1].end + CAPTION_TIMING.TAIL_PAD;
    c.br = []; c.emph = undefined; c.emphUser = false;
    // word-by-word edits and the stack belong to the old words; the caption's own position and shape colours stay
    if (c.ov) { var k = {}; if (c.ov.dx) k.dx = c.ov.dx; if (c.ov.dy) k.dy = c.ov.dy; if (c.ov.shapes) k.shapes = c.ov.shapes; c.ov = (k.dx || k.dy || k.shapes) ? k : undefined; }
  }
  function fixTimes(i) {
    var c = caps();
    for (var k = Math.max(0, i - 1); k <= Math.min(c.length - 1, i + 1); k++) {
      var cap = c[k], nx = c[k + 1];
      if (!nx) continue;
      var gap = nx.startTime - cap.endTime;
      if (gap > 0 && gap <= CAPTION_TIMING.MAX_GAP_FILL) cap.endTime = nx.startTime;
      else if (cap.endTime > nx.startTime) cap.endTime = Math.max(cap.startTime + CAPTION_TIMING.MIN_DUR, nx.startTime);
    }
  }
  function commit(i) {
    state._baseCaptions = state.captions;
    try { if (typeof renderTranscriptWords === 'function') renderTranscriptWords(state.captions); if (typeof setTranscriptStatus === 'function') setTranscriptStatus(); } catch (e) {}
    goTo(i);
  }
  function movePrev() {
    var k = rv.sel, i = rv.i, c = caps(); if (k < 0 || i === 0) return;
    snapshot(); var cur = c[i], prev = c[i - 1], moving = cur.words.slice(0, k + 1), rest = cur.words.slice(k + 1);
    prev.words = prev.words.concat(moving); rebuildCap(prev);
    if (rest.length) { cur.words = rest; rebuildCap(cur); fixTimes(i); commit(i); } else { c.splice(i, 1); fixTimes(i - 1); commit(i - 1); }
    rv.sel = -1;
  }
  function moveNext() {
    var k = rv.sel, i = rv.i, c = caps(); if (k < 0 || i >= c.length - 1) return;
    snapshot(); var cur = c[i], nx = c[i + 1], moving = cur.words.slice(k), rest = cur.words.slice(0, k);
    nx.words = moving.concat(nx.words); rebuildCap(nx);
    if (rest.length) { cur.words = rest; rebuildCap(cur); fixTimes(i); commit(i); } else { c.splice(i, 1); fixTimes(i); commit(i); }
    rv.sel = -1;
  }
  function split() {
    var k = rv.sel, i = rv.i, c = caps(); if (k <= 0) return;
    snapshot(); var cur = c[i], n = JSON.parse(JSON.stringify(cur));
    n.words = cur.words.slice(k); cur.words = cur.words.slice(0, k); rebuildCap(cur); rebuildCap(n);
    c.splice(i + 1, 0, n); fixTimes(i); rv.sel = -1; commit(i);
  }
  function joinNext() {
    var i = rv.i, c = caps(); if (i >= c.length - 1) return;
    snapshot(); c[i].words = c[i].words.concat(c[i + 1].words); rebuildCap(c[i]); c.splice(i + 1, 1); fixTimes(i); rv.sel = -1; commit(i);
  }
  function lineBreak() {
    var k = rv.sel, c = curCap(); if (k <= 0) return;
    snapshot(); unlockReviewLineBreaks(c); c.br = c.br || [];
    var at = c.br.indexOf(k); if (at >= 0) c.br.splice(at, 1); else c.br.push(k);
    goTo(rv.i, true);
  }
  function toggleKey() {
    var k = rv.sel, c = curCap(); if (k < 0) return;
    snapshot();
    var e = (c.emphUser && c.emph) ? c.emph.slice() : EmphasisWords.pick(c.text);
    var at = e.indexOf(k); if (at >= 0) e.splice(at, 1); else { e.unshift(k); if (e.length > 2) e.pop(); }
    c.emph = e; c.emphUser = true; goTo(rv.i, true);
  }
  function delWord() {
    var k = rv.sel, i = rv.i, c = caps(); if (k < 0) return;
    snapshot(); var cur = c[i]; cur.words.splice(k, 1);
    if (!cur.words.length) { c.splice(i, 1); rv.sel = -1; commit(Math.max(0, i - 1)); return; }
    rebuildCap(cur); fixTimes(i); rv.sel = -1; commit(i);
  }
  function editWord(k, val) {
    val = String(val).trim(); var c = curCap();
    if (!val) { rv.sel = k; delWord(); return; }
    if (val === c.words[k].word) { rv.editing = -1; renderChips(); return; }
    snapshot(); c.words[k].word = val; c.text = c.words.map(function (w) { return w.word; }).join(' ');
    rv.editing = -1; commit(rv.i);
  }

  // ── word ranges (Shift + click) ──
  function rangeOf() {   // [a, b] of the selected words, or the single one
    if (rv.range) return rv.range.slice();
    return rv.sel >= 0 ? [rv.sel, rv.sel] : null;
  }
  function splitOut(c0, a, b) {            // the range becomes its own caption; before / after stay separate captions
    var i = rv.i, c = caps(), cur = c[i], n = cur.words.length;
    if (a <= 0 && b >= n - 1) return;
    snapshot();
    var parts = [];
    if (a > 0) parts.push(cur.words.slice(0, a));
    parts.push(cur.words.slice(a, b + 1));
    if (b < n - 1) parts.push(cur.words.slice(b + 1));
    var keepOv = cur.ov ? { dx: cur.ov.dx, dy: cur.ov.dy } : null, newCaps = [], mid = 0;
    parts.forEach(function (ws, pi) {
      var o = pi === 0 ? cur : JSON.parse(JSON.stringify(cur));
      o.words = ws; rebuildCap(o); if (keepOv && (keepOv.dx || keepOv.dy)) o.ov = Object.assign(o.ov || {}, keepOv);
      if (a > 0 ? pi === 1 : pi === 0) mid = pi;
      newCaps.push(o);
    });
    c.splice.apply(c, [i, 1].concat(newCaps));
    fixTimes(i); rv.sel = -1; rv.range = null; commit(i + mid);
  }
  function groupWords() { var r = rangeOf(); if (r) splitOut(curCap(), r[0], r[1]); }
  function oneLine() {
    var r = rangeOf(), c = curCap(); if (!r || r[0] === r[1]) return;
    snapshot(); unlockReviewLineBreaks(c); c.br = (c.br || []).filter(function (k) { return k <= r[0] || k > r[1]; });
    // same style for the whole range so every layout keeps them on one line
    var role = wordEl(r[0]) ? wordEl(r[0]).role : 'base', o = ovOf(c); o.words = o.words || {};
    for (var k = r[0]; k <= r[1]; k++) { o.words[k] = o.words[k] || {}; o.words[k].role = role; if (k > r[0]) o.words[k].breakBefore = false; }
    goTo(rv.i, true); renderSel();
  }
  function ownLine() {
    var r = rangeOf(), c = curCap(); if (!r) return;
    snapshot(); unlockReviewLineBreaks(c); c.br = c.br || [];
    if (r[0] > 0 && c.br.indexOf(r[0]) < 0) c.br.push(r[0]);
    if (r[1] < c.words.length - 1 && c.br.indexOf(r[1] + 1) < 0) c.br.push(r[1] + 1);
    goTo(rv.i, true);
  }
  // Merge the selected words into ONE layer: same style, one line (own colours / sizes / moves on them are dropped)
  function mergeWords() {
    var r = rangeOf(), c = curCap(); if (!r || r[0] === r[1]) return;
    snapshot(); unlockReviewLineBreaks(c);
    c.br = (c.br || []).filter(function (k) { return k <= r[0] || k > r[1]; });
    var role = wordEl(r[0]) ? wordEl(r[0]).role : 'base', o = ovOf(c); o.words = o.words || {};
    for (var k = r[0]; k <= r[1]; k++) { o.words[k] = { role: role }; if (k > r[0]) o.words[k].breakBefore = false; }
    tidy(c); goTo(rv.i, true); renderSel();
    try { showToast('success', 'Merged', 'The selected words are one layer now.'); } catch (e) {}
  }
  // right-click menu (words, the preview and the captions list)
  function closeCtx() { if (rv && rv.ctx) { try { rv.ctx.remove(); } catch (e) {} rv.ctx = null; document.removeEventListener('mousedown', rv.ctxOff, true); } }
  function showCtx(x, y) {
    closeCtx();
    var r = rangeOf(), many = !!(r && r[0] !== r[1]), items = [];
    var m = rv.msel ? [Math.min(rv.msel[0], rv.msel[1]), Math.max(rv.msel[0], rv.msel[1])] : null, nCaps = m ? m[1] - m[0] + 1 : 0;
    if (many) items.push(['Merge caption', 'Make the selected words one layer (same style, one line)', mergeWords]);
    if (nCaps > 1) items.push(['Merge caption' + (many ? 's (' + nCaps + ' selected)' : ' (' + nCaps + ' captions into one)'), 'Join the selected captions into one caption', mergeCaps]);
    if (!many && nCaps < 2 && rv.i < caps().length - 1) items.push(['Merge with next caption', 'Join this caption and the next one', joinNext]);
    if (r) {
      items.push(['Own caption', 'Make the selected word(s) a caption of their own', groupWords]);
      if (many) { items.push(['Keep on one line', 'Put the selected range on a single line', oneLine]); items.push(['Own line', 'Give the selected range a line of its own', ownLine]); }
      if (!many) { items.push(['Split here', 'Start a new caption at this word', split]); items.push(['Delete word', 'Remove this word', delWord]); }
    }
    if (!items.length) return;
    var mn = ckEl('div', 'ck-menu'); rv.ctx = mn;
    items.forEach(function (it) {
      var b = ckEl('button', null, it[0]); b.type = 'button'; b.title = it[1];
      b.addEventListener('click', function () { closeCtx(); it[2](); });
      mn.appendChild(b);
    });
    document.body.appendChild(mn);
    var rw = mn.offsetWidth || 200, rh = mn.offsetHeight || 120;
    mn.style.left = Math.max(4, Math.min(x, window.innerWidth - rw - 4)) + 'px'; mn.style.top = Math.max(4, Math.min(y, window.innerHeight - rh - 4)) + 'px';
    rv.ctxOff = function (ev) { if (rv.ctx && !rv.ctx.contains(ev.target)) closeCtx(); };
    setTimeout(function () { document.addEventListener('mousedown', rv.ctxOff, true); }, 0);
  }
  function mergeCaps() {
    var m = rv.msel; if (!m || m[0] === m[1]) return;
    var a = Math.min(m[0], m[1]), b = Math.max(m[0], m[1]), c = caps();
    snapshot();
    var first = c[a];
    for (var k = a + 1; k <= b; k++) first.words = first.words.concat(c[k].words);
    rebuildCap(first); c.splice(a + 1, b - a); fixTimes(a); rv.msel = null; rv.sel = -1; rv.range = null; commit(a);
  }

  // ── what is selected on the canvas / in the chips: its own style, colour, gradient ──
  function ovOf(c) { return c.ov || (c.ov = {}); }
  function wordEl(k) {
    if (!rv.sc) return null;
    for (var i = 0; i < rv.sc.els.length; i++) { var e = rv.sc.els[i]; if (e.k === 'text' && e.wi <= k && k < e.wi + (e.wn || 1)) return e; }
    return null;
  }
  function shapeEl(id) { if (!rv.sc) return null; for (var i = 0; i < rv.sc.els.length; i++) if (rv.sc.els[i].k !== 'text' && rv.sc.els[i].id === id) return rv.sc.els[i]; return null; }
  var ROLE_ORDER = ['base', 'key', 'alt', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9', 'x10', 'x11', 'x12'];
  function specNow() { return StyleEngine.resolve(ckSpecOf(curCap()), Math.max(1, rv.sc ? rv.sc.n : 1)); }
  function roleLabel(sp, r) {
    var l = ckSpecOf(curCap()).roleLabels && ckSpecOf(curCap()).roleLabels[r];
    if (l) return l; if (r === 'base') return 'Normal'; if (r === 'key') return 'Keyword'; if (r === 'alt') return 'Alt';
    return 'Style ' + (parseInt(String(r).slice(1), 10) + 2);
  }
  // edit helper: one undo step per burst of changes (a colour picker fires many events)
  function live(fn) {
    beginLiveHistory();
    fn(); rebuildPreviewAtCurrentTime();
  }
  function tidy(c) {
    var o = c.ov; if (!o) return;
    if (o.words) { Object.keys(o.words).forEach(function (k) { if (!Object.keys(o.words[k]).length) delete o.words[k]; }); if (!Object.keys(o.words).length) delete o.words; }
    if (o.shapes) { Object.keys(o.shapes).forEach(function (k) { if (!Object.keys(o.shapes[k]).length) delete o.shapes[k]; }); if (!Object.keys(o.shapes).length) delete o.shapes; }
    if (!o.dx) delete o.dx; if (!o.dy) delete o.dy; if (!o.stack) delete o.stack;
    if (!Object.keys(o).length) delete c.ov;
  }
  function colorRow(label, val, onInput) {
    var r = ckEl('div', 'rv-row'); r.appendChild(ckEl('span', 'rv-lab', label));
    var ci = ckEl('input'); ci.type = 'color'; ci.value = /^#[0-9a-f]{6}$/i.test(val) ? val : '#ffffff';
    var hx = ckEl('input', 'ed-hex'); hx.value = ci.value.toUpperCase(); hx.maxLength = 7; hx.spellcheck = false;
    ci.addEventListener('input', function () { hx.value = ci.value.toUpperCase(); onInput(ci.value.toUpperCase()); });
    hx.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    hx.addEventListener('change', function () { var v = hx.value.trim(); if (/^#[0-9a-f]{6}$/i.test(v)) { ci.value = v; onInput(v.toUpperCase()); } else hx.value = ci.value.toUpperCase(); });
    r.appendChild(ci); r.appendChild(hx); return r;
  }
  function selectRow(label, opts, cur, onPick) {
    var r = ckEl('div', 'rv-row'); r.appendChild(ckEl('span', 'rv-lab', label));
    var sl = ckEl('select', 'ed-sel');
    opts.forEach(function (o) { var op = ckEl('option', null, o[1]); op.value = o[0]; if (o[0] === cur) op.selected = true; sl.appendChild(op); });
    sl.addEventListener('change', function () { onPick(sl.value); sl.blur(); });
    r.appendChild(sl); return r;
  }

  // A Review stack picker with a live canvas preview on hover/focus. A native
  // <select> cannot display per-option previews, so this stays a small custom list.
  function drawReviewStackPreview(canvas, c, stackId) {
    var cx = canvas.getContext('2d'), cp = { text: c.text, words: c.words, br: c.br || [], emph: c.emph };
    cx.fillStyle = '#000'; cx.fillRect(0, 0, canvas.width, canvas.height);
    try {
      if (c.ov) cp.ov = JSON.parse(JSON.stringify(c.ov));
      if (stackId) {
        cp.ov = cp.ov || {}; cp.ov.stack = stackId;
        delete cp.ov.words; delete cp.ov._hcAutoBreaks;
      } else if (cp.ov) delete cp.ov.stack;
      if (!c.emphUser || !c.emph || !c.emph.length) cp.emph = EmphasisWords.pick(c.text);
      var en = ckStyleEntry(c), opts = ckSceneOpts(en || null);
      opts.posY = 'center'; opts.dx = 0; opts.dy = 0;
      var sc = StyleEngine.buildScene(ckSpecOf(c), cp, rv.W, rv.H, opts), b = sc.bbox;
      if (!b || !b.w || !b.h) return;
      var k = Math.min(canvas.width / (b.w * 1.18), canvas.height / (b.h * 1.3));
      var rev = ckSyncRev(StyleEngine.revealTimes(cp, sc.n, 0, 99));
      var t = (rev.length ? rev[rev.length - 1] : 0) + 0.6;
      cx.save(); cx.translate(canvas.width / 2 - (b.x + b.w / 2) * k, canvas.height / 2 - (b.y + b.h / 2) * k);
      StyleEngine.draw(cx, sc, t, { rev: rev, tOut: t + 5 }, k, {}); cx.restore();
    } catch (e) {
      cx.fillStyle = '#aaa'; cx.font = '12px Arial'; cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.fillText('Preview unavailable', canvas.width / 2, canvas.height / 2);
    }
  }
  function stackPickerRow(label, c, opts, cur, onPick) {
    var row = ckEl('div', 'rv-row rv-stack-row'); row.appendChild(ckEl('span', 'rv-lab', label));
    var wrap = ckEl('div', 'rv-stack-wrap');
    var trigger = ckEl('button', 'ed-sel rv-stack-trigger'); trigger.type = 'button';
    var menu = ckEl('div', 'rv-stack-menu'); menu.hidden = true;
    var preview = ckEl('div', 'rv-stack-hover'); preview.hidden = true;
    var previewTitle = ckEl('div', 'rv-stack-hover-title');
    var previewCanvas = ckEl('canvas', 'rv-stack-hover-cv'); previewCanvas.width = 240; previewCanvas.height = 150;
    preview.appendChild(previewTitle); preview.appendChild(previewCanvas);
    // Fixed-position portals avoid the dialog's scroll containers clipping the menu or preview.
    document.body.appendChild(menu); document.body.appendChild(preview);
    function optionLabel(v) { for (var i = 0; i < opts.length; i++) if (opts[i][0] === v) return opts[i][1]; return opts[0] ? opts[0][1] : 'Automatic'; }
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    function placeMenu() {
      var r = trigger.getBoundingClientRect(), vw = window.innerWidth || 800, vh = window.innerHeight || 600;
      var margin = 10, width = Math.min(340, Math.max(190, vw - margin * 2));
      var left = clamp(r.right - width, margin, Math.max(margin, vw - width - margin));
      var below = vh - r.bottom - margin, above = r.top - margin;
      var wanted = Math.min(460, Math.max(150, menu.scrollHeight || opts.length * 34 + 12));
      var down = below >= Math.min(wanted, 220) || below >= above;
      var available = Math.max(110, Math.min(460, (down ? below : above)));
      menu.style.position = 'fixed'; menu.style.width = width + 'px'; menu.style.left = left + 'px';
      menu.style.maxHeight = available + 'px'; menu.style.top = (down ? r.bottom + 5 : Math.max(margin, r.top - Math.min(wanted, available) - 5)) + 'px';
      menu.style.right = 'auto'; menu.style.overflowY = 'auto';
    }
    function placePreview(btn) {
      var r = btn.getBoundingClientRect(), mr = menu.getBoundingClientRect(), vw = window.innerWidth || 800, vh = window.innerHeight || 600;
      var width = Math.min(264, Math.max(180, vw - 20)), height = 204, margin = 10;
      var left = mr.right + 8;
      if (left + width > vw - margin) left = mr.left - width - 8;
      if (left < margin || left + width > vw - margin) left = clamp((vw - width) / 2, margin, vw - width - margin);
      var top = clamp(r.top - 10, margin, Math.max(margin, vh - height - margin));
      preview.style.width = width + 'px'; preview.style.left = left + 'px'; preview.style.top = top + 'px';
    }
    function hidePreview() { preview.hidden = true; }
    function showPreview(opt, btn) {
      previewTitle.textContent = opt[1]; drawReviewStackPreview(previewCanvas, c, opt[0]);
      preview.hidden = false; placePreview(btn);
    }
    function outside(ev) { if (!wrap.contains(ev.target) && !menu.contains(ev.target) && !preview.contains(ev.target)) closeMenu(); }
    function escape(ev) { if (ev.key === 'Escape') { closeMenu(); trigger.focus(); } }
    function reposition() { if (!menu.hidden) { placeMenu(); if (!preview.hidden) { var focused = menu.querySelector(':hover') || document.activeElement; if (focused && menu.contains(focused)) placePreview(focused); } } }
    function closeMenu() {
      menu.hidden = true; hidePreview(); trigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', reposition); window.removeEventListener('scroll', reposition, true);
    }
    trigger.textContent = optionLabel(cur) + '  ▾'; trigger.title = optionLabel(cur); trigger.setAttribute('aria-haspopup', 'listbox'); trigger.setAttribute('aria-expanded', 'false');
    trigger.addEventListener('click', function () {
      if (!menu.hidden) { closeMenu(); return; }
      menu.hidden = false; trigger.setAttribute('aria-expanded', 'true'); placeMenu();
      document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', escape, true);
      window.addEventListener('resize', reposition); window.addEventListener('scroll', reposition, true);
    });
    opts.forEach(function (opt) {
      var b = ckEl('button', 'rv-stack-choice' + (opt[0] === cur ? ' on' : ''), opt[1]); b.type = 'button'; b.setAttribute('role', 'option'); b.setAttribute('aria-selected', opt[0] === cur ? 'true' : 'false');
      b.addEventListener('mouseenter', function () { showPreview(opt, b); });
      b.addEventListener('focus', function () { showPreview(opt, b); });
      b.addEventListener('mouseleave', hidePreview);
      b.addEventListener('blur', hidePreview);
      b.addEventListener('click', function () { closeMenu(); onPick(opt[0]); });
      menu.appendChild(b);
    });
    wrap.appendChild(trigger); row.appendChild(wrap); return row;
  }
  // ── animation presets (.ffx) ──
  function styleEntryNow(c) { return ckStyleEntry(c) || { id: state.style.specId, spec: ckMainSpec() }; }
  function ffxName(rel) { return String(rel || '').replace(/^.*[\\/]/, '').replace(/\.ffx$/i, ''); }
  function browseFfx(cb) {
    try {
      var r = window.cep.fs.showOpenDialogEx(false, false, 'Choose an animation preset (.ffx)', '', ['ffx']);
      if (r && r.data && r.data[0]) cb(r.data[0]);
    } catch (e) { showToast('error', 'Could not open the file chooser', String(e && e.message || e)); }
  }
  // scope: 'this' (selected word(s) of this caption) · 'role' (every word of that style, saved in the preset) · 'all' (every style of the preset)
  function setFfx(c, q0, q1, role, scope, src, wordIds) {
    var en = styleEntryNow(c), rel = '';
    if (src) { rel = StyleLib.importFfx(en.id, src) || ''; if (!rel) { showToast('error', 'Could not copy the preset', 'The .ffx file could not be copied into this style’s folder.'); return; } }
    if (scope === 'this') {
      snapshot();
      var ids = wordIds && wordIds.length ? wordIds : (function () { var a = []; for (var q = q0; q <= q1; q++) a.push(q); return a; })();
      ids.forEach(function (q) { var o = ovOf(c); o.words = o.words || {}; o.words[q] = o.words[q] || {}; if (rel) o.words[q].ffx = rel; else o.words[q].ffx = ''; });
      goTo(rv.i, true); return;
    }
    var roles = scope === 'all' ? Object.keys(en.spec.roles) : [role];
    roles.forEach(function (r) { if (en.spec.roles[r]) { if (rel) en.spec.roles[r].ffx = rel; else delete en.spec.roles[r].ffx; } });
    var res = StyleLib.save(en.spec, en.id);        // the animation preset becomes part of the style, in its own folder
    if (!res.ok) { showToast('error', 'Could not save the style', (res.errors || []).join(' ')); return; }
    if (typeof StyleUI !== 'undefined') StyleUI.refresh();
    showToast('success', rel ? 'Animation preset saved to the style' : 'Animation preset removed', rel ? ffxName(rel) + ' → ' + (scope === 'all' ? 'every style' : 'the “' + roleLabelOf(en.spec, role) + '” style') : '');
    goTo(rv.i, true);
  }
  function roleLabelOf(spec, r) { var l = spec.roleLabels && spec.roleLabels[r]; return l || (r === 'base' ? 'Normal' : r === 'key' ? 'Keyword' : r === 'alt' ? 'Alt' : 'Style ' + (parseInt(String(r).slice(1), 10) + 2)); }
  function ffxCard(card, c, k, we, q0, q1, wordIds) {
    var ow = ((c.ov && c.ov.words) || {})[k] || {}, en = styleEntryNow(c);
    var roleName = (we && we.role) || 'base', cur = ow.ffx != null ? ow.ffx : (en.spec.roles[roleName] && en.spec.roles[roleName].ffx) || '';
    var hd = ckEl('div', 'rv-sub', 'Animation preset (.ffx)'); card.appendChild(hd);
    var st = ckEl('div', 'rv-note', cur ? 'Now: ' + ffxName(cur) : 'Now: the style’s built-in motion'); card.appendChild(st);
    var bundled = StyleLib.bundledFfx();
    var opts = [['', 'Built-in motion (no preset)']].concat(bundled.map(function (b) { return ['b:' + b.file, b.name]; })).concat([['browse', 'Browse for a .ffx file…']]);
    var chosen = { src: '' };
    var scopeSel = null;
    var pick = selectRow('Preset', opts, '', function (v) {
      if (v === 'browse') { browseFfx(function (f) { chosen.src = f; st.textContent = 'Chosen: ' + ffxName(f); }); }
      else if (v.indexOf('b:') === 0) { chosen.src = v.slice(2); st.textContent = 'Chosen: ' + ffxName(v.slice(2)); }
      else { chosen.src = ''; st.textContent = 'Chosen: built-in motion'; chosen.clear = true; }
      if (v) chosen.clear = false; else chosen.clear = true;
    });
    card.appendChild(pick);
    var ids = wordIds && wordIds.length ? wordIds.slice() : null;
    var isMany = ids ? ids.length > 1 : q1 > q0;
    var scopes = [['this', 'Only the selected word' + (isMany ? 's' : '')], ['role', 'All “' + roleLabelOf(en.spec, roleName) + '” words'], ['all', 'Every word of this style']];
    scopeSel = selectRow('Paste to', scopes, 'this', function () {});
    card.appendChild(scopeSel);
    var go = ckEl('button', 'mini', 'Apply'); go.type = 'button';
    go.addEventListener('click', function () {
      var scope = scopeSel.querySelector('select').value;
      if (!chosen.src && !chosen.clear) { showToast('info', 'Pick a preset first', 'Choose one of the presets above, or Browse for a .ffx file.'); return; }
      setFfx(c, q0, q1, roleName, scope, chosen.clear ? '' : chosen.src, ids);
    });
    var row = ckEl('div', 'rv-btns'); row.appendChild(go); card.appendChild(row);
  }

  function renderSel() {
    var box = els.sel; if (!box) return; box.textContent = '';
    var c = curCap(); if (!c || !rv.sc) return;
    var sp = specNow();

    // ── a shape is selected ──
    if (rv.shape) {
      var se = shapeEl(rv.shape), ovs = ((c.ov && c.ov.shapes) || {})[rv.shape] || {};
      var card = ckEl('div', 'rv-card'); card.appendChild(ckEl('div', 'rv-card-t', 'Selected: shape'));
      if (se) {
        card.appendChild(colorRow('Colour', se.color, function (v) { live(function () { var o = ovOf(c); o.shapes = o.shapes || {}; o.shapes[rv.shape] = Object.assign(o.shapes[rv.shape] || {}, { color: v }); }); }));
        var opr = ckEl('div', 'rv-row'); opr.appendChild(ckEl('span', 'rv-lab', 'Opacity'));
        var op = ckEl('input'); op.type = 'range'; op.min = 0; op.max = 100; op.step = 1; op.value = se.op == null ? 100 : se.op;
        op.addEventListener('input', function () { var v = parseFloat(op.value); live(function () { var o = ovOf(c); o.shapes = o.shapes || {}; o.shapes[rv.shape] = Object.assign(o.shapes[rv.shape] || {}, { opacity: v }); }); });
        opr.appendChild(op); card.appendChild(opr);
      }
      var rowB = ckEl('div', 'rv-btns');
      var hide = ckEl('button', 'mini', 'Hide this shape'); hide.type = 'button';
      hide.addEventListener('click', function () { snapshot(); var o = ovOf(c); o.shapes = o.shapes || {}; o.shapes[rv.shape] = Object.assign(o.shapes[rv.shape] || {}, { hidden: true }); rv.shape = null; goTo(rv.i, true); });
      var rs = ckEl('button', 'mini', 'Reset shape'); rs.type = 'button';
      rs.addEventListener('click', function () { snapshot(); if (c.ov && c.ov.shapes) delete c.ov.shapes[rv.shape]; tidy(c); goTo(rv.i, true); });
      rowB.appendChild(hide); rowB.appendChild(rs); card.appendChild(rowB);
      box.appendChild(card);
    }

    // ── a word is selected in a group that uses a built-in look ──
    else if (rv.sel >= 0 && !capEditable(c)) {
      var nc = ckEl('div', 'rv-card'); nc.appendChild(ckEl('div', 'rv-card-t', 'Built-in look: ' + mixLabel(c)));
      nc.appendChild(ckEl('p', 'ed-note', 'After Effects builds this look, so single words cannot be styled here. Use Mix styles to give the group a saved style — then every word can be edited. Merging, splitting and moving the whole caption work as usual.'));
      box.appendChild(nc);
    }

    // ── a word (or range) is selected ──
    else if (rv.sel >= 0) {
      var k = rv.sel, we = wordEl(k), ow = ((c.ov && c.ov.words) || {})[k] || {};
      var selectedIds = pickedWords().filter(function (q) { return q >= 0 && q < c.words.length; });
      if (!selectedIds.length) selectedIds = [k];
      var many = selectedIds.length > 1, contiguous = many && selectedIds.every(function (q, i) { return i === 0 || q === selectedIds[i - 1] + 1; });
      var card2 = ckEl('div', 'rv-card');
      var selLabel = many ? (contiguous ? 'Selected: words ' + (selectedIds[0] + 1) + '–' + (selectedIds[selectedIds.length - 1] + 1) : 'Selected: ' + selectedIds.length + ' words') : 'Selected: “' + c.words[k].word + '”';
      card2.appendChild(ckEl('div', 'rv-card-t', selLabel));
      var roles = [['', 'Automatic']]; ROLE_ORDER.forEach(function (r) { if (sp.roles[r]) roles.push([r, roleLabel(sp, r)]); });
      function forRange(fn) { (many ? selectedIds : [k]).forEach(function (q) { var o = ovOf(c); o.words = o.words || {}; o.words[q] = o.words[q] || {}; fn(o.words[q], q); }); }
      card2.appendChild(selectRow('Style', roles, ow.role || '', function (v) {
        snapshot(); lockReviewLineBreaks(c); forRange(function (w) { if (v) w.role = v; else delete w.role; }); tidy(c); goTo(rv.i, true);
      }));
      if (we) {
        var hasGrad = !!we.grad;
        var mode = ckEl('div', 'rv-row'); mode.appendChild(ckEl('span', 'rv-lab', 'Fill'));
        var sg = ckEl('div', 'ed-seg');
        [['solid', 'Solid'], ['grad', 'Gradient']].forEach(function (m) {
          var b = ckEl('button', (m[0] === 'grad') === hasGrad ? 'on' : '', m[1]); b.type = 'button';
          b.addEventListener('click', function () {
            snapshot();
            forRange(function (w) {
              if (m[0] === 'grad') w.gradient = { on: true, colors: we.grad ? we.grad.slice() : [we.color, shade(we.color, -0.45)] };
              else w.gradient = { on: false, colors: we.grad ? we.grad.slice() : [we.color, shade(we.color, -0.45)] };
            }); rebuildPreviewAtCurrentTime(); renderSel();
          });
          sg.appendChild(b);
        });
        mode.appendChild(sg); card2.appendChild(mode);
        // The same shared gradient clipboard used by Edit Preset is available
        // here, so a gradient can be copied once and pasted onto any selected
        // word/range without a prompt or intermediate text window.
        var gradActions = ckEl('div', 'ed-grad-actions');
        var copyGrad = ckEl('button', 'ed-grad-action'); copyGrad.type = 'button';
        copyGrad.title = 'Copy selected text gradient'; copyGrad.setAttribute('aria-label', 'Copy selected text gradient');
        copyGrad.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>';
        copyGrad.addEventListener('click', function () {
          var sourceIndex = selectedIds.length ? selectedIds[0] : k;
          var sourceWord = wordEl(sourceIndex), sourceOverride = ((c.ov && c.ov.words) || {})[sourceIndex] || {};
          var sourceColors = sourceOverride.gradient && sourceOverride.gradient.on !== false ? sourceOverride.gradient.colors : (sourceWord && sourceWord.grad);
          if (!sourceColors || sourceColors.length < 2) { showToast('info', 'No gradient to copy', 'Switch the selected text to Gradient first.'); return; }
          var result = CKGradientClipboard.copy({ on: true, colors: sourceColors });
          showToast('success', 'Gradient copied', result && result.external ? 'Ready to paste onto selected text.' : 'Ready for one-click Paste inside Horse Caption.');
        });
        var pasteGrad = ckEl('button', 'ed-grad-action'); pasteGrad.type = 'button';
        pasteGrad.title = 'Paste copied gradient'; pasteGrad.setAttribute('aria-label', 'Paste copied gradient');
        pasteGrad.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h8l2 2v14H6V4h2z"/><path d="M9 4V2h6v2M9 12h6M9 16h6"/></svg>';
        pasteGrad.addEventListener('click', function () {
          CKGradientClipboard.paste(function (value) {
            snapshot(); lockReviewLineBreaks(c);
            forRange(function (w) { w.gradient = { on: true, colors: value.colors.slice() }; });
            tidy(c); rebuildPreviewAtCurrentTime(); renderSel(); renderChips();
            showToast('success', 'Gradient pasted', many ? 'Applied to ' + selectedIds.length + ' selected words.' : 'Applied to the selected word.');
          }, function (message) { showToast('info', 'No gradient available', message || 'Copy a gradient first.'); });
        });
        gradActions.appendChild(copyGrad); gradActions.appendChild(pasteGrad); card2.appendChild(gradActions);
        if (hasGrad) {
          card2.appendChild(colorRow('Top', we.grad[0], function (v) { live(function () { forRange(function (w) { var g = (w.gradient && w.gradient.colors) || we.grad; w.gradient = { on: true, colors: [v, g[1]] }; }); }); }));
          card2.appendChild(colorRow('Bottom', we.grad[1], function (v) { live(function () { forRange(function (w) { var g = (w.gradient && w.gradient.colors) || we.grad; w.gradient = { on: true, colors: [g[0], v] }; }); }); }));
        } else {
          card2.appendChild(colorRow('Colour', we.color, function (v) { live(function () { forRange(function (w) { w.color = v; }); }); }));
        }
        // size
        var szr = ckEl('div', 'rv-row'); szr.appendChild(ckEl('span', 'rv-lab', 'Size'));
        var sg2 = ckEl('div', 'ed-seg');
        [['−', 1 / 1.1], ['+', 1.1]].forEach(function (m) {
          var b = ckEl('button', '', m[0]); b.type = 'button';
          b.addEventListener('click', function () {
            snapshot(); lockReviewLineBreaks(c);
            forRange(function (w, q) { var e2 = wordEl(q), base = (w.size != null ? w.size : (sp.roles[(e2 && e2.role) || 'base'] || sp.roles.base).size); w.size = Math.max(1, Math.min(40, Math.round(base * m[1] * 10) / 10)); });
            rebuildPreviewAtCurrentTime(); renderSel(); renderChips();
          });
          sg2.appendChild(b);
        });
        szr.appendChild(sg2); card2.appendChild(szr);
        // glow: on / off, colour and strength — for the selected word(s) only
        var hasGlow = !!we.glow && we.glow.on !== false;
        var gRow = ckEl('div', 'rv-row'); gRow.appendChild(ckEl('span', 'rv-lab', 'Glow'));
        var gSeg = ckEl('div', 'ed-seg');
        [['off', 'Off'], ['on', 'On']].forEach(function (m) {
          var b = ckEl('button', ((m[0] === 'on') === hasGlow) ? 'on' : '', m[1]); b.type = 'button';
          b.addEventListener('click', function () {
            snapshot(); lockReviewLineBreaks(c);
            var base = we.glow || {};
            forRange(function (w) { w.glow = { on: m[0] === 'on', color: base.color || we.color, intensity: base.intensity != null ? base.intensity : 70, radius: base.radius != null ? base.radius : 0.3 }; });
            rebuildPreviewAtCurrentTime(); renderSel();
          });
          gSeg.appendChild(b);
        });
        gRow.appendChild(gSeg); card2.appendChild(gRow);
        if (hasGlow) {
          card2.appendChild(colorRow('Glow colour', we.glow.color, function (v) { live(function () { forRange(function (w) { w.glow = Object.assign({}, we.glow, w.glow || {}, { on: true, color: v }); }); }); }));
          var gsr = ckEl('div', 'rv-row'); gsr.appendChild(ckEl('span', 'rv-lab', 'Glow strength'));
          var gin = ckEl('input'); gin.type = 'range'; gin.min = 0; gin.max = 100; gin.step = 1; gin.value = we.glow.intensity;
          gin.addEventListener('input', function () { var v = parseFloat(gin.value); live(function () { forRange(function (w) { w.glow = Object.assign({}, we.glow, w.glow || {}, { on: true, intensity: v }); }); }); });
          gsr.appendChild(gin); card2.appendChild(gsr);
        }
        // text animation of this word: Auto = what the panel / the style says; or pick another one (or none)
        if (state.appType === 'AEFT' && typeof TextAnims !== 'undefined') {
          var ow = ((c.ov && c.ov.words) || {})[selectedIds[0]] || {};
          [['in', 'tIn', 'Text anim. in'], ['out', 'tOut', 'Text anim. out']].forEach(function (d) {
            var tr = ckEl('div', 'rv-row'); tr.appendChild(ckEl('span', 'rv-lab', d[2]));
            var cur = we.ta && we.ta[d[0]] ? ' (' + TextAnims.name(we.ta[d[0]], d[0]) + ')' : '';
            var pk = ckTaPicker({ dir: d[0], value: ow[d[1]] || '', random: false, extras: [{ v: '', label: 'Auto' + cur }, { v: 'none', label: 'None' }],
              onChange: function (v) {
                snapshot();
                forRange(function (w) { if (v) w[d[1]] = v; else delete w[d[1]]; });
                rebuildPreviewAtCurrentTime(); renderSel();
              } });
            tr.appendChild(pk.el); card2.appendChild(tr);
          });
        }
        try { ffxCard(card2, c, k, we, selectedIds[0], selectedIds[selectedIds.length - 1], selectedIds); } catch (eF) {}
      }
      var rowB2 = ckEl('div', 'rv-btns');
      var rs2 = ckEl('button', 'mini', 'Reset ' + (many ? 'these words' : 'this word')); rs2.type = 'button';
      rs2.addEventListener('click', function () { snapshot(); forRange(function (w, q) { delete c.ov.words[q]; }); tidy(c); goTo(rv.i, true); });
      rowB2.appendChild(rs2); card2.appendChild(rowB2);
      box.appendChild(card2);
    }

    // ── this whole caption: stack variant, position ──
    var cc = ckEl('div', 'rv-card'); cc.appendChild(ckEl('div', 'rv-card-t', 'This caption'));
    if (c.styleId || c.styleAnim) {
      var sRow = ckEl('div', 'rv-row'); sRow.appendChild(ckEl('span', 'rv-lab', 'Style: ' + mixLabel(c)));
      var sReset = ckEl('button', 'mini', 'Reset to main style'); sReset.type = 'button'; sReset.title = 'Take this group back to the main style';
      sReset.addEventListener('click', function () { resetCapStyle(c); });
      sRow.appendChild(sReset); cc.appendChild(sRow);
    }
    if (typeof StyleStacks !== 'undefined') {
      var st = [['', 'Automatic (preset layout)']].concat(StyleStacks.list(rv.sc.n, sp).map(function (v) { return [v.id, v.id + ' · ' + v.label]; }));
      cc.appendChild(stackPickerRow('Stack', c, st, (c.ov && c.ov.stack) || '', function (v) { snapshot(); unlockReviewLineBreaks(c); var o = ovOf(c); if (v) o.stack = v; else delete o.stack; if (v) delete o.words; tidy(c); rv.sel = -1; rv.range = null; goTo(rv.i, true); }));
    }
    var hid = c.ov && c.ov.shapes ? Object.keys(c.ov.shapes).filter(function (id) { return c.ov.shapes[id].hidden; }) : [];
    if (hid.length) {
      var hr = ckEl('div', 'rv-btns');
      hid.forEach(function (id) { var b = ckEl('button', 'mini', 'Show ' + id + ' again'); b.type = 'button'; b.addEventListener('click', function () { snapshot(); delete c.ov.shapes[id].hidden; tidy(c); goTo(rv.i, true); }); hr.appendChild(b); });
      cc.appendChild(hr);
    }
    var rc = ckEl('div', 'rv-btns');
    var rp = ckEl('button', 'mini', 'Reset position'); rp.type = 'button'; rp.hidden = !(c.ov && (c.ov.dx || c.ov.dy));
    rp.addEventListener('click', function () { snapshot(); delete c.ov.dx; delete c.ov.dy; tidy(c); goTo(rv.i, true); });
    var ra = ckEl('button', 'mini', 'Reset all edits'); ra.type = 'button'; ra.hidden = !c.ov;
    ra.addEventListener('click', function () { snapshot(); delete c.ov; rv.sel = -1; rv.range = null; rv.shape = null; goTo(rv.i, true); });
    rc.appendChild(rp); rc.appendChild(ra); cc.appendChild(rc);
    box.appendChild(cc);
  }
  // The same switches as the Generate panel — here they change the preview straight away
  function buildFxBar() {
    var box = ckEl('div', 'rv-fxbar'), row = ckEl('div', 'rv-fxrow'), chips = {}, ae = state.appType === 'AEFT';
    box.appendChild(row);
    var defs = [['anim', 'Text animation', true], ['fade', 'Opacity animation', true], ['draw', 'Shape draw-on', true], ['split', 'Split caption', false], ['sync', 'Match layer timing', false]];
    function isOn(k, dflt) { var v = state.fx && state.fx[k]; return dflt ? v !== false : v === true; }
    var taBtn = null, taPanel = null;
    function refresh() {
      defs.forEach(function (d) { chips[d[0]].classList.toggle('on', isOn(d[0], d[2])); });
      if (taBtn) { var t = ckTa(); taBtn.classList.toggle('on', t['in'].on === true || t.out.on === true); taBtn.classList.toggle('open', !taPanel.hidden); }
    }
    rv.fxRefresh = refresh;
    function redraw() { buildScene(); paint(); refresh(); }
    defs.forEach(function (d) {
      var b = ckEl('button', 'rv-fxchip', d[1]); b.type = 'button';
      b.addEventListener('click', function () {
        snapshot();
        state.fx[d[0]] = !isOn(d[0], d[2]);
        try { localStorage.setItem('ck_fx', JSON.stringify(state.fx)); } catch (e) {}
        if (typeof ckFxSync === 'function') ckFxSync();
        redraw();
      });
      chips[d[0]] = b; row.appendChild(b);
    });
    if (ae && typeof ckTaControls === 'function') {
      taBtn = ckEl('button', 'rv-fxchip', 'Letter animation'); taBtn.type = 'button';
      taPanel = ckEl('div', 'rv-fxta'); taPanel.hidden = true;
      var taControls = ckTaControls(taPanel, { beforeChange: beginLiveHistory, onChange: redraw });
      rv.taSync = taControls && taControls.sync ? taControls.sync : null;
      taBtn.addEventListener('click', function () { taPanel.hidden = !taPanel.hidden; refresh(); });
      row.appendChild(taBtn); box.appendChild(taPanel);
      rv.openFx = function () { taPanel.hidden = false; refresh(); try { box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {} };
    }
    if (!rv.openFx) rv.openFx = function () { try { box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {} };
    refresh();
    return box;
  }
  // Edit layout on / off — from the switch below the preview and from the Select button of the sidebar
  function setLayoutEdit(v) {
    rv.layoutEdit = !!v; if (!v) rv.moveSet = [];
    if (els.layoutSw) els.layoutSw.querySelector('input').checked = !!v;
    if (els.layoutUn) els.layoutUn.hidden = !v;
    if (els.layoutMv) els.layoutMv.classList.toggle('dim', !!v);
    if (cv) cv.style.cursor = v ? 'crosshair' : '';
    if (els.layoutNote) els.layoutNote.textContent = v ? 'Drag a blank area to box-select words. Drag a selected word to move the selection. Shift + click: select a range; Ctrl / Cmd + click: add or remove a word.' : 'Turn on to move single words and shapes. Drag a blank area to box-select words; Shift + click selects a range and Ctrl / Cmd + click adds or removes a word.';
    if (els.side) els.side.sync();
    renderChips(); paint();
  }
  // The little toolbar on the left of the preview: Select (Edit layout), A−, A+, colour, effects
  function buildSideBar() {
    var el = ckEl('div', 'rv-side'), btns = {};
    function mk(key, html, title, fn) { var b = ckEl('button', 'rv-side-b'); b.type = 'button'; b.title = title; ckMarkup(b, html); b.addEventListener('click', fn); el.appendChild(b); btns[key] = b; return b; }
    var CUR = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 3l14 8-6.2 1.6L15.5 19l-2.6 1-2.7-6.4L5 17z"/></svg>';
    mk('sel', CUR, 'Select — click a word to move it. Shift + click: a range, Ctrl / Cmd + click: add a word; they all move together', function () { setLayoutEdit(!rv.layoutEdit); });
    // A− / A+ : the picked word(s) when there are some, otherwise the whole caption
    function step(f) {
      var c = curCap(); if (!c) return;
      if (rv.shape) {
        var selectedShape = shapeEl(rv.shape); if (!selectedShape || !capEditable(c)) return;
        snapshot();
        var shapeOverrides = ovOf(c); shapeOverrides.shapes = shapeOverrides.shapes || {};
        var shapeOverride = shapeOverrides.shapes[rv.shape] = shapeOverrides.shapes[rv.shape] || {};
        var currentScale = typeof shapeOverride.sizeScale === 'number' ? shapeOverride.sizeScale : 1;
        shapeOverride.sizeScale = Math.max(0.5, Math.min(2.5, Math.round(currentScale * f * 1000) / 1000));
        rebuildPreviewAtCurrentTime(); renderSel(); renderChips();
        return;
      }
      var rg = rangeOf(), group = pickedWords();
      if (group.length && capEditable(c)) {
        snapshot(); lockReviewLineBreaks(c); var o = ovOf(c); o.words = o.words || {}; var sp = specNow();
        group.forEach(function (k) {
          var e = wordEl(k), r = e && sp.roles[e.role] || sp.roles.base, w = o.words[k] = o.words[k] || {};
          w.size = Math.max(1.5, Math.min(30, Math.round(((w.size != null ? w.size : r.size) * f) * 100) / 100));
        });
        tidy(c); rebuildPreviewAtCurrentTime(); renderSel(); renderChips();
      } else setSize((ckSceneOpts().blockScale || 1) * f);
    }
    mk('plus', '<span class="rv-side-t">A<sup>+</sup></span>', 'Bigger (the picked words, or the whole caption)', function () { step(1.08); });
    mk('minus', '<span class="rv-side-t">A<sup>−</sup></span>', 'Smaller (the picked words, or the whole caption)', function () { step(1 / 1.08); });
    var col = ckEl('label', 'rv-side-b rv-side-col'); col.title = 'Text colour (the picked words, or the whole caption)';
    var ci = ckEl('input'); ci.type = 'color'; ci.value = '#ffffff'; col.appendChild(ci);
    ci.addEventListener('input', function () {
      var c = curCap(); if (!c || !capEditable(c)) return;
      var group = pickedWords(); if (!group.length) group = c.words.map(function (w, k) { return k; });
      if (!ci._snap) { snapshot(); lockReviewLineBreaks(c); ci._snap = true; }
      var o = ovOf(c); o.words = o.words || {};
      group.forEach(function (k) { (o.words[k] = o.words[k] || {}).color = ci.value.toUpperCase(); });
      rebuildPreviewAtCurrentTime();
    });
    ci.addEventListener('change', function () { ci._snap = false; tidy(curCap()); renderSel(); });
    el.appendChild(col); btns.col = col;
    var SPK = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M10 3l1.6 4.4L16 9l-4.4 1.6L10 15l-1.6-4.4L4 9l4.4-1.6zM18 12l.9 2.4 2.4.9-2.4.9L18 18.6l-.9-2.4-2.4-.9 2.4-.9zM17 3l.7 1.8 1.8.7-1.8.7L17 8l-.7-1.8-1.8-.7 1.8-.7z"/></svg>';
    mk('fx', SPK, 'Glow on / off for the selected words (or the whole caption)', function () { toggleSelectedGlow(); });
    function sync() {
      btns.sel.classList.toggle('on', !!rv.layoutEdit);
      var c = curCap(), ids = pickedWords();
      if (!ids.length && c && rv.sel >= 0) ids = [rv.sel];
      var allOn = !!(ids.length && ids.every(function (q) { var e = wordEl(q); return !!(e && e.glow && e.glow.on !== false); }));
      btns.fx.classList.toggle('on', allOn);
      btns.fx.title = allOn ? 'Turn glow off for the selected words (or the whole caption)' : 'Turn glow on for the selected words (or the whole caption)';
      // The sidebar swatch follows the actual selected word style (including a
      // saved per-word colour override), instead of always displaying white.
      var sample = ids.length ? wordEl(ids[0]) : null;
      var sp = c ? specNow() : null;
      var fallback = sp && sp.roles && sp.roles.base ? sp.roles.base.color : '#FFFFFF';
      var actual = sample && sample.color ? sample.color : fallback;
      if (/^#[0-9a-f]{6}$/i.test(String(actual))) ci.value = String(actual).toUpperCase();
      col.title = ids.length > 1 ? 'Selected words: colour swatch shows the first selected word' : 'Text colour for the selected word';
    }
    return { el: el, sync: sync };
  }
  // the words that are picked right now: a range, plus the ones added with Ctrl / Cmd, plus the main one
  function pickedWords() {
    if (rv.shape) return [];
    var pk = {}; if (rv.sel >= 0) pk[rv.sel] = 1;
    if (rv.range) for (var q = rv.range[0]; q <= rv.range[1]; q++) pk[q] = 1;
    (rv.moveSet || []).forEach(function (m) { pk[m] = 1; });
    return Object.keys(pk).map(Number).sort(function (a, b) { return a - b; });
  }
  function toggleSelectedGlow() {
    var c = curCap(); if (!c || !capEditable(c) || rv.shape) return;
    var ids = pickedWords(); if (!ids.length) ids = c.words.map(function (w, i) { return i; });
    var sp = specNow(), allOn = ids.length > 0 && ids.every(function (q) { var e = wordEl(q); return !!(e && e.glow && e.glow.on !== false); });
    var on = !allOn;
    snapshot(); lockReviewLineBreaks(c); var o = ovOf(c); o.words = o.words || {};
    ids.forEach(function (q) {
      var e = wordEl(q), role = e && (sp.roles[e.role] || sp.roles.base) || sp.roles.base;
      var old = (o.words[q] && o.words[q].glow) || (role && role.glow) || (e && e.glow) || {};
      var glow = { on: on, color: old.color || (e && e.color) || (role && role.color) || '#FFFFFF',
                   intensity: old.intensity != null ? old.intensity : 70, radius: old.radius != null ? old.radius : 0.3 };
      (o.words[q] = o.words[q] || {}).glow = glow;
    });
    rebuildPreviewAtCurrentTime(); renderSel(); renderChips();
  }
  function resetCapStyle(c) {
    snapshot(); delete c.styleId; delete c.styleAnim;
    rv.sel = -1; rv.range = null; rv.shape = null; goTo(rv.i, true);
    try { showToast('success', 'Back on the main style', ''); } catch (e) {}
  }
  function shade(hex, amt) {
    var n = parseInt(String(hex).slice(1), 16) || 0, r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
    function f(v) { v = amt < 0 ? v * (1 + amt) : v + (255 - v) * amt; return Math.max(0, Math.min(255, Math.round(v))); }
    return '#' + ((1 << 24) + (f(r) << 16) + (f(g) << 8) + f(b)).toString(16).slice(1).toUpperCase();
  }

  // ── all captions: pick one, Shift+click to select a run of them, merge ──
  function renderList() {
    var box = els.list; if (!box) return; box.textContent = '';
    var c = caps(), m = rv.msel ? [Math.min(rv.msel[0], rv.msel[1]), Math.max(rv.msel[0], rv.msel[1])] : null;
    c.forEach(function (cap, i) {
      var b = ckEl('button', 'rv-li' + (i === rv.i ? ' cur' : '') + (m && i >= m[0] && i <= m[1] ? ' sel' : ''), (i + 1) + '  ' + cap.text + ((cap.styleId || cap.styleAnim) ? '   · ' + mixLabel(cap) : '')); b.type = 'button';
      b.addEventListener('contextmenu', function (ev) {
        ev.preventDefault(); ev.stopPropagation(); stop();
        var mm = rv.msel ? [Math.min(rv.msel[0], rv.msel[1]), Math.max(rv.msel[0], rv.msel[1])] : null;
        if (!(mm && i >= mm[0] && i <= mm[1])) { rv.msel = [i, i]; goTo(i); renderList(); }
        showCtx(ev.clientX, ev.clientY);
      });
      b.addEventListener('click', function (ev) {
        stop();
        if (ev.shiftKey) { rv.msel = [rv.msel ? rv.msel[0] : rv.i, i]; } else rv.msel = [i, i];
        goTo(i); renderList();
      });
      box.appendChild(b);
    });
    var n = m ? m[1] - m[0] + 1 : 0;
    els.merge.hidden = n < 2; els.merge.textContent = 'Merge ' + n + ' captions into one';
    var cur = box.querySelector('.cur'); if (cur && cur.scrollIntoView) { try { cur.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
  }


  // ══ Mix styles ═══════════════════════════════════════════════════════════
  // Every group (caption) as a live tile. Select some (click · Shift+click a range · Ctrl/⌘+click to add),
  // browse the other saved styles — the selected tiles preview each one live — then add the groups to that
  // style, or take them back to the main style. A style that wants a different number of words per
  // caption re-groups just those words (the word timings are kept), so nothing has to be generated again.
  var BUILTIN_MIX = [['wordappear', 'Word Appear'], ['word', 'Slide Up'], ['wordfade', 'Word Fade'], ['karaoke', 'Karaoke'], ['hormozi', 'Creator Caps'], ['gaming', 'Gaming'], ['boxed', 'With Background'], ['minimal', 'Minimal'], ['type', 'Typewriter'], ['bounce', 'Bounce'], ['rise', 'Blur Rise'], ['none', 'Static']];
  function openMix() {
    if (!rv || rv.mix) return;
    var mx = rv.mix = { sel: [rv.i], anchor: rv.i, prev: null, regroup: true };
    var ov = ckEl('div', 'ck-ovl ck-full mx'); rv.mixEl = ov;
    var head = ckEl('div', 'ck-dlg-head');
    var back = ckEl('button', 'ck-ic'); back.type = 'button'; ckMarkup(back, CK_IC.back); back.title = 'Back to Review'; back.addEventListener('click', closeMix);
    head.appendChild(back); head.appendChild(ckEl('h3', null, 'Mix styles')); ov.appendChild(head);
    var sc = ckEl('div', 'ed-scroll'); ov.appendChild(sc);
    sc.appendChild(ckEl('div', 'rv-hint', 'Pick the groups you want to restyle (Shift+click a range, Ctrl/⌘+click to add). Then click a style below to preview it on them, and Add them to it. “Back to main style” takes them back.'));
    var bar = ckEl('div', 'ed-bar'); var all = ckEl('button', 'mini', 'Select all'); all.type = 'button';
    all.addEventListener('click', function () { mx.sel = caps().map(function (c, i) { return i; }); drawMix(); });
    mx.count = ckEl('span', 'ed-lab', ''); bar.appendChild(all); bar.appendChild(mx.count); sc.appendChild(bar);
    mx.grid = ckEl('div', 'mx-grid'); sc.appendChild(mx.grid);
    sc.appendChild(ckEl('div', 'rv-sub', 'Styles'));
    mx.styles = ckEl('div', 'mx-styles'); sc.appendChild(mx.styles);
    var rg = ckEl('div', 'ed-optrow ed-optrow-inline'); rg.appendChild(ckEl('div', 'ed-lab', 'Re-group the words to fit the style'));
    rg.appendChild(ckSwitch(true, function (v) { mx.regroup = v; })); sc.appendChild(rg);
    var foot = ckEl('div', 'rv-btns mx-foot');
    mx.addBtn = ckEl('button', 'gen', 'Add to this style'); mx.addBtn.type = 'button'; mx.addBtn.addEventListener('click', function () { applyMix(false); });
    mx.delBtn = ckEl('button', 'mini', 'Reset to main style'); mx.delBtn.type = 'button'; mx.delBtn.addEventListener('click', function () { applyMix(true); });
    mx.clr = ckEl('button', 'mini', 'Cancel preview'); mx.clr.type = 'button'; mx.clr.addEventListener('click', function () { mx.prev = null; drawMix(); });
    foot.appendChild(mx.addBtn); foot.appendChild(mx.delBtn); foot.appendChild(mx.clr); sc.appendChild(foot);
    root.appendChild(ov);
    drawMix(); drawStyleList();
  }
  function closeMix() { if (rv && rv.mixEl) { rv.mixEl.remove(); rv.mixEl = null; rv.mix = null; goTo(rv.i, true); refreshAll(); } }

  function mixLabel(c) {
    if (c.styleAnim) {
      if (String(c.styleAnim).indexOf('preset:') === 0) return String(c.styleAnim).slice(7);
      var b = BUILTIN_MIX.filter(function (x) { return x[0] === c.styleAnim; })[0]; return b ? b[1] : c.styleAnim;
    }
    var en = ckStyleEntry(c); return en ? en.spec.name : ckMainName();
  }
  function drawTileFor(cv2, c, target) {
    // target: null = the caption's own style · {spec, entry} · {anim, name}
    var cx = cv2.getContext('2d'); cx.fillStyle = '#000'; cx.fillRect(0, 0, cv2.width, cv2.height);
    var W = rv.W, H = rv.H, spec, opts, anim = null;
    if (target && target.anim) anim = target.name;
    else if (!target && c.styleAnim) anim = mixLabel(c);
    else {
      var en = target ? target.entry : ckStyleEntry(c); spec = ckMainSpec();
      if (en) { spec = Object.assign({}, en.spec); spec.scale = (ckMainSpec() && ckMainSpec().scale) || 1; spec.pos = (ckMainSpec() && ckMainSpec().pos) || { x: 0, y: 0 }; }      // same scale and place as the main style
      opts = ckSceneOpts(en || null);
    }
    if (anim) {
      cx.fillStyle = '#fff'; cx.font = '600 ' + Math.round(cv2.height * 0.2) + 'px Arial'; cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.fillText(c.text.length > 28 ? c.text.slice(0, 27) + '…' : c.text, cv2.width / 2, cv2.height * 0.42);
      cx.fillStyle = '#9a9aa0'; cx.font = '11px Arial'; cx.fillText('built-in · ' + anim, cv2.width / 2, cv2.height * 0.78); return;
    }
    try {
      var cap = ckCapForScene(c), sc = StyleEngine.buildScene(spec, cap, W, H, Object.assign({}, opts, { posY: 'center', dx: 0, dy: 0 })), b = sc.bbox;
      if (!b.w) return;
      var k = Math.min(cv2.width / (b.w * 1.15), cv2.height / (b.h * 1.3));
      cx.save(); cx.translate(cv2.width / 2 - (b.x + b.w / 2) * k, cv2.height / 2 - (b.y + b.h / 2) * k);
      var rev = ckSyncRev(StyleEngine.revealTimes(cap, sc.n, 0, 99)), t = (rev.length ? rev[rev.length - 1] : 0) + 0.6;
      StyleEngine.draw(cx, sc, t, { rev: rev, tOut: t + 5 }, k, {}); cx.restore();
    } catch (e) {}
  }
  function drawMix() {
    var mx = rv.mix; if (!mx) return;
    mx.grid.textContent = '';
    var cs = caps();
    cs.forEach(function (c, i) {
      var on = mx.sel.indexOf(i) >= 0, b = ckEl('button', 'mx-tile' + (on ? ' sel' : '')); b.type = 'button';
      var cv2 = ckEl('canvas'); cv2.width = 200; cv2.height = 96; b.appendChild(cv2);
      var pv = on && mx.prev ? mx.prev : null;
      b.appendChild(ckEl('div', 'mx-lab', (i + 1) + ' · ' + (pv ? (pv.entry ? pv.entry.spec.name : pv.name) + ' (preview)' : mixLabel(c))));
      if (c.styleId || c.styleAnim) {
        var rs = ckEl('span', 'mx-reset', '↺ Reset'); rs.title = 'Take this group back to the main style';
        rs.addEventListener('click', function (ev) { ev.stopPropagation(); snapshot(); delete c.styleId; delete c.styleAnim; commit(rv.i); drawMix(); drawStyleList(); });
        b.appendChild(rs);
      }
      b.addEventListener('click', function (ev) {
        if (ev.shiftKey) { var a = mx.anchor == null ? i : mx.anchor, lo = Math.min(a, i), hi = Math.max(a, i); mx.sel = []; for (var q = lo; q <= hi; q++) mx.sel.push(q); }
        else if (ev.ctrlKey || ev.metaKey) { var at = mx.sel.indexOf(i); if (at >= 0) mx.sel.splice(at, 1); else mx.sel.push(i); mx.anchor = i; }
        else { mx.sel = [i]; mx.anchor = i; }
        drawMix();
      });
      mx.grid.appendChild(b);
      drawTileFor(cv2, c, pv);
    });
    mx.count.textContent = mx.sel.length + ' of ' + cs.length + ' groups selected';
    mx.addBtn.disabled = !mx.sel.length || !mx.prev;
    mx.delBtn.disabled = !mx.sel.some(function (i) { return cs[i] && (cs[i].styleId || cs[i].styleAnim); });
    mx.clr.hidden = !mx.prev;
    mx.addBtn.textContent = mx.prev ? 'Add ' + mx.sel.length + ' group' + (mx.sel.length === 1 ? '' : 's') + ' to ' + (mx.prev.entry ? mx.prev.entry.spec.name : mx.prev.name) : 'Add to this style';
  }
  function drawStyleList() {
    var mx = rv.mix; if (!mx) return; mx.styles.textContent = '';
    function row(title, sub, paint, onPick, active, imgSrc) {
      var b = ckEl('button', 'mx-style' + (active ? ' on' : '')); b.type = 'button';
      var cv2 = null;
      if (imgSrc) {
        // built-in motion: its own animated preview (the same clip the style cards use)
        var im = ckEl('img', 'mx-img'); im.alt = title; im.src = imgSrc; im.draggable = false; b.appendChild(im);
      } else {
        cv2 = ckEl('canvas'); cv2.width = 240; cv2.height = 64; b.appendChild(cv2);
      }
      var t = ckEl('div', 'mx-st'); t.appendChild(ckEl('b', null, title)); if (sub) t.appendChild(ckEl('span', null, sub)); b.appendChild(t);
      b.addEventListener('click', onPick); mx.styles.appendChild(b);
      if (cv2) {
        try { paint(cv2, 99); } catch (e) {}
        // hover plays the style (its words appearing one after another), leaving restores the finished frame
        var raf = 0;
        b.addEventListener('mouseenter', function () {
          var t0 = performance.now(); cancelAnimationFrame(raf);
          (function f() { var tt = (performance.now() - t0) / 1000; try { paint(cv2, tt); } catch (e) {} if (tt < 2.6) raf = requestAnimationFrame(f); else try { paint(cv2, 99); } catch (e2) {} })();
        });
        b.addEventListener('mouseleave', function () { cancelAnimationFrame(raf); try { paint(cv2, 99); } catch (e) {} });
      }
    }
    var lib = (typeof StyleUI !== 'undefined') ? StyleUI.list() : [];
    lib.forEach(function (en) {
      if (!en.ok) return;
      var main = en.id === state.style.specId;
      row(en.spec.name, main ? 'Main style' : (en.spec.grouping && en.spec.grouping.words ? en.spec.grouping.words + ' words per caption' : ''),
          function (cv2, tt) { try { StyleLib.drawTile(cv2, en.spec, tt == null ? 99 : tt, 0.1); } catch (e) {} },
          function () { mx.prev = main ? null : { entry: en }; drawStyleList(); drawMix(); }, mx.prev && mx.prev.entry && mx.prev.entry.id === en.id);
    });
    // complete looks: the built-in looks and the ones you saved in Customize (font, size, colours, outline and motion together)
    var looks = (typeof ckPresetList === 'function') ? ckPresetList() : [];
    looks.forEach(function (p) {
      var key = 'preset:' + p.name;
      row(p.name, p.desc || 'look', function (cv2) {
        var cx = cv2.getContext('2d'), s2 = p.style || {}; cx.fillStyle = '#000'; cx.fillRect(0, 0, cv2.width, cv2.height);
        cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.font = '800 26px ' + (s2.fontFamily ? '"' + s2.fontFamily + '", ' : '') + 'Arial, sans-serif';
        var tx = s2.textCase === 'upper' ? 'AA' : 'Aa';
        if (s2.strokeOn) { cx.lineWidth = s2.strokeWeight === 'bold' ? 6 : 3; cx.strokeStyle = s2.strokeColor || '#000'; cx.strokeText(tx + ' ' + tx, cv2.width / 2, cv2.height / 2); }
        cx.fillStyle = s2.textColor || '#fff'; cx.fillText(tx, cv2.width / 2 - 22, cv2.height / 2);
        cx.fillStyle = s2.highlightColor || s2.textColor || '#fff'; cx.fillText(tx, cv2.width / 2 + 22, cv2.height / 2);
      }, function () { mx.prev = { anim: key, name: p.name }; drawStyleList(); drawMix(); }, mx.prev && mx.prev.anim === key);
    });
    BUILTIN_MIX.forEach(function (b) {
      row(b[1], 'built-in motion', null,
          function () { mx.prev = { anim: b[0], name: b[1] }; drawStyleList(); drawMix(); }, mx.prev && mx.prev.anim === b[0], 'assets/style-previews/' + b[0] + '.webp');
    });
  }

  // contiguous runs of selected indices
  function runsOf(sel) {
    var a = sel.slice().sort(function (x, y) { return x - y; }), out = [], cur = null;
    a.forEach(function (i) { if (cur && i === cur[1] + 1) cur[1] = i; else { cur = [i, i]; out.push(cur); } });
    return out;
  }
  function groupWordsFor(flat, target) {
    // how many words per caption the target style wants (saved styles say so; built-ins use the Set-up grouping)
    var n = target && target.entry && target.entry.spec.grouping && target.entry.spec.grouping.words;
    if (!target) { var ms = state.style.animation === 'spec' ? state.style.spec : null; n = ms && ms.grouping && ms.grouping.words; }
    if (n) return _groupForLook(flat, n);
    // Set-up grouping: follow the original captions the words came from
    var base = state._baseCaptions || [], out = [], curB = -1, cur = null;
    flat.forEach(function (w) {
      var bi = -1;
      for (var q = 0; q < base.length; q++) if (w.start >= base[q].startTime - 0.001 && w.start <= base[q].endTime + 0.001) { bi = q; break; }
      if (bi < 0 || bi !== curB || !cur) { cur = { id: 0, words: [], text: '', startTime: 0, endTime: 0 }; out.push(cur); curB = bi; }
      cur.words.push(w);
    });
    out.forEach(function (c) { c.text = c.words.map(function (w) { return w.word; }).join(' '); c.startTime = Math.max(0, c.words[0].start - CAPTION_TIMING.LEAD_IN); c.endTime = c.words[c.words.length - 1].end + CAPTION_TIMING.TAIL_PAD; });
    return out;
  }
  function applyMix(remove) {
    var mx = rv.mix; if (!mx || !mx.sel.length) return;
    var target = remove ? null : mx.prev; if (!remove && !target) return;
    snapshot();
    var cs = caps(), runs = runsOf(mx.sel).sort(function (a, b) { return b[0] - a[0]; });      // from the end so indexes stay valid
    var first = 0;
    runs.forEach(function (r) {
      var seg = cs.slice(r[0], r[1] + 1), flat = [];
      seg.forEach(function (c) { (c.words || []).forEach(function (w) { flat.push({ word: w.word, start: w.start, end: w.end }); }); });
      var made = null;
      if (mx.regroup && flat.length) { try { made = groupWordsFor(flat, target); } catch (e) { made = null; } }
      if (!made || !made.length) {
        // keep the groups as they are, only their style changes
        seg.forEach(function (c) { stamp(c, target); }); first = r[0]; return;
      }
      made.forEach(function (c, qi) { c.id = String(seg[0].id) + 'm' + qi + Math.floor(Math.random() * 1e4); stamp(c, target); });
      cs.splice.apply(cs, [r[0], seg.length].concat(made)); first = r[0];
    });
    for (var q = 0; q < cs.length - 1; q++) { var gap = cs[q + 1].startTime - cs[q].endTime; if (gap > 0 && gap <= CAPTION_TIMING.MAX_GAP_FILL) cs[q].endTime = cs[q + 1].startTime; else if (cs[q].endTime > cs[q + 1].startTime) cs[q].endTime = Math.max(cs[q].startTime + CAPTION_TIMING.MIN_DUR, cs[q + 1].startTime); }
    mx.sel = []; mx.prev = null; rv.i = Math.min(first, cs.length - 1);
    state._baseCaptions = state._baseCaptions || cs;
    commit(rv.i); drawMix(); drawStyleList();
    showToast('success', remove ? 'Back on the main style' : 'Style applied', remove ? '' : 'The selected groups now use ' + (target.entry ? target.entry.spec.name : target.name) + '.');
  }
  function stamp(c, target) {
    delete c.styleId; delete c.styleAnim;
    if (target && target.entry) c.styleId = target.entry.id; else if (target && target.anim) c.styleAnim = target.anim;
    c.ov = c.ov && (c.ov.dx || c.ov.dy) ? { dx: c.ov.dx, dy: c.ov.dy } : undefined;       // word-level edits belonged to the old look
  }

  // ── chips ──
  function renderChips() {
    var c = curCap(), box = els.chips; box.textContent = '';
    els.prevTxt.textContent = rv.i > 0 ? '‹ ' + caps()[rv.i - 1].text : '';
    els.nextTxt.textContent = rv.i < caps().length - 1 ? caps()[rv.i + 1].text + ' ›' : '';
    if (!c) return;
    var emph = (c.emphUser && c.emph) ? c.emph : EmphasisWords.pick(c.text);
    c.words.forEach(function (w, k) {
      if (rv.editing === k) {
        var inp = ckEl('input', 'rv-edit'); inp.value = w.word; box.appendChild(inp); inp.focus(); inp.select();
        inp.addEventListener('keydown', function (ev) { ev.stopPropagation(); if (ev.key === 'Enter') editWord(k, inp.value); if (ev.key === 'Escape') { rv.editing = -1; renderChips(); } });
        inp.addEventListener('blur', function () { if (rv.editing === k) editWord(k, inp.value); });
        return;
      }
      var picked = pickedWords(), inRange = picked.indexOf(k) >= 0;
      var b = ckEl('button', 'rv-chip' + (inRange ? ' on' : '') + (emph.indexOf(k) >= 0 ? ' key' : '') + ((c.br || []).indexOf(k) >= 0 ? ' br' : ''), w.word); b.type = 'button';
      b.addEventListener('click', function (ev) {
        rv.shape = null;
        if (ev.ctrlKey || ev.metaKey) {
          var ids = pickedWords(), at = ids.indexOf(k);
          if (at >= 0) ids.splice(at, 1); else ids.push(k);
          ids.sort(function (a, b) { return a - b; });
          rv.range = null; rv.sel = ids.length ? ids[0] : -1; rv.moveSet = ids.slice(1);
        } else if (ev.shiftKey && rv.sel >= 0 && rv.sel !== k) {
          rv.moveSet = []; rv.range = [Math.min(rv.sel, k), Math.max(rv.sel, k)];
        } else { rv.range = null; rv.moveSet = []; rv.sel = rv.sel === k ? -1 : k; }
        renderChips(); paint();
      });
      b.addEventListener('dblclick', function () { rv.editing = k; renderChips(); });
      b.addEventListener('contextmenu', function (ev) {
        ev.preventDefault(); ev.stopPropagation();
        var inR = rv.range && k >= rv.range[0] && k <= rv.range[1];
        if (!inR) { rv.range = null; rv.shape = null; rv.sel = k; renderChips(); paint(); }
        showCtx(ev.clientX, ev.clientY);
      });
      box.appendChild(b);
    });
    var pickedNow = pickedWords(), has = rv.sel >= 0, many = pickedNow.length > 1;
    var contiguousNow = many && pickedNow.every(function (q, i) { return i === 0 || q === pickedNow[i - 1] + 1; });
    var rgNow = contiguousNow ? [pickedNow[0], pickedNow[pickedNow.length - 1]] : rangeOf();
    els.acts.classList.toggle('on', has);
    els.btn.group.disabled = !has || (many && !contiguousNow) || (rgNow && rgNow[0] <= 0 && rgNow[1] >= c.words.length - 1);
    els.btn.one.hidden = !contiguousNow; els.btn.own.hidden = !contiguousNow;
    renderSel(); renderList();
    // Word-transfer / split / delete controls operate on one word only. Do not
    // silently apply them to just the primary word when a group is selected.
    els.btn.prev.disabled = !has || many || rv.i === 0;
    els.btn.next.disabled = !has || many || rv.i >= caps().length - 1;
    els.btn.split.disabled = !has || many || rv.sel <= 0;
    els.btn.br.disabled = !has || many || rv.sel <= 0;
    els.btn.key.disabled = !has || many; els.btn.edit.disabled = !has || many; els.btn.del.disabled = !has || many;
    els.btn.join.disabled = rv.i >= caps().length - 1;
    if (els.side) els.side.sync();
  }

  function refreshAll() { if (!rv) return; buildScene(); renderChips(); paint(); }

  // ── interactions ──
  function onKey(ev) {
    if (!rv) return;
    var a = ev.target || document.activeElement;
    var tag = a && a.tagName ? String(a.tagName).toUpperCase() : '';
    var type = a && a.type ? String(a.type).toLowerCase() : '';
    var typing = !!(a && (a.isContentEditable || tag === 'TEXTAREA' || tag === 'SELECT' ||
      (tag === 'INPUT' && ['text', 'search', 'number', 'email', 'url', 'tel', 'password'].indexOf(type) >= 0)));
    var kk = (ev.key || '').toLowerCase();
    var mod = ev.ctrlKey || ev.metaKey;
    if (mod && !typing && (kk === 'z' || kk === 'y' || ev.keyCode === 90 || ev.keyCode === 89)) {
      ev.preventDefault(); ev.stopPropagation(); if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
      if (kk === 'y' || ev.keyCode === 89 || ev.shiftKey) redo(); else undo(); return;
    }
    if (ev.key === 'Escape') { if (typing) { a.blur(); return; } close(); return; }
    if (typing) return;
    if (ev.key === 'ArrowLeft') { stop(); goTo(rv.i - 1); ev.preventDefault(); }
    else if (ev.key === 'ArrowRight') { stop(); goTo(rv.i + 1); ev.preventDefault(); }
    else if (ev.key === ' ') { play(); ev.preventDefault(); }
    else if (ev.key === '[') movePrev();
    else if (ev.key === ']') moveNext();
    else if (ev.key === 'Enter') split();
    else if (ev.key.toLowerCase() === 'b') lineBreak();
    else if (ev.key.toLowerCase() === 'k') toggleKey();
  }
  function setPos(p) {
    if (!state.style || state.style.position === p) return;
    snapshot();
    state.style.position = p;
    try { if (typeof _applyStyleToUI === 'function') _applyStyleToUI(); } catch (e) {}
    root.querySelectorAll('.rv-pos button').forEach(function (b) { b.classList.toggle('on', b.dataset.p === p); });
    refreshAll();
  }
  function toComp(ev) { var r = cv.getBoundingClientRect(); return { x: (ev.clientX - r.left) / r.width * rv.W, y: (ev.clientY - r.top) / r.height * rv.H }; }
  // which word of a text run (runs can hold several words) is at comp-x
  function wordAtX(el, x) {
    var boxes = StyleEngine.wordBoxes({ els: [el] }), best = el.wi, dist = Infinity;
    boxes.forEach(function (b) {
      if (x >= b.x0 && x <= b.x1) { best = b.index; dist = 0; }
      else if (dist > 0) { var d = Math.min(Math.abs(x - b.x0), Math.abs(x - b.x1)); if (d < dist) { dist = d; best = b.index; } }
    });
    return best;
  }
  function wireCanvas() {
    cv.addEventListener('pointerdown', function (ev) {
      var c = curCap(); if (!c) return;
      var p = toComp(ev), h = rv.sc ? StyleEngine.hit(rv.sc, p.x, p.y) : null;
      var off = state.style.specOffset || { x: 0, y: 0 }, ov = c.ov || {};
      rv.drag = { x: ev.clientX, y: ev.clientY, h: h, p: p, shift: ev.shiftKey, ox: rv.moveAll ? off.x : (ov.dx || 0), oy: rv.moveAll ? off.y : (ov.dy || 0), moved: false, snap: false,
                  keepSelection: !!(ev.shiftKey || ev.ctrlKey || ev.metaKey), baseSelection: pickedWords() };
      if (rv.layoutEdit && capEditable(curCap())) {
        // A drag that starts on empty canvas draws a marquee instead of silently doing nothing.
        if (!h) {
          rv.drag.layer = 'marquee'; rv.shape = null;
          if (!rv.drag.keepSelection) { rv.sel = -1; rv.range = null; rv.moveSet = []; }
          rv.marquee = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
        }
        else if (h.k === 'text' && (ev.ctrlKey || ev.metaKey)) {
          // Ctrl / Cmd + click toggles one word in the selection, including the primary word.
          var w1 = wordAtX(h, p.x), pickedIds = pickedWords(), at1 = pickedIds.indexOf(w1);
          if (at1 >= 0) pickedIds.splice(at1, 1); else pickedIds.push(w1);
          pickedIds.sort(function (a, b) { return a - b; });
          rv.range = null; rv.sel = pickedIds.length ? pickedIds[0] : -1; rv.moveSet = pickedIds.slice(1);
          rv.drag.layer = 'none'; renderChips(); paint();
        }
        else if (h.k === 'text') {
          var w0 = wordAtX(h, p.x), ids = []; var sp0 = specNow();
          // Shift + click: everything from the picked word to this one joins the group
          if (ev.shiftKey && rv.sel >= 0 && rv.sel !== w0 && !(rv.range && w0 >= rv.range[0] && w0 <= rv.range[1])) rv.range = [Math.min(rv.sel, w0), Math.max(rv.sel, w0)];
          rv.moveSet = rv.moveSet || [];
          var inRange = !!(rv.range && w0 >= rv.range[0] && w0 <= rv.range[1]);
          var inSet = rv.moveSet.indexOf(w0) >= 0 || (w0 === rv.sel && rv.moveSet.length > 0);
          if (inRange) { for (var q0 = rv.range[0]; q0 <= rv.range[1]; q0++) ids.push(q0); }
          else if (rv.unit === 'line') for (var q = h.wi; q < h.wi + (h.wn || 1); q++) ids.push(q); else ids.push(w0);
          if (inRange || inSet) { rv.moveSet.concat(rv.sel >= 0 && rv.moveSet.length ? [rv.sel] : []).forEach(function (m) { if (ids.indexOf(m) < 0) ids.push(m); }); }
          else if (!ev.shiftKey) rv.moveSet = [];
          rv.drag.layer = 'words'; rv.drag.ids = ids; rv.drag.size = Math.max(1, h.size || 40);
          rv.drag.base = ids.map(function (q) {
            var o = ((c.ov && c.ov.words) || {})[q] || {}, wf = (sp0.wordFx && sp0.wordFx[q]) || {};
            return { dx: o.mx != null ? o.mx : (wf.mx || 0), dy: o.my != null ? o.my : (wf.my || 0) };
          });
          if (!inRange && !inSet) { rv.sel = w0; rv.range = null; } rv.shape = null; renderChips();
        } else { rv.drag.layer = 'shape'; rv.drag.id = h.id; rv.drag.size = Math.max(1, h.size || 40); rv.shape = h.id; rv.sel = -1; rv.range = null; renderChips(); }
      }
      try { cv.setPointerCapture(ev.pointerId); } catch (e) {}
    });
    cv.addEventListener('pointermove', function (ev) {
      var d = rv.drag; if (!d) return;
      var dx = ev.clientX - d.x, dy = ev.clientY - d.y;
      if (!d.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      d.moved = true;
      var r = cv.getBoundingClientRect();
      if (d.layer === 'marquee') {
        var mp = toComp(ev);
        rv.marquee = { x0: d.p.x, y0: d.p.y, x1: mp.x, y1: mp.y };
        var mm = rv.marquee, x0 = Math.min(mm.x0, mm.x1), x1 = Math.max(mm.x0, mm.x1), y0 = Math.min(mm.y0, mm.y1), y1 = Math.max(mm.y0, mm.y1);
        var ids = d.keepSelection ? d.baseSelection.slice() : [];
        StyleEngine.wordBoxes(rv.sc).forEach(function (b) {
          if (b.x1 >= x0 && b.x0 <= x1 && b.y1 >= y0 && b.y0 <= y1 && ids.indexOf(b.index) < 0) ids.push(b.index);
        });
        ids.sort(function (a, b) { return a - b; });
        rv.shape = null; rv.range = null; rv.sel = ids.length ? ids[0] : -1; rv.moveSet = ids.slice(1);
        paint(); return;
      }
      if (d.layer) {
        if (d.layer === 'none') return;
        var kk = r.width / rv.W, cdx = dx / kk, cdy = dy / kk, c0 = curCap();
        if (!d.snap) { snapshot(); d.snap = true; }
        var o2 = ovOf(c0);
        if (d.layer === 'words') {
          o2.words = o2.words || {};
          d.ids.forEach(function (q, i) {
            var w = o2.words[q] = o2.words[q] || {};
            // free position: only this word moves — nothing else is re-flowed, re-centred or snapped
            w.mx = Math.max(-8, Math.min(8, Math.round((d.base[i].dx + cdx / d.size) * 1000) / 1000));
            w.my = Math.max(-8, Math.min(8, Math.round((d.base[i].dy - cdy / d.size) * 1000) / 1000));
          });
        } else {
          o2.shapes = o2.shapes || {}; var sh = o2.shapes[d.id] = o2.shapes[d.id] || {};
          if (d.bx == null) { d.bx = sh.dx || 0; d.by = sh.dy || 0; }
          sh.dx = Math.max(-6, Math.min(6, Math.round((d.bx + cdx / d.size) * 100) / 100)); sh.dy = Math.max(-6, Math.min(6, Math.round((d.by + cdy / d.size) * 100) / 100));
        }
        rebuildPreviewAtCurrentTime(); return;
      }
      var nx = d.ox + dx / r.width, ny = d.oy + dy / r.height;
      if (ev.shiftKey) { if (Math.abs(nx) < 0.02) nx = 0; if (Math.abs(ny) < 0.012) ny = 0; }      // free movement; Shift snaps to the centre
      nx = Math.max(-0.5, Math.min(0.5, nx)); ny = Math.max(-0.5, Math.min(0.5, ny));
      if (!d.snap) { snapshot(); d.snap = true; }
      if (rv.moveAll) state.style.specOffset = { x: nx, y: ny };
      else {
        // this caption only — its shapes are built from its words, so they move with it
        var o = ovOf(curCap()); o.dx = nx; o.dy = ny;
      }
      rebuildPreviewAtCurrentTime(); updateReset();
    });
    cv.addEventListener('pointerup', function (ev) {
      var d = rv.drag; rv.drag = null; if (!d) return;
      try { cv.releasePointerCapture(ev.pointerId); } catch (e0) {}
      if (d.layer === 'marquee') {
        rv.marquee = null;
        if (!d.moved && !d.keepSelection) { rv.sel = -1; rv.range = null; rv.moveSet = []; }
        renderChips(); paint(); return;
      }
      if (d.moved) { if (!rv.moveAll || d.layer) tidy(curCap()); renderSel(); renderChips(); return; }
      if (d.layer) { renderSel(); paint(); return; }      // Edit layout: a plain click only selects
      // a click: select what is under the pointer
      var h = d.h;
      if (h && h.k === 'text') {
        var k = wordAtX(h, d.p.x); rv.shape = null;
        if (d.shift && rv.sel >= 0 && rv.sel !== k) rv.range = [Math.min(rv.sel, k), Math.max(rv.sel, k)]; else { rv.range = null; rv.sel = k; }
      } else if (h) { rv.shape = h.id; rv.sel = -1; rv.range = null; }
      else { rv.shape = null; rv.sel = -1; rv.range = null; }
      renderChips(); paint();
    });
    cv.addEventListener('pointercancel', function () {
      rv.drag = null; rv.marquee = null; paint(); renderChips();
    });
    cv.addEventListener('wheel', function (ev) { ev.preventDefault(); setSize((ckSceneOpts().blockScale) * (ev.deltaY < 0 ? 1.05 : 1 / 1.05)); }, { passive: false });
    cv.addEventListener('contextmenu', function (ev) {
      ev.preventDefault();
      var p = toComp(ev), h = rv.sc ? StyleEngine.hit(rv.sc, p.x, p.y) : null;
      if (h && h.k === 'text') {
        var k = wordAtX(h, p.x);
        if (!(rv.range && k >= rv.range[0] && k <= rv.range[1])) { rv.range = null; rv.shape = null; rv.sel = k; renderChips(); paint(); }
      }
      showCtx(ev.clientX, ev.clientY);
    });
  }
  function setSize(v) {
    v = Math.max(0.5, Math.min(3, Math.round(v * 100) / 100));
    if (!state.style.specOpts) state.style.specOpts = { anim: true, fade: true, options: {}, blockScale: 1 };
    if (Math.abs((+state.style.specOpts.blockScale || 1) - v) < 0.001) return;
    // Slider/wheel drags are one undoable action, not dozens of tiny steps.
    live(function () { state.style.specOpts.blockScale = v; });
    els.size.value = Math.round(v * 100); els.sizeV.textContent = Math.round(v * 100) + '%';
    try { localStorage.setItem('ck_opts_' + state.style.specId, JSON.stringify(state.style.specOpts)); } catch (e) {}
    updateReset();
  }
  // ── Fonts: every font the style uses; swap any of them for any installed font, live ──
  var CK_ROLE_NAMES = { base: 'Main text', normal: 'Main text', key: 'Key word', keyword: 'Key word', alt: 'Accent', accent: 'Accent', lead: 'Lead-in', tail: 'Tail', hero: 'Hero word' };
  function fontSpec() { var st = state.style || {}; return (st.animation === 'spec' && st.spec) ? st.spec : null; }
  function fontOvOf(role) { var so = state.style && state.style.specOpts; return (so && so.fontOv && so.fontOv[role]) || ''; }
  function setFontOv(role, ps) {
    var st = state.style; if (!st.specOpts) st.specOpts = { anim: true, fade: true, options: {}, blockScale: 1 };
    var so = st.specOpts; so.fontOv = so.fontOv || {};
    if (ps) so.fontOv[role] = ps; else delete so.fontOv[role];
    if (!Object.keys(so.fontOv).length) delete so.fontOv;
  }
  function buildFontsCard() {
    var spec = fontSpec(); if (!spec || !spec.roles) return null;
    var ids = Object.keys(spec.roles).filter(function (k) { return spec.roles[k] && spec.roles[k].font; });
    if (!ids.length) return null;
    var box = ckEl('div', 'rv-fonts'), hd = ckEl('div', 'rv-fonts-h');
    hd.appendChild(ckEl('b', null, 'Fonts'));
    var rst = ckEl('button', 'mini rv-fonts-reset', 'Reset'); rst.type = 'button'; rst.hidden = true; rst.title = 'Back to the style\u2019s own fonts';
    hd.appendChild(rst); box.appendChild(hd);
    var rows = {}, pop = null, popRole = '', popBase = '', hoverT = 0;
    function label(ps) { var c = StyleLib.fontChoices().filter(function (x) { return x.ps === ps; })[0]; return c ? c.label : String(ps || '').replace(/-/g, ' '); }
    function refresh() {
      var any = false;
      ids.forEach(function (id) {
        var ov = fontOvOf(id), ps = ov || spec.roles[id].font, r = rows[id]; if (ov) any = true;
        if (r.nm.textContent !== label(ps)) r.nm.textContent = label(ps);
        r.row.classList.toggle('changed', !!ov); r.row.classList.toggle('miss', !StyleLib.hasFont(ps));
        r.btn.title = StyleLib.hasFont(ps) ? '' : 'This font is not installed on this computer';
      });
      rst.hidden = !any;
    }
    function closePicker(revert) {
      clearTimeout(hoverT);
      if (pop) { if (revert && popRole) { setFontOv(popRole, popBase); rebuildPreviewAtCurrentTime(); } if (pop.parentNode) pop.parentNode.removeChild(pop); pop.row.classList.remove('open'); }
      pop = null; popRole = ''; document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', keys, true);
    }
    function outside(e) { if (pop && !pop.contains(e.target) && !(pop.row.contains(e.target) && e.target.closest && e.target.closest('.rv-font-btn'))) closePicker(true); }
    function keys(e) { if (e.key === 'Escape') { e.stopPropagation(); closePicker(true); } }
    function openPicker(id, r) {
      if (pop && popRole === id) { closePicker(true); return; }
      closePicker(true);
      popRole = id; popBase = fontOvOf(id); var cur = popBase || spec.roles[id].font, choices = StyleLib.fontChoices();
      pop = ckEl('div', 'rv-fontpop'); pop.row = r.row;
      var q = ckEl('input', 'ed-q'); q.placeholder = 'Search all fonts\u2026'; q.spellcheck = false; q.type = 'text';
      var list = ckEl('div', 'rv-fontlist'), more = ckEl('div', 'rv-fontmore');
      pop.appendChild(q); pop.appendChild(list); pop.appendChild(more); r.row.appendChild(pop); r.row.classList.add('open');
      function fill() {
        list.textContent = ''; var f = q.value.toLowerCase().trim(), n = 0, total = 0;
        choices.forEach(function (c) {
          if (f && c.label.toLowerCase().indexOf(f) < 0 && c.ps.toLowerCase().indexOf(f) < 0) return;
          total++; if (n >= 150) return; n++;
          var it = ckEl('button', c.ps === cur ? 'on' : '', c.label + (c.bundled ? '  \u00b7  bundled' : '')); it.type = 'button'; it.setAttribute('data-ps', c.ps); list.appendChild(it);
        });
        more.textContent = total > n ? 'Showing ' + n + ' of ' + total + ' \u2014 type to narrow' : (total ? total + (total === 1 ? ' font' : ' fonts') : 'No font matches');
      }
      function pickOf(e) { var b = e.target && e.target.closest ? e.target.closest('button') : null; return b && b.getAttribute('data-ps'); }
      list.addEventListener('mouseover', function (e) { var ps = pickOf(e); if (!ps) return; clearTimeout(hoverT); hoverT = setTimeout(function () { setFontOv(id, ps === spec.roles[id].font ? '' : ps); rebuildPreviewAtCurrentTime(); }, 110); });
      pop.addEventListener('mouseleave', function () { clearTimeout(hoverT); hoverT = setTimeout(function () { setFontOv(id, popBase); rebuildPreviewAtCurrentTime(); }, 110); });
      list.addEventListener('click', function (e) {
        var ps = pickOf(e); if (!ps) return; clearTimeout(hoverT);
        setFontOv(id, popBase);                                   // undo any hover preview first so history records the true "before"
        closePicker(false);
        live(function () { setFontOv(id, ps === spec.roles[id].font ? '' : ps); }); refresh();
      });
      q.addEventListener('input', fill);
      q.addEventListener('keydown', function (e) { if (e.key === 'Enter') { var first = list.querySelector('button'); if (first) first.click(); } });
      fill(); setTimeout(function () { q.focus(); try { pop.scrollIntoView({ block: 'nearest' }); } catch (e) {} }, 0);
      document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', keys, true);
    }
    ids.forEach(function (id) {
      var row = ckEl('div', 'rv-font-row'), role = ckEl('span', 'rv-font-role', CK_ROLE_NAMES[id] || (id.charAt(0).toUpperCase() + id.slice(1)));
      var btn = ckEl('button', 'rv-font-btn'); btn.type = 'button'; var nm = ckEl('span', 'rv-font-name'); btn.appendChild(nm);
      row.appendChild(role); row.appendChild(btn); box.appendChild(row);
      rows[id] = { row: row, btn: btn, nm: nm };
      btn.addEventListener('click', function () { openPicker(id, rows[id]); });
    });
    rst.addEventListener('click', function () { closePicker(true); live(function () { if (state.style.specOpts) delete state.style.specOpts.fontOv; }); refresh(); });
    els.fontsRefresh = refresh; els.fontsClose = function () { closePicker(true); };
    refresh(); return box;
  }

  function updateReset() {
    var off = state.style.specOffset || { x: 0, y: 0 }, bs = (state.style.specOpts && state.style.specOpts.blockScale) || 1;
    els.reset.hidden = !(off.x || off.y || bs !== 1);
  }

  // ── build DOM ──
  function build() {
    root = ckEl('div', 'ck-ovl ck-full');
    var head = ckEl('div', 'ck-dlg-head');
    var back = ckEl('button', 'ck-ic'); back.type = 'button'; ckMarkup(back, CK_IC.back); back.title = 'Back'; back.addEventListener('click', close);
    head.appendChild(back); head.appendChild(ckEl('h3', null, 'Review captions'));
    var style = ckEl('button', 'mini', ckMainName()); style.type = 'button'; style.title = 'Change style';
    style.addEventListener('click', function () { close(); goToStep(1); });
    head.appendChild(style);
    var mixB = ckEl('button', 'mini', 'Mix styles'); mixB.type = 'button'; mixB.title = 'Give different groups of captions a different style'; mixB.addEventListener('click', openMix);
    head.appendChild(mixB); root.appendChild(head);

    var scroll = ckEl('div', 'ed-scroll'); root.appendChild(scroll);
    // the live preview + transport stay pinned to the top while the rest scrolls
    var pin = ckEl('div', 'rv-pin'); scroll.appendChild(pin);
    var stage = ckEl('div', 'ed-stage'); cv = ckEl('canvas', 'ed-canvas'); ctx = cv.getContext('2d'); stage.appendChild(cv); pin.appendChild(stage);
    var sideBar = buildSideBar(); stage.appendChild(sideBar.el); els.side = sideBar;

    // transport
    var tr = ckEl('div', 'rv-tr');
    function ib(svg, title, fn) { var b = ckEl('button', 'ck-ic'); b.type = 'button'; ckMarkup(b, svg); b.title = title; b.addEventListener('click', fn); tr.appendChild(b); return b; }
    ib(CK_IC.prev, 'Previous caption (←)', function () { stop(); goTo(rv.i - 1); });
    els.play = ib(CK_IC.play, 'Play / pause (Space)', play);
    ib(CK_IC.next, 'Next caption (→)', function () { stop(); goTo(rv.i + 1); });
    els.scrub = ckEl('input', 'rv-scrub'); els.scrub.type = 'range'; els.scrub.min = 0; els.scrub.step = 0.01; els.scrub.max = 1; els.scrub.value = 0;
    els.scrub.addEventListener('input', function () {
      stop(); var T = parseFloat(els.scrub.value), idx = indexAt(T);
      if (idx !== rv.i) { rv.i = idx; rv.sel = -1; buildScene(); renderChips(); updateCounter(); }
      rv.T = T; els.time.textContent = fmt(T); paint();
    });
    tr.appendChild(els.scrub); els.time = ckEl('span', 'rv-time', '0:00.0'); tr.appendChild(els.time);
    pin.appendChild(tr);

    // position + size
    var bar = ckEl('div', 'ed-bar');
    bar.appendChild(ckEl('span', 'ed-lab', 'Place'));
    var pos = ckEl('div', 'ed-seg ed-pos rv-pos');
    ['top', 'center', 'bottom'].forEach(function (p) {
      var b = ckEl('button', (state.style.position || 'bottom') === p ? 'on' : ''); b.type = 'button'; b.title = p === 'center' ? 'Center of comp' : p.charAt(0).toUpperCase() + p.slice(1); b.dataset.p = p; ckMarkup(b, CK_IC[p]);
      b.addEventListener('click', function () { setPos(p); }); pos.appendChild(b);
    });
    bar.appendChild(pos);
    var sz = ckEl('div', 'rv-size'); els.size = ckEl('input'); els.size.type = 'range'; els.size.min = 50; els.size.max = 300; els.size.step = 1;
    var bs = (state.style.specOpts && state.style.specOpts.blockScale) || 1; els.size.value = Math.round(bs * 100);
    els.sizeV = ckEl('span', 'ed-v', Math.round(bs * 100) + '%');
    els.size.addEventListener('input', function () { setSize(parseFloat(els.size.value) / 100); });
    sz.appendChild(ckEl('span', 'ed-lab', 'Size')); sz.appendChild(els.size); sz.appendChild(els.sizeV); bar.appendChild(sz);
    els.reset = ckEl('button', 'mini', 'Reset'); els.reset.type = 'button'; els.reset.title = 'Reset size and position';
    els.reset.addEventListener('click', function () {
      var c = curCap(), off = state.style.specOffset || { x: 0, y: 0 }, bs = (state.style.specOpts && state.style.specOpts.blockScale) || 1;
      if (!off.x && !off.y && bs === 1) return;
      snapshot(); if (c && c.ov && c.ov._hcAutoBreaks) unlockReviewLineBreaks(c);
      state.style.specOffset = { x: 0, y: 0 }; state.style.specOpts.blockScale = 1;
      try { localStorage.setItem('ck_opts_' + state.style.specId, JSON.stringify(state.style.specOpts)); } catch (e) {}
      els.size.value = 100; els.sizeV.textContent = '100%'; rebuildPreviewAtCurrentTime(); updateReset();
    });
    bar.appendChild(els.reset);
    scroll.appendChild(bar);
    var bar2 = ckEl('div', 'ed-bar'); bar2.appendChild(ckEl('span', 'ed-lab', 'Drag moves'));
    var mv = ckEl('div', 'ed-seg');
    [['one', 'This caption', 'Only this caption moves — its shapes move with it'], ['all', 'All captions', 'Every caption moves together']].forEach(function (m) {
      var b = ckEl('button', (m[0] === 'all') === rv.moveAll ? 'on' : '', m[1]); b.type = 'button'; b.title = m[2];
      b.addEventListener('click', function () { rv.moveAll = m[0] === 'all'; try { localStorage.setItem('ck_rv_move', m[0]); } catch (e) {} mv.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); }); });
      mv.appendChild(b);
    });
    bar2.appendChild(mv); scroll.appendChild(bar2);
    scroll.appendChild(buildFxBar());
    var bar3 = ckEl('div', 'ed-bar rv-layoutbar');
    bar3.appendChild(ckEl('span', 'ed-lab', 'Edit layout'));
    var un = ckEl('div', 'ed-seg'); un.hidden = true;
    [['word', 'One word', 'Drag a single word'], ['line', 'Whole line', 'Drag the whole text line you grab']].forEach(function (m) {
      var b = ckEl('button', rv.unit === m[0] ? 'on' : '', m[1]); b.type = 'button'; b.title = m[2];
      b.addEventListener('click', function () { rv.unit = m[0]; un.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); }); });
      un.appendChild(b);
    });
    var sw = ckSwitch(false, function (v) { setLayoutEdit(v); });
    els.layoutSw = sw; els.layoutUn = un; els.layoutMv = mv; els.layoutNote = null;
    bar3.appendChild(sw); bar3.appendChild(un);
    els.layoutNote = ckEl('div', 'ed-note', 'Turn on to move single words and shapes instead of the whole caption. Shift + click: a range, Ctrl / Cmd + click: add a word — they move together.');
    bar3.appendChild(els.layoutNote);
    scroll.appendChild(bar3);
    els.fontsRefresh = null; els.fontsClose = null;
    var fontsCard = buildFontsCard(); if (fontsCard) scroll.appendChild(fontsCard);

    // caption nav + chips
    var nav = ckEl('div', 'rv-nav'); els.count = ckEl('b', null, ''); nav.appendChild(els.count);
    els.undo = ckEl('button', 'ck-ic'); els.undo.type = 'button'; ckMarkup(els.undo, CK_IC.undo); els.undo.title = 'Undo (Ctrl/⌘+Z)'; els.undo.disabled = true; els.undo.addEventListener('click', undo);
    els.redo = ckEl('button', 'ck-ic'); els.redo.type = 'button'; els.redo.textContent = '↷'; els.redo.title = 'Redo (Ctrl/⌘+Shift+Z)'; els.redo.disabled = true; els.redo.addEventListener('click', redo);
    nav.appendChild(els.undo); nav.appendChild(els.redo); scroll.appendChild(nav);
    els.prevTxt = ckEl('div', 'rv-ctx'); scroll.appendChild(els.prevTxt);
    els.chips = ckEl('div', 'rv-chips'); scroll.appendChild(els.chips);
    els.nextTxt = ckEl('div', 'rv-ctx'); scroll.appendChild(els.nextTxt);
    scroll.appendChild(ckEl('div', 'rv-hint', 'Click a word or shape on the preview (or tap a word here) to restyle it. Shift+click a second word to select a range. Double-click a word to edit its text. Drag the preview to move the caption.'));

    els.acts = ckEl('div', 'rv-acts'); els.btn = {};
    function ab(key, label, title, fn) { var b = ckEl('button', 'mini', label); b.type = 'button'; b.title = title; b.addEventListener('click', fn); els.acts.appendChild(b); els.btn[key] = b; }
    ab('prev', '← Previous', 'Move this word and the ones before it to the previous caption  [ [ ]', movePrev);
    ab('next', 'Next →', 'Move this word and the ones after it to the next caption  [ ] ]', moveNext);
    ab('split', 'Split here', 'Start a new caption at this word  [Enter]', split);
    ab('br', 'Line break', 'Break the line before this word  [B]', lineBreak);
    ab('key', '★ Key word', 'Make this the emphasised word  [K]', toggleKey);
    ab('edit', 'Edit', 'Change the text', function () { if (rv.sel >= 0) { rv.editing = rv.sel; renderChips(); } });
    ab('del', 'Delete', 'Remove this word', delWord);
    ab('join', 'Join next', 'Merge with the next caption', joinNext);
    ab('group', 'Own caption', 'Make the selected word(s) a caption of their own  (Shift+click to select several)', groupWords);
    ab('one', 'Keep on one line', 'Put the selected range on a single line', oneLine);
    ab('own', 'Own line', 'Give the selected range a line of its own', ownLine);
    scroll.appendChild(els.acts);
    els.sel = ckEl('div', 'rv-sel'); scroll.appendChild(els.sel);

    var lst = ckEl('details', 'ed-opts rv-listwrap'); lst.appendChild(ckEl('summary', null, 'All captions — pick, or Shift+click to select several and merge'));
    els.list = ckEl('div', 'rv-list'); lst.appendChild(els.list);
    els.merge = ckEl('button', 'mini rv-merge', 'Merge'); els.merge.type = 'button'; els.merge.hidden = true; els.merge.addEventListener('click', mergeCaps); lst.appendChild(els.merge);
    scroll.appendChild(lst);

    var foot = ckEl('div', 'ck-dlg-foot');
    var add = ckEl('button', 'gen ck-save ck-add'); add.type = 'button'; add.appendChild(ckEl('span', null, 'Add to comp'));
    add.addEventListener('click', function () { close(); if (typeof placeOnTimeline === 'function') placeOnTimeline(); });
    foot.appendChild(add); root.appendChild(foot);

    document.body.appendChild(root);
    wireCanvas(); updateReset();
  }

  return { open: open, close: close, syncButton: syncButton, isOpen: function () { return !!rv; } };
})();
