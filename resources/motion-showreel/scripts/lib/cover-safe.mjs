// 封面安全框 hook。由 cover.mjs 经 page.addInitScript 注入，序列化进页面运行：
// 不能引用本模块作用域的任何东西，也不能 import。
//
// 只记录两类「核心内容」的画幅坐标盒子（viewport 等于画幅、contain 的 FX/FY=0、SCALE=1）：
//   • fillText / strokeText —— 文字（标题、副标、角标、页脚、字幕）
//   • drawImage            —— 图标 / 表情包等贴图
// 背景大色块（fillRect / 渐变）不记录：它们本来就该铺满画幅，不是要保护的内容。
// 封面是静态一帧，没有 render(t) 的 multi-frame 复用，所以不做 reset / wipes 清空。
export function coverSafeHook() {
  const boxes = [];
  const protos = [self.CanvasRenderingContext2D, self.OffscreenCanvasRenderingContext2D].filter(Boolean).map(k => k.prototype);
  const map = (ctx, x, y) => {
    const M = ctx.getTransform();
    return [M.a * x + M.c * y + M.e, M.b * x + M.d * y + M.f];
  };
  const box = (kind, x0, y0, x1, y1, extra) => {
    if (![x0, y0, x1, y1].every(Number.isFinite)) return;
    boxes.push({ kind, x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1), ...(extra || {}) });
  };
  for (const P of protos) {
    const oFill = P.fillText, oStroke = P.strokeText, oDraw = P.drawImage;
    const text = function (text, x, y, maxW) {
      const s = String(text);
      if (s.trim()) {
        const m = this.measureText(s);
        let l = x - (m.actualBoundingBoxLeft || 0), r = x + (m.actualBoundingBoxRight || m.width);
        const t = y - (m.actualBoundingBoxAscent || 0), b = y + (m.actualBoundingBoxDescent || 0);
        if (maxW !== undefined && m.width > maxW && m.width > 0) { const k = maxW / m.width; l = x + (l - x) * k; r = x + (r - x) * k; }
        const a = map(this, l, t), c = map(this, r, b);
        box('text', a[0], a[1], c[0], c[1], { text: s.slice(0, 60) });
      }
      return oFill.apply(this, arguments);
    };
    P.fillText = text;
    P.strokeText = function (t, x, y, mw) {
      const s = String(t);
      if (s.trim()) {
        const m = this.measureText(s);
        const p0 = map(this, x - (m.actualBoundingBoxLeft || 0), y - (m.actualBoundingBoxAscent || 0));
        const p1 = map(this, x + (m.actualBoundingBoxRight || m.width), y + (m.actualBoundingBoxDescent || 0));
        box('text', p0[0], p0[1], p1[0], p1[1], { text: s.slice(0, 60) });
      }
      return oStroke.apply(this, arguments);
    };
    P.drawImage = function (src, ...a) {
      let dx, dy, dw, dh;
      if (a.length === 2) { [dx, dy] = a; dw = src.width; dh = src.height; }
      else if (a.length === 4) [dx, dy, dw, dh] = a;
      else [, , , , dx, dy, dw, dh] = a;
      if ([dx, dy, dw, dh].every(Number.isFinite)) {
        const p0 = map(this, dx, dy), p1 = map(this, dx + dw, dy + dh);
        box('image', p0[0], p0[1], p1[0], p1[1]);
      }
      return oDraw.call(this, src, ...a);
    };
  }
  window.__coverSafeBoxes = () => boxes.slice();
}
