# 小团子模拟（pip-simulation）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一群毛绒质感的小角色 Pip 在暖纸板实验台上跑真实模拟：演化、博弈、疫情、排队、市场。规则写在代码里、结果算出来，再让 Pip 自己呈现——它们就是数据点，最后排进图表。
对照 posters/pip-simulation.webp，像不像看这 5 条：
1. 暖米白纸板实验台，Pip 是圆头小团子（几档蓝/暖色），数量与位置由规则算出，不是摆拍。
2. 模拟过程看得见：演化分裂、博弈配对、疫情变色扩散、排队移动、市场涨跌，每步有节奏地跳变。
3. 每帧唯一的大数字计数器（120~168px）随结果滚动，带小弹、不瞬移。
4. 收尾时 Pip 排进柱状图/折线图，数据点是 Pip 本身，图从纸台长出来。
5. 24fps，眉题全大写宽字距、中文 ≥ 34px；画面占满纸板、主体占 2/3。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'pip-simulation',
  palette: ['#F3EBDA', '#5974D8', '#EDE5D5', '#2A3350', '#D08A4A'],
  type: ['Arial', 'Consolas', 'Microsoft YaHei'],
  subtitle: 'label 30px, bold sans, big counter 120-168px rolls with a small bounce',
  moves: ['pip-bob', 'rule-step', 'data-count', 'epidemic-spread', 'chart-grow', 'pip-queue'],
  signature: 'data-count',
  transitions: ['cut', 'pip-bob', 'chart-grow'],
};
```

- pip-bob：小团子原地轻跳、呼吸起伏，等待下一步。
- rule-step：按规则算出的位置/状态跳变，一步一拍。
- data-count：计数器滚动带小弹，不瞬移（招牌动作）。
- epidemic-spread：感染色沿邻接扩散，一圈一圈变色。
- chart-grow：Pip 排进图表、柱/线从纸台长出。
- pip-queue：排队沿路径前移，队首消失队尾补。

## 2 实现路线
路线：模拟图解（纸板上的数据角色）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸台：`ctx.drawImage(kit.memo('ps'+W+H,()=>kit.paper(W,H,{tone:'#F3EBDA',seed:3,grain:0.04})),0,0)`
- Pip：`kit.circlePath(ctx,x,y,r);ctx.fill()` 圆头团子，颜色按状态取 palette
- 计数：`kit.textReveal(ctx,'128',x,y,k,{size:140,color:'#2A3350',family:'Arial'})`
- 图柱：`kit.rectPath(ctx,x,y,w,h);ctx.fill()` 从纸台向上长
- 字幕：`kit.subtitle(ctx,['模拟',{text:'SIM',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:'#2A3350'})`
关键算法：
1. 状态用确定性函数算：`hash(i,step)` 定初值，`seg(t,a,b)` 推进，不用随机数。
2. 位置按规则更新，Pip 每步 `ease.outCubic` 落位，不瞬移。
3. 计数器 `Math.round(lerp(from,to,seg(t,a,b)))`，末尾加 snap 小弹。
4. 疫情色沿邻接一张表扩散，`seg(t,a+i*0.1,...)` 错开。
5. 收尾柱高 = 计数归一化，Pip 排到柱顶。

## 3 硬常量
- 配色：纸 #F3EBDA · 主蓝 #5974D8 · 暖白 #EDE5D5 · 深墨 #2A3350 · 暖橙 #D08A4A（取自海报）。
- 线宽：团子半径 22px · 计数 120~168px · 眉题 15px 字距 2px · 中文 ≥ 34px。
- 帧率与抽帧：24fps，规则每步一拍；计数滚动带小弹、不瞬移。
- 字幕：解释 24~30px、标签与刻度同档；眉题全大写 15px 字距 2px；中文 ≥ 34px。
- 构图：纸台铺满画框；主体占画面 ≥ 2/3；计数居中偏上；字幕离底边 90px。

## 4 素材与降级
- 需要：无，纯代码；Pip 是圆头团子 + 两点眼。
- 替身：毛绒质感 → 圆头 + 轻微 bob；演化 → 数量增减；疫情 → 颜色切换；图表 → 柱 + Pip 排顶。
- 最低可接受：暖纸板 + 一族圆头团子按规则跳变 + 大计数滚动 + 收尾柱状图。

## 5 禁用项
- 不许随机数（结果必须可复现）。
- 不许计数瞬移（滚动带小弹）。
- 不许真实毛绒贴图（只有圆头团子）。
- 不许 Pip 与数据点脱节（Pip 就是数据点）。
- 不许数据乱跳（每步 ease 落位）。
- 转场用 pip-bob / cut，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——纸板上的 Pip 演化与计数
```js
function shotSim(t){
  const C={paper:'#F3EBDA',blue:'#5974D8',warm:'#EDE5D5',ink:'#2A3350',orange:'#D08A4A'};
  ctx.drawImage(kit.memo('ps'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:3,grain:0.04})),0,0);
  const k=ease.outCubic(seg(t,0.1,0.7));
  for(let i=0;i<6;i++){
    const x=(260+i*230)*U,y=(420+hash(i,1)*220*U)+Math.sin(t*6+i)*4*U;
    const col=i<3?C.blue:C.orange;
    ctx.fillStyle=col;kit.circlePath(ctx,x,y,22*U);ctx.fill();
    ctx.fillStyle=C.ink;kit.circlePath(ctx,x-7*U,y-3*U,3*U);ctx.fill();
    kit.circlePath(ctx,x+7*U,y-3*U,3*U);ctx.fill();
  }
  const n=Math.round(lerp(12,128,k));
  kit.textReveal(ctx,String(n),W/2,150*U,seg(t,0,0.2),{size:140,color:C.ink,family:'Arial'});
  kit.subtitle(ctx,['演化',{text:'EVOLUTION',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——Pip 排进柱状图
```js
function shotChart(t){
  const C={paper:'#F3EBDA',blue:'#5974D8',warm:'#EDE5D5',ink:'#2A3350'};
  ctx.drawImage(kit.memo('ps'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:3,grain:0.04})),0,0);
  const hs=[0.35,0.6,0.45,0.8,0.55];
  for(let i=0;i<hs.length;i++){
    const grow=ease.outCubic(seg(t,0.1+i*0.1,0.6+i*0.1));
    const bh=hs[i]*520*U*grow,x=(280+i*300)*U;
    ctx.fillStyle=i===3?C.blue:C.warm;
    kit.rectPath(ctx,x,H-140*U-bh,150*U,bh);ctx.fill();
    for(let j=0;j<3;j++){
      const py=H-140*U-bh+30*U+j*70*U;
      ctx.fillStyle=C.ink;kit.circlePath(ctx,x+75*U,py,16*U);ctx.fill();
    }
  }
  kit.subtitle(ctx,['结果',{text:'RESULT',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：主蓝 #5974D8、深墨 #2A3350、招牌动作 data-count、转场 pip-bob。
- 相容：数据实物（图形化）、信息图（图表语言）、小团子类角色动画。
- 融合做法：对方 palette 带暖纸 #F3EBDA；相邻镜 transitions 用 pip-bob 或 cut；模拟镜与对方数据镜交替。
- 不能混：霓虹、赛璐璐、水彩——圆头团子遇光效/厚涂就破。

## 8 自检清单
- [ ] 暖纸板 + 圆头 Pip，状态由规则算出不用随机数
- [ ] 演化/疫情/排队按步跳变，每步 ease 落位
- [ ] 大计数滚动带小弹、不瞬移
- [ ] 收尾 Pip 排进图表、图从纸台长出
- [ ] 24fps、眉题宽字距、中文 ≥ 34px
- [ ] 转场用 pip-bob/cut，无交叉淡化
