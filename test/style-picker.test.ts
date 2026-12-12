/**
 * 风格卡布局守卫（用户 2026-11-21 改版）：多列网格 + 上下滚动。
 * 旧版横向滚动（两行 + 左右滚 + 滚轮转横向）已整体撤掉，别再改回去。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const src = readFileSync(
  fileURLToPath(new URL('../src/renderer/src/components/StylePicker.tsx', import.meta.url)),
  'utf8'
)

test('风格卡列表：多列网格、行高固定、只纵向滚动', () => {
  assert.match(src, /grid-cols-\[repeat\(auto-fill,minmax\(168px,1fr\)\)\]/, '列宽自适应撑满容器')
  assert.match(src, /auto-rows-\[150px\]/, '行高固定，海报比例稳定')
  assert.match(src, /overflow-y-auto/, '纵向滚动')
  assert.doesNotMatch(src, /grid-flow-col/, '按列填的横向流是旧版，别再回来')
  assert.doesNotMatch(src, /auto-cols-\[220px\]/, '写死列宽的横向流是旧版')
  assert.doesNotMatch(src, /overflow-x-auto/, '不许再横向滚动')
  assert.doesNotMatch(src, /grid-cols-3/, '三列多行非滚动是更早的旧版')
})

test('风格卡交互：切分类回到顶部、给出纵向滚动提示', () => {
  assert.doesNotMatch(src, /scrollLeft \+= e\.deltaY/, '滚轮转横向的补丁随横向滚动一起撤掉')
  assert.match(src, /listRef\.current\.scrollTop = 0/, '切分类别停在上一类的中段')
  assert.match(src, /上下滚动查看/, '滚动方向要给文字提示')
})

test('卡片铺满行高：海报不拉伸、名称条仍压底、选中光画在 ::after 覆盖层', () => {
  assert.match(src, /h-full w-full object-cover/, '海报按行高铺满且不拉伸')
  assert.doesNotMatch(src, /aspect-video w-full object-cover/, '别再靠宽高比撑行高')
  assert.match(src, /inset-x-0 bottom-0 truncate/, '名称条照旧压在底部')
  assert.match(src, /selected-ring-inset/, '风格卡选中走专用内选中类')
  // 选中态只给类名，光本体在 main.css 的 ::after 覆盖层上——inset box-shadow 画在
  // 元素背景层会被铺满的海报 <img> 盖住，这是上一版「看不到选中效果」的根因
  const css = readFileSync(
    fileURLToPath(new URL('../src/renderer/src/assets/main.css', import.meta.url)),
    'utf8'
  )
  assert.match(css, /\.selected-ring-inset::after/, '选中光必须是 ::after 覆盖层（在图片之上）')
  assert.match(css, /pointer-events: none/, '覆盖层不拦点击')
  assert.doesNotMatch(src, /active \? 'selected-ring'/, '外描边选中态会贴边裁切，卡片上禁用')
})

test('外部带入的风格：自动跳到所属分类；可见的选中卡不强制滚动', () => {
  assert.match(src, /categoryOfSlug/, '要能按 slug 反查所属分类，不让用户手动翻 tab')
  assert.match(src, /data-slug=\{entry\.slug\}/, '卡片要带可定位的 slug')
  assert.match(src, /cardRect\.top < listRect\.top \|\| cardRect\.bottom > listRect\.bottom/, '只在选中卡超出可视区才滚')
  assert.match(src, /list\.scrollTop \+= /, '滚动量按 rect 相对差值算（不依赖 offsetParent）')
  assert.match(src, /revealKey/, '重复带入同一个 slug 也要能再跳一次')
})
