# 字幕新闻（caption-news）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
关掉声音也能看懂的竖屏时代新闻：真实素材当底，巨大的字幕本身就是主角，每个数字都必须当场交出来源。
对照 posters/caption-news.webp，像不像看这 5 条：
1. 竖屏构图（9:16），素材压暗当底（0.5~0.65 黑），巨字幕占画面 1/3 以上、象牙白 #F7F5EF + 20px 深柔阴影。
2. 中文 900 字重 88px，裁决行 110px；英文 33px 在下；每个数字都带一行来源（SOURCE · 机构 · 年份）。
3. 字幕砸入 + 数字当场跳上去（count-up），一字一顿，来源行在数字落定后才出。
4. 底是真实影像/色块场景，压暗不与字幕争；字幕永远在安全区内、不切边不重叠。
5. 每个镜头只讲一句话一个数字；停留 ≥ max(1.8s,台词+0.6s)，让静音观众读完。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'caption-news',
  palette: ['#12161C', '#F7F5EF', '#E15119', '#7C878D'],
  type: ['Arial Black', 'Microsoft YaHei', 'Arial'],
  subtitle: 'giant vertical caption, 88px CN 900 over 33px EN, ivory with soft shadow',
  moves: ['caption-slam', 'number-count', 'source-tag', 'lower-third', 'push-in', 'word-highlight'],
  signature: 'caption-slam',
  transitions: ['cut', 'caption-slam', 'push-in'],
};
```

- caption-slam：巨字幕整块砸入、轻微过冲回正，一镜一句（招牌动作）。
- number-count：数字当场从 0 跳到真值，落定那一帧才停。
- source-tag：来源行在数字落定后打出（SOURCE · 机构 · 年份）。
- lower-third：底部信息条翻字换人，不撤条只换内容。
- push-in：素材缓推近，字幕不动。
- word-highlight：一句话里一个词换强调橙 #E15119，全句只高亮一处。

## 2 实现路线
路线：屏幕界面（竖屏新闻）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 素材底：`ctx.fillStyle='#4A4640';ctx.fillRect(0,0,W,H)` + 压暗 `rgba(18,22,28,0.55)`
- 巨字幕：`kit.textReveal(ctx,'七成新增',x,y,k,{size:118,color:'#F7F5EF',family:kit.FONT.hei})`
- 数字：`lerp(0,72,seg(t,0.2,1.3))` 取整后 fillText
- 来源：`kit.textReveal(ctx,'SOURCE · 统计局',...,{size:40,color:'#F7F5EF'})`
- 字幕板：`kit.subtitle(ctx,[…],{bg:'#12161C',color:'#F7F5EF',size:36})`
关键算法：
1. 字幕砸入 `k=snap(seg(t,0.15,0.6))`，scale 由 0.8 到 1，末段轻微过冲。
2. 数字跳 `n=Math.round(lerp(0,target,seg(t,0.2,1.3)))`，落定帧锁真值。
3. 来源延后 `seg(t,0.9,1.3)`，数字先落、来源后出。
4. 阴影用 `ctx.shadowColor/shadowBlur` 20px，象牙白字压暗底。
5. 一镜一句一数，停留 ≥ max(1.8s,台词+0.6s)，写进 HOLDS。

## 3 硬常量
- 配色：暗底 #12161C · 象牙白 #F7F5EF · 强调橙 #E15119 · 次级灰 #7C878D（取自海报）。
- 线宽：字幕阴影 20px · 来源行高 4px 间隔 · 强调下划线 8px。
- 帧率与抽帧：24fps 连续；数字 count-up 逐帧跳、落定锁真值；不做变速。
- 字幕：竖屏 9:16，中文 88px/裁决 110px 900 字重，英文 33px，底部安全区内，停留 ≥ max(1.8s,台词+0.6s)。
- 构图：竖屏满幅；巨字幕占画面宽 ≥ 4/5、居中偏下；数字在字幕上方 1/3；来源行贴数字下方；底部 110px 留信息条。

## 4 素材与降级
- 需要：真实新闻素材（用户 import_media 导入）；无素材时用色块场景替身。
- 替身：素材 → 中性色块 + 轻纹理；人物 → 剪影色块；字幕是主角，素材只作暗底。
- 最低可接受：竖屏暗底 + 象牙白巨字幕 + 数字 count-up + 来源行 + 一处橙色高亮。

## 5 禁用项
- 不许字幕小，关掉声音看不清就是错（≥ 88px）。
- 不许数字不交来源，每个数字必须带一行 SOURCE。
- 不许素材比字幕亮，素材压暗至少 0.5 黑。
- 不许一镜多句多数字，一句一数。
- 不许字幕切边或与信息条重叠。
- 转场用字幕砸入/推近，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——巨字幕砸入
```js
function shotCaption(t){
  const C={ivory:'#F7F5EF',dark:'#12161C'};
  ctx.fillStyle='#4A4640';ctx.fillRect(0,0,W,H);
  ctx.fillStyle='rgba(18,22,28,0.55)';ctx.fillRect(0,0,W,H);
  const k=snap(seg(t,0.15,0.6));
  ctx.save();ctx.translate(0,H*0.55);ctx.scale(k,k);
  ctx.fillStyle=C.dark;ctx.fillRect(0,-140*U,W,300*U);
  ctx.fillStyle=C.ivory;kit.textReveal(ctx,'七成新增',90*U,-90*U,seg(t,0.4,0.9),{size:118,color:C.ivory,family:kit.FONT.hei});
  ctx.restore();
  kit.textReveal(ctx,'70%',90*U,H*0.32,seg(t,0.6,1.1),{size:150,color:C.ivory,family:kit.FONT.sans});
  kit.subtitle(ctx,['来源：国家统计局',{text:'SOURCE: NBS 2025',size:26}],{x:610*U,y:H-110*U,w:700*U,size:36,bg:C.dark,color:C.ivory});
}
```
### 例 2：招牌镜头——数字当场跳与来源行
```js
function shotCount(t){
  const C={ivory:'#F7F5EF',dark:'#12161C',sig:'#E15119'};
  ctx.fillStyle='#3E4148';ctx.fillRect(0,0,W,H);
  ctx.fillStyle='rgba(18,22,28,0.6)';ctx.fillRect(0,0,W,H);
  const n=Math.round(lerp(0,72,seg(t,0.2,1.3)));
  ctx.fillStyle=C.ivory;kit.textReveal(ctx,String(n),120*U,300*U,1,{size:220,color:C.ivory,family:kit.FONT.sans});
  ctx.fillStyle=C.sig;ctx.fillRect(120*U,600*U,260*U,8*U);
  kit.textReveal(ctx,'SOURCE · 统计局',120*U,660*U,seg(t,0.9,1.3),{size:40,color:C.ivory,family:kit.FONT.hei});
  kit.subtitle(ctx,['数字当场交来源',{text:'NUMBER + SOURCE',size:26}],{x:610*U,y:H-110*U,w:700*U,size:36,bg:C.dark,color:C.ivory});
}
```

## 7 融合接口
- 可借出：象牙白 #F7F5EF、强调橙 #E15119、招牌动作 caption-slam、转场 push-in。
- 相容：电视新闻包装、1920s 新闻影片、实时倒计时（数字语言同源）。
- 融合做法：对方 palette 带 #12161C；相邻镜 transitions 用 caption-slam 或 cut；字幕镜与对方图表镜交替。
- 不能混：赛璐璐、水彩、霓虹——新闻的暗底巨字一遇风格化图形就破。

## 8 自检清单
- [ ] 竖屏满幅，素材压暗当底，字幕是主角
- [ ] 中文 88px/裁决 110px 900 字重，英文 33px，象牙白 + 柔阴影
- [ ] 每个数字带一行来源，来源在数字落定后出
- [ ] 数字 count-up 落定锁真值，一镜一句一数
- [ ] 强调橙一句只高亮一处，字幕不切边不重叠
- [ ] 停留 ≥ max(1.8s,台词+0.6s)，底部留信息条
