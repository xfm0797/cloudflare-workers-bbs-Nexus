import { detectLocale } from './i18n';
import { escapeHtml, parseCookies, serializeCookie, uuid } from './utils';

/**
 * 匿名公开页缓存（Cache API，免费套餐不产生 D1 行读取）
 *
 * - 只缓存未携带 bbs_sess 的 GET 公开页面，登录用户始终走完整渲染
 * - 缓存 HTML 时把该页的 CSRF 令牌替换为占位符，命中时按访客自己的 bbs_csrf Cookie 回填，
 *   因此不会把访客 A 的令牌发给访客 B
 * - 位于限流之后：缓存命中仍受匿名配额约束，不能用来绕过限流
 * - 每个边缘节点各自缓存，TTL 15 秒 ~ 5 分钟，可接受短时内容延迟
 */

const CSRF_PLACEHOLDER = '__BBS_CSRF__';
const CACHE_KEY_PREFIX = 'https://page-cache.internal/';

export interface PageCacheLookup {
  key: Request;
  locale: string;
  ttlMs: number;
}

function ttlFor(path: string): number | null {
  if (
    path === '/' ||
    path === '/categories' ||
    path === '/tags' ||
    path.startsWith('/c/') ||
    path.startsWith('/t/') ||
    path.startsWith('/tags/')
  ) {
    return 15_000;
  }
  if (path === '/about') return 60_000;
  if (path === '/privacy' || path === '/terms') return 300_000;
  return null;
}

export function pageCacheLookup(req: Request, url: URL, path: string): PageCacheLookup | null {
  if (req.method !== 'GET') return null;
  const cookies = parseCookies(req.headers.get('cookie'));
  if (cookies['bbs_sess']) return null;
  // 带 flash 提示的地址不缓存，避免把一次性提示发给其他访客
  if (url.searchParams.has('flash') || url.searchParams.has('ft')) return null;
  const ttlMs = ttlFor(path);
  if (!ttlMs) return null;

  const locale = detectLocale(req, null, cookies['bbs_lang']);
  const keyUrl =
    CACHE_KEY_PREFIX +
    encodeURIComponent(locale) +
    '/' +
    encodeURIComponent(url.origin) +
    path +
    url.search;
  return { key: new Request(keyUrl), locale, ttlMs };
}

export async function readCachedPage(lookup: PageCacheLookup): Promise<string | null> {
  try {
    const cache = caches.default;
    const hit = await cache.match(lookup.key);
    if (!hit) return null;
    const expires = Number(hit.headers.get('x-cache-expires') || '0');
    if (!expires || expires <= Date.now()) {
      await cache.delete(lookup.key).catch(() => undefined);
      return null;
    }
    return await hit.text();
  } catch {
    return null;
  }
}

/** 写入缓存前把页面里的 CSRF 令牌替换为占位符；返回 Promise 供 waitUntil 使用 */
export async function storeCachedPage(lookup: PageCacheLookup, html: string, csrf: string): Promise<void> {
  try {
    const sanitized = csrf ? html.split(csrf).join(CSRF_PLACEHOLDER) : html;
    const ttlSec = Math.max(1, Math.ceil(lookup.ttlMs / 1000));
    const cacheRes = new Response(sanitized, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': `public, max-age=${ttlSec}`,
        'x-cache-expires': String(Date.now() + lookup.ttlMs),
      },
    });
    await caches.default.put(lookup.key, cacheRes);
  } catch {
    /* 缓存失败不影响正常响应 */
  }
}

/** 把缓存页恢复成给当前访客的响应：回填 CSRF 占位符，缺少 CSRF Cookie 时补发 */
export function hydrateCachedPage(req: Request, url: URL, html: string): Response {
  const cookies = parseCookies(req.headers.get('cookie'));
  let csrf = cookies['bbs_csrf'] || '';
  let setCookie: string | null = null;
  if (!csrf) {
    csrf = uuid().replace(/-/g, '');
    setCookie = serializeCookie('bbs_csrf', csrf, {
      maxAge: 60 * 60 * 24 * 7,
      httpOnly: false,
      sameSite: 'Lax',
      secure: url.protocol === 'https:',
    });
  }
  const body = html.split(CSRF_PLACEHOLDER).join(escapeHtml(csrf));
  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'private, no-cache',
    'x-page-cache': 'HIT',
  });
  if (setCookie) headers.append('set-cookie', setCookie);
  return new Response(body, { headers });
}
