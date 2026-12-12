# 萤火点彩（firefly-pointillism）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
黑底上成千上万个会呼吸的柔光点组成人、兽、草、月、雨和字；点从不被创造或消灭，只会散开、飞走、在别处重新聚成新的东西。
对照 posters/firefly-pointillism.webp，像不像看这 5 条：
1. 近黑底 #0A0D08，画面全部由柔光点组成；主角暖黄绿 #B2A076 / 核 #F5ECC6，每角色独占一色贯穿所有变形。
2. 点守恒：总点数不变，只从一种形散开再聚成另一种形（散→飞→聚），不凭空增减。
3. 点会呼吸（亮度脉动）但落定后绝对静止（只允许亚像素闪），落地时短闪一下；抖动网格采样不是随机。
4. 标题也是点做的：文字渲成遮罩在抖动网格上采样，一个采样一个粒子；中文 140~170px 约 3400 点。
5. 主体点群占画面 1/2 以上、偏一侧；字放空白天空左对齐、绝不在角色正上方、绝不用底板；60fps 逐帧不跳帧。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'firefly-pointillism',
  palette: ['#0A0D08', '#B2A076', '#F5ECC6', '#A3B286', '#73965F'],
  type: ['Arial', 'Microsoft YaHei', 'Consolas'],
  subtitle: 'title made of dots, 150px CN, left-aligned in empty sky, no plate',
  moves: ['point-scatter', 'point-gather', 'point-breathe', 'shape-morph', 'text-points', 'landing-flash'],
  signature: 'shape-morph',
  transitions: ['cut', 'shape-morph', 'point-scatter'],
};
```

- point-scatter：点群从当前形散开飞走，点数不变（招牌动作之一）。
- point-gather：点群在别处重新聚成新形（招牌动作）。
- point-breathe：点亮度脉动呼吸，落定后静止只亚像素闪。
- shape-morph：散→飞→聚完成形变，点守恒。
- text-points：标题渲成遮罩，在抖动网格上采样成点字。
- landing-flash：点落位时短闪一下再静止。

## 2 实现路线
路线：数据发光（萤火点彩）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 黑底：`ctx.fillStyle='#0A0D08';ctx.fillRect(0,0,W,H)` 近黑
- 点群：`kit.glowDot(ctx,x,y,r,color,{blur:8,core:'#F5ECC6'})` 柔光点
- 呼吸：`alpha=0.6+0.4*Math.sin(t*2+i)` 点亮度脉动
- 形变：`x=lerp(src[i].x,dst[i].x,ease.inOutCubic(seg(t,0.2,0.8)))` 点守恒
- 呼吸：`const b=0.6+0.4*Math.sin(t*2+i);kit.glowDot(ctx,x,y,r,color,{blur:8})` 亮度脉动
- 点字：文字遮罩采样 → `kit.glowDot(ctx,x,y,3,color)` 阵列
关键算法：
1. 点守恒：`N` 固定，src/dst 两组目标点一一对应，插值移动不增减。
2. 抖动网格：采样点用 `hash(i,seed)` 微偏移，不用 Math.random。
3. 呼吸：`alpha=0.6+0.4*sin(t*2+phase)`，落定后 phase 固定只亚像素闪。
4. 点字：先在离屏画文字，按网格采样亮点，一个亮点一个 glowDot。
5. 60fps 逐帧不跳帧，落地 landing-flash 短闪。

## 3 硬常量
- 配色：黑底 #0A0D08 · 主角 #B2A076 · 核 #F5ECC6 · 同伴 #A3B286 · 地面 #73965F（取自海报）。
- 线宽：柔光点半径 3~6px + blur 8px；点字 150px 字约 3400 点。
- 帧率与抽帧：60fps 逐帧不跳帧；呼吸脉动连续；落定后只亚像素闪。
- 字幕：点做的标题中文 140~170px 左对齐落空白天空，绝不在角色正上方、无底板；拉丁行 30~40px 约 800 点。
- 构图：点群主体占画面 ≥ 1/2、偏一侧；天空留白给点字；字左对齐、不在角色上方。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：柔光点 → kit.glowDot；点字 → 文字遮罩网格采样；形变 → 点插值守恒；呼吸 → sin 脉动。
- 最低可接受：近黑底 + 柔光点群 + 点守恒形变 + 点做的标题 + 呼吸脉动。

## 5 禁用项
- 不许点凭空增减（必须守恒：散→飞→聚）。
- 不许随机采样（抖动网格确定性 hash）。
- 不许落定后还大幅闪动（只亚像素闪 + 落地短闪）。
- 不许字用平滑字体（必须点做的）。
- 不许字放角色正上方或加底板。
- 不许跳帧（60fps 逐帧）。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——点群聚成形体并呼吸
```js
function shotGather(t){
  const C={bg:'#0A0D08',body:'#B2A076',core:'#F5ECC6'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const cx=1300*U,cy=560*U,k=ease.inOutCubic(seg(t,0.2,0.85));
  for(let i=0;i<420;i++){
    const a=hash(i,1)*TAU,rr=200*U+hash(i,2)*180*U;
    const sx=cx+Math.cos(a)*700*U,sy=cy+Math.sin(a)*600*U;
    const dx=cx+Math.cos(a)*rr,dy=cy+Math.sin(a)*rr*1.3;
    const x=lerp(sx,dx,k),y=lerp(sy,dy,k);
    const breathe=0.6+0.4*Math.sin(t*2+i*0.1);
    ctx.globalAlpha=breathe;kit.glowDot(ctx,x,y,4*U,C.body,{blur:8*U,core:C.core});
  }
  ctx.globalAlpha=1;
  kit.subtitle(ctx,['聚成一只鹿',{text:'A DEER OF LIGHT',size:26}],{x:100*U,y:160*U,w:900*U,size:44,bg:null,color:C.core});
}
```
### 例 2：招牌镜头——点做的标题与散开
```js
function shotText(t){
  const C={bg:'#0A0D08',body:'#A3B286',core:'#EEF5D6'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const k=seg(t,0.1,0.7),scatter=seg(t,0.7,1.2);
  for(let i=0;i<900;i++){
    const col=i%30,row=Math.floor(i/30);
    let x=120*U+col*22*U,y=200*U+row*22*U;
    const on=(col>2&&col<26&&row>1&&row<12);
    if(!on)continue;
    x+=scatter*(hash(i,7)*500-250)*U;y+=scatter*(hash(i,9)*400-200)*U;
    ctx.globalAlpha=k*(0.7+0.3*Math.sin(t*3+i));kit.glowDot(ctx,x,y,3*U,C.body,{blur:6*U,core:C.core});
  }
  ctx.globalAlpha=1;
  kit.subtitle(ctx,['点字',{text:'MADE OF DOTS',size:26}],{x:100*U,y:H-140*U,w:900*U,size:40,bg:null,color:C.core});
}
```

## 7 融合接口
- 可借出：主角色 #B2A076、核色 #F5ECC6、招牌动作 shape-morph、转场 point-scatter。
- 相容：流场风线（点线同源）、萤火/魔法夜景、数据发光。
- 融合做法：对方 palette 带 #0A0D08；相邻镜 transitions 用 point-scatter 或 cut；点群镜与对方光效镜交替。
- 不能混：赛璐璐、水彩、印刷网点——柔光点一遇硬边平涂就破。

## 8 自检清单
- [ ] 全画面由柔光点组成，近黑底
- [ ] 点守恒：散→飞→聚，不凭空增减
- [ ] 抖动网格确定性采样，非随机
- [ ] 点呼吸脉动，落定后只亚像素闪 + 落地短闪
- [ ] 标题点字左对齐落空白天空，不在角色上方无底板
- [ ] 60fps 逐帧不跳帧，每角色独占一色
