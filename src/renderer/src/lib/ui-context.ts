/**
 * 渲染层 → 主进程的界面快照上报。
 * 页面由 App 报告，焦点由 StudioPage 报告，合并后节流 POST /ui/context。
 * 失败静默：助手读不到就如实说不知道，不能因为上报失败挡住页面。
 */
import type { UiPage } from '../../../shared/ui-context.ts'
import { backendBase } from './backend'

let latest: {
  page: UiPage
  dialog: string | null
  projectDir: string | null
  focus: { sec: number; playing: boolean; selected: string | null } | null
  subject: string | null
} = { page: 'home', dialog: null, projectDir: null, focus: null, subject: null }

let timer: ReturnType<typeof setTimeout> | null = null

function flush(): void {
  timer = null
  void fetch(`${backendBase()}/ui/context`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(latest)
  }).catch(() => undefined)
}

/** 合并补丁并节流上报（400ms；连续拖动播放头不会打爆回环） */
export function reportUi(patch: Partial<typeof latest>): void {
  latest = { ...latest, ...patch }
  if (timer) return
  timer = setTimeout(flush, 400)
}
