# 霓虹灯管（neon-tubes）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
雨夜街道上的真霓虹：弯好的玻璃灯管打闪点亮、照亮湿墙并在每个水洼里重影；招牌上的形象是活的，一帧一个姿势一根弯管，从一块招牌走到另一块。
对照 posters/neon-tubes.webp，像不像看这 5 条：
1. 雨夜湿墙背景 + 弯玻璃灯管：字与形象都是发光弯管，汉字 5~14 画并成 1~7 根管，拉丁大写单线为汉字高 15~20%。
2. 灯管打闪点亮、照亮湿墙并在水洼里重影（倒影发光 + 波纹错位）。
3. 招牌形象一帧一个姿势、每一姿势一根弯管，按帧切换从一块招牌走到另一块，街道跟着节拍回应。
4. 30fps；每次切换落音乐网格（拍/八分/十六分）；汉字管高 ≥ 60px、拉丁 ≥ 18px（1080p 可读）。
5. 招牌/灯管占画面 1/2 以上；字中文一行、英文在下；停留 ≥ 中文÷4.5 + 拉丁÷15 + 0.6s；水洼在下方。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'neon-tubes',
  palette: ['#0A0C14', '#FF3B7B', '#3BE0FF', '#FFD44A', '#5A6080'],
  type: ['Arial Narrow', 'Microsoft YaHei', 'Consolas'],
  subtitle: 'bent-tube lettering, CN 60px over EN 18px, glow, one line each',
  moves: ['tube-flicker', 'tube-bend', 'wet-reflection', 'pose-switch', 'puddle-double', 'beat-response'],
  signature: 'tube-flicker',
  transitions: ['cut', 'tube-flicker', 'pose-switch'],
};
```

- tube-flicker：灯管打闪点亮，几下不规则闪后稳住（招牌动作）。
- tube-bend：字与形象是弯玻璃管，一笔一根管。
- wet-reflection：灯光照亮湿墙、水洼里重影错位。
- pose-switch：形象一帧一个姿势、按帧切换走招牌。
- puddle-double：水洼倒影发光 + 波纹。
- beat-response：街道/灯光跟着节拍回应。

## 2 实现路线
路线：数据发光（霓虹）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 雨夜：`ctx.fillStyle='#0A0C14';ctx.fillRect(0,0,W,H)` 湿墙暗底
- 灯管：`kit.glowStroke(ctx,c=>kit.polyPath(c,pts),{color:'#FF3B7B',width:8,blur:20})` 弯管发光
- 打闪：`alpha=seg(t,0,0.1)>0&&hash(floor(t*20),2)>0.4?1:0` 不规则
- 倒影：`ctx.save();ctx.scale(1,-1);ctx.globalAlpha=0.3` 水洼重影
- 字：`kit.textReveal` + glowStroke 弯管字
关键算法：
1. 灯管弯折：`polyPath` 折线 + `glowStroke` 多 pass，模拟弯玻璃管。
2. 打闪：前 0.1s hash 不规则亮灭，之后稳住长亮。
3. 水洼倒影：镜像 scale(1,-1) + alpha 0.3 + 波纹微错位。
4. 形象按帧 `stepped(t,12)` 换姿势（一根弯管一个姿势）。
5. 30fps，切换落音乐网格；字管高 ≥ 60px。

## 3 硬常量
- 配色：夜底 #0A0C14 · 霓虹粉 #FF3B7B · 青 #3BE0FF · 黄 #FFD44A · 湿墙蓝灰 #5A6080（取自海报）。
- 线宽：灯管 core 8px + blur 20px · 拉丁单线 · 倒影 alpha 0.3 · 汉字管高 60px。
- 帧率与抽帧：30fps；形象按帧换姿势；每次切换落拍/八分/十六分。
- 字幕：弯管字中文一行 ≥ 60px、英文在下 ≥ 18px，停留 ≥ 中文÷4.5+拉丁÷15+0.6s。
- 构图：招牌占画面 ≥ 1/2；字中文一行英文在下；水洼在下方 1/4；倒影不盖字。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：玻璃灯管 → glowStroke 多 pass 折线；湿墙 → 暗底 + 微光斑；水洼重影 → 镜像 alpha；弯管字 → textReveal + glow。
- 最低可接受：雨夜暗底 + 发光弯管字 + 打闪 + 水洼倒影 + 按帧换姿势形象。

## 5 禁用项
- 不许灯管是普通平面字（必须 glowStroke 弯管感）。
- 不许不打闪就常亮（打闪是特征）。
- 不许水洼无倒影（湿墙重影是核心）。
- 不许字高低于可读下限（汉字 ≥ 60px）。
- 不许切换不落拍。
- 转场用打闪/姿势切换，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——霓虹字打闪点亮与倒影
```js
function shotTube(t){
  const C={bg:'#0A0C14',pink:'#FF3B7B',cyan:'#3BE0FF'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const f=Math.floor(t*20),on=t<0.12?(hash(f,2)>0.4?1:0):1;
  ctx.globalAlpha=on;
  const word=[[500*U,360*U],[700*U,260*U],[900*U,360*U],[900*U,520*U],[500*U,520*U]];
  kit.glowStroke(ctx,c=>kit.polyPath(c,word),{color:C.pink,width:8*U,blur:20*U,passes:2});
  ctx.save();ctx.translate(0,1240*U);ctx.scale(1,-1);ctx.globalAlpha=on*0.3;
  kit.glowStroke(ctx,c=>kit.polyPath(c,word),{color:C.pink,width:8*U,blur:20*U,passes:1});ctx.restore();
  ctx.globalAlpha=on;kit.textReveal(ctx,'OPEN',760*U,620*U,seg(t,0.1,0.3),{size:60,color:C.cyan,family:kit.FONT.sans});
  kit.subtitle(ctx,['营业中',{text:'OPEN ALL NIGHT',size:24}],{x:80*U,y:H-90*U,w:700*U,size:32,bg:null,color:C.cyan});
}
```
### 例 2：招牌镜头——一帧一个姿势换招牌
```js
function shotPose(t){
  const C={bg:'#0A0C14',cyan:'#3BE0FF',yellow:'#FFD44A'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const frame=Math.floor(stepped(t,12))%3;
  const poses=[
    [[600*U,520*U],[760*U,300*U],[920*U,520*U]],
    [[560*U,520*U],[760*U,380*U],[960*U,520*U],[760*U,620*U]],
    [[640*U,520*U],[840*U,300*U],[1040*U,520*U]]
  ];
  kit.glowStroke(ctx,c=>kit.polyPath(c,poses[frame]),{color:C.cyan,width:8*U,blur:20*U,passes:2});
  kit.glowStroke(ctx,c=>kit.rectPath(c,480*U,180*U,640*U,520*U),{color:C.yellow,width:6*U,blur:16*U,passes:1});
  kit.subtitle(ctx,['灯的招牌',{text:'NEON SIGN',size:24}],{x:80*U,y:H-90*U,w:700*U,size:32,bg:null,color:C.yellow});
}
```

## 7 融合接口
- 可借出：霓虹粉 #FF3B7B、窄体 Arial Narrow、招牌动作 tube-flicker、转场 pose-switch。
- 相容：全息 HUD（发光线）、玻璃产品（辉光轮廓）、萤火点彩（柔光）。
- 融合做法：对方 palette 带 #0A0C14；相邻镜 transitions 用 pose-switch 或 cut；霓虹镜与对方光效镜交替。
- 不能混：水彩、彩铅、粉笔——发光灯管一遇软质感就破。

## 8 自检清单
- [ ] 字与形象是弯玻璃管，glowStroke 多 pass 发光
- [ ] 灯管打闪点亮后长亮，湿墙照亮
- [ ] 水洼倒影重影错位，下方 1/4
- [ ] 形象一帧一个姿势、按帧切换，切落音乐网格
- [ ] 汉字管高 ≥ 60px、拉丁 ≥ 18px，中英各一行
- [ ] 30fps，停留够读
