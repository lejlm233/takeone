#!/usr/bin/env node
/**
 * 启镜 BGM 合成器 CLI 外壳：实现不住在这里，住在主进程引擎 `src/main/audio/synth.ts`。
 *
 * 为什么只剩一层壳：内部 AI 的工具面（`synth_bgm`）与这条命令行必须产出同一种曲子——
 * 以前 DSP 写在本文件里，模型看不见 shell，「按任务书作曲」在会话里落不了地。
 * Node 24 直接吃带 .ts 扩展的导入（本仓库 server/test 侧的口径），所以不用构建。
 *
 * 用法：node scripts/synth-bgm.mjs <输出.wav> [秒数] [bpm]
 * 段落编排按历史缺省曲的三段式：1/3 铺底 → 1/3 进军鼓与琶音 → 最后 1/3 全开。
 */
import { writeFileSync } from 'node:fs'
import { barsForDuration, synthMusicWav } from '../src/main/audio/synth.ts'

const args = process.argv.slice(2)
const out = args[0] ?? 'takeone-bgm.wav'
const seconds = Number(args[1]) || 0
const bpm = Number(args[2]) || 124
const bars = seconds > 0 ? barsForDuration(seconds, bpm) : 24

const third = Math.max(1, Math.floor(bars / 3))
const r = synthMusicWav({
  bpm,
  bars,
  progression: 'am-f-c-g',
  seed: 1,
  sections: [
    { atBar: 0, drums: 'kick', bass: 'on', pad: 'on', arp: 'off', gapBefore: false },
    { atBar: third, drums: 'kick-snare', bass: 'on', pad: 'on', arp: 'mid', gapBefore: false },
    { atBar: third * 2, drums: 'full', bass: 'on', pad: 'on', arp: 'high', gapBefore: true }
  ]
})

writeFileSync(out, r.wav)
console.log(
  `[synth-bgm] ${out} 写出：${r.durationSec.toFixed(2)}s / ${r.bars} 小节 / ${r.bpm} BPM / 44.1kHz 立体声 16-bit / ${r.appliedSections.length} 段配器`
)
