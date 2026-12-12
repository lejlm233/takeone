/**
 * 象形运动图形（pictogram-motion）参照页：我按 styles/pictogram-motion/FLASH.md 写的一版。
 * 题目与 flash 样张共用 brief.mjs；构图刻意不抄手册范例——验的是「照手册能不能举一反三」。
 * 镜 1 = 标题卡（一把伞落在圆盘上，图案行错位）；镜 2 = 三步卡片（三个圆头人依次摆姿势）。
 *
 * 契约：export const DUR；export function draw(ctx, W, H, t, { kit, motion }) 画第 t 秒那一帧（含底）。
 * 不 import 任何东西（kit / motion 由页面注入），门禁测试才能在 Node 里直接加载。
 */
export const DUR = 7;

const C = {
  base: '#047367',
  deep: '#01685F',
  disc: '#00675E',
  mid: '#19897A',
  lite: '#2E9185',
  mint: '#8ED6BE',
  cream: '#F9F3EA',
  accent: '#F4B81D'
};
const TONES = [C.deep, C.base, C.mid, C.lite, C.mint];
const TITLE = '一杯咖啡的能量';
const SUB = '咖啡因如何赶走困意';
const STEPS = ['喝下咖啡', '挡住困意分子', '大脑保持清醒'];
const TAU = Math.PI * 2;

/** 图案纹理：五阶同色相，圆盘 / 半圆 / 套环按 180px 网格排；画成两倍宽供行错位取源 */
function patternTex(W, H, U, kit, motion) {
  const cell = 180 * U;
  return kit.memo('ref-pat' + W + H, () =>
    kit.toTexture(W * 2, H, (c) => {
      c.fillStyle = C.base;
      c.fillRect(0, 0, W * 2, H);
      for (let r = 0; r * cell < H; r++)
        for (let i = 0; i * cell < W * 2; i++) {
          const h = motion.hash(i * 11 + r * 173, 9);
          const x = (i + 0.5) * cell;
          const y = (r + 0.5) * cell;
          const R = cell * 0.62;
          c.fillStyle = TONES[(h * 5) | 0];
          c.beginPath();
          c.arc(x, y, R, 0, h < 0.38 ? TAU : h < 0.68 ? Math.PI : h < 0.84 ? Math.PI * 1.5 : TAU);
          c.fill();
          if (h >= 0.84) {
            c.fillStyle = C.base;
            kit.circlePath(c, x, y, R * 0.45);
            c.fill();
          }
        }
    })
  );
}

/** 铺图案：每行按 shiftOf(r) 取源区，行与行错开；只换源区不换目标区，左右不露底 */
function rows(ctx, W, H, U, tex, shiftOf) {
  const cell = 180 * U;
  for (let r = 0; r * cell < H; r++) {
    const k = (((shiftOf(r) % W) + W) % W) | 0;
    ctx.drawImage(tex, k, r * cell, W, cell, 0, r * cell, W, cell);
  }
}

/** 圆盘舞台 + 一道很轻的光扫（手册允许的唯一渐变） */
function disc(ctx, U, kit, cx, cy, sweep) {
  ctx.fillStyle = C.disc;
  kit.circlePath(ctx, cx, cy, 250 * U);
  ctx.fill();
  ctx.save();
  kit.circlePath(ctx, cx, cy, 250 * U);
  ctx.clip();
  const g = ctx.createLinearGradient(cx - 300 * U, cy - 260 * U, cx + 120 * U, cy + 160 * U);
  g.addColorStop(0, 'rgba(249,243,234,0)');
  g.addColorStop(0.5, `rgba(249,243,234,${0.1 * sweep})`);
  g.addColorStop(1, 'rgba(249,243,234,0)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - 300 * U, cy - 300 * U, 600 * U, 600 * U);
  ctx.restore();
}

/** 文字区压一层底色，把图案降到低对比（海报里标题下面的图案明显暗一档） */
function calm(ctx, U, x, y, w, h) {
  ctx.fillStyle = 'rgba(1,104,95,0.55)';
  ctx.fillRect(x, y, w, h);
}

/** 角标小字 + 底部刻度（当前那根更长）+ 左下字幕条 */
function hud(ctx, W, H, U, kit, cur, cn, en) {
  ctx.fillStyle = C.cream;
  ctx.font = kit.font(24, kit.FONT.mono, 500);
  ctx.textAlign = 'left';
  ctx.fillText(`CH.0${cur + 1}  RAIN`, W - 300 * U, 70 * U);
  ctx.fillText('07:51', W - 300 * U, 104 * U);
  for (let i = 0; i < 10; i++)
    ctx.fillRect((70 + i * 180) * U, H - (i === cur ? 104 : 74) * U, 4 * U, (i === cur ? 38 : 18) * U);
  kit.subtitle(ctx, [cn, { text: en, size: 24 }], {
    x: 70 * U,
    y: H - 236 * U,
    w: 600 * U,
    bg: C.deep,
    color: C.cream,
    size: 34
  });
}

/** 镜 1（0–3s）常规镜头：一把伞落在圆盘上，图案行按节拍错位，标题从线下滑出 */
function shotTitle(ctx, W, H, t, kit, m) {
  const U = Math.min(W, H) / 1080;
  const { seg, snap, ease } = m;
  const tex = patternTex(W, H, U, kit, m);
  const jump = Math.round(ease.inOutCubic(seg(t, 0.2, 1.0)) * 2) * 180 * U;
  rows(ctx, W, H, U, tex, (r) => (r % 2 ? jump : -jump));

  const cx = 1340 * U;
  const cy = 470 * U;
  disc(ctx, U, kit, cx, cy, snap(seg(t, 1.2, 2.0)));

  // 伞 = 半圆（伞面）+ 竖条（伞柄）+ J 形钩；圆头粗条，高 ≥ 30% 短边
  const open = snap(seg(t, 0.4, 1.1));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 56 * U;
  ctx.strokeStyle = C.cream;
  ctx.beginPath();
  ctx.moveTo(cx - 190 * U, cy - 20 * U);
  ctx.lineTo(cx + 190 * U, cy - 20 * U);
  ctx.stroke();
  ctx.lineWidth = 44 * U;
  ctx.strokeStyle = C.accent;
  ctx.beginPath();
  ctx.arc(cx, cy - 20 * U, 190 * U, Math.PI, Math.PI + Math.PI * open);
  ctx.stroke();
  ctx.lineWidth = 30 * U;
  ctx.strokeStyle = C.cream;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 20 * U);
  ctx.lineTo(cx, cy + 250 * U);
  ctx.arc(cx - 46 * U, cy + 250 * U, 46 * U, 0, Math.PI);
  ctx.stroke();

  // 三滴雨：点缀色，落点在拍上
  for (let i = 0; i < 3; i++) {
    const d = snap(seg(t, 1.0 + i * 0.25, 1.4 + i * 0.25));
    if (d <= 0) continue;
    ctx.strokeStyle = C.accent;
    ctx.lineWidth = 22 * U;
    const x = (1140 + i * 150) * U;
    ctx.beginPath();
    ctx.moveTo(x, (230 + 30 * d) * U);
    ctx.lineTo(x, (230 + 30 * d + 56 * d) * U);
    ctx.stroke();
  }

  // 文字区压暗 + mask-rise：标题先、第二语言晚 0.08s、标签条再晚
  calm(ctx, U, 0, 250 * U, 1020 * U, 430 * U);
  kit.textReveal(ctx, TITLE, 70 * U, 400 * U, snap(seg(t, 0.1, 0.6)), {
    size: 140,
    color: C.cream,
    family: kit.FONT.display
  });
  kit.textReveal(ctx, SUB, 74 * U, 520 * U, snap(seg(t, 0.18, 0.68)), {
    size: 74,
    color: C.cream,
    family: kit.FONT.hei
  });
  kit.subtitle(ctx, ['LOST ITEM · UMBRELLA, YELLOW'], {
    x: 74 * U,
    y: 580 * U,
    w: 480 * U,
    bg: C.mint,
    color: C.deep,
    size: 24,
    family: kit.FONT.mono
  });
  hud(ctx, W, H, U, kit, 0, '一把伞挡开一场雨', 'ONE SIGN, ONE ACTION');
}

