# 剖面流水线图解（assembly-line-diagram）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
把身体、机器或建筑像玩偶屋一样剖开，每层每间是一个工位；货物沿彩色管道走完整条流水线，颜色就是图例。
对照 posters/assembly-line-diagram.webp，像不像看这 5 条：
1. 永远是平面正立面：相机只平移升降推拉，绝不转成等距或透视。
2. 主体是深色剖开剪影（剖面底 #24345A），内部是楼层房间；房间与外墙之间留 ≥ 30px 暗底，墙厚约 56px。
3. 三到四个专色（机体 #EE9F87、朱红 #E04A2F、赭 #F3B23A、青 #2E8D87）全片固定含义，每种在暗底和浅墙上都分得开。
4. 印刷感：每块色版按自己方向偏移 1~1.6px 套印误差；平影是同形纯色偏移（铭牌 5~6px、大形 14~18px），无软影模糊。
5. 字幕是工票：米色票 + 墨框 + 左侧站号票根，中文 34px 上、英文 28px 下，固定左下；标题是画面里的铭牌不居中。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'assembly-line-diagram',
  palette: ['#F2ECE0', '#1D2030', '#24345A', '#E04A2F', '#2E8D87'],
  type: ['Arial Black', 'Arial', 'Microsoft YaHei'],
  subtitle: 'left, 34px CN over 28px EN, 米色工票 + 墨框 + 站号票根',
  moves: ['belt-run', 'station-fire', 'color-sort', 'sign-drop', 'wall-wipe', 'final-pull'],
  signature: 'station-fire',
  transitions: ['cut', 'wall-wipe', 'match-cut'],
};
```

- belt-run：传送带永不停，货物匀速走、进站减速，相机跟货物横移（招牌底层动作）。
- station-fire：到站那拍机器启动、工人做两帧动作、站号圆从描边填成赭色并 0.9→1 弹一下。
- color-sort：一团东西被机器分成三股，各落进一个专色管道，图例牌从上方落下弹一次。
- sign-drop：铭牌沿链条落下弹一次，第二语言牌晚半拍摆入。
- wall-wipe：楼板擦过画框完成层间转场，全程在画内。
- final-pull：大拉远点亮整条线，所有专色同时可读。

## 2 实现路线
路线：扁平角色（剖面流水线）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 底纸：`ctx.fillStyle='#F2ECE0'; ctx.fillRect(0,0,W,H)`
- 剖面剪影：`kit.roundRectPath(ctx,x,y,w,h,8*U)` 深色填充 + 墙线，房间之间留暗底
- 管道：`ctx.strokeStyle=色; ctx.lineWidth=24*U; ctx.lineCap='round'` + 左上偏移 0.2×宽的高光条
- 平影：`kit.flatShadow(ctx,pathFn,{dx:8*U,dy:10*U,alpha:0.18})`——同形纯色
- 铭牌：`kit.roundRectPath(ctx,x,y,w,h,3*U)` 米色 + 2.6px 墨框 + 平影
- 工票字幕：`kit.subtitle(ctx,[…],{x,y,w,bg:'#FBF7EE',color:'#1D2030',bar:'#E04A2F'})`
关键算法：
1. 每帧正立面：所有物体只在 x/y 平移，不出现旋转矩阵或 z 深度。
2. 套印误差：每块色版 fill 前 `ctx.translate(±1.3*U,±1.3*U)` 再绘，墨/纸/墙不动。
3. 线宽随相机：拉远 z<1 时 `lineWidth = base*Math.pow(z,0.6)`，低于尺度就不画小工人和铭牌小字。
4. 到站判定：`on = snap(seg(t,tStation,tStation+0.15))` 同时驱动机器、工人动作、站号圆填充。
5. 管道高光条蒙在管内：`kit.withClip(ctx,pipePath,()=>ctx.fillRect(x−6*U,y−6*U,w,4*U))`。

## 3 硬常量
- 配色：纸 #F2ECE0 · 墨 #1D2030 · 剖面底 #24345A · 朱红 #E04A2F · 青 #2E8D87 · 赭 #F3B23A（取自海报）。
- 线宽：墨边 2.6px · 管道 24px（高光 0.2×宽）· 铭牌平影 5~6px · 大形平影 14~18px · 套印误差 1~1.6px。
- 帧率与抽帧：24fps；传送带匀速，到站减速 0.9→1 过冲弹一下。
- 字幕：左下米色工票 + 墨框 + 站号票根，中文 34px 上、英文 28px 下，各一行不折行；标题占左侧时改右下。
- 构图：墙厚 ≈ 56px、房间与外墙留 ≥ 30px 暗底；一帧文字 ≤ 7 块、引线 ≤ 1 条；专色 ≤ 4 种。
- 停留：到站面板停 ≥ 1.8s，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：玩偶屋剖面 → 深色剪影 + 房间矩形 + 墙线；彩色管道 → 圆头粗线 + 高光条；小工人 → 圆头 + 两笔肢体无五官；铭牌 → 米色圆角矩形 + 墨框 + 平影。
- 最低可接受：深色剖面 + 四专色管道 + 匀速传送带 + 到站点亮 + 工票字幕 + 纯色平影。

## 5 禁用项
- 不许等距、透视、斜二测；不许手、不许白板边画边讲感。
- 不许 3D 零件炸开；不许白线蓝图或居中标题页/页眉页脚。
- 不许渐变、软影、模糊影（甩镜运动模糊除外）；不许做旧纸、破边、黄渍。
- 不许给机器画卡通脸；幽默来自隐喻被字面执行。
- 专色不许中途改含义；一帧文字 ≤ 7 块；工人无五官、脚踩地面线不滑步。
- 转场只在画内（穿形/楼板擦过/同物匹配切/跟色/管道甩），不许翻页、淡白、白闪。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——跟一车货从进料口到第一站
```js
function shotBelt(t) {
  const C={paper:'#F2ECE0',ink:'#1D2030',cut:'#24345A',wall:'#FBF7EE',red:'#E04A2F',teal:'#2E8D87',ochre:'#F3B23A'};
  ctx.fillStyle=C.paper; ctx.fillRect(0,0,W,H);
  kit.roundRectPath(ctx,120*U,220*U,1680*U,620*U,10*U); ctx.fillStyle=C.cut; ctx.fill();
  for(let i=0;i<3;i++){kit.rectPath(ctx,(180+i*540)*U,300*U,440*U,440*U);ctx.fillStyle=C.wall;ctx.fill();}
  ctx.fillStyle=C.ink;ctx.fillRect(120*U,560*U,1680*U,10*U);
  const x=200*U+snap(seg(t,0.2,2.0))*1000*U, y=520*U;
  ctx.fillStyle=C.red; kit.roundRectPath(ctx,x,y,90*U,60*U,8*U); ctx.fill();
  ctx.strokeStyle=C.ink; ctx.lineWidth=2.6*U; ctx.stroke();
  const on=snap(seg(t,1.6,1.9));
  kit.circlePath(ctx,720*U,340*U,26*U); ctx.fillStyle=on>0.5?C.ochre:'transparent'; ctx.fill(); ctx.lineWidth=3*U; ctx.strokeStyle=C.ink; ctx.stroke();
  kit.circlePath(ctx,720*U,340*U,10*U); ctx.fillStyle=C.ink; ctx.fill();
  ctx.fillStyle=C.teal; kit.flatShadow(ctx,c=>kit.roundRectPath(c,470*U,250*U,300*U,54*U,3*U),{dx:6*U,dy:8*U,alpha:0.18});
  kit.roundRectPath(ctx,470*U,250*U,300*U,54*U,3*U); ctx.fillStyle=C.wall; ctx.fill(); ctx.lineWidth=2.6*U; ctx.strokeStyle=C.ink; ctx.stroke();
  kit.textReveal(ctx,'03 PRESS | 压榨',490*U,288*U,snap(seg(t,0.3,1.0)),{size:34,color:C.ink,family:kit.FONT.display});
  kit.textReveal(ctx,'一杯咖啡的能量',150*U,130*U,snap(seg(t,0.1,0.8)),{size:56,color:C.ink,family:kit.FONT.display});
  kit.subtitle(ctx,['工票 · 当前工位 03',{text:'TICKET · STATION 03',size:28}],{x:150*U,y:H-110*U,w:800*U,size:34,bg:C.wall,color:C.ink,bar:C.red});
}
```
### 例 2：招牌镜头——一团东西被分成三条颜色
```js
function shotSort(t) {
  const C={paper:'#F2ECE0',ink:'#1D2030',cut:'#24345A',red:'#E04A2F',teal:'#2E8D87',ochre:'#F3B23A'};
  ctx.fillStyle=C.paper; ctx.fillRect(0,0,W,H);
  kit.roundRectPath(ctx,120*U,220*U,1680*U,620*U,10*U); ctx.fillStyle=C.cut; ctx.fill();
  const k=snap(seg(t,0.6,1.4));
  ctx.fillStyle='#9C8E7A'; kit.circlePath(ctx,420*U,520*U,64*U*(1-0.4*k)); ctx.fill();
  const cols=[C.ochre,C.red,C.teal], names=['GLASS 玻璃','PRESS 压榨','WATER 水'];
  for(let i=0;i<3;i++){
    const ex=(880+i*360)*U, ey=(760-i*80)*U, kk=snap(seg(t,0.8+i*0.2,1.6+i*0.2));
    ctx.strokeStyle=cols[i]; ctx.lineWidth=24*U; ctx.lineCap='round';
    ctx.beginPath(); ctx.moveTo(460*U,540*U); ctx.lineTo((620+i*130)*U,540*U); ctx.lineTo(ex,ey); ctx.stroke();
    const bx=ex-120*U, by=240*U, d=ease.outCubic(kk);
    ctx.save();ctx.translate(bx,by-120*U*(1-d));
    kit.roundRectPath(ctx,0,0,240*U,54*U,3*U);ctx.fillStyle=C.paper;ctx.fill();ctx.lineWidth=2.6*U;ctx.strokeStyle=C.ink;ctx.stroke();
    kit.textReveal(ctx,names[i],10*U,38*U,kk,{size:30,color:C.ink,family:kit.FONT.display});ctx.restore();
  }
  kit.textReveal(ctx,'挡住困意分子',150*U,130*U,snap(seg(t,0.2,0.9)),{size:56,color:C.ink,family:kit.FONT.display});
  kit.subtitle(ctx,['分拣 · 三种产物',{text:'SORT · THREE OUTPUTS',size:28}],{x:150*U,y:H-110*U,w:800*U,size:34,bg:C.wall,color:C.ink,bar:C.teal});
}
```

## 7 融合接口
- 可借出：纸 #F2ECE0、朱红 #E04A2F、字体 Arial Black；动作 station-fire；转场 cut / wall-wipe
- 相容：地铁线路图（transit-map）、剖线硬核图解（hardcore-info）、等距信息图（iso-infographic）——本风格出剖面流水线，对方出线路或等距总览
- 融合做法：对方 palette 带上 `#F2ECE0` 或 `#E04A2F`；相邻两镜 transitions 都留 cut，层间用 wall-wipe
- 不能混：蓝图白线、等距立体、数据图表、实拍产品——平正立面剖面一破就不像

## 8 自检清单
- [ ] 每镜是平面正立面，没有透视/等距
- [ ] 剖面外轮廓读得出，房间与外墙留 ≥ 30px 暗底
- [ ] 专色 ≤ 4 且全片一色一义，在暗底浅墙都分得开
- [ ] 色版有 1~1.6px 套印误差，无做旧破边
- [ ] 阴影是同形纯色平影，无软影模糊
- [ ] 拉远时线宽变细、细节层级下降，没成灰网
- [ ] 一帧文字 ≤ 7 块、引线 ≤ 1 条，标题是画面里的铭牌/龙门牌不在页边居中
- [ ] 字幕是可读工票，位置固定，主体不压那个角
- [ ] 工位在货物到达那拍才启动，站号圆同时填充
- [ ] 转场在画内发生，无翻页淡白
