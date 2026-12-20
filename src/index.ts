import type { Env } from './env';
import type { Ctx } from './types';
import { detectLocale, translator, isLocale } from './lib/i18n';
import { loadUser, readSession, timingSafeEqual } from './lib/auth';
import { getSettings, incrementViews, touchUser } from './lib/db';
import {
  clientIp,
  getCookie,
  htmlResponse,
  jsonResponse,
  parseCookies,
  rateLimit,
  clusterRateLimit,
  redirectResponse,
  safeRedirect,
  serializeCookie,
  uuid,
} from './lib/utils';
import { dispatch } from './router';
import { guardRequest, tooManyRequests } from './lib/botguard';
import { durableRateLimit } from './lib/ratelimit';
import { hydrateCachedPage, pageCacheLookup, readCachedPage, storeCachedPage } from './lib/pagecache';
import { errorPage } from './views/pages';

// 路由注册（副作用导入）
import './routes/home';
import './routes/topic';
import './routes/auth';
import './routes/email';
import './routes/user';
import './routes/messages';
import './routes/tags';
import './routes/admin';
import './routes/api';
import './routes/feeds';
import './routes/dev';

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'content-security-policy':
    "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

function withSecurityHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  if (!headers.has('strict-transport-security')) {
    headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function rateRule(
  path: string,
  method: string,
): { key: string; limit: number; window: number; durable?: boolean } | null {
  if (method !== 'POST') return null;
  // 登录 / 注册 / 初始化关系到账号安全，用 D1 持久化计数，跨 isolate 生效
  if (path === '/login' || path === '/register' || path === '/setup') {
    return { key: 'auth', limit: 15, window: 600_000, durable: true };
  }
  if (path === '/new' || path.endsWith('/reply')) return { key: 'post', limit: 20, window: 600_000 };
  if (path === '/messages' || path.startsWith('/messages/')) return { key: 'dm', limit: 60, window: 600_000 };
  if (path.startsWith('/api/')) return { key: 'api', limit: 240, window: 60_000 };
  return null;
}

async function buildContext(req: Request, env: Env, exec: ExecutionContext, params: Record<string, string>): Promise<Ctx> {
  const url = new URL(req.url);
  const cookies = parseCookies(req.headers.get('cookie'));

  const [user, settings] = await Promise.all([loadUser(env, req), getSettings(env)]);
  const locale = detectLocale(req, user?.locale, cookies['bbs_lang']);
  const t = translator(locale);
  const siteName = settings.site_name || env.SITE_NAME || 'Nexus';

  const csrf = cookies['bbs_csrf'] || uuid().replace(/-/g, '');
  let form: FormData | null = null;
  if (req.method === 'POST') {
    const ct = req.headers.get('content-type') || '';
    if (ct.includes('application/x-www-form-urlencoded') || ct.includes('multipart/form-data')) {
      try {
        form = await req.formData();
      } catch {
        form = null;
      }
    }
  }

  const flashKey = url.searchParams.get('flash');
  const flashType = url.searchParams.get('ft') === 'error' ? 'error' : 'ok';
  let flash: Ctx['flash'] = null;
  if (flashKey) {
    const text = t(flashKey);
    if (text && text !== flashKey) flash = { type: flashType, text };
  }

  const unread = user?.unread_notifications ?? 0;
  const unreadDm = user?.unread_dm ?? 0;

  const ctx: Ctx = {
    req,
    env,
    exec,
    url,
    params,
    query: url.searchParams,
    form,
    user,
    locale,
    t,
    csrf,
    siteName,
    settings,
    unread,
    unreadDm,
    flash,
    html: (body, status = 200, init) => htmlResponse(body, status, init),
    redirect: (path, msg, type = 'ok') => {
      let target = path;
      if (msg) {
        const hashIdx = target.indexOf('#');
        const hash = hashIdx >= 0 ? target.slice(hashIdx) : '';
        const base = hashIdx >= 0 ? target.slice(0, hashIdx) : target;
        const sep = base.includes('?') ? '&' : '?';
        target = `${base}${sep}flash=${encodeURIComponent(msg)}&ft=${type}${hash}`;
      }
      return redirectResponse(target);
    },
    json: (data, status = 200) => jsonResponse(data, status),
  };
  return ctx;
}

export default {
  async fetch(req: Request, env: Env, exec: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    // 静态资源由 Assets 处理，这里只兜底 favicon
    if (path === '/favicon.ico') return redirectResponse('/favicon.svg', [], 301);

    // ------------------------------------------------------------------
    // 第一道闸：bot / 爬虫 / 扫描器拦截（在路由与数据库之前，避免额度消耗）
    // ------------------------------------------------------------------
    const guarded = guardRequest(req, env);
    if (guarded) return withSecurityHeaders(guarded);

    // 第二道闸：请求限流
    // 优先用 Workers 原生 Rate Limiting binding（计数强一致、不碰 D1）；
    // 本地开发没有该 binding 时，回退到 Cache API / 内存桶。
    if (path !== '/healthz') {
      const scope = path === '/search' ? 'search' : path.startsWith('/api/') ? 'api-get' : 'page';
      // 必须验签后才算已登录：仅看 bbs_sess 是否存在的话，随手伪造一个 cookie
      // 就能从匿名 40 次/分 切到登录用户 180 次/分。这里只做 HMAC 验签（不查 D1），
      // token_version 仍由后续 loadUser 与数据库比对。
      const signedIn = !!(env.SESSION_SECRET && (await readSession(req, env.SESSION_SECRET)));
      const ip = clientIp(req);
      const key = `${signedIn ? 'u' : 'a'}:${ip}`;
      // 与 wrangler.toml 的 [[ratelimits]] 保持一致：匿名 40、登录 180、搜索 10（每分钟）
      const fallbackLimits = signedIn
        ? { search: 20, 'api-get': 120, page: 180 }
        : { search: 10, 'api-get': 30, page: 40 };
      const binding = scope === 'search' ? env.RL_SEARCH : signedIn ? env.RL_USER : env.RL_PAGE;

      let verdict: { ok: boolean; retryAfter: number } | null = null;
      if (binding && typeof binding.limit === 'function') {
        try {
          const res = await binding.limit({ key });
          verdict = { ok: res.success, retryAfter: 60 };
        } catch {
          verdict = null;
        }
      }
      if (!verdict) {
        try {
          verdict = await clusterRateLimit(`g:${scope}:${key}`, fallbackLimits[scope], 60);
        } catch {
          verdict = rateLimit(`g:${scope}:${key}`, fallbackLimits[scope], 60_000);
        }
      }
      if (!verdict.ok) return withSecurityHeaders(tooManyRequests(verdict.retryAfter));
    }

    if (path === '/healthz') {
      return jsonResponse({ ok: true, ts: Date.now() });
    }

    try {
      if (!env.SESSION_SECRET) {
        return withSecurityHeaders(
          htmlResponse(
            '<!doctype html><meta charset="utf-8"><body style="font:16px system-ui;padding:48px;max-width:640px;margin:auto"><h1>缺少 SESSION_SECRET</h1><p>请执行 <code>wrangler secret put SESSION_SECRET</code>（本地开发写入 .dev.vars）后重试。</p></body>',
            500,
          ),
        );
      }

      const method = req.method === 'HEAD' ? 'GET' : req.method;

      // 语言切换（必须在路由分发之前处理，否则会被 404 拦截）
      if (path.startsWith('/lang/') && method === 'GET') {
        const code = path.slice('/lang/'.length);
        const safeNext = safeRedirect(url.searchParams.get('next'));
        return redirectResponse(safeNext, [
          serializeCookie('bbs_lang', isLocale(code) ? code : 'zh-CN', {
            maxAge: 60 * 60 * 24 * 365,
            httpOnly: false,
            sameSite: 'Lax',
            secure: url.protocol === 'https:',
          }),
        ]);
      }

      const match = method === 'GET' || method === 'POST' ? dispatch(method, path) : null;
      if (!match) {
        const ctx = await buildContext(req, env, exec, {});
        return withSecurityHeaders(ctx.html(errorPage(ctx, 404), 404));
      }

      const rule = rateRule(path, method);
      if (rule) {
        const ip = clientIp(req);
        const key = `${rule.key}:${ip}`;
        const result = rule.durable
          ? await durableRateLimit(env, key, rule.limit, rule.window)
          : rateLimit(key, rule.limit, rule.window);
        if (!result.ok) {
          const ctx = await buildContext(req, env, exec, match.params);
          if (path.startsWith('/api/')) {
            return jsonResponse({ ok: false, error: 'rate_limited', retryAfter: result.retryAfter }, 429, {
              'retry-after': String(result.retryAfter),
            });
          }
          return withSecurityHeaders(
            ctx.html(errorPage(ctx, 429, ctx.t('error.rateLimit')), 429, {
              headers: { 'retry-after': String(result.retryAfter) },
            }),
          );
        }
      }

      // 匿名公开页缓存：放在限流与路由匹配之后、上下文/数据库查询之前；登录态请求不命中缓存
      const pageLookup = path !== '/search' && !path.startsWith('/api/') ? pageCacheLookup(req, url, path) : null;
      if (pageLookup) {
        const cachedHtml = await readCachedPage(pageLookup);
        if (cachedHtml) {
          const tid = /^\/t\/(\d+)$/.exec(path)?.[1];
          if (tid) exec.waitUntil(incrementViews(env, Number(tid)).catch(() => undefined));
          return withSecurityHeaders(hydrateCachedPage(req, url, cachedHtml));
        }
      }

      const ctx = await buildContext(req, env, exec, match.params);

      // CSRF：所有写操作必须携带与 Cookie 一致的令牌
      if (method === 'POST') {
        const token = req.headers.get('x-csrf-token') || (ctx.form ? String(ctx.form.get('_csrf') || '') : '');
        if (!ctx.csrf || !timingSafeEqual(token, ctx.csrf)) {
          if (path.startsWith('/api/')) return jsonResponse({ ok: false, error: 'csrf' }, 403);
          return withSecurityHeaders(ctx.html(errorPage(ctx, 403, ctx.t('error.csrf')), 403));
        }
      }

      const res = await match.handler(ctx);
      const headers = new Headers(res.headers);
      if (!getCookie(req, 'bbs_csrf')) {
        headers.append(
          'set-cookie',
          serializeCookie('bbs_csrf', ctx.csrf, {
            maxAge: 60 * 60 * 24 * 7,
            httpOnly: false,
            sameSite: 'Lax',
            secure: url.protocol === 'https:',
          }),
        );
      }
      if (ctx.user) {
        exec.waitUntil(touchUser(env, ctx.user).catch(() => undefined));
      }
      let body: BodyInit | null = res.body;
      if (
        pageLookup &&
        res.status === 200 &&
        (res.headers.get('content-type') || '').includes('text/html')
      ) {
        // 仅缓存匿名公开 GET 的 200 HTML；HTML 里的 CSRF 令牌会被替换为占位符后入库
        const html = await res.text();
        exec.waitUntil(storeCachedPage(pageLookup, html, ctx.csrf));
        body = html;
      }
      return withSecurityHeaders(new Response(body, { status: res.status, headers }));
    } catch (err) {
      console.error('unhandled_error', err);
      const ctx = await buildContext(req, env, exec, {}).catch(() => null);
      if (!ctx) {
        return new Response('Internal Server Error', { status: 500 });
      }
      if (path.startsWith('/api/')) {
        return jsonResponse({ ok: false, error: 'server_error' }, 500);
      }
      return withSecurityHeaders(ctx.html(errorPage(ctx, 500), 500));
    }
  },
};
