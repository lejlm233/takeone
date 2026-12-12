# 低多边形等距（lowpoly-island）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
正交等距镜头看一个由平面着色低多边形积木组成的小世界，浮在没有地平线的天渐变里，每出现一块都带一次回弹和一个音符。
对照 posters/lowpoly-island.webp，像不像看这 5 条：
1. 正交等距看小世界：地面家族（沙/草/土）+ 中性岩石 + 一小组反复用的墙/屋顶色；全部低对比粉彩。
2. 没有轮廓线、没有黑色：阴影与 AO 是唯一的暗部；形体由平面着色的多边形块拼成，每面一个明度。
3. 每出现一块带一次回弹（scale 1.1→1）+ 一个音符，块逐块落下搭成世界。
4. 世界浮在没有地平线的天渐变里、占画面 1/2 以上居中；24fps 一拍一、动作平滑，魅力在到达曲线不在抽帧。
5. 字幕 Quicksand 式无底框、暖白 + 柔和深蓝投影、居中偏下；标题几何大写宽字距。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'lowpoly-island',
  palette: ['#A8C8E8', '#E8D5A8', '#A8C89A', '#C4A8B8', '#8A96A8'],
  type: ['Trebuchet MS', 'Arial', 'Microsoft YaHei'],
  subtitle: 'rounded sans caption, 34px, warm white + soft blue shadow, no plate',
  moves: ['poly-pop', 'iso-stack', 'ao-shadow', 'sky-float', 'arrival-bounce', 'note-sync'],
  signature: 'poly-pop',
  transitions: ['cut', 'poly-pop', 'sky-float'],
};
```

- poly-pop：每块低多边形带回弹落下（scale 1.1→1）+ 一个音符（招牌动作）。
- iso-stack：块按等距逐块搭成小世界。
- ao-shadow：阴影与 AO 是唯一暗部，无黑轮廓线。
- sky-float：世界浮在无地平线的天渐变里。
- arrival-bounce：到达曲线柔和回弹，不抽帧。
- note-sync：每块落位同步一个音阶音符。

## 2 实现路线
路线：2.5D 盒子（低多边形等距）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 天渐变：`const g=ctx.createLinearGradient(0,0,0,H);...` 无地平线
- 等距块：`kit.isoBox(ctx,x,y,z,w,d,h,{top,left,right})` 每面一明度
- AO影：`kit.softShadow(ctx,pathFn,{blur:12,alpha:0.2})` 唯一暗部
- 回弹：`const s=1.1-0.1*snap(seg(t,a,b))` 到达曲线
- 字幕：`kit.subtitle(ctx,[…],{color:'#FFF8E8',size:34,bg:null,shadow:true})`
关键算法：
1. 无黑线：块靠三面明度 + AO 软影分界，不描黑边。
2. 逐块落 `seg(t,i*0.15,i*0.15+0.35)`，回弹 `s=1.1-0.1*snap(...)`。
3. 低对比粉彩：地面家族 + 中性岩石 + 少量墙顶色，全低饱和。
4. 天渐变无地平线，世界悬浮。
5. 24fps 平滑，魅力在到达曲线；每块落同步音符。

## 3 硬常量
- 配色：天蓝 #A8C8E8 · 沙 #E8D5A8 · 草 #A8C89A · 屋顶粉 #C4A8B8 · 岩石灰 #8A96A8（取自海报，低对比粉彩）。
- 线宽：无描边 · AO 软影 blur 12px · 回弹 1.1→1 · 字幕 34px。
- 帧率与抽帧：24fps 一拍一、动作平滑；回弹柔和；不抽帧。
- 字幕：圆润无底框、暖白 #FFF8E8 + 柔和深蓝投影、居中偏下 34px；标题几何大写宽字距。
- 构图：小世界占画面 ≥ 1/2、居中悬浮；天渐变铺满无地平线；字居中偏下不压主体。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：低多边形世界 → isoBox 三面色块；AO → softShadow；悬浮 → 天渐变无地平线；音符 → 落位同步提示。
- 最低可接受：天渐变 + 等距粉彩块 + 无黑边 AO 暗部 + 回弹落位 + 暖白圆润字幕。

## 5 禁用项
- 不许黑色轮廓线（暗部只靠 AO/软影）。
- 不许高饱和（全部低对比粉彩）。
- 不许抽帧（24fps 平滑，魅力在到达曲线）。
- 不许地平线/地面延伸（世界悬浮在天渐变里）。
- 不许字幕带底框（圆润无底框 + 柔和投影）。
- 转场用块弹出/悬浮，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——低多边形岛逐块搭起
```js
function shotIsland(t){
  const C={sand:'#E8D5A8',grass:'#A8C89A',rock:'#8A96A8'};
  const g=ctx.createLinearGradient(0,0,0,H);g.addColorStop(0,'#B8D4EE');g.addColorStop(1,'#DCE8F2');
  ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
  const blocks=[
    {x:560*U,y:620*U,w:800*U,d:300*U,h:120*U,c:C.sand},
    {x:660*U,y:520*U,w:560*U,d:220*U,h:180*U,c:C.grass},
    {x:820*U,y:400*U,w:280*U,d:160*U,h:200*U,c:C.rock}
  ];
  for(let i=0;i<blocks.length;i++){
    const b=blocks[i],k=seg(t,i*0.2,i*0.2+0.4),s=1.1-0.1*snap(k);
    ctx.save();ctx.translate(b.x+b.w/2,b.y);ctx.scale(s,s);ctx.translate(-(b.x+b.w/2),-b.y);
    ctx.globalAlpha=k;kit.softShadow(ctx,c=>kit.isoBox(c,b.x,b.y,0,b.w,b.d,b.h,{}),{blur:12*U,alpha:0.2});
    kit.isoBox(ctx,b.x,b.y,0,b.w,b.d,b.h*k,{top:'#F0E8D0',left:b.c,right:'#9A9A8A'});ctx.restore();
  }
  ctx.globalAlpha=1;
  kit.subtitle(ctx,['一座小岛',{text:'A LITTLE ISLAND',size:24}],{x:560*U,y:H-130*U,w:800*U,size:34,bg:null,color:'#FFF8E8'});
}
```
### 例 2：招牌镜头——逐块落下与音符同步
```js
function shotPop(t){
  const C={sand:'#E8D5A8',grass:'#A8C89A',roof:'#C4A8B8'};
  const g=ctx.createLinearGradient(0,0,0,H);g.addColorStop(0,'#AACAE8');g.addColorStop(1,'#E0EAF4');
  ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
  for(let i=0;i<7;i++){
    const k=seg(t,i*0.14,i*0.14+0.3),s=1.1-0.1*snap(k);if(k<=0)continue;
    const x=420*U+(i%4)*280*U,y=520*U+Math.floor(i/4)*180*U;
    ctx.save();ctx.translate(x+120*U,y);ctx.scale(s,s);ctx.translate(-(x+120*U),-y);
    kit.isoBox(ctx,x,y,0,240*U,120*U,110*U,{top:'#F0E8D0',left:[C.sand,C.grass,C.roof][i%3],right:'#9A9A8A'});ctx.restore();
    if(k>0&&k<0.25){ctx.fillStyle='#6A7C9A';kit.circlePath(ctx,x+120*U,y-60*U,10*U);ctx.fill();}
  }
  kit.subtitle(ctx,['一块一个音',{text:'ONE BLOCK ONE NOTE',size:24}],{x:520*U,y:H-130*U,w:880*U,size:34,bg:null,color:'#FFF8E8'});
}
```

## 7 融合接口
- 可借出：沙色 #E8D5A8、圆润字体 Trebuchet MS、招牌动作 poly-pop、转场 sky-float。
- 相容：积木玩具（盒体）、等距绘本（等距场地）、HD-2D（微缩布景）。
- 融合做法：对方 palette 带 #A8C8E8 天色；相邻镜 transitions 用 poly-pop 或 cut；低多边形镜与对方盒体镜交替。
- 不能混：霓虹、赛璐璐、波普——低对比粉彩一遇强色就破。

## 8 自检清单
- [ ] 正交等距小世界，低对比粉彩、一小组反复用色
- [ ] 无黑轮廓线，暗部只靠 AO 软影
- [ ] 每块带回弹 1.1→1 + 一个音符，逐块搭起
- [ ] 无地平线天渐变，世界悬浮占 1/2 以上
- [ ] 24fps 平滑不抽帧，魅力在到达曲线
- [ ] 字幕圆润无底框暖白柔和投影，居中偏下
