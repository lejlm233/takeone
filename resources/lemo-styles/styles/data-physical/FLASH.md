# 数据实物化（data-physical）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
把真实统计堆成真实物体：一件材料 = 一个单位，按精确比例叠在实木或石材底座上，当产品一样打光拍。
对照 posters/data-physical.webp，像不像看这 5 条：
1. 无缝灰米背景 #C4BEB4、胡桃木底座、铝 #C8CCD1、亚克力青 #9FD3D6、黄铜 #D2B07A、墨 #1C1D20、强调 #D4521C。
2. 数据 = 材料单位，按精确比例堆叠：数量越多堆越高/越多，实体感强，当产品静物拍。
3. 主角读数 130~170px 细体、堆叠读数 46~56px、标签 24~46px、单位/来源等宽 20~24px；任何字 ≥ 20px。
4. 相机永不静止，静止时也保持 2~5% 缓移；24fps 一拍一；打光像产品棚拍（硬光 + 软影）。
5. 主体堆叠物占画面 1/2 以上、居中在底座上；读数贴主体旁；背景无缝不抢。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'data-physical',
  palette: ['#C4BEB4', '#C8CCD1', '#9FD3D6', '#D2B07A', '#D4521C'],
  type: ['Arial', 'Microsoft YaHei', 'Consolas'],
  subtitle: 'product-spec caption, 28px, ink on seamless, 18px mono source',
  moves: ['unit-stack', 'material-reveal', 'camera-orbit', 'readout-count', 'explode-view', 'light-rake'],
  signature: 'unit-stack',
  transitions: ['cut', 'explode-view', 'unit-stack'],
};
```

- unit-stack：材料单位按精确比例一件件堆上去（招牌动作）。
- material-reveal：材质逐件显现（铝/亚克力/黄铜各有光泽）。
- camera-orbit：相机环绕主体，永不静止、静止也 2~5% 缓移。
- readout-count：主角读数随堆叠跳到真值。
- explode-view：堆叠物沿轴炸开看每件，做转场。
- light-rake：硬光扫过材料出高光条。

## 2 实现路线
路线：2.5D 盒子（数据静物）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 无缝背景：`ctx.fillStyle='#C4BEB4';ctx.fillRect(0,0,W,H)` 灰米渐变
- 底座：`kit.isoBox(ctx,x,y,z,w,d,h,{top:'#6B4A2F',left:'#4A3220',right:'#5C3E28'})` 胡桃木
- 材料单位：`kit.isoBox(ctx,x,y,z,w,d,h,{top,left,right})` 按材质选色
- 打光：`kit.flatShadow(ctx,pathFn,{dx:8,dy:12,alpha:0.2})` 软影 + 高光条
- 读数：`kit.textReveal(ctx,'128',x,y,k,{size:160,color:'#1C1D20',family:kit.FONT.sans})`
关键算法：
1. 单位堆叠 `n=seg(t,0.1,0.9)*count`，取整逐件落位、带轻过冲。
2. 材质色：铝 #C8CCD1 / 亚克力 #9FD3D6 / 黄铜 #D2B07A，各有明暗三面。
3. 相机 `camera-orbit` 缓移 2~5%，24fps 平滑无步进。
4. 读数随堆叠 count-up 到真值，主角 130~170px 细体。
5. 棚拍打光：顶面亮、侧面暗 + flatShadow 软影。

## 3 硬常量
- 配色：背景 #C4BEB4 · 铝 #C8CCD1 · 亚克力 #9FD3D6 · 黄铜 #D2B07A · 强调 #D4521C（取自海报）。
- 线宽：材料盒描边 2px · 软影偏移 8px · 高光条 6px · 主角读数 160px。
- 帧率与抽帧：24fps 一拍一；相机永不静止、静止也 2~5% 缓移；堆叠逐件落位。
- 字幕：主角读数 130~170px 细体、堆叠读数 46~56px、标签 24~46px、来源等宽 20~24px，任何字 ≥ 20px。
- 构图：堆叠主体占画面 ≥ 1/2、居中在底座；读数贴主体旁；背景无缝不抢；底 100px 留来源行。

## 4 素材与降级
- 需要：无，纯代码（真实产品影像可由用户导入，但默认图元堆叠）。
- 替身：材料实物 → 等距盒 + 材质三面色；棚拍 → 顶面亮侧面暗 + 软影；统计 → 堆叠件数。
- 最低可接受：无缝背景 + 胡桃木底座 + 材质盒堆叠 + 棚拍软影 + 大读数。

## 5 禁用项
- 不许相机静止（至少 2~5% 缓移）。
- 不许材料无明暗三面（要有顶亮侧暗 + 高光）。
- 不许读数小于 20px。
- 不许堆叠不按比例（件数 = 数据值）。
- 不许背景抢主体（无缝灰米、低对比）。
- 转场用炸开/堆叠，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——数据材料逐件堆叠
```js
function shotStack(t){
  const C={bg:'#C4BEB4',alu:'#C8CCD1',acr:'#9FD3D6',brass:'#D2B07A'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  kit.isoBox(ctx,620*U,780*U,0,720*U,180*U,60*U,{top:'#6B4A2F',left:'#4A3220',right:'#5C3E28'});
  const n=Math.floor(seg(t,0.1,0.9)*12);
  for(let i=0;i<n;i++){
    const c=[C.alu,C.acr,C.brass][i%3];
    const k=snap(seg(t,0.1+i*0.06,0.25+i*0.06));
    kit.isoBox(ctx,760*U,740*U-i*52*U*k,0,420*U,120*U,52*U*k,{top:'#F0F2F3',left:c,right:'#8E9499'});
  }
  kit.textReveal(ctx,String(n*10),120*U,300*U,seg(t,0.3,0.9),{size:160,color:'#1C1D20',family:kit.FONT.sans});
  kit.textReveal(ctx,'UNITS',126*U,400*U,seg(t,0.5,0.9),{size:34,color:'#1C1D20',family:kit.FONT.mono});
  kit.subtitle(ctx,['数据实物化',{text:'DATA MADE PHYSICAL',size:20}],{x:120*U,y:H-90*U,w:1000*U,size:28,bg:null,color:'#1C1D20'});
}
```
### 例 2：招牌镜头——炸开看每件材料
```js
function shotExplode(t){
  const C={bg:'#C4BEB4',alu:'#C8CCD1',acr:'#9FD3D6',brass:'#D2B07A',sig:'#D4521C'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const e=snap(seg(t,0.2,0.9));
  for(let i=0;i<5;i++){
    const c=[C.alu,C.acr,C.brass][i%3],y=560*U-i*40*U-e*(i-2)*120*U,x=600*U+e*(i-2)*40*U;
    kit.isoBox(ctx,x,y,0,460*U,120*U,60*U,{top:'#F0F2F3',left:c,right:'#8E9499'});
    kit.leader(ctx,x+520*U,y+30*U,x+620*U,y-40*U,{color:C.sig,width:2*U});
  }
  kit.textReveal(ctx,'5 MATERIALS',120*U,180*U,seg(t,0.5,1.0),{size:70,color:'#1C1D20',family:kit.FONT.sans});
  kit.subtitle(ctx,['炸开视图',{text:'EXPLODED VIEW',size:20}],{x:120*U,y:H-90*U,w:1000*U,size:28,bg:null,color:'#1C1D20'});
}
```

## 7 融合接口
- 可借出：强调橙 #D4521C、无衬线 Arial、招牌动作 unit-stack、转场 explode-view。
- 相容：上色机械（工程图着色）、说明书绘图（零件序号）、等距绘本（盒体）。
- 融合做法：对方 palette 带 #C4BEB4；相邻镜 transitions 用 explode-view 或 cut；实物镜与对方图镜交替。
- 不能混：霓虹、水彩、赛璐璐——棚拍实物一遇特效就假。

## 8 自检清单
- [ ] 数据 = 材料单位按精确比例堆叠，有实体感
- [ ] 材质顶亮侧暗三面 + 棚拍软影
- [ ] 相机永不静止（2~5% 缓移），24fps 平滑
- [ ] 主角读数 130~170px 细体，任何字 ≥ 20px
- [ ] 主体占 1/2 以上居中底座，背景无缝不抢
- [ ] 读数随堆叠 count-up 到真值
