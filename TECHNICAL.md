# Split View Linker 技术说明

本文记录实现细节、消息协议、时序和测试方法。面向使用说明请看 [README.md](README.md)。

## 文件结构

```
about.json
settings.yml
locales/en.yml
locales/zh_CN.yml
common/common.scss
assets/split-view-linker.svg
javascripts/discourse/api-initializers/split-view-linker.js
javascripts/discourse/components/split-view-linker-button.gjs
javascripts/discourse/components/split-view-linker-floating.gjs
javascripts/discourse/components/split-view-linker-panel.gjs
javascripts/discourse/components/split-view-linker-overlay.gjs
javascripts/discourse/lib/split-view-linker.js
```

- 侧边栏按钮渲染在 `sidebar-footer-actions`。
- 面板、toast、配对遮罩渲染在 `above-site-header`。
- 悬浮按钮通过 `in-element` 挂到 `document.body`，用 `position: fixed` 固定在浏览器窗口左下角；侧边栏展开时隐藏。
- 悬浮按钮只在已配对或主控重新配对时显示；普通开始配对（还没有 `pair`）不显示，避免看起来像配对成功。
  - `in-element` 必须传 `insertBefore=null` 才是追加，否则会替换 `body` 内容（曾导致配对后白屏）。
  - Discourse 的 Ember 根节点是 `#main`，portal 按钮拿不到 Ember 的事件委托，因此用原生 `click` 监听。
- 核心状态和协议都在 `lib/split-view-linker.js` 的单例中。

## 传输

- 首选 `BroadcastChannel("discourse-split-view-linker")`。
- 不支持时降级为 `localStorage` key + `storage` 事件。
- 所有消息带 `v: 1`、`fromTabId`、`fromTitle`、`fromUrl`、`visible`。
- 消息在物理上广播到所有标签页，需要定向时通过 `targetTabId` 过滤。

## 消息

| 消息 | 用途 |
|---|---|
| `discover` | 启动时用于重复 tabId 检测；开始配对时用于探测可用标签页 |
| `discover-ack` | 回复某次 `discover`，带 `targetTabId`、`discoveryId`、`available`、`instanceId`、`startedAt` |
| `offer` | 配对请求；普通广播或带 `targetTabId` 的定向 auto offer |
| `offer-cancel` | 被请求方取消 |
| `offer-end` | 发起端取消、超时或配对成功，接收端关闭遮罩 |
| `accept` | 接收端接受配对 |
| `paired` | 主控端确认配对，带 `pairId` |
| `paired-ack` | 被控端回执 |
| `presence` | 已配对端每秒心跳，定向到对端 |
| `resume` / `resume-ack` / `resume-miss` | 刷新后的配对恢复握手 |
| `unpair` | 断开或替换配对 |
| `navigate` / `navigate-ack` | 转发链接和确认 |
| `location` | 被控端路由变化时更新主控端显示的标题 |
| `suspend` | 已配对页面关闭时通知对端 |
| `tab-conflict` | 重复 tabId 的裁决消息 |
| `identify` | 点击已配对状态行，让对端闪 1 秒自己的图标 |

## 启动与重复标签页

- 标签页启动时（以及重新生成 tabId 后）广播一次 `discover`（带 `instanceId`、`startedAt`），不再使用 `hello`。
- 其他标签页回复 `discover-ack`。
- 如果 `discover` / `discover-ack` 的 `fromTabId` 与本页相同但 `instanceId` 不同，按 `startedAt` / `instanceId` 比较，较新的一方重新生成 tabId，或向对方发送 `tab-conflict`。
- 这个机制主要处理复制标签页时 `sessionStorage` 被一起复制的情况。

## 配对与自动配对

1. 点击「开始配对」后进入 `offering`，广播 `discover`，等待 **100ms**。
2. 只有可见、空闲、未配对的标签页会在 `discover-ack` 中返回 `available: true`。
3. 回复处理：
   - **恰好 1 个可用回复**：只给该标签页发送定向 `offer`（`targetTabId` + `auto: true`），接收端静默 `accept`，不显示遮罩。
   - **0 个或多个可用回复**：在探测窗口结束后广播普通 `offer`，可见标签页显示配对遮罩。
4. 定向 auto offer 在 **500ms** 内未被接受时，回退为普通广播 `offer`。
5. 普通 `offer` 每秒重发一次，有效期 1.2s（接收端每次收到都会刷新），最长 60s。
6. `accept` 发出后等待 **3s**；超时提示并清除 pending 状态。
7. 配对成功时主控端广播 `offer-end`，接收端关闭可能存在的遮罩。

自动配对不代表跳过确认流程：接收端仍需满足可见、空闲、未配对，才会静默接受。

### 重新配对

