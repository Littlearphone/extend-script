# nihility（裁之刃-无）

Tampermonkey / Violentmonkey 用户脚本：面向 B 站、CSDN、知乎、百度、V2EX 等站点的页面增强合集，
并在所有 http(s) 页面接管**普通文件下载**，交给本机运行中的 fx 下载器。
构建产物：[docs/nihility.umd.user.js](docs/nihility.umd.user.js)（唯一发布文件，版本号见文件头）。

## 全局普通下载接管

- **入口**：`src/utils/global-download-capture.js`（纯函数 + `installGlobalDownloadCapture()`），由 `src/main.js` 在 `@run-at document-start` 最先无条件 `try/catch` 安装。
- **全站运行与 gate**：`vite.config.js` 脚本头新增 `// @match *://*/*` 与 `// @grant GM_cookie`，与原 `@include` 并存。`src/mappings/patterns.js` 是 URL→视图配对的唯一来源，`main.js` 用 `matchNihilityRoute(location.href)` 做 gate（必须从 URL 开头匹配，别的站点把目标地址塞进 query 不会误挂）；公共样式注入（`vite.config.js`）与 `logger.js` 的调试全局只在目标页生效，`draggable.js` 的 resize 监听在首个可拖拽元素注册时才绑。
- **接管范围**：普通左键点击（`document` 捕获阶段，跳过 ctrl/meta/shift/alt、非左键、`defaultPrevented`）与脚本调用 `HTMLAnchorElement.prototype.click`（含 detached anchor）。命中条件仅两种：
  1. `<a download>` 属性存在（空值也算）且 URL 为 http(s)；
  2. URL `pathname` 以普通下载扩展名结尾（大小写不敏感，忽略 `?query`/`#hash`，percent-encoded 也认）：`zip rar 7z tar gz tgz bz2 tbz2 xz txz zst lz lzma cab arj iso img wim vhd vmdk exe msi msix appx apk xapk ipa deb rpm pkg dmg jar crx xpi pdf doc docx xls xlsx ppt pptx rtf odt ods odp epub mobi azw3 cbz cbr torrent csv nrg mdf`。
  不主动截 `.mp4/.m3u8/.mp3/.jpg/.png/.html` 等媒体/图片/网页（显式 `download` 属性除外）；`blob:/data:/javascript:/mailto:/ftp:/oho:` 与 `#`/空 href 跳过。
- **投递**：命中后 `preventDefault()` + `stopImmediatePropagation()` + `stopPropagation()`，阻止站点 click 处理器再触发表单/导航造成双下载（代价：这次点击不再传给站点统计类监听；未命中完全不碰）。任务形状：

  ```js
  { type: 'file', src: <完整 URL>, name: <清洗后的 download 属性 / URL basename>,
    headers: { 'User-Agent': navigator.userAgent, 'Accept-Language': navigator.language,
               'Referer': location.href, ...(Cookie) }, referer: location.href }
  ```

  文件名先 `decodeURIComponent`（失败用原串），清洗 `\ / : * ? " < > |` 与控制字符、去尾部 `.`/空格、超长截断保留扩展名。Cookie 优先 `GM_cookie.list({ url: src })`（兼容 Promise/回调，超时 1.5s；HttpOnly 需授权），再与 `document.cookie` 按 name 合并（GM 优先、path 更长优先）；GM 不可用/被拒/报错时回退 `document.cookie`。协议复用 `src/utils/downloader-bridge.js`：优先 `oho://addz/<base64url(gzip(JSON([task])))>`（`packOhoTasks`，上限 28000 字符），压缩不可用/失败兜底 `oho://add/<base64url>`；用带 `data-nihility-oho-launch` 标记的隐藏 `<a>` 点击唤起（`launchOhoUrls`，不改 `location`）。
- **不重复投递**：同一条 `src+name` 在途/1.2s 内只投一次；自己的隐藏 oho anchor（标记或 `oho:` 协议）在两条路径都忽略；回退浏览器时调用保存的原生 `click` 并用 WeakSet 放行该次事件，避免再次接管形成回环。
- **失败回退**：命中并 `preventDefault` 后，取 Cookie/构建任务/打包/唤起任一步抛错时，用保存的原生 `click` 回退浏览器，同时弹错误 toast 并 `console.warn`（不记录 URL/Cookie/任务内容）；异常发生在 `preventDefault` 前则事件未取消，浏览器照常处理。
- **反馈与开关**：右下角 toast（`#nihility-global-capture-toast`，内联样式、`pointer-events:none`、成功 3s/错误 5s 自动移除，不依赖/不改原页面 CSS）；油猴菜单「暂停全局下载接管 / 启用全局下载接管」（仅顶层窗口注册，存 `GM_getValue/GM_setValue` 键 `nihility-global-download-capture-enabled`，无 GM 时回退 `localStorage`，默认启用）。暂停后点击/脚本点击都交回浏览器。

