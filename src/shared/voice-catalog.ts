/**
 * 配音音色目录（纯数据单源）：设置页展示 + 任务卡注入，让用户和 AI 都知道
 * 「能用什么工具、什么音色配音」。人说话用中文名（如「Edge 的慧慧」），
 * AI 拿着这份表把俗称解析成 voice id；解析不出就如实问用户，不要瞎猜。
 * node-free：主进程、renderer、node:test 直吃。
 *
 * 诚实边界：两边都是**人工筛的常用子集**，不是全量。Edge 完整表见微软 Speech
 * 文档；豆包完整表见火山「豆包语音合成模型 2.0 音色列表」，这里只留出片常用的
 * 那些——清单外的音色照样能用，直接把 voice_type 填进设置页即可。
 */
import type { TtsSettings } from './settings-schema.ts'

export interface VoiceEntry {
  /** 对人说话用的名字（进 chips 与卡片） */
  label: string
  /** 传给 TTS 的 voice id（Edge = neural 全名；豆包 = voice_type） */
  id: string
  lang: string
  gender: 'female' | 'male'
}

export interface VoiceToolSpec {
  id: TtsSettings['provider']
  name: string
  /** 一句话说明这个工具适合什么场合 */
  note: string
  /** 无音色目录的档位（http/silent）为空 */
  voices: VoiceEntry[]
  /** 音色清单的诚实边界说明 */
  voicesNote?: string
}

/**
 * 豆包 2.0 常用音色（`*_uranus_bigtts`，resource id 用 seed-tts-2.0）。
 * 挑的是出片最常点到的通用 / 角色 / 解说 / 多语种四类；命名逐字照官方文档，
 * 别自己缩写，合成时这一串就是要传的 voice_type。
 */
