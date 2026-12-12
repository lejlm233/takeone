/**
 * 素材进入章工程（P5-4）：技能侧没有导入工具，且它的 `serve()` 不发 `Accept-Ranges`
 * （§17.1 T3 实测：`<video>` 设 `currentTime` 后回 `0`，跨时刻导出的静帧字节相同），
 * 所以实拍素材只有两种形态——**静帧直拷**与**视频抽帧成序列**（§17.3 裁定 1）。
 *
 * 落点钉在章工程自己身上：`serve()` 的 HTTP 根就是章目录、`..` 越界直接拒，
 * 所以 `<studio>/assets` 里的文件章页面根本引用不到。素材必须进
 * `<studio>/long/chapters/<id>/assets/<slug>/`，页面用 `assets/<slug>/…` 引用。
 *
 * 每个素材目录带一份 `manifest.json`：帧数、帧率、文件名清单都在这里，
 * 章页面「先 preload 完再 `window.READY = true`」的约定才有可枚举的依据。
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, extname, join } from 'node:path'
import {
  LONG_ASSET_MAX_FRAMES,
  assetManifestSchema,
  type AssetManifest
} from '../../shared/skill-protocol.ts'
import { chapterProjectDir, LONG_CHAPTERS_REL } from './longform.ts'

export const ASSET_DIR_NAME = 'assets'
export const ASSET_MANIFEST_FILE = 'manifest.json'

/**
 * 序列的体积闸（估算口径来自 §17.1 T3：640x360 每帧约 23KB，1080p 约 207KB/帧
 * → 约 0.1 字节/像素/帧）。帧数闸（900 帧）管住时长，这条管住尺寸：
 * 128MB 让 640x360 能吃满 900 帧（约 18MB），而 1080p 只能到约 600 帧（约 20s @30fps）。
 * 两条一起才是「只允许短片段」。
 */
export const LONG_ASSET_MAX_BYTES = 128 * 1024 * 1024
const BYTES_PER_PIXEL_PER_FRAME = 0.1

export type AssetKind = AssetManifest['kind']

/** 素材目录相对 studioDir（给 runner 的 `frames.dest` 用） */
export function assetDirRel(chapterId: string, slug: string): string {
  return `${LONG_CHAPTERS_REL}/${chapterId}/${ASSET_DIR_NAME}/${slug}`
}
/** 素材目录相对章目录（写进清单、给章页面引用） */
export function assetPageRel(slug: string): string {
  return `${ASSET_DIR_NAME}/${slug}`
}

export function chapterAssetDir(studioDir: string, chapterId: string, slug: string): string {
  return join(chapterProjectDir(studioDir, chapterId), ASSET_DIR_NAME, slug)
}

/** ffmpeg 的 image2 muxer 不会自己建目录（实测报 Could not open file），spawn 前必须已经存在 */
export function ensureChapterAssetDir(studioDir: string, chapterId: string, slug: string): string {
  const dir = chapterAssetDir(studioDir, chapterId, slug)
  mkdirSync(dir, { recursive: true })
  return dir
}

/** 从素材文件名造 slug：小写字母数字与 -，最长 40；同名不同扩展不撞车就追加序号 */
export function assetSlugOf(fileName: string): string {
  const stem = basename(fileName, extname(fileName))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return stem || 'asset'
}

/** 已存在就不覆盖：素材迭代不该悄悄替换掉章页面正在引用的文件 */
export function uniqueAssetSlug(studioDir: string, chapterId: string, wanted: string): string {
  const base = wanted
  if (!existsSync(chapterAssetDir(studioDir, chapterId, base))) return base
  let i = 2
  while (existsSync(chapterAssetDir(studioDir, chapterId, `${base}-${String(i)}`))) i += 1
  return `${base}-${String(i)}`
}

export interface FramePlanInput {
  durationSec: number
  fps: number
  width: number
  height: number
  /** 抽帧后统一缩到的宽（不填按源尺寸估） */
  targetWidth?: number
  maxFrames?: number
}
export interface FramePlanResult {
  frames: number
  estBytes: number
  errors: string[]
}

/**
 * 抽帧前的体积估算与拒绝：帧数、体积两条闸都在这里，超过就点名，不做「先跑起来再说」。
 * `durationSec × fps` 用向下取整——ffmpeg 末帧不足一帧时不会产出多余文件。
 */
