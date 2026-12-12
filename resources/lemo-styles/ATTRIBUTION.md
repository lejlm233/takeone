# 内置风格卡：来源与许可说明

本目录随 takeone 分发的是 **lemo-opuscar** 风格库里 99 张风格卡（外加 1 张本项目沿用上游 `_template` 改写的 `my-style` 模板）的**文本部分**与 **99 张海报图**：

- `styles/<slug>/style.json`：风格元数据（中英文名、分类、用途、片长参照）
- `styles/<slug>/STYLE.md`：风格说明全文，给内部 AI 与外部 AI 当画面宪法原文读
- `styles/<slug>/FLASH.md`：**本项目衍生**的中文执行清单（硬常量 / 画面清单 / 禁用项 / 范例 / 自检清单），
  由 STYLE.md 蒸馏而来，供弱模型照表执行；格式见 `FLASH-SPEC.md`。非上游文件，同样按 MIT 对待
- `posters/<slug>.webp`：风格海报（上游 demo 影片的静帧，首页风格卡卡面；随包版本缩放到
  960×540 并重编码为 WebP，除尺寸/编码外无内容修改）

## 来源

- 项目：lemo-opuscar，<https://github.com/lemomo-ai/lemo-opuscar>
- 版权：Copyright (c) 2026 LemoLab
- 上游许可：**文本（style.json / STYLE.md 等）= MIT**，全文见同目录 `LICENSE`；
  **海报（poster.jpg）= [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)**——
  上游 README「Licence」节明文允许分享、改编与商用，条件是署名 **LemoLab**
  并附仓库链接、注明有无修改。本应用在设置「关于」页与本文件完成署名。
- 抓取日期：2026-11-05（首版权文本）/ 2026-11-07（海报）/ **2026-11-12（同步上游 33 张新风格，并把全部 99 张的元数据、原文与海报刷新到该快照）** / 2026-11-17（海报转 960×540 WebP）；文本只做只读收录，不修改任何一份**文件原文**。
  结构调整：上游 `_template` 目录按它自己 `style.json` 里的 slug 重命名为 `my-style`
  （该条是给用户自建风格的模板，不是可选风格，首页仍会列出它，无海报）；
  海报从 `styles/<slug>/poster.jpg` 平铺为 `posters/<slug>.webp`（仅缩放/重编码，无内容修改）。
  上游 2026-11-12 把分类从旧版 12 类重组为按画面形态划分的 15 类，本目录直接采用新分类与编号。
- `CORE.json` 是本项目维护的「默认精选 28 张」名单（按弱模型易实现、题材通用两条标准挑选），不是上游文件；只用于首页默认展示与 AI 优先参考，
  不删除任何风格。全量清单仍是 `INDEX.md` 与 `styles/` 下的 100 张。

## 未随包分发的部分

demo 影片本体、三条配音音轨（macOS say / Edge TTS / Doubao TTS，上游明文排除在 CC BY 4.0 之外）、
`demo/`、`DEMO.md` 与字幕不随应用分发。

## 维护口径

- 本目录只读。要换风格，是改工程里 `style` 的引用或另存自有风格目录，不在这里改上游原文。
- 上游风格卡更新时，按同一条白名单重新收录文本与海报、更新 `BUILTIN.json` 的 `capturedAt`
  与 `styleCount`，并核对新增风格是否仍属 MIT / CC BY 4.0 覆盖范围。
- 不要把 `demo/` 影片、配音音轨、`DEMO.md`、字幕复制进来；新增文件请一并核对许可。
