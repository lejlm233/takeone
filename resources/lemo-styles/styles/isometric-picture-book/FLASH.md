# 等距绘本（isometric-picture-book）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一块真实场地出血铺满画面、真等距 30° 的三调纸片实体，背身无脸小人按规则顺序做事，衬线字一个个落在地面上。
对照 posters/isometric-picture-book.webp，像不像看这 5 条：
1. 纸底 #F1E8D8、混凝土 #EAE2D3、地毯 #F2E5CE、墨 #2A2E29；强调柿子 #D0573A 只给规则；主体绿 #3D6B59/#A7C2B2；标线姜黄 #E2AE3A。
2. 真等距 30°：场地是出血铺满画面的等距纸片实体，三调（顶亮/左中/右暗），小人背身无脸按规则做事。
3. 每个实体是纸片：有厚度边 + 硬投影，色块平涂三调，无渐变。
4. 衬线字一个个落在地面上（贴着等距地面），动作按规则顺序、30fps 一拍一。
5. 场地出血铺满画面、占 100%；主体场地居中；字贴地面不飘；底部留 90px 说明。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'isometric-picture-book',
  palette: ['#F1E8D8', '#3D6B59', '#D0573A', '#E2AE3A', '#2A2E29'],
  type: ['Georgia', 'Times New Roman', 'Microsoft YaHei'],
  subtitle: 'serif word falling on the ground, 40px, one character at a time',
  moves: ['iso-build', 'paper-thickness', 'rule-order', 'word-on-ground', 'figure-walk', 'accent-rule'],
  signature: 'iso-build',
  transitions: ['cut', 'iso-build', 'word-on-ground'],
};
```

- iso-build：等距 30° 纸片场地逐块搭起（招牌动作）。
- paper-thickness：纸片有厚度边 + 硬投影。
- rule-order：小人按规则顺序做事，一步一步。
- word-on-ground：衬线字一个个落在等距地面上。
- figure-walk：背身无脸小人在场地上走。
- accent-rule：柿子色只给规则标记。

## 2 实现路线
路线：2.5D 盒子（等距绘本）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.fillStyle='#F1E8D8';ctx.fillRect(0,0,W,H)` 场地出血铺满
- 等距场地：`kit.isoBox(ctx,x,y,z,w,d,h,{top:'#EAE2D3',left:'#D8D0BE',right:'#C4BCA8'})`
- 纸片厚边：`ctx.strokeStyle='#2A2E29';ctx.lineWidth=2*U` 硬边 + 投影
- 小人：`kit.isoBox` 背身无脸 + `kit.limb` 走路
- 地面字：`kit.textReveal(ctx,'规则',x,y,k,{family:kit.FONT.serif,color:'#D0573A'})`
关键算法：
1. 等距 30°：isoBox 三面固定，场地大块铺满出血。
2. 纸片厚度 + 硬投影 flatShadow dx/dy 固定。
3. 场地/主体逐块 `seg(t,i*0.15,...)` 搭起。
4. 衬线字贴地面（沿等距方向微斜）逐字落。
5. 30fps 一拍一；柿子色只给规则。

## 3 硬常量
- 配色：纸 #F1E8D8 · 主体绿 #3D6B59 · 规则柿 #D0573A · 标线姜黄 #E2AE3A · 墨 #2A2E29（取自海报）。
- 线宽：纸片描边 2px · 硬投影偏移 6px · 地面字 40px · 场地三调。
- 帧率与抽帧：30fps 一拍一；场地逐块搭起、字逐字落、小人按规则走。
- 字幕：衬线字贴地面 40px 逐字落，规则用柿子色，说明 ≥ 24px。
- 构图：场地出血铺满 100%；主体场地居中占 1/2 以上；字贴地面不飘；底 90px 说明。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：等距场地 → isoBox 大块；纸片厚度 → isoBox 高度 + 硬投影；无脸小人 → isoBox + limb；地面字 → textReveal 沿等距微斜。
- 最低可接受：出血等距场地 + 三调纸片 + 厚度硬影 + 无脸小人 + 柿子色规则字。

