/**
 * 设置页「角色」的展示数据：官网 02 THE CREW 那六张街机选人卡搬进客户端。
 *
 * 单源纪律：姓名 / 职位 / MBTI / 人设一律读 `shared/agent-contract.ts` 的角色注册表，
 * 总编的 id 与职位读 `shared/settings-schema.ts`——这里只补**纯展示**字段
 * （英文岗位、职责一句话、色调、立绘），绝不另写一份人设。
 *
 * 立绘随包分发：六张 webp 放在 `src/renderer/src/assets/roles/`，用
 * `new URL(..., import.meta.url)` 让 Vite 把资源与 chunk 的相对位置一起算好。
 * 打包态 renderer 走 file://，绝对路径会转义到盘根，不能用 `/roles/xxx.webp`。
 * 图是本项目 LUXI 自绘的角色形象（与官网仓库 takeone-website 的 assets/img/roles 同一份），非第三方素材。
 *
 * 注意：这里的文件 URL 只用于 `<img>` 静态显示。WebGL 纹理另有一份同源 data URL
 * （components/crew-textures.ts，由 Vite `?inline` 从同一批 webp 编码），因为 file://
 * 图片不能直接上传为纹理。本文件必须保持「零资源 import」，node --test 会直接 import 它。
 */
import {
  AGENT_ROLE_CARDS,
  agentRoleCard,
  type AgentSubRole
} from '../../../shared/agent-contract.ts'
import { CHIEF_ROLE_ID, CHIEF_ROLE_LABEL } from '../../../shared/settings-schema.ts'

export type CrewRoleId = typeof CHIEF_ROLE_ID | AgentSubRole

export interface CrewCard {
  id: CrewRoleId
  /** 英文岗位：卡顶的终端风小标签 */
  en: string
  name: string
  label: string
  /** 四字母；注册表里是「ENTJ（主人公）」，卡面只显示前四个字母 */
  mbti: string
  /** 完整人设（含括号里的类型名），悬浮提示用；卡面台词是它加书名号与句号 */
  persona: string
  /** 卡面台词：hover / 选中时展开 */
  quote: string
  /** 卡面职责：hover / 选中时展开 */
  note: string
  /** 街机选人的角色色，只用在选中描边的一点点高光上 */
  tone: string
  /** 同色的 RGB 三元组：底部灯光渐变要 rgba()，与官网 --tone-rgb 同源 */
  toneRgb: string
  /** 立绘原始宽高比（如 '1184 / 2048'）：.crew-live 靠它定宽，破框才不会变形 */
  ar: string
  portrait: string
}

/**
 * 六个 URL 必须是**字面量**：Vite 的 assetImportMetaUrl 只在编译期认静态串，
 * 拼模板字符串会当场跳过转换，打包后 file:// 下就找不到图。
 */
const PORTRAITS: Record<string, string> = {
  planner: new URL('../assets/roles/planner.webp', import.meta.url).href,
  artist: new URL('../assets/roles/artist.webp', import.meta.url).href,
  supervisor: new URL('../assets/roles/supervisor.webp', import.meta.url).href,
  reviewer: new URL('../assets/roles/reviewer.webp', import.meta.url).href,
  mixer: new URL('../assets/roles/mixer.webp', import.meta.url).href,
  editor: new URL('../assets/roles/editor.webp', import.meta.url).href
}

/** 总编没有子角色注册表条目：人设与 service.ts 的 buildChiefPrompt 开场白同源 */
const CHIEF_PERSONA = '稳重的大姐姐，语气从容体贴、说一不二'

/** 官网 02 THE CREW 的排列顺序：策划、美术、总编居中、审核、混音师、剪辑 */
const DISPLAY: {
  id: CrewRoleId
  en: string
  note: string
  tone: string
  toneRgb: string
  ar: string
  file: string
}[] = [
  {
    id: 'planner',
    en: 'PLANNER',
    note: '定这条片说什么、按什么节拍说；逐段口播文案也是她写。',
    tone: '#f59e6b',
    toneRgb: '255, 138, 60',
    ar: '1184 / 2048',
    file: 'planner'
  },
  {
    id: 'artist',
    en: 'ARTIST',
    note: '从内置风格图鉴里挑技法定视觉方向，缺口点名，不默默造轮子。',
    tone: '#9fb8a3',
    toneRgb: '126, 210, 107',
    ar: '1024 / 2080',
    file: 'artist'
  },
  {
    id: CHIEF_ROLE_ID,
    en: 'SUPERVISOR',
    note: '统筹全程，画面与音频两域全通；交出任务书，也把任务分给五位专家。',
    tone: '#eab676',
    toneRgb: '230, 198, 92',
    ar: '1557 / 2693',
    file: 'supervisor'
  },
  {
    id: 'reviewer',
    en: 'REVIEWER',
    note: '只审不改：结论交回总编，绝不自动放行。',
    tone: '#a78bfa',
    toneRgb: '139, 92, 246',
    ar: '1056 / 2080',
    file: 'reviewer'
  },
  {
    id: 'mixer',
    en: 'MIXER',
    note: '音频域动手角色：配音、配乐、音效自己产，落点只认实测。',
    tone: '#7aa7e8',
    toneRgb: '84, 200, 232',
    ar: '1024 / 1678',
    file: 'mixer'
  },
  {
    id: 'editor',
    en: 'EDITOR',
    note: '画面域动手角色：只写画面源码，配音配乐一概不碰。',
    tone: '#8fc9a0',
    toneRgb: '168, 144, 122',
    ar: '1088 / 2048',
    file: 'editor'
  }
]

export const CREW_CARDS: CrewCard[] = DISPLAY.map((d) => {
  const card = d.id === CHIEF_ROLE_ID ? undefined : agentRoleCard(d.id as AgentSubRole)
  const persona = card?.persona ?? CHIEF_PERSONA
  return {
    id: d.id,
    en: d.en,
    name: card?.name ?? '鹿溪',
    label: card?.label ?? CHIEF_ROLE_LABEL,
    mbti: card?.mbti ?? 'ENTJ（指挥官）',
    persona,
    quote: `「${persona}。」`,
    note: d.note,
    tone: d.tone,
    toneRgb: d.toneRgb,
    ar: d.ar,
    portrait: PORTRAITS[d.file]
  }
})

/** 注册表里每增加/删掉一个子角色，这里必须同步补卡——由 settings-crew.test.ts 盯着 */
export const CREW_SUB_ROLE_IDS: AgentSubRole[] = AGENT_ROLE_CARDS.map((c) => c.id)

export function crewCard(id: CrewRoleId): CrewCard | undefined {
  return CREW_CARDS.find((c) => c.id === id)
}
