# 纸片立体书（paper-popup）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
真书桌上的立体书打开成舞台：扁平剪纸角色带厚奶白边，在从书页弹起的纸布景前演戏。
对照 posters/paper-popup.webp，像不像看这 5 条：
1. 一帧两个世界：写实桌面加硬皮书，和书内的扁平饱和纸卡；纸卡角色高 35% 画幅以上，房间物件不动。
2. 每张纸卡都有深棕厚轮廓、奶白宽边、下方灰纸板厚边；明暗只有一个硬月牙，没有渐变和软阴影。
3. 弹出从后往前升，back 过冲，远片先起近片后起；阴影是卡片剪影，绝不是矩形。
4. 60fps 一拍一，所有运动是 t 的纯函数；转身用 scale.x 翻转，不用旋转 Y，书内没有视频溶解。
5. 每跨页一个主色族，绿草地压天蓝；红黄金强调跨页复现；字幕底部 40px 奶油字压深棕描边。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'paper-popup',
  palette: ['#E8E8C8', '#97C55B', '#C4DC6B', '#E5D79A', '#3B2A1E', '#FFF4D6'],
  type: ['Arial Black', 'Microsoft YaHei', 'Georgia'],
  subtitle: 'bottom-center, 40px CN + 26px EN, 奶油字 + 深棕描边, 不折行',
  moves: ['popup-rise', 'page-turn', 'card-hop', 'mirror-flip', 'macro-push'],
  signature: 'popup-rise',
  transitions: ['cut', 'page-turn', 'book-close'],
};
```

- popup-rise：纸片从后往前依次升起，延迟随离读者的距离增大，用 back 过冲落位。
- page-turn：书页按多段条带卷曲，旧景向前折下，新景从后向前弹起，同一次换主色族。
- card-hop：角色按量化姿态逐张重绘，跳跃走抛物线，两端轻微挤压，落地冒纸尘。
- mirror-flip：转身只翻转 scale.x，画一张镜像道具，不露出空白背面。
- macro-push：微距相机只推、拉、俯看，浅景深靠边缘压暗和剪影虚化替身。

## 2 实现路线
路线：纸片剪纸。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 桌面：`ctx.fillStyle='#E8E8C8';ctx.fillRect(0,0,W,H)` 真实世界不动
- 书页：`kit.rectPath(ctx,x,y,w,h)` 奶白硬皮书压在桌面上
- 纸卡：`kit.sticker(ctx,c=>kit.polyPath(c,pts),{fill:'#97C55B',edge:'#FFF4D6',edgeWidth:10})`
- 暗部：`kit.twoTone(ctx,c=>kit.polyPath(c,pts),{light:'#97C55B',dark:'#3B2A1E',dx:6,dy:6})`
- 字幕：`kit.subtitle(ctx,['草地上',{text:'A LITTLE WORLD',size:26}],{...})`
关键算法：
1. 卡片按 depth 从后往前排序；升起和折回同序，延迟随离读者距离增大。
2. 卡片先画深棕粗描边，再画奶白宽边，最后 `kit.twoTone` 做唯一硬月牙。
3. 阴影用卡片剪影加 `kit.flatShadow`，不用矩形阴影和软阴影。
4. 翻页用 `Math.cos(seg(t,a,b)*Math.PI)` 过零换跨页，旧页从前向后折，新页从后向前弹。
5. 角色按走过的距离选姿态，脚不滑；房间里的一切逐帧完全不动。

## 3 硬常量
- 配色：桌面 #E8E8C8 · 草地 #97C55B · 嫩叶 #C4DC6B · 纸太阳 #E5D79A · 深棕墨 #3B2A1E · 奶白边 #FFF4D6。
- 线宽：卡片轮廓 28px · 奶白边 20px · 墨细节 4px · 纸板厚边 6px · 字幕描边 4px。
- 帧率与抽帧：60fps ones；所有位移、弹起、翻页都是 t 的纯函数；姿态只在变化时重画。
- 字幕：底部居中，中文 40px、英文 26px；奶油填充加深棕描边；停留不低于 max(1.8s, 台词加 0.6s)。
- 构图：纸卡角色高 35% 画幅；书页占画宽 75%、画高 46%；跨页主色占纸面 60% 以上；字幕离底 120px。
- 缩放：页宽 0.3 到 0.5m、角色 3 到 5cm；近平面只几毫米，按这个尺度算景深。

## 4 素材与降级
- 需要：无，纯代码；用户导入了桌面或书页图时再走图元加 `drawImage`。
- 替身：微距景深 -> 远处纸卡低对比加剪影虚边；HDRI -> 固定暖色桌面加硬月牙；景深 gather -> 边缘压暗。
- 最低可接受：桌面加打开的书 + 三层厚边纸卡 + back 过冲弹出 + 跨页主色族 + 深棕字幕。

## 5 禁用项
- 不是单色剪影或背光皮影：不许蕾丝镂空，不许半透明染皮。
- 不是 3D 卡通或黏土：任何东西都不许做成圆的，纸只折、卷、滑，不许捏扁。
- 墨不许用纯黑；色调映射不许用 ACES；真假世界都不许霓虹色。
- 转身不许 rotation.y、不许负 scale 镜像；要镜像就画一张镜像道具。
- 不许矩形阴影、单平面容器、每帧重绘角色；近镜头弹起件不许糊满画面。
- 书内转场只许翻页、合书再开、纸声硬切；不许视频溶解。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——小精灵走过纸片草地
```js
function shotGrassPop(t) {
  const C={desk:'#E8E8C8',green:'#97C55B',leaf:'#C4DC6B',sun:'#E5D79A',ink:'#3B2A1E',cream:'#FFF4D6'};
  ctx.fillStyle=C.desk;ctx.fillRect(0,0,W,H);
  ctx.fillStyle='#D8D8B4';kit.rectPath(ctx,180*U,300*U,1560*U,560*U);ctx.fill();
  ctx.fillStyle=C.cream;kit.rectPath(ctx,240*U,320*U,1440*U,500*U);ctx.fill();
  ctx.strokeStyle=C.ink;ctx.lineWidth=6*U;kit.rectPath(ctx,240*U,320*U,1440*U,500*U);ctx.stroke();
  const rise=d=>ease.outBack(clamp((t-d)/1.4));
  const card=(pts,col,d)=>{const k=rise(d);ctx.save();ctx.translate(0,(1-k)*300*U);const path=c=>kit.polyPath(c,pts);kit.flatShadow(ctx,path,{dx:12*U,dy:16*U,color:C.ink,alpha:0.22});ctx.lineJoin='round';ctx.strokeStyle=C.ink;ctx.lineWidth=28*U;path(ctx);ctx.stroke();ctx.strokeStyle=C.cream;ctx.lineWidth=20*U;path(ctx);ctx.stroke();kit.twoTone(ctx,path,{light:col,dark:C.ink,dx:6*U,dy:6*U});ctx.restore();};
  card([[420*U,620*U],[620*U,300*U],[820*U,620*U]],C.green,0.2);
  card([[900*U,620*U],[1120*U,380*U],[1340*U,620*U]],C.leaf,0.5);
  card([[1360*U,620*U],[1520*U,420*U],[1680*U,620*U]],C.sun,0.8);
  kit.subtitle(ctx,['草地上',{text:'A LITTLE WORLD',size:26}],{x:660*U,y:H-120*U,w:700*U,size:40,bg:C.ink,color:C.cream});
}
```
### 例 2：招牌镜头——翻页即换场，旧景折回去
```js
function shotPageTurn(t) {
  const C={desk:'#E8E8C8',green:'#97C55B',red:'#FC5A5B',sun:'#E5D79A',ink:'#3B2A1E',cream:'#FFF4D6'};
  ctx.fillStyle=C.desk;ctx.fillRect(0,0,W,H);
  const turn=seg(t,0.6,2.8),sx=Math.cos(turn*Math.PI);
  const spread=(col,shape)=>{const path=c=>kit.polyPath(c,shape);ctx.lineJoin='round';ctx.strokeStyle=C.ink;ctx.lineWidth=28*U;path(ctx);ctx.stroke();ctx.strokeStyle=C.cream;ctx.lineWidth=20*U;path(ctx);ctx.stroke();kit.twoTone(ctx,path,{light:col,dark:C.ink,dx:6*U,dy:6*U});};
  ctx.save();ctx.translate(W/2,0);
  if(sx>0){ctx.scale(sx,1);ctx.fillStyle=C.cream;kit.rectPath(ctx,-760*U,320*U,1520*U,500*U);ctx.fill();spread(C.green,[[-520*U,620*U],[-340*U,320*U],[-140*U,620*U]]);}
  else{ctx.scale(-sx,1);ctx.fillStyle=C.cream;kit.rectPath(ctx,-760*U,320*U,1520*U,500*U);ctx.fill();spread(C.sun,[[-520*U,620*U],[-330*U,360*U],[-130*U,620*U]]);spread(C.red,[[60*U,620*U],[250*U,330*U],[460*U,620*U]]);}
  ctx.restore();
  kit.subtitle(ctx,['翻页换场',{text:'TURN THE PAGE',size:26}],{x:660*U,y:H-120*U,w:700*U,size:40,bg:C.ink,color:C.cream});
}
```

## 7 融合接口
- 可借出：草地绿 #97C55B、深棕墨 #3B2A1E、Arial Black、动作 popup-rise、转场 page-turn。
- 相容：红色窗花剪纸、纸雕灯影、综艺节奏扁平；对方出纸的花纹或光，本风格出实体书与微距尺度。
- 融合做法：相邻镜用 cut 或 page-turn；共享一个纸色或字体，翻页时把对方主色带进新跨页。
- 不能混：3D 卡通球体、黏土形变、霓虹色、视频溶解；纸的世界一圆就假。

## 8 自检清单
- [ ] 桌面与纸世界同帧，书页占 75% 画宽，角色高 35% 画幅，房间物件不动
- [ ] 每张卡有深棕轮廓、奶白宽边、灰纸板厚边，明暗只有一个硬月牙
- [ ] 阴影是剪影形状，没有矩形阴影和软阴影
- [ ] 弹出从后往前、折回同序，用 back 过冲，末帧不抖
- [ ] 60fps ones、运动是 t 的纯函数，转身只用 scale.x
- [ ] 每跨页一个主色族，红黄金强调跨页复现，没有霓虹色
- [ ] 字幕底部 40px 奶油字加深棕描边，停留不低于 1.8s
- [ ] 转场只有翻页、合书再开、纸声硬切，书内没有溶解
