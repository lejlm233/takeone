# 说明书绘图（instruction-manual）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
影片是一页印刷装配说明书：米白纸、真正等距 45° 的黑线画、白色平涂零件、真实比例的无脸人，说明书自己的符号在讲故事。
对照 posters/instruction-manual.webp，像不像看这 5 条：
1. 米白纸 #F5F0E4 + 黑线 #1E1E1A：真正等距 45° 的装配画，零件白色平涂 + 黑描边，无脸人按真实比例。
2. 视角永不转动、相机只在纸上移动；所有零件按等距投影画，线宽一致，无透视消失点。
3. 说明书符号讲故事：步骤号（几何无衬线大数字）、零件框、虚线导引、平箭头、放大镜圆、对错框。
4. 30fps、轻纸纤维颗粒；零件按步骤号依次出现、虚线导引画出、箭头平推，动作干净无弹性。
5. 主体装配图占画面 2/3 以上、居中；步骤号 150px 压每步区域左上；符号清楚不堆字。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'instruction-manual',
  palette: ['#F5F0E4', '#1E1E1A', '#C9C4B4', '#B23A2E', '#7A8A9A'],
  type: ['Arial', 'Microsoft YaHei', 'Consolas'],
  subtitle: 'step-number schematic, 34px, no sentences, symbol-driven',
  moves: ['iso-assemble', 'part-frame', 'dashed-guide', 'flat-arrow', 'magnifier-circle', 'check-mark'],
  signature: 'iso-assemble',
  transitions: ['cut', 'part-frame', 'iso-assemble'],
};
```

- iso-assemble：零件按等距 45° 依次装上，视角永不转（招牌动作）。
- part-frame：零件框标出当前件，虚线连到装配位。
- dashed-guide：虚线导引画出，指明零件去向。
- flat-arrow：平箭头指示运动方向（无透视）。
- magnifier-circle：放大镜圆放大某细节。
- check-mark：对错框给步骤结论。

## 2 实现路线
路线：线稿图解（说明书）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.memo('im'+W+H,()=>kit.paper(W,H,{tone:'#F5F0E4',seed:2,grain:0.05})),0,0)`
- 等距零件：`kit.isoBox(ctx,x,y,z,w,d,h,{top:'#FFFFFF',left:'#E8E4D8',right:'#D6D2C4'})`
- 描边：`ctx.strokeStyle='#1E1E1A';ctx.lineWidth=2*U;kit.polyPath(ctx,pts);ctx.stroke()`
- 虚线：`ctx.setLineDash([12,8]);kit.arrow(ctx,x0,y0,x1,y1,{color:'#1E1E1A'})`
- 步骤号：`kit.textReveal(ctx,'3',x,y,k,{size:150,color:'#1E1E1A',family:kit.FONT.sans})`
关键算法：
1. 等距 45°：isoBox 三面固定顶亮左中右暗，视角不转；相机只在纸上平移。
2. 零件按步骤号 `seg(t,i*0.2,i*0.2+0.25)` 依次出现 + 虚线导引。
3. 符号：平箭头（setLineDash 虚线）、放大镜圆、对错框用 kit 图元。
4. 无脸人按真实比例（圆头 + 矩形身 + limb）。
5. 30fps + 轻纸纤维颗粒，动作干净无弹性。

## 3 硬常量
- 配色：纸 #F5F0E4 · 墨 #1E1E1A · 影灰 #C9C4B4 · 对勾红 #B23A2E · 蓝灰 #7A8A9A（取自海报）。
- 线宽：等距描边 2px · 虚线间隙 8px · 零件白填充 · 步骤号 150px。
- 帧率与抽帧：30fps；动作干净无弹性；相机只平移不转视角。
- 字幕：步骤号几何无衬线 150px 压每步左上；其余靠符号，不写整句；说明字 ≥ 24px。
- 构图：装配图占画面 ≥ 2/3、居中；步骤号左上；符号清楚；底部留 90px。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：等距装配 → isoBox 白零件 + 黑描边；虚线导引 → setLineDash + arrow；无脸人 → limb + 圆头矩形身。
- 最低可接受：米白纸 + 等距白零件黑线 + 步骤号 + 虚线导引箭头 + 无脸人。