export function planAssetFrames(input: FramePlanInput): FramePlanResult {
  const errors: string[] = []
  if (!Number.isFinite(input.durationSec) || input.durationSec <= 0)
    errors.push(`素材时长探测不到（${String(input.durationSec)}s），不能估帧数`)
  if (!Number.isFinite(input.width) || !Number.isFinite(input.height) || input.width < 1)
    errors.push(`素材尺寸探测不到（${String(input.width)}x${String(input.height)}）`)
  const cap = Math.min(input.maxFrames ?? LONG_ASSET_MAX_FRAMES, LONG_ASSET_MAX_FRAMES)
  const frames = Math.floor(input.durationSec * input.fps)
  if (errors.length) return { frames, estBytes: 0, errors }
  if (frames < 1) errors.push(`素材太短：${input.durationSec}s @ ${input.fps}fps 连一帧都凑不满`)
  if (frames > cap)
    errors.push(
      `序列会有 ${frames} 帧，超过上限 ${cap} 帧（约 ${(cap / input.fps).toFixed(1)}s）：先剪短片段或降到 ${String(
        Math.max(1, Math.floor(cap / Math.max(input.durationSec, 0.001)))
      )}fps`
    )
  const scale = input.targetWidth && input.width > 0 ? input.targetWidth / input.width : 1
  const pixels = Math.round(input.width * scale) * Math.round(input.height * scale)
  const estBytes = Math.round(frames * pixels * BYTES_PER_PIXEL_PER_FRAME)
  if (estBytes > LONG_ASSET_MAX_BYTES)
    errors.push(
      `序列估算约 ${(estBytes / 1024 / 1024).toFixed(0)}MB，超过 ${(LONG_ASSET_MAX_BYTES / 1024 / 1024).toFixed(0)}MB 上限：缩到更小的宽或换更短的片段`
    )
  return { frames, estBytes, errors }
}

/** 清单一律原子写：章页面读到的要么完整要么没有 */
export function writeAssetManifest(dir: string, manifest: AssetManifest): void {
  const file = join(dir, ASSET_MANIFEST_FILE)
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  renameSync(tmp, file)
}

export function readAssetManifest(dir: string): AssetManifest | null {
  const file = join(dir, ASSET_MANIFEST_FILE)
  if (!existsSync(file)) return null
  try {
    const parsed = assetManifestSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')) as unknown)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** 目录里的图片（抽帧产物 / 静帧）按名排序；manifest 自身不算素材 */
export function assetImages(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((n) => /\.(jpg|jpeg|png|webp)$/i.test(n))
    .sort()
}

function dirBytes(dir: string): number {
  return assetImages(dir).reduce((sum, n) => sum + statSync(join(dir, n)).size, 0)
}

/** 静帧直拷：可一次多张，落进该章自己的 assets/<slug>/，同名不覆盖 */
export function importAssetStill(
  studioDir: string,
  opts: { chapterId: string; sourcesAbs: string[]; slug: string; fps: number }
): AssetManifest {
  const dir = ensureChapterAssetDir(studioDir, opts.chapterId, opts.slug)
  for (const src of opts.sourcesAbs) {
    const dest = join(dir, basename(src))
    if (existsSync(dest))
      throw new Error(
        `静帧已存在：${assetPageRel(opts.slug)}/${basename(src)}（换 slug 或先删该素材目录）`
      )
    copyFileSync(src, dest)
  }
  const manifest: AssetManifest = frameManifest(
    'still',
    studioDir,
    opts.chapterId,
    opts.slug,
    opts.fps,
    opts.sourcesAbs.map((s) => basename(s))
  )
  writeAssetManifest(dir, manifest)
  return manifest
}

/** 抽帧完成后由服务调用：以目录里的真实文件为准，不信 ffmpeg 的口播数字 */
export function finalizeFrameManifest(
  studioDir: string,
  opts: { chapterId: string; slug: string; fps: number; sourceAbs: string }
): AssetManifest {
  const manifest = frameManifest('sequence', studioDir, opts.chapterId, opts.slug, opts.fps, [
    basename(opts.sourceAbs)
  ])
  if (!manifest.frames) throw new Error(`抽帧结束但 ${manifest.dir} 里没有图片`)
  writeAssetManifest(chapterAssetDir(studioDir, opts.chapterId, opts.slug), manifest)
  return manifest
}

function frameManifest(
  kind: AssetKind,
  studioDir: string,
  chapterId: string,
  slug: string,
  fps: number,
  sources: string[]
): AssetManifest {
  const dir = chapterAssetDir(studioDir, chapterId, slug)
  const files = assetImages(dir)
  return {
    kind,
    slug,
    fps,
    frames: files.length,
    dir: assetPageRel(slug),
    files,
    bytes: dirBytes(dir),
    source: sources.join(',')
  }
}
