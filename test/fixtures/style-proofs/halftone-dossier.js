/**
 * 复古半调案卷（halftone-dossier）参照页：我按 styles/halftone-dossier/FLASH.md 写的一版。
 * 题目与 flash 样张共用 brief.mjs；构图刻意不抄手册范例——验的是「照手册能不能举一反三」。
 * 镜 1 = 档案首页（嫌疑人「咖啡因」的通缉照）；镜 2 = 结案（三件证物钉成一排，盖章）。
 *
 * 契约：export const DUR；export function draw(ctx, W, H, t, { kit, motion }) 画第 t 秒那一帧（含底）。
 * 不 import 任何东西（kit / motion 由页面注入），门禁测试才能在 Node 里直接加载。
 * 全片五色加纸：墨、套印蓝、高亮粉、点黄、印章红——与手册第 3 节的配色一致。
 */
export const DUR = 7;

const C = {
  paper: '#F3E9D2',
  ink: '#1B2A6B',
  cobalt: '#2E5BFF',
  pink: '#FF4F9A',
  yellow: '#FFD23F',
  red: '#E03131'
};
const TITLE = '一杯咖啡的能量';
const SUB = '咖啡因如何赶走困意';
const STEPS = ['喝下咖啡', '挡住困意分子', '大脑保持清醒'];
const TAU = Math.PI * 2;

function base(ctx, W, H, kit) {
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, W, H);
  // 纸自带细颗粒；斑驳给旧档案的灰
  ctx.drawImage(kit.paper(W, H, { tone: C.paper, seed: 7, blotch: 0.08 }), 0, 0);
}

/** 网点光晕：以 (hx, hy) 为心，越靠圆心越密；gain 让它在落章那一刻鼓一下（dot-bloom） */
function halo(ctx, W, H, U, kit, m, hx, hy, gain = 1) {
  kit.halftone(ctx, c => kit.rectPath(c, 0, 0, W, H), {
    step: 22,
    angle: Math.PI / 4,
    color: C.cobalt,
    density: (x, y) => m.clamp(1 - Math.hypot(x - hx * U, y - hy * U) / (620 * U), 0, 1) * 0.8 * gain
  });
}

function chip(ctx, U, kit, x, s, bg, fg) {
  ctx.font = kit.font(26, kit.FONT.hei, 700);
  const w = ctx.measureText(s).width + 36 * U;
  ctx.fillStyle = bg;
  kit.roundRectPath(ctx, x, 40 * U, w, 52 * U, 10 * U);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(s, x + 18 * U, 67 * U);
}

/** 右上状态标签：纸色底 + 墨线框，红点 + 日期 */
function statusChip(ctx, W, U, kit, s) {
  ctx.font = kit.font(26, kit.FONT.hei, 700);
  const w = ctx.measureText(s).width + 76 * U;
  const x = W - 60 * U - w;
  ctx.fillStyle = C.paper;
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 2 * U;
  kit.roundRectPath(ctx, x, 40 * U, w, 52 * U, 10 * U);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = C.red;
  ctx.beginPath();
  ctx.arc(x + 26 * U, 66 * U, 8 * U, 0, TAU);
  ctx.fill();
  ctx.fillStyle = C.ink;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(s, x + 46 * U, 67 * U);
}

/** 超粗宋体 + 8px 套印错位（同一行字画两遍）；k 是入场进度，从下方升起 */
function heavy(ctx, U, kit, s, x, y, size, main, over, k = 1) {
  ctx.font = kit.font(size, kit.FONT.song, 900);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  ctx.save();
  ctx.translate(0, (1 - k) * 90 * U);
  for (const [dx, dy, col] of [[8, 8, over], [0, 0, main]]) {
    ctx.fillStyle = col;
    ctx.strokeStyle = col;
    ctx.lineWidth = size * 0.03;
    ctx.strokeText(s, x + dx * U, y + dy * U);
    ctx.fillText(s, x + dx * U, y + dy * U);
  }
  ctx.restore();
}

