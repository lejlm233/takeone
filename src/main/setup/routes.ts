/**
 * M1 三条路由挂到 LoopbackApi（全局不变量 5：renderer / MCP / CLI 同一 HTTP 入口）。
 * GET  /setup/status    缺依赖首屏闸门
 * GET  /setup/preflight 用户事实报告
 * POST /setup/install   SSE 进度（单任务互斥；刷新后重挂补看快照）
 * POST /tts/test        配音工具连通性测试（设置页按钮；不走工程，不落盘）
 */
import { z } from 'zod'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fail, writeJson, readJsonBody, type LoopbackApi } from '../http.ts'
import { probeStatus } from './deps.ts'
import { gatherPreflight, type PreflightCtx } from './preflight.ts'
import { SetupInstaller } from './installer.ts'
import type { InstallEvent } from '../../shared/setup-protocol.ts'
import { TTS_PROVIDERS, type TtsSettings } from '../../shared/settings-schema.ts'
import { synthSpeech } from '../tts/provider.ts'

export interface SetupRoutesCtx extends PreflightCtx {
  userDataDir: string
  /** 配音设置（/tts/test 用）：provider 可被请求覆盖 */
  getTts: () => TtsSettings
}

export function registerSetupRoutes(api: LoopbackApi, ctx: SetupRoutesCtx): void {
  const installer = new SetupInstaller()

  api.register('GET', '/setup/status', (_req, res) => {
    writeJson(
      res,
      200,
      probeStatus({ userDataDir: ctx.userDataDir, pathEnv: process.env.PATH ?? '' })
    )
  })

  api.register('GET', '/setup/preflight', async (_req, res) => {
    writeJson(res, 200, await gatherPreflight(ctx))
  })

  api.register('POST', '/setup/install', async (req: IncomingMessage, res: ServerResponse) => {
    // 设置页逐项下载带 {depId}；首启闸门不带 body，按「只补 required」旧口径走
    const body = await readJsonBody(req).catch(() => ({}))
    const parsed = z.object({ depId: z.string().optional() }).safeParse(body)
    const depId = parsed.success ? parsed.data.depId : undefined
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'access-control-allow-origin': '*'
    })
    let closed = false
    const send = (e: InstallEvent): void => {
      if (closed) return
      res.write(`data: ${JSON.stringify(e)}\n\n`)
      if (e.kind === 'done' || e.kind === 'failed') {
        unsubscribe()
        res.end()
      }
    }
    const unsubscribe = installer.subscribe(send)

    if (installer.isRunning()) {
      // 重挂（renderer 刷新/重连）：不重开任务，补看快照后继续收实况
      for (const e of installer.snapshot()) send(e)
    } else {
      try {
        installer.start({ ...ctx, depId })
      } catch (e) {
        send({ kind: 'failed', reason: e instanceof Error ? e.message : String(e) })
      }
    }
    req.on('close', () => {
      closed = true
      unsubscribe()
    })
  })

  /** 配音测试：合成一小段但不落盘、不进工程——设置页「测试」按钮验证某档工具能不能用 */
  api.register('POST', '/tts/test', async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const { provider } = z
        .object({ provider: z.enum(TTS_PROVIDERS) })
        .parse(await readJsonBody(req))
      const ttsSettings = { ...ctx.getTts(), provider }
      const voice =
        provider === 'edge'
          ? (ttsSettings.edgeVoice ?? ttsSettings.voice)
          : provider === 'doubao'
            ? (ttsSettings.doubaoSpeaker ?? ttsSettings.voice)
            : ttsSettings.voice
      const audio = await synthSpeech(
        { text: '你好，这是一段配音连通性测试。', voice },
        ttsSettings
      )
      const lastWord = audio.words?.[audio.words.length - 1]?.end
      // 音频原样带回（base64，内存里走，不落盘）：设置页当场播放，「测试」要听得见
      writeJson(res, 200, {
        ok: true,
        provider,
        bytes: audio.buffer.length,
        words: audio.words?.length ?? 0,
        audioBase64: audio.buffer.toString('base64'),
        mime: audio.ext === 'wav' ? 'audio/wav' : 'audio/mpeg',
        ...(lastWord !== undefined ? { speechSec: Math.round(lastWord * 100) / 100 } : {}),
        ...(voice ? { voice } : {})
      })
    } catch (e) {
      fail(res, e)
    }
  })
}
