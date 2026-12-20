# Google OAuth 应用验证材料清单

> 项目：`nbnsoul` · 应用：`Nexus Forum`（Web 应用）· 域名：`forum.lovou.pw`
> 整理日期：2026-12-20
>
> **当前状态：✅ 全部完成 —— 应用已发布至正式版，品牌验证已通过并已发布（正在向用户显示）**

## 结论先行：只需「品牌验证」，不需要敏感范围审核

本站只请求 `openid` / `email` / `profile` 三个**非敏感范围**（Google 登录必需），因此：

- ❌ 不需要演示视频
- ❌ 不需要敏感/受限范围理由论证
- ❌ 不需要 CASA 安全评估
- ✅ 只需通过**品牌验证**（自动审核通常几分钟，人工 2–3 个工作日）

品牌验证通过后，Google 登录即可对任意 Google 账号开放，不再有"未验证应用"警告和 100 用户上限。

---

## 一、Branding（品牌）页面 —— 已配置完成 ✅

| 字段 | 值 | 状态 |
|---|---|---|
| 应用名称 | `Nexus Forum` | 已填 |
| 用户支持邮箱 | `lovouster@gmail.com` | 已填 |
| 开发者联系邮箱 | `lovouster@gmail.com` | 已填 |
| 应用首页 | `https://forum.lovou.pw/` | 已填 |
| 隐私政策 | `https://forum.lovou.pw/privacy` | 已填 |
| 服务条款 | `https://forum.lovou.pw/terms` | 已填 |
| 已获授权网域 | `lovou.pw` | 已填（forum 为其子域，覆盖） |
| 应用徽标 | 已上传（透明底 120×120） | ✅ |

### ✅ 已完成 1：上传应用徽标
- 已在 Branding 页"应用徽标"处上传 `docs/nexus-forum-logo-120x120.png`（透明底、120×120、PNG、3.6KB）
- 显示效果：紫色圆角方块 + 白色对话气泡，与网站 favicon 一致
- 已重载页面确认徽标已持久化

### ✅ 已完成 2：域名所有权验证（Google Search Console）
- 在 Search Console 以"网域"资源类型添加 `lovou.pw`
- DNS（Cloudflare 托管）中已存在 TXT 记录：`google-site-verification=mKjeQaK2X3JMynBmympYrzmNH7yQGZBJOnM2z3_xLIc`
- Search Console 显示**"已自动完成所有权验证"**（验证方法：域名提供商），资源页可正常访问
- 注意：不要删除该 TXT 记录，否则验证状态会失效

---

## 二、主页 / 隐私政策 / 服务条款 —— 已上线 ✅

| 页面 | URL | 状态 |
|---|---|---|
| 首页（说明用途） | https://forum.lovou.pw/ | 200，公开可访问 |
| 关于 | https://forum.lovou.pw/about | 200 |
| 隐私政策 | https://forum.lovou.pw/privacy | 200 |
| 服务条款 | https://forum.lovou.pw/terms | 200 |

- 三页均在 `forum.lovou.pw`（已授权网域 `lovou.pw` 的子域），同域、公开、无需登录
- 页脚已加入"关于 / 隐私政策 / 服务条款"链接
- 隐私政策依据真实数据链路撰写：披露了从 Google 收集的 `sub`/`email`/`email_verified`/`name`/`picture`，用途仅限登录与资料填充，声明不出售/不共享、符合有限使用原则，并给出数据删除联系方式
- botguard 对 `/`、`/privacy`、`/terms`、`/about` 仅放行搜索引擎与 Google 审核爬虫 UA（Googlebot / Google-*-Verification / APIs-Explorer），其他爬虫、脚本客户端与空 UA 一律按常规规则拦截（品牌验证已通过）

---

## 三、品牌名一致性 —— 已解决 ✅（方案 B）

Google 会核对**首页可见文本中的应用名称**是否与 OAuth 应用名逐字一致。已采用方案 B，把站点显示名统一为 `Nexus Forum`：

- OAuth 应用名：`Nexus Forum`
- 站点显示名：`Nexus Forum` ✅（逐字一致）

具体改动并已重新部署：
- `wrangler.toml`：`SITE_NAME = "Nexus Forum"`
- 线上数据库：`settings.site_name = 'Nexus Forum'`（该值优先于环境变量，是关键）

线上验证结果：首页 `<title>`、`og:site_name`、`.brand-name`、隐私政策页标题均已显示 `Nexus Forum`。

---

## 四、Audience（受众群体）—— 已发布 ✅

- 用户类型：**外部（External）** ✅（创建时已选）
- 发布状态：**正式版（In production）** ✅（已从测试推送至生产模式）
- 品牌验证：**已通过并发布**，验证中心显示"✔ 您的品牌已经过验证，正在向用户显示"
- 由于只请求 `openid`/`email`/`profile` 基本身份范围，**任何 Google 账号都可正常授权登录**，不再有"应用未验证"警告和 100 用户上限

---

## 五、提交验证的实际过程（已完成 ✅）

1. 前置项全部完成：徽标已上传、域名所有权已在 Search Console 验证（自动通过）、品牌名已统一为 `Nexus Forum`
2. **目标对象（受众群体）→ 发布应用**：确认推送到生产模式（弹窗提示因配置了徽标需提交验证）
3. 发布后面板自动变为"正式版"并出现黄色横幅提示需要验证
4. 在 **品牌页 → 右上角"信息和摘要"图标 → 侧栏"验证状态"** 点击 **「验证品牌」**
5. 验证进度条约 30 秒出结果：显示"您的品牌已经过验证，但尚未向用户显示。验证结果将在 8 天后到期，请在此期限内发布品牌"
6. 点击 **「发布品牌」** → 状态变为"✔ 您的品牌已经过验证，正在向用户显示"
7. 验证中心确认：Branding status 绿色通过；Data access status"未请求任何敏感或受限范围，无需验证"

> 注意：验证结果有 **8 天有效期**（若不发布品牌会过期）；如后续修改应用名称/徽标等品牌信息，需重新提交验证。

---

## 六、官方参考

- 提交品牌验证：https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification
- OAuth 应用状态概览：https://developers.google.cn/identity/protocols/oauth2/production-readiness/overview
- App Privacy Policy 常见问题：https://support.google.com/cloud/answer/13806988
- App Identity & Branding：https://support.google.com/cloud/answer/13804963
- 验证类型与时长：https://support.google.com/cloud/answer/13463817
