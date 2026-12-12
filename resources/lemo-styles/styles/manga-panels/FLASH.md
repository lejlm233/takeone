# 漫画分格（manga-panels）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一页会动的黑白日式漫画：G 笔墨线、网点纸、一种专色、分格按节拍开合、拟声字逐字砸进画面；格子就是剪切。
对照 posters/manga-panels.webp，像不像看这 5 条：
1. 黑白墨 #141414 + 纸白 #F4F1E8 + 网点灰 + 一种专色（红 #E8301A）；G 笔墨线、网点纸填充，色只给一处。
2. 一页格子：G 笔粗边矩形格，分格按节拍开合；相机在纸上旅行、穿过格子缝——格子就是剪切。
3. 拟声字逐字砸入：1.6~1.9× 缩到 1× 带过冲，错峰 0.03~0.09s，±10° 旋转，三层（宽墨描边/纸描边/墨填）。
4. 12fps 下拟声字 ±1.5px 沸腾；相机格子缝 24fps；网点纸密度表明暗。
5. 格子铺满一页占画面 100%；拟声字压格内焦点；旁白框白底黑字，屏上中文 ≥ 34px。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'manga-panels',
  palette: ['#141414', '#F4F1E8', '#E8301A', '#9A9A9A', '#1A1A1A'],
  type: ['Arial Black', 'Impact', 'Microsoft YaHei'],
  subtitle: 'narration box caption, 34px, black on white box, no outline',
  moves: ['panel-open', 'panel-cut', 'sfx-smash', 'screentone-shade', 'g-pen-line', 'camera-through-seam'],
  signature: 'panel-cut',
  transitions: ['cut', 'panel-cut', 'panel-open'],
};
```

- panel-open：格子按节拍开合，露出里面画面（招牌动作之一）。
- panel-cut：格子缝就是剪切，相机穿过缝（招牌动作）。
- sfx-smash：拟声字逐字砸入，带过冲 + 旋转 + 三层描边。
- screentone-shade：网点纸密度表明暗。
- g-pen-line：G 笔粗细变化的墨线。
- camera-through-seam：相机在纸格间旅行、穿过缝。

## 2 实现路线
路线：纯 2D 平涂图形（漫画页）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.fillStyle='#F4F1E8';ctx.fillRect(0,0,W,H)` 漫画纸
- 格子：`kit.rectPath(ctx,x,y,w,h)` G 笔粗边矩形格
- 网点：`kit.halftone(ctx,pathFn,{angle:Math.PI/4,step:10,color:'#141414',density:0.4})`
- 墨线：`kit.strokeHand(ctx,pts,{color:'#141414',width:4})` G 笔粗细
- 拟声字：`kit.textReveal(ctx,'ドン',x,y,k,{size:120,color:'#141414'})` 三层描边
关键算法：
1. 格子按 `seg(t)` 开合，缝宽随剪切节奏；格子铺满一页。
2. 网点密度 `density` 表明暗，暗处密亮处疏。
3. 拟声字 `s=1.6+...→1` 过冲 + ±10° 旋转 + 错峰 `i*0.06`。
4. 三层：先用粗墨描边画一遍、再纸描边、再墨填。
5. 12fps 拟声字 ±1.5px 沸腾（hash 定），相机 24fps 穿缝。

## 3 硬常量
- 配色：墨 #141414 · 纸 #F4F1E8 · 专色红 #E8301A · 网点灰 #9A9A9A · 深墨 #1A1A1A（取自海报）。
- 线宽：G 笔格边 6px · 网点 step 10px · 拟声描边 12px · 字幕 34px。
- 帧率与抽帧：拟声字/角色 12fps（±1.5px 沸腾）；相机穿缝 24fps。
- 字幕：旁白框白底黑字 34px 无发光描边；拟声字三层大字段落红一处，屏上中文 ≥ 34px。
- 构图：格子铺满一页 100%；拟声字压格内焦点；旁白框压格角不盖主体；底部格留给字幕。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：G 笔墨线 → strokeHand 粗边；网点纸 → halftone；拟声字 → textReveal + 三层描边；分格 → rectPath 粗框。
- 最低可接受：黑白漫画格 + 网点灰 + G 笔粗边 + 拟声字砸入三层 + 一处红专色。

