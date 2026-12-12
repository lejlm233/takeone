# 后室 / 新怪谈（backrooms）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一段 1990 年代家用摄像机的一镜到底：空无一人的重复室内、嗡鸣的荧光灯、墙上的规章，和最坏时机失灵的机器。
对照 posters/backrooms.webp，像不像看这 5 条：
1. 一个病态主色取自建材（办公墙纸 #D5BD66 / 泳池瓷砖 #9FC7C0 / 学校走廊 #B9C49A 三组选一），配同族深色收边与斑驳地面。
2. 室内是重复的格：成排相同灯板、相同墙段沿透视递减，一眼望不到头；镜头贴地低角度、连续手持质感，不做抽帧。
3. 荧光灯板近白略偏暖，会不规则频闪；墙面斑驳、地毯脏污，噪点与偏色常挂在画面上。
4. 规章/告示就是画面本身：1080p 下可读、无遮挡停留 ≥ 3~4s，近景镜头与纸面平行（俯拍竖纸会切成假斜体）。
5. 全片一镜到底感：靠平移 + 极缓推进，机器在最坏时机坏掉；SDH 用方括号 `[LIGHTS FLICKER]`、`[TAPE NOISE]`，广播 `[PA]`。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'backrooms',
  palette: ['#D5BD66', '#4D3D26', '#8C763C', '#E8E2C8'],
  type: ['Arial', 'Consolas', 'Microsoft YaHei'],
  subtitle: 'camera-roll captions, bracketed SDH, 34px, same tape font',
  moves: ['corridor-glide', 'lamp-flicker', 'sign-hold', 'machine-fail', 'tape-noise', 'slow-push'],
  signature: 'corridor-glide',
  transitions: ['cut', 'slow-push', 'lamp-flicker'],
};
```

- corridor-glide：镜头贴地沿重复走廊平移，格与灯板沿透视递减（招牌动作）。
- lamp-flicker：荧光灯不规则频闪，用 hash 定闪帧，整屏亮度跟着掉。
- sign-hold：规章/告示镜头停住 ≥ 3s 可读，镜头与纸面平行。
- machine-fail：机器在最坏时机失灵，灯灭 + 一声停，画面来不及反应。
- tape-noise：磁带噪点 30fps 生成，颗粒 + 偏色常挂画面。
- slow-push：极缓推进，速度低到几乎察觉，只在一镜末尾加速。

## 2 实现路线
路线：实拍替身（家用摄像机）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 墙地：`ctx.fillStyle='#4D3D26';ctx.fillRect(0,0,W,H)` 收边打底
- 走廊格：`for(i)` 按透视 `x=i*180*U-off` 画墙段与灯板，间距递减
- 灯板：`ctx.fillStyle='#E8E2C8';kit.rectPath(ctx,x+40*U,90*U,100*U,26*U);ctx.fill()` 近白偏暖
- 频闪：`const flick=0.82+0.18*hash(Math.floor(t*30),2)` 不规则闪帧，`kit.grain(ctx,0,0,W,H,{amount:0.12,seed:7})` 磁带噪点常挂
- 噪点：`kit.grain(ctx,0,0,W,H,{amount:0.12,seed:7})` 30fps 每帧变
关键算法：
1. 走廊格用透视递缩：`off=(t*160*U)%180*U` 平移，格宽随深度缩小。
2. 频闪用 `hash(Math.floor(t*30),seed)` 定每帧亮度，不规则而非周期。
3. 规章可读：近景镜头与纸面平行，字 ≥ 34px，停留 ≥ 3s 不动。
4. 机器失灵在时间点 `tf` 突然 `lamp` 归零 + 音乐骤停，画面留一帧黑。
5. 全片连续手持，相机每帧平滑、不抽帧；噪点按 30fps 独立步进。

## 3 硬常量
- 配色：墙纸 #D5BD66 · 收边 #4D3D26 · 地毯 #8C763C · 灯板 #E8E2C8（办公组示例值，换组整族换）。
- 线宽：墙缝 10px · 规章边框 4px · 字幕无框、方括号 SDH。
- 帧率与抽帧：相机连续平滑不抽帧；磁带噪点按 30fps 生成；灯闪每帧 hash 判定。
- 字幕：摄像机字幕机字体、34px，广播 `[PA]`、SDH 方括号、操作者斜体；停留 ≥ max(1.8s,台词+0.6s)。
- 构图：走廊格占满整屏、纵深到消失点；灯板成排在画面上 1/3；规章近景占画面 ≥ 1/2 且居中可读；底部 100px 留字幕。

## 4 素材与降级
- 需要：无，纯代码（真实影像是默认前提时改用 import_media 导入，用户自行提供）。
- 替身：空房间 → 重复墙段 + 递减灯板的透视格；告示 → 矩形纸 + 逐行 fillText；机器失灵 → 灯灭 + 频闪停。
- 最低可接受：病态主色走廊 + 成排频闪灯 + 可读规章 + 磁带噪点 + 方括号字幕。

## 5 禁用项
- 不许出现人物、怪物、jump scare，空无一人是核心。
- 不许抽帧式相机（会读成抖动），必须连续手持。
- 不许给规章加平滑字幕板，规章就是画面、停留够读。
- 不许第二主色 competing，整场一族建材色 + 近白灯。
- 不许夜视绿或蓝色夜景（夜 = 少点灯，不加蓝）。
- 转场只有缓推与灯闪遮黑，不用花哨擦除与翻页。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——走廊贴地滑行与灯闪
```js
function shotHall(t){
  const C={wall:'#D5BD66',trim:'#4D3D26',floor:'#8C763C',lamp:'#E8E2C8'};
  ctx.fillStyle=C.trim;ctx.fillRect(0,0,W,H);
  ctx.fillStyle=C.wall;ctx.fillRect(0,0,W,620*U);
  ctx.fillStyle=C.floor;ctx.fillRect(0,620*U,W,460*U);
  const off=(t*160*U)%180*U;
  for(let i=-1;i<12;i++){
    const x=i*180*U-off;
    ctx.fillStyle=C.trim;ctx.fillRect(x,0,10*U,620*U);
    ctx.fillStyle=C.lamp;ctx.fillRect(x+40*U,90*U,100*U,26*U);
  }
  const flick=0.82+0.18*hash(Math.floor(t*30),2);
  ctx.fillStyle='rgba(0,0,0,'+((1-flick)*0.5)+')';ctx.fillRect(0,0,W,H);
  kit.grain(ctx,0,0,W,H,{amount:0.12,seed:7});
  kit.subtitle(ctx,['[TAPE NOISE]',{text:'NO ONE HERE',size:24}],{x:620*U,y:H-100*U,w:700*U,size:34,bg:'rgba(12,10,8,0.8)',color:'#F3EEE4',family:'Consolas'});
}
```
### 例 2：招牌镜头——规章可读与机器失灵
```js
function shotSign(t){
  const C={wall:'#D5BD66',ink:'#3A3020',lamp:'#E8E2C8'};
  ctx.fillStyle=C.wall;ctx.fillRect(0,0,W,H);
  const k=0.4+0.6*snap(seg(t,0.2,0.9));
  ctx.save();ctx.translate(960*U,540*U);ctx.scale(k,k);ctx.translate(-960*U,-540*U);
  ctx.fillStyle=C.lamp;kit.rectPath(ctx,520*U,220*U,880*U,520*U);ctx.fill();
  ctx.lineWidth=4*U;ctx.strokeStyle=C.ink;kit.rectPath(ctx,520*U,220*U,880*U,520*U);ctx.stroke();
  for(let i=0;i<5;i++)kit.textReveal(ctx,'RULE '+(i+1),580*U,300*U+i*80*U,seg(t,0.5+i*0.15,0.8+i*0.15),{size:40,color:C.ink,family:kit.FONT.sans});
  ctx.restore();
  if(t>2.4){ctx.fillStyle='rgba(0,0,0,0.86)';ctx.fillRect(0,0,W,H);}
  kit.grain(ctx,0,0,W,H,{amount:0.1,seed:11});
  kit.subtitle(ctx,['[LIGHTS FLICKER]',{text:'MACHINE STOPS',size:24}],{x:560*U,y:H-100*U,w:820*U,size:34,bg:'rgba(12,10,8,0.8)',color:'#F3EEE4',family:'Consolas'});
}
```

## 7 融合接口
- 可借出：墙纸黄 #D5BD66、等宽字体 Consolas、招牌动作 corridor-glide、转场 slow-push。
- 相容：监控画面（security-xray 的机器嗓音）、雷达纪录（仪表）、实时倒计时（同步感）。
- 融合做法：对方 palette 带 #4D3D26 收边；相邻镜 transitions 用 slow-push 或 cut；规章镜头与对方字幕镜头交替。
- 不能混：赛璐璐动画、波普网点、霓虹——写实空镜一遇风格化图形就破。

## 8 自检清单
- [ ] 单一病态主色取自建材，配同族深色收边
- [ ] 室内是重复格、成排灯板沿透视递减，镜头贴地
- [ ] 荧光灯不规则频闪，噪点偏色常挂画面
- [ ] 规章可读、停留 ≥ 3s、镜头与纸面平行
- [ ] 相机连续不抽帧，噪点 30fps 独立步进
- [ ] 空无一人、无 jump scare，机器在最坏时机失灵
- [ ] 字幕方括号 SDH，底部无遮挡