- 只有主控端面板显示「重新配对」，位置在「断开配对」之后。
- 点击后进入 `offering`，但保留旧 `pair`；发现、offer、取消、超时都走普通配对流程。
- 新被控端接受后，主控端向旧对端发送 `unpair`（`reason: "replaced"`，如果换了标签页），再写入新 `pair` 并广播 `paired`。
- 取消、超时或 `offer-end` 会恢复 `mode = "paired"`，旧配对保持不变。
- 重新配对期间不发送 `presence`，旧对端可能短暂显示红色；因为不会自动断连，取消后会恢复。

## 心跳与离线

- 只有已配对标签页发送周期性 `presence`，每秒一次；未配对标签页不发送周期消息。
- `presence` 带 `targetTabId`、`pairId`、`role`、`visible`，接收端同时校验目标、配对和来自对端。
- 超过 **3s** 没收到心跳：标记 `peerOnline = false`，图标变红。
- 不会自动断开配对；红色状态会一直保留，直到对端恢复心跳或用户手动断开。
- `suspend` 会立即标记对端离线；`resume` 恢复后重新变绿。
- 刷新恢复的配对会重试 `resume`，5s 内仍按在线状态处理。
- 后台标签页的定时器可能被浏览器节流，因此切回前台时可能短暂显示红色，随后恢复。

## 链接转发

### 匹配

- 设置项 `split_view_linker_forward_url_regexes` 是 `list`（`simple`）类型，后台每项单独一行。
- 正则只匹配 `URL.pathname`，不匹配查询字符串和锚点；转发时仍发送完整 `href`。
- 默认列表为 `^/t/` 和 `^/u/`；子目录部署使用 `^/forum/t/`、`^/forum/u/` 之类的前缀。
- 后台按行编辑，但底层仍用 `|` 拼接；单个正则里不要使用 `|`，需要或关系时添加多个列表项。

### 点击拦截

- 在 `document` 捕获阶段监听点击，主控端已配对时生效。
- 条件：
  - 同源
  - 普通左键，无 Ctrl/Cmd/Shift/Alt
  - 最近的 `a[href]` 命中设置中的正则
  - 不是 `target != _self`
  - 没有 `download`、`data-method`、`data-remote`
  - 不是当前路径 + 查询的页内链接
- 命中后 `preventDefault()` + `stopImmediatePropagation()`，发送 `navigate`。
- 被控端用同一组正则校验 `navigate` 后调用 `DiscourseURL.routeTo`。
- 主控端 300ms 内未收到 `navigate-ack`：视为对端离线并提示，不自行跳转；再次点击同一链接可断开配对并在主控页打开该链接。
- Horizon 高上下文卡片：点击 `.topic-excerpt` 正文（但不是 `.topic-excerpt-more`）时，取同一行 `a.raw-topic-link` 的 href 转发，匹配 Horizon 的 `topic-list-item-click` 行为。不会全局把“无楼层号”链接改写为上次阅读位置；非 Horizon 主题和「阅读更多」保留原 href。

## 定时器

| 名称 | 值 | 用途 |
|---|---|---|
| `TICK_INTERVAL` | 1000ms | 心跳、offer 重发、离线检查、resume 重试 |
| `EXPIRY_INTERVAL` | 200ms | 清理过期的 incoming offer |
| `DISCOVERY_TIMEOUT` | 100ms | discover 回复窗口 |
| `AUTO_PAIR_FALLBACK` | 500ms | 定向 auto offer 回退为广播 |
| `OFFER_TTL` | 1200ms | 接收端遮罩有效期 |
| `OFFER_MAX_DURATION` | 60s | offer 最长广播时间 |
| `ACCEPT_TIMEOUT` | 3s | accept 握手超时 |
| `PEER_OFFLINE_AFTER` | 3s | 心跳缺失判定离线 |
| `NAVIGATE_ACK_TIMEOUT` | 300ms | 导航确认超时 |
| `RESUME_RETRY_FOR` | 5s | 刷新后 resume 重试窗口 |
| `IDENTIFY_FLASH_DURATION` | 1s | 对端图标闪现时长 |

另外：普通提示 6s 后消失；侧边栏收起动画 250ms。

## 持久化与 UI 状态

