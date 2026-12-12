# 电视新闻包装（news-package）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
整套电视台播出包装在镜头里运行：片头撞出的品牌板飞进角落变角标，串联单收场逐条打勾，底下标题条全程不撤只翻字。
对照 posters/news-package.webp，像不像看这 5 条：
1. 墨 #121417 底/面板 + 柠檬黄 #F2CF1D（浅 #F8DE4A/深 #D8B30C）+ 金 #D4B064 + 纸白 #F4F1E8；破坏橙 #FE6B3D 只给 BREAKING。
2. 品牌板飞进角落变角标；串联单逐条打勾；标题条全程不撤、只翻字；全屏图表每条只讲一个事实。
3. 120 BPM 网格、beat 0 落 sting 结束 1.5s；所有切/擦落拍或半拍；sting 1.5s、串联单 4~5s、单条 3~7s、地图 6~12s。
4. 镜头内每 0.5~1s 一次包装动作（翻转/计数/盖章/打勾/换条）；无手写体；数字/人名 Barlow Condensed 式、日期来源等宽全大写宽字距。
5. 标题条压底全程在；角标角落固定；主体图表占画面 2/3；字 ≥ 20px，比较项每项全屏 ≥ 2.5s。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'news-package',
  palette: ['#121417', '#F2CF1D', '#D4B064', '#F4F1E8', '#FE6B3D'],
  type: ['Arial Narrow', 'Consolas', 'Microsoft YaHei'],
  subtitle: 'lower-third banner, 40px CN 900 + 26px EN, never leaves',
  moves: ['logo-sting', 'bug-corner', 'lower-third', 'checklist-tick', 'data-fullscreen', 'beat-wipe'],
  signature: 'lower-third',
  transitions: ['cut', 'beat-wipe', 'logo-sting'],
};
```

- logo-sting：片头品牌板撞出 + 飞进角落（招牌动作）。
- bug-corner：角标固定在角落不撤。
- lower-third：标题条全程不撤、只翻字（招牌动作）。
- checklist-tick：串联单逐条打勾。
- data-fullscreen：全屏图表每条只讲一个事实。
- beat-wipe：所有擦除落 120BPM 拍/半拍。

## 2 实现路线
路线：屏幕界面（新闻包装）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 墨底：`ctx.fillStyle='#121417';ctx.fillRect(0,0,W,H)` 面板条端块
- 品牌板：`kit.roundRectPath(ctx,x,y,w,h,8)` 柠檬黄 + 飞入角标
- 标题条：`kit.rectPath(ctx,0,H-200,W,200)` 全程不撤
- 打勾：`kit.pencilLine(ctx,[[x,y],[x,y],[x,y]],{color:'#F2CF1D',width:6})`
- 字幕：`kit.subtitle(ctx,[…],{bg:'#121417',color:'#F4F1E8',size:40,bar:6})`
关键算法：
1. 品牌板 `logo-sting` 从中心缩到角落 `lerp(center,corner,snap(seg(t,0,0.5)))`。
2. 标题条常驻 y=H-200，翻字 `seg(t,...)` 换内容不撤条。
3. 打勾逐条 `seg(t,i*0.3,i*0.3+0.2)`。
4. beat 0 在 1.5s，切/擦量化 `Math.round((t-1.5)*8)/8`。
5. 无手写体；数字/日期等宽全大写宽字距，字 ≥ 20px。

## 3 硬常量
- 配色：墨 #121417 · 柠檬黄 #F2CF1D · 金 #D4B064 · 纸白 #F4F1E8 · 破坏橙 #FE6B3D（只给 BREAKING）。
- 线宽：标题条 200px 高 · 角标 6px 边 · 打勾 6px · 字幕 40px。
- 帧率与抽帧：24fps；120BPM 网格，beat 0 = 1.5s；切/擦落拍半拍。
- 字幕：标题条 40px 中文 900 + 26px 英文、全程不撤；日期来源等宽全大写宽字距 ≥ 20px；无手写体。
- 构图：标题条压底 200px 全程；角标固定角落；图表占 2/3；比较项每项全屏 ≥ 2.5s。

## 4 素材与降级
- 需要：真实新闻素材（用户 import_media），无素材用色块/图表替身。
- 替身：全屏图表 → 色块柱条 + 数字；素材 → 深色块；品牌板 → 柠檬黄圆角板；破坏橙标 → 橙条。
- 最低可接受：墨底 + 柠檬黄角标 + 常驻标题条 + 逐条打勾 + 节拍切。

## 5 禁用项
- 不许标题条撤离画面（全程不撤只翻字）。
- 不许破坏橙用到非 BREAKING 处。
- 不许切/擦不落拍（120BPM 网格）。
- 不许手写体（本风格无手写）。
- 不许字 < 20px。
- 转场用节拍擦/品牌板，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——品牌板飞入角落与常驻标题条
```js
function shotSting(t){
  const C={ink:'#121417',lemon:'#F2CF1D',paper:'#F4F1E8'};
  ctx.fillStyle=C.ink;ctx.fillRect(0,0,W,H);
  const k=ease.outCubic(seg(t,0,0.5));
  const bx=lerp(960*U,1720*U,k),by=lerp(500*U,120*U,k),s=lerp(1.6,0.4,k);
  ctx.save();ctx.translate(bx,by);ctx.scale(s,s);
  ctx.fillStyle=C.lemon;kit.roundRectPath(ctx,-200*U,-70*U,400*U,140*U,8*U);ctx.fill();
  ctx.fillStyle=C.ink;kit.textReveal(ctx,'NEWS',-150*U,-30*U,k,{size:60,color:C.ink,family:kit.FONT.display});ctx.restore();
  ctx.fillStyle='#1B1E23';ctx.rect(0,H-200*U,W,200*U);ctx.fill();
  ctx.fillStyle=C.lemon;ctx.fillRect(0,H-206*U,W,6*U);
  kit.subtitle(ctx,['今日头条',{text:'TOP STORY',size:26}],{x:100*U,y:H-140*U,w:1200*U,size:40,bg:null,color:C.paper,bar:6});
}
```
### 例 2：招牌镜头——串联单逐条打勾与全屏图表
```js
function shotCheck(t){
  const C={ink:'#121417',lemon:'#F2CF1D',paper:'#F4F1E8',gold:'#D4B064'};
  ctx.fillStyle=C.ink;ctx.fillRect(0,0,W,H);
  for(let i=0;i<4;i++){
    const y=180*U+i*130*U,k=seg(t,i*0.3,i*0.3+0.2);
    ctx.fillStyle=i===3?C.gold:'#2A2E35';kit.rectPath(ctx,120*U,y,1680*U,100*U);ctx.fill();
    ctx.fillStyle=C.paper;kit.textReveal(ctx,'ITEM '+(i+1),160*U,y+30*U,1,{size:40,color:C.paper,family:kit.FONT.sans});
    if(k>0)kit.pencilLine(ctx,[[1700*U,y+50*U],[1730*U,y+80*U],[1790*U,y+20*U]],{color:C.lemon,width:6*U,progress:k});
  }
  ctx.fillStyle='#1B1E23';ctx.rect(0,H-200*U,W,200*U);ctx.fill();
  ctx.fillStyle=C.lemon;ctx.fillRect(0,H-206*U,W,6*U);
  kit.subtitle(ctx,['串联单',{text:'RUNDOWN',size:26}],{x:100*U,y:H-140*U,w:1200*U,size:40,bg:null,color:C.paper,bar:6});
}
```

## 7 融合接口
- 可借出：柠檬黄 #F2CF1D、窄体 Arial Narrow、招牌动作 lower-third、转场 beat-wipe。
- 相容：字幕新闻（数字来源）、1920s 新闻影片（包装）、实时倒计时（同步网格）。
- 融合做法：对方 palette 带 #121417；相邻镜 transitions 用 beat-wipe 或 cut；包装镜与对方新闻镜交替。
- 不能混：水彩、赛璐璐、霓虹——播出包装一遇软质感就假。

## 8 自检清单
- [ ] 墨底 + 柠檬黄角标 + 金 + 纸白，破坏橙只给 BREAKING
- [ ] 标题条全程不撤只翻字，角标固定
- [ ] 120BPM 网格，beat 0 = 1.5s，切擦落拍
- [ ] 串联单逐条打勾，全屏图表每条一事实
- [ ] 无手写体，数字日期等宽全大写宽字距 ≥ 20px
- [ ] 每 0.5~1s 一次包装动作，比较项全屏 ≥ 2.5s
