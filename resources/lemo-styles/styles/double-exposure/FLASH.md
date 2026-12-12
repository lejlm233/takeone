# 双重曝光（double-exposure）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
动物剪影是一扇窗：深色兽形里装着它携带的那片地方，窗外的世界是它此刻所在；黑白photo，只有窗里的暖灯是彩色。
对照 posters/double-exposure.webp，像不像看这 5 条：
1. 整片黑白银盐调，只有剪影窗内的那一处暖灯是彩色（唯一暖色，全片只这一处）。
2. 深色兽形剪影是一扇窗：轮廓内是另一片地方（山林/城市/海），轮廓外是它此刻所在的空场；两层靠剪影边界分开。
3. 窗内景有景深/空气感，窗外景是低对比银灰；剪影边缘干净、轮廓一眼可认。
4. 字幕极少：衬线中文 ~36px + 英文斜体 ~28px，垫极淡柔影、无框无描边，放在窗外空处（天空/水/雪），绝不压剪影填充。
5. 剪影占画面 1/3 以上、居中；窗内景填满剪影，窗外留空给字幕；标题/片尾像显影——先模糊后变清。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'double-exposure',
  palette: ['#14161A', '#8B8D90', '#E8E6E0', '#D9A441', '#5A5C5E'],
  type: ['Georgia', 'Times New Roman', 'Microsoft YaHei'],
  subtitle: 'serif CN 36px + italic EN 28px, faint shadow, in empty sky only',
  moves: ['silhouette-window', 'inner-landscape', 'outer-world', 'warm-light', 'develop-in', 'match-dissolve'],
  signature: 'silhouette-window',
  transitions: ['cut', 'develop-in', 'silhouette-window'],
};
```

- silhouette-window：动物剪影是一扇窗，窗内是它携带的地方（招牌动作）。
- inner-landscape：窗内景有景深与层次，填满剪影。
- outer-world：窗外是此刻所在的低对比银灰空场。
- warm-light：窗内唯一暖灯（彩色），全片仅此一处。
- develop-in：标题/画面像显影先模糊后变清。
- match-dissolve：靠剪影形状匹配叠化换景（唯一允许的叠化）。

## 2 实现路线
路线：实拍替身（双重曝光）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 窗外：`ctx.fillStyle='#8B8D90';ctx.fillRect(0,0,W,H)` 银灰低对比空场
- 兽形剪影：`kit.polyPath(ctx,pts)` 深色兽形，作窗
- 窗内景：`kit.withClip(ctx,c=>kit.polyPath(c,pts),()=>{...})` 裁剪内画山林/景深
- 暖灯：`kit.glowDot(ctx,x,y,r,'#D9A441',{blur:24})` 窗内唯一彩色
- 字幕：`kit.subtitle(ctx,[…],{family:kit.FONT.serif,color:'#E8E6E0',size:36,bg:null})`
关键算法：
1. 剪影路径 `pts` 先定义，窗外画银灰，窗内用 withClip 只在该路径内画另一片地方。
2. 窗内景分层：远山（浅）→ 近树（深）+ 空气感，靠明度分层不是颜色。
3. 暖灯只一处 `glowDot` 暖黄，是全片唯一彩色像素。
4. 显影：`develop-in` 用 `ctx.filter='blur(...)'` 从大到 0（或全局 alpha），先糊后清。
5. 字幕放窗外空处，绝不压剪影填充。

## 3 硬常量
- 配色：窗外银灰 #8B8D90 · 剪影深 #14161A · 字白 #E8E6E0 · 暖灯 #D9A441 · 中灰 #5A5C5E（取自海报）。
- 线宽：剪影边缘硬边无描边 · 暖灯 blur 24px · 字幕 36px。
- 帧率与抽帧：24fps 连续；显影先模糊后变清；叠化靠剪影形状匹配。
- 字幕：衬线中文 ~36px + 英文斜体 ~28px，极淡柔影无框无描边，放窗外空处，停留 ≥ max(1.8s,台词+0.6s)。
- 构图：剪影占画面 ≥ 1/3、居中；窗内景填满剪影；窗外留上方/侧边空处给字幕；字幕绝不压填充。

## 4 素材与降级
- 需要：真实剪影兽形 + 两地影像（用户 import_media 导入），无素材用图元替身。
- 替身：兽形剪影 → 深色多边形；窗内地方 → 分层色块 + 景深；暖灯 → glowDot；显影 → blur 滤镜。
- 最低可接受：银灰窗外 + 深色兽形剪影窗 + 窗内分层景 + 一处暖灯 + 衬线字幕落空处。

## 5 禁用项
- 不许窗内出现第二种彩色，暖灯是全片唯一彩色。
- 不许字幕压在剪影填充上，只落窗外空处。
- 不许窗内外都是同一片景（必须两个地方）。
- 不许剪影边缘柔化，轮廓要干净可认。
- 不许用花哨转场，只靠形状匹配叠化/显影。
- 不许字幕加框加描边。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——兽形窗内的山林
```js
function shotWindow(t){
  const C={out:'#8B8D90',sil:'#14161A',light:'#D9A441'};
  ctx.fillStyle=C.out;ctx.fillRect(0,0,W,H);
  ctx.fillStyle='#A6A8AA';ctx.fillRect(0,0,W,300*U);
  const deer=[[560*U,880*U],[620*U,520*U],[720*U,340*U],[760*U,470*U],[900*U,320*U],[960*U,500*U],[1160*U,560*U],[1080*U,880*U]];
  ctx.fillStyle=C.sil;kit.polyPath(ctx,deer);ctx.fill();
  kit.withClip(ctx,c=>kit.polyPath(c,deer),()=>{
    ctx.fillStyle='#5A5C5E';kit.rectPath(ctx,400*U,300*U,1000*U,620*U);ctx.fill();
    ctx.fillStyle='#8A8C8E';kit.polyPath(ctx,[[400*U,620*U],[700*U,400*U],[1000*U,620*U]]);ctx.fill();
    kit.glowDot(ctx,900*U,520*U,26*U,C.light,{blur:24*U,core:'#F5D98A'});
  });
  kit.subtitle(ctx,['它带着这座山',{text:'THE MOUNTAIN IT CARRIES',size:28}],{x:120*U,y:120*U,w:900*U,size:36,bg:null,color:'#E8E6E0'});
}
```
### 例 2：招牌镜头——显影与匹配换景
```js
function shotDevelop(t){
  const C={out:'#7E8082',sil:'#14161A',light:'#D9A441'};
  ctx.fillStyle=C.out;ctx.fillRect(0,0,W,H);
  const blur=Math.max(0,18*U*(1-seg(t,0.2,1.0)));
  ctx.save();ctx.filter='blur('+blur+'px)';
  const bird=[[400*U,500*U],[700*U,360*U],[960*U,500*U],[1220*U,360*U],[1520*U,560*U],[960*U,720*U]];
  ctx.fillStyle=C.sil;kit.polyPath(ctx,bird);ctx.fill();
  kit.withClip(ctx,c=>kit.polyPath(c,bird),()=>{
    ctx.fillStyle='#9FA1A3';kit.rectPath(ctx,300*U,300*U,1400*U,500*U);ctx.fill();
    kit.glowDot(ctx,760*U,520*U,22*U,C.light,{blur:22*U,core:'#F5D98A'});
  });
  ctx.restore();
  kit.subtitle(ctx,['显影',{text:'DEVELOPING',size:28}],{x:120*U,y:150*U,w:900*U,size:36,bg:null,color:'#E8E6E0'});
}
```

## 7 融合接口
- 可借出：暖灯 #D9A441、衬线字体 Georgia、招牌动作 silhouette-window、转场 match-dissolve。
- 相容：潜行片头（剪影）、剪影节奏（纯黑剪影）、默片（银盐调）。
- 融合做法：对方 palette 带 #14161A；相邻镜 transitions 用 silhouette-window 或 cut；窗口镜与对方剪影镜交替。
- 不能混：波普网点、霓虹、赛璐璐——银盐双重曝光一遇彩色就破。

## 8 自检清单
- [ ] 全片黑白银盐，唯窗内一处暖灯彩色
- [ ] 兽形剪影是窗，窗内是另一片地方、窗外是此刻
- [ ] 窗内有景深分层，剪影边缘干净可认
- [ ] 字幕只落窗外空处，绝不压剪影填充
- [ ] 衬线中文 36px + 英文斜体 28px，无框无描边
- [ ] 显影先模糊后清，叠化靠剪影形状匹配
