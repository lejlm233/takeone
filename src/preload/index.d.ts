import { ElectronAPI } from '@electron-toolkit/preload'

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      /** 主进程回环 HTTP API 端口；null = 未注入（renderer 直开浏览器调试时） */
      backendPort: number | null
      /** 运行平台（process.platform）；'darwin' 时标题栏改用系统交通灯布局 */
      platform: string
      selectDirectory: () => Promise<string | null>
      /** 在系统文件管理器里打开一个文件夹（输出目录）；返回错误串或 null=成功 */
      openFolder: (path: string) => Promise<string | null>
      getPathForFile: (file: File) => string
      windowControls: {
        minimize: () => void
        toggleMaximize: () => void
        close: () => void
        /** 订阅最大化状态变化；返回退订函数 */
        onMaximizeState: (cb: (maximized: boolean) => void) => () => void
      }
      /** 主进程要求切到应用工作台（open_workspace 触发）；返回退订函数 */
      onForceEditor: (cb: () => void) => () => void
      /** 鹿溪助手导航：home / editor / settings / inspiration */
      onNavigate: (cb: (target: string) => void) => () => void
      /** 鹿溪助手投了交接卡：编辑器接这一帧 */
      onAssistantHandoff: (cb: () => void) => () => void
      /**
       * 外部起的会话（HTTP / MCP / 助手）：把会话镜子切到那个工程并挂事件流。
       * payload = { runId, dir }；返回退订函数。
       */
      onAgentRunStarted: (cb: (info: { runId: string; dir: string | null }) => void) => () => void
      /**
       * 灵感库落盘了（内外部 AI 与弹窗自己的写都算）：弹窗收到就重读，不必等下一次交互。
       * 返回退订函数。
       */
      onInspirationsChanged: (cb: () => void) => () => void
      /**
       * 登录态变更（主进程事实源推送）：收到即整体替换本页 account state。
       * payload 形状见 shared/account.ts 的 accountStateSchema。返回退订函数。
       */
      onAccountChanged: (cb: (state: unknown) => void) => () => void
      /**
       * 热力图数据变更（出片/导入计数、云端同步覆盖后推送）：收到即重拉 /usage/heatmap。
       * 无 payload。返回退订函数。
       */
      onUsageChanged: (cb: () => void) => () => void
    }
  }
}
