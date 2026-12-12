# 档案灯台（archive-lighttable）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
冷白背光灯台上躺着真实档案物件，放大镜落下后镜内负片转正、字行点亮、照片展开景深，标注与读数钉在物件上。
对照 posters/archive-lighttable.webp，像不像看这 5 条：
1. 灯台是近白微冷自发光面（#F7F9FB），光从下方来；物件比灯台暗，纸在边缘发暖。
2. 放大镜占画面 1/3 以上（半径 ≥ 200U），落下 0.4s，镜内与镜外状态不同（负片转正/暗变亮）。
3. 物件按真实比例摆紧、直落物件不留空台面；破角、乳剂边缘真实损伤保留。
4. 信号色 #FF5A1F 只给锚点圆环、读数、结论，一件一用，绝不做图片底衬。
5. 标签挂在物件上：锚点 + 圆环 + 竖引线 + 文字；读数在深色板 + 上标签 + 下出处，距底边 ≥ 140px。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'archive-lighttable',
  palette: ['#F7F9FB', '#15171A', '#FF5A1F', '#D9D3C4'],
  type: ['Consolas', 'Georgia', 'Microsoft YaHei'],
  subtitle: 'bottom-center dark plate, 3px signal edge, 38px CN over 26px EN',
  moves: ['lamp-slide', 'lens-drop', 'neg-to-pos', 'line-read', 'photo-parallax', 'lens-rise'],
  signature: 'lens-drop',
  transitions: ['cut', 'lens-drop', 'lamp-slide'],
};
```

- lamp-slide：相机在灯台上平移 + 微滚，慢下来让放大镜落地。
- lens-drop：放大镜 0.4s 快速 ease-out 直落物件，带柔和投影，缩放变化 1.35×（招牌动作）。
- neg-to-pos：镜内透射把负片转正，显影前沿从镜心扩散、带一圈薄暖边，镜外不变。
- line-read：镜内沿字行跟移，该行提亮、其余压暗，下划线 0.4s 画上。
- photo-parallax：照片空间推轨，直立主体切层、背景慢移，位移小到看不出填充。
- lens-rise：从镜内升起、拉回整张灯台，镜内状态收回镜外。

## 2 实现路线
路线：实拍替身（灯台扫描）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 灯台：`ctx.drawImage(kit.memo('lt'+W+H,()=>kit.paper(W,H,{tone:'#F7F9FB',seed:3,blotch:0.01,grain:0.02})),0,0)`
- 物件：`kit.rectPath(ctx,x,y,w,h)` 深色负片/纸卡，破角露出灯台
- 镜内：`kit.withClip(ctx,c=>kit.circlePath(c,lx,ly,r),()=>{...})` 只在此画转正内容
- 标注：`kit.leader(ctx,ax,ay,ex,ey,{color:'#FF5A1F',width:2})` 锚点 + 竖引线
- 字幕：`kit.subtitle(ctx,[…],{bg:'rgba(14,15,17,0.74)',color:'#F7F5EF',bar:6})`
关键算法：
1. 放大镜先 `lx=lerp(起始,lensX,snap(seg(t,0,0.4)))` 落地，0.4s 内到位不滑行。
2. 镜内显影前沿用 `seg(t,0.8,1.4)` 从镜心扩一圈，只裁剪圆内、镜外保持负片。
3. 透射转正：镜内填暖纸 #D9D3C4 + 墨字，镜外深底 #20242A + 反相，状态靠裁剪分开。
4. 字行提亮 `lit=seg(t,0.3,0.7)`，读数为深色板 + 顶部信号色小标。
5. 相机参数一律单调平滑（lerp + ease），无过冲无步进，24fps 一拍一。

## 3 硬常量
- 配色：灯台 #F7F9FB · 墨 #15171A · 信号 #FF5A1F · 银盐纸 #D9D3C4（取自海报）。
- 线宽：镜框 10px · 引线 2px · 信号描边 3px · 下划线 4~6px。
- 帧率与抽帧：24fps 一拍一；放大镜落地 0.4s ease-out，显影前沿 0.6s 单调扩散。
- 字幕：底部居中深色板 rgba(14,15,17,0.74) + 3px 信号边，38px 中文上、26px 英文下，≥ max(1.8s,台词+0.6s)。
- 构图：放大镜半径 ≥ 200px、占画面 1/3 以上；物件摆紧铺满中景；标签引线止于底边 140px 上方，读数/标签不进底部 140px。

## 4 素材与降级
- 需要：真实扫描档案物件（CC0 / 公有领域 / CC BY 且署名），用户用 import_media 导入。
- 替身：无素材时用深色矩形当负片、暖纸矩形当照片、墨色 fillText 当字行，破角用多边形裁掉一角。
- 最低可接受：冷白灯台 + 深色物件 + 放大镜裁剪圆 + 镜内暖纸转正 + 一处信号色锚点。

## 5 禁用项
- 不许复古滤镜：无棕褐、无半调网点、无做旧纸叠加，年代感在物件里不在调色里。
- 不许生成图冒充档案；物件必须是真实扫描件，许可不清的先向用户点名条款。
- 信号色只给标注/读数/锚点/结论，绝不做图片底衬或装饰。
- 物件之间不许硬切、黑场淡入淡出、翻页；转场只由放大镜动作与滑行完成。
- 放大镜不许扫过空台面，直落物件；弱扫描件镜内不超过 1.5 屏幕像素/扫描像素。
- 照片空间不许剪切：直立主体切层，位移小到看不出填充。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——镜内负片转正
```js
function shotLens(t){
  const C={lamp:'#F7F9FB',ink:'#15171A',sig:'#FF5A1F',paper:'#D9D3C4'};
  ctx.drawImage(kit.memo('lt'+W+H,()=>kit.paper(W,H,{tone:C.lamp,seed:3,blotch:0.01,grain:0.02})),0,0);
  const px=560*U,py=380*U,pw=780*U,ph=440*U;
  ctx.fillStyle='#20242A';kit.rectPath(ctx,px,py,pw,ph);ctx.fill();
  const scale=1.35-0.35*snap(seg(t,0.3,0.7));
  const lx=lerp(240*U,px+pw*0.5,snap(seg(t,0,0.4)));
  const ly=lerp(760*U,py+ph*0.5,snap(seg(t,0,0.4)));
  kit.withClip(ctx,c=>kit.circlePath(c,lx,ly,210*U*scale),()=>{
    ctx.fillStyle=C.paper;kit.rectPath(ctx,px,py,pw,ph);ctx.fill();
    kit.textReveal(ctx,'FOUNDED 1924',px+44*U,py+160*U,seg(t,0.7,1.2),{size:64,color:C.ink,family:kit.FONT.serif});
    const dev=seg(t,0.8,1.4);
    ctx.fillStyle=C.sig;kit.circlePath(ctx,px+120*U,py+130*U,20*U*dev);ctx.fill();
  });
  ctx.lineWidth=10*U;ctx.strokeStyle='#3A3F46';ctx.beginPath();ctx.arc(lx,ly,210*U*scale,0,TAU);ctx.stroke();
  kit.subtitle(ctx,['创办人负片转正',{text:'THE FOUNDER',size:26}],{x:640*U,y:H-110*U,w:660*U,size:38,bg:'rgba(14,15,17,0.74)',color:'#F7F5EF'});
}
```
### 例 2：招牌镜头——字行点亮与读数卡
```js
function shotLedger(t){
  const C={lamp:'#F7F9FB',ink:'#15171A',sig:'#FF5A1F'};
  ctx.drawImage(kit.memo('lt2'+W+H,()=>kit.paper(W,H,{tone:C.lamp,seed:5,blotch:0.01,grain:0.02})),0,0);
  const x0=180*U,y0=200*U;
  for(let i=0;i<5;i++){
    const y=y0+i*112*U, lit=i===2?seg(t,0.3,0.7):0.14;
    ctx.fillStyle=i===2?C.ink:'rgba(28,30,34,0.18)';
    kit.rectPath(ctx,x0,y,1080*U,6*U+lit*5*U);ctx.fill();
  }
  const card=snap(seg(t,0.7,1.1));
  ctx.globalAlpha=card;
  ctx.fillStyle='rgba(14,15,17,0.9)';kit.rectPath(ctx,880*U,560*U,720*U,240*U);ctx.fill();
  ctx.fillStyle=C.sig;kit.textReveal(ctx,'ORDER 001',918*U,610*U,card,{size:76,color:C.sig,family:'Consolas'});
  ctx.fillStyle='#F7F5EF';kit.textReveal(ctx,'CAT. A-1924',918*U,712*U,card,{size:30,color:'#F7F5EF',family:kit.FONT.mono});
  ctx.globalAlpha=1;
  kit.leader(ctx,x0+320*U,y0+224*U,880*U,580*U,{len:40,color:C.sig,width:2*U});
  kit.subtitle(ctx,['账本里的第一笔订单',{text:'FIRST ENTRY',size:26}],{x:640*U,y:H-110*U,w:660*U,size:38,bg:'rgba(14,15,17,0.74)',color:'#F7F5EF'});
}
```

## 7 融合接口
- 可借出：信号色 #FF5A1F、等宽字体 Consolas、招牌动作 lens-drop、转场 lens-drop。
- 相容：半调档案（色彩克制）、卫星简报（读数语言）、雷达纪录（仪表读数）。
- 融合做法：对方 palette 带 #15171A 墨色，镜头 move 用 lens-drop 落物件；换风格相邻镜 transitions 留 cut。
- 不能混：水彩笔触、霓虹发光、漫画拟声字——物件必须像真扫描件，一加特效就假。

## 8 自检清单
- [ ] 灯台是近白微冷自发光面，光从下方来，物件比灯台暗
- [ ] 每个物件保留真实损伤，没有生成图冒充，许可已点名
- [ ] 信号色只在锚点/读数/结论，没做底衬或装饰
- [ ] 全片无棕褐、网点、做旧纸叠加
- [ ] 转场只有放大镜动作与滑行，镜头参数单调无过冲
- [ ] 放大镜直落物件、半径 ≥ 200px，镜内镜外状态不同
- [ ] 每个读数有出处，距底边 ≥ 140px，字幕板带信号边
- [ ] 24fps 一拍一，字行擦入、数字随人声落定
