# 科幻全息界面（hologram-hud）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一个物体被扫描成发光线框，目标框依次锁定它的零件，每个零件在本地炸开、拉出引线、数字从乱码滚成真值。
对照 posters/hologram-hud.webp，像不像看这 5 条：
1. 一个冷色相（薄荷 #4FE0C0 / 紫 / 冰蓝选一）+ 一个暖强调色（橙 #FF9B54），两者都是参数；冷色给线、HUD、填充，暖色只花在已成真的数值上。
2. 物体是发光线框：目标框依次锁定零件，锁到哪一框哪一框亮；白色是"热"，近白边 + 单帧闪标出正在活动。
3. 零件在本地炸开 + 引线 + 读数；数字从乱码滚成真值的那一帧才转暖强调色，别处一律冷色。
4. 24fps 一拍一；只有字形乱码每帧步进；数字必须等宽、小数点画成小方块。
5. 物体线框占画面 1/2 以上、居中；HUD 读数贴零件引线；标题 Rajdhani 式全大写 Light 宽字距大数字；部件可保留自己色（仅品牌标记例外）。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'hologram-hud',
  palette: ['#0A1018', '#4FE0C0', '#FF9B54', '#F2F7F6', '#2A4A46'],
  type: ['Arial Narrow', 'Consolas', 'Microsoft YaHei'],
  subtitle: 'all-caps HUD caption, 30px, cool color; true value turns warm',
  moves: ['scan-wireframe', 'target-lock', 'part-explode', 'leader-readout', 'scramble-roll', 'hot-flash'],
  signature: 'target-lock',
  transitions: ['cut', 'hot-flash', 'target-lock'],
};
```

- scan-wireframe：物体被扫描成发光线框（招牌动作之一）。
- target-lock：目标框依次锁定零件，锁到才亮（招牌动作）。
- part-explode：零件在本地炸开、带引线。
- leader-readout：引线拉到读数，数字从乱码滚成真值。
- scramble-roll：字形乱码每帧步进，落定时变真值转暖色。
- hot-flash：近白边 + 单帧闪标出"正在活动"。

## 2 实现路线
路线：数据发光（全息 HUD）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 底：`ctx.fillStyle='#0A1018';ctx.fillRect(0,0,W,H)` 近黑偏冷
- 线框：`kit.glowStroke(ctx,c=>kit.polyPath(c,pts),{color:'#4FE0C0',width:3,blur:14})`
- 目标框：`kit.rectPath(ctx,x,y,w,h)` 锁定框 + `hot-flash` 近白边
- 引线：`kit.leader(ctx,ax,ay,ex,ey,{color:'#4FE0C0',width:2})`
- 读数：`kit.textReveal(ctx,val,x,y,k,{family:kit.FONT.mono,color:真值?'#FF9B54':'#4FE0C0'})`
关键算法：
1. 冷/暖分工：一切线/框/填充冷色 #4FE0C0；只有真值数字那一帧暖色 #FF9B54。
2. 目标框依次锁 `lock=seg(t,i*0.2,i*0.2+0.15)`，锁到加近白边 + 单帧闪。
3. 乱码滚真值：落定前每帧随机字符（hash 定确定性），落定帧显示真值并转暖色。
4. 零件炸开 `lerp` 位移 + leader 引线到读数。
5. 24fps 连续，只有乱码每帧步进；数字等宽 + 小数点方块。

## 3 硬常量
- 配色：底 #0A1018 · 冷色 #4FE0C0 · 暖强调 #FF9B54 · 热白 #F2F7F6 · 深冷 #2A4A46（取自海报）。
- 线宽：线框 3px + blur 14px · 目标框 3px · 引线 2px · 大数字 90px。
- 帧率与抽帧：24fps 一拍一；只有字形乱码每帧步进；目标框锁定瞬时。
- 字幕：全大写 HUD 30px、大数字 Light 宽字距、等宽微数据；真值转暖色。
- 构图：线框物体占画面 ≥ 1/2、居中；目标框贴零件；读数沿引线落四周；底 90px 留数据行。

## 4 素材与降级
- 需要：无，纯代码（真实物体可由用户导入当底再叠 HUD）。
- 替身：扫描线框 → glowStroke 多边形；目标框 → rectPath + 白边闪；乱码 → hash 定字符；引线读数 → leader + textReveal。
- 最低可接受：近黑冷底 + 发光线框物体 + 依次锁定框 + 乱码滚真值转暖色 + 引线读数。

## 5 禁用项
- 不许暖色用在非真值处（只给已成真的数值）。
- 不许目标框一起亮（依次锁定）。
- 不许乱码落定后还滚（落定帧锁真值）。
- 不许数字非等宽、小数点非方块。
- 不许相机/线框抽帧（24fps 连续）。
- 转场用热闪/锁定，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——扫描线框与目标框依次锁定
```js
function shotScan(t){
  const C={bg:'#0A1018',cool:'#4FE0C0',hot:'#F2F7F6'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const obj=[[620*U,320*U],[1300*U,320*U],[1300*U,760*U],[620*U,760*U]];
  kit.glowStroke(ctx,c=>kit.polyPath(c,obj),{color:C.cool,width:3*U,blur:14*U,passes:2});
  for(let i=0;i<3;i++){
    const lock=seg(t,i*0.25,i*0.25+0.15),x=(660+i*220)*U,y=380*U;
    if(lock<=0)continue;
    ctx.strokeStyle=C.cool;ctx.lineWidth=3*U;kit.rectPath(ctx,x,y,180*U,180*U);ctx.stroke();
    if(lock<0.3){ctx.strokeStyle=C.hot;ctx.lineWidth=5*U;kit.rectPath(ctx,x,y,180*U,180*U);ctx.stroke();}
    kit.textReveal(ctx,'P'+(i+1),x,y-16*U,lock,{size:30,color:C.cool,family:kit.FONT.mono});
  }
  kit.subtitle(ctx,['目标锁定',{text:'TARGET LOCK',size:24}],{x:100*U,y:H-90*U,w:900*U,size:30,bg:'rgba(10,16,24,0.7)',color:C.cool});
}
```
### 例 2：招牌镜头——乱码滚成真值转暖色
```js
function shotReadout(t){
  const C={bg:'#0A1018',cool:'#4FE0C0',warm:'#FF9B54'};
  ctx.fillStyle=C.bg;ctx.fillRect(0,0,W,H);
  const parts=[[700*U,420*U],[1300*U,620*U]];
  for(let i=0;i<2;i++){
    const p=parts[i],ex=p[0]+(i?260:-260)*U,ey=p[1]-180*U;
    kit.leader(ctx,p[0],p[1],ex,ey,{color:C.cool,width:2*U});
    const landed=seg(t,0.6+i*0.2,0.65+i*0.2)>=1;
    let val='247';
    if(!landed){const f=Math.floor(t*20);val=[0,1,2,3].map(j=>'0123456789ABC'[(hash(f*4+j,i)*13)|0]).join('');}
    kit.textReveal(ctx,val,ex,ey-20*U,seg(t,0.2,0.5),{size:80,color:landed?C.warm:C.cool,family:kit.FONT.mono});
  }
  kit.subtitle(ctx,['数值成真',{text:'VALUE LOCKED',size:24}],{x:100*U,y:H-90*U,w:900*U,size:30,bg:'rgba(10,16,24,0.7)',color:C.cool});
}
```

## 7 融合接口
- 可借出：冷色 #4FE0C0、等宽字体 Consolas、招牌动作 target-lock、转场 hot-flash。
- 相容：雷达扫描（仪表）、玻璃产品（发光轮廓）、卫星简报（测量线）。
- 融合做法：对方 palette 带 #0A1018；相邻镜 transitions 用 hot-flash 或 cut；HUD 镜与对方仪表镜交替。
- 不能混：水彩、赛璐璐、粉笔——发光线框一遇软质感就破。

## 8 自检清单
- [ ] 一冷一暖参数色，暖色只给已成真数值那一帧
- [ ] 目标框依次锁定，锁到加近白边 + 单帧闪
- [ ] 乱码每帧步进、落定帧锁真值转暖色
- [ ] 数字等宽、小数点方块，24fps 连续
- [ ] 零件炸开 + 引线读数，线框占 1/2 以上
- [ ] 白是"热"标活动，转场用热闪/锁定
