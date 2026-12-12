/**
 * 风格帧验证的固定题目（FLASH.md v2 的两帧对照用）。
 *
 * 参照页（test/fixtures/style-proofs/<slug>.js）与 flash 样张用同一份题目、同一个时间表，
 * 两边渲出来的同一秒才可比。题目刻意中性：一杯咖啡的科普，99 种风格都接得住；
 * 实拍类的风格按手册第 4 节的替身来画。
 *
 * 改这里等于让所有已登记的对照结论作废（status.json 要重验）。
 */
export const DUR = 7;
export const SIZE = { w: 1920, h: 1080 };
export const SHOTS = [
  { id: 'title', t0: 0, t1: 3 },
  { id: 'chain', t0: 3, t1: 7 }
];
/** 取帧点：镜 1 的入场已做完；镜 2 的三步已出齐。停多久不写进题目——各风格手册的停留口径不同，
 *  写死了（原先是「稳定约 1 秒」）模型会拿它去对手册的 HOLDS 规则，平白多一轮纠结 */
export const AT = [2.6, 6.2];

export const COPY = {
  title: '一杯咖啡的能量',
  subtitle: '咖啡因如何赶走困意',
  steps: ['喝下咖啡', '挡住困意分子', '大脑保持清醒']
};

export const BRIEF = [
  `题目：一条 ${DUR} 秒、${SIZE.w}×${SIZE.h} 的两镜短片，讲「${COPY.title}」。`,
  `镜 1（id: title，0–3 秒，常规镜头）：标题「${COPY.title}」，副标题「${COPY.subtitle}」，画面里有一个咖啡杯的示意图形。`,
  `镜 2（id: chain，3–7 秒，招牌镜头）：三步链条依次出现——「${COPY.steps[0]}」→「${COPY.steps[1]}」→「${COPY.steps[2]}」，` +
    '用这个风格的招牌动作呈现。'
].join('\n');
