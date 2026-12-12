// timeline.js — 时间的唯一来源。画面（index.html）与声音（score.mjs）都从这里读，
// 所以每一次切、每一次打点、每个音效都落在同一个数上。纯 ES module：没有 DOM，没有 Node API。

export const BPM = 120
export const BEAT = 60 / BPM // 0.5 s
export const BAR = BEAT * 4 // 2 s
/** 第 n 拍在第几秒（可以给小数：b(4.5) 是第五拍的后半） */
export const b = (n) => n * BEAT
/** 转场应该从哪一刻开始，好让新画面在第一帧正好踩在点上 */
export const revealOn = (hit, dur, reveal = 0) => hit - reveal * dur

/** 20 秒 = 40 拍 = 10 小节（整小节，音乐与循环都干净） */
export const DUR = b(40)

// 五场戏：天际线 → 楼群立起 → 车流 → 反转 → 标题卡
export const SHOTS = [
  { id: 'skyline', t0: b(0), t1: b(8) }, // 0–4 s  地平线亮起，城市剪影从地面长出来
  { id: 'rise', t0: b(8), t1: b(16) }, // 4–8 s  切进 2.5D，楼群从中心向外立起
  { id: 'traffic', t0: b(16), t1: b(24) }, // 8–12 s 车流横扫，镜头绕城
  { id: 'turn', t0: b(24), t1: b(32) }, // 12–16 s 大 hit：拉远成俯瞰，字压上来
  { id: 'card', t0: b(32), t1: b(40) } // 16–20 s 标题卡，最后两秒留白
]

// 需要发声的画面点：页面读它们做闪动，score 读它们出音效
export const CUES = [
  { t: b(0.5), sfx: 'pop' },
  ...Array.from({ length: 10 }, (_, i) => ({ t: b(1.2) + i * b(0.35), sfx: 'tick' })),
  { t: b(8), sfx: 'whoosh' },
  { t: b(16), sfx: 'whoosh' },
  { t: b(24), sfx: 'impact' },
  ...Array.from({ length: 5 }, (_, i) => ({ t: b(25) + i * b(0.5), sfx: 'tick' })),
  { t: b(32), sfx: 'shimmer' },
  { t: b(36), sfx: 'pop' }
]

// 有意静止的段落：标题卡最后两秒不是"没内容"，是留白 —— 报成 intended hold，不算死气
export const HOLDS = [[b(36), b(40)]]
// 该跟着呼吸走的大 hit：音频检查会量它前面的下潜与踩上来的抬升
export const DROPS = [b(24)]