## 5 禁用项
- 不许透视消失点（必须等距 45°）。
- 不许视角转动（相机只平移）。
- 不许零件弹性/柔软（干净到位）。
- 不许写整句说明（靠符号 + 步骤号）。
- 不许人脸/表情（无脸按真实比例）。
- 转场用零件框/装配，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——等距零件依次装配
```js
function shotAssemble(t){
  const C={paper:'#F5F0E4',ink:'#1E1E1A'};
  ctx.drawImage(kit.memo('im'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,grain:0.05})),0,0);
  for(let i=0;i<4;i++){
    const k=snap(seg(t,i*0.2,i*0.2+0.25));if(k<=0)continue;
    const x=560*U+i*30*U,y=700*U-i*120*U*k;
    kit.isoBox(ctx,x,y,0,360*U,120*U,120*U,{top:'#FFFFFF',left:'#E8E4D8',right:'#D6D2C4'});
    ctx.strokeStyle=C.ink;ctx.lineWidth=2*U;kit.polyPath(ctx,[[x,y],[x+360*U,y],[x+360*U,y+120*U],[x,y+120*U]]);ctx.stroke();
    ctx.setLineDash([12*U,8*U]);kit.arrow(ctx,x+180*U,y-60*U,x+180*U,y+40*U,{color:C.ink,width:2*U,head:12*U});ctx.setLineDash([]);
  }
  kit.textReveal(ctx,'3',120*U,160*U,seg(t,0.1,0.5),{size:150,color:C.ink,family:kit.FONT.sans});
  kit.subtitle(ctx,['装配步骤 3',{text:'STEP 3',size:24}],{x:120*U,y:H-90*U,w:800*U,size:34,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——放大镜圆与对错框
```js
function shotCheck(t){
  const C={paper:'#F5F0E4',ink:'#1E1E1A',red:'#B23A2E'};
  ctx.drawImage(kit.memo('im'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,grain:0.05})),0,0);
  kit.isoBox(ctx,500*U,480*U,0,640*U,180*U,220*U,{top:'#FFFFFF',left:'#E8E4D8',right:'#D6D2C4'});
  const k=seg(t,0.2,0.8);
  ctx.save();ctx.beginPath();ctx.arc(1300*U,380*U,150*U*k,0,TAU);ctx.clip();
  ctx.fillStyle='#EDEAE0';ctx.fillRect(1150*U,230*U,300*U,300*U);
  kit.hatch(ctx,c=>kit.rectPath(c,1150*U,230*U,300*U,300*U),{angle:Math.PI/4,gap:12*U,color:C.ink,alpha:0.5});ctx.restore();
  ctx.strokeStyle=C.ink;ctx.lineWidth=3*U;ctx.beginPath();ctx.arc(1300*U,380*U,150*U*k,0,TAU);ctx.stroke();
  ctx.strokeStyle=C.red;ctx.lineWidth=8*U;kit.pencilLine(ctx,[[240*U,760*U],[300*U,820*U],[420*U,680*U]],{color:C.red,width:8*U,progress:k});
  kit.subtitle(ctx,['对准完成',{text:'ALIGNED',size:24}],{x:120*U,y:H-90*U,w:800*U,size:34,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：纸色 #F5F0E4、无衬线 Arial、招牌动作 iso-assemble、转场 part-frame。
- 相容：等距绘本（等距盒）、数据实物化（零件序号）、工程简报板（制图引线）。
- 融合做法：对方 palette 带 #1E1E1A；相邻镜 transitions 用 part-frame 或 cut；说明书镜与对方等距镜交替。
- 不能混：霓虹、水彩、赛璐璐——等距黑线一遇特效就破。

## 8 自检清单
- [ ] 等距 45° 白零件黑描边，无透视消失点
- [ ] 视角永不转，相机只在纸上平移
- [ ] 步骤号 150px + 零件框 + 虚线导引 + 平箭头 + 对错框
- [ ] 无脸人按真实比例，符号清楚不堆字
- [ ] 30fps + 轻纸纤维颗粒，动作干净无弹性
- [ ] 装配图占 2/3 以上居中，底部留说明
