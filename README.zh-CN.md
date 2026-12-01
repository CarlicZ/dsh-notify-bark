# dsh-notify-bark

[![awesome · DSH plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com)

> **License:** MIT · **Requires:** Node ^22.19 · **DSH:** 0.2.2-rc.1+（内联 client 模块表时代；已在 0.2.2-rc.5 测试） · **Platform:** DSH Host + Web 设置页

**[English](README.md) · [简体中文](README.zh-CN.md)**

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的 [Bark](https://github.com/Finb/Bark) 推送通知插件：**DSH Host 端**监听回合结束、等待回答、等待授权等事件，先让**当前默认模型**把内容精炼成适合手机的短正文，再通过 Bark Server 推送到 iPhone。通知完全在 Host 发送——关闭或刷新浏览器不影响推送；运行 Host 的电脑需要保持唤醒，DSH 持续运行且网络可用。

本仓库是 [pc439527/dsh-notify-bark](https://github.com/pc439527/dsh-notify-bark) 的维护分支：上游修复（粘贴地址、推送取消、错误脱敏、设置写入排队、locale/icon 元数据）已合并，并与下面的标题/正文字数、模型精炼、工作区 `.env` 能力组合。

- **Host 半端**（`src/index.ts` + `lib/*.js`）：session/event 监听 + 模型精炼 + Bark HTTP 发送 + 插件条目自带的 `Config` schema（volatile 字段经 `ctx.settings` 配置文档持久化并热生效）+ barkNotify Typert Remote（随共享 `/api` 通道提供）。
- **浏览器半端**（`src/client/` + `lib/client.js`）：注册 settings.section 插槽，表单经挂载的 `barkNotify` Remote 命名空间读写 Host 配置；**Bark 地址永不下发到浏览器**，只显示脱敏状态（已配置：`••••••••3F82`）。
- **按工作区定制展示**：通知图标与 Bark 分组可由工作区自己的 `.env` 决定，不同项目可以用不同的图标和分组。

<p align="center">
  <img width="900" alt="image" src="docs/images/settings-page.png" />
</p>

<p align="center">
  <img width="480" alt="dsh-notify-bark" src="docs/images/plugin-card.jpg" />
</p>

<p align="center">
  <img width="300" alt="Bark notification" src="docs/images/bark-notification.jpg" />
</p>

## 通知事件（9 个开关）

| 事件 | 触发条件 | 默认 | Bark level |
| --- | --- | :-: | --- |
| ✅ 任务完成 | `turn/end` reason `completed` | 开 | `active` |
| ❌ 执行失败 | `turn/end` reason `error` | 开 | `timeSensitive` |
| 🚫 执行被阻塞 | `turn/end` reason `blocked` | 开 | `timeSensitive` |
| ⏹ 已中止 | `turn/end` reason `aborted` | 关 | `passive` |
| ⚠️ Token 达到上限 | `turn/end` reason `max-tokens` | 开 | `timeSensitive` |
| ⏸ 异常中断 | `turn/end` reason `interrupted` | 开 | `timeSensitive` |
| ❓ 等待你的回答 | `tool/call` `ask_user_question` | 开 | `timeSensitive` |
| 🔐 等待你的授权 | `approval/asked` | 开 | `timeSensitive` |
| 📋 计划待确认 | `tool/call` `exit_plan_mode` | 关 | `timeSensitive` |

## 通知内容

| 配置项 | 默认 | 含义 |
| --- | :-: | --- |
| 标题字数上限（`titleMaxChars`） | 20 | 标题（工作区名，或开启模型标题后的模型标题）按用户感知字符数裁剪。 |
| 由模型生成标题（`generateTitle`） | 关 | 勾选后同一次模型调用也生成标题；关闭时使用工作区名。 |
| 内容字数上限（`contentMaxChars`） | 50 | 正文由模型精炼，再硬性裁剪到这个字数。 |
| 附带 AI 最后一段回复 | 开 | 把最新助手回复作为精炼素材，不会原样拼进通知。 |
| 默认 Bark Group | `DeepSeek Harness` | 工作区 `.env` 没有配置分组时使用。 |

每条推送的组成：

- **标题** — 默认取工作区名（会话 cwd 的最后一级，没有则用会话 id），按 `titleMaxChars` 裁剪；勾选**由模型生成标题**后改由模型生成，同样受字数上限约束，模型没给出标题时回退到工作区名。
- **正文** — 一次 `ctx.llm` 单发请求，使用 Host 的**当前默认模型**（`ctx.agentDefaultModel.currentSelection()`）：没有模型选择器，不带会话历史，也不新建 Agent。请求会选该路由最低的推理档位、总时限 8 秒、输出 token 有上限，保证推送快且便宜；开启标题开关时，同一次调用按 JSON 返回 `{title, content}`。
- **兜底** — 模型不可用、超时、返回错误或空文本时，正文退回 `标题行：细节`（同样受字数限制）。不会因为精炼失败而丢通知。

模型输出会归一化成单行（去掉代码围栏、`正文：` 之类的前缀和包裹引号），再按 grapheme cluster 计字：一个汉字、一个英文字母、一个 emoji 都算 1 个字。

### 工作区 `.env`（图标与分组）

每次通知都会读取 `<当前工作区>/.env`（优先使用会话生效中的工作目录），其中两个键覆盖展示信息：

```dotenv
DSH_BARK_ICON=https://example.com/project-icon.png
DSH_BARK_GROUP=Project Notifications
```

| 键 | 作用 | 缺省时 |
| --- | --- | --- |
| `DSH_BARK_ICON`（别名 `BARK_ICON`） | 发给 Bark 的 `icon` 字段；必须是 Bark 服务器可访问的绝对 `http(s)` URL | 不发送图标 |
| `DSH_BARK_GROUP`（别名 `BARK_GROUP`） | 发给 Bark 的 `group` 字段 | 设置页里的默认分组 |

两者同时存在时 `DSH_` 前缀优先。本地路径、`ftp:` 地址或格式非法的图标会被忽略（Bark 需要可拉取的 URL）。插件只读取这四个键，不会记录它们的值；没有 `.env` 也完全正常。

## 安装

从 GitHub 直接安装（仓库内置编译产物，克隆即可用，无需先构建）：

    dsh plugin --profile web add https://github.com/CarlicZ/dsh-notify-bark.git

或本地检出（先打包——profile 会记录指向 tarball 的 `file:` 依赖，所以请保留该文件）：

    pnpm install && pnpm run build && pnpm pack
    dsh plugin --profile web add ./dsh-notify-bark-0.4.0.tgz

目录方式安装（`dsh plugin add /path/to/dsh-notify-bark`）会把检出目录链接进 profile；开发时 `pnpm install` 后可用，但链接副本会从自己的 `node_modules` 解析 `@deepseek-ai/*`，更接近发布安装的是打包后的 tarball。

`dsh plugin add` 会执行 `pnpm add`（写入依赖 + `dsh.profile.bundles`），插件包自带的 `cordis.patch.yml` 插入 bark-notify 行。**当前已在运行的 dsh web 通过 Cordis HMR 监听 profile 的 `cordis.patch.yml`**——在用户层追加同一插入行即可热加载，无需重启服务：

    # $DSH_HOME/profiles/web/cordis.patch.yml
    - insert:
        - id: bark-notify
          name: 'dsh-notify-bark'

浏览器刷新设置页（齿轮 → Bark 通知）即可看到配置表单。

### 配置通知

1. 在 iPhone 上安装 [Bark](https://github.com/Finb/Bark)，复制基础推送地址（例如 `https://api.day.app/你的key`）。
2. 打开 **设置 → Bark 通知**，启用通知，粘贴地址并保存。已保存的地址仅显示脱敏状态。
3. 点击 **测试推送** 确认手机能收到通知，再选择需要的通知事件，调整通知内容和分组。

设置页统一使用面板标题，只显示一次。全部配置项下方提供 **Bark 开源仓库 ↗** 链接，点击会在新标签页打开 [Bark 开源仓库](https://github.com/Finb/Bark)。

### 安装后提示找不到模块

旧版依赖声明曾把 Host 运行时必需的 `@deepseek-ai/schemastery` 和 `@deepseek-ai/dsh-typert-protocol` 误放在 `devDependencies` 中，可能导致本地开发正常、别人安装后 Host 导入失败。现已将它们移至 `dependencies`，由包管理器随插件安装，无需删除 schema 或改写 RPC。

已安装旧 Git 修订的用户需要更新或重新安装包含本修复的修订；仅刷新页面不会补装依赖。如果仍然失败，请保留完整错误日志，并区分 `ERR_MODULE_NOT_FOUND`（模块解析失败）与 RPC 方法或服务不可用（需要核对宿主接口兼容性）。

## 安全与隐私

- **无内置密钥**：`barkUrl` 默认值为空，由每个部署者自行在设置页填写自己的 Bark 地址（`https://api.day.app/你的key`）；本仓库不含任何真实凭据（测试仅用假 key `testkey`）。
- **凭据不进浏览器**：`barkUrl` 在 schema 中声明为 `role('secret')`，Remote 读取只回传脱敏状态（已配置：`••••••••3F82`），日志只输出 `configured: true/false`。
- **配置只存 Host**：写入 Host 端 profile 的 DSH 设置文档，不会上传到任何第三方；通知仅发送到你配置的 Bark 地址。
- **精炼会发送什么**：一段受限的事件摘要（事件类型、工作区名、标题行/细节；授权与提问会带工具名和参数；只有“附带 AI 最后一段回复”开启时才带最新助手回复，且截断到 2000 字符）。它只发给**当前默认模型的服务方**，也就是会话本身已经在用的同一家服务；插件不新增服务、密钥或上传通道。
- **地址栏支持粘贴 curl 示例**：可以直接粘贴 Bark 文档里的 `curl` 示例（如 `curl -X GET 'https://api.day.app/KEY/title/body?...'`）——插件会提取其中的 URL 并还原为基础地址；非 URL 文本会得到明确的错误提示，而不是晦涩的解析失败。

## 开发

    pnpm install              # typescript / @types/node + DSH 0.2.2-rc.5 类型包（锁文件 pnpm-lock.yaml）
    pnpm run typecheck        # 用已安装的 DSH 0.2.2-rc.5 包类型检查 Host 半端
    pnpm run typecheck:client # 用 DSH 0.2.2-rc.5 client 包类型检查浏览器半端源码
    pnpm run build            # tsc 编译 Host 半端到 lib/；client bundle 直接维护在 lib/client.js
    pnpm test                 # node:test 单元 + 冒烟测试（发送 / 映射 / 字数 / 精炼 / .env / 去重 / 脱敏 / remote 契约 / client bundle）

## 结构

    dsh-notify-bark/
    ├── package.json          # dsh.client 声明 + bundle patch 声明 + 仓库元信息
    ├── pnpm-lock.yaml        # pnpm 锁文件
    ├── cordis.patch.yml      # 插件行插入
    ├── LICENSE               # MIT
    ├── src/
    │   ├── index.ts          # Host 入口：Config schema + 事件监听 + Remote 服务
    │   ├── bark-service.ts   # Bark HTTP 发送（超时 / 错误分类）
    │   ├── event-listener.ts # session/event → 通知意图 + 异步投递管线
    │   ├── notification.ts   # 标题/正文字数预算、精炼素材、确定性兜底
    │   ├── summarize.ts      # 调用当前默认模型的单发请求（失败即兜底）
    │   ├── workspace-env.ts  # 工作区 .env 的图标/分组覆盖
    │   ├── text.ts           # 按 grapheme 计数的字数工具
    │   ├── settings-store.ts # 设置模型 / schema / 默认值 / 脱敏
    │   ├── remote-contract.ts # 双端共享的 remote 契约：载荷 / 校验 / 描述符
    │   ├── bark-remote.ts    # barkNotify Remote 服务（get 脱敏 / set / test）
    │   └── client/           # 浏览器半端源码（lib/client.js 为其 bundle 镜像）
    ├── lib/                  # 部署产物（tsc 编译的 Host + 手写 module-loader bundle）
    └── tests/                # node:test 单元测试

## 设计要点

- **通知走 Host**：`ctx.on('session/event')` 直接监听（与 dsh-im-bridge 同路径），浏览器只是配置面板。
- **配置存 Host**：DSH 0.2.2 中插件条目本身就是它的设置命名空间，因此插件导出 `Config` schema，字段用 `volatile()`（稳定活引用，不重挂载），写入经 `ctx.settings` 落盘。插件通过 `configure({ auto: false })` 关闭自动生成的配置页，自行维护 `settings.section`；barkNotify Remote 保持读取脱敏、set 只写不回显。
- **设置写入串行化并带版本栅栏**：Host 会把 `update` 调用排队，从 `ctx.settings.describe({ redactSecrets: true })` 读取条目 revision 再传给 `ctx.settings.update()`，快速连续编辑不会触发 revision 冲突，过期编辑器也不会静默覆盖并发修改。
- **推送可取消、错误已脱敏**：事件推送与测试推送都携带插件生命周期的 abort signal，卸载插件会取消在途请求；Bark 传输错误只暴露状态码或网络提示，不会把地址（设备码）或载荷写进日志。
- **运行时依赖随包安装**：`@deepseek-ai/dsh-typert-protocol` 与 `@deepseek-ai/schemastery` 是生产依赖，安装后的插件才能解析它们；0.2.2 前端已把 client 包内联进模块表，所以那些仍是 devDependencies。
- **凭据不进浏览器**：`barkUrl` 声明为 `role('secret')` 且 Remote 只回传脱敏状态（已配置：`••••••••3F82`）；日志只输出 `configured: true/false`。
- **精炼走当前默认模型**：`ctx.get('llm')` + `ctx.agentDefaultModel.currentSelection()` 组成一次手写单发请求（不依赖 Agent / Session / 会话记录）；选该路由最低推理档位，总时限 8 秒，任何失败都退回确定性正文。
- **每次推送读取工作区 `.env`**：生效目录来自 `ctx.workingDirectory`（回退 `session.header.cwd`）；只读 `DSH_BARK_ICON`/`BARK_ICON` 与 `DSH_BARK_GROUP`/`BARK_GROUP`，图标必须是可拉取的 `http(s)` URL，且不会记录任何值。
- **事件去重**：`sessionId` + `event.seq` 键 + 有界台账，重连/重放不会重复推送。
- **不用自建 RPC 通道**：barkNotify 三个方法走标准的 Typert `/api` 网关（SRC 从活服务推导描述符），而非 `connection.rpc.handle` 自建通道——那是 DSH 0.2+ 中跨插件不可用的入口。

## 参考与致谢

- 架构模式参考（仅借鉴设计，未复制代码）：
  - **dsh-im-bridge**——session/event 监听路径（DeepSeek 内部插件，未公开）；
  - **dsh-codex-auth**——设置页经专用 RPC 读写 Host 配置的模式（DeepSeek 内部插件，未公开）。
- 上游项目：[pc439527/dsh-notify-bark](https://github.com/pc439527/dsh-notify-bark)——本分支沿用其 MIT 许可并合并其修复。
- 插件运行平台：[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（MIT）。
- 推送服务：[Bark](https://github.com/Finb/Bark)（开源 iOS 推送服务）——本插件只向用户自行配置的 Bark 地址发送 HTTP 请求，不包含或分发 Bark 代码。

## 许可证

[MIT](LICENSE)。按现状提供，无任何明示或暗示的担保；因使用本插件造成的任何损失由使用者自行承担。贡献者提交代码即视为同意以 MIT 许可授权。

---

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)