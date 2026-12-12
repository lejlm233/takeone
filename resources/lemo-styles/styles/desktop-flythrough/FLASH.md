# 桌面穿梭（desktop-flythrough）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
一张洒着低角度暖阳的桌上，应用界面是印好的纸卡，像素小人弹成立体玩具在卡间搬运工作，一镜到底跟拍。
对照 posters/desktop-flythrough.webp，像不像看这 5 条：
1. 桌面暖阳低角度、长投影；应用界面是印好的纸卡（矩形卡 + 印刷文字），像素小人是立体玩具（有厚度 + 投影）。
2. 小人在卡间"搬运工作"：把色块/图标从一张卡搬到另一张，动作落十六分网格、大动作落强拍。
3. 世界上只出现关键词和数字（步骤徽章、尺寸、屏上名字、横幅、标题卡），字来自项目字体、等宽栈回退。
4. 一镜到底跟拍、30fps、稳定速度 110~130BPM；相机沿桌面滑行，不切镜。
5. 纸卡铺满桌面、占画面 2/3 以上；小人立于卡顶边上；暖阳长影铺向右下；字压卡面不切边。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'desktop-flythrough',
  palette: ['#E8D5B5', '#8A5A32', '#3D3A34', '#E0944C', '#5B8C7B'],
  type: ['Consolas', 'Arial', 'Microsoft YaHei'],
  subtitle: 'keyword-only on printed card, 30px, mono fallback, no sentences',
  moves: ['desk-glide', 'card-reveal', 'pixel-carry', 'long-shadow', 'badge-count', 'icon-snap'],
  signature: 'desk-glide',
  transitions: ['cut', 'card-reveal', 'desk-glide'],
};
```

- desk-glide：相机沿桌面一镜到底滑行跟拍，低角度暖阳（招牌动作）。
- card-reveal：纸卡逐张显现，印刷感 + 长投影。
- pixel-carry：像素小人把图标/色块从一卡搬到另一卡，落拍。
- long-shadow：暖阳长影铺向右下，所有物件统一投影方向。
- badge-count：步骤徽章数字随动作跳。
- icon-snap：图标落位吸附到卡网格。

## 2 实现路线
路线：2.5D 盒子（桌面玩具）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 桌面：`ctx.fillStyle='#E8D5B5';ctx.fillRect(0,0,W,H)` 暖木 + 暖阳斜照
- 纸卡：`kit.flatShadow(ctx,c=>kit.roundRectPath(c,x,y,w,h,12),{dx:18,dy:22,alpha:0.2})` 长影
- 卡面：`kit.roundRectPath(ctx,x,y,w,h,12)` 印刷白卡 + 关键字
- 小人：`kit.isoBox(ctx,x,y,z,w,d,h,...)` 立体像素玩具 + 厚度
- 搬运：`lerp(x0,x1,snap(seg(t,a,b)))` 图标落十六分网格
关键算法：
1. 相机 `desk-glide`：`cam=t*260*U`，一镜到底滑行、30fps 稳定。
2. 长影统一：所有物件 flatShadow dx/dy 同向（暖阳低角度）。
3. 小人搬运 `snap(seg(t,a,b))` 落位，吸附到卡网格，大动作落强拍（110~130BPM）。
4. 步骤徽章数字随动作 count-up。
5. 字只关键词 + 数字，等宽栈回退，压卡面。

## 3 硬常量
- 配色：桌面 #E8D5B5 · 木纹 #8A5A32 · 卡面墨 #3D3A34 · 暖阳 #E0944C · 小人衣 #5B8C7B（取自海报）。
- 线宽：纸卡圆角 12px · 长影偏移 18px · 小人描边 2px · 关键字 30px。
- 帧率与抽帧：30fps；110~130BPM；所有动作落十六分网格、大动作落强拍；一镜不切。
- 字幕：只关键词和数字、30px、等宽栈回退、压卡面；不写整句。
- 构图：纸卡铺满桌面占画面 ≥ 2/3；小人立卡顶边；长影铺右下；字压卡面不切边；底 90px 留说明。

## 4 素材与降级
- 需要：无，纯代码（真实桌面/产品素材可 import_media 导入当底）。
- 替身：应用界面 → 印刷纸卡；像素小人 → 立体等距盒玩具；暖阳 → 统一长影 + 暖色斜面。
- 最低可接受：暖阳桌面 + 印刷纸卡 + 立体小人 + 统一长影 + 关键词字幕。

## 5 禁用项
- 不许切镜，一镜到底跟拍。
- 不许投影方向乱（统一暖阳长影方向）。
- 不许写整句，只关键词 + 数字。
- 不许动作不落拍（十六分网格、大动作强拍）。
- 不许小人无厚度（是立体玩具不是平面图标）。
- 转场用卡显现/滑行，不用交叉淡化。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——桌面滑行与纸卡长影
```js
function shotDesk(t){
  const C={desk:'#E8D5B5',sun:'#E0944C',ink:'#3D3A34',card:'#F6EFE0'};
  ctx.fillStyle=C.desk;ctx.fillRect(0,0,W,H);
  ctx.fillStyle='rgba(224,148,76,0.18)';ctx.fillRect(0,0,W,H);
  const cam=t*260*U;
  for(let i=0;i<4;i++){
    const x=i*440*U-cam%440*U+60*U,y=260*U+(i%2)*300*U;
    kit.flatShadow(ctx,c=>kit.roundRectPath(c,x,y,380*U,240*U,12*U),{dx:18*U,dy:22*U,alpha:0.2});
    ctx.fillStyle=C.card;kit.roundRectPath(ctx,x,y,380*U,240*U,12*U);ctx.fill();
    ctx.strokeStyle=C.ink;ctx.lineWidth=2*U;kit.roundRectPath(ctx,x,y,380*U,240*U,12*U);ctx.stroke();
    kit.textReveal(ctx,'STEP '+(i+1),x+24*U,y+60*U,seg(t,0.1+i*0.1,0.5+i*0.1),{size:30,color:C.ink,family:kit.FONT.mono});
  }
  kit.subtitle(ctx,['桌面穿梭',{text:'DESK FLYTHROUGH',size:22}],{x:80*U,y:H-90*U,w:900*U,size:30,bg:null,color:C.ink});
}
```
### 例 2：招牌镜头——像素小人搬运图标
```js
function shotCarry(t){
  const C={desk:'#E8D5B5',ink:'#3D3A34',shirt:'#5B8C7B',sig:'#E0944C'};
  ctx.fillStyle=C.desk;ctx.fillRect(0,0,W,H);
  kit.roundRectPath(ctx,200*U,300*U,420*U,260*U,12*U);ctx.fillStyle='#F6EFE0';ctx.fill();
  kit.roundRectPath(ctx,1300*U,300*U,420*U,260*U,12*U);ctx.fill();
  const k=snap(seg(t,0.2,1.0)),x=lerp(360*U,1460*U,k);
  kit.isoBox(ctx,x,620*U,0,120*U,80*U,160*U,{top:'#E7B98F',left:C.shirt,right:'#3F6B5C'});
  ctx.fillStyle=C.sig;kit.rectPath(ctx,x+30*U,560*U,60*U,60*U);ctx.fill();
  kit.textReveal(ctx,'MOVE',x-40*U,520*U,k,{size:30,color:C.ink,family:kit.FONT.mono});
  kit.subtitle(ctx,['搬运工作',{text:'CARRY THE WORK',size:22}],{x:80*U,y:H-90*U,w:900*U,size:30,bg:null,color:C.ink});
}
```

## 7 融合接口
- 可借出：暖阳橙 #E0944C、等宽字体 Consolas、招牌动作 desk-glide、转场 card-reveal。
- 相容：说明书绘图（纸卡符号）、数据实物化（棚拍长影）、微游戏快闪（像素角色）。
- 融合做法：对方 palette 带 #E8D5B5；相邻镜 transitions 用 card-reveal 或 cut；桌面镜与对方卡镜交替。
- 不能混：霓虹、水彩、赛璐璐——暖阳纸卡一遇特效就破。

## 8 自检清单
- [ ] 一镜到底跟拍，30fps，110~130BPM 不切镜
- [ ] 纸卡印刷感 + 统一暖阳长影铺右下
- [ ] 像素小人是立体玩具有厚度，落十六分网格
- [ ] 只关键词 + 数字，等宽栈回退，不写整句
- [ ] 纸卡铺满桌面占 2/3 以上
- [ ] 动作落拍、大动作落强拍，徽章数字随动作跳
