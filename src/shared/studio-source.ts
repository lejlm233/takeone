/**
 * `read_studio_file` 回执的头部那句话（内部 AI 与 MCP 桥共用）。
 *
 * 为什么要一句话而不只是结构化字段：回文会被上限截断，模型得**先知道自己看到了什么**
 * （第几行到第几行、全文多少行、还剩多少、续读从哪开始），否则它会以为自己读完了整份文件，
 * 然后拿半截内容去整份覆盖——真机上就是这么把画面代码写丢的。
 */
export interface StudioSourceWindow {
  file: string
  lines: number
  bytes: number
  fromLine: number
  toLine: number
  truncated: boolean
}

export function studioSourceHead(r: StudioSourceWindow): string {
  return r.truncated
    ? `${r.file} 第 ${r.fromLine}-${r.toLine} 行（全文 ${r.lines} 行 / ${r.bytes}B）：还有 ${r.lines - r.toLine} 行没给，续读 fromLine=${r.toLine + 1}`
    : `${r.file} 全文 ${r.lines} 行 / ${r.bytes}B（第 ${r.fromLine}-${r.toLine} 行）`
}
