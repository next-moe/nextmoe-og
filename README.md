# nextmoe-og

NextMoe 生态统一的 **Open Graph 分享图渲染服务**。给定模板名与一组字段，返回一张 1200×630 的社交分享图；缓存优先，无浏览器。

> **状态:已上线 `og.nextmoe.dev`,向所有站点开放(2026-12-29)。** 站长在[开发者平台](https://developer.nextmoe.dev/docs/share-cards)自己生成密钥,加站、停站、换密钥都不用动这个仓库或它的部署。决策记录见 [PLAN.md](./PLAN.md)。

## 一句话

分享图要在多个站上长成同一副样子,而这些站跑在不同的渲染模型上(Nuxt SSR 与纯 SPA)——所以渲染这件事集中做一次,而不是在每个站里各写一份。

## 边界(最重要的一条)

**本服务不碰任何数据库。** 它是一个纯函数:

```
{ template, fields, images } -> image bytes
```

标题、封面、作者、条目类型全部由**调用方**提供。catalog 数据住在 infra、论坛话题住在 forum 库、patch 住在 moyu 库——一个跨库取数的渲染器会立刻长成第二个数据聚合层,那是别人的地盘。各站自己最清楚自己的页面在讲什么,由各站喂进来。

## 技术选型

| 层     | 选型                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------- |
| 渲染   | [takumi](https://github.com/kane50613/takumi)(Rust 引擎,JSX/HTML+CSS → 图,**无 headless 浏览器**) |
| 运行时 | Node + TypeScript,`takumi-js`(Node 上自动走 native `@takumi-rs/core`)                             |
| HTTP   | Hono + `@hono/node-server`                                                                        |
| 缓存   | 磁盘(图片字节)+ Redis(元数据 / LRU)                                                               |
| 鉴权   | 每个站点自己的签名密钥,名单每 30 秒从 infra 拉一次                                                |

骨架照抄兄弟仓 `kun-website-screenshot` 的形状(同类服务、已在产),但**不共用镜像**:那个仓的基底是 `mcr.microsoft.com/playwright`(带 Chromium,~1.5G),而 takumi 的全部卖点就是不要浏览器。

## 谁会用它

任何站点。站长登录 NextMoe 开发者平台,在自己的应用里生成分享图密钥就能用;第三方站点和自家站点走同一条路。

## 密钥从哪来

```
开发者平台 / 管理台 ── 生成密钥 ──> infra 主库(加密存放)
                                      │ GET /api/v1/og/registry,每 30 秒,ETag
                                      v
                                  nextmoe-og ── 内存里的名单 + cache/registry.json
```

- 链接里的 `k` 是密钥编号,服务按它找到对应的密钥、站名和额度。名单里没有的编号会提前触发一次拉取(至多 5 秒一次),所以新密钥几秒内生效;删除或停用最多 30 秒后生效。
- infra 连不上时沿用上一份名单,重启也不丢。请求路径从不等待 infra。
- 每个应用有渲染额度(默认每分钟 60、每天 10,000 张,在 infra 配置中心可调),只数真正画的图。计数在进程内存里,本服务只跑一个容器。
- `OG_SITE_KEYS` 是旧办法,只为让已经发出去的链接继续有效而保留,**不要再往里加站**。

## 本地跑一次

```bash
pnpm install
pnpm fonts                       # 拉 28 MiB Noto 字体到 assets/fonts/,不入库
cp .env.example .env             # 至少改掉 OG_SITE_KEYS
pnpm dev
```

Redis 不是必需的:`REDIS_URL` 留空就只走磁盘层,本地不用起 Redis。

调一次(签名 URL 就是各站写进 `<meta>` 的那条):

```bash
URL=$(pnpm -s sign work devsecret '{"title":"素晴らしき日々〜不連続存在〜","originalName":"Subarashiki Hibi","cover":"https://example.com/cover.webp","label":"ケロQ","releaseDate":"2010-03-26","badges":["ADV","18+"]}')
curl -s -o card.webp -D - "$URL"     # 首次 X-Cache: MISS,再来一次 HIT
```

预热 / 本地预览走 POST(Bearer 就是同一把 per-site key):

```bash
curl -X POST -H 'authorization: Bearer devsecret' -H 'content-type: application/json' \
  -d '{"title":"終ノ空","badges":["ADV"]}' \
  http://127.0.0.1:3300/v1/og/work -o card.webp
```

`GET /health` 报渲染器、密钥名单、Redis、队列深度与在飞数。`registry.status` 是 `ok` / `stale`(infra 连不上,用着旧名单)/ `empty`(从没拉到过)/ `disabled`(没配)。Redis 挂了不算不健康(磁盘层照样服务),一把可用的密钥都没有才算。

## URL 契约(下游按这个写 buildOgUrl)

> 接入方看这一份就够:[docs/INTEGRATION.md](./docs/INTEGRATION.md)——八个模板的完整字段表、密钥放哪、预热、错误码、以及怎么提反馈。下面是同一份契约的摘要。

```
GET /v1/og/<template>?d=<base64url(JSON.stringify(fields))>&k=<密钥编号>&sig=<HMAC-SHA256>
```

签名覆盖的是 **`<template>` + `\n` + `d` 这一整串**,不是 `d` 本身——只签 `d` 的话,抓到任意一张卡的 URL 就能把路径换成别的模板照样出图(未知字段会被 zod 丢掉,所以 payload 通常仍然合法)。`\n` 不可能出现在 base64url 里,拼接无歧义。

```ts
const d = Buffer.from(JSON.stringify(fields), 'utf8').toString('base64url');
const sig = createHmac('sha256', KEY).update(`${template}\n${d}`).digest('base64url');
const url = `https://og.nextmoe.dev/v1/og/${template}?d=${d}&k=${KEY.split('.')[0]}&sig=${sig}`;
```

`d` 逐字节参与缓存键,所以字段顺序变了就是另一条 URL、另一张图。**改签名格式会让所有已发出去的 URL 一起失效**,而这里没有失效协议(改数据 = 改 URL),所以格式在下游接入前定死。

两条给接入方的硬要求:

- **只签自己 CDN 白名单内的图片 URL。** `cover` / `avatar` 由调用方给,给什么就拉什么;把终端用户填的地址直接签进去,等于把 SSRF 面开放给用户。
- **会火的页面走 POST 预热。** `RENDER_CONCURRENCY` 只有 4,冷启动时突发同 payload 会撞 429。

## 模板与预览页

| 模板        | 用于               | 必填    |
| ----------- | ------------------ | ------- |
| `work`      | catalog 作品条目   | `title` |
| `character` | 角色               | `name`  |
| `label`     | 会社 / 社团        | `name`  |
| `person`    | 人物               | `name`  |
| `topic`     | 论坛话题           | `title` |
| `patch`     | patch 资源         | `title` |
| `site`      | 取不到实体时的兜底 | `name`  |

其余字段全是可选的,少给就少画一块,不会报错;远程图拉不到就退成字母块。每个模板的完整字段与一份样例见 `src/templates/<name>.ts` 里的 `schema` 与 `sample`。

`pnpm dev` 起来后开 <http://127.0.0.1:3300/preview>:选模板、改 JSON、⌘/Ctrl+Enter 重渲。这页**只在 `NODE_ENV !== 'production'` 挂载**,它不校验签名。

卡片长什么样由**接入站决定**——要换样子就加模板或改自己那个模板,不必迁就现有的。约束只有 CLAUDE.md 里那三条铁律。

## 远程图片与 SSRF

封面 URL 由调用方给,所以每一条都要过 `src/security/ssrf.ts`:只放行 http(s),主机名解析后落在私有 / 回环 / 链路本地 / 保留段的一律拒绝,**重定向每一跳都重新检查**(`redirect: 'manual'` 手动跟,最多 3 跳)。拒绝不会让渲染失败——那张图退成字母块,卡片照出。

`ALLOW_PRIVATE_HOSTS=true` 是本地开发才用的逃生门(比如图片服务跑在 localhost),生产永远 false。

预检不能把 socket 真正连上的那个 IP 钉死,所以理论上还留着 DNS rebinding 的窗口。这里不像截图服务那样上 egress proxy:响应字节从不回给调用方,只被画进一张卡,收益配不上那套复杂度。

## 部署

Dokploy,和生态里其它服务一致:CI 出镜像推 GHCR → 把 `docker-compose.prod.yml` 的 tag 钉到这次的 `:<sha>` → 触发 Dokploy 重拉。域名 **`og.nextmoe.dev`**,Traefik 终止 TLS。

```bash
docker compose up -d --build                      # 本地:带一个一次性 Redis
docker compose -f docker-compose.prod.yml pull     # 生产:Dokploy 侧
docker compose -f docker-compose.prod.yml up -d
```

这个服务和截图服务不同,它**必须对公网开放**——URL 写在 `og:image` 里,Facebook / Twitter / Telegram 的爬虫要能 GET 到。挡住乱用的是 HMAC 签名,不是网络。

Dokploy Environment 面板里要设 `OG_REGISTRY_CLIENT_ID` 与 `OG_REGISTRY_CLIENT_SECRET`(infra 管理台里那个带 `og:registry` 权限的客户端,只设一次),旧密钥留在 `OG_SITE_KEYS`;`REDIS_URL` 不设就走同网络的 `redis:6379`。GitHub 侧要一个 `DOKPLOY_WEBHOOK_OG` secret,没有就只推镜像不触发部署。

镜像 694 MB、无浏览器,冷启动到 `/health` 就绪约 1 秒(28 MiB 字体在 build 阶段就烤进去了,启动不联网)。

## 测试

```bash
pnpm test
```

`vitest`,108 条,不起渲染器也不连外网:签名(伪造 / 篡改 / **跨模板重放** / 换 `k`)、密钥名单(拉取 / 304 / 断连沿用 / 落盘恢复 / 新密钥)、渲染额度、路由、payload 编解码与缓存 key 稳定性、SSRF 判定(含 `::ffff:` 映射伪装与"多条 A 记录里有一条私有")、以及八个模板各自的 sample 能过 schema、尺寸、角标恰好一次、无渐变、**预取没成功就绝不吐 `<img>`**。

## 相关

- 下游接入指南:[docs/INTEGRATION.md](./docs/INTEGRATION.md)
- 计划与决策记录:[PLAN.md](./PLAN.md)
- 同类服务先例:`kun-website-screenshot`(自托管截图,Playwright)
- 图床服务契约:infra 仓 `docs/image_service/`
