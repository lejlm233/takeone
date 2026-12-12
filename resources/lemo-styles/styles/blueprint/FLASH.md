# 蓝图 / 工程制图（blueprint）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
暗色绘图桌上铺一张氰版蓝图纸，白色制图线按工程顺序自己画出来，标注跟着零件动，末尾一枚红印章裁决。
对照 posters/blueprint.webp，像不像看这 5 条：
1. 画面只有蓝与白：纸 #1D3B78（明度在 #18336B~#2A58A6 间变化），线 #E7F0F9；白只变粗细软硬，绝不换色相。
2. 唯一非蓝色是橡皮图章墨（红 #E20412），全片只用一次，承担裁决；高潮真物只带白光不换色。
3. 线宽四档 3.2/2.0/1.25/0.9 图纸单位，屏幕线宽 = 图纸线宽 × zoom^0.65；近景不变香肠、远景不消失。
4. 绘制顺序写死：中心线 → 轮廓 → 细节 → 排线 → 尺寸 → 气泡编号 → 标签；笔尖 24fps 全程发光逐字写。
5. 字幕半透明浅底 + 双白细线 + 「NOTE / n」格 + 小引线，逐字写出，放在图外的空白天空处，绝不压底。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'blueprint',
  palette: ['#18336B', '#2A58A6', '#E7F0F9', '#0D1116', '#E20412'],
  type: ['Segoe Print', 'Consolas', 'KaiTi'],
  subtitle: 'on-sheet, 40px CN over 26px EN, 浅底 + 双白细线 + NOTE 格 + 引线',
  moves: ['ink-draw', 'tip-glow', 'hatch-fill', 'dim-grow', 'stamp-down', 'sheet-pan'],
  signature: 'ink-draw',
  transitions: ['cut', 'match-cut', 'redraw'],
};
```

- ink-draw：白线按中心线→轮廓→细节→排线→尺寸→气泡→标签顺序逐层画出，笔尖发光（招牌动作）。
- tip-glow：笔尖一点柔光走在最前，弧长截断决定画到哪。
- hatch-fill：细线阴影统一 45°、间距 8~14 图纸单位，随 zoom 缩放。
- dim-grow：尺寸线两端延伸 → 数字随活动件实时改，读数带单位。
- stamp-down：红印章全片一次落下，带极小机位颤动，承担裁决。
- sheet-pan：整张纸是物件，在暗桌面上平移/推近/斜投影系数 0→0.5 转出厚度。

## 2 实现路线
路线：线稿图解（氰版晒图）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸：`ctx.drawImage(kit.memo('bpaper'+W+H,()=>kit.toTexture(W,H,c=>{/*fbm 两档蓝+折痕+漂白边*/})),0,0)`
- 白线：`ctx.strokeStyle='#E7F0F9'; ctx.lineWidth=3.2*Math.pow(z,0.65)*U; tracePartial(ctx,pts,k)` 弧长截断
- 排线：`kit.hatch(ctx,pathFn,{angle:Math.PI/4,gap:10*U,color:'#E7F0F9',width:1.25*U})`
- 笔尖：`kit.glowDot(ctx,x,y,6*U,'#E7F0F9',{blur:20*U,core:'#FFFFFF'})`
- 印章：`kit.roundRectPath(ctx,x,y,w,h,6*U)` + `ctx.strokeStyle='#E20412'`
关键算法：
1. 屏幕线宽 = 图纸线宽 × zoom^0.65（写进每层 stroke），近景不粗成香肠。
2. 每种线按弧长截断：`kit.tracePartial(ctx,pts,k)` 或 `kit.cutPath` 逐点连线，k 由 `seg(t,a,b)` 给。
3. 斜投影深度系数 0→0.5 动画：y' = y·(1−d·0.5)，让平面「转」出厚度，投影公式本身不变。
4. 虚线三种（中心线长-短、隐藏线短划、剖切长-短-短）用 `setLineDash`，间距随 zoom 缩放。
5. 字幕独立叠加不进纸缓冲；主图距任何取景纸边 ≥ 960/zoom。

## 3 硬常量
- 配色：纸 #18336B→#2A58A6 · 线 #E7F0F9 · 桌面 #0D1116 · 印章 #E20412 · 晒褪 #5B8CC4（取自海报）。
- 线宽：四档 3.2/2.0/1.25/0.9 图纸单位；排线间距 8~14；屏幕线宽 × zoom^0.65。
- 帧率与抽帧：24fps 一拍一，画线错峰落拍；只有拍纸/盖章给极小机位颤。
- 字幕：浅底 + 双白细线 + NOTE 格 + 引线，逐字约 0.35s，约 40px 中文/26px 英文；放在图外空白天空处。
- 构图：主图距纸边 ≥ 960/zoom（约画宽 50%）；中景主体高 ≈ 画高 80%、一侧留天空；底部 170px 留字幕/图框外。
- 停留：要读的图号/尺寸静止 ≥ 1.8s，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：氰版晒图纹理 → `kit.toTexture` 里 fbm 两档蓝 + 折痕；真 3D 物件 → 正投影/斜投影线稿；笔尖辉光 → `kit.glowDot`；印章 → 圆角矩形 + 红描边。
- 最低可接受：蓝纸白线 + 四档线宽 + 逐层画出 + 45° 排线 + 双细线 NOTE 字幕 + 一次红印章。

## 5 禁用项
- 不许全息 HUD（发光线框、3D 环绕）；不许白板马克笔、铜版排线当主调。
- 不许任何 3D 渲染语言——只准正投影与斜/等轴测投影。
- 除印章外不许第二种非蓝色；白不许有色相变化；高潮真物只用白光。
- 不许收尾溶解；只准重拍硬切或改图号切换。
- 不许主图靠纸边（大全景会拍到桌）；不许向上爆炸撞页眉（侧向炸开压扁长件）。
- 不许把字幕画进墨缓冲（会掉出纸外挡不住线）。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——总装图按工程顺序逐层画出
```js
function shotAssembly(t) {
  const C={paper:'#18336B',line:'#E7F0F9',desk:'#0D1116',red:'#E20412'};
  ctx.fillStyle=C.desk; ctx.fillRect(0,0,W,H);
  ctx.fillStyle=C.paper; ctx.fillRect(80*U,80*U,W-160*U,H-160*U);
  const z=1; const lw=w=>w*Math.pow(z,0.65)*U; const k=snap(seg(t,0.2,1.8));
  const core=c=>kit.roundRectPath(c,700*U,300*U,620*U,420*U,10*U);
  const layers=[snap(seg(t,0.2,0.7)),snap(seg(t,0.6,1.1)),snap(seg(t,1.0,1.5)),snap(seg(t,1.4,1.9))];
  ctx.strokeStyle=C.line; ctx.lineWidth=lw(3.2); core(ctx); ctx.globalAlpha=layers[0]; ctx.stroke();
  ctx.globalAlpha=layers[1]; kit.hatch(ctx,core,{angle:Math.PI/4,gap:10*U,color:C.line,width:lw(1.25)});
  kit.circlePath(ctx,1010*U,510*U,120*U); ctx.lineWidth=lw(2); ctx.globalAlpha=layers[2]; ctx.stroke();
  ctx.setLineDash([16*U,10*U,4*U,10*U]); ctx.beginPath(); ctx.moveTo(700*U,510*U); ctx.lineTo(1320*U,510*U); ctx.globalAlpha=layers[3]; ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha=1;
  kit.glowDot(ctx,700*U+620*U*k,300*U,6*U,C.line,{blur:20*U,core:'#FFFFFF'});
  kit.textReveal(ctx,'一杯咖啡的能量',120*U,150*U,snap(seg(t,0.3,1.0)),{size:64,color:C.line,family:kit.FONT.hand});
  kit.subtitle(ctx,['FIG. 1 · 总装图',{text:'GENERAL ARRANGEMENT',size:24}],{x:340*U,y:H-170*U,w:640*U,size:40,bg:'rgba(231,240,249,0.15)',color:C.line});
}
```
### 例 2：招牌镜头——雨滴落纸晕出深蓝，一枚红章裁决
```js
function shotStamp(t) {
  const C={paper:'#18336B',line:'#E7F0F9',desk:'#0D1116',red:'#E20412'};
  ctx.fillStyle=C.desk; ctx.fillRect(0,0,W,H); ctx.fillStyle=C.paper; ctx.fillRect(80*U,80*U,W-160*U,H-160*U);
  kit.circlePath(ctx,960*U,680*U,300*U); ctx.fillStyle='#21478D'; ctx.fill();
  const wet=snap(seg(t,0.2,1.0)); ctx.globalAlpha=wet*0.5;
  kit.circlePath(ctx,960*U,680*U,300*U*(0.5+0.5*wet)); ctx.strokeStyle='#5B8CC4'; ctx.lineWidth=6*U; ctx.stroke(); ctx.globalAlpha=1;
  kit.hatch(ctx,c=>kit.circlePath(c,960*U,680*U,300*U),{angle:Math.PI/4,gap:10*U,color:C.line,width:1.25*U});
  const drop=ease.outCubic(seg(t,1.1,1.5)), shake=Math.sin(t*30)*6*(1-seg(t,1.5,2.0));
  ctx.save(); ctx.translate(1480*U+shake,760*U); ctx.scale(1+1.4*(1-drop),1+1.4*(1-drop));
  kit.roundRectPath(ctx,-140*U,-60*U,280*U,120*U,8*U); ctx.lineWidth=6*U; ctx.strokeStyle=C.red; ctx.stroke();
  ctx.restore();
  kit.textReveal(ctx,'APPROVED',1320*U,770*U,snap(seg(t,1.5,1.9)),{size:40,color:C.red,family:kit.FONT.mono});
  kit.textReveal(ctx,'挡住困意分子',120*U,160*U,snap(seg(t,0.5,1.2)),{size:60,color:C.line,family:kit.FONT.hand});
  kit.subtitle(ctx,['FIG. 2 · 修订',{text:'REVISION',size:24}],{x:340*U,y:H-170*U,w:640*U,size:40,bg:'rgba(231,240,249,0.15)',color:C.line});
}
```

## 7 融合接口
- 可借出：纸蓝 `#18336B`、线白 `#E7F0F9`、字体 Segoe Print；动作 ink-draw；转场 cut / redraw
- 相容：剖线硬核图解（hardcore-info）、地铁线路图（transit-map）、剖面流水线（assembly-line-diagram）——本风格出制图版面，对方出剖线或线路拓扑
- 融合做法：对方 palette 带上 `#18336B` 或 `#E7F0F9`；相邻两镜 transitions 都留 cut，改图号用 redraw
- 不能混：白板马克笔、全息 HUD、等轴测平涂——氰版蓝白一破就不像

## 8 自检清单
- [ ] 每帧只有蓝白，白只变粗细软硬，没有第二种色相（印章例外且只用一次）
- [ ] 四档线齐全，屏幕线宽按 zoom^0.65，近景没变香肠
- [ ] 三种虚线随 zoom 缩放，排线 45° 间距 8~14
- [ ] 绘制顺序严格中心线→轮廓→细节→排线→尺寸→气泡→标签
- [ ] 每个实体先填纸色再描轮廓，叠加处不互相压穿
- [ ] 笔尖 24fps 发光，弧长截断逐层落拍
- [ ] 字幕双白细线 + NOTE 格 + 引线，在图外天空处不压底
- [ ] 主图距纸边 ≥ 960/zoom，大全景没拍到桌
- [ ] 印章唯一非蓝墨、只用一次；真物只带白光
- [ ] 转场只有重拍硬切与改图号，没有溶解
