# 表格电影（spreadsheet）— FLASH 执行手册

> 实现以本手册为准；STYLE.md 只作气质参考。本工程只有原生 JS + Canvas 2D + ./motion.js + ./kit.js。

## 0 成片样子
整部片活在一个表格窗口里：单元格就是像素，条件格式画出画面，编辑栏说出台词，相机就是表格自己的缩放与滚动。
对照 posters/spreadsheet.webp，像不像看这 5 条：
1. 单元格是宽格约 2.9:1（64×22px），斜线曲线都变成水平阶梯；每个涂格存一个小淡值，值决定填充。
2. 软件外壳永不离开画框：标题栏、工具栏、名称框、编辑栏、列字母、行号、工作表标签、状态栏；外壳不缩放只有表格缩放。
3. 唯一主角是选中格：粗墨边框 + 行军蚁虚线 + 填充柄，一格一格跳牵着眼睛；编辑栏逐字打公式，回车结果砸进格子。
4. 表格是白的，颜色只表示规则命中：最多五个工作色相（青柠 #b8f25a、红 #e8382d、靛 #2a2f6c、琥珀 #ffb21f、天蓝）加外壳暖灰；色阶 6~8 档一亮一暗交替，论证成立后才铺。
5. 字幕是单元格批注：淡黄便签 + 墨边 + 右下红角三角，停左下、中文一行压英文一行不折行；主体在便签上方。

## 1 STYLE_LOCK
抄进 timeline.js。moves 的释义在下面，写镜头时照着实现：

```js
export const STYLE_LOCK = {
  slug: 'spreadsheet',
  palette: ['#FFFFFF', '#17120A', '#B8F25A', '#E8382D', '#FFB21F'],
  type: ['Arial', 'Microsoft YaHei', 'Consolas'],
  subtitle: 'left, 34px CN over 26px EN, 淡黄便签 + 墨框 + 右下红角三角',
  moves: ['cell-jump', 'formula-type', 'enter-drop', 'cond-sweep', 'scale-band', 'column-open'],
  signature: 'cond-sweep',
  transitions: ['cut', 'cell-jump', 'zoom-scroll'],
};
```

- cell-jump：选中格一格一格跳（吸附整格、是跳不是滑），粗墨框 + 行军蚁 + 填充柄牵着眼睛。
- formula-type：编辑栏逐字打真公式（14~30 字符/秒、每字一键击），光标 4Hz 闪（招牌动作）。
- enter-drop：回车是状态硬切——编辑框关、值弹进合并格并弹 30%、整张表反应。
- cond-sweep：一条规则从一格向外以环推进涂色，每格几十毫秒 + 一记爬升 blip，命中格闪白 0.12s。
- scale-band：色阶 6~8 档一亮一暗交替、从某格向外辐射，论证成立后才铺满背景。
- column-open：列宽变化 ease in/out（每列约 0.5s），涟漪式带动邻列，相机跟着走。

## 2 实现路线
路线：屏幕界面（表格）。
动笔顺序：先照例 1 的数字写出 timeline.js 与第一镜，能播了再按题目改；别先在脑子里设计完整条片。
分层（从后往前）：
- 表白：`kit.rectPath(ctx,0,0,W,H)` 后 `ctx.fillStyle='#FFFFFF'; ctx.fill()`
- 网格：`kit.rectPath(ctx,x,y,cw,ch); ctx.stroke()` 逐列行；涂格用 `rgba(6,4,18,0.42)` 深线
- 涂格：`kit.memo('cell'+key,()=>…)` 按值填色；值字号 11px×zoom，< 6.5px 不画
- 选中格：`kit.rectPath(ctx,x,y,w,h)` + `ctx.setLineDash([8,6])` 行军蚁 + 填充柄
- 外壳：`kit.subtitle(ctx,[…],{bg:'#F1F0EB'})` 顶栏/编辑栏/状态栏画最上（屏幕空间不缩放）
关键算法：
1. 一个 world→screen 函数：所有格子的填充、值、合并、引用框、选区都过它；外壳画最上层屏幕空间。
2. 列宽是模型一部分：隐藏列宽为 0，x = 列宽前缀和；列开合整表重排、相机跟随。
3. 格子吸附整格：移动格位置 `round(x/cellW)*cellW`，绝不插值出亚格拖影。
4. 命中格闪白：`if(hit && frac(t)<0.12/0.5) fillStyle='#FFF'` —— 全片唯一的光。
5. 相机钳制：不能滚到第 1 行以上、A 列以左；围绕这条边构图。