/** 分段文字：每段自带颜色（关键词换高亮色），从 (x, y) 起一行排开 */
function parts(ctx, kit, x, y, size, list, family) {
  ctx.font = kit.font(size, family, 700);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let tx = x;
  for (const [s, col] of list) {
    ctx.fillStyle = col;
    ctx.fillText(s, tx, y);
    tx += ctx.measureText(s).width;
  }
}

/**
 * 墨色胶囊名牌（屏幕层，以 (cx, cy) 为中心）：粉色套印错位，纸色字，关键词换高亮色。
 * k 是入场进度：从 0 放大弹出（pop-in），没有淡入。
 */
function plate(ctx, U, kit, cx, cy, size, list, k = 1) {
  if (k <= 0) return;
  ctx.font = kit.font(size, kit.FONT.sans, 700);
  const ws = list.map(([s]) => ctx.measureText(s).width);
  const w = ws.reduce((a, b) => a + b, 0) + 60 * U;
  const h = size * 1.95 * U;
  kit.withTransform(ctx, { x: cx, y: cy, scale: k }, () => {
    ctx.fillStyle = C.pink;
    kit.roundRectPath(ctx, -w / 2 + 8 * U, -h / 2 + 8 * U, w, h, h / 2);
    ctx.fill();
    ctx.fillStyle = C.ink;
    kit.roundRectPath(ctx, -w / 2, -h / 2, w, h, h / 2);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let tx = -w / 2 + 30 * U;
    list.forEach(([s, col], i) => {
      ctx.fillStyle = col;
      ctx.fillText(s, tx, 0);
      tx += ws[i];
    });
  });
}

/** 咖啡杯的替身：圆角方杯身 + 线沸把手 + 网点奶泡，7px 墨线；(x, y) 是杯底中心 */
function cup(ctx, U, kit, t, x, y, s) {
  if (s <= 0) return;
  kit.withTransform(ctx, { x, y, scale: s }, () => {
    const body = c => kit.roundRectPath(c, -170 * U, -360 * U, 340 * U, 360 * U, 48 * U);
    ctx.fillStyle = C.yellow;
    body(ctx);
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 7 * U;
    body(ctx);
    ctx.stroke();
    ctx.fillStyle = C.ink;
    for (const dx of [-62, 62]) {
      ctx.beginPath();
      ctx.arc(dx * U, -150 * U, 18 * U, 0, TAU);
      ctx.fill();
    }
    // 奶泡：网点只落在杯口那条带里
    kit.withClip(ctx, body, () =>
      kit.halftone(ctx, c => kit.rectPath(c, -170 * U, -360 * U, 340 * U, 110 * U), { step: 14, color: C.pink, density: 0.9 })
    );
    // 把手：线沸只加在道具上
    kit.strokeHand(
      ctx,
      [[168, -280], [262, -250], [262, -130], [168, -100]].map(p => p.map(v => v * U)),
      { color: C.ink, width: 7 * U, boil: kit.boil(t, 10) }
    );
  });
}

/** 清醒的大脑替身：粉色圆头 + 两个高光眼睛 + 一道上扬的线沸嘴；rays 是头顶的清醒光线（0~1） */
function mascot(ctx, U, kit, t, x, y, s, rays = 0) {
  if (s <= 0) return;
  kit.withTransform(ctx, { x, y, scale: s }, () => {
    ctx.lineJoin = 'round';
    ctx.fillStyle = C.pink;
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 7 * U;
    kit.circlePath(ctx, 0, 0, 92 * U);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = C.ink;
    for (const dx of [-34, 34]) {
      ctx.beginPath();
      ctx.arc(dx * U, -12 * U, 13 * U, 0, TAU);
      ctx.fill();
    }
    kit.strokeHand(
      ctx,
      [[-30, 30], [0, 46], [30, 30]].map(p => p.map(v => v * U)),
      { color: C.ink, width: 6 * U, boil: kit.boil(t, 10) }
    );
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 6 * U;
    ctx.lineCap = 'round';
    for (const a of [-0.6, 0, 0.6]) {
      const r0 = 112 * U;
      const r1 = (112 + 40 * rays) * U;
      ctx.beginPath();
      ctx.moveTo(Math.sin(a) * r0, -Math.cos(a) * r0);
      ctx.lineTo(Math.sin(a) * r1, -Math.cos(a) * r1);
      ctx.stroke();
    }
  });
}

