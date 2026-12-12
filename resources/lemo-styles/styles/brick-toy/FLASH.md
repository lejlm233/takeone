# 积木玩具（brick-toy）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
在真实木桌上用微距镜头拍的积木定格动画：世界由互锁的塑料积木与圆形凸点搭成，一拍一摆地演出。
对照 posters/brick-toy.webp，像不像看这 5 条：
1. 玩具用饱和原色：红 #C91A09 蓝 #0055BF 黄 #F2CD37 绿 #237841，加白 #F2F2EE、黑 #1B2A34；每个物件一个主色 + 至多一两个辅色。
2. 世界由矩形砖 + 顶部圆形凸点搭成，凸点必须可见；主角拿最饱和的颜色，一砖一砖互锁叠起。
3. 微距浅景深：木桌背景虚化、积木清晰，投影落在桌面；砖块 12fps 一拍二，镜头/对焦 24fps 一拍一。
4. 动作是"摆"出来的：瞬间落位 + 轻微过冲，砖块位置吸附到网格，不平滑滑动。
5. 字幕圆润友善、底部居中，字是真实玩具世界的标签，不是新闻板；镜头抽帧会读成抖动不是可爱。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'brick-toy',
  palette: ['#C91A09', '#0055BF', '#F2CD37', '#237841', '#F2F2EE', '#8A5A32'],
  type: ['Trebuchet MS', 'Arial Rounded MT Bold', 'Microsoft YaHei'],
  subtitle: 'bottom-center rounded label, 36px CN over 24px EN, toy-tag feel',
  moves: ['brick-click', 'stud-pulse', 'snap-lock', 'grid-slide', 'cam-focus', 'brick-topple'],
  signature: 'brick-click',
  transitions: ['cut', 'snap-lock', 'brick-click'],
};
```

- brick-click：一块砖瞬间落到网格位、轻微过冲回弹，像咔哒一声（招牌动作）。
- stud-pulse：顶部凸点依次亮一下，读出"这是积木"。
- snap-lock：两块砖咬合，接缝对齐、掉落一声闷响。
- grid-slide：整排在网格上滑动换位，位置始终吸附到砖宽整数倍。
- cam-focus：微距对焦在砖间切换，背景始终虚化。
- brick-topple：塔失去平衡倒塌，砖块按物理抛物落位。

## 2 实现路线
路线：2.5D 盒子（积木）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 木桌：`ctx.fillStyle='#8A5A32';ctx.fillRect(0,0,W,H)` 暖木底 + 虚化
- 投影：`ctx.beginPath();ctx.ellipse(...);ctx.fill()` 砖下软阴影
- 砖块：`kit.roundRectPath(ctx,x,y,w,h,10*U)` 饱和平涂 + 圆角
- 凸点：`kit.circlePath(ctx,x+w*0.35,y+14*U,12*U)` 顶部两颗亮圆
- 字幕：`kit.subtitle(ctx,[…],{family:'Trebuchet MS',color:'#F2F2EE',bg:'#1B2A34'})`
关键算法：
1. 网格吸附：砖位 `x=gx*bs`，`bs=120*U` 砖宽，所有落点取整数倍。
2. 落位 `k=snap(seg(t,i*0.18,i*0.18+0.3))`，高度 `y=base-(bs*k)`，末段轻微过冲。
3. 凸点固定两颗亮圆 + 高光，全片每砖一致，一眼读出积木。
4. 12fps 抽帧：`stepped(t,12)` 用于砖块动作，镜头/对焦走 24fps。
5. 微距景深：背景木纹低对比、积木高饱和清晰，投影 `flatShadow` 制造贴桌感。

## 3 硬常量
- 配色：红 #C91A09 · 蓝 #0055BF · 黄 #F2CD37 · 绿 #237841 · 白 #F2F2EE · 桌面木 #8A5A32（取自海报）。
- 线宽：砖圆角 10px · 凸点半径 12px · 砖缝 6px · 高光描边 3px。
- 帧率与抽帧：砖块/角色 12fps 一拍二；镜头/对焦/飞行物 24fps 一拍一；镜头抽帧读成抖动。
- 字幕：底部居中圆润标签，36px 中文上、24px 英文下，白字深底，停留 ≥ max(1.8s,台词+0.6s)。
- 构图：积木主体占画面 1/2 以上、落在桌面中景；微距让砖清晰桌虚；字幕底部 100px，砖不压字。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：真实木桌 → 暖棕渐变 + 低对比木纹；积木塔 → 圆角矩形 + 顶部凸点；微距虚化 → 背景低对比、主体高饱和。
- 最低可接受：暖木桌 + 饱和圆角砖 + 顶部凸点 + 桌面投影 + 圆润字幕。

## 5 禁用项
- 不许没有凸点，圆点是积木的识别特征。
- 不许砖块平滑滑动，必须网格落位 + 一拍二。
- 不许低饱和/马卡龙色，玩具要原色饱和。
- 不许镜头也抽帧（会读成抖动），镜头 24fps 连续。
- 不许背景也很清晰（微距浅景深是前提）。
- 转场用咬合/落砖/倒塌，不用交叉淡化与黑场。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——一砖一砖咔哒叠起
```js
function shotBuild(t){
  const C={wood:'#8A5A32',red:'#C91A09',blue:'#0055BF',yellow:'#F2CD37',white:'#F2F2EE'};
  ctx.fillStyle=C.wood;ctx.fillRect(0,0,W,H);
  ctx.fillStyle='rgba(0,0,0,0.18)';ctx.beginPath();ctx.ellipse(960*U,820*U,520*U,60*U,0,0,TAU);ctx.fill();
  const bs=120*U;
  for(let i=0;i<6;i++){
    const k=snap(seg(t,i*0.18,i*0.18+0.3));
    const x=560*U+(i%3)*bs,y=760*U-Math.floor(i/3)*bs-(bs*k);
    ctx.fillStyle=[C.red,C.blue,C.yellow][i%3];
    kit.roundRectPath(ctx,x,y,bs-6*U,bs*k,10*U);ctx.fill();
    ctx.fillStyle='rgba(255,255,255,0.25)';
    kit.circlePath(ctx,x+bs*0.35,y+14*U,12*U);ctx.fill();
  }
  kit.subtitle(ctx,['咔哒搭上',{text:'CLICK BUILD',size:24}],{x:610*U,y:H-100*U,w:700*U,size:34,bg:'#1B2A34',color:C.white});
}
```
### 例 2：招牌镜头——凸点阵与整排滑动
```js
function shotStuds(t){
  const C={wood:'#8A5A32',red:'#C91A09',green:'#237841',white:'#F2F2EE'};
  ctx.fillStyle=C.wood;ctx.fillRect(0,0,W,H);
  const w=stepped(t,12);
  for(let r=0;r<4;r++)for(let c=0;c<8;c++){
    const x=300*U+c*170*U+8*U*Math.sin(w*2+r),y=300*U+r*150*U;
    ctx.fillStyle=(r+c)%2?C.red:C.green;
    kit.roundRectPath(ctx,x,y,150*U,120*U,12*U);ctx.fill();
    ctx.fillStyle=C.white;kit.circlePath(ctx,x+52*U,y+22*U,14*U);ctx.fill();
    kit.circlePath(ctx,x+98*U,y+22*U,14*U);ctx.fill();
  }
  kit.subtitle(ctx,['凸点阵',{text:'STUD ARRAY',size:24}],{x:610*U,y:H-100*U,w:700*U,size:34,bg:'#1B2A34',color:C.white});
}
```

## 7 融合接口
- 可借出：原色红 #C91A09、圆润字体 Trebuchet MS、招牌动作 brick-click、转场 snap-lock。
- 相容：低多边形等距（盒体语言）、孟菲斯微缩（平涂色块）、橡皮管卡通（定格感）。
- 融合做法：对方 palette 带 #0055BF；相邻镜 transitions 用 snap-lock 或 cut；积木镜与对方盒体镜交替。
- 不能混：写实摄影、水彩、霓虹——塑料凸点一遇软质感就不像玩具。

## 8 自检清单
- [ ] 世界由矩形砖 + 顶部凸点搭成，凸点每砖可见
- [ ] 饱和原色，一物一主色 + 至多两辅色，主角最饱和
- [ ] 砖块网格落位 + 一拍二，有咔哒过冲不平滑滑动
- [ ] 微距浅景深：砖清晰桌虚化，投影贴桌
- [ ] 镜头/对焦 24fps 连续，不抽帧
- [ ] 字幕圆润底部居中，砖不压字
