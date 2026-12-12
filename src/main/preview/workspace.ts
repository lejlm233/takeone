/**
 * 工作区导航（2026-11-17 收口）：`open_workspace` 只把主窗口切到工作台页，
 * 画面一律落在 StudioPage 监视器里，不启动任何第三方页面或服务进程。
 *
 * 曾经的 editor.mjs 沙箱/导出后端支线已整条删除：宿主没有调用点，留着只会让
 * 一个上游私有服务占着进程与端口。技能包现在只保留出片主链（scaffold/render/inspect…）。
 */
import { BrowserWindow } from 'electron'
import type { WorkspaceApi } from '../skills/build-routes.ts'

export class WorkspaceManager implements WorkspaceApi {
  private studioDir: string | null = null

  status(): { open: boolean; url: null } {
    return { open: Boolean(this.studioDir), url: null }
  }

  open(input: { studioDir: string }): { url: null } {
    this.studioDir = input.studioDir
    this.navigate()
    return { url: null }
  }

  /** 外部入口（MCP open_project）也要进工作台：直接推事件，不押 renderer 3s 轮询 */
  navigate(): void {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    try {
      win?.webContents.send('nav:editor', { studioDir: this.studioDir })
    } catch {
      // 窗口已销毁：下次 open 再补
    }
  }

  close(): void {
    this.studioDir = null
  }
}