/** 镜 1（0–3s）常规镜头：档案首页——标题、正文、通缉照、名牌 */
function shotCover(ctx, W, H, t, kit, m) {
  const U = Math.min(W, H) / 1080;
  const { seg, ease } = m;
  base(ctx, W, H, kit);

  // 网点两层：主体身后的光晕 + 左下角边缘聚集的一片
  halo(ctx, W, H, U, kit, m, 1520, 600);
  kit.halftone(ctx, c => kit.rectPath(c, 0, 700 * U, 1000 * U, 380 * U), {
    step: 20,
    angle: Math.PI / 4,
    color: C.pink,
    density: (x, y) => m.clamp(((y - 700 * U) / (380 * U)) * ((1000 * U - x) / (1000 * U)) * 2.2, 0, 1) * 0.6
  });

  // 档案装置
  chip(ctx, U, kit, 60, '案卷 No. 007', C.ink, C.paper);
  chip(ctx, U, kit, 340, '第一章 · 嫌疑人', C.paper, C.ink);
  statusChip(ctx, W, U, kit, '2026-12-12 · 调查中');

  // 通缉照：量身高的一排横线，从左往右画出
  const lines = ease.outCubic(seg(t, 0, 0.6));
  ctx.strokeStyle = C.ink;
  ctx.fillStyle = C.ink;
  ctx.lineWidth = 2 * U;
  ctx.lineCap = 'butt';
  ctx.font = kit.font(24, kit.FONT.mono, 700);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 7; i++) {
    const y = (380 + i * 84) * U;
    ctx.beginPath();
    ctx.moveTo(1200 * U, y);
    ctx.lineTo((1200 + 640 * lines) * U, y);
    ctx.stroke();
    ctx.fillText(String(180 - i * 20), 1130 * U, y);
  }

  // 主角：咖啡杯（本案嫌疑人），带过冲弹出，站在最下面那根线上
  cup(ctx, U, kit, t, 1520 * U, 884 * U, ease.outBack(seg(t, 0.4, 0.9)) * 0.82);
  // 物证标签：系在把手上的小纸牌
  const tag = ease.outBack(seg(t, 1.0, 1.45));
  if (tag > 0) {
    kit.strokeHand(ctx, [[1738, 700], [1762, 792]].map(p => p.map(v => v * U)), { color: C.ink, width: 3 * U, boil: kit.boil(t, 10), amp: 2 });
    kit.withTransform(ctx, { x: 1762 * U, y: 792 * U, scale: tag, rot: 0.08 }, () => {
      ctx.fillStyle = C.paper;
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 4 * U;
      kit.roundRectPath(ctx, -84 * U, 0, 168 * U, 60 * U, 8 * U);
      ctx.fill();
      ctx.stroke();
      parts(ctx, kit, -66 * U, 31 * U, 28, [['证物 A', C.ink]], kit.FONT.hei);
    });
  }

  // 标题与正文：每行一个高亮关键词
  heavy(ctx, U, kit, TITLE, 120 * U, 330 * U, 176, C.ink, C.pink, ease.outBack(seg(t, 0.2, 0.7)));
  const body = [
    ['摄入一杯咖啡后，', '咖啡因', ' 20 分钟内抵达大脑。'],
    ['它不赶走困意，只是先一步', '占住接收位', '——'],
    ['困意分子被挡在门外，', '人自然清醒', '。']
  ];
  body.forEach((row, i) => {
    const k = ease.outBack(seg(t, 0.9 + i * 0.25, 1.3 + i * 0.25));
    if (k > 0)
      kit.withTransform(ctx, { x: 120 * U, y: (445 + i * 56) * U + (1 - k) * 30 * U }, () =>
        parts(ctx, kit, 0, 0, 28, [[row[0], C.ink], [row[1], C.pink], [row[2], C.ink]], kit.FONT.hei)
      );
  });

  // 名牌：底部居中的墨色胶囊，关键词换高亮色
  plate(ctx, U, kit, W / 2, H - 130 * U, 38, [['咖啡因如何', C.paper], ['赶走困意', C.yellow]], ease.outBack(seg(t, 1.4, 1.85)));
  kit.vignette(ctx, W, H, { strength: 0.25 });
}

