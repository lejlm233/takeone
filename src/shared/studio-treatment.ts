/**
 * 导演案（S1 treatment）的契约：模板 + 完整性检查。
 *
 * 为什么要有硬结构：P1/P2 的教训是「检查不到的东西等于没做」。treatment 不是散文，
 * 它得能被逐项核对——受众、时长、节拍、逐镜意图、签名镜头、声音设计、字幕策略。
 * AI 可以写得短，但七项都得在，且每项有内容。
 */
export const TREATMENT_FILE_NAME = 'treatment.md'

export const TREATMENT_SECTIONS = [
  '受众',
  '时长',
  '节拍',
  '逐镜',
  '签名镜头',
  '声音',
  '字幕'
] as const

export const TREATMENT_TEMPLATE = `# 导演案

## 受众
（谁看、在什么场景看、要记住哪一句话）

## 时长
（总长与节奏：几个段落、每段几秒）

## 节拍
（按秒数列：0–3s 钩子 / 3–10s 展开 / …）

## 逐镜
（镜号、时长、画面主体、构图、move、这一镜要说什么；混用时加 style 键名）

## 签名镜头
（整片只属于这个风格的一两个动作 / 图形语言）

## 声音
（配乐风格与铺底、音效家族、旁白口径、HOLDS / J-L cut）

## 字幕
（字号 / 位置 / 断行 / 每行字数；哪些句子不上字幕）
`

export function treatmentProblems(text: string): string[] {
  const body = text.trim()
  if (!body) return ['treatment.md 是空的']
  const problems: string[] = []
  for (const section of TREATMENT_SECTIONS) {
    const re = new RegExp(`^#{1,4}\\s*${section}\\s*$`, 'm')
    const hit = re.exec(body)
    if (!hit) {
      problems.push(`缺「## ${section}」一节`)
      continue
    }
    const rest = body.slice(hit.index + hit[0].length)
    const next = rest.search(/^#{1,4}\s+\S/m)
    const content = (next >= 0 ? rest.slice(0, next) : rest).trim()
    if (content.length < 8) problems.push(`「${section}」还没有内容`)
  }
  if (body.length < 240) problems.push(`全文只有 ${body.length} 字：太短，逐镜与声音设计写不出可执行的细节`)
  return problems
}
