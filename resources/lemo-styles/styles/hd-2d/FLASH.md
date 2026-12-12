# HD-2D（hd-2d）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
像素精灵像纸片立在有雾、有灯、有真实阴影的 3D 微缩布景里，用高位远景加重度移轴拍成一个桌上模型。
对照 posters/hd-2d.webp，像不像看这 5 条：
1. 两个色温：大面积环境基调（冷/苍/蒙尘）对若干小面积暖或高饱和实用光源；最暗是暖墨不纯黑，最亮是光源本身带辉光。
2. 像素精灵是纸片：平面色块 + 阶梯边缘（像素感），立在有雾有灯有投影的等距布景里；精灵与布景质感分明。
3. 每套布景独占一个雾色 + 一个主光，换景一眼可辨；主角穿全片唯一一个布景没用过的饱和衣色。
4. 精灵在跳：行走 4 帧 6~10fps、待机两帧交替 1~2Hz、姿势切换硬切；相机/灯光/粒子/焦点 60fps 更新；像素火焰约 10fps 步进。
5. 布景占画面 2/3 以上、高位远景；UI 金属（金银铜）+ 纸白压深色半透板；字幕 Cinzel 章节标签 + 衬线对白。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'hd-2d',
  palette: ['#2A3444', '#8FA0B0', '#E8C07A', '#C4553F', '#101820'],
  type: ['Georgia', 'Times New Roman', 'Microsoft YaHei'],
  subtitle: 'Cinzel-like chapter label + serif dialogue, on dark translucent plate',
  moves: ['pixel-walk', 'fog-layer', 'practical-light', 'tilt-shift', 'sprite-pop', 'depth-shadow'],
  signature: 'practical-light',
  transitions: ['cut', 'fog-layer', 'sprite-pop'],
};
```

- pixel-walk：像素精灵 4 帧行走、6~10fps，阶梯边缘纸片感（招牌动作之一）。
- fog-layer：分层雾色铺在布景深处，每景独占雾色。
- practical-light：小面积暖/高饱和实用光源带辉光，对大面积冷环境（招牌动作）。
- tilt-shift：高位远景 + 上下虚化，做成桌上模型。
- sprite-pop：姿势切换硬切弹入。
- depth-shadow：精灵在布景上的真实投影，锚定立体感。

## 2 实现路线
路线：2.5D 盒子（HD-2D 微缩）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 环境：`ctx.fillStyle='#2A3444';ctx.fillRect(0,0,W,H)` 冷基调暖墨暗部
- 布景：`kit.isoBox(ctx,x,y,z,w,d,h,{top,left,right})` 等距微缩块
- 雾：`ctx.globalAlpha=0.25;ctx.fillStyle=雾色;ctx.fillRect(...)` 分层雾
- 精灵：`kit.rectPath` 平面色块阶梯边缘 + `kit.flatShadow` 投影
- 实用光：`kit.glowDot(ctx,x,y,r,'#E8C07A',{blur:20})` 暖光源带辉光
关键算法：
1. 精灵像素感：`stepped(t,8)` 选 4 帧之一，矩形色块阶梯拼人形，不平滑。
2. 精灵投影 `flatShadow` 锚在布景上，给立体感。
3. 雾分层：远层 alpha 高、近层低，每景独占雾色。
4. 实用光 glowDot 暖色带辉光，对冷环境；主角衣色全片唯一饱和色。
5. 相机/光/粒子 60fps 连续，精灵 6~10fps 跳。

## 3 硬常量
- 配色：冷基 #2A3444 · 雾灰 #8FA0B0 · 暖实用光 #E8C07A · 主角衣 #C4553F · 暖墨暗 #101820（取自海报）。
- 线宽：精灵像素块 12px · 投影偏移 8px · 辉光 blur 20px · UI 板半透 0.6。
- 帧率与抽帧：精灵行走 6~10fps、待机 1~2Hz、姿势硬切；相机/光/粒子/焦点 60fps；像素火焰 10fps。
- 字幕：Cinzel 式章节标签宽字距 + 衬线对白，压深色半透板；UI 金属 + 纸白。
- 构图：布景占画面 ≥ 2/3、高位远景；精灵立布景上锚定投影；实用光小面积高亮；UI 压角落不盖主体。

## 4 素材与降级
- 需要：无，纯代码（真实像素精灵可 import_media，默认图元）。
- 替身：像素精灵 → 矩形色块阶梯拼人 + stepped 帧；3D 布景 → isoBox；雾/光 → 分层 alpha + glowDot；移轴 → 上下渐变虚化。
- 最低可接受：冷环境 + 等距布景 + 像素精灵带投影 + 暖实用光 + 分层雾。

## 5 禁用项
- 不许精灵平滑移动（6~10fps 跳、阶梯像素边）。
- 不许纯黑暗部（暖墨 #101820）。
- 不许实用光铺满（小面积高饱和带辉光）。
- 不许主角衣色与布景撞色（全片唯一）。
- 不许相机抽帧（60fps 连续）。
- 转场用雾层/精灵硬切，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——像素精灵立于等距布景
```js
function shotSprite(t){
  const C={env:'#2A3444',fog:'#8FA0B0',light:'#E8C07A',shirt:'#C4553F'};
  ctx.fillStyle=C.env;ctx.fillRect(0,0,W,H);
  kit.isoBox(ctx,420*U,640*U,0,520*U,160*U,120*U,{top:'#6E7B8A',left:'#3A4552',right:'#4E5B68'});
  kit.isoBox(ctx,1000*U,600*U,0,360*U,140*U,180*U,{top:'#7A8794',left:'#3A4552',right:'#4E5B68'});
  ctx.globalAlpha=0.18;ctx.fillStyle=C.fog;ctx.fillRect(0,380*U,W,240*U);ctx.globalAlpha=1;
  const frame=stepped(t,8)%4,x=700*U+frame*18*U,y=520*U;
  kit.flatShadow(ctx,c=>kit.rectPath(c,x,y,72*U,150*U),{dx:8*U,dy:10*U,alpha:0.35});
  ctx.fillStyle=C.shirt;kit.rectPath(ctx,x,y,72*U,90*U);ctx.fill();
  ctx.fillStyle='#E8C6A0';kit.rectPath(ctx,x+14*U,y-46*U,44*U,46*U);ctx.fill();
  ctx.fillStyle='#2A2030';kit.rectPath(ctx,x,y+90*U,30*U,60*U);ctx.fill();
  kit.rectPath(ctx,x+42*U,y+90*U,30*U,60*U);ctx.fill();
  kit.glowDot(ctx,1280*U,300*U,30*U,C.light,{blur:20*U,core:'#FFF2CE'});
  kit.subtitle(ctx,['像素精灵',{text:'PIXEL SPRITE',size:24}],{x:100*U,y:H-100*U,w:800*U,size:34,bg:'rgba(16,24,32,0.65)',color:'#EDE8DF'});
}
```
### 例 2：招牌镜头——实用光与换景雾
```js
function shotLight(t){
  const C={env:'#34403A',fog:'#9FAF9A',warm:'#F0A860'};
  ctx.fillStyle=C.env;ctx.fillRect(0,0,W,H);
  const fogK=seg(t,0.2,0.8);
  ctx.globalAlpha=0.3*fogK;ctx.fillStyle=C.fog;ctx.fillRect(0,0,W,500*U);ctx.globalAlpha=1;
  for(let i=0;i<7;i++){
    kit.isoBox(ctx,200*U+i*230*U,700*U,0,200*U,120*U,(120+hash(i,2)*200)*U,{top:'#6A7A6E',left:'#38463C',right:'#4A584C'});
  }
  for(let i=0;i<3;i++)kit.glowDot(ctx,(400+i*500)*U,(320+i*40)*U,26*U,C.warm,{blur:22*U,core:'#FFF0D0'});
  kit.subtitle(ctx,['换景雾' ,{text:'NEW SCENE',size:24}],{x:100*U,y:H-100*U,w:800*U,size:34,bg:'rgba(16,24,32,0.65)',color:'#EDE8DF'});
}
```

## 7 融合接口
- 可借出：暖实用光 #E8C07A、衬线字体 Georgia、招牌动作 practical-light、转场 fog-layer。
- 相容：低多边形等距（盒体）、像素 RPG（像素精灵）、等距绘本（微缩布景）。
- 融合做法：对方 palette 带 #2A3444；相邻镜 transitions 用 fog-layer 或 cut；微缩镜与对方像素镜交替。
- 不能混：水彩、霓虹、波普网点——像素纸片一遇软质感就破。

## 8 自检清单
- [ ] 冷环境基调 + 小面积暖实用光，暖墨暗部不纯黑
- [ ] 像素精灵阶梯边缘、6~10fps 跳、有投影锚定
- [ ] 每景独占雾色 + 主光，主角衣色全片唯一
- [ ] 相机/光/粒子 60fps，精灵跳、火焰 10fps
- [ ] 布景占 2/3 以上高位远景，UI 金属+纸白压角落
- [ ] 转场用雾层/硬切，无交叉淡化
