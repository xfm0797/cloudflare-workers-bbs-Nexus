import type { Ctx } from '../types';
import { layout } from './layout';
import { escapeHtml as e } from '../lib/utils';

/**
 * 面向 OAuth 审核的公开法律页面。
 *
 * 内容依据本项目的真实数据链路撰写：
 *  - Google OAuth 仅请求 openid / email / profile（非敏感范围）
 *  - 回调从 Google 取得 sub、email、email_verified、name、picture
 *  - 存入 Cloudflare D1 的 users / oauth_accounts 表
 *  - 站点不向第三方出售或共享用户数据
 *
 * 这些页面必须公开可访问、与首页同域、且内容与品牌相关，
 * 这是 Google 品牌验证的硬性要求。
 */

const SUPPORT_EMAIL = 'lovouster@gmail.com';
const SITE_URL = 'https://forum.lovou.pw';

function legalLayout(ctx: Ctx, titleZh: string, titleEn: string, body: string, description: string): string {
  const zh = ctx.locale === 'zh-CN';
  return layout(ctx, {
    body: `<div class="page-head"><h1>${e(zh ? titleZh : titleEn)}</h1></div>
      <article class="card article-card"><div class="md">${body}</div></article>`,
    title: zh ? titleZh : titleEn,
    description,
  });
}