## 3 硬常量
- 配色：格白 #FFFFFF · 墨 #17120A · 青柠 #B8F25A · 红 #E8382D · 琥珀 #FFB21F · 外壳 #F1F0EB/#DCDBD5（取自海报）。
- 线宽：网格 1px · 涂格深线 1px · 选中框 3px · 批注墨边 2px；无渐变辉光阴影模糊景深。
- 帧率与抽帧：24fps；相机每帧平滑，格子位置吸附整格；打字 14~30 字符/秒、光标 4Hz 闪。
- 字幕：左下淡黄批注便签 + 墨边 + 右下红角三角，中文 34px 上英文 26px 下不折行；主体在便签上方。
- 构图：宽格 2.9:1；值 < 6.5px 不画（远景纯色）；关键文字屏上 ≥ 26px；主体 ≥ 视口高 1/3。
- 停留：对比整组停 ≥ 2.5s；每条字幕 ≥ max(1.8s, 台词+0.6s)，写进 HOLDS。

## 4 素材与降级
- 需要：无，纯代码。
- 替身：表格软件 → 手绘通用外壳（不仿品牌）；条件格式 → 按值填色 + 命中闪白；合并格 → 带格线的合并区域当标题片尾；批注 → 淡黄便签。
- 最低可接受：宽格网格 + 外壳完整 + 选中格粗框 + 编辑栏公式 + 条件格式色 + 批注字幕。

## 5 禁用项
- 不许纸面数据叙事、仪表盘、真软件录屏、像素画；格子是宽的带值住在活网格里。
- 不许远景灰糊（< 6.5px 不画值）；不许字在展示缩放下读不清。
- 不许又宽又扁构图（加一行有意义的格或裁到讲的部分）；不许选区框盖住值。
- 不许品牌相（绿丝带、产品名）；不许移动格拖影（吸附整格）；不许一拍多公式。
- 转场由表格做出（跳/缩放/开列/格子飞/色阶铺开/合并格展开），无交叉淡化擦除翻页。

