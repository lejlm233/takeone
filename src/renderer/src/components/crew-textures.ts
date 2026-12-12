/**
 * 六张立绘的「内联 data URL」，专供 WebGL 纹理上传。
 *
 * 为什么必须另导一份：打包态 renderer 从 file:// 加载，Chromium 把 file:// 下的图片
 * 视为跨源资源，`texImage2D(..., HTMLImageElement)` 会抛 SecurityError，发丝流动整片失效。
 * Vite 的 `?inline` 在构建期把**同一张** webp 编成 base64 data URL 塞进 JS；图片数据来自
 * 内存而不是文件系统，天然 origin-clean，不依赖 CSP、asar 解包或 file:// 访问权限。
 *
 * 显示仍走 crew-cards.ts 里六个 `new URL(..., import.meta.url)` 的文件 URL：静态图能走
 * 浏览器缓存与解码缓存，只有真的要跑 shader 的那张卡才吃这份内联副本。两份图同源同字节，
 * 不会出现静态图与发丝流动对不上的情况。
 *
 * 单独成文件的原因：test/settings-crew.test.ts 用 `node --test` 直接 import crew-cards.ts，
 * 把 `?inline` 资源导入塞进数据层会让 Node 解析不了 .webp，整组测试挂掉。
 * 所以本模块只被 renderer 侧的 CrewCards.tsx 引用，门禁按文本比对守卫。
 *
 * 体积口径：六张立绘加六张蒙版合计约 2.9 MB，base64 后约 3.8 MB，是刻意换来的打包态确定性。
 * 换图时记得重算这一行——立绘是 1024-1557 宽的重绘稿，比早期 662-820 宽的小图大一倍多。
 */
import { CHIEF_ROLE_ID } from '../../../shared/settings-schema.ts'
import type { CrewRoleId } from '../pages/crew-cards'
import planner from '../assets/roles/planner.webp?inline'
import artist from '../assets/roles/artist.webp?inline'
import supervisor from '../assets/roles/supervisor.webp?inline'
import reviewer from '../assets/roles/reviewer.webp?inline'
import mixer from '../assets/roles/mixer.webp?inline'
import editor from '../assets/roles/editor.webp?inline'

/** 键是角色 id（总编是 'chief'，立绘文件名叫 supervisor），不依赖卡组顺序 */
export const CREW_TEXTURES: Record<CrewRoleId, string> = {
  planner,
  artist,
  [CHIEF_ROLE_ID]: supervisor,
  reviewer,
  mixer,
  editor
}

/**
 * 头发蒙版（白 = 允许流动）的内联副本，与立绘同一条规则：
 * 打包态只有 data URL 能当 WebGL 纹理。
 *
 * 为什么用 glob 而不是逐张 import：蒙版是后补的，`tools/hair-mask-editor.html` 画一张才有
 * 一张（导出压缩包解开就是 `xxx.webp` + `xxx-hair.webp`）。写死六条 import 会在文件还没画
 * 出来时直接构建失败；glob 只把**已存在**的收进来，没有的键在运行时不出现，着色器退回
 * 程序化近似，卡面照常。
 */
const MASK_MODULES = import.meta.glob('../assets/roles/*-hair.webp', {
  eager: true,
  query: '?inline',
  import: 'default'
}) as Record<string, string>

/** 角色 id -> 立绘文件名（与上面 CREW_TEXTURES 的对应关系必须一致） */
const PORTRAIT_FILE: Record<CrewRoleId, string> = {
  planner: 'planner',
  artist: 'artist',
  [CHIEF_ROLE_ID]: 'supervisor',
  reviewer: 'reviewer',
  mixer: 'mixer',
  editor: 'editor'
}

export const CREW_MASKS: Partial<Record<CrewRoleId, string>> = {}
for (const [id, file] of Object.entries(PORTRAIT_FILE) as [CrewRoleId, string][]) {
  const inlined = MASK_MODULES[`../assets/roles/${file}-hair.webp`]
  if (inlined) CREW_MASKS[id] = inlined
}
