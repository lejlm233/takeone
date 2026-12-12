# 一位抖动（one-bit-dither）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一个 3D 世界只用两种墨：每个灰都成了锚在表面上的网点，轮廓来自深度与法线断口，印刷物带自己物理的网点，相机穿行网点永不游动。
对照 posters/one-bit-dither.webp，像不像看这 5 条：
1. 全片只有两种墨色（深 #14181C + 浅 #E8E4D6），没有中间色；所有灰阶靠两种点的疏密抖动表达。
2. 网点锚在表面上：点随物体表面走、相机移动时点跟着表面移动（页空间），绝不固定在屏幕上像滤镜游动。
3. 轮廓来自深度/法线断口：形体边缘靠点密度突变读出，不是画线；印刷物（传真/报纸/标签）带自己物理的网点。
4. 30fps 一拍一；抖动矩阵是确定性的（Bayer/有序抖动），每帧同表面同点，不闪动。
5. 主体占画面 1/2 以上居中；两色对比强、远看是灰阶近看是点；字也是点阵、压安静区。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'one-bit-dither',
  palette: ['#14181C', '#E8E4D6', '#CFCAB8'],
  type: ['Consolas', 'Courier New', 'Microsoft YaHei'],
  subtitle: 'dithered caption, 34px, two inks only, dots anchored to surface',
  moves: ['ordered-dither', 'surface-anchor', 'depth-edge', 'print-dither', 'camera-walk', 'density-gray'],
  signature: 'ordered-dither',
  transitions: ['cut', 'camera-walk', 'depth-edge'],
};
```

- ordered-dither：两色点按有序抖动矩阵铺出灰阶（招牌动作）。
- surface-anchor：点锚在物体表面、随相机移动跟着走。
- depth-edge：轮廓来自深度/法线断口的点密度突变。
- print-dither：印刷物带自己物理的网点密度。
- camera-walk：相机在两色世界里自由穿行、点不游动。
- density-gray：灰阶靠点疏密不是中间色。

## 2 实现路线
路线：线稿图解（一位抖动）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 浅底：`ctx.fillStyle='#E8E4D6';ctx.fillRect(0,0,W,H)` 浅墨铺底
- 深点：`kit.pattern(ctx,step,{color:'#14181C',r:1.3})` 有序抖动点阵
- 灰阶：`bayer[x%4][y%4]/16` 有序矩阵定阈值，暗处点密亮处点疏
- 轮廓：`kit.rectPath(ctx,x,y,w,h)` 深度断口处密度突变、不画线
- 字幕：`kit.subtitle(ctx,[…],{color:'#14181C',size:34,family:kit.FONT.mono})` 点阵字
关键算法：
1. 有序抖动矩阵 `bayer[x%4][y%4]`，`亮度<bayer?深点:浅底`。
2. 点锚定表面：点坐标用表面 UV/世界坐标，相机移动点跟着走（页空间）。
3. 灰阶密度 `density=1-亮度`，暗密亮疏，只有两色。
4. 轮廓靠深度断口：相邻面深度/法线差大处密度突变，读出边。
5. 30fps 一拍一，抖动确定性不闪。

## 3 硬常量
- 配色：深墨 #14181C · 浅墨 #E8E4D6 · 印刷物纸边 #CFCAB8（示例值，可换；画面主墨只两色，第三色仅印刷物标签）。
- 线宽：点径 2px · 抖动网格 step 6px · 字幕 34px。
- 帧率与抽帧：30fps 一拍一；抖动矩阵确定性、每帧同表面同点不闪。
- 字幕：点阵等宽 34px，两色，压安静区；印刷物标签带物理网点。
- 构图：主体占画面 ≥ 1/2 居中；点密看出灰阶；字压安静区不被点淹没。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：3D 世界 → 等距盒 + 深度分层；抖动 → 有序点阵 density；印刷物 → 局部不同 step 点阵。
- 最低可接受：两墨 + 有序抖动点阵 + 点锚表面 + 深度断口轮廓 + 点阵字。

## 5 禁用项
- 不许第三色或中间灰（只有两色）。
- 不许点固定在屏幕游动（锚表面）。
- 不许点随机闪（有序确定性）。
- 不许画轮廓线（靠密度断口）。
- 不许印刷物无自己网点。
- 转场用相机穿行/深度断口，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——两色抖动出体积
```js
function shotDither(t){
  const C={dark:'#14181C',light:'#E8E4D6'};
  ctx.fillStyle=C.light;ctx.fillRect(0,0,W,H);
  const cam=t*120*U,step=8*U;
  const bayer=[[0,8,2,10],[12,4,14,6],[3,11,1,9],[15,7,13,5]];
  for(let y=120*U;y<840*U;y+=step)for(let x=140*U;x<1780*U;x+=step){
    const nx=(x+cam)/W,ny=y/H;
    const bright=Math.min(1,Math.max(0,(nx-0.2)*1.2+(ny-0.4)*0.5));
    const th=bayer[(x/step|0)%4][(y/step|0)%4]/16;
    if(bright<th){ctx.fillStyle=C.dark;ctx.fillRect(x,y,2*U,2*U);}
  }
  const bx=lerp(300*U,1200*U,seg(t,0.2,0.9));
  ctx.strokeStyle=C.dark;ctx.lineWidth=3*U;kit.rectPath(ctx,bx,380*U,420*U,420*U);ctx.stroke();
  kit.subtitle(ctx,['一位抖动',{text:'ONE-BIT',size:26}],{x:120*U,y:H-90*U,w:800*U,size:34,bg:C.light,color:C.dark});
}
```
### 例 2：招牌镜头——相机穿行点锚表面
```js
function shotWalk(t){
  const C={dark:'#14181C',light:'#E8E4D6'};
  ctx.fillStyle=C.light;ctx.fillRect(0,0,W,H);
  const step=8*U,cam=t*220*U;
  const bayer=[[0,8,2,10],[12,4,14,6],[3,11,1,9],[15,7,13,5]];
  for(let i=0;i<6;i++){
    const bx=i*360*U-cam%360*U,h=(300+hash(i,2)*300)*U;
    for(let y=H-h;y<H;y+=step)for(let x=bx;x<bx+340*U;x+=step){
      const bright=(y-(H-h))/h;
      const th=bayer[(Math.abs(x/step|0))%4][(Math.abs(y/step|0))%4]/16;
      if(bright>th){ctx.fillStyle=C.dark;ctx.fillRect(x,y,2*U,2*U);}
    }
  }
  kit.subtitle(ctx,['穿行',{text:'WALK THROUGH',size:26}],{x:120*U,y:120*U,w:800*U,size:34,bg:C.light,color:C.dark});
}
```

## 7 融合接口
- 可借出：深墨 #14181C、等宽 Consolas、招牌动作 ordered-dither、转场 camera-walk。
- 相容：ASCII 终端（字符网格）、铜版画（刻线）、一位印刷风格。
- 融合做法：对方 palette 带 #E8E4D6；相邻镜 transitions 用 camera-walk 或 cut；抖动镜与对方点线镜交替。
- 不能混：水彩、霓虹、赛璐璐——两色抖动一遇彩就破。

## 8 自检清单
- [ ] 全片只有两色，灰阶靠点疏密
- [ ] 点锚在表面、随相机走，不固定屏幕游动
- [ ] 有序抖动确定性、每帧同点不闪
- [ ] 轮廓来自深度/法线断口密度突变，不画线
- [ ] 印刷物带自己物理网点
- [ ] 30fps 一拍一，点阵字压安静区
