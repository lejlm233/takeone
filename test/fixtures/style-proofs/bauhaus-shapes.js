/**
 * 包豪斯几何（bauhaus-shapes）参照页：我按 styles/bauhaus-shapes/FLASH.md 写的一版。
 * 题目与 flash 样张共用 brief.mjs；构图刻意不抄手册范例——验的是「照手册能不能举一反三」。
 *
 * 契约：export const DUR；export function draw(ctx, W, H, t, { kit, motion }) 画第 t 秒那一帧（含底）。
 * 不 import 任何东西（kit / motion 由页面注入），门禁测试才能在 Node 里直接加载。
 */
export const DUR = 7;

const C = {
  paper: '#F8F7F3',
  hero: '#0E9F7A',
  field: '#2138C8',
  pivot: '#F4E04D',
  second: '#D5DCEE',
  ink: '#161C3A'
};
const TITLE = '一杯咖啡的能量';
const SUB = '咖啡因如何赶走困意';
const STEPS = ['喝下咖啡', '挡住困意分子', '大脑保持清醒'];

function base(ctx, W, H, kit) {
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(kit.paper(W, H, { tone: C.paper, seed: 3, grain: 0.03 }), 0, 0);
}

/** 右下字幕块：纸色块 + 主角色竖杠，中文在上、英文在下（屏幕层，不跟相机） */
function block(ctx, kit, W, H, U, cn, en) {
  const x = W - 560 * U;
  const y = H - 190 * U;
  const h = kit.subtitle(ctx, [cn, en], { x, y, w: 500 * U, size: 34, bg: C.paper, color: C.ink, lineGap: 2 });
  ctx.fillStyle = C.hero;
  ctx.fillRect(x, y, 6 * U, h);
}

/** 镜 1（0–3s）常规镜头：标题落在支点方块上，主角点从杯子里滚出来，沿色带画出路 */
function shotTitle(ctx, W, H, t, kit, m) {
  const U = Math.min(W, H) / 1080;
  const { seg, snap, glide, ease, lerp } = m;
  base(ctx, W, H, kit);

  // 构造线先画（2.7s 起缩回，收法是缩回不是淡出）
  const g = snap(seg(t, 0, 0.5));
  const back = snap(seg(t, 2.7, 3));
  ctx.strokeStyle = C.second;
  ctx.lineWidth = 2 * U;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.moveTo(1010 * U, (780 - 220 * g * (1 - back)) * U);
  ctx.lineTo(1010 * U, 780 * U);
  ctx.moveTo(1010 * U, 560 * U);
  ctx.lineTo((1010 + 560 * g * (1 - back)) * U, 560 * U);
  ctx.stroke();

  // 场：蓝色横带，左右下三边冲出画框，占画面两成八
  const band = glide(seg(t, 0.1, 0.8));
  ctx.fillStyle = C.field;
  ctx.fillRect(-100 * U, (780 + 360 * (1 - band)) * U, 2200 * U, 360 * U);

  // 支点方块：左上两边冲出画框；标题先落在它上面、再溢到纸上
  const sq = snap(seg(t, 0.1, 0.8));
  ctx.fillStyle = C.pivot;
  ctx.fillRect((-160 - 300 * (1 - sq)) * U, -120 * U, 800 * U, 640 * U);
  kit.textReveal(ctx, TITLE, 110 * U, 400 * U, snap(seg(t, 0.4, 1.1)), { size: 150, color: C.ink, family: kit.FONT.hei });
  ctx.save();
  ctx.letterSpacing = `${10 * U}px`;
  kit.textReveal(ctx, 'ENERGY IN A CUP', 122 * U, 505 * U, snap(seg(t, 0.9, 1.6)), { size: 40, weight: 500, dir: 'right' });
  ctx.restore();

  // 咖啡杯 = 方（杯身）+ 圆环（把手），站在色带上缘的纸上：杯身用次色，纸上才看得见
  const cup = snap(seg(t, 0.5, 1.1));
  if (cup > 0) {
    ctx.fillStyle = C.second;
    ctx.fillRect(1620 * U, (780 - 200 * cup) * U, 190 * U, 200 * cup * U);
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 5 * U;
    ctx.beginPath();
    ctx.arc(1820 * U, 680 * U, 48 * U, -Math.PI / 2, Math.PI / 2);
    ctx.stroke();
  }

  // 主角：绿点从杯口出发沿色带上缘向左纯滚，走过的路在带上留一道纸色线
  const s = ease.inOutCubic(seg(t, 1.2, 2.6)) * 800 * U;
  const r = 60 * U;
  const x = 1560 * U - s;
  if (s > 0) {
    ctx.strokeStyle = C.paper;
    ctx.lineWidth = 10 * U;
    ctx.beginPath();
    ctx.moveTo(1560 * U, 790 * U);
    ctx.lineTo(x, 790 * U);
    ctx.stroke();
  }
  if (t > 1.1) {
    kit.withTransform(ctx, { x, y: 780 * U - r, rot: -s / r }, () => {
      ctx.fillStyle = C.hero;
      kit.circlePath(ctx, 0, 0, r);
      ctx.fill();
      ctx.fillStyle = C.paper;
      kit.circlePath(ctx, r * 0.5, 0, r * 0.14);
      ctx.fill();
    });
  }
  // 中心十字：圆规留下的构成层
  if (t > 1.1) {
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 2 * U;
    ctx.beginPath();
    ctx.moveTo(x - 10 * U, 780 * U - r);
    ctx.lineTo(x + 10 * U, 780 * U - r);
    ctx.stroke();
  }
  void lerp;
  block(ctx, kit, W, H, U, SUB, 'HOW CAFFEINE WAKES YOU');
}

