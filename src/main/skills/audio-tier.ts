/**
 * Tone 档就绪探测（P5-5）：长片可以选 `--audio tone`，但技能侧要两件东西才能出声。
 *
 * 两件前置（§17.1 T2 实测 + P5-8 真机各踩一次，判据全部来自技能源码，不靠转述）：
 * 1. `lib/tone-render.mjs` 的 `findTone(root)` 按 **技能 scripts → score 所在目录 → 子进程 cwd** 找
 *    `node_modules/tone/build/Tone.js`，`root` 是 score 文件的目录（不是工程根！），找不到就 die。
 *    本机技能 `node_modules` 里只有 playwright，所以**这一档默认是缺的**；
 *    往 **`<工程>/studio`** 里 `npm install tone` 就够了：主链的 score 在那儿，长片子进程 cwd 也在那儿。
 *    P5-8 之前这里拿工程根去探，面板报「就绪」而技能实际 die——假就绪比缺件更坑。
 * 2. `SAMPLES_DIR = process.env.SHOWREEL_SAMPLES || <技能>/scripts/samples`，
 *    缺采样包时报 `could not load url: /__msr/samples/<pack>/A0.mp3` 且**退出码 1**（不静默出静音）。
 *
 * 应用侧的态度和 P1/P2 的缺库口径一致：**不跑 npm、不猜路径**，探测 + 一条能照抄的命令；
 * 唯一允许我们主动做的是下载采样包——它走白名单里的 `audio.mjs samples <pack>`。
 */
import { accessSync, constants, existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { AudioTierStatus, PackState, ShowreelAudioMode } from '../../shared/skill-protocol.ts'

/** 技能侧读的这个键；由主进程在启动时指到应用自有目录（见 bootstrap） */
export const SHOWREEL_SAMPLES_ENV = 'SHOWREEL_SAMPLES'
/** 采样包在应用自有目录下的子目录名（和 lemo 风格库、工程目录都不撞） */
export const SAMPLES_DIR_NAME = 'showreel-samples'

/**
 * `lib/tone-render.mjs` 的 `PACKS` 目前是 salamander 一个。
 * 这里只是**参数白名单**（防把任意字符串拼进命令），不复制包内容与文件清单——
 * 文件清单的唯一真相在技能侧，复制过来就变成两处维护。
 */
export const SHOWREEL_PACKS = ['salamander'] as const
export type ShowreelPack = (typeof SHOWREEL_PACKS)[number]

export function isShowreelPack(name: string): name is ShowreelPack {
  return (SHOWREEL_PACKS as readonly string[]).includes(name)
}

/** 应用自有的采样根目录：放在 userData 下，技能升级或换机都不影响这里 */
export function appSamplesRoot(userDataDir: string): string {
  return join(userDataDir, SAMPLES_DIR_NAME)
}

/** 技能侧解析出来的存放目录（与 `SAMPLES_DIR` 同一条优先级，探测和注入才不会两说） */
export function samplesDirOf(skillRoot: string): string {
  const env = process.env[SHOWREEL_SAMPLES_ENV]?.trim()
  return env || join(skillRoot, 'scripts', 'samples')
}

/** `findTone()` 的搜索基座：技能 scripts、score 所在目录、子进程 cwd（我们起技能时 cwd 就钉在 studio/） */
export function toneCandidates(skillRoot: string, scoreDir: string | null): string[] {
  const out = [join(skillRoot, 'scripts', 'node_modules', 'tone', 'build', 'Tone.js')]
  // 主链的 score 在 studio/、长片各章的 score 在 studio/long/chapters/<id>/，
  // 但章子进程继承的 cwd 还是 studio/，所以一条 studio 路径同时覆盖两条链——不必逐章装。
  if (scoreDir) out.push(join(scoreDir, 'node_modules', 'tone', 'build', 'Tone.js'))
  return out
}

export function resolveTone(skillRoot: string, scoreDir: string | null): string | null {
  for (const f of toneCandidates(skillRoot, scoreDir)) {
    try {
      if (statSync(f).isFile()) return f
    } catch {
      // 不存在就是不存在，往下一级找
    }
  }
  return null
}

/** PackState：某个采样包在磁盘上的现状（技能侧只按「文件在不在且非空」判断） */
export function packState(samplesRoot: string, pack: string): PackState {
  const dir = join(samplesRoot, pack)
  let files = 0
  let bytes = 0
  try {
    for (const name of readdirSync(dir)) {
      if (!/\.(mp3|wav|ogg)$/i.test(name)) continue
      const s = statSync(join(dir, name))
      if (s.isFile() && s.size > 0) {
        files += 1
        bytes += s.size
      }
    }
  } catch {
    // 目录不存在：present=false，交给下面的照抄命令
  }
  return { name: pack, files, bytes, present: files > 0, dir }
}

/** 探测全程只读：可写性靠 access 判断，绝不在技能安装目录里建东西 */
export function audioTierStatus(
  skillRoot: string,
  scoreDir: string | null,
  audio: ShowreelAudioMode = 'tone'
): AudioTierStatus {
  const toneFile = resolveTone(skillRoot, scoreDir)
  const samplesRoot = samplesDirOf(skillRoot)
  const samplesWritable = isDirCreatable(samplesRoot)
  const setupCommands: string[] = []
  if (!toneFile)
    setupCommands.push(
      `cd "${scoreDir ?? '<工程>/studio'}" && npm install tone@15.1.22  # 装进技能工程目录：主链 score 在这里，长片各章靠 cwd 命中，不必逐章装`
    )
  for (const pack of SHOWREEL_PACKS) {
    if (!packState(samplesRoot, pack).present)
      setupCommands.push(
        `node "${join(skillRoot, 'scripts', 'audio.mjs')}" samples ${pack}  # CC BY 3.0，成片需署名`
      )
  }
  return {
    needsTone: audio === 'tone',
    toneReady: Boolean(toneFile),
    toneFile,
    toneSearched: toneCandidates(skillRoot, scoreDir),
    samplesRoot,
    samplesWritable,
    packs: SHOWREEL_PACKS.map((p) => packState(samplesRoot, p)),
    setupCommands
  }
}

/**
 * 采样目录能不能落文件：目录在就自己判断，不在就看父目录可写（父目录可写才谈得上建它）。
 * 探测**不建目录**——缺 SHOWREEL_SAMPLES 时这条路会指向技能安装目录，往里 mkdir 就是改技能。
 */
function isDirCreatable(dir: string): boolean {
  const writable = (p: string): boolean => {
    try {
      accessSync(p, constants.W_OK)
      return true
    } catch {
      return false
    }
  }
  return existsSync(dir) ? writable(dir) : writable(dirname(dir))
}

/** `--audio tone` 到底能不能用：缺件时点名，别让 30 分钟的长片跑到最后一步才炸 */
export function toneBlockedReasons(status: AudioTierStatus): string[] {
  const reasons: string[] = []
  if (!status.toneReady) reasons.push(`找不到 tone（找过：${status.toneSearched.join('、')}）`)
  if (!status.packs.some((p) => p.present))
    reasons.push(`采样目录里一个包都没有：${status.samplesRoot}`)
  if (!status.samplesWritable) reasons.push(`采样目录不可写：${status.samplesRoot}`)
  return reasons
}