const DOUBAO_VOICES: VoiceEntry[] = [
  // 通用女声
  { label: '小何', id: 'zh_female_xiaohe_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: 'Vivi', id: 'zh_female_vv_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '清新女声', id: 'zh_female_qingxinnvsheng_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '甜美桃子', id: 'zh_female_tianmeitaozi_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '爽快思思', id: 'zh_female_shuangkuaisisi_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '邻家女孩', id: 'zh_female_linjianvhai_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '流畅女声', id: 'zh_female_liuchangnv_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '魅力女友', id: 'zh_female_meilinvyou_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '高冷御姐', id: 'zh_female_gaolengyujie_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '温柔淑女', id: 'zh_female_wenroushunv_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '知性灿灿', id: 'zh_female_cancan_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '暖阳女声', id: 'zh_female_kefunvsheng_uranus_bigtts', lang: 'zh', gender: 'female' },
  // 角色 / 场景女声
  { label: '撒娇学妹', id: 'zh_female_sajiaoxuemei_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '鸡汤女', id: 'zh_female_jitangnv_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '武则天', id: 'zh_female_wuzetian_uranus_bigtts', lang: 'zh', gender: 'female' },
  { label: '少儿故事', id: 'zh_female_shaoergushi_uranus_bigtts', lang: 'zh', gender: 'female' },
  // 通用男声
  { label: '云舟', id: 'zh_male_m191_uranus_bigtts', lang: 'zh', gender: 'male' },
  { label: '小天', id: 'zh_male_taocheng_uranus_bigtts', lang: 'zh', gender: 'male' },
  { label: '刘飞', id: 'zh_male_liufei_uranus_bigtts', lang: 'zh', gender: 'male' },
  { label: '少年梓辛', id: 'zh_male_shaonianzixin_uranus_bigtts', lang: 'zh', gender: 'male' },
  { label: '儒雅逸辰', id: 'zh_male_ruyayichen_uranus_bigtts', lang: 'zh', gender: 'male' },
  { label: '东方浩然', id: 'zh_male_dongfanghaoran_uranus_bigtts', lang: 'zh', gender: 'male' },
  { label: '大壹', id: 'zh_male_dayi_uranus_bigtts', lang: 'zh', gender: 'male' },
  { label: '温暖阿虎', id: 'zh_male_wennuanahu_uranus_bigtts', lang: 'zh', gender: 'male' },
  // 解说 / 角色男声
  { label: '解说小明', id: 'zh_male_jieshuoxiaoming_uranus_bigtts', lang: 'zh', gender: 'male' },
  { label: '悬疑解说', id: 'zh_male_xuanyijieshuo_uranus_bigtts', lang: 'zh', gender: 'male' },
  { label: '四郎', id: 'zh_male_silang_uranus_bigtts', lang: 'zh', gender: 'male' },
  { label: '猴哥', id: 'zh_male_sunwukong_uranus_bigtts', lang: 'zh', gender: 'male' },
  { label: '奶气萌娃', id: 'zh_male_naiqimengwa_uranus_bigtts', lang: 'zh', gender: 'male' },
  // 多语种 / 中英
  { label: 'Tim', id: 'en_male_tim_uranus_bigtts', lang: 'en', gender: 'male' },
  { label: 'Dacey', id: 'en_female_dacey_uranus_bigtts', lang: 'en', gender: 'female' },
  { label: 'Tina 老师', id: 'zh_female_yingyujiaoxue_uranus_bigtts', lang: 'zh', gender: 'female' }
]

export const VOICE_TOOLS: VoiceToolSpec[] = [
  {
    id: 'edge',
    name: 'Edge（免费快档）',
    note: '微软神经语音，免费、带词级时间戳——跑 demo / 参考片首选',
    voicesNote: '常用子集，完整音色见微软 Speech 文档；对 AI 说中文名即可，它会解析成 id',
    voices: [
      { label: '晓晓', id: 'zh-CN-XiaoxiaoNeural', lang: 'zh-CN', gender: 'female' },
      { label: '晓伊', id: 'zh-CN-XiaoyiNeural', lang: 'zh-CN', gender: 'female' },
      { label: '晓涵', id: 'zh-CN-XiaohanNeural', lang: 'zh-CN', gender: 'female' },
      { label: '晓萱', id: 'zh-CN-XiaoxuanNeural', lang: 'zh-CN', gender: 'female' },
      { label: '云希', id: 'zh-CN-YunxiNeural', lang: 'zh-CN', gender: 'male' },
      { label: '云健', id: 'zh-CN-YunjianNeural', lang: 'zh-CN', gender: 'male' },
      { label: '云扬', id: 'zh-CN-YunyangNeural', lang: 'zh-CN', gender: 'male' },
      { label: '云野', id: 'zh-CN-YunyeNeural', lang: 'zh-CN', gender: 'male' }
    ]
  },
  {
    id: 'doubao',
    name: '豆包云（正式档）',
    note: '火山引擎 v3 流式，音色更丰富——出成片前的正式配音；需在下方配置 API Key',
    voicesNote:
      '豆包 2.0 常用音色（resource id = seed-tts-2.0），完整表见火山官方文档；清单外直接把 voice_type 填进设置页',
    voices: DOUBAO_VOICES
  },
  {
    id: 'silent',
    name: '静音（无 key 空跑）',
    note: '真实时长静音 + 确定性词表——没网没 key 时搭结构用',
    voices: []
  },
  {
    id: 'http',
    name: '外置 HTTP',
    note: '自托管/内网 TTS 服务，POST {text, voice} 收音频流',
    voices: []
  }
]

/** 配音来源展示：speaker id → 对人中文名（查不到给原文） */
export function voiceLabelOf(provider: string, speaker: string | undefined): string {
  if (!speaker) return provider
  const tool = VOICE_TOOLS.find((t) => t.id === provider)
  const hit = tool?.voices.find((v) => v.id === speaker || v.label === speaker)
  return hit ? `${hit.label}（${speaker}）` : speaker
}
