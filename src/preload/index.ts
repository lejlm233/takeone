import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// 主进程在创建窗口时经 additionalArguments 注入回环 API 端口
const portArg = process.argv.find((a) => a.startsWith('--takeone-port='))
const rawPort = portArg ? Number(portArg.slice('--takeone-port='.length)) : 0

// Custom APIs for renderer
const api = {
  backendPort: rawPort > 0 && Number.isInteger(rawPort) ? rawPort : null,
  /** 运行平台（主进程）；标题栏按 darwin 分支让位给系统交通灯，避免和自绘按钮撞车 */
  platform: process.platform,
  /** 目录选择对话框（窗口能力，非业务契约——业务全走 HTTP） */
  selectDirectory: (): Promise<string | null> => ipcRenderer.invoke('dialog:select-directory'),
  /** 在系统文件管理器里打开输出目录（Windows 资源管理器 / macOS Finder） */
  openFolder: (path: string): Promise<string | null> =>
    ipcRenderer.invoke('shell:open-folder', path),
  /** 拖拽取文件绝对路径（Electron 32 起 File.path 已废，必须走 webUtils） */
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  /** 自绘标题栏的窗口控制；onMaximizeState 返回退订函数 */
  windowControls: {
    minimize: (): void => ipcRenderer.send('win:minimize'),
    toggleMaximize: (): void => ipcRenderer.send('win:toggle-maximize'),
    close: (): void => ipcRenderer.send('win:close'),
    onMaximizeState: (cb: (maximized: boolean) => void): (() => void) => {
      const listener = (_e: Electron.IpcRendererEvent, maximized: boolean): void => cb(maximized)
      ipcRenderer.on('win:maximize-state', listener)
      return () => ipcRenderer.removeListener('win:maximize-state', listener)
    }
  },
  /** 主进程要求把主窗口导进应用工作台（MCP/内部 AI 的 open_workspace 触发）；返回退订函数 */
  onForceEditor: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('nav:editor', listener)
    return () => ipcRenderer.removeListener('nav:editor', listener)
  },
  /** 鹿溪助手的导航：切到 home / editor / settings / inspiration */
  onNavigate: (cb: (target: string) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, target: string): void => cb(target)
    ipcRenderer.on('nav:page', listener)
    return () => ipcRenderer.removeListener('nav:page', listener)
  },
  /** 鹿溪助手往工程会话投了交接卡：编辑器打开事件镜像去接这一帧 */
  onAssistantHandoff: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('assistant:handoff', listener)
    return () => ipcRenderer.removeListener('assistant:handoff', listener)
  },
  /**
   * 主会话在外部（HTTP / MCP / 助手）起了新 run：渲染层把镜子切到那个工程并接上事件流。
   * 没有这条广播时帧只落盘，用户要重新进工程才看得见。
   */
  onAgentRunStarted: (cb: (info: { runId: string; dir: string | null }) => void): (() => void) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      info: { runId: string; dir: string | null }
    ): void => cb(info)
    ipcRenderer.on('agent:run-started', listener)
    return () => ipcRenderer.removeListener('agent:run-started', listener)
  },
  /**
   * 灵感库落盘广播。外接 AI 走 MCP 写盘时弹窗没有任何轮询可依，
   * 只靠会话帧流触发的话「AI 说写好了、界面不动、重开才看见」——直接推事件。
   */
  onInspirationsChanged: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('inspirations:changed', listener)
    return () => ipcRenderer.removeListener('inspirations:changed', listener)
  },
  /**
   * 登录态变更广播（主进程是事实源）：设置页登出/换号后，不卸载的首页立刻回到
   * 未登录——两页各持一份 state，没有这条推送就各自为政。payload 是新的 AccountState。
   */
  onAccountChanged: (cb: (state: unknown) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, state: unknown): void => cb(state)
    ipcRenderer.on('account:changed', listener)
    return () => ipcRenderer.removeListener('account:changed', listener)
  },
  /**
   * 热力图数据变更广播（出片成功/导入素材计数、云端同步覆盖后都会发）：
   * 开着设置·账号页时格子实时跟新。payload 为空，收到后拉一次 /usage/heatmap。
   */
  onUsageChanged: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('usage:changed', listener)
    return () => ipcRenderer.removeListener('usage:changed', listener)
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
