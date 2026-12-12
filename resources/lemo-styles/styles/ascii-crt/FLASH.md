# ASCII / CRT 终端（ascii-crt）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
整块画面就是一台单色 CRT：标题、风景、人脸、字幕都由等宽字符网格上的真字符按墨密度拼成，镜头只有"字号"一种。
对照 posters/ascii-crt.webp，像不像看这 5 条：
1. 全片磷光一色（P3 琥珀 #FFB000 / P1 绿 #33FF66 / P4 白三选一），走暗→常→粗→反显四档亮度；最多一个柔和第二色、全片只出现一次。
2. 每个图像都是真字符网格，字格宽高比 1:2（字符瘦高），近看能认出一个个 `#@*.` 字符，不是像素点也不是矢量线。
3. 明度靠字符墨密度表达（空→点→线→块→反显），不是靠改透明度或颜色；暗部疏、亮部密。
4. 镜头变化只有"字号"：整幅推拉就是字符格变大变小，缩放连续清晰；屏幕铺满字符、整幅都是画面，无留白。
5. 扫描线 + 光束扩散描边常在，反显块只给焦点一处；字幕也是同一套字符拼的，不另起平滑字体。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'ascii-crt',
  palette: ['#0A0806', '#FFB000', '#FFD98A', '#8A5F00'],
  type: ['Consolas', 'Courier New', 'Microsoft YaHei'],
  subtitle: 'bottom ascii-rendered text in the same phosphor, 34px CN over 24px EN',
  moves: ['glyph-resolve', 'size-zoom', 'density-shade', 'inverse-flash', 'scan-roll', 'bloom-pulse'],
  signature: 'glyph-resolve',
  transitions: ['cut', 'inverse-flash', 'scan-roll'],
};
```

- glyph-resolve：图像从稀疏字符逐格Resolved成密字符，墨密度随形（招牌动作）。
- size-zoom：整幅字符格统一缩放，唯一镜头变化，连续清晰无重采样模糊。
- density-shade：明度用字符密度台阶表达，暗疏亮密，不靠透明度。
- inverse-flash：焦点处一块字符反显（底亮字暗）闪一下，全片只一次。
- scan-roll：一条扫描亮带自上而下滚过，带轻微字符抖动。
- bloom-pulse：亮字符外扩一圈磷光晕，随信号强弱脉动。

## 2 实现路线
路线：屏幕界面（字符终端）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 屏底：`ctx.fillStyle='#0A0806';ctx.fillRect(0,0,W,H)` 近黑屏
- 字符网格：`for` 双循环按 `cw=18*U,ch=36*U` 布格，1:2 瘦高
- 墨密度：`hash(c*31+r*7,seed)` 定亮暗，映射字符 `glyph=' .:-=+*#%@'`
- 扫描线：`kit.scanlines(ctx,W,H,{gap:6*U,alpha:0.16,color:'#000000'})`
- 字幕：同一等宽字体 `kit.subtitle(ctx,[…],{family:'Consolas',color:'#FFB000'})`
关键算法：
1. 预渲染字符图集：`kit.memo('glyphs',()=>...)` 画一遍各字符，之后 `drawImage` 缩放，推拉才连续清晰。
2. 亮度→字符：把每格目标亮度 `L` 映射 `glyph[floor(L*len)]`，密度表达明度。
3. 反显：焦点矩形内 `ctx.fillStyle=磷光色` 填底、字用屏底色，只闪一次。
4. 推拉只改 `cw/ch`，字符数随之增减，`size-zoom` 全片唯一镜头语言。
5. 磷光晕：亮字符 `kit.glowDot` 或轻描边扩一圈，随 `pulse(t,...)` 脉动。

## 3 硬常量
- 配色：屏底 #0A0806 · 磷光琥珀 #FFB000 · 高光 #FFD98A · 暗琥珀 #8A5F00（取自 posters，P3 档；换 P1/P4 整族换）。
- 线宽：字符字重 700 · 字格 18×36px（1:2）· 扫描线间隙 6px · 反显块边框 2px。
- 帧率与抽帧：24fps 连续；字符显影按 `seg` 逐格推进，推拉连续不抽帧；噪点每帧变（确定性 hash）。
- 字幕：底部字符拼字，等宽 Consolas，34px 中文上、24px 英文下，同磷光色，停留 ≥ max(1.8s,台词+0.6s)。
- 构图：字符铺满整屏、四边出血无留白；焦点反显块占画面 ≤ 1/6；标题区在上 1/3、字号 ≥ 60px。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：真实影像 → 先画到离屏低分辨率画布，按每格平均亮度采样成字符网格；人脸/风景都是字符密度图。
- 最低可接受：单色磷光屏 + 1:2 字符网格 + 密度明暗 + 扫描线 + 一处反显焦点。

## 5 禁用项
- 不许两种以上颜色超过一处第二次（第二色全片只用一次）。
- 不许字符变成像素方块或矢量平滑线，必须是可认的真字符。
- 不许靠透明度/渐变表达明度，明度只走字符密度台阶。
- 不许镜头推拉之外的新运镜（无旋转、无平移跟拍），镜头只有字号。
- 不许字幕用平滑字体另起一套，必须同一套字符拼出。
- 不许反显块出现两次以上，不许整屏反显。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——字符按密度显影
```js
function shotChars(t){
  const C={bg:'#0A0806',p:'#FFB000',dim:'#8A5F00'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const cw=18*U,ch=36*U,glyph=' .:-=+*#%@';
  const k=snap(seg(t,0.2,1.2));
  ctx.fillStyle=C.p;ctx.font='700 '+Math.round(26*U)+'px Consolas';
  for(let r=0;r<14;r++)for(let c=0;c<38;c++){
    const on=hash(c*31+r*7,3)<k;
    if(on){const s=glyph[Math.floor(hash(c+r*13,9)*glyph.length)];ctx.fillText(s,c*cw+40*U,r*ch+90*U);}
  }
  ctx.fillStyle=C.dim;ctx.fillText('SIGNAL',60*U,60*U);
  kit.subtitle(ctx,['字符显影',{text:'CHARACTER RESOLVE',size:24}],{x:560*U,y:H-100*U,w:800*U,size:34,bg:C.bg,color:C.p,family:'Consolas'});
}
```
### 例 2：招牌镜头——推字号与一次反显
```js
function shotZoom(t){
  const C={bg:'#0A0806',p:'#FFB000'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const z=lerp(1,3.2,seg(t,0.2,1.4));
  ctx.save();ctx.translate(W/2,H/2);ctx.scale(z,z);
  ctx.fillStyle=C.p;ctx.font='700 40px Consolas';ctx.fillText('CRT',-60,0);
  ctx.restore();
  if(seg(t,1.4,1.45)>0&&t<1.6){ctx.fillStyle=C.p;ctx.fillRect(W/2-90*U,H/2-60*U,180*U,120*U);}
  kit.scanlines(ctx,W,H,{gap:6*U,alpha:0.16,color:'#000000'});
  kit.subtitle(ctx,['镜头只有字号',{text:'SIZE IS THE ONLY SHOT',size:24}],{x:560*U,y:H-100*U,w:800*U,size:34,bg:C.bg,color:C.p,family:'Consolas'});
}
```

## 7 融合接口
- 可借出：磷光琥珀 #FFB000、等宽字体 Consolas、招牌动作 glyph-resolve、转场 inverse-flash。
- 相容：一位抖动（两色印刷）、科幻全息（仪表读数）、CRT 类屏幕界面。
- 融合做法：对方 palette 带 #FFB000；相邻镜 transitions 用 inverse-flash 或 cut；字符镜头与对方图形镜头交替。
- 不能混：矢量平涂、水彩、写实照片——整幅必须是字符，混一帧平滑图就破。

## 8 自检清单
- [ ] 全片单磷光色，第二色只出现一次，四档亮度
- [ ] 每格是真字符、字格 1:2 瘦高，无像素块无矢量线
- [ ] 明度靠字符密度，无透明度渐变，暗疏亮密
- [ ] 镜头只有字号推拉，无旋转平移，缩放连续清晰
- [ ] 扫描线常在，反显焦点全片一次、≤ 画面 1/6
- [ ] 字幕同套字符拼出，底部居中，停留够读
