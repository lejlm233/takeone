# 手绘笔记（sketchnote）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一页点阵纸上的视觉笔记当着观众画出来：黑色针管笔写画、灰马克笔给体积、一支黄笔只标最重要的那条线。
对照 posters/sketchnote.webp，像不像看这 5 条：
1. 画幅就是满屏点阵暖白纸（#FAF8F4，点距 26px、点径 1.3px，画在世界空间随相机缩放）；没有桌面、本边、手、笔道具。
2. 一切按笔速画出：针管笔双遍描（第二遍细 0.6× 淡 0.5α）、灰马克笔 multiply 铺、字沿骨架一笔笔写；没有淡入、没有整块出现。
3. 三件工具固定：黑细针管笔、三档灰马克笔、一支黄笔；黄只给一条线索 + 编号横幅 + 粗箭头，其余全黑灰。
4. 马克笔 multiply 铺、重叠成条纹、边缘留积墨线；阴影只有右下同一方向；体积靠灰不靠黑填。
5. 字幕是画框底部一条纸片 + 角上灰胶带，中文手写 ≥ 40px 上、英文注释 ≈ 31px 下、不折行；主体待在纸片上方。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'sketchnote',
  palette: ['#FAF8F4', '#1E1E22', '#5B5852', '#F5AA00'],
  type: ['Comic Sans MS', 'KaiTi', 'Segoe Print'],
  subtitle: 'bottom, 40px CN over 31px EN, 纸片 + 灰胶带, 手写不折行',
  moves: ['pen-outline', 'marker-fill', 'hand-letter', 'banner-sweep', 'shape-match', 'dive-zoom'],
  signature: 'pen-outline',
  transitions: ['cut', 'match-cut', 'page-pan'],
};
```

- pen-outline：针管笔双遍描、三层正弦晃、闭形随机起笔收笔略过冲（招牌底层动作）。
- marker-fill：灰马克笔裁到抖动轮廓，半透明宽笔同角度 multiply 铺，重叠变深、边缘积墨。
- hand-letter：字迹细化成中线按笔序写，绝从左到右擦入；每字固定种子微倾浮动。
- banner-sweep：编号横幅先轮廓再纸色填再灰马克笔，标题一笔笔写，黄只扫一道。
- shape-match：推进圆形到固定屏尺寸，硬切到页上另一处同尺寸圆，全程同一页。
- dive-zoom：10~15× 俯冲进图标读微型注释，线宽与晃都在页单位里等比缩减。

## 2 实现路线
路线：板书手绘（点阵笔记）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸：`ctx.drawImage(kit.memo('skpaper'+W+H,()=>kit.toTexture(W,H,c=>{c.fillStyle='#FAF8F4';c.fillRect(0,0,W,H);c.fillStyle='#E6E1D6';for(let x=13;x<W;x+=26)for(let y=13;y<H;y+=26){c.beginPath();c.arc(x,y,1.3,0,TAU);c.fill();}})),0,0)`
- 针管笔：`kit.strokeHand(ctx,kit.wobble(pts,{amp:1.5,seed:i}),{color:'#1E1E22',width:3,seed:i})` 双遍
- 马克笔：`ctx.globalCompositeOperation='multiply'; kit.markerFill(ctx,pathFn,'rgba(100,100,110,0.18)',0.35)`
- 手写字：`kit.textReveal(ctx,str,x,y,k,{size,family:kit.FONT.hand})` 逐字写
- 字幕：`kit.subtitle(ctx,[…],{x,y,w,bg:'#FAF8F4',color:'#1E1E22'})` + 胶带角
关键算法：
1. 每元素固定种子；随机数按同一顺序消耗，半画的笔与画完的笔是同一条；只让晃相位每 2 帧沸腾一点。
2. 元素内顺序写死：轮廓 → 纸色填 → 马克笔 → 阴影 → 标签。
3. 马克笔 multiply 铺、永不沸腾；阴影形状减自身平移（even-odd）填右下。
4. 黄笔只给一条线 + 编号横幅 + 粗箭头；更深黄只给火花与收尾环。
5. 相机只在同一页上运动，转场靠平移/俯冲/形状匹配，不切页不淡化。

## 3 硬常量
- 配色：纸 #FAF8F4 · 墨 #1E1E22 · 笔记灰 #5B5852 · 黄 #F5AA00 · 点 #E6E1D6（取自海报）。
- 线宽：针管笔 2~4px（双遍第二遍 0.6×）· 点阵 26px 间距 1.3px 点 · 粗箭头约 8px。
- 帧率与抽帧：24fps；轮廓每元素 0.25~0.5s、字按人写字速度；只有晃相位二拍沸腾。
- 字幕：底部纸片 + 灰胶带，中文手写 ≥ 40px 上、英文 ≈ 31px 下、不折行；主体在纸片上方。
- 构图：正在讲的块占画高 1/2~2/3；一页最多四个字号；最终页没有低于 26px 的注释；块间留点阵空白。
- 停留：画完的整页静止 ≥ 1.8s，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：针管笔 → `kit.strokeHand` 双遍；马克笔 → `kit.markerFill` multiply + `kit.cutEdge` 毛边；手写字 → `kit.FONT.hand` 的 `textReveal`；纸胶带 → 一小块旋转灰矩形。
- 最低可接受：满屏点阵纸 + 双遍针管笔 + 灰马克体积 + 唯一黄线索 + 底部纸片字幕。

## 5 禁用项
- 不许手、桌面、本边、白板、黑板、水彩透视；不许字整块出现（擦入淡入都不行）。
- 不许逐帧重随机闪烁（元素固定种子，只晃相位沸腾一点）。
- 不许黄到处是（一变装饰就没含义）；不许页面拥挤或大块黑填、阴影方向乱。
- 不许最终页有小字；不许运镜时空帧（先起笔再移或留已画内容在画内）。
- 俯冲不许线变粗（线宽晃动都在页单位）；中文不许像系统字体。
- 转场只在同一页上，不许切页、淡化、翻页。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——编号横幅先出，标题一笔笔写，黄只扫一道
```js
function shotBanner(t) {
  const C={paper:'#FAF8F4',ink:'#1E1E22',note:'#5B5852',yellow:'#F5AA00'};
  ctx.drawImage(kit.memo('skpaper'+W+H,()=>kit.toTexture(W,H,c=>{c.fillStyle=C.paper;c.fillRect(0,0,W,H);c.fillStyle='#E6E1D6';for(let x=13;x<W;x+=26)for(let y=13;y<H;y+=26){c.beginPath();c.arc(x,y,1.3,0,TAU);c.fill();}})),0,0);
  const banner=c=>kit.roundRectPath(c,120*U,170*U,900*U,150*U,10*U);
  const k=snap(seg(t,0.2,0.8));
  kit.strokeHand(ctx,kit.wobble([[120,170],[1020,170],[1020,320],[120,320],[120,170]].map(p=>p.map(v=>v*U)),{amp:2,seed:4}),{color:C.ink,width:3*U,progress:k,seed:4});
  banner(ctx); ctx.fillStyle=C.paper; ctx.fill();
  ctx.globalCompositeOperation='multiply';
  kit.markerFill(ctx,banner,'rgba(100,100,110,0.20)',0.4);
  kit.markerFill(ctx,c=>kit.rectPath(c,140*U,292*U,560*U,16*U),C.yellow,0.5);
  ctx.globalCompositeOperation='source-over';
  kit.textReveal(ctx,'一杯咖啡的能量',150*U,280*U,snap(seg(t,0.6,1.6)),{size:82,color:C.ink,family:kit.FONT.hand});
  kit.textReveal(ctx,'01',160*U,290*U,snap(seg(t,0.3,0.9)),{size:46,color:C.ink,family:kit.FONT.hand});
  kit.strokeHand(ctx,[[200,520],[380,460],[560,520]].map(p=>p.map(v=>v*U)),{color:C.ink,width:4*U,progress:snap(seg(t,1.2,1.8)),amp:1.5,seed:6});
  kit.subtitle(ctx,['写出来才记得住',{text:'WRITE IT TO KNOW IT',size:31}],{x:120*U,y:H-130*U,w:900*U,size:40,bg:C.paper,color:C.ink});
}
```
### 例 2：招牌镜头——形状匹配切到同尺寸圆，俯冲读微型注释
```js
function shotDive(t) {
  const C={paper:'#FAF8F4',ink:'#1E1E22',note:'#5B5852',yellow:'#F5AA00'};
  ctx.drawImage(kit.memo('skpaper'+W+H,()=>kit.toTexture(W,H,c=>{c.fillStyle=C.paper;c.fillRect(0,0,W,H);c.fillStyle='#E6E1D6';for(let x=13;x<W;x+=26)for(let y=13;y<H;y+=26){c.beginPath();c.arc(x,y,1.3,0,TAU);c.fill();}})),0,0);
  const dive=ease.inOutCubic(seg(t,0.5,1.5)), z=1+11*dive;
  ctx.save(); ctx.translate(960*U,540*U); ctx.scale(z,z); ctx.translate(-960*U,-540*U);
  kit.strokeHand(ctx,kit.wobble([[740,400],[1180,400],[1180,700],[740,700],[740,400]].map(p=>p.map(v=>v*U)),{amp:2,seed:9}),{color:C.ink,width:3*U,seed:9});
  ctx.globalCompositeOperation='multiply';
  kit.markerFill(ctx,c=>kit.roundRectPath(c,760*U,420*U,400*U,260*U,8*U),'rgba(100,100,110,0.18)',0.4);
  ctx.globalCompositeOperation='source-over';
  kit.textReveal(ctx,'微观',800*U,480*U,snap(seg(t,1.4,2.0)),{size:26,color:C.note,family:kit.FONT.hand});
  ctx.restore();
  kit.strokeHand(ctx,[[120,860],[520,860]].map(p=>p.map(v=>v*U)),{color:C.yellow,width:8*U,progress:snap(seg(t,0.2,0.9)),amp:1,seed:2});
  kit.textReveal(ctx,'挡住困意分子',120*U,220*U,snap(seg(t,0.3,1.0)),{size:78,color:C.ink,family:kit.FONT.hand});
  kit.subtitle(ctx,['俯冲进去读细节',{text:'DIVE INTO THE DETAIL',size:31}],{x:120*U,y:H-130*U,w:900*U,size:40,bg:C.paper,color:C.ink});
}
```

## 7 融合接口
- 可借出：纸色 `#FAF8F4`、墨 `#1E1E22`、黄 `#F5AA00`、字体 Comic Sans MS；动作 pen-outline；转场 cut / match-cut
- 相容：马克笔纸（marker-paper）、白板讲解（whiteboard）、数据叙事（dataviz）——本风格出整理好的整页笔记，对方出解题过程或数据
- 融合做法：对方 palette 带上 `#FAF8F4` 或 `#F5AA00`；相邻两镜 transitions 都留 cut，同形切用 match-cut
- 不能混：白板讲解的实时擦除、水彩、矢量平涂、暗底——点阵纸马克笔一破就不像

## 8 自检清单
- [ ] 满屏点阵纸，无桌/本边/手/笔道具
- [ ] 一切按笔速画出，无淡入滑入整块出现
- [ ] 只有黑针管笔、三档灰马克笔、一支黄笔
- [ ] 手写字沿骨架一笔笔写，每元素固定种子
- [ ] 马克笔 multiply 铺、不沸腾、边缘积墨，阴影只右下
- [ ] 黄只给一条线 + 编号横幅 + 粗箭头
- [ ] 一页最多四个字号，元素内顺序轮廓→纸填→马克→阴影→标签
- [ ] 相机只在同一页运动，无切页淡化翻页
- [ ] 字幕底部纸片 + 灰胶带，中文≥40px 英文≈31px 不折行
- [ ] 主体在字幕纸片上方，画完整页静止 ≥ 1.8s
