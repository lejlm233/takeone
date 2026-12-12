# 丝印旅行海报（silkscreen-poster）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
夜色旅行海报正在被逐版刮印：平色、阶梯、套印偏移，没有渐变和线稿。
对照 posters/silkscreen-poster.webp，像不像看这 5 条：
1. 深蓝平墨占画面 70% 以上；天空只用 4 到 6 级阶梯色带，找不到一处渐变。
2. 主体剪影横跨画宽 60% 以上，贴下缘或冲出右边；标题压在上缘，高度至少 18% 画幅短边。
3. 每版只填一个不透明色，层间偏 1 到 3px，挖空边留裸纸月牙；油墨左上亮、右下暗。
4. 底部信息带占画高约 18%，名称、编号、一行数据最后印；纸纤维和针孔只在油墨上可见。
5. 金黄强调色只给太阳、路线或编号；刮板毛边与墨珠线性横刮，全片没有淡入淡出。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'silkscreen-poster',
  palette: ['#F2EAD4', '#0C1323', '#161D46', '#27345C', '#ECBA48', '#E9E1C7'],
  type: ['Arial Black', 'Microsoft YaHei', 'Arial'],
  subtitle: 'bottom-left, 42px CN + 28px EN, 深底信息带, 不折行',
  moves: ['band-print', 'squeegee-sweep', 'screen-lift', 'plate-swap', 'info-stamp'],
  signature: 'squeegee-sweep',
  transitions: ['cut', 'wipe', 'plate-swap'],
};
```

- band-print：天空和雾用 4 到 6 级平色带，条纹逐细，下一色硬接。
- squeegee-sweep：毛边刮板带墨珠线性横过，露出的新墨立刻是完整平色。
- screen-lift：丝网在 0.4s 内抬起，画面纵向压扁、环形影子变大。
- plate-swap：宽刮板斜穿 0.35s，刀两侧几何完全相同，只有油墨颜色变。
- info-stamp：信息带最后从左到右印出，名称、编号、数据一次落齐。

## 2 实现路线
路线：印刷材质。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 纸底：`kit.memo('silk'+W+H,()=>kit.paper(W,H,{tone:'#F2EAD4',seed:4,blotch:0.04,grain:0.03}))`
- 色带：`kit.rectPath(ctx,0,y,W,h)` 每版一次 fill，级与级之间硬接
- 剪影：`kit.polyPath(ctx,pts)` 平色填充，不用描边
- 墨层：`kit.grain(ctx,0,0,W,H,{amount:0.08,seed:4})` 压出纸纤维和针孔
- 字幕：`kit.subtitle(ctx,['夜行海岸',{text:'TRAVEL 04',size:28}],{...})`
关键算法：
1. 每版一个 Path2D，挖空是路径上的洞；只填充，merged path 上不描边。
2. 色版平移 1 到 3px，黑深版不动；亮边和暗边只做在填充上。
3. `seg(t,a,b)` 控制每版落墨，刮板用线性进度，强调色晚半拍。
4. 换色板时几何完全不动，斜向 wipe 只换 palette。
5. 信息带最后印，文字颜色按底明度选，夜版用纸白。

## 3 硬常量
- 配色：纸 #F2EAD4 · 深墨 #0C1323 · 夜蓝 #161D46 · 中蓝 #27345C · 强调金 #ECBA48 · 亮纸 #E9E1C7。
- 线宽：套印偏移 1 到 3px · 亮边 3px · 暗边 4px · 分隔线 3px · 刮板毛边 30px。
- 帧率与抽帧：24fps；每版 0.4s 线性落墨，强调色晚 0.25s，换色板 0.35s。
- 字幕：底部信息带，中文 42px 上、英文 28px 下；一次一行，不折行。
- 构图：深墨场占 70% 以上；剪影横跨 60% 画宽；标题高 18% 短边；信息带 18% 画高；出血只在主体右边。
- 停留：名称按字数除 12 加 1s，数据行最后落墨后再留 2.2s。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：网纱织纹 -> `kit.paper` 加 `kit.grain`；墨珠 -> 圆点与滚动高光；丝网环影 -> 空心矩形粗描边。
- 最低可接受：四级平色带 + 深蓝剪影 + 金色单点 + 套印偏移 + 底部信息带。

## 5 禁用项
- 不许渐变、半调网点、线稿、荧光墨；过渡一律是阶梯色带。
- 不许描边画出合并路径内部线；只做填充。
- 不许把网框影子画成整块矩形，必须是环形。
- 不许水边用冷暗面；暗面跟近景色。
- 不许随机彩点当桌面；木纹和胶带要具体。
- 不许淡入淡出、溶解；转场只有刮板、剪影擦、斜扫、桌面移动。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——夜色海岸逐版印出
```js
function shotNightPoster(t) {
  const C={paper:'#F2EAD4',deep:'#0C1323',mid:'#161D46',blue:'#27345C',gold:'#ECBA48'};
  ctx.drawImage(kit.memo('silkpaper'+W+H,()=>kit.paper(W,H,{tone:C.paper,seed:4,blotch:0.04,grain:0.03})),0,0);
  const bands=[[0,300,C.mid],[300,520,C.blue],[520,760,C.deep]];
  bands.forEach((b,i)=>{if(seg(t,i*0.2,i*0.2+0.5)>0){ctx.fillStyle=b[2];ctx.fillRect(0,b[0],W,b[1]);}});
  if(seg(t,1.0,1.4)>0){ctx.fillStyle=C.gold;kit.circlePath(ctx,1480*U,240*U,90*U);ctx.fill();}
  const k=seg(t,1.2,1.8);
  if(k>0){ctx.fillStyle=C.deep;kit.polyPath(ctx,[[0,860*U],[420*U,520*U],[880*U,840*U],[1360*U,470*U],[W,830*U],[W,H],[0,H]]);ctx.fill();}
  if(seg(t,1.8,2.2)>0){ctx.fillStyle=C.gold;kit.rectPath(ctx,300*U,620*U,620*U,10*U);ctx.fill();}
  if(seg(t,2.0,2.4)>0){ctx.fillStyle=C.deep;ctx.fillRect(0,H-200*U,W,200*U);}
  kit.textReveal(ctx,'NIGHT COAST',100*U,220*U,seg(t,2.0,2.4),{size:110*U,color:C.paper,family:kit.FONT.display});
  kit.subtitle(ctx,['夜行海岸',{text:'TRAVEL 04',size:28}],{x:120*U,y:H-150*U,w:900*U,size:42,bg:C.deep,color:C.paper});
  const sx=W*seg(t,2.3,2.9);
  ctx.fillStyle='rgba(242,234,212,0.55)';ctx.fillRect(sx-24*U,0,24*U,H);
  ctx.fillStyle=C.gold;kit.circlePath(ctx,sx,540*U,14*U);ctx.fill();
}
```
### 例 2：招牌镜头——换色板，一刀改掉整张海报
```js
function shotPlateSwap(t) {
  const old={paper:'#F2EAD4',sky:'#161D46',far:'#27345C',ink:'#0C1323',hot:'#ECBA48'};
  const now={paper:'#E9E1C7',sky:'#5C6A7C',far:'#E8A25A',ink:'#17202B',hot:'#F4CF5A'};
  ctx.drawImage(kit.memo('silkpaper2'+W+H,()=>kit.paper(W,H,{tone:old.paper,seed:5,blotch:0.03,grain:0.02})),0,0);
  const paint=P=>{ctx.fillStyle=P.sky;ctx.fillRect(0,0,W,650*U);ctx.fillStyle=P.far;kit.polyPath(ctx,[[0,700*U],[500*U,420*U],[980*U,720*U],[W,460*U],[W,H],[0,H]]);ctx.fill();ctx.fillStyle=P.hot;kit.circlePath(ctx,1520*U,260*U,80*U);ctx.fill();};
  paint(old);
  const k=snap(seg(t,0.4,3.8));
  ctx.save();ctx.beginPath();ctx.moveTo(-300*U,0);ctx.lineTo(k*W+300*U,0);ctx.lineTo(k*W,H);ctx.lineTo(-300*U,H);ctx.closePath();ctx.clip();paint(now);ctx.restore();
  ctx.fillStyle='rgba(242,234,212,0.65)';ctx.fillRect(k*W+280*U,0,20*U,H);
  ctx.fillStyle=now.hot;kit.circlePath(ctx,k*W+290*U,540*U,12*U);ctx.fill();
  kit.textReveal(ctx,'FOUR PLATES',110*U,230*U,1,{size:100*U,color:now.paper,family:kit.FONT.display});
  kit.subtitle(ctx,['换色板',{text:'PLATE SWAP',size:28}],{x:120*U,y:H-140*U,w:900*U,size:42,bg:now.ink,color:now.paper});
}
```

## 7 融合接口
- 可借出：纸色 #F2EAD4、强调金 #ECBA48、Arial Black、动作 squeegee-sweep、转场 plate-swap。
- 相容：波普艺术、半调案卷、瑞士网格排版；对方出网点或字卡，本风格出满版平色海报。
- 融合做法：相邻两镜都用 cut 或 plate-swap；对方 palette 带纸色或金色，本风格借其字体一档。
- 不能混：水彩晕染、浮世绘 bokashi、木刻线、半透明荧光互印；平色版一被破坏就不像。

## 8 自检清单
- [ ] 油墨版数不超过 6，每版颜色对得上浅天到近景的角色
- [ ] 全片没有渐变，所有过渡都是至少三级阶梯色带
- [ ] 剪影横跨 60% 画宽，标题高 18% 短边，信息带 18% 画高
- [ ] 每层偏 1 到 3px，挖空有裸纸月牙，亮边暗边只做在填充上
- [ ] 刮板毛边和墨珠线性横刮，全片数不出淡入淡出
- [ ] 金黄只给太阳、路线或编号；未印纸区是全片最亮处
- [ ] 信息带最后印，名称、编号、分隔线、数据行齐全
