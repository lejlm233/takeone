# 孟菲斯微缩景观（memphis-diorama）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
暖白纸上长开一圈颗粒边框，框内是平涂孟菲斯色、墨线描边、硬紫影加小图案的桌面模型，小动作不停、镜头很慢。
对照 posters/memphis-diorama.webp，像不像看这 5 条：
1. 框外永远暖白 #FFFCF6，别的不画；框内 5~7 个饱和色 + 2~3 个粉彩；墨 #25214A 只给描边、字、轮胎、窗框。
2. 平涂孟菲斯色 + 墨线描边 + 硬紫影（不是软影）+ 小图案（三角/圆点/波浪/棋盘）。
3. 桌面模型：立体块 + 硬边投影，小动作不停（转、弹、摆），每个都很慢。
4. 60fps 每帧都在动；唯一抽到 12fps 的是画框颗粒的沸腾。
5. 暖白颗粒边框围一圈，框内模型占框内 2/3；三行居中文字（标题中文 25px / 英文 18px 灰 / 数据 15px mono），压在框内。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'memphis-diorama',
  palette: ['#FFFCF6', '#25214A', '#FFD234', '#FF7EB3', '#5CC8FF'],
  type: ['Arial', 'Microsoft YaHei', 'Consolas'],
  subtitle: 'three centered lines, 25px CN / 18px EN / 15px mono, in frame',
  moves: ['grain-frame', 'hard-shadow', 'memphis-block', 'pattern-fill', 'slow-motion', 'color-pop'],
  signature: 'hard-shadow',
  transitions: ['cut', 'color-pop', 'grain-frame'],
};
```

- grain-frame：暖白纸上一圈颗粒边框长开，框外纯白（招牌动作之一）。
- hard-shadow：硬紫色块投影，不是软影（招牌动作）。
- memphis-block：平涂饱和色立体块 + 墨线描边。
- pattern-fill：小图案（三角/圆点/波浪/棋盘）填在块上。
- slow-motion：小动作不停但很慢，60fps 每帧在动。
- color-pop：整组配色一拍换色，做转场。

## 2 实现路线
路线：2.5D 盒子（孟菲斯微缩）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 框外：`ctx.fillStyle='#FFFCF6';ctx.fillRect(0,0,W,H)` 暖白，框外不画别的
- 颗粒框：`kit.pattern(ctx,step,{color:'#25214A',r:1.3})` 沿边框一圈
- 立体块：`kit.isoBox(ctx,x,y,z,w,d,h,{top,left,right})` 平涂饱和色
- 硬影：`kit.flatShadow(ctx,pathFn,{dx:12,dy:12,color:'#7A5CFF',alpha:1})` 硬紫影
- 图案：`kit.pattern` / 三角圆点填块面
关键算法：
1. 框外纯暖白，颗粒框一圈（颗粒 12fps 沸腾，其余 60fps）。
2. 硬紫影 `flatShadow` dx/dy 固定、硬边 alpha 1，不用 softShadow。
3. 块平涂饱和色 + 墨线描边，图案 fill 在块面。
4. 小动作 60fps 每帧动但很慢（小角度/小位移）。
5. 三行居中文字压框内，配色一拍换色。

## 3 硬常量
- 配色：框外白 #FFFCF6 · 墨 #25214A · 黄 #FFD234 · 粉 #FF7EB3 · 天蓝 #5CC8FF（饱和色 5~7 + 粉彩 2~3，示例可换同族）。
- 线宽：墨描边 4px · 硬影偏移 12px · 颗粒点 1.3px · 标题 25px。
- 帧率与抽帧：60fps 每帧在动；只有画框颗粒抽到 12fps 沸腾。
- 字幕：三行居中——中文 600 约 25px 深色 / 英文 400 约 18px 灰 / 数据 15px mono，压框内。
- 构图：颗粒边框围一圈；框内模型占 2/3；暖白框外留边；三行字居中压框内。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：孟菲斯立体块 → isoBox 平涂 + 墨线；硬紫影 → flatShadow color 紫 alpha 1；小图案 → pattern/圆点三角；颗粒框 → pattern 沿边。
- 最低可接受：暖白框外 + 颗粒框 + 平涂饱和块墨线 + 硬紫影 + 三行居中字。

## 5 禁用项
- 不许框外画任何东西（纯暖白）。
- 不许软影（必须硬紫影）。
- 不许无墨线描边（孟菲斯色块要墨线）。
- 不许缺小图案（图案是孟菲斯语言）。
- 不许字超过三行或换字体家族混搭。
- 转场用换色/颗粒框，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——颗粒框内孟菲斯块与硬紫影
```js
function shotMemphis(t){
  const C={out:'#FFFCF6',ink:'#25214A',yellow:'#FFD234',pink:'#FF7EB3',blue:'#5CC8FF',shadow:'#7A5CFF'};
  ctx.fillStyle=C.out;ctx.fillRect(0,0,W,H);
  const fx=100*U,fy=100*U,fw=W-200*U,fh=H-200*U;
  ctx.fillStyle=C.out;kit.rectPath(ctx,fx,fy,fw,fh);ctx.fill();
  for(let e=0;e<fw;e+=8*U){kit.circlePath(ctx,fx+e,fy,1.3*U);ctx.fill();kit.circlePath(ctx,fx+e,fy+fh,1.3*U);ctx.fill();}
  for(let e=0;e<fh;e+=8*U){kit.circlePath(ctx,fx,fy+e,1.3*U);ctx.fill();kit.circlePath(ctx,fx+fw,fy+e,1.3*U);ctx.fill();}
  const slow=Math.sin(t*0.6)*10*U;
  const blocks=[[420*U,520*U,C.yellow],[860*U,480*U+C.slow*0.1,C.pink],[1250*U,540*U,C.blue]];
  for(const b of blocks){
    kit.flatShadow(ctx,c=>kit.isoBox(c,b[0],b[1],0,300*U,120*U,220*U,{}),{dx:12*U,dy:12*U,color:C.shadow,alpha:1});
    kit.isoBox(ctx,b[0],b[1],0,300*U,120*U,220*U,{top:'#F5F0E4',left:b[2],right:C.ink});
    ctx.strokeStyle=C.ink;ctx.lineWidth=4*U;kit.rectPath(ctx,b[0],b[1]-220*U,300*U,220*U);ctx.stroke();
  }
  kit.subtitle(ctx,['孟菲斯',{text:'MEMPHIS',size:24}],{x:700*U,y:200*U,w:520*U,size:25,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——换色与图案细节
```js
function shotPop(t){
  const C={out:'#FFFCF6',ink:'#25214A',sets:[['#FFD234','#FF7EB3'],['#5CC8FF','#5EDFB0'],['#B9A0FF','#FF9C6B']]};
  ctx.fillStyle=C.out;ctx.fillRect(0,0,W,H);
  const beat=Math.floor(seg(t,0.2,0.9)*3),pair=C.sets[Math.min(2,beat)];
  const fx=100*U,fy=100*U,fw=W-200*U,fh=H-200*U;
  ctx.strokeStyle=C.ink;ctx.lineWidth=3*U;kit.rectPath(ctx,fx,fy,fw,fh);ctx.stroke();
  for(let i=0;i<5;i++){
    const x=240*U+i*300*U,y=340*U+(i%2)*120*U;
    ctx.fillStyle=i%2?pair[0]:pair[1];kit.circlePath(ctx,x,y,110*U);ctx.fill();
    ctx.strokeStyle=C.ink;ctx.lineWidth=4*U;kit.circlePath(ctx,x,y,110*U);ctx.stroke();
    ctx.fillStyle=C.ink;kit.polyPath(ctx,[[x-30*U,y-20*U],[x+30*U,y-20*U],[x,y+40*U]]);ctx.fill();
  }
  kit.subtitle(ctx,['换色',{text:'COLOR POP',size:24}],{x:700*U,y:200*U,w:520*U,size:25,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：墨 #25214A、无衬线 Arial、招牌动作 hard-shadow、转场 color-pop。
- 相容：积木玩具（盒体）、低多边形等距（粉彩块）、波普艺术（饱和色）。
- 融合做法：对方 palette 带 #FFFCF6；相邻镜 transitions 用 color-pop 或 cut；孟菲斯镜与对方盒体镜交替。
- 不能混：水彩、霓虹、赛璐璐——硬紫影墨线块一遇软质感就破。

## 8 自检清单
- [ ] 框外纯暖白，颗粒框围一圈，颗粒 12fps 沸腾
- [ ] 平涂饱和色块 + 墨线描边 + 小图案
- [ ] 硬紫影不是软影，偏移固定
- [ ] 小动作 60fps 每帧动但很慢
- [ ] 三行居中字：中文 25px/英文 18px/数据 15px mono
- [ ] 框内模型占 2/3，转场用换色