### 边界（未接管 / 已知限制）

- 只接管普通 `<a>` 下载入口，不做嗅探：`fetch → blob` 后保存、XHR 下载、`window.open` / `location.href` / 表单 POST、`Content-Disposition: attachment` 但 URL 无扩展名且无 `download` 属性的链接、`blob:`/`data:`、流媒体（m3u8/mp4 等）都不截。
- 显式 `download` 属性、但由页面 JS 在 click 之后才触发的下载（例如在 click 监听里再 `fetch` 生成文件）可能仍走站点自己的逻辑；已阻止该次 click 继续传播，通常不双下载，但覆盖不了 mousedown/pointerdown 等更早触发。
- 不转发页面自定义请求头（仅 UA / Accept-Language / Referer / Cookie）；需要 `Authorization`/签名头/一次性 token/页面会话校验的链接可能失败；跨站 Cookie 尤其 HttpOnly 依赖 `GM_cookie` 授权，被拒或超时只用 `document.cookie`。
- **fx 必须已在运行**且 `oho:` 已注册到下载器（`plugin-158506` 1.0.19）。脚本不检查 fx 是否运行；fx 未运行时 `oho://` 可能拉起新 fx 或无反应，失败只体现在 toast/回退。浏览器可能要求确认“打开 oho 应用”；脚本在 `await`（Cookie/压缩）后用隐藏 `<a>.click()` 唤起，个别浏览器可能因无用户手势拦截自定义协议（不会回退，无法可靠感知；以 toast 为准）。
- 原目标站点功能照旧（`@include` 保留）；`@match *://*/*` 会让脚本与 `@require` 的 jQuery 在所有 http(s) 页面加载（性能/内存开销增加），但非目标页只装下载接管，不挂 Vue、不建 `[data-id=entry]`、不注入公共样式、不写 `window.logger/window.tuner`。
- iframe 内点击：脚本也在 frame 中运行（未加 `@noframes`），同样被所在 frame 的脚本实例接管；菜单只在顶层注册。
- 同一链接 1.2s 内重复点击只投一次（防双击/双路径）；不同链接不受影响。

### 如何拿到/更新新版

已在油猴里安装过 nihility 的话，**旧版不会自动变成新版**，需更新一次（版本号每次构建时生成，以产物头部为准）：

1. 本地构建：`pnpm build`（或 `pnpm watch` 常驻监听）；产物 `docs/nihility.umd.user.js`。
2. **Track from disk（本地调试）**：油猴面板 →「File」→「Track from disk」→ 选 `docs/nihility.umd.user.js`（脚本编辑器窗口保持打开才会跟踪；改盘后自动更新；或手动 `pnpm build` 后在该脚本页点更新/重新保存）。
3. **更新 URL / 导入**：把产物发布到 Pages/本机 nginx 后，在油猴里检查更新（`@downloadURL/@updateURL`）；或油猴编辑器 → 导入/粘贴 `docs/nihility.umd.user.js` 覆盖保存。
4. **首次升级会多要权限**：新增 `@match *://*/*`（所有站点）与 `@grant GM_cookie`；油猴会弹「新增权限」确认，允许后生效（拒绝 `GM_cookie` 仍可用，Cookie 退回 `document.cookie`）。
5. 更新后**刷新已打开的页面**（或重开标签页）；`@run-at document-start` 的监听只在新加载页面时装上；停用/卸载本脚本即可完全恢复。

### 自测（不启动浏览器/不发起真实下载）

```powershell
cd D:\DataCenter\Documents\IdeaProjects\extend-script
node tests/nihility-global-download-capture.test.mjs   # 分类/名称/Cookie/GM_cookie/addz+add、点击/脚本点击/去重/回退/开关/原站点 gate/产物头
node tests/nihility-downloader.test.mjs               # DASH 双轨、请求头、gzip 批量
node tests/transfer.test.mjs                          # ohohoho 传输编码
node tests/nihility-mirror-probe.test.mjs             # B 站镜像测速（环境可跑时）
pnpm build                                            # 产物 docs/nihility.umd.user.js
```

真实页面点击、`GM_cookie` 授权弹窗、`oho://` 协议唤起与下载器入队需在油猴安装/刷新新版后手动验收：公开的 `.zip/.pdf` 直链（或 `<a download>` 链接）点击后应出现 toast 且下载器出现任务；`.mp4` 链接不被接管；暂停菜单生效；B 站/CSDN 等原功能无变化。请先启动 fx 再试（未运行时脚本无法预检，`oho://` 可能无反应/弹协议确认，不保证自动回退浏览器）。

## 原有 nihility 功能

原有页面增强（B 站视频下载/画中画/选路、CSDN 阅读模式、V2EX 列表、百度/Google/Bing 搜索增强等）见 `CLAUDE.md` 与 `src/views/`。常用命令：`pnpm dev`（本地 4567）、`pnpm watch`、`pnpm build`、`pnpm ship`。
