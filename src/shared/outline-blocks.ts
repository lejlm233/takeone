/**
 * 大纲的「块」表示：界面上不讲 markdown，只讲段落 / 标题 / 序号 / 分隔线。
 *
 * 为什么还要这一层：大纲最终存在 `inspiration.outline` 这个纯文本字段里，AI 用
 * `update_inspiration` 读写它、「带入指令框」也把它整段抄给 AI。所以底层必须是 markdown
 * 文本，界面上那套按钮只是给这份文本换一种写法。两边的翻译就集中在这里，别在组件里各写一套。
 *
 * 两条纪律：
 * 1. 认不出的行一律当正文原样保留——绝不因为看不懂就把用户写的字吞掉；
 * 2. 反序列化要幂等：parse(serialize(blocks)) 得到的块与原来一致，来回点按钮不会越改越乱。
 */

export type OutlineBlockType = 'p' | 'h1' | 'h2' | 'li' | 'hr'

export interface OutlineBlock {
  type: OutlineBlockType
  text: string
}

/** 逐行读成块 */
export function parseOutline(text: string): OutlineBlock[] {
  if (!text.trim()) return [{ type: 'p', text: '' }]
  return text.split('\n').map((line) => {
    const t = line.trim()
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(t)) return { type: 'hr', text: '' }
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) return { type: h[1].length <= 1 ? 'h1' : 'h2', text: h[2] }
    const li = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (li) return { type: 'li', text: li[1] }
    return { type: 'p', text: line }
  })
}

/** 块读回 markdown：连续序号块自动重编号，分隔线与标题按标准语法写 */
export function serializeOutline(blocks: OutlineBlock[]): string {
  let n = 0
  return blocks
    .map((b) => {
      if (b.type === 'hr') {
        n = 0
        return '---'
      }
      if (b.type === 'h1') {
        n = 0
        return `# ${b.text}`
      }
      if (b.type === 'h2') {
        n = 0
        return `## ${b.text}`
      }
      if (b.type === 'li') {
        n += 1
        return `${n}. ${b.text}`
      }
      n = 0
      return b.text
    })
    .join('\n')
}

/** 每一行该显示的序号（非序号块给 0）：与 serializeOutline 的重编号口径一致 */
export function outlineLiNumbers(blocks: OutlineBlock[]): number[] {
  const out: number[] = []
  let n = 0
  for (const b of blocks) {
    n = b.type === 'li' ? n + 1 : 0
    out.push(n)
  }
  return out
}

/** 一次块编辑的结果：新块表 + 编辑后焦点该落在哪一块（-1 = 上下文里没有可放光标的文本块） */
export interface OutlineEdit {
  blocks: OutlineBlock[]
  focus: number
  /** 焦点块里的光标位置；缺省 = 落到文字末尾 */
  caret?: number
}

/**
 * 回车：在当前段之后插一个空正文段，焦点落到新段开头。
 * 界面上不再有「加一段」按钮——多出来的段就靠这一下回车和下面的退格来回。
 */
export function insertParagraphAfter(blocks: OutlineBlock[], index: number): OutlineEdit {
  const at = Math.min(Math.max(index + 1, 0), blocks.length)
  const next = [
    ...blocks.slice(0, at),
    { type: 'p', text: '' } as OutlineBlock,
    ...blocks.slice(at)
  ]
  return { blocks: next, focus: at, caret: 0 }
}

/** 从 index 往前找最近一个能放光标的块（分隔线没有输入框，跳过），没有则 -1 */
function focusBefore(blocks: OutlineBlock[], index: number): number {
  for (let i = Math.min(index, blocks.length) - 1; i >= 0; i--) {
    if (blocks[i].type !== 'hr') return i
  }
  return -1
}

/**
 * 退格（光标在本段开头时）：空段整段删掉，有文字则并进上一段。
 * 返回 null = 这次按键不该拦（首段、或上一段是分隔线——线得用户自己删）。
 *
 * 这是「回车加出来的段能退回」的那一半：只给回车不给退格，用户加了空段就删不掉，
 * 只能把整份大纲改乱重写。
 */
export function mergeBackward(blocks: OutlineBlock[], index: number): OutlineEdit | null {
  if (index <= 0 || index >= blocks.length) return null
  const cur = blocks[index]
  const prev = blocks[index - 1]
  if (!cur.text) {
    const next = blocks.filter((_, i) => i !== index)
    /* 删空之后整份大纲不能是空数组：界面要有地方继续写 */
    if (!next.length) return { blocks: [{ type: 'p', text: '' }], focus: 0, caret: 0 }
    const before = focusBefore(next, index)
    /* 前面全是分隔线时往后找：焦点总得有个落点，不能凭空消失 */
    return { blocks: next, focus: before >= 0 ? before : next.findIndex((b) => b.type !== 'hr') }
  }
  if (prev.type === 'hr') return null
  const caret = prev.text.length
  return {
    blocks: [
      ...blocks.slice(0, index - 1),
      { ...prev, text: prev.text + cur.text },
      ...blocks.slice(index + 1)
    ],
    focus: index - 1,
    caret
  }
}
