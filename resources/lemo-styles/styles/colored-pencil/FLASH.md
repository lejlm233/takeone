# 彩铅科普剖面（colored-pencil）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
整幅画面是一张画在粗纹纸上的彩铅科普图：地表以上是风景、以下是被剖开的土壤，铅笔线自己会"画出来"。
对照 posters/colored-pencil.webp，像不像看这 5 条：
1. 纸 #F8F4EA + 草绿 #8DAA45/#5E8A3A + 天蓝 #B3D4E6 + 土壤四层 #4D3018/#66402A/#BD763B/#B38C5C；基岩蓝灰，不许大面积黑。
2. 剖面结构：地表水平分界，上方风景、下方土壤分层清楚；主埋藏结构亮面 #DCB990 从中浮出。
3. 铅笔线会"画出来"：轮廓按 `seg` 逐段擦入，排线一笔一笔铺，颜色顺着线的方向涂、不出线。
4. 会动的东西（风吹草）12fps 一拍二、相机 24fps 一拍一；轮廓每 2 帧换一张三张循环、抖约 1px，排线不沸腾。
5. 主体剖面占画面 2/3 以上、横贯全幅；字是有铅笔感的手写体、英文在前可跟短中文，落在纸的空白处。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'colored-pencil',
  palette: ['#F8F4EA', '#8DAA45', '#B3D4E6', '#BD763B', '#33241C'],
  type: ['Segoe Print', 'Comic Sans MS', 'Microsoft YaHei'],
  subtitle: 'pencil-feel handwriting, 30px, ink on paper, no plate',
  moves: ['line-draw', 'hatch-fill', 'soil-reveal', 'grass-boil', 'camera-pan', 'layer-peel'],
  signature: 'line-draw',
  transitions: ['cut', 'layer-peel', 'line-draw'],
};
```

- line-draw：轮廓线按 seg 从端头逐段画出，带轻微铅笔抖（招牌动作）。
- hatch-fill：颜色用 kit.hatch 排线铺出，顺结构方向、不出轮廓。
- soil-reveal：土壤分层从上到下逐层显现，埋藏结构亮面浮出。
- grass-boil：地表草 12fps 三张循环抖 1px，排线静态不沸腾。
- camera-pan：相机水平缓慢移动看剖面，24fps 连续。
- layer-peel：一层土壤被"揭"开露出下层，做转场。

## 2 实现路线
路线：绘画笔触（彩铅）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`ctx.drawImage(kit.memo('cpp'+W+H,()=>kit.paper(W,H,{tone:'#F8F4EA',seed:2,blotch:0.03,grain:0.08})),0,0)`
- 土壤层：`kit.rectPath(ctx,x,y,w,h)` 四层色带，逐层 reveal
- 排线：`kit.hatch(ctx,pathFn,{angle:Math.PI/4,gap:10*U,color:'#BD763B',alpha:0.5})`
- 铅笔轮廓：`kit.pencilLine(ctx,pts,{color:'#33241C',width:2,progress:seg(t,0.1,0.8)})`
- 字幕：`kit.subtitle(ctx,[…],{family:'Segoe Print',color:'#33241C',size:30,bg:null})`
关键算法：
1. 轮廓先画：pencilLine progress 逐段擦入，颜色排在轮廓内用 withClip 限制不出线。
2. 排线方向随结构：土壤水平排、埋藏结构斜排。
3. 土壤逐层 `seg(t,i*0.2,i*0.2+0.3)`，埋藏结构最后浮出。
4. 草 boil：`stepped(t,12)%3` 选三张轮廓之一，抖 1px；相机 24fps 连续。
5. 基岩蓝灰收底，绝不大面积黑。

## 3 硬常量
- 配色：纸 #F8F4EA · 草 #8DAA45 · 天 #B3D4E6 · 土 #BD763B · 轮廓 #33241C（取自海报）。
- 线宽：轮廓 2px · 排线间隙 10px · 草线 2px · 字 30px。
- 帧率与抽帧：草/会动物 12fps 一拍二（三张循环抖 1px）；相机 24fps 一拍一；排线不沸腾。
- 字幕：手写体铅笔感、30px、墨色落纸空白、无底板，停留 ≥ max(1.8s,台词+0.6s)。
- 构图：剖面横贯画面宽 100%、占画面高 ≥ 2/3；地表分界明确；埋藏结构居中占 ≥ 1/4；字落上方天空或纸边空白。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：彩铅排线 → kit.hatch；铅笔轮廓 → kit.pencilLine + 逐段 progress；粗纹纸 → kit.paper；剖面结构 → 分层矩形 + 多边形。
- 最低可接受：粗纹纸 + 剖面分层 + 排线填色 + 逐段铅笔轮廓 + 手写标注。

## 5 禁用项
- 不许大面积黑，基岩用蓝灰。
- 不许颜色出轮廓线，排线必须限制在结构内。
- 不许排线沸腾，只有草/动物 12fps 抖。
- 不许字体整块出现，标注手写感落空白。
- 不许剖面分层含混，地表上下必须清楚。
- 转场用揭层/画出，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——土壤分层逐层显现
```js
function shotSoil(t){
  const C={paper:'#F8F4EA',sky:'#B3D4E6',soil:['#BD763B','#B38C5C','#66402A','#4D3018'],ink:'#33241C'};
  ctx.drawImage(kit.memo('cpp'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,blotch:0.03,grain:0.08})),0,0);
  ctx.fillStyle=C.sky;kit.rectPath(ctx,0,0,W,320*U);ctx.fill();
  const y0=320*U;
  for(let i=0;i<4;i++){
    const k=seg(t,i*0.18,i*0.18+0.3),h=150*U*k,y=y0+i*150*U;
    ctx.fillStyle=C.soil[i];kit.rectPath(ctx,0,y,W,h);ctx.fill();
    kit.hatch(ctx,c=>kit.rectPath(c,0,y,W,h),{angle:Math.PI/4,gap:12*U,color:C.ink,alpha:0.15});
  }
  ctx.fillStyle='#DCB990';kit.polyPath(ctx,[[820*U,520*U],[1180*U,520*U],[1240*U,760*U],[760*U,760*U]]);ctx.fill();
  kit.pencilLine(ctx,[[820*U,520*U],[760*U,760*U],[1240*U,760*U],[1180*U,520*U]],{color:C.ink,width:2,progress:seg(t,0.7,1.2)});
  kit.subtitle(ctx,['土壤剖面',{text:'SOIL PROFILE',size:22}],{x:120*U,y:110*U,w:760*U,size:30,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——草线逐段画出与风吹 boil
```js
function shotGrass(t){
  const C={paper:'#F8F4EA',grass:'#8DAA45',ink:'#33241C'};
  ctx.drawImage(kit.memo('cpp'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:2,blotch:0.03,grain:0.08})),0,0);
  const frame=stepped(t,12)%3;
  for(let i=0;i<26;i++){
    const x=60*U+i*72*U, sway=(frame-1)*2*U;
    kit.pencilLine(ctx,[[x,H-120*U],[x+sway,H-220*U],[x-sway,H-300*U]],{color:C.grass,width:2,progress:seg(t,i*0.02,0.4+i*0.02)});
  }
  kit.pencilLine(ctx,[[0,H-120*U],[W,H-120*U]],{color:C.ink,width:2,progress:seg(t,0.05,0.5)});
  kit.subtitle(ctx,['风吹草动',{text:'GRASS IN WIND',size:22}],{x:120*U,y:110*U,w:760*U,size:30,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：纸色 #F8F4EA、手写字体 Segoe Print、招牌动作 line-draw、转场 layer-peel。
- 相容：彩铅科普、等距绘本（剖面/纸感）、城市速写（手绘线条）。
- 融合做法：对方 palette 带 #33241C 墨色；相邻镜 transitions 用 layer-peel 或 cut；剖面镜与对方手绘镜交替。
- 不能混：霓虹、赛璐璐、印刷网点——铅笔排线一遇硬边色块就破。

## 8 自检清单
- [ ] 粗纹纸 + 剖面分层，地表上下清楚，基岩蓝灰不黑
- [ ] 排线顺结构方向、不出轮廓，颜色不沸腾
- [ ] 轮廓逐段画出带铅笔抖，标注手写落空白
- [ ] 草 12fps 三张循环抖 1px，相机 24fps 连续
- [ ] 剖面横贯全幅占 2/3 以上，埋藏结构居中
- [ ] 字幕无底板落纸空白，停留够读
