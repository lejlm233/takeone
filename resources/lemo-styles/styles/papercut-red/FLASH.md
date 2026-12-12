# 红色窗花剪纸（papercut-red）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
每张画面都是剪过的红纸平铺在靛蓝底纸上：形、体积、表情只来自被剪掉的部分。
对照 posters/papercut-red.webp，像不像看这 5 条：
1. 红纸占主体 40% 以上，底纸是靛蓝或暖米，和红不同纸族；没有绘画明暗和渐变。
2. 构图是窗花或徽章式对称团花，占画面中上部 50% 以上宽度；环带按 45 度楔形镜像 8 次。
3. 每件形状内部都有剪口，轮廓是折线加手剪抖动；近片亮一档、远片暗一档，没有描边线。
4. 人物是关节纸人，12fps 硬姿态，一步 1.15 倍过冲；相机、光、飞片走 24fps。
5. 字幕是比画面更深的红横幅，齿边燕尾，奶油字，两步落下；转场只有折、翻页、揭纸或一刀剪穿。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'papercut-red',
  palette: ['#0A1127', '#6874AC', '#D2201F', '#79091C', '#F2E3C6', '#E8B84B'],
  type: ['Georgia', 'SimSun', 'Microsoft YaHei'],
  subtitle: 'in-world red banner, 40px CN + 26px EN, cream ink, two 12fps steps',
  moves: ['snip-reveal', 'fold-flap', 'bloom-unfold', 'joint-step', 'light-cut'],
  signature: 'bloom-unfold',
  transitions: ['cut', 'fold', 'snip'],
};
```

- snip-reveal：沿剪刀路径用圆 mask 逐段揭示，外缘走过后料片才掉，碎屑飘落。
- fold-flap：纸分成 16 条带，按 cos 角度压缩、沿折向放大，0.5s 一折，落在重拍。
- bloom-unfold：折过的纸按 D4 镜像展开成整片团花，末帧缩放顿一下并给暖闪。
- joint-step：骨架钉在颈肩肘髋膝上，姿态按 12fps 采样，一步过冲 1.15 倍。
- light-cut：洞后透出暖光，光斑压在纸层 alpha 内，剪口仍然读成洞。

## 2 实现路线
路线：纸片剪纸。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 底纸：`ctx.fillStyle=C.night;ctx.fillRect(0,0,W,H)` 靛蓝整铺
- 远层：`kit.polyPath(ctx,kit.cutEdge(pts,{amp:4,seed:2}))` 暗一档纸色
- 主角：`kit.flatShadow(ctx,c=>kit.polyPath(c,pts),{dx:0,dy:6})` 收紧软影后用红纸盖住
- 剪口：`kit.circlePath(ctx,x,y,r)` 填底纸色，洞必须真透
- 字幕：`kit.subtitle(ctx,['窗花开',{text:'PAPER CUT',size:26}],{...})` 横批贴在世界里
关键算法：
1. 只设计一个 45 度楔形，按 8 次旋转镜像生成团花；环带交替留红与切红。
2. 每条轮廓先 `kit.cutEdge`，再 `kit.polyPath` 填充；内缩几个单位再切一道细缝。
3. 折叠用 16 条带，每条按 cos 压缩、沿折向放大；过 90 度换浅背色并留折痕。
4. 人物姿态用 `stepped(t,12)` 量化，过冲一帧 1.15 倍；相机仍按 24fps 连续。
5. 眼睛用两弯月牙加一个瞳孔洞，不做闭环中空。

## 3 硬常量
- 配色：底纸 #0A1127 · 远纸 #6874AC · 主红 #D2201F · 深红 #79091C · 奶油 #F2E3C6 · 金箔 #E8B84B。
- 线宽：切边亮边 1px · 暗边 1px · 内嵌细缝 3px · 横幅齿边 14px · 字幕描边 4px。
- 帧率与抽帧：人物 12fps（`stepped(t,12)`）；相机、光、火焰、飞片 24fps；两种帧率不混用在同一层。
- 字幕：画面内的深红横幅，齿边燕尾；中文 40px、英文 26px；停留不低于 max(1.8s, 台词加 0.7s)。
- 构图：团花宽至少 50% 画幅、居中偏上；主体离底边 18% 画高；横幅贴底，宽 36% 画幅；纸层不透视。
- 金箔：只给一个晚到的太阳、铜钱或标题，占画面不超过 5%。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：纸纤维 -> `kit.grain` 低强度；背光 -> `kit.glowFill` 加洞形遮罩；剪刀圆 mask -> 一串 `kit.circlePath` 裁切。
- 最低可接受：靛蓝底纸 + 中国红团花 + 真剪口 + 8 次对称 + 深红横幅字幕。

## 5 禁用项
- 不是皮影：不许背屏、杆和半透明染皮；这里纸在前光下不透明。
- 不是扁平矢量：不许描边、不许渐变、不许实心剪影；每个形状内部必须有剪口。
- 不许红压红：底与主角色族必须不同，红压红处用内嵌细缝分开。
- 不许闭环中空、不许透视、不许 morph 表情；换表情只能换脸片。
- 转场不许溶解；镜头之间必须有折、翻、揭或剪穿的纸动作且首尾重叠。
- 金箔不许变成第二主色；音乐不许用钢琴加弦乐。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——窗下贴出一整片团花
```js
function shotWindowFlower(t) {
  const C={night:'#0A1127',far:'#6874AC',red:'#D2201F',deep:'#79091C',cream:'#F2E3C6',gold:'#E8B84B'};
  ctx.fillStyle=C.night;ctx.fillRect(0,0,W,H);
  ctx.fillStyle=C.far;kit.polyPath(ctx,[[0,760*U],[260*U,560*U],[520*U,760*U],[W,600*U],[W,H],[0,H]]);ctx.fill();
  const k=ease.outCubic(seg(t,0.2,2.0));
  ctx.save();ctx.translate(W/2,H*0.44);ctx.scale(k,k);
  for(let i=0;i<8;i++){ctx.save();ctx.rotate(i*Math.PI/4);ctx.fillStyle=i%2?C.red:C.deep;kit.polyPath(ctx,kit.cutEdge([[100*U,0],[380*U,-70*U],[450*U,0],[380*U,70*U]],{amp:5*U,seed:i+2}));ctx.fill();ctx.fillStyle=C.night;kit.circlePath(ctx,300*U,0,26*U);ctx.fill();ctx.restore();}
  ctx.fillStyle=C.gold;kit.circlePath(ctx,0,0,70*U);ctx.fill();ctx.fillStyle=C.night;kit.circlePath(ctx,0,0,25*U);ctx.fill();ctx.restore();
  kit.flatShadow(ctx,c=>kit.rectPath(c,120*U,H-150*U,760*U,92*U),{dx:0,dy:8*U,color:'#000000',alpha:0.35});
  ctx.fillStyle=C.deep;kit.rectPath(ctx,120*U,H-150*U,760*U,92*U);ctx.fill();
  kit.subtitle(ctx,['窗花开',{text:'PAPER CUT',size:26}],{x:140*U,y:H-140*U,w:720*U,size:40,bg:null,color:C.cream});
}
```
### 例 2：招牌镜头——一折一剪，展开成对称纹样
```js
function shotFoldBloom(t) {
  const C={night:'#0A1127',red:'#D2201F',deep:'#79091C',cream:'#F2E3C6',gold:'#E8B84B'};
  ctx.fillStyle=C.night;ctx.fillRect(0,0,W,H);
  const f=ease.outBack(seg(t,0.5,2.8));
  const hop=(stepped(t,12)*12)%2?1.15:1;
  ctx.save();ctx.translate(W/2,H*0.48);ctx.scale(hop,hop);
  for(let i=0;i<8;i++){ctx.save();ctx.rotate(i*Math.PI/4);ctx.rotate((1-f)*0.9);ctx.fillStyle=i%2?C.red:C.deep;kit.polyPath(ctx,kit.cutEdge([[0,0],[120*U,-34*U],[420*U,0],[120*U,34*U]],{amp:4*U,seed:i+11}));ctx.fill();ctx.fillStyle=C.night;kit.circlePath(ctx,270*U,0,18*U);ctx.fill();ctx.restore();}
  ctx.fillStyle=C.gold;kit.circlePath(ctx,0,0,60*U);ctx.fill();ctx.fillStyle=C.night;kit.circlePath(ctx,0,0,22*U);ctx.fill();ctx.restore();
  const drop=snap(seg(t,2.4,3.2));
  ctx.fillStyle=C.deep;kit.rectPath(ctx,180*U,H-160*U,700*U,96*U);ctx.fill();
  kit.subtitle(ctx,['一折一剪',{text:'FOLD AND CUT',size:26}],{x:200*U,y:H-150*U+drop*20*U,w:660*U,size:40,bg:null,color:C.cream});
}
```

## 7 融合接口
- 可借出：主红 #D2201F、底纸 #0A1127、Georgia、动作 bloom-unfold、转场 snip。
- 相容：纸雕灯影、纸片立体书、剪影动画；对方出层深或实体舞台，本风格出前光红纸。
- 融合做法：相邻两镜都用 cut 或 fold；共享一个纸色，红纸层前光，对方层保留自己的光向。
- 不能混：半透明染皮、矢量描边、渐变体积、写实纹理；一破就不再是剪纸。

## 8 自检清单
- [ ] 主红在 #C8102E 到 #D7261E 之间，底与红不同纸族
- [ ] 团花宽过半画幅，按 45 度楔形镜像 8 次，剪口是真洞
- [ ] 每个形状内部都有剪口，轮廓是折线加抖动，没有描边和渐变
- [ ] 人物 12fps、相机与光 24fps，一步 1.15 倍过冲
- [ ] 折叠是 16 条带加 cos 压缩，过 90 度换背色并留折痕
- [ ] 没有闭环中空、透视和 morph；表情靠换脸片
- [ ] 字幕是深红齿边燕尾横幅，两步落下，不压主体
- [ ] 转场只有纸动作，没有溶解；金箔只占一个晚到时刻