export function privacyPage(ctx: Ctx): string {
  const zh = ctx.locale === 'zh-CN';

  const body = zh
    ? `
<p><strong>生效日期：2026 年 12 月 20 日</strong></p>
<p>${e(ctx.siteName)}（以下简称"本社区"）是一个运行在 Cloudflare Workers 与 D1 之上的轻量级社区论坛，注册地址为 <a href="${SITE_URL}">${SITE_URL}</a>。本隐私政策说明本社区如何收集、使用、存储和保护你的信息，特别是当你使用 Google 等第三方账号登录时，本社区如何处理来自 Google 的用户数据。</p>

<h2>一、本社区从 Google 收集哪些数据</h2>
<p>当你选择"使用 Google 登录"时，本社区会请求 Google 的 <code>openid</code>、<code>email</code>、<code>profile</code> 三项权限（均为非敏感范围）。授权成功后，本社区会从 Google 获取以下信息：</p>
<ul>
  <li><strong>账号唯一标识（sub）</strong>：用于识别你的 Google 账号，并将其与本社区账号绑定。</li>
  <li><strong>电子邮箱（email）及其验证状态（email_verified）</strong>：仅当邮箱已验证时用于创建或关联本社区账号、账号找回标识。</li>
  <li><strong>显示名称（name）</strong>：作为本社区昵称的默认值。</li>
  <li><strong>头像链接（picture）</strong>：作为本社区头像的默认值。</li>
</ul>
<p>本社区<strong>不会</strong>请求 Google 日历、云端硬盘、Gmail 邮件内容、联系人或其他任何敏感或受限范围，也<strong>不会</strong>访问你的 Google 好友列表或代表你向他人发送消息。</p>

<h2>二、本社区如何使用这些数据</h2>
<p>来自 Google 的数据仅用于以下目的：</p>
<ul>
  <li>创建或识别你的本社区账号，实现免密登录；</li>
  <li>在你主动选择时，将 Google 账号绑定到已有的本社区账号；</li>
  <li>填充你的昵称与头像，供社区内展示。</li>
</ul>
<p>本社区严格遵循 Google 的 <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">API 服务用户数据政策</a>中的"有限使用（Limited Use）"要求：本社区不会将 Google 用户数据用于提供或改进本社区功能之外的目的，不会将其用于广告投放，不会出售，也不会转让给第三方。</p>

<h2>三、数据的存储与共享</h2>
<ul>
  <li><strong>存储位置</strong>：账号信息存储在 Cloudflare D1 数据库（由 Cloudflare 提供基础设施服务），站点静态资源与会话由 Cloudflare Workers 处理。</li>
  <li><strong>共享</strong>：本社区<strong>不向任何第三方出售、出租或共享</strong>你的个人数据。除 Cloudflare 作为基础设施提供方、以及法律法规明确要求外，不会向其他方披露。</li>
  <li><strong>会话 Cookie</strong>：登录状态通过 HttpOnly、Secure 的 Cookie 维持，并使用 CSRF 令牌与访问限流保护账号安全。</li>
</ul>

<h2>四、其他数据</h2>
<p>除 Google 账号数据外，本社区还会存储你主动发布的内容（主题、回复、私信）、用户名、以及便于运营的日志信息（如 IP 地址、访问时间）。这些内容用于提供社区功能与维护站点安全。</p>

<h2>五、数据保留与删除</h2>
<p>只要你继续使用本社区，你的账号及相关数据就会被保留。你可以通过以下方式管理你的数据：</p>
<ul>
  <li>在"设置"页面解除已绑定的第三方账号；</li>
  <li>如需删除你的本社区账号及其关联的个人数据，请发送邮件至 <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>，管理员会在核实后处理删除请求。</li>
</ul>
<p>解除与 Google 账号的绑定不会影响你 Google 账号本身的数据；如需撤销对本社区的 Google 授权，你可以随时在 <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">Google 账号权限页面</a>中移除本社区的访问权。</p>

<h2>六、政策更新</h2>
<p>本政策如有更新，将在本页面公布并更新生效日期。继续使用本社区即表示你接受更新后的政策。</p>

<h2>七、联系我们</h2>
<p>如对本隐私政策或数据处理有任何疑问，请联系：<a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>。</p>
`
    : `
<p><strong>Effective date: December 20, 2026</strong></p>
<p>${e(ctx.siteName)} (the "Community") is a lightweight community forum built on Cloudflare Workers and D1, available at <a href="${SITE_URL}">${SITE_URL}</a>. This Privacy Policy explains how the Community collects, uses, stores, and protects your information, in particular how it handles Google user data when you sign in with a Google account.</p>

<h2>1. What data we collect from Google</h2>
<p>When you choose "Sign in with Google", the Community requests the <code>openid</code>, <code>email</code>, and <code>profile</code> scopes from Google (all of which are non-sensitive scopes). After authorization, the Community receives the following information from Google:</p>
<ul>
  <li><strong>Account unique identifier (sub)</strong>: used to identify your Google account and link it to your Community account.</li>
  <li><strong>Email address (email) and its verification status (email_verified)</strong>: used only when the email is verified, to create or associate your Community account.</li>
  <li><strong>Display name (name)</strong>: used as the default display name in the Community.</li>
  <li><strong>Profile picture URL (picture)</strong>: used as the default avatar in the Community.</li>
</ul>
<p>The Community does <strong>not</strong> request Google Calendar, Drive, Gmail message content, Contacts, or any other sensitive or restricted scopes, and does <strong>not</strong> access your Google friends list or send messages on your behalf.</p>

<h2>2. How we use this data</h2>
<p>Data received from Google is used only for the following purposes:</p>
<ul>
  <li>To create or identify your Community account and enable passwordless sign-in;</li>
  <li>To link your Google account to an existing Community account, when you choose to do so;</li>
  <li>To populate your display name and avatar for display within the Community.</li>
</ul>
<p>The Community strictly follows the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Limited Use</a> requirements of Google's API Services User Data Policy: we do not use Google user data for purposes other than providing or improving the Community's functionality, do not use it for advertising, do not sell it, and do not transfer it to third parties.</p>

<h2>3. Storage and sharing</h2>
<ul>
  <li><strong>Storage</strong>: account information is stored in a Cloudflare D1 database (Cloudflare provides the infrastructure), with static assets and sessions handled by Cloudflare Workers.</li>
  <li><strong>Sharing</strong>: the Community <strong>does not sell, rent, or share</strong> your personal data with any third party. We do not disclose it to others except for Cloudflare as an infrastructure provider or where required by law.</li>
  <li><strong>Session cookies</strong>: sign-in state is maintained with HttpOnly, Secure cookies, protected by CSRF tokens and rate limiting.</li>
</ul>

<h2>4. Other data</h2>
<p>Besides Google account data, the Community stores content you post (topics, replies, private messages), your username, and operational logs such as IP address and access time. These are used to provide community features and maintain site security.</p>

<h2>5. Data retention and deletion</h2>
<p>Your account and related data are retained while you continue to use the Community. You can manage your data by:</p>
<ul>
  <li>Unlinking a connected third-party account in the Settings page;</li>
  <li>Requesting deletion of your Community account and associated personal data by emailing <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>. An administrator will process the request after verification.</li>
</ul>
<p>Unlinking your Google account does not affect data in your Google account itself. To revoke the Community's access to your Google account, you can remove this app's access at any time in your <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">Google Account permissions page</a>.</p>

<h2>6. Changes to this policy</h2>
<p>Updates to this policy will be posted on this page with a revised effective date. Continued use of the Community constitutes acceptance of the updated policy.</p>

<h2>7. Contact us</h2>
<p>For questions about this Privacy Policy or our data practices, contact: <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>
`;

  return legalLayout(
    ctx,
    '隐私政策',
    'Privacy Policy',
    body,
    zh ? `${ctx.siteName} 隐私政策：说明如何收集、使用与保护你的数据，包括 Google 登录数据处理。` : `${ctx.siteName} Privacy Policy: how your data, including Google sign-in data, is collected, used and protected.`,
  );
}

