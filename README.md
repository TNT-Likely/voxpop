# 众声 VoxPop 🗳️

众声是一个可自部署的中英双语问卷站。用浏览器建卷、试填和发布，通过链接、二维码或网页嵌入收集答卷，在管理工作台查看结果。应用运行在 Cloudflare Workers 和 D1 上，适合在免费额度内使用。

VoxPop is a self-hosted bilingual poll service for Cloudflare Workers and D1. Create a survey, share it on the web or in your app, and review responses in the workspace. [English guide](README.en.md)

[在线演示](https://voxpop-demo.sunxiaoyes.workers.dev) · [嵌入脚本说明](packages/voxpop-embed/README.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/TNT-Likely/voxpop)

## 预览

![问卷广场](.github/assets/home.png)

| 手机端 · 日间 | 手机端 · 深色 |
| --- | --- |
| ![手机端日间答题页](.github/assets/poll-light.png) | ![手机端深色答题页](.github/assets/poll-dark.png) |

## 建卷与参与

1. 打开 `/new`，选择空白、功能票选、版本反馈或活动偏好模板。输入中文内容，可逐项补充英文翻译。未翻译的题目和选项会显示中文。
2. 添加单选、多选、最多三级的级联选择或文本题。可以调整顺序、设置必答和填写限制。草稿会保存在当前浏览器，下次打开编辑器即可继续。
3. 选择结果公布时间，可选实时公开、提交后可见或截止后公开。设置截止日期和强调色，在预览中完整试填，然后发布。
4. 分享 `/p/<id>` 或下载带二维码的邀请海报。参与者可刷新同一标签页继续填写，提交后会收到回执。结果可见时，可选一道题生成包含人数和比例的 PNG 结果海报。比例按每题实际作答人数计算，多选题各项比例之和可以超过 100%。

公开创建的问卷通过链接分发。同一来源每天可创建 5 份，按 UTC 日期和 IP 的 HMAC 摘要计数。管理员可以在工作台收录到广场或定向分发。语言切换会记住选择，分享链接也可以显式指定 `?lang=zh` 或 `?lang=en`。外观提供跟随系统、日间与深色三种模式。

用原浏览器打开「我发起的」管理新建的自助问卷，可查看结果、导出答卷和截止收集。另存问卷的私人管理链接，换设备时用它进入管理页。更换管理链接后，旧链接和通过旧链接获得的访问权限会失效。

## 管理工作台

用 `ADMIN_KEY` 登录 `/admin`。列表支持标题搜索，以及状态、可见性、应用和渠道筛选。打开问卷后有四个标签页。

| 标签页 | 可以做什么 |
| --- | --- |
| 结果 | 可组合筛选提交日期、应用、渠道、系统、设备、浏览器、答卷语言和地区。查看筛选后的趋势、逐题比例和文本回答，导出当前范围的 JSON 或 CSV。 |
| 受众 | 查看设备、语言、浏览器、操作系统和地区分布，按题目对照设备或语言，查看渠道答卷与白名单内的自定义维度。 |
| 分发 | 获取分享链接、二维码海报和嵌入代码，预览手机或宽屏问卷，检查各 App 渠道的投放状态与原因。 |
| 设置 | 修改收录状态、截止日期、强调色、英文标题和定向标签，截止、重新开放或复制问卷。 |

管理员可查看与导出文本回答原文。新建的自助问卷会在填写前说明发起人也可查看原文。公开结果显示文本回答数量。每份答卷及其答案和提交事件在一次 D1 事务中写入。防重复提交依次使用可选的 Turnstile、访客 Cookie 与 HMAC 身份、提交预检，以及 `responses(poll_id, voter_hash)` 唯一约束。

埋点只记录匿名访客标识、来源域名和分类维度。IP 与完整 User-Agent 用于计算身份摘要，原文不会作为埋点存储。定时任务按 UTC 日聚合浏览与提交，原始事件保留 180 天，历史日汇总持续计入浏览总数。
问卷截止后，答卷仍保留供查询和导出。按应用、渠道或答卷语言筛选的浏览量来自保留期内的采样明细。

## 本地运行

使用 Node.js 20.19+（20.x）或 22.12+（22.x），也支持 Node.js 24。复制并编辑 `.dev.vars`，为本地环境填写管理密码 `ADMIN_KEY` 和独立的随机字符串 `SERVER_SALT`。

```bash
git clone https://github.com/TNT-Likely/voxpop.git
cd voxpop
npm install
cp .dev.vars.example .dev.vars
npm run db:local
npm run dev
```

浏览器打开 `http://localhost:8787`。`npm run typecheck` 检查 TypeScript，`npm test` 运行单元测试、本地 D1 迁移和 Worker 接口回归。

## 自部署与升级

1. 登录自己的 Cloudflare 账号。如果是新部署，运行下面两条命令创建 D1。已有数据库的部署可以直接使用原数据库。

   ```bash
   npx wrangler login
   npx wrangler d1 create voxpop
   ```

2. 编辑 `wrangler.jsonc`，保留绑定名 `DB`，将 `database_name`、`database_id`、Worker 名称及自定义域名改为本次部署的值。仅使用 `workers.dev` 时移除示例 `routes`。部署按钮已创建的资源也使用它实际分配的名称和数据库 ID。
3. 首次部署执行数据库迁移，为远端 Worker 设置密码和 HMAC 盐，然后发布。后续升级用原有 `SERVER_SALT`，执行迁移后再次部署。

   ```bash
   npm run db:remote
   npx wrangler secret put ADMIN_KEY
   npx wrangler secret put SERVER_SALT
   npm run deploy
   ```

`npm run db:local` 与 `npm run db:remote` 分别更新本地和远端库，都会按顺序应用 `migrations/` 的待执行文件。旧版本若曾手工执行 `0001_init.sql` 或后续 SQL，迁移脚本会识别已完整应用的旧结构，补录到 Wrangler 的 `d1_migrations` 再继续升级。重复执行会保留答卷和已有设置。若旧文件只执行了一部分，脚本会指出缺失项，修复对应结构后可重试。

可选的人机校验需要同一 Turnstile 站点的一对密钥。在 Cloudflare 为实际域名创建站点，把自己的 `TURNSTILE_SITE_KEY` 写入 `wrangler.jsonc` 的 `vars`，用 `npx wrangler secret put TURNSTILE_SECRET_KEY` 设置私钥，再部署。使用公开示例配置自部署时，清空或替换其中的示例站点密钥。

本站的演示版与 BeeCount 版各用一个 Worker 和一套 D1。先用演示实例的配置部署 `voxpop-demo`，再用 `npm run deploy -- --env beecount` 更新 `voxpop.beejz.com`。两端分别迁移数据库。BeeCount 每日的 Cron 通过服务绑定 `DEMO_MAINTENANCE` 调用演示实例的 `DailyMaintenance` 入口，两个实例各自完成统计归档，共用一个定时任务名额。自部署单实例可继续使用上面的默认配置。

## 网站与 App 接入

工作台的「分发」页提供可直接复制的脚本、npm 和 iframe 示例。把域名替换成自己的 VoxPop 部署，把 `POLL_ID` 换成问卷 ID。脚本会自动适配 iframe 高度。

```html
<div class="voxpop-poll" data-poll="POLL_ID" data-lang="zh"></div>
<script defer src="https://polls.example.com/embed.js"></script>
```

`GET /api/app/polls?app=beecount&channel=ipa&lang=en` 返回该入口进行中的问卷，包含标题和可直接打开的 `url`。在工作台维护应用与渠道标签，各维度留空表示通用。`GET /api/polls/<id>/results?lang=en` 按该问卷的公布策略返回统计，暂不可见时返回 `403`。各部署的域名、标签和 ID 均可自行选择。

在问卷「设置」的统计维度白名单加入 `app,channel`，即可按参与链接识别已登记的应用和渠道。在「受众」查看各渠道的成功答卷数，以及保留期内的采样浏览量。未识别来源的答卷计入「来源未知」。

将环境变量 `APP_METRICS_ENABLED` 设为 `"true"` 后，工作台 `/admin/apps` 会对发现接口请求按已注册应用与渠道做零指纹纯聚合计数，直观展示 `iOS : Android` 与各渠道比例，并支持可选录入商店真实活跃锚点反推 DAU / WAU / MAU，或切换查看客户端本地去重上报的匿名批次统计。

## 技术栈

Cloudflare Workers、D1、可选的 Turnstile、Hono 和 TypeScript 服务端渲染。界面、图表与二维码资源随站点提供。

## License

MIT © 2026 TNT-Likely