/** 镜 2（3–7s）招牌镜头：三个圆头人依次摆姿势，图案逐行起跳三格 */
function shotChain(ctx, W, H, t, kit, m) {
  const U = Math.min(W, H) / 1080;
  const { seg, snap, ease } = m;
  const tex = patternTex(W, H, U, kit, m);
  // 招牌 row-shift：逐行起跳三格，方向交替，行与行错开一格以上
  rows(ctx, W, H, U, tex, (r) => Math.round(ease.inOutCubic(seg(t, 0.08 * r, 0.08 * r + 0.6)) * 3) * (r % 2 ? 1 : -1) * 180 * U);

  const cx = 1340 * U;
  const cy = 480 * U;
  disc(ctx, U, kit, cx, cy, 1);

  // 三步：圆头人 = 圆头 + 四根圆头条；当前步用点缀色
  const cur = Math.min(2, Math.floor(seg(t, 0.6, 3.3) * 3));
  ctx.lineCap = 'round';
  ctx.lineWidth = 40 * U;
  for (let i = 0; i < 3; i++) {
    const on = snap(seg(t, 0.6 + i * 0.9, 1.1 + i * 0.9));
    if (on <= 0) continue;
    const col = i === cur ? C.accent : C.cream;
    const x = cx + (i - 1) * 150 * U;
    const top = cy - 150 * U;
    const h = 300 * U * on;
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    kit.circlePath(ctx, x, top - 44 * U, 40 * U);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + h * 0.55);
    ctx.moveTo(x - 60 * U, top + h * 0.18);
    ctx.lineTo(x + 60 * U, top + h * 0.18);
    ctx.moveTo(x, top + h * 0.55);
    ctx.lineTo(x - 48 * U, top + h);
    ctx.moveTo(x, top + h * 0.55);
    ctx.lineTo(x + 48 * U, top + h);
    ctx.stroke();
  }

  calm(ctx, U, 0, 250 * U, 1020 * U, 430 * U);
  const t0 = 0.6 + cur * 0.9;
  kit.textReveal(ctx, STEPS[cur], 70 * U, 400 * U, snap(seg(t, t0, t0 + 0.45)), {
    size: 140,
    color: C.cream,
    family: kit.FONT.display
  });
  kit.textReveal(ctx, `STEP 0${cur + 1} / 03`, 74 * U, 520 * U, snap(seg(t, t0 + 0.08, t0 + 0.5)), {
    size: 74,
    color: C.cream,
    family: kit.FONT.hei
  });
  kit.subtitle(ctx, [STEPS[cur]], {
    x: 74 * U,
    y: 580 * U,
    w: 480 * U,
    bg: C.mint,
    color: C.deep,
    size: 24
  });
  hud(ctx, W, H, U, kit, cur, '三个动作讲完一件事', 'THREE MOVES, ONE STORY');
}

export function draw(ctx, W, H, t, { kit, motion }) {
  if (t < 3) shotTitle(ctx, W, H, t, kit, motion);
  else shotChain(ctx, W, H, t - 3, kit, motion);
}