export function termsPage(ctx: Ctx): string {
  const zh = ctx.locale === 'zh-CN';

  const body = zh
    ? `
<p><strong>生效日期：2026 年 12 月 20 日</strong></p>
<p>欢迎使用 ${e(ctx.siteName)}（以下简称"本社区"）。通过使用本社区，即表示你同意遵守以下服务条款。如果你不同意这些条款，请勿使用本社区。</p>

<h2>一、账号</h2>
<ul>
  <li>你可以使用邮箱注册，或使用 GitHub、Google 等第三方账号登录本社区。</li>
  <li>你对自己的账号及账号下的所有活动负责，请妥善保管登录凭据。</li>
  <li>你承诺提供真实、准确的信息，不得冒充他人或冒用其他组织身份。</li>
</ul>

<h2>二、用户内容与社区准则</h2>
<ul>
  <li>你保留对所发布内容的权利，同时授予本社区为展示、传播社区内容所必需的存储与展示许可。</li>
  <li>请勿发布违法、侵权、骚扰、仇恨、色情或误导性内容，请勿发布垃圾广告。</li>
  <li>发帖前请先搜索，避免重复主题；广告与推广请先联系管理员。</li>
  <li>管理员有权对违反准则的内容进行编辑、隐藏或删除，并对违规账号采取警告、禁言或封禁措施。</li>
</ul>

<h2>三、知识产权</h2>
<p>本社区的界面设计、标志与源代码归站点所有者所有。你发布的内容仍归你所有，但你不得侵犯他人的知识产权或隐私权。</p>

<h2>四、服务可用性</h2>
<p>本社区按"现状"提供，我们努力保证稳定运行，但不对服务的连续性、无中断或完全无错误作绝对保证。我们保留在必要时维护、调整或终止部分功能的权利。</p>

<h2>五、第三方服务</h2>
<p>本社区使用 Cloudflare 提供基础设施，并可能提供指向第三方网站的链接。我们对第三方网站的内容与隐私实践不承担责任。</p>

<h2>六、条款变更</h2>
<p>我们可能会更新本条款，更新后将在页面公布并修改生效日期。继续使用本社区即表示你接受更新后的条款。</p>

<h2>七、联系我们</h2>
<p>如对本条款有任何疑问，请联系：<a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>。有关数据处理的具体说明，请参阅我们的<a href="/privacy">隐私政策</a>。</p>
`
    : `
<p><strong>Effective date: December 20, 2026</strong></p>
<p>Welcome to ${e(ctx.siteName)} (the "Community"). By using the Community, you agree to comply with the following Terms of Service. If you do not agree, please do not use the Community.</p>

<h2>1. Accounts</h2>
<ul>
  <li>You may register with an email address or sign in with a third-party account such as GitHub or Google.</li>
  <li>You are responsible for your account and all activity under it, and for keeping your credentials secure.</li>
  <li>You agree to provide accurate information and not to impersonate others or other organizations.</li>
</ul>

<h2>2. User content and community guidelines</h2>
<ul>
  <li>You retain rights to the content you post, and grant the Community the storage and display license necessary to present community content.</li>
  <li>Do not post illegal, infringing, harassing, hateful, pornographic, or misleading content, and do not post spam.</li>
  <li>Search before posting to avoid duplicate topics; contact administrators before advertising.</li>
  <li>Administrators may edit, hide, or remove content that violates these guidelines, and may warn, mute, or ban accounts that do so.</li>
</ul>

<h2>3. Intellectual property</h2>
<p>The Community's interface design, logos, and source code belong to the site owner. You retain ownership of your content, but you must not infringe others' intellectual property or privacy rights.</p>

<h2>4. Availability</h2>
<p>The Community is provided "as is". We strive for stable operation but do not guarantee uninterrupted or error-free service. We reserve the right to maintain, adjust, or discontinue features when necessary.</p>

<h2>5. Third-party services</h2>
<p>The Community uses Cloudflare for infrastructure and may provide links to third-party websites. We are not responsible for the content or privacy practices of third-party sites.</p>

<h2>6. Changes to these terms</h2>
<p>We may update these terms; updates will be posted here with a revised effective date. Continued use of the Community constitutes acceptance of the updated terms.</p>

<h2>7. Contact us</h2>
<p>For questions about these terms, contact: <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>. For details on data handling, see our <a href="/privacy">Privacy Policy</a>.</p>
`;

  return legalLayout(
    ctx,
    '服务条款',
    'Terms of Service',
    body,
    zh ? `${ctx.siteName} 服务条款：使用本社区需遵守的规则与约定。` : `${ctx.siteName} Terms of Service: the rules and terms for using the Community.`,
  );
}