## 5 禁用项
- 不许透视/视角转（等距 30° 固定）。
- 不许纸片无厚度/无投影。
- 不许字飘在空中（贴地面）。
- 不许柿子色用到非规则处。
- 不许小人有脸（背身无脸）。
- 转场用场地搭建/字落，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——等距场地逐块搭起
```js
function shotBuild(t){
  const C={paper:'#F1E8D8',green:'#3D6B59',ink:'#2A2E29',yellow:'#E2AE3A'};
  ctx.fillStyle=C.paper;ctx.fillRect(0,0,W,H);
  for(let i=0;i<5;i++){
    const k=snap(seg(t,i*0.14,i*0.14+0.25));if(k<=0)continue;
    const x=200*U+i*300*U,y=520*U+(i%2)*100*U;
    kit.flatShadow(ctx,c=>kit.isoBox(c,x,y,0,300*U,140*U,60*U*k,{}),{dx:6*U,dy:8*U,alpha:0.2});
    kit.isoBox(ctx,x,y,0,300*U,140*U,60*U*k,{top:'#EAE2D3',left:'#D8D0BE',right:'#C4BCA8'});
    if(i%2===0){ctx.fillStyle=C.green;ctx.globalAlpha=k;kit.polyPath(ctx,[[x+40*U,y-20*U],[x+240*U,y-20*U],[x+240*U,y+60*U],[x+40*U,y+60*U]]);ctx.fill();ctx.globalAlpha=1;}
  }
  ctx.strokeStyle=C.yellow;ctx.lineWidth=3*U;ctx.beginPath();ctx.moveTo(300*U,760*U);ctx.lineTo(1500*U,640*U);ctx.stroke();
  kit.subtitle(ctx,['规则场地',{text:'THE GROUND',size:24}],{x:120*U,y:H-90*U,w:900*U,size:34,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——衬线字落在地面与小人走
```js
function shotWord(t){
  const C={paper:'#F1E8D8',rule:'#D0573A',ink:'#2A2E29',shirt:'#7A8A9A'};
  ctx.fillStyle=C.paper;ctx.fillRect(0,0,W,H);
  kit.isoBox(ctx,260*U,560*U,0,1400*U,300*U,80*U,{top:'#EAE2D3',left:'#D8D0BE',right:'#C4BCA8'});
  const chars='按顺序放';
  for(let i=0;i<chars.length;i++){
    const k=snap(seg(t,i*0.18,i*0.18+0.2));
    kit.textReveal(ctx,chars[i],420*U+i*170*U,720*U,k,{size:52,color:C.rule,family:kit.FONT.serif});
  }
  const wx=lerp(500*U,1200*U,seg(t,0.2,1.0));
  kit.isoBox(ctx,wx,440*U,0,80*U,70*U,150*U,{top:'#9AA8B6',left:C.shirt,right:'#5A6A78'});
  ctx.fillStyle='#E8C6A0';kit.circlePath(ctx,wx+40*U,410*U,34*U);ctx.fill();
  kit.subtitle(ctx,['按顺序放',{text:'IN ORDER',size:24}],{x:120*U,y:H-90*U,w:900*U,size:34,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：主体绿 #3D6B59、衬线字体 Georgia、招牌动作 iso-build、转场 word-on-ground。
- 相容：说明书绘图（等距盒）、低多边形等距（盒体）、孟菲斯微缩（纸片厚边）。
- 融合做法：对方 palette 带 #F1E8D8 纸色；相邻镜 transitions 用 word-on-ground 或 cut；等距镜与对方盒体镜交替。
- 不能混：霓虹、赛璐璐、水彩——等距纸片一遇软质感就破。

## 8 自检清单
- [ ] 真等距 30° 三调纸片，出血铺满画面
- [ ] 纸片有厚度边 + 硬投影，色块平涂无渐变
- [ ] 背身无脸小人按规则顺序做事
- [ ] 衬线字贴等距地面逐字落，不飘
- [ ] 柿子色只给规则，30fps 一拍一
- [ ] 主体场地占 1/2 以上居中，底留说明
