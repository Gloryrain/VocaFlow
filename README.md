# VocaFlow 2.0 · 真人电话感英语口语（手机随身 PWA + 电脑本地显卡双模）

**一套代码，双端自适应**：
- **📱 手机随身独立版（电脑关机 24 小时随时可拨）**：直接打开托管在 GitHub Pages 的 HTTPS 网址 **[https://gloryrain.github.io/VocaFlow/](https://gloryrain.github.io/VocaFlow/)**，添加到手机主屏幕即原生级全屏电话 App。所有密钥、通话记录、复盘报告与地道短语本 **100% 存储在手机本机浏览器 (`localStorage`)**，零第三方后端数据库。
- **💻 电脑本地显卡版（零配置免费 GPU 线路）**：在本地电脑运行 `python server.py --open`（或双击 `启动电话口语.bat`），前端自动探测同源 `/api/line-status`，无缝切入本机 **Ollama GPU 模型 + 本地 `faster-whisper` 语音识别 + 微软 Edge Neural 真人神经声线**。

---

## 核心通话体验

- **反客服腔地道口语人设引擎**：拒绝 “That sounds really interesting / How can I help you today?” 等 AI 客服腔；硬限 1–2 句短口语、自然连读缩略与真实对话节奏。
- **4 位专属联系人 + 高频场景 + 一句话自定义来电**：
  - **Maya**（美式女声 · LA 随性朋友深夜闲聊）
  - **Liam**（美式男声 · 海外实验室师兄 Coffee Break）
  - **Prof. Miller**（美式沉稳男声 · 海外导师 Coffee Chat）
  - **Hannah**（英式女声 · 伦敦日常闲聊）
  - 一键实战来电：机场海关入境、海外看房租房、组会破冰闲聊、点单与退换货，以及一句话生成任意来电场景。
- **全双工免按键通话**：接通即连续收音、随时开口（或点击光环头像）打断对方、支持「卡壳救场 Hint」、支持中英夹杂自然接茬、支持通话期屏幕常亮锁（Wake Lock）与 iOS Safari 音频解锁。
- **挂断即出四维地道度复盘卡**：自动评估地道度 / 流利度 / 表达丰富度 / 交互自然度，给出中式表达 -> 母语者地道说法对照卡、一键语音跟读、收藏至本机短语本及导出 Markdown。

---

## 方式一：手机随身直接用（电脑关机可用）

1. 用手机浏览器（iOS 推荐 **Safari**，Android 推荐 **Edge / Chrome**）打开：
   **`https://gloryrain.github.io/VocaFlow/`**
2. **添加到手机桌面（推荐）**：
   - iPhone Safari：点底部 **分享 (□↑)** -> **添加到主屏幕** -> 全屏独立电话 App 体验。
   - Android Edge/Chrome：点菜单 **⋮** -> **安装应用 / 添加到主屏幕**。
3. **30 秒单框激活云端线路**：
   - 默认推荐 **硅基流动 SiliconFlow**（国内 5G 免梯直连，提供免费口语模型如 `Qwen/Qwen2.5-7B-Instruct` 与免费极速语音识别 `FunAudioLLM/SenseVoiceSmall`，全浏览器兼容且支持中英混说）。
   - 也支持 **DeepSeek / OpenRouter / Google Gemini / OpenAI**——页面只需粘贴一个 API 密钥，前端会自动识别厂商并测通最快可用模型，无需手填 Base URL 或 Model ID。
   - 支持 **跨设备免输同步 (`#setup=...`)**：在设置页复制同步链接发到手机打开，读取后立即用 `history.replaceState` 抹除地址栏参数。

---

## 方式二：电脑本地免费显卡运行（Python 3.10+）

```sh
python server.py --open
```

- Windows 可直接双击 `启动电话口语.bat`（自动探测本机 Python 与本地 Ollama 服务）或 `start.bat`；macOS / Linux 运行 `./start.sh`。
- 可选增强依赖（用于微软神经语音与跨浏览器本地离线收音）：
  ```sh
  python -m pip install edge-tts faster-whisper
  ```
- 若本机已安装并运行 [Ollama](https://ollama.com/)（如 `llama3.1:8b` / `qwen2.5:7b` / `gemma3:12b`），启动时会自动探测并预热显存，打开 `http://127.0.0.1:8765` 即可零配置拨号。

---

## 架构与隐私说明

| 路径 | 职责 |
| --- | --- |
| `index.html`, `manifest.webmanifest`, `sw.js` | 双模前端入口与 PWA 离线壳（全相对路径，兼容 `/` 与 `/VocaFlow/`） |
| `static/app.js`, `static/voice.js`, `static/styles.css` | 双模拨号界面、全双工语音、iOS 音频解锁、智能系统人声与安全区适配 |
| `static/cloud.js`, `static/contacts.js` | 手机独立云端直连引擎（CORS 流式对话 / SenseVoice WAV 转写 / 本地持久化） |
| `server.py`, `vocaflow/` | 本地回环 HTTP 服务、Ollama 自动探测、SQLite 本地存储与 Edge Neural TTS |
| `tests/` | API 集成测试、协议测试、手机双模静态资源测试与隐私脱敏扫描 |

- **隐私边界**：
  - 手机云端模式下，API 密钥与所有通话记录仅保存在你自己的设备浏览器 `localStorage` 中，浏览器直接请求你选定的模型厂商，不经过任何中转服务器。
  - 电脑本地模式下，服务仅绑定 `127.0.0.1`，数据存储在被 `.gitignore` 忽略的 `data/vocaflow.db` 中，不会提交到 Git。
  - 开发测试：`python -m pytest -v`。

MIT Licensed.
