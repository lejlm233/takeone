/**
 * 资源区：素材（media/）与配音产物（audio/）两个 tab。
 * 素材可以把文件直接拖进这一栏（复制一份进工程 media/，重名自动编号）；
 * 配音行显示台词（TTS 文件名对人没意义），文件名收进悬浮提示。
 * 点击 / 拖动 / 「+引用」= 往指令框塞 [media:@media/…] 引用。
 *
 * 2026-11-05：只读时间轴回来了，但资源卡仍只做「插入引用」——素材落在哪一秒由技能源码决定，
 * 资源区不假装知道，也不再提供定位动作（镜头 / 旁白的引用由时间轴条块给出）。
 */
import { useState } from 'react'
import { IconAlertTriangle, IconFolders, IconPlus } from '@tabler/icons-react'
import { serializeToken } from '../../../shared/command-tokens.ts'
import type { MediaRecord } from '../../../shared/project-schema.ts'
import { voiceLabelOf } from '../../../shared/voice-catalog.ts'
import { projectsApi } from '../lib/projects'
import { EmptyMediaArt } from '../components/empty-art'

/** 资源行能给出的引用：只有 @media 文件；镜头 / 旁白引用由时间轴条块给出 */
export type ResourceRef = { kind: 'media'; value: string }

interface ResourcePanelProps {
  media: MediaRecord[]
  audio: MediaRecord[]
  onInsertToken: (ref: ResourceRef) => void
  /** 拖入导入成功后刷新列表（列表数据在工作室页持有） */
  onImport: () => void
}

function fmtSec(sec?: number): string {
  if (!sec) return ''
  return sec >= 60
    ? `${Math.floor(sec / 60)}:${(sec % 60).toFixed(0).padStart(2, '0')}`
    : `${sec.toFixed(1)}s`
}

function ResourceList({
  items,
  showLine,
  empty,
  emptyTitle,
  onInsertToken
}: {
  items: MediaRecord[]
  /** true = 配音产物：主文案显示台词，文件名收进悬浮 */
  showLine: boolean
  empty: string
  /** 空状态展示型英文字标（Anton，中文说明留在 empty） */
  emptyTitle: string
  onInsertToken: (ref: ResourceRef) => void
}): React.JSX.Element {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {items.length === 0 ? (
        <p className="rounded border border-dashed p-2 text-center text-[10px] text-muted-foreground">
          <EmptyMediaArt className="mx-auto mb-1 h-10 w-auto text-primary/50" />
          <span className="font-display mb-0.5 block text-sm tracking-wide opacity-70">
            {emptyTitle}
          </span>
          {empty}
        </p>
      ) : (
        <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
          {items.map((m) => {
            const line = showLine ? (m.line ?? '') : ''
            const token = serializeToken('media', m.ref)
            const hint = `引用 ${token}`
            return (
              <li key={m.file} className="flex items-stretch">
                <button
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', token)
                    e.dataTransfer.effectAllowed = 'copy'
                  }}
                  onClick={() => onInsertToken({ kind: 'media', value: m.ref })}
                  title={
                    showLine
                      ? `${line ? `台词：${line}\n` : ''}${hint}｜点击或拖到指令框生成引用`
                      : `${m.ref}｜点击或拖到指令框生成引用`
                  }
                  className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 rounded-l-md border border-r-0 px-2 py-1 text-left text-[11px] transition-colors hover:border-primary active:cursor-grabbing"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {showLine && line ? line : m.file}
                  </span>
                  {showLine && m.voice && (
                    <span
                      className="shrink-0 rounded border border-primary/40 px-1 py-0.5 text-[9px] text-primary"
                      title={`配音来源：${m.voice.provider}${m.voice.speaker ? `｜${m.voice.speaker}` : ''}`}
                    >
                      {m.voice.provider}
                      {m.voice.speaker
                        ? `｜${voiceLabelOf(m.voice.provider, m.voice.speaker).split('（')[0]}`
                        : ''}
                    </span>
                  )}
                  <span className="font-display shrink-0 text-[10px] text-muted-foreground">
                    {m.durationSec ? fmtSec(m.durationSec) : (m.error ?? '')}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="插入引用"
                  title="插入引用到指令框"
                  onClick={() => onInsertToken({ kind: 'media', value: m.ref })}
                  className="rounded-r-md border px-1.5 text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
                >
                  <IconPlus size={12} stroke={1.8} />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export function ResourcePanel({
  media,
  audio,
  onInsertToken,
  onImport
}: ResourcePanelProps): React.JSX.Element {
  const [tab, setTab] = useState<'media' | 'audio'>('media')
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  /** 文件直接拖进资源区 = 复制一份进工程 media/（路径经 preload 的 webUtils 桥） */
  const importFiles = async (files: FileList): Promise<void> => {
    const paths = Array.from(files)
      .map((f) => window.api?.getPathForFile?.(f))
      .filter((p): p is string => Boolean(p))
    if (paths.length === 0) return
    setBusy(true)
    setErr('')
    try {
      for (const p of paths) await projectsApi.importMedia(p)
      onImport()
      setTab('media')
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      className={`flex min-h-0 flex-1 flex-col gap-2 rounded-lg card-glass p-3 transition-colors ${
        dragOver ? 'border-primary ring-1 ring-primary' : ''
      }`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return // token 拖拽走原逻辑，不拦
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        if (e.dataTransfer.files.length === 0) return
        e.preventDefault()
        setDragOver(false)
        void importFiles(e.dataTransfer.files)
      }}
    >
      <div className="flex shrink-0 items-center gap-1.5">
        <h2 className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
          {/* IconFolders：素材箱的意象——IconMovie 是场记板，跟编辑器头部的那个撞了 */}
          <IconFolders size={15} stroke={1.8} /> 资源区
        </h2>
        <div className="ml-auto flex items-center gap-0.5 rounded-md border p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setTab('media')}
            className={`rounded px-2 py-0.5 transition-colors ${
              tab === 'media'
                ? 'bg-accent font-medium text-accent-foreground'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            素材（{media.length}）
          </button>
          <button
            type="button"
            onClick={() => setTab('audio')}
            className={`rounded px-2 py-0.5 transition-colors ${
              tab === 'audio'
                ? 'bg-accent font-medium text-accent-foreground'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            配音（{audio.length}）
          </button>
        </div>
      </div>

      {busy && <p className="shrink-0 text-[10px] text-muted-foreground">导入中…</p>}
      {err && (
        <p className="flex shrink-0 items-start gap-1 text-[10px] text-destructive">
          <IconAlertTriangle size={11} className="mt-0.5 shrink-0" stroke={1.8} />
          <span className="min-w-0 break-all">{err}</span>
        </p>
      )}

      {tab === 'media' ? (
        <ResourceList
          items={media}
          showLine={false}
          empty="拖入素材到此处可复制到工程目录"
          emptyTitle="NO MEDIA"
          onInsertToken={onInsertToken}
        />
      ) : (
        <ResourceList
          items={audio}
          showLine
          empty="配音后的台词会出现在这里（文件名太机器，不给你看）"
          emptyTitle="NO AUDIO"
          onInsertToken={onInsertToken}
        />
      )}
    </section>
  )
}
