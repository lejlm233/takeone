# 刮痕胶片（scratch-film）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
直接动画：每一幅画面都像用针在黑乳剂上刮出来、再染上透明色，每秒手绘重画十五次后投影。黑是底，亮处是刮痕；每条亮线都在两幅之间沸腾，光从切口透出、颜色像染料沉在沟槽里。
对照 posters/scratch-film.webp，像不像看这 5 条：
1. 近黑底（#161414），亮处全是刮出来的线：细针刮刻线 + 宽刮擦带，边缘参差、露白。
2. 颜色是透明染料沉在沟槽里：青绿（#477875 / #385957）为主，叠处更亮，绝不平滑填充。
3. 每条线在两幅之间「沸腾」——位置/形状每帧微变，但骨架不乱；光从每道切口透出。
4. 一切按二拍：30fps 下每秒 15 幅，每幅重播手颤；字属于画——刮出的数字、标题切进黑暗。
5. 无框、无描边、无投影；标题几何无衬线以斜切口填充、数字结实等宽、中文马克笔感；主体占 2/3。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'scratch-film',
  palette: ['#161414', '#477875', '#385957', '#C8E8E0', '#1A2A28'],
  type: ['Arial', 'Consolas', 'Microsoft YaHei'],
  subtitle: 'scratched numerals, no frame no stroke; geometric sans title cut into black',
  moves: ['scratch-line', 'dye-fill', 'frame-boil', 'light-bleed', 'carve-title', 'stamp-num'],
  signature: 'frame-boil',
  transitions: ['cut', 'light-bleed', 'carve-title'],
};
```

- scratch-line：针刮出亮线，边缘参差、露白（招牌动作之一）。
- dye-fill：透明染料沿沟槽填充、叠处更亮。
- frame-boil：每幅重播手颤、线在两幅间沸腾（招牌动作）。
- light-bleed：光从切口透出、亮线带轻微晕。
- carve-title：标题以斜切口切进黑暗、无描边。
- stamp-num：刮出的深度数字、马克笔感。

## 2 实现路线
路线：刮刻直接动画。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 黑乳剂：`ctx.fillStyle='#161414';ctx.fillRect(0,0,W,H)` 近黑
- 刮痕：`kit.strokeHand(ctx,pts,{color:'#477875',width:3,boil:frame,seed:1})` 手颤线
- 染料：`kit.pencilLine(ctx,pts,{color:'#385957',width:10})` 沟槽色
- 透光：`kit.glowStroke(ctx,pts,{color:'#C8E8E0',blur:12})` 切口透亮
- 字幕：`kit.subtitle(ctx,['深度',{text:'DEPTH',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:'#C8E8E0'})`
关键算法：
1. 帧 `frame=Math.floor(t*15)`，每秒 15 幅、每幅重播手颤。
2. 刮痕点 `pts` 由 hash 生成，boil=frame 让每幅微变、骨架固定。
3. 染料 `globalAlpha<1` 沿沟槽叠、叠处更亮。
4. 透光 `glowStroke` 只给主切口，blur 12。
5. 字烘进画：数字/标题用刮痕线画，不用平滑文本。

## 3 硬常量
- 配色：黑底 #161414 · 青 #477875 · 深青 #385957 · 亮青 #C8E8E0 · 沟槽 #1A2A28（取自海报；染料透明、叠处更亮）。
- 线宽：刮痕 3px · 沟槽染料 10px · 透光 blur 12px · 字 30px。
- 帧率与抽帧：二拍，30fps 下每秒 15 幅；每幅重播手颤、不平滑插值。
- 字幕：字属于画、无框无描边无投影；标题几何无衬线斜切口填充、数字结实等宽、中文马克笔感。
- 构图：画面铺满黑乳剂；主体占 ≥ 2/3；主切口落在焦点；字幕离底 90px。

## 4 素材与降级
- 需要：无，纯代码；刮痕与染料程序化生成。
- 替身：黑乳剂 → 近黑填充；刮痕 → strokeHand 手颤线；染料 → 半透明沟槽线；透光 → glowStroke；刻字 → 刮痕线拼字。
- 最低可接受：近黑底 + 手颤刮痕线 + 透明青染料 + 主切口透光 + 二拍手颤 + 刮出数字。

## 5 禁用项
- 不许平滑填充（必须刮痕露白、染料透明）。
- 不许字有框/描边/投影。
- 不许逐帧插值（二拍、每幅重画手颤）。
- 不许纯色大色块（只有线 + 透明染料）。
- 不许透光泛滥（只主切口）。
- 转场用 light-bleed / cut，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——针刮沟槽与青染料
```js
function shotScratch(t){
  const C={bg:'#161414',cyan:'#477875',deep:'#385957',light:'#C8E8E0'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const frame=Math.floor(t*15);
  for(let i=0;i<9;i++){
    const x=(240+i*150)*U,y0=(320+hash(i,1)*160)*U,y1=(700-hash(i,2)*120)*U;
    const pts=[[x,y0],[x+(hash(i+frame,3)-0.5)*30*U,(y0+y1)/2],[x,y1]];
    ctx.globalAlpha=0.55;kit.strokeHand(ctx,pts,{color:C.deep,width:10,boil:frame,seed:i+1});
    ctx.globalAlpha=1;kit.strokeHand(ctx,pts,{color:C.cyan,width:3,boil:frame,seed:i+1});
  }
  ctx.globalAlpha=1;
  kit.textReveal(ctx,'15',140*U,170*U,seg(t,0,0.3),{size:150,color:C.light,family:'Consolas'});
  kit.subtitle(ctx,['沟槽',{text:'GROOVE',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.light});
}
```
### 例 2：招牌镜头——主切口透光与手颤
```js
function shotBleed(t){
  const C={bg:'#161414',cyan:'#477875',light:'#C8E8E0'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const frame=Math.floor(t*15),cx=W/2;
  const pts=[[cx-200*U,760*U],[cx-90*U,480*U+(hash(frame,1)-0.5)*24*U],[cx+40*U,300*U],[cx+200*U,180*U]];
  kit.glowStroke(ctx,pts,{color:C.light,blur:12,width:4});
  kit.strokeHand(ctx,pts,{color:C.light,width:3,boil:frame,seed:7});
  for(let i=0;i<6;i++){
    const bx=(cx-260*U+i*100*U),by=(860*U-hash(i,2)*60*U);
    kit.strokeHand(ctx,[[bx,by],[bx+50*U,by-20*U],[bx+90*U,by]],{color:C.cyan,width:2,boil:frame,seed:i+10});
  }
  kit.textReveal(ctx,'2.4',140*U,170*U,seg(t,0,0.3),{size:150,color:C.light,family:'Consolas'});
  kit.subtitle(ctx,['透光',{text:'BLEED',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.light});
}
```

## 7 融合接口
- 可借出：黑底 #161414、亮青 #C8E8E0、招牌动作 frame-boil、转场 light-bleed。
- 相容：木刻（刻线）、铜版画（刻痕）、印刷长镜头（黑白刻线）。
- 融合做法：对方 palette 带黑底 #161414；相邻镜 transitions 用 light-bleed 或 cut；刮痕镜与对方刻线镜交替。
- 不能混：霓虹、水彩、赛璐璐——刮痕遇光效/厚涂就破。

## 8 自检清单
- [ ] 近黑底 + 针刮亮线露白、透明青染料沉沟槽
- [ ] 每条线两幅间沸腾、每幅重播手颤、骨架不乱
- [ ] 二拍 30fps 每秒 15 幅、不逐帧插值
- [ ] 主切口透光、透光不泛滥
- [ ] 字属于画无框无描边、标题斜切口、数字等宽
- [ ] 转场用 light-bleed/cut，无交叉淡化