- `sessionStorage` 保存 `tabId`、`role`、`pairId`、`peerTabId/Title/Url`；刷新时恢复配对并发起 `resume`。
- 侧边栏收起只写当前 tab 的 `_showSidebar`，不写 `sidebar-hidden`；刷新或新标签页不会继承。
- 被控端配对成功和刷新后都会自动收起侧边栏。
- 侧边栏展开时通过 `body.has-sidebar-page` 隐藏悬浮按钮；收起时显示。
- 配对成功自动关闭面板，不显示成功 toast。
- 点击面板绿色状态行发送 `identify`，对端显示角色图标 1 秒，无文字。
- 触摸端点击配对、取消、断开或关闭面板后，会显示 500ms 透明点击屏障，避免遮罩关闭后的幽灵点击命中页面下方内容。
- 另外记录触摸是否从配对卡片内开始：若 `touchend` 时遮罩已经关闭则 `preventDefault()`；若随后的 `click` 落到组件外，700ms 内直接拦截。
- 移动端侧边栏本身是叠加层，Discourse 会在 `document` 上监听点击并收起侧边栏。面板、配对卡片、触发器、toast 和点击屏障都带 `data-sidebar-keep-open`。
- 另外在 `document.body` 上监听 `click` / `pointerdown` / `touchstart`：事件来自本组件时 `stopPropagation()`。这个时机在 Ember 的 `#main` 分发之后、`document` 的侧边栏收起监听之前，所以不会阻断按钮 action，但能阻止侧边栏被一起收起。
- 面板/遮罩提升到 `z-index: 4000+`，配对卡片到 `5000+`，确保位于移动端侧边栏叠加层之上。

## 浏览器支持

- `BroadcastChannel`，不可用时用 `localStorage` + `storage` 事件。
- 只在顶层浏览上下文运行，iframe（embed 模式）忽略。
- 依赖 `sessionStorage` 做刷新恢复。

## 已知限制

- 仅支持同源标签页。
- 只有组件在两端都加载并启用时才能配对。
- 配对消息不经过服务器。
- 非匹配链接、带修饰键的点击、新窗口/下载/远程链接不会转发。
- 链接匹配是全局的，匹配到 header/sidebar 里的链接也会转发。
- 心跳只用于在线/离线指示，不会自动断开配对。
- 侧边栏自动收起不会在断开后自动恢复，需要用 header 的侧栏按钮打开。
- 设置使用 simple list 逐行编辑，底层仍用 `|` 分隔，单个正则不能使用 `|`。

## 手工测试清单

1. 打开两个可见标签页，在 A 点击开始配对；B 不显示遮罩直接配对，两个面板关闭，两个触发器变绿。
2. 打开第三个可见标签页，断开后重新在 A 配对；其他可见标签页出现遮罩，只配对其中一个。
3. 在主控端点击配置匹配的链接；被控端打开，主控端停留。
4. 关闭 B 后立即在 A 点击话题链接：A 提示无响应且不跳转；再次点击同一链接：取消配对并在 A 打开该链接。
5. 刷新 B：A 短暂显示离线，随后配对恢复、图标变绿。
6. 三个可见标签页时，在其中一个取消配对请求；发起端显示被取消提示。
7. 三个前台标签页时，把一个目标切到后台再发起配对；在后台期间无遮罩，回到前台后出现。
8. A–B 配对后，从 C 向 B 发起并接受；B 提示替换，A–B 断开，C–B 配对。
9. 任一端断开，两端清空。
10. A 主控、B 被控：B 侧边栏收起，窗口左下角出现 `rss` 悬浮按钮；A 保持侧边栏，只有 footer 的 `tower-cell`。
11. 手动收起 A 的侧边栏：A 出现 `tower-cell` 悬浮按钮；展开后消失。
12. 刷新 B：侧边栏再次自动收起，配对恢复，`rss` 悬浮按钮回来。
13. 断开 B：两个悬浮按钮消失；B 的侧边栏保持收起，直到从 header 重新打开。
14. A–B 配对后关闭 B：A 图标变红并提示无响应；重新打开 B 后恢复绿色。关闭 A 则 B 的悬浮图标变红。让 B 保持关闭超过 60s，A 仍保持红色配对状态，不自动断开。
15. 在设置中加入 `^/c/`，刷新并重新配对；A 点击分类链接在 B 打开；移除后分类链接留在 A。
16. 主控端打开面板，点击绿色已配对状态行；B 闪现 1 秒 `rss` 图标。反向操作时 A 闪 `tower-cell`。
17. A–B 配对后，把 A、B 同时切到后台超过 60s，再切回前台；配对仍存在，图标恢复绿色。
18. A–B 配对后，在 A 面板点击「重新配对」，选择 C 接受；A–C 配对，B 收到替换提示并断开。再次点击后在 A 取消请求，A–B 应保持原配对。
19. 触摸屏点击「配对」：配对成功后遮罩关闭，不应再触发页面下方原本位置上的链接或按钮。
20. 移动端布局下打开侧边栏和面板，点击面板里的文字或按钮；侧边栏和面板都应保持，不应一起消失。点击面板外只关闭面板，侧边栏保持。
21. 移动端空闲状态点击「开始配对」；等待确认期间左下角不应出现绿色悬浮图标，配对成功后才出现。
