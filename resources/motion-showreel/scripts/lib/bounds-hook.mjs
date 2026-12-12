// Runs inside the page (render.mjs --bounds-check installs it before any page script). Self-contained:
// it is serialised into the page, so it may not use anything from this module's scope.
//
// Records the on-canvas bounding box of every painted graphics operation, for the overflow audit:
//   • Canvas 2D: fillRect / strokeRect / fill / stroke (current path bbox) / drawImage destination.
//     Paths are tracked from moveTo / lineTo / curves / arc / ellipse / rect; a rotated shape uses its
//     transformed AABB (conservative). drawImage(canvas) carries the source canvas's boxes along, so
//     content drawn into an offscreen buffer and pasted is still found.
//   • SVG: visible shape elements (text is handled by the text hook).
// Saved/restored clip state is tracked; a clipped shape is marked and the audit does not call it cut
// (the actual clip may be anywhere). Blind spots: WebGL, text baked into images, canvas patterns.
export function boundsHook() {
  const boxes = new WeakMap();
  const paths = new WeakMap();
  const list = c => { let l = boxes.get(c); if (!l) boxes.set(c, (l = [])); return l; };
  const pathOf = c => { let p = paths.get(c); if (!p) paths.set(c, (p = { empty: true, bad: false })); return p; };
  const isCanvas = s => (typeof HTMLCanvasElement !== 'undefined' && s instanceof HTMLCanvasElement) || (typeof OffscreenCanvas !== 'undefined' && s instanceof OffscreenCanvas);
  const styleAlpha = style => {
    if (typeof style !== 'string') return 1;
    let m = /rgba?\(([^)]+)\)/i.exec(style) || /hsla?\(([^)]+)\)/i.exec(style);
    if (m) {
      const parts = m[1].split(/[ ,/]+/).filter(Boolean);
      if (parts.length < 4) return 1;
      let a = String(parts[3]).trim();
      a = a.endsWith('%') ? parseFloat(a) / 100 : parseFloat(a);
      return Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 1;
    }
    m = /^#([0-9a-f]{8})$/i.exec(style);
    return m ? parseInt(m[1].slice(6), 16) / 255 : 1;
  };
  const protos = [self.CanvasRenderingContext2D, self.OffscreenCanvasRenderingContext2D].filter(Boolean).map(k => k.prototype);
  for (const P of protos) {
    const o = {
      save: P.save, restore: P.restore, clip: P.clip,
      beginPath: P.beginPath, moveTo: P.moveTo, lineTo: P.lineTo,
      bezierCurveTo: P.bezierCurveTo, quadraticCurveTo: P.quadraticCurveTo,
      arc: P.arc, ellipse: P.ellipse, rect: P.rect, roundRect: P.roundRect,
      fill: P.fill, stroke: P.stroke, fillRect: P.fillRect, strokeRect: P.strokeRect,
      drawImage: P.drawImage, clearRect: P.clearRect,
    };
    P.save = function () { (this.__bcs || (this.__bcs = [])).push(!!this.__bclip); return o.save.apply(this, arguments); };
    P.restore = function () { if (this.__bcs && this.__bcs.length) this.__bclip = this.__bcs.pop(); return o.restore.apply(this, arguments); };
    P.clip = function () { this.__bclip = true; return o.clip.apply(this, arguments); };
    P.beginPath = function () { paths.set(this, { empty: true, bad: false }); return o.beginPath.apply(this, arguments); };
    const add = (ctx, x, y) => {
      const p = pathOf(ctx);
      if (!Number.isFinite(x) || !Number.isFinite(y)) { p.bad = true; return; }
      if (p.empty) { p.x0 = p.x1 = x; p.y0 = p.y1 = y; p.empty = false; }
      else { if (x < p.x0) p.x0 = x; if (x > p.x1) p.x1 = x; if (y < p.y0) p.y0 = y; if (y > p.y1) p.y1 = y; }
    };
    P.moveTo = function (x, y) { add(this, x, y); return o.moveTo.apply(this, arguments); };
    P.lineTo = function (x, y) { add(this, x, y); return o.lineTo.apply(this, arguments); };
    P.bezierCurveTo = function (x1, y1, x2, y2, x, y) { add(this, x1, y1); add(this, x2, y2); add(this, x, y); return o.bezierCurveTo.apply(this, arguments); };
    P.quadraticCurveTo = function (x1, y1, x, y) { add(this, x1, y1); add(this, x, y); return o.quadraticCurveTo.apply(this, arguments); };
    P.arc = function (cx, cy, r) { add(this, cx - r, cy - r); add(this, cx + r, cy + r); return o.arc.apply(this, arguments); };
    P.ellipse = function (cx, cy, rx, ry, rot = 0) {
      const c = Math.cos(rot), s = Math.sin(rot);
      const hw = Math.sqrt((rx * c) ** 2 + (ry * s) ** 2), hh = Math.sqrt((rx * s) ** 2 + (ry * c) ** 2);
      add(this, cx - hw, cy - hh); add(this, cx + hw, cy + hh);
      return o.ellipse.apply(this, arguments);
    };
    P.rect = function (x, y, w, h) { add(this, x, y); add(this, x + w, y + h); return o.rect.apply(this, arguments); };
    P.roundRect = function (x, y, w, h) { add(this, x, y); add(this, x + w, y + h); return o.roundRect.apply(this, arguments); };
    const mapBox = (ctx, x0, y0, x1, y1) => {
      const M = ctx.getTransform(), xs = [], ys = [];
      for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
        xs.push(M.a * x + M.c * y + M.e); ys.push(M.b * x + M.d * y + M.f);
      }
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    };
    const record = function (kind, x0, y0, x1, y1, alpha, composite) {
      const a = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
      if (![x0, y0, x1, y1].every(Number.isFinite)) {
        list(this.canvas).push({ kind, bad: true, alpha: this.globalAlpha, clip: !!this.__bclip });
        return;
      }
      if (a < 1) return;
      if (alpha < 0.05) return;
      if (composite && composite !== 'source-over' && composite !== 'copy') return;
      list(this.canvas).push({ kind, x0, y0, x1, y1, alpha, clip: !!this.__bclip, composite: composite || 'source-over' });
    };
    const recordPath = function (pad, stroked) {
      const p = paths.get(this); if (!p || p.empty) return;
      if (p.bad) { list(this.canvas).push({ kind: 'path', bad: true, alpha: this.globalAlpha, clip: !!this.__bclip }); return; }
      const [x0, y0, x1, y1] = mapBox(this, p.x0 - pad, p.y0 - pad, p.x1 + pad, p.y1 + pad);
      const paint = stroked ? this.strokeStyle : this.fillStyle;
      record.call(this, 'path', x0, y0, x1, y1, this.globalAlpha * styleAlpha(paint), this.globalCompositeOperation);
    };
    P.fill = function () { recordPath.call(this, 0, false); return o.fill.apply(this, arguments); };
    P.stroke = function () { recordPath.call(this, (Number(this.lineWidth) || 1) / 2, true); return o.stroke.apply(this, arguments); };
    // painting over the whole canvas with an opaque operation forgets what was on it (reused buffers)
    const wipes = function (x, y, w, h, kind) {
      if (kind !== 'clear' && (!kind || this.globalAlpha < 1 || this.globalCompositeOperation !== 'source-over')) return;
      const M = this.getTransform(), c = this.canvas;
      const xs = [x, x + w], ys = [y, y + h], pts = xs.flatMap(u => ys.map(v => [M.a * u + M.c * v + M.e, M.b * u + M.d * v + M.f]));
      if (Math.min(...pts.map(p => p[0])) <= 1 && Math.min(...pts.map(p => p[1])) <= 1 && Math.max(...pts.map(p => p[0])) >= c.width - 1 && Math.max(...pts.map(p => p[1])) >= c.height - 1) boxes.set(c, []);
    };
    P.fillRect = function (x, y, w, h) {
      const opaque = this.globalAlpha >= 1 && this.globalCompositeOperation === 'source-over' && styleAlpha(this.fillStyle) >= 0.999;
      wipes.call(this, x, y, w, h, opaque ? 'fill' : null);
      const [x0, y0, x1, y1] = mapBox(this, x, y, x + w, y + h);
      record.call(this, 'rect', x0, y0, x1, y1, this.globalAlpha * styleAlpha(this.fillStyle), this.globalCompositeOperation);
      return o.fillRect.apply(this, arguments);
    };
    P.strokeRect = function (x, y, w, h) {
      const pad = (Number(this.lineWidth) || 1) / 2;
      const [x0, y0, x1, y1] = mapBox(this, x - pad, y - pad, x + w + pad, y + h + pad);
      record.call(this, 'rect', x0, y0, x1, y1, this.globalAlpha * styleAlpha(this.strokeStyle), this.globalCompositeOperation);
      return o.strokeRect.apply(this, arguments);
    };
    P.drawImage = function (src, ...a) {
      let sx = 0, sy = 0, sw = 0, sh = 0, dx, dy, dw, dh;
      if (a.length === 2) { [dx, dy] = a; dw = src.width; dh = src.height; }
      else if (a.length === 4) [dx, dy, dw, dh] = a;
      else [sx, sy, sw, sh, dx, dy, dw, dh] = a;
      const [x0, y0, x1, y1] = mapBox(this, dx, dy, dx + dw, dy + dh);
      record.call(this, 'image', x0, y0, x1, y1, this.globalAlpha, this.globalCompositeOperation);
      const from = isCanvas(src) && boxes.get(src);
      if (from && from.length && src.width && src.height) {
        const M = this.getTransform(), kx = dw / src.width, ky = dh / src.height;
        const dst = list(this.canvas);
        const map = ([x, y]) => {
          const u = dx + (x - sx) * kx, v = dy + (y - sy) * ky;
          return [M.a * u + M.c * v + M.e, M.b * u + M.d * v + M.f];
        };
        const cropped = a.length === 8 && (sx > 0 || sy > 0 || sw < src.width || sh < src.height);
        for (const b of from) {
          if (b.bad) { dst.push({ ...b, clip: b.clip || !!this.__bclip || cropped }); continue; }
          const p0 = map([b.x0, b.y0]), p1 = map([b.x1, b.y1]);
          dst.push({ kind: b.kind, x0: Math.min(p0[0], p1[0]), y0: Math.min(p0[1], p1[1]), x1: Math.max(p0[0], p1[0]), y1: Math.max(p0[1], p1[1]), alpha: b.alpha * this.globalAlpha, clip: b.clip || !!this.__bclip || cropped, composite: this.globalCompositeOperation });
        }
      }
      return o.drawImage.call(this, src, ...a);
    };
    P.clearRect = function (x, y, w, h) { wipes.call(this, x, y, w, h, 'clear'); return o.clearRect.apply(this, arguments); };
  }
  if (typeof document === 'undefined') return;
  self.__msrBounds = {
    // every on-screen canvas is redrawn by render(t): forget what was on it before the frame
    reset() { for (const c of document.querySelectorAll('canvas')) boxes.set(c, []); },
    collect() {
      const opac = new Map();
      const opacity = el => { if (!el || el === document.documentElement) return 1; if (opac.has(el)) return opac.get(el); const v = (parseFloat(getComputedStyle(el).opacity) || 0) * opacity(el.parentElement); opac.set(el, v); return v; };
      const out = [];
      for (const c of document.querySelectorAll('canvas')) {
        const l = boxes.get(c); if (!l || !l.length) continue;
        const R = c.getBoundingClientRect(); if (!R.width || !c.width) continue;
        const kx = R.width / c.width, ky = R.height / c.height, op = opacity(c);
        if (op < 0.05) continue;
        for (const b of l) {
          if (b.bad) { out.push({ src: 'canvas', kind: b.kind, bad: true, alpha: b.alpha * op, clip: b.clip }); continue; }
          out.push({
            src: 'canvas', kind: b.kind,
            x0: R.left + b.x0 * kx, y0: R.top + b.y0 * ky,
            x1: R.left + b.x1 * kx, y1: R.top + b.y1 * ky,
            clip: b.clip, alpha: b.alpha * op,
          });
        }
      }
      // SVG shapes are real DOM boxes; text elements are left to the text hook.
      for (const el of document.querySelectorAll('svg, svg *')) {
        const tag = el.tagName.toLowerCase();
        if (/^(defs|clippath|mask|pattern|marker|lineargradient|radialgradient|style|script|title|desc|text|tspan|textpath)$/.test(tag)) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (tag !== 'svg' && cs.fill === 'none' && (cs.stroke === 'none' || !(parseFloat(cs.strokeWidth) > 0))) continue;
        const R = el.getBoundingClientRect(); if (R.width < 2 || R.height < 2) continue;
        const op = opacity(el); if (op < 0.05) continue;
        out.push({ src: 'svg', kind: tag, x0: R.left, y0: R.top, x1: R.right, y1: R.bottom, clip: false, alpha: op });
      }
      return out;
    },
  };
}