/** 镜 2（3–7s）招牌镜头：三步链条，每一步落一圈环，面积按 1 : 2 : 3 长大 */
function shotChain(ctx, W, H, t, kit, m) {
  const U = Math.min(W, H) / 1080;
  const { seg, snap, glide, spring, ease } = m;
  base(ctx, W, H, kit);
  const R = [70, 99, 121]; // 半径 = 70 × √步数：面积才是步数
  const X = [360, 780, 1200];
  const TOP = 840;

  // 构造线先画：每个圆心上方一根竖线，3.4s 起依次缩回
  const g = snap(seg(t, 0.2, 0.7));
  ctx.strokeStyle = C.second;
  ctx.lineWidth = 2 * U;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  X.forEach((x, i) => {
    const top = 300 + 80 * i;
    const y0 = TOP - (TOP - top) * g * (1 - snap(seg(t, 3.4 + i * 0.15, 3.8 + i * 0.15)));
    ctx.moveTo(x * U, y0 * U);
    ctx.lineTo(x * U, TOP * U);
  });
  ctx.stroke();

  // 场：蓝色横带（占画面两成二）；支点方块从右滑入，停在第三步身后
  const band = glide(seg(t, 0, 0.6));
  ctx.fillStyle = C.field;
  ctx.fillRect(-100 * U, (TOP + 360 * (1 - band)) * U, 2200 * U, 360 * U);
  const sq = snap(seg(t, 0.1, 0.7));
  ctx.fillStyle = C.pivot;
  ctx.fillRect((1020 + 920 * (1 - sq)) * U, 400 * U, 920 * U, 460 * U);

  // 链条：沿色带上缘一道纸色线，跟着步子往右长
  const link = snap(seg(t, 0.9, 2.6));
  if (link > 0) {
    ctx.strokeStyle = C.paper;
    ctx.lineWidth = 10 * U;
    ctx.beginPath();
    ctx.moveTo(X[0] * U, (TOP + 10) * U);
    ctx.lineTo((X[0] + (X[2] - X[0]) * link) * U, (TOP + 10) * U);
    ctx.stroke();
  }

  // 三步：圆盘弹出来 → 环逐圈带过冲落在外面 → 数字升起 → 色带上出反白标签
  X.forEach((x, i) => {
    const t0 = 0.7 * (i + 1);
    const grow = spring(t - t0, { freq: 2.4, damp: 0.6 });
    if (grow <= 0) return;
    const r = R[i] * U;
    const cx = x * U;
    const cy = TOP * U - r;
    for (let k = 1; k <= i + 1; k++) {
      const land = ease.outBack(seg(t, t0 + 0.25 * k, t0 + 0.25 * k + 0.4));
      if (land <= 0) continue;
      ctx.strokeStyle = C.second;
      ctx.lineWidth = 9 * U;
      kit.circlePath(ctx, cx, cy, (r + k * 13 * U) * land);
      ctx.stroke();
    }
    ctx.fillStyle = C.hero;
    kit.circlePath(ctx, cx, cy, r * grow);
    ctx.fill();
    const rings = 13 * (i + 1) * U;
    kit.textReveal(ctx, String(i + 1), cx + 34 * U, TOP * U - 2 * r - rings - 30 * U, snap(seg(t, t0 + 0.1, t0 + 0.6)), {
      size: 150,
      color: C.ink,
      family: kit.FONT.display
    });
    kit.textReveal(ctx, STEPS[i], cx - (STEPS[i].length * 38 * U) / 2, (TOP + 112) * U, snap(seg(t, t0 + 0.3, t0 + 0.9)), {
      size: 38,
      color: C.paper,
      family: kit.FONT.hei
    });
  });
  block(ctx, kit, W, H, U, SUB, 'HOW CAFFEINE WORKS');
}

export function draw(ctx, W, H, t, { kit, motion }) {
  if (t < 3) shotTitle(ctx, W, H, t, kit, motion);
  else shotChain(ctx, W, H, t - 3, kit, motion);
}
