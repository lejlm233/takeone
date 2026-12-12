# 上色机械（precise-mechanism）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
真机械按解剖图版上色：浅底、每个子系统一个平色、正在讲的那一件一个强调色；机器如实运转（真实齿比、真实速率、真实物理），相机把它剖开、按系统炸开、跟着力穿过它。
对照 posters/precise-mechanism.webp，像不像看这 5 条：
1. 浅米白底、细墨线勾出机械结构，每个子系统一个平色块，正讲的那件给唯一强调色（暖金）。
2. 齿轮真实啮合转动：齿数决定转速比，转向相反；连杆按曲柄真实轨迹走，不假动。
3. 相机做三件事：剖切（打开外壳露内部）、按系统炸开（分层位移）、跟随力（沿传动路径推镜）。
4. 图号行、读数、单位用等宽全大写宽字距；标题用中性黑体紧字距；平色无渐变。
5. 24fps 一拍一、相机平滑无步进、无胶片颗粒；主体占画面 2/3。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'precise-mechanism',
  palette: ['#F2EFE6', '#D9D5CB', '#2A2E38', '#E5B94A', '#7A8496'],
  type: ['Consolas', 'Arial', 'Microsoft YaHei'],
  subtitle: 'mono uppercase readout, 30px, wide tracking; grotesk title',
  moves: ['gear-mesh', 'cutaway-open', 'system-explode', 'force-follow', 'leader-label', 'rate-true'],
  signature: 'system-explode',
  transitions: ['cut', 'cutaway-open', 'force-follow'],
};
```

- gear-mesh：齿轮按齿数比转动、相邻反向，真实啮合（招牌动作之一）。
- cutaway-open：外壳剖切打开、露出内部结构。
- system-explode：按系统分层炸开、沿轴位移（招牌动作）。
- force-follow：相机沿传动/受力路径平滑推镜。
- leader-label：引线标注图号、读数、单位。
- rate-true：转速/速率按真实物理算，不凭感觉。

## 2 实现路线
路线：机械剖视上色图解。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 底：`ctx.fillStyle='#F2EFE6';ctx.fillRect(0,0,W,H)` 浅米白
- 机壳：`kit.polyPath(ctx,pts);ctx.fill()` 平色块 + 细墨线
- 齿轮：`kit.circlePath(ctx,x,y,r);ctx.stroke()` 齿按角度旋转
- 引线：`kit.leader(ctx,x1,y1,x2,y2,{color:'#2A2E38'})` 标注
- 字幕：`kit.subtitle(ctx,['传动',{text:'DRIVE',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:'#2A2E38'})`
关键算法：
1. 齿轮角 `a=t*speed`，相邻 `speed=-prev*teethPrev/teeth`，方向相反。
2. 齿廓按 `a` 旋转，`kit.polyPath` 画 N 齿。
3. 炸开位移 `off=ease.inOutCubic(seg(t,a,b))*dist*U`，各层不同 dist。
4. 相机跟随 `camX=lerp(...)` 平滑，无步进。
5. 无颗粒：不叠 kit.grain，mux grain 0。

## 3 硬常量
- 配色：浅底 #F2EFE6 · 灰件 #D9D5CB · 墨线 #2A2E38 · 暖金强调 #E5B94A · 钢灰 #7A8496（取自海报）。
- 线宽：结构墨线 2px · 引线 1px · 齿廓 2px · 读数 30px。
- 帧率与抽帧：24fps 一拍一；相机平滑无步进；无胶片颗粒。
- 字幕：图号/读数/单位等宽全大写宽字距 30px；标题中性黑体紧字距；中文 ≥ 28px。
- 构图：机械占画面 ≥ 2/3、居中；引线不压机件；字幕离底边 90px。

## 4 素材与降级
- 需要：无，纯代码；机械用多边形 + 齿轮拼。
- 替身：3D 机械 → 等距多边形 + 平色块；剖切 → 外壳分半移开；炸开 → 分层位移；力 → 相机沿路径。
- 最低可接受：浅底 + 墨线平色机械 + 真实齿轮转动 + 剖切炸开 + 引线读数。

## 5 禁用项
- 不许假动（转速必须按齿比/物理算）。
- 不许渐变/高光（每个子系统一个平色）。
- 不许相机瞬移或步进（平滑跟随）。
- 不许胶片颗粒（mux grain 0）。
- 不许强调色泛滥（只正在讲的那件用暖金）。
- 转场用剖切/跟随/cut，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——齿轮真实啮合
```js
function shotGears(t){
  const C={bg:'#F2EFE6',part:'#D9D5CB',ink:'#2A2E38',gold:'#E5B94A',steel:'#7A8496'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const gears=[[620*U,520*U,180*U,20,1],[980*U,520*U,120*U,12,-20/12]];
  for(let g=0;g<gears.length;g++){
    const cx=gears[g][0],cy=gears[g][1],r=gears[g][2],n=gears[g][3],spd=gears[g][4];
    const a=t*spd*0.12;
    ctx.fillStyle=g?C.gold:C.part;kit.circlePath(ctx,cx,cy,r);ctx.fill();
    ctx.strokeStyle=C.ink;ctx.lineWidth=2*U;kit.circlePath(ctx,cx,cy,r);ctx.stroke();
    for(let i=0;i<n;i++){
      const th=a+i*TAU/n,x=cx+Math.cos(th)*(r+14*U),y=cy+Math.sin(th)*(r+14*U);
      ctx.fillStyle=g?C.gold:C.steel;kit.circlePath(ctx,x,y,10*U);ctx.fill();
    }
    kit.circlePath(ctx,cx,cy,26*U);ctx.fillStyle=C.ink;ctx.fill();
  }
  kit.leader(ctx,620*U,340*U,480*U,200*U,{color:C.ink});
  kit.textReveal(ctx,'G1 · 20T',260*U,180*U,seg(t,0,0.3),{size:30,color:C.ink,family:'Consolas'});
  kit.subtitle(ctx,['传动',{text:'DRIVE',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——按系统炸开
```js
function shotExplode(t){
  const C={bg:'#F2EFE6',part:'#D9D5CB',ink:'#2A2E38',gold:'#E5B94A',steel:'#7A8496'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const k=ease.inOutCubic(seg(t,0.1,0.8));
  const layers=[[0,C.part,-260],[1,C.steel,0],[2,C.gold,260]];
  for(let i=0;i<layers.length;i++){
    const dy=layers[i][2]*U*k,x=W/2-180*U,y=430*U+dy;
    ctx.fillStyle=layers[i][1];kit.polyPath(ctx,[[x,y],[x+360*U,y],[x+320*U,y+140*U],[x+40*U,y+140*U]]);ctx.fill();
    ctx.strokeStyle=C.ink;ctx.lineWidth=2*U;kit.polyPath(ctx,[[x,y],[x+360*U,y],[x+320*U,y+140*U],[x+40*U,y+140*U]]);ctx.stroke();
    kit.leader(ctx,x+360*U,y+70*U,x+430*U,y+70*U,{color:C.ink});
    kit.textReveal(ctx,'SYS '+layers[i][0],x+440*U,y+60*U,seg(t,0.2+i*0.15,0.5+i*0.15),{size:28,color:C.ink,family:'Consolas'});
  }
  kit.subtitle(ctx,['拆解',{text:'EXPLODE',size:24}],{x:120*U,y:H-90*U,w:700*U,size:30,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：浅底 #F2EFE6、暖金 #E5B94A、招牌动作 system-explode、转场 cutaway-open。
- 相容：工程剖线图（线稿）、等距信息图（平色块）、说明书绘图（标注）。
- 融合做法：对方 palette 带浅底 #F2EFE6；相邻镜 transitions 用 cutaway-open 或 cut；机械镜与对方剖视镜交替。
- 不能混：霓虹、水彩、赛璐璐——平色机件遇光效/厚涂就破。

## 8 自检清单
- [ ] 浅底 + 每系统一个平色、正讲的件用唯一暖金
- [ ] 齿轮按齿比反向真实转动、连杆真实轨迹
- [ ] 剖切/炸开/跟随三种相机动作平滑无步进
- [ ] 图号读数等宽宽字距、无渐变、无颗粒
- [ ] 24fps 一拍一、机械占画面 2/3
- [ ] 转场用剖切/跟随/cut，无交叉淡化