## 5 禁用项
- 不许色超过一种专色（红只一处）。
- 不许格子不铺满（一页漫画）。
- 不许拟声字平滑淡入（必须砸入过冲 + 错峰）。
- 不许网点密度均匀（明暗靠密度）。
- 不许相机也抽帧（24fps 穿缝）。
- 转场用格子剪切/穿缝，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——分格开合与网点明暗
```js
function shotPanels(t){
  const C={ink:'#141414',paper:'#F4F1E8',gray:'#9A9A9A'};
  ctx.fillStyle=C.paper;ctx.fillRect(0,0,W,H);
  const gap=lerp(120*U,20*U,seg(t,0.2,0.9));
  const cells=[[100*U,100*U,900*U,420*U],[1040*U,100*U,780*U,420*U],[100*U,560*U,1720*U,400*U]];
  for(const c of cells){
    ctx.fillStyle=C.paper;kit.rectPath(ctx,c[0]+gap,c[1]+gap,c[2]-gap*2,c[3]-gap*2);ctx.fill();
    kit.halftone(ctx,cc=>kit.rectPath(cc,c[0]+gap,c[1]+gap,c[2]-gap*2,c[3]-gap*2),{angle:Math.PI/4,step:10*U,color:C.gray,density:0.35});
    ctx.strokeStyle=C.ink;ctx.lineWidth=6*U;kit.rectPath(ctx,c[0],c[1],c[2],c[3]);ctx.stroke();
  }
  kit.strokeHand(ctx,[[200*U,300*U],[500*U,240*U],[800*U,340*U]],{color:C.ink,width:4*U,progress:seg(t,0.4,0.9)});
  kit.subtitle(ctx,['这一页',{text:'THE PAGE',size:24}],{x:120*U,y:H-90*U,w:800*U,size:34,bg:C.paper,color:C.ink});
}
```
### 例 2：招牌镜头——拟声字逐字砸入
```js
function shotSfx(t){
  const C={ink:'#141414',paper:'#F4F1E8',red:'#E8301A'};
  ctx.fillStyle=C.paper;ctx.fillRect(0,0,W,H);
  ctx.strokeStyle=C.ink;ctx.lineWidth=6*U;kit.rectPath(ctx,120*U,120*U,1680*U,840*U);ctx.stroke();
  kit.halftone(ctx,c=>kit.rectPath(c,120*U,120*U,1680*U,840*U),{angle:Math.PI/4,step:14*U,color:C.gray||'#9A9A9A',density:0.25});
  const chars='ドカン';
  for(let i=0;i<chars.length;i++){
    const k=seg(t,i*0.06,i*0.06+0.3),over=1.6-0.6*snap(k);
    const boil=(stepped(t,12)%2?1.5:-1.5)*U;
    ctx.save();ctx.translate(420*U+i*300*U+boil,540*U);ctx.rotate((hash(i,2)*20-10)*Math.PI/180*snap(k));ctx.scale(over,over);
    ctx.font='900 '+Math.round(140*U)+'px Impact';ctx.lineWidth=12*U;ctx.strokeStyle=C.paper;ctx.strokeText(chars[i],0,0);
    ctx.lineWidth=6*U;ctx.strokeStyle=C.ink;ctx.strokeText(chars[i],0,0);ctx.fillStyle=i===chars.length-1?C.red:C.ink;ctx.fillText(chars[i],0,0);
    ctx.restore();
  }
  kit.subtitle(ctx,['拟声字',{text:'SFX',size:24}],{x:120*U,y:H-90*U,w:800*U,size:34,bg:C.paper,color:C.ink});
}
```

## 7 融合接口
- 可借出：专色红 #E8301A、展示字体 Impact、招牌动作 panel-cut、转场 panel-open。
- 相容：纸偶历史漫画（纸片）、间谍片头（油墨剪影）、构成主义蒙太奇（硬切）。
- 融合做法：对方 palette 带 #141414 墨；相邻镜 transitions 用 panel-cut 或 cut；漫画格与对方字卡交替。
- 不能混：水彩、霓虹、赛璐璐——网点墨线一遇特效就破。

## 8 自检清单
- [ ] 黑白墨线 + 网点灰 + 一种专色红（只一处）
- [ ] 格子铺满一页，按节拍开合，格子缝就是剪切
- [ ] 拟声字逐字砸入带过冲 + 错峰 ±10° + 三层描边
- [ ] 12fps 拟声字 ±1.5px 沸腾，相机 24fps 穿缝
- [ ] 网点密度表明暗，旁白框白底黑字 ≥ 34px
- [ ] 相机 24fps 不抽帧，转场用格子剪切
