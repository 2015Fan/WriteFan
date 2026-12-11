<p align="center">
  <img src="src-tauri/icons/icon.png" alt="笺帆" width="112" height="112" />
</p>

<h1 align="center">笺帆</h1>

<p align="center">
  <strong>一个安静的中文写作台。</strong><br />
  先理解，再动笔；稿子留在本机，密钥不落明文。
</p>

<p align="center">
  <sub>桌面端 · Windows / macOS / Linux · Tauri 2 + React</sub>
</p>

---

## 这是什么

笺帆是一个为中文长文写作做的桌面工具。它不替你写，也不替你决定风格，只做四件事：

1. **先听懂再动笔**——把一句话的需求拆成「理解」（文体、字数、几条假设），让你确认或纠偏，再拟大纲，最后分段起草。
2. **气氛是安静的**——默认主题「素笺」（暖白纸、墨字、一枚朱砂印）与「墨砚」（近黑纸面）。留白用灰阶做层次，不用发光和大圆角卡片。
3. **风格库**——挑一条语气作为本篇口径（短句留白、冷峻克制、感官细写……），也可以自己写一条存下来；起草时会照着这条语气走，但不会读取你的正文。写、评两个库都在「设置 → 风格」里管。
4. **请一位评稿人**——三段里的「评」：左边是稿子，右边挑一个人来看。每个评稿人就是一条人设提示词（脾气、口吻、只在意哪几件事），内置若干虚构的副刊编辑、审读和旧书店老板，也能自己写一条存下来。批语交给你接的模型出，不打分、不改原文，只指地方、给改法。
5. **东西都在你自己的机器上**——文稿是本机文件，连接配置在应用数据目录，API Key 进系统凭据管理器（Windows Credential Manager / macOS Keychain），不写明文。

## 界面

| 灵感：理解 → 大纲 → 成稿 | 创作：选中即可改写 | 评：稿子与评稿人 |
| --- | --- | --- |
| ![灵感](docs/screenshots/inspire.png) | ![创作](docs/screenshots/studio.png) | ![评](docs/screenshots/critique.png) |

## 快速开始

前置：Node.js 20+、Rust 1.80+（Windows 还需 WebView2 与 MSVC 工具链）。

日常使用：双击根目录的 **`启动笺帆.cmd`**。它会在后台拉起写作服务（没跑才拉），再打开应用；已经在运行时只提示一句，不会开第二个。首次缺依赖会自动 `npm install`。

```bash
npm install
npm run tauri dev      # 桌面版（推荐）
npm run dev            # 只跑网页外壳：http://localhost:1420/jianfan.html
```

打包安装程序：

```bash
npm run tauri build
```

## 接上模型

打开右上角的连接设置，新建一个连接：

| 字段 | 示例 |
| --- | --- |
| 协议 | OpenAI 兼容 |
| API 地址 | `https://api.deepseek.com/v1` |
| 模型 | `deepseek-chat` |
| API Key | 你自己的 key |

点「测试连接」确认能通，再点「设为当前」。Key 会存进系统凭据管理器，不会出现在配置文件中。

任何 OpenAI 兼容的服务都可以这样接（DeepSeek、Moonshot、本地 Ollama / vLLM 等）。

## 数据放在哪

- **文稿**：默认在用户文稿库目录，创作区保存时写入本地 `.txt`，随时可以用别的编辑器打开。
- **连接与偏好**：应用数据目录下的 `jianfan.json`（Windows：`%APPDATA%\com.catvinci.textus\`）。
- **密钥**：系统凭据管理器，服务名 `com.catvinci.textus.jianfan`，每条连接一条记录。

> 内部标识（identifier / 凭据服务名）沿用 `com.catvinci.textus`，是为了兼容已有数据与已保存的 key。首次正式发版前如需彻底改名，可一并替换并做一次数据迁移。

## 目录结构

```
src/jianfan/            笺帆的全部界面与写作流
  app.tsx               主界面：模式切换、文稿库、设置、风格库
  inspire-mode.tsx      写作流：理解卡、提问卡、大纲、分段起草、成稿卡
  inspire.ts            提示词与解析（analysis / outline / section）
  api.ts                与 Rust 侧的调用封装（非 Tauri 环境下走 mock）
  sujian.css            素笺 / 墨砚两个主题层
  styles.css theme.css refine.css   更早的三层样式（旧主题仍在用）
src-tauri/src/jianfan.rs  文稿、连接、密钥、模型调用的后端
src-tauri/icons/          应用图标全套（icon-art.png 母版 → make-icon.ps1 出 icon-source.png → tauri icon；make-icon.py 单独处理小尺寸与 icon.ico）
```

## 主题

| 键 | 名字 | 说明 |
| --- | --- | --- |
| `sujian` | 素笺 | 默认。暖白纸、墨字、朱砂印 |
| `moyan` | 墨砚 | 深色。近黑纸面，字是暖白 |
| `night` `star` `ink` | 夜航 / 星野 / 水墨 | 早期主题，保留在「更多主题」里 |

## 与上游的关系

笺帆是 [Textus](https://github.com/CatVinci-Studio/Textus) 的个人分支：编辑器内核、插件体系与大部分基础设施来自 Textus，界面层（`src/jianfan`）、主题层与写作流由本项目重做。

上游以 MIT 协议发布，本项目同样以 MIT 发布，并保留上游版权声明，见 [LICENSE](LICENSE)。

## 许可

MIT © 2026 CatVinci Studio and the Textus contributors；笺帆的界面与主题部分 © 2026 Fan。