/** 镜 2（3–7s）招牌镜头：三件证物钉成一排，第三件后面升起半调大数字，最后一枚印章砸下 */
function shotCase(ctx, W, H, t, kit, m) {
  const U = Math.min(W, H) / 1080;
  const { seg, ease, lerp, pulse, shake, spring } = m;
  const HIT = 2.8; // 落章时刻（本镜内秒数）
  const [sx, sy] = shake(t, HIT, 10 * U, 0.25);
  const X = [420, 960, 1500];

  ctx.save();
  ctx.translate(sx, sy);
  base(ctx, W, H, kit);
  // dot-bloom：落章那一刻网点鼓一下
  halo(ctx, W, H, U, kit, m, 1500, 560, 1 + 0.5 * pulse(t, HIT, 0.5));

  // exhibit-numeral：半调填充的大数字从第三件证物背后升起（贴图上用 source-atop，只在字里出现）
  const num = kit.memo('proof-exhibit-3', () =>
    kit.toTexture(W, H, x => {
      x.font = kit.font(860, kit.FONT.song, 900);
      x.textAlign = 'center';
      x.fillStyle = C.yellow;
      x.strokeStyle = C.yellow;
      x.lineWidth = 24;
      x.lineJoin = 'round';
      x.strokeText('3', 1560 * U, 940 * U);
      x.fillText('3', 1560 * U, 940 * U);
      x.globalCompositeOperation = 'source-atop';
      kit.halftone(x, c => kit.rectPath(c, 0, 0, W, H), { step: 22, angle: Math.PI / 4, color: C.pink, density: 0.4 });
    })
  );
  const rise = ease.outBack(seg(t, 2.1, 2.6));
  if (rise > 0) ctx.drawImage(num, 0, 300 * U * (1 - rise));

  // 三件证物：纸卡带墨线，带过冲弹出；卡里一件平涂 + 墨线的展品
  X.forEach((cx, i) => {
    const t0 = 0.4 + i * 0.8;
    const k = ease.outBack(seg(t, t0, t0 + 0.4));
    if (k <= 0) return;
    kit.withTransform(ctx, { x: cx * U, y: 540 * U, scale: k }, () => {
      ctx.lineJoin = 'round';
      ctx.fillStyle = C.paper;
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 6 * U;
      kit.roundRectPath(ctx, -190 * U, -180 * U, 380 * U, 360 * U, 18 * U);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = C.pink;
      kit.circlePath(ctx, -150 * U, -140 * U, 12 * U);
      ctx.fill();
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 4 * U;
      ctx.stroke();
      heavy(ctx, U, kit, String(i + 1), 60 * U, -100 * U, 120, C.ink, C.pink);

      if (i === 0) {
        cup(ctx, U, kit, t, -30 * U, 150 * U, 0.42);
      } else if (i === 1) {
        // 挡墙：墨色立柱从底线升起
        const up = ease.outBack(seg(t, t0 + 0.3, t0 + 0.7));
        ctx.fillStyle = C.ink;
        ctx.fillRect(48 * U, 150 * U - 170 * U * up, 24 * U, 170 * U * up);
        // 困意分子：三颗带墨线的圆点滑过来，撞到墙就停，停稳后一抖一抖
        const go = ease.outCubic(seg(t, t0 + 0.4, t0 + 1.0));
        const done = t > t0 + 1.0;
        for (let j = 0; j < 3; j++) {
          const jit = done ? ((kit.boil(t, 10) + j) % 2 ? 2 : -2) * U : 0;
          const x = lerp(-150 * U, 20 * U, go) + jit;
          ctx.fillStyle = C.cobalt;
          ctx.strokeStyle = C.ink;
          ctx.lineWidth = 5 * U;
          kit.circlePath(ctx, x, (10 + j * 50) * U, 22 * U);
          ctx.fill();
          ctx.stroke();
        }
      } else {
        mascot(ctx, U, kit, t, 0, 30 * U, 0.95, ease.outBack(seg(t, HIT, HIT + 0.25)));
      }
    });
    plate(ctx, U, kit, cx * U, 770 * U, 28, [[STEPS[i], C.paper]], ease.outBack(seg(t, t0 + 0.3, t0 + 0.7)));
  });

  // 证物之间的墨色箭头：链条
  for (let i = 0; i < 2; i++) {
    const k = ease.outBack(seg(t, 1.1 + i * 0.8, 1.45 + i * 0.8));
    if (k <= 0) continue;
    const ax = X[i] + 215;
    const bx = X[i + 1] - 215;
    kit.withTransform(ctx, { x: ((ax + bx) / 2) * U, y: 540 * U, scale: k }, () =>
      kit.arrow(ctx, (-(bx - ax) / 2) * U, 0, ((bx - ax) / 2) * U, 0, { color: C.ink, width: 6 * U, head: 20 * U })
    );
  }

  // stamp-slam：印章从 2.6 倍砸到 1 倍（0.09 秒），落地后小回弹
  if (t >= HIT) {
    const sc = lerp(2.6, 1, ease.inCubic(seg(t, HIT, HIT + 0.09))) * (1 - 0.06 * (1 - spring(t - HIT - 0.09, { freq: 3, damp: 0.3 })));
    kit.withTransform(ctx, { x: 1500 * U, y: 470 * U, scale: sc, rot: -0.14 }, () => {
      ctx.strokeStyle = C.red;
      ctx.lineWidth = 10 * U;
      kit.roundRectPath(ctx, -230 * U, -80 * U, 460 * U, 160 * U, 22 * U);
      ctx.stroke();
      ctx.lineWidth = 4 * U;
      kit.roundRectPath(ctx, -208 * U, -60 * U, 416 * U, 120 * U, 14 * U);
      ctx.stroke();
      ctx.fillStyle = C.red;
      ctx.font = kit.font(110, kit.FONT.hei, 900);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('已结案', 0, 6 * U);
    });
  }
  ctx.restore();

  // 档案装置与字幕条是屏幕层：不跟镜头震
  chip(ctx, U, kit, 60, '案卷 No. 007', C.ink, C.paper);
  chip(ctx, U, kit, 340, '第二章 · 结案', C.paper, C.ink);
  statusChip(ctx, W, U, kit, '2026-12-12 · 已归档');
  plate(ctx, U, kit, W / 2, H - 110 * U, 38, [['第三步：', C.paper], [STEPS[2], C.yellow]], ease.outBack(seg(t, 2.5, 2.9)));
  kit.vignette(ctx, W, H, { strength: 0.25 });
}

export function draw(ctx, W, H, t, { kit, motion }) {
  if (t < 3) shotCover(ctx, W, H, t, kit, motion);
  else shotCase(ctx, W, H, t - 3, kit, motion);
}
