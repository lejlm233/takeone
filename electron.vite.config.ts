import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { loopbackProxy } from './src/renderer/loopback-proxy'

export default defineConfig({
  main: {
    // ws 内部按需探测可选原生依赖，打包器解析不到会报错；主进程运行时直接 require 更稳。
    // pi 是 ESM-only：静态引进 CJS 包会撞 ERR_PACKAGE_PATH_NOT_EXPORTED，运行期由 agent/pi.ts
    // 用原生 import() 按绝对路径装载——所以标记成 external，让 bundler 别碰它。
    build: {
      rollupOptions: {
        external: ['ws', '@earendil-works/pi-agent-core', '@earendil-works/pi-ai']
      },
      // 工程在同步盘（D:\SYNC）上 inotify 不可靠：不轮询 = 改了主进程不重启，每轮都得手动杀树。
      // vite 8 是 rolldown 内核：build.watch 走 rolldown WatcherOptions，轮询参数在 watcher 子对象、
      // interval 叫 pollInterval；compareContentsForPolling 兜底同步盘 mtime 不可信。
      watch: { watcher: { usePolling: true, pollInterval: 400, compareContentsForPolling: true } }
    }
  },
  preload: {
    build: {
      watch: { watcher: { usePolling: true, pollInterval: 400, compareContentsForPolling: true } }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src')
      }
    },
    server: {
      // 同理：同步盘上 renderer 的 HMR watcher 也失灵（改了不热更，得手点硬刷新）。
      // server.watch 仍是 chokidar 式 WatchOptions：usePolling/interval 在顶层。
      watch: { usePolling: true, interval: 400 }
    },
    plugins: [react(), loopbackProxy()]
  }
})