## 6 范例
约定：`ctx` / `W` / `H` / `U` / `kit` 已就位，`t` 是本镜内秒数；贴到 index.html 现有 import 之后。
### 例 1：常规镜头——公式逐字打出，回车值弹出，拉远成画
```js
function shotFormula(t) {
  const C={white:'#FFFFFF',ink:'#17120A',lime:'#B8F25A',red:'#E8382D',shell:'#F1F0EB'};
  ctx.fillStyle=C.white; ctx.fillRect(0,0,W,H);
  const cw=220*U, ch=76*U, x0=200*U, y0=300*U;
  ctx.strokeStyle='#DAD9D3'; ctx.lineWidth=1;
  for(let r=0;r<8;r++)for(let c=0;c<7;c++){kit.rectPath(ctx,x0+c*cw,y0+r*ch,cw,ch);ctx.stroke();}
  const vals=[0,1,0,1,0,1,0,1,0,1,0,1,0,1];
  vals.forEach((v,i)=>{if(!v)return;const c=i%7,r=(i/7)|0;ctx.fillStyle=C.lime;ctx.fillRect(x0+c*cw+2,y0+r*ch+2,cw-4,ch-4);});
  const formula='=AVERAGE(B2:B13)', typed=Math.floor(snap(seg(t,0.2,1.2))*formula.length);
  ctx.fillStyle=C.shell; ctx.fillRect(0,0,W,90*U); ctx.fillRect(0,90*U,W,70*U);
  ctx.fillStyle=C.ink; ctx.font=kit.font(26,kit.FONT.mono,500); ctx.fillText('SUM',60*U,55*U);
  ctx.font=kit.font(26,kit.FONT.mono,500); ctx.fillText(formula.slice(0,typed),300*U,135*U);
  if(Math.floor(t*2)%2===0){ctx.fillRect(300*U+typed*16*U,112*U,3*U,28*U);}
  const drop=seg(t,1.2,1.5), pop=1+0.3*Math.sin(clamp(drop)*Math.PI);
  if(drop>0){ctx.save();ctx.translate(x0+3*cw,y0+3*ch);ctx.scale(pop,pop);
    kit.rectPath(ctx,0,0,cw*2,ch,1);ctx.fillStyle=C.red;ctx.fill();ctx.lineWidth=3*U;ctx.strokeStyle=C.ink;ctx.stroke();ctx.restore();}
  kit.rectPath(ctx,x0+3*cw,y0+3*ch,cw*2,ch);ctx.setLineDash([10*U,7*U]);ctx.lineWidth=3*U;ctx.strokeStyle=C.ink;ctx.stroke();ctx.setLineDash([]);
  ctx.fillStyle=C.shell;ctx.fillRect(0,H-70*U,W,70*U);
  kit.subtitle(ctx,['答案就画在表里',{text:'THE ANSWER IS THE PICTURE',size:26}],{x:120*U,y:H-200*U,w:760*U,size:34,bg:'#FFF7D6',color:C.ink});
}
```
### 例 2：招牌镜头——条件格式环推进，色阶铺开，合并格当舞台
```js
function shotCond(t) {
  const C={white:'#FFFFFF',ink:'#17120A',lime:'#B8F25A',amber:'#FFB21F',red:'#E8382D',shell:'#F1F0EB'};
  ctx.fillStyle=C.white; ctx.fillRect(0,0,W,H);
  const cw=120*U, ch=44*U, cols=12, rows=14, x0=180*U, y0=140*U;
  ctx.strokeStyle='#DAD9D3'; ctx.lineWidth=1;
  for(let r=0;r<rows;r++)for(let c=0;c<cols;c++)kit.rectPath(ctx,x0+c*cw,y0+r*ch,cw,ch),ctx.stroke();
  const sweep=snap(seg(t,0.2,1.8));
  for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
    const d=Math.hypot(c-5,r-6)/12, hit=sweep>d;
    if(!hit)continue;
    const band=Math.floor(d*8); ctx.fillStyle=band%2?C.lime:C.amber;
    ctx.fillRect(x0+c*cw+2,y0+r*ch+2,cw-4,ch-4);
    if(Math.abs(sweep-d)<0.05){ctx.fillStyle='#FFFFFF';ctx.fillRect(x0+c*cw+2,y0+r*ch+2,cw-4,ch-4);}
  }
  const open=snap(seg(t,1.9,2.5));
  if(open>0){kit.rectPath(ctx,x0+2*cw,y0+2*ch,cw*8,ch*3);ctx.fillStyle=C.white;ctx.fill();ctx.lineWidth=3*U;ctx.strokeStyle=C.ink;ctx.stroke();
    kit.textReveal(ctx,'大脑保持清醒',x0+2*cw+20*U,y0+2*ch+2.2*ch,open,{size:52,color:C.red,family:kit.FONT.sans});}
  ctx.fillStyle=C.shell;ctx.fillRect(0,0,W,90*U);ctx.fillRect(0,H-70*U,W,70*U);
  ctx.fillStyle=C.ink;ctx.font=kit.font(26,kit.FONT.mono,500);ctx.fillText('COUNTIF(B2:B13,"L")',300*U,58*U);
  kit.subtitle(ctx,['规则命中就上色',{text:'HIT THE RULE, FILL THE CELL',size:26}],{x:120*U,y:H-200*U,w:820*U,size:34,bg:'#FFF7D6',color:C.ink});
}
```

## 7 融合接口
- 可借出：青柠 `#B8F25A`、墨 `#17120A`、字体 Arial；动作 cond-sweep；转场 cut / cell-jump
- 相容：数据叙事（dataviz）、示波器数学（oscilloscope-math）、瑞士动态排版（swiss-motion）——本风格出「表格即画面」，对方出图表或波形
- 融合做法：对方 palette 带上 `#B8F25A` 或 `#17120A`；相邻两镜 transitions 都留 cut，跳格用 cell-jump
- 不能混：纸面图表、仪表盘、真软件录屏、像素画——宽格活网格一破就不像

## 8 自检清单
- [ ] 宽格约 2.9:1，斜线呈水平阶梯
- [ ] 每个涂格带淡值，值决定填充
- [ ] 软件外壳完整永在画内且不缩放；表格不越过第 1 行/A 列，相机已钳
- [ ] 编辑栏逐字打真公式回车值弹出；选中格粗墨框 + 行军蚁 + 填充柄，一格格跳
- [ ] 值 < 6.5px 不画，远景纯色；唯一光是命中闪白 0.12s
- [ ] 标签结果标题片尾都是合并单元格非浮动文字；无渐变辉光阴影模糊景深
- [ ] 颜色只表示规则命中，最多五色加外壳暖灰
- [ ] 色阶 6~8 档亮暗交替，论证成立后才铺
- [ ] 字幕是批注便签、主体在上方；转场由表格做出无淡化翻页
