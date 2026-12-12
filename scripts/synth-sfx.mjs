#!/usr/bin/env node
/**
 * 启镜 SFX 合成器 CLI 外壳：实现住在主进程引擎 `src/main/audio/synth.ts`（与工具 `synth_sfx` 同源）。
 *
 * 用法：node scripts/synth-sfx.mjs <输出目录>
 * 词表里所有音效（转场 / 落点 / 细节 / 氛围四类）一次全出，产物可拖进工程当音效素材；
 * 内部 AI 走 synth_sfx 自己按需合成，不靠这条脚本。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { synthSfxWav } from '../src/main/audio/synth.ts'
import { SYNTH_SFX_KINDS } from '../src/shared/synth-spec.ts'

const args = process.argv.slice(2)
const outDir = args[0] ?? '.'
mkdirSync(outDir, { recursive: true })

for (const kind of SYNTH_SFX_KINDS) {
  const r = synthSfxWav(kind)
  const file = join(outDir, `sfx-${kind}.wav`)
  writeFileSync(file, r.wav)
  console.log(`[synth-sfx] ${file} 写出：${r.durationSec.toFixed(2)}s`)
}
