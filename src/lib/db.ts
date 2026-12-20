import type { Env } from '../env';
import type { Category, Post, Topic, User } from './types';
import type { TopicRow } from '../types';
import { escapeLike, excerptOf, slugify } from './utils';
import { renderMarkdown, extractMentions } from './markdown';
import { invalidateMemo, memo } from './cache';

export async function first<T>(env: Env, sql: string, ...params: unknown[]): Promise<T | null> {
  return env.DB.prepare(sql).bind(...params).first<T>();
}

export async function all<T>(env: Env, sql: string, ...params: unknown[]): Promise<T[]> {
  const res = await env.DB.prepare(sql).bind(...params).all<T>();
  return res.results ?? [];
}

/* ------------------------------------------------------------------ 设置 */

export function getSettings(env: Env): Promise<Record<string, string>> {
  // 站点设置几乎不变：60 秒进程内缓存可省掉每请求一次 D1 读取；保存设置时主动失效
  return memo('settings', 60_000, async () => {
    const rows = await all<{ key: string; value: string }>(env, 'SELECT key, value FROM settings');
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  });
}

export async function setSetting(env: Env, key: string, value: string): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  )
    .bind(key, value)
    .run();
  invalidateMemo('settings');
}

export async function hasUsers(env: Env): Promise<boolean> {
  // 只判断是否存在，不需要 COUNT(*) 扫完整张 users 表
  const row = await first<{ ok: number }>(env, 'SELECT 1 AS ok FROM users LIMIT 1');
  return !!row;
}

export async function countUsers(env: Env): Promise<number> {
  const row = await first<{ n: number }>(env, 'SELECT COUNT(*) AS n FROM users');
  return row?.n ?? 0;
}

/* ------------------------------------------------------------------ 板块 */

export async function getCategories(env: Env): Promise<Category[]> {
  return all<Category>(env, 'SELECT * FROM categories ORDER BY position ASC, id ASC');
}

export async function getCategoryBySlug(env: Env, slug: string): Promise<Category | null> {
  return first<Category>(env, 'SELECT * FROM categories WHERE slug = ?', slug);
}

export async function getCategoryById(env: Env, id: number): Promise<Category | null> {
  return first<Category>(env, 'SELECT * FROM categories WHERE id = ?', id);
}

/* ------------------------------------------------------------------ 主题 */

export type TopicSort = 'latest' | 'hot' | 'unanswered' | 'oldest';

export interface ListTopicsOptions {
  categoryId?: number;
  authorId?: string;
  sort?: TopicSort;
  page?: number;
  perPage?: number;
  search?: string;
  includeDeleted?: boolean;
}

const TOPIC_SELECT = `
  SELECT t.*, c.slug AS category_slug, c.name AS category_name, c.name_en AS category_name_en, c.color AS category_color,
         u.username AS author_username, u.display_name AS author_name, u.avatar_url AS author_avatar,
         lu.username AS last_poster_username, lu.display_name AS last_poster_name, lu.avatar_url AS last_poster_avatar
  FROM topics t
  JOIN categories c ON c.id = t.category_id
  JOIN users u ON u.id = t.author_id
  LEFT JOIN users lu ON lu.id = t.last_poster_id
`;

function topicWhere(opts: ListTopicsOptions): { sql: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (!opts.includeDeleted) clauses.push('t.is_deleted = 0');
  if (opts.categoryId) {
    clauses.push('t.category_id = ?');
    params.push(opts.categoryId);
  }
  if (opts.authorId) {
    clauses.push('t.author_id = ?');
    params.push(opts.authorId);
  }
  if (opts.sort === 'unanswered') clauses.push('t.reply_count = 0');
  if (opts.search) {
    const pattern = `%${escapeLike(opts.search)}%`;
    clauses.push("(t.title LIKE ? ESCAPE '\\' OR t.excerpt LIKE ? ESCAPE '\\')");
    params.push(pattern, pattern);
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

export async function listTopics(
  env: Env,
  opts: ListTopicsOptions = {},
): Promise<{ topics: TopicRow[]; total: number; page: number; perPage: number; totalPages: number }> {
  const page = Math.max(1, opts.page || 1);
  const perPage = opts.perPage || 20;
  const where = topicWhere(opts);

  let order = 't.is_pinned DESC, t.last_post_at DESC';
  if (opts.sort === 'hot') {
    order = `t.is_pinned DESC, ((t.reply_count * 4 + t.like_count * 3 + t.views * 0.1) + 1) / (((? - t.last_post_at) / 86400000.0) + 2) DESC`;
  } else if (opts.sort === 'oldest') {
    order = 't.is_pinned DESC, t.created_at ASC';
  } else if (opts.sort === 'unanswered') {
    order = 't.created_at DESC';
  }

  const orderParams = opts.sort === 'hot' ? [Date.now()] : [];
  const topics = await all<TopicRow>(
    env,
    `${TOPIC_SELECT} ${where.sql} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...where.params,
    ...orderParams,
    perPage,
    (page - 1) * perPage,
  );

  const countRow = await first<{ n: number }>(
    env,
    `SELECT COUNT(*) AS n FROM topics t ${where.sql}`,
    ...where.params,
  );
  const total = countRow?.n ?? 0;

  return { topics, total, page, perPage, totalPages: Math.max(1, Math.ceil(total / perPage)) };
}

export async function getTopicRow(env: Env, id: number): Promise<TopicRow | null> {
  return first<TopicRow>(env, `${TOPIC_SELECT} WHERE t.id = ?`, id);
}

/** 按给定 id 顺序批量取主题（搜索结果需要保持相关度顺序） */
export async function getTopicsByIds(env: Env, ids: number[]): Promise<TopicRow[]> {
  const unique = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
  if (!unique.length) return [];
  const placeholders = unique.map(() => '?').join(',');
  const rows = await all<TopicRow>(
    env,
    `${TOPIC_SELECT} WHERE t.id IN (${placeholders}) AND t.is_deleted = 0`,
    ...unique,
  );
  const map = new Map(rows.map((row) => [row.id, row]));
  return unique.map((id) => map.get(id)).filter((row): row is TopicRow => !!row);
}

export async function getTopic(env: Env, id: number): Promise<Topic | null> {
  return first<Topic>(env, 'SELECT * FROM topics WHERE id = ?', id);
}

export function getTrendingTopics(env: Env, limit = 5): Promise<TopicRow[]> {
  return memo(`trending:${limit}`, 120_000, async () => {
    const since = Date.now() - 7 * 86400000;
    return all<TopicRow>(
      env,
      `${TOPIC_SELECT} WHERE t.is_deleted = 0 AND t.last_post_at > ?
       ORDER BY (t.reply_count * 4 + t.like_count * 3 + t.views * 0.1) DESC, t.last_post_at DESC LIMIT ?`,
      since,
      limit,
    );
  });
}

// 浏览数在 isolate 内聚合后写回：每主题累计 20 次或跨 2 分钟才执行一次 UPDATE，
// 把 D1 免费额度里宝贵的「行写入」消耗降低一个数量级（极端情况最多丢失尾部未刷新的计数）
const VIEW_FLUSH_COUNT = 20;
const VIEW_FLUSH_MS = 120_000;
const VIEW_MAP_MAX = 1000;
const pendingViews = new Map<number, { count: number; since: number }>();

async function flushViews(env: Env, topicId: number): Promise<void> {
  const pending = pendingViews.get(topicId);
  if (!pending) return;
  pendingViews.delete(topicId);
  try {
    await env.DB.prepare('UPDATE topics SET views = views + ? WHERE id = ?').bind(pending.count, topicId).run();
  } catch {
    const again = pendingViews.get(topicId);
    if (again) again.count += pending.count;
    else pendingViews.set(topicId, pending);
  }
}

export async function incrementViews(env: Env, topicId: number): Promise<void> {
  const now = Date.now();
  const pending = pendingViews.get(topicId);
  if (!pending) {
    pendingViews.set(topicId, { count: 1, since: now });
    if (pendingViews.size > VIEW_MAP_MAX) {
      const oldest = pendingViews.keys().next().value;
      if (oldest !== undefined && oldest !== topicId) await flushViews(env, oldest);
    }
    return;
  }
  pending.count += 1;
  if (pending.count < VIEW_FLUSH_COUNT && now - pending.since < VIEW_FLUSH_MS) return;
  await flushViews(env, topicId);
}

/* ------------------------------------------------------------------ 回复 */

export async function getPosts(
  env: Env,
  topicId: number,
  page: number,
  perPage: number,
  viewerId?: string | null,
  sort: 'asc' | 'desc' = 'asc',
): Promise<{ posts: any[]; total: number; totalPages: number }> {
  const offset = sort === 'desc' ? 0 : (page - 1) * perPage;
  const rows = await all<any>(
    env,
    `SELECT p.*, u.username AS author_username, u.display_name AS author_name, u.avatar_url AS author_avatar,
            u.role AS author_role, u.post_count AS author_post_count, u.created_at AS author_created_at, u.bio AS author_bio,
            ru.username AS reply_to_username,
            CASE WHEN ? = '' THEN 0 ELSE EXISTS(
              SELECT 1 FROM likes l WHERE l.user_id = ? AND l.target_type = 'post' AND l.target_id = p.id
            ) END AS liked
     FROM posts p
     JOIN users u ON u.id = p.author_id
     LEFT JOIN posts rp ON rp.id = p.reply_to_post_id
     LEFT JOIN users ru ON ru.id = rp.author_id
     WHERE p.topic_id = ? AND p.is_deleted = 0
     ORDER BY p.position ${sort === 'desc' ? 'DESC' : 'ASC'}
     LIMIT ? OFFSET ?`,
    viewerId ?? '',
    viewerId ?? '',
    topicId,
    perPage,
    offset,
  );
  const countRow = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM posts WHERE topic_id = ? AND is_deleted = 0',
    topicId,
  );
  const total = countRow?.n ?? 0;
  return { posts: rows, total, totalPages: Math.max(1, Math.ceil(total / perPage)) };
}

/* ------------------------------------------------------------------ 写入 */

export async function createTopic(
  env: Env,
  input: { categoryId: number; authorId: string; title: string; content: string; tags: string[] },
): Promise<number> {
  const now = Date.now();
  const html = renderMarkdown(input.content);
  const res = await env.DB.prepare(
    `INSERT INTO topics (category_id, author_id, title, slug, excerpt, tags, last_post_at, last_poster_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      input.categoryId,
      input.authorId,
      input.title,
      slugify(input.title),
      excerptOf(input.content),
      input.tags.join(','),
      now,
      input.authorId,
      now,
      now,
    )
    .run();
  const topicId = Number(res.meta.last_row_id);

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO posts (topic_id, author_id, content, content_html, position, created_at) VALUES (?, ?, ?, ?, 1, ?)`,
    ).bind(topicId, input.authorId, input.content, html, now),
    env.DB.prepare('UPDATE topics SET reply_count = 0 WHERE id = ?').bind(topicId),
    env.DB.prepare('UPDATE users SET topic_count = topic_count + 1, post_count = post_count + 1 WHERE id = ?').bind(input.authorId),
    env.DB.prepare('UPDATE categories SET topic_count = topic_count + 1, post_count = post_count + 1 WHERE id = ?').bind(
      input.categoryId,
    ),
  ]);

  return topicId;
}

export async function createPost(
  env: Env,
  input: { topicId: number; authorId: string; content: string; replyToPostId?: number | null },
): Promise<number> {
  const now = Date.now();
  const html = renderMarkdown(input.content);
  const res = await env.DB.prepare(
    `INSERT INTO posts (topic_id, author_id, content, content_html, reply_to_post_id, position, created_at)
     VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM posts WHERE topic_id = ?), ?)`,
  )
    .bind(input.topicId, input.authorId, input.content, html, input.replyToPostId ?? null, input.topicId, now)
    .run();
  const postId = Number(res.meta.last_row_id);

  const topic = await getTopic(env, input.topicId);
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE topics SET reply_count = reply_count + 1, last_post_at = ?, last_poster_id = ?, updated_at = ? WHERE id = ?',
    ).bind(now, input.authorId, now, input.topicId),
    env.DB.prepare('UPDATE users SET post_count = post_count + 1 WHERE id = ?').bind(input.authorId),
    env.DB.prepare('UPDATE categories SET post_count = post_count + 1 WHERE id = ?').bind(topic?.category_id ?? 0),
  ]);

  return postId;
}

export async function notify(
  env: Env,
  input: { userId: string; actorId: string; type: string; topicId?: number; postId?: number },
): Promise<void> {
  if (input.userId === input.actorId) return;
  await env.DB.prepare(
    'INSERT INTO notifications (user_id, actor_id, type, topic_id, post_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(input.userId, input.actorId, input.type, input.topicId ?? null, input.postId ?? null, Date.now())
    .run();
}

export async function notifyMentions(
  env: Env,
  content: string,
  actor: User,
  topicId: number,
  postId: number,
): Promise<void> {
  const names = extractMentions(content).filter((n) => n.toLowerCase() !== actor.username.toLowerCase());
  if (!names.length) return;
  const stmts = names.map((name) =>
    env.DB.prepare(
      `INSERT INTO notifications (user_id, actor_id, type, topic_id, post_id, created_at)
       SELECT id, ?, 'mention', ?, ?, ? FROM users WHERE lower(username) = lower(?) AND id != ?`,
    ).bind(actor.id, topicId, postId, Date.now(), name, actor.id),
  );
  await env.DB.batch(stmts);
}

export async function toggleLike(
  env: Env,
  userId: string,
  targetType: 'topic' | 'post',
  targetId: number,
): Promise<{ liked: boolean; count: number } | null> {
  const table = targetType === 'topic' ? 'topics' : 'posts';
  // 先确认目标存在且未删除：避免对任意 id 写入垃圾点赞记录或更新 0 行
  const target = targetType === 'topic'
    ? await first<{ id: number }>(env, 'SELECT id FROM topics WHERE id = ? AND is_deleted = 0', targetId)
    : await first<{ id: number }>(
        env,
        'SELECT p.id FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.id = ? AND p.is_deleted = 0 AND t.is_deleted = 0',
        targetId,
      );
  if (!target) return null;

  // 同一 batch 在 D1 中是一个事务：用 changes() 在库内判断上一条是否命中，
  // 并发双击时后到的事务会看到先到事务的结果，不会重复 +1 / -1。
  const validSql =
    targetType === 'topic'
      ? 'EXISTS (SELECT 1 FROM topics WHERE id = ? AND is_deleted = 0)'
      : 'EXISTS (SELECT 1 FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.id = ? AND p.is_deleted = 0 AND t.is_deleted = 0)';
  const results = await env.DB.batch([
    // 1) 已点赞则删除（changes()=1），未点赞则删除 0 行（changes()=0）
    env.DB.prepare(`DELETE FROM likes WHERE user_id = ? AND target_type = ? AND target_id = ? AND ${validSql}`).bind(
      userId,
      targetType,
      targetId,
      targetId,
    ),
    // 2) 刚取消点赞：计数 -1；未取消时此句不更新，changes() 保持 0
    env.DB.prepare(`UPDATE ${table} SET like_count = MAX(like_count - 1, 0) WHERE id = ? AND changes() = 1 AND ${validSql}`).bind(
      targetId,
      targetId,
    ),
    // 3) 原本未点赞（前两句 changes()=0）才插入；刚取消点赞时这里不会插入
    env.DB.prepare(
      `INSERT OR IGNORE INTO likes (user_id, target_type, target_id, created_at)
       SELECT ?, ?, ?, ? WHERE changes() = 0 AND ${validSql}`,
    ).bind(userId, targetType, targetId, Date.now(), targetId),
    // 4) 刚插入点赞：计数 +1
    env.DB.prepare(`UPDATE ${table} SET like_count = like_count + 1 WHERE id = ? AND changes() = 1 AND ${validSql}`).bind(
      targetId,
      targetId,
    ),
    // 5) 同一次往返取回最新状态与计数
    env.DB.prepare(
      `SELECT like_count AS c, EXISTS (SELECT 1 FROM likes WHERE user_id = ? AND target_type = ? AND target_id = ?) AS liked
       FROM ${table} WHERE id = ?`,
    ).bind(userId, targetType, targetId, targetId),
  ]);

  const row = results[4]?.results?.[0] as { c: number; liked: number } | undefined;
  if (!row) return null;
  return { liked: !!row.liked, count: row.c ?? 0 };
}

export async function toggleBookmark(env: Env, userId: string, topicId: number): Promise<{ bookmarked: boolean }> {
  const existing = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM bookmarks WHERE user_id = ? AND topic_id = ?',
    userId,
    topicId,
  );
  if ((existing?.n ?? 0) > 0) {
    await env.DB.prepare('DELETE FROM bookmarks WHERE user_id = ? AND topic_id = ?').bind(userId, topicId).run();
    return { bookmarked: false };
  }
  await env.DB.prepare('INSERT INTO bookmarks (user_id, topic_id, created_at) VALUES (?, ?, ?)')
    .bind(userId, topicId, Date.now())
    .run();
  return { bookmarked: true };
}

export async function isBookmarked(env: Env, userId: string | null, topicId: number): Promise<boolean> {
  if (!userId) return false;
  const row = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM bookmarks WHERE user_id = ? AND topic_id = ?',
    userId,
    topicId,
  );
  return (row?.n ?? 0) > 0;
}

/* ------------------------------------------------------------------ 用户 */

export async function getUserByUsername(env: Env, username: string): Promise<User | null> {
  return first<User>(env, 'SELECT * FROM users WHERE lower(username) = lower(?)', username);
}

export async function getUserById(env: Env, id: string): Promise<User | null> {
  return first<User>(env, 'SELECT * FROM users WHERE id = ?', id);
}

export function topMembers(env: Env, limit = 8): Promise<User[]> {
  return memo(`topMembers:${limit}`, 300_000, () =>
    all<User>(
      env,
      `SELECT * FROM users WHERE status != 'banned'
       ORDER BY (topic_count * 3 + post_count) DESC, created_at ASC LIMIT ?`,
      limit,
    ),
  );
}

export function stats(env: Env): Promise<{
  users: number;
  topics: number;
  posts: number;
  likes: number;
  online: number;
  newUsers: number;
}> {
  // 页面侧栏与首页都会调用，6 个 COUNT 子查询很重：缓存 60 秒可显著减少全表扫描
  return memo('stats', 60_000, async () => {
    const row = await first<any>(
      env,
      `SELECT
         (SELECT COUNT(*) FROM users) AS users,
         (SELECT COUNT(*) FROM topics WHERE is_deleted = 0) AS topics,
         (SELECT COUNT(*) FROM posts WHERE is_deleted = 0) AS posts,
         (SELECT COUNT(*) FROM likes) AS likes,
         (SELECT COUNT(*) FROM users WHERE last_seen_at > ?) AS online,
         (SELECT COUNT(*) FROM users WHERE created_at > ?) AS newUsers`,
      Date.now() - 5 * 60 * 1000,
      Date.now() - 7 * 86400000,
    );
    return { users: 0, topics: 0, posts: 0, likes: 0, online: 0, newUsers: 0, ...(row || {}) };
  });
}

export async function onlineUsers(env: Env, limit = 6): Promise<User[]> {
  return all<User>(
    env,
    'SELECT * FROM users WHERE last_seen_at > ? ORDER BY last_seen_at DESC LIMIT ?',
    Date.now() - 5 * 60 * 1000,
    limit,
  );
}

export async function unreadNotifications(env: Env, userId: string): Promise<number> {
  const row = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0',
    userId,
  );
  return row?.n ?? 0;
}

export async function bookmarkedTopics(env: Env, userId: string, limit = 20): Promise<TopicRow[]> {
  return all<TopicRow>(
    env,
    `${TOPIC_SELECT} JOIN bookmarks b ON b.topic_id = t.id
     WHERE b.user_id = ? AND t.is_deleted = 0 ORDER BY b.created_at DESC LIMIT ?`,
    userId,
    limit,
  );
}

export async function likesReceived(env: Env, userId: string): Promise<number> {
  const row = await first<{ n: number }>(
    env,
    `SELECT COUNT(*) AS n FROM likes l JOIN posts p ON p.id = l.target_id AND l.target_type = 'post'
     WHERE p.author_id = ?`,
    userId,
  );
  return row?.n ?? 0;
}

export async function topicsRepliedBy(env: Env, userId: string, limit = 20): Promise<TopicRow[]> {
  return all<TopicRow>(
    env,
    `${TOPIC_SELECT}
     WHERE t.is_deleted = 0 AND EXISTS (
       SELECT 1 FROM posts p WHERE p.topic_id = t.id AND p.author_id = ? AND p.is_deleted = 0 AND p.position > 1
     )
     ORDER BY t.last_post_at DESC LIMIT ?`,
    userId,
    limit,
  );
}

export async function touchUser(env: Env, user: User): Promise<void> {
  if (user.last_seen_at && Date.now() - user.last_seen_at < 5 * 60 * 1000) return;
  await env.DB.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').bind(Date.now(), user.id).run();
}

/* ------------------------------------------------------------------ 私信 */

export interface ConversationRow {
  id: number;
  user_a_id: string;
  user_b_id: string;
  last_message_at: number;
  last_message_preview: string;
  a_unread: number;
  b_unread: number;
  other_id: string;
  other_username: string;
  other_name: string;
  other_avatar: string | null;
  unread: number;
}

/** 每对用户固定一条会话：字典序小的 id 存 a 列 */
export async function getOrCreateConversation(env: Env, userA: string, userB: string): Promise<ConversationRow['id']> {
  const [a, b] = userA < userB ? [userA, userB] : [userB, userA];
  const existing = await first<{ id: number }>(
    env,
    'SELECT id FROM conversations WHERE user_a_id = ? AND user_b_id = ?',
    a,
    b,
  );
  if (existing) return existing.id;
  const res = await env.DB.prepare(
    'INSERT OR IGNORE INTO conversations (user_a_id, user_b_id, last_message_at) VALUES (?, ?, ?)',
  )
    .bind(a, b, Date.now())
    .run();
  if (Number(res.meta.last_row_id) > 0) return Number(res.meta.last_row_id);
  const retry = await first<{ id: number }>(
    env,
    'SELECT id FROM conversations WHERE user_a_id = ? AND user_b_id = ?',
    a,
    b,
  );
  return retry?.id ?? 0;
}

export async function listConversations(env: Env, userId: string, limit = 50): Promise<ConversationRow[]> {
  return all<ConversationRow>(
    env,
    `SELECT c.*, o.id AS other_id, o.username AS other_username, o.display_name AS other_name, o.avatar_url AS other_avatar,
            CASE WHEN c.user_a_id = ? THEN c.a_unread ELSE c.b_unread END AS unread
     FROM conversations c
     JOIN users o ON o.id = CASE WHEN c.user_a_id = ? THEN c.user_b_id ELSE c.user_a_id END
     WHERE c.user_a_id = ? OR c.user_b_id = ?
     ORDER BY c.last_message_at DESC LIMIT ?`,
    userId,
    userId,
    userId,
    userId,
    limit,
  );
}

export async function getConversation(
  env: Env,
  id: number,
  userId: string,
): Promise<ConversationRow | null> {
  const row = await first<ConversationRow>(
    env,
    `SELECT c.*, o.id AS other_id, o.username AS other_username, o.display_name AS other_name, o.avatar_url AS other_avatar,
            CASE WHEN c.user_a_id = ? THEN c.a_unread ELSE c.b_unread END AS unread
     FROM conversations c
     JOIN users o ON o.id = CASE WHEN c.user_a_id = ? THEN c.user_b_id ELSE c.user_a_id END
     WHERE c.id = ? AND (c.user_a_id = ? OR c.user_b_id = ?)`,
    userId,
    userId,
    id,
    userId,
    userId,
  );
  return row;
}

export async function listMessages(
  env: Env,
  conversationId: number,
  before?: number,
  limit = 50,
): Promise<any[]> {
  if (before) {
    return all<any>(
      env,
      `SELECT m.*, u.username AS sender_username, u.display_name AS sender_name, u.avatar_url AS sender_avatar
       FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = ? AND m.is_deleted = 0 AND m.id < ?
       ORDER BY m.id DESC LIMIT ?`,
      conversationId,
      before,
      limit,
    );
  }
  const rows = await all<any>(
    env,
    `SELECT m.*, u.username AS sender_username, u.display_name AS sender_name, u.avatar_url AS sender_avatar
     FROM messages m JOIN users u ON u.id = m.sender_id
     WHERE m.conversation_id = ? AND m.is_deleted = 0
     ORDER BY m.id DESC LIMIT ?`,
    conversationId,
    limit,
  );
  return rows.reverse();
}

/** 发送私信：写入消息 + 更新会话预览/未读数，一个 batch 保证一致性 */
export async function sendMessage(
  env: Env,
  conversationId: number,
  senderId: string,
  body: string,
): Promise<number> {
  const now = Date.now();
  const html = renderMarkdown(body);
  const preview = excerptOf(body).slice(0, 120);
  // 消息写入与会话预览/未读数更新放在同一 batch（D1 单事务），避免只成功一半导致未读丢失
  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO messages (conversation_id, sender_id, body, body_html, created_at) VALUES (?, ?, ?, ?, ?)`,
    ).bind(conversationId, senderId, body, html, now),
    env.DB.prepare(
      `UPDATE conversations SET last_message_at = ?, last_message_preview = ?,
        a_unread = a_unread + (CASE WHEN user_a_id != ? THEN 1 ELSE 0 END),
        b_unread = b_unread + (CASE WHEN user_b_id != ? THEN 1 ELSE 0 END)
       WHERE id = ?`,
    ).bind(now, preview, senderId, senderId, conversationId),
  ]);
  return Number(results[0]?.meta?.last_row_id ?? 0);
}

/** 打开会话即已读：把对方发来的未读清零 */
export async function markConversationRead(env: Env, conversation: ConversationRow, userId: string): Promise<void> {
  if (conversation.unread <= 0) return;
  const col = conversation.user_a_id === userId ? 'a_unread' : 'b_unread';
  await env.DB.prepare(`UPDATE conversations SET ${col} = 0 WHERE id = ?`).bind(conversation.id).run();
}

export async function unreadConversations(env: Env, userId: string): Promise<number> {
  const row = await first<{ n: number }>(
    env,
    'SELECT COALESCE(SUM(CASE WHEN user_a_id = ? THEN a_unread ELSE b_unread END), 0) AS n FROM conversations WHERE user_a_id = ? OR user_b_id = ?',
    userId,
    userId,
    userId,
  );
  return row?.n ?? 0;
}

/** 提及某用户的帖子所在的主题（按 @username 文本匹配，排除主题作者本人的自我提及） */
export async function topicsMentioning(env: Env, username: string, userId: string, limit = 30): Promise<TopicRow[]> {
  const pattern = `%@${username.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  return all<TopicRow>(
    env,
    `${TOPIC_SELECT}
     WHERE t.is_deleted = 0 AND EXISTS (
       SELECT 1 FROM posts p
       WHERE p.topic_id = t.id AND p.is_deleted = 0 AND p.author_id != ?
         AND p.content LIKE ? ESCAPE '\\'
     )
     ORDER BY t.last_post_at DESC LIMIT ?`,
    userId,
    pattern,
    limit,
  );
}

/* ------------------------------------------------------------------ 标签 */

/** 热门标签（近期非删除主题的 tags 聚合，10 分钟进程内缓存） */
export function popularTags(env: Env, limit = 30): Promise<{ name: string; count: number }[]> {
  return memo(`popularTags:${limit}`, 600_000, async () => {
    // 只取最近 2000 个主题：单次冷启动最多扫 2000 行，配合长缓存控制免费额度下的 D1 行读取
    const rows = await all<{ tags: string }>(
      env,
      'SELECT tags FROM topics WHERE is_deleted = 0 AND tags != \'\' ORDER BY last_post_at DESC LIMIT 2000',
    );
    const counts = new Map<string, number>();
    for (const r of rows) {
      for (const raw of r.tags.split(',')) {
        const name = raw.trim();
        if (name) counts.set(name, (counts.get(name) || 0) + 1);
      }
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, limit);
  });
}

export async function topicsByTag(
  env: Env,
  tag: string,
  page = 1,
  perPage = 20,
): Promise<{ topics: TopicRow[]; total: number; totalPages: number; page: number }> {
  const pattern = `%,${tag.replace(/[\\%_]/g, (m) => `\\${m}`)},%`;
  const where = `WHERE t.is_deleted = 0 AND (',' || t.tags || ',') LIKE ? ESCAPE '\\'`;
  const topics = await all<TopicRow>(
    env,
    `${TOPIC_SELECT} ${where} ORDER BY t.is_pinned DESC, t.last_post_at DESC LIMIT ? OFFSET ?`,
    pattern,
    perPage,
    (page - 1) * perPage,
  );
  const countRow = await first<{ n: number }>(env, `SELECT COUNT(*) AS n FROM topics t ${where}`, pattern);
  const total = countRow?.n ?? 0;
  return { topics, total, totalPages: Math.max(1, Math.ceil(total / perPage)), page };
}

/* ------------------------------------------------------------------ 审计日志 */

export async function logAudit(
  env: Env,
  input: { actorId: string; action: string; targetType: string; targetId?: string | number; detail?: string },
): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO audit_logs (actor_id, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(input.actorId, input.action, input.targetType, String(input.targetId ?? ''), input.detail ?? '', Date.now())
    .run();
}

export async function listAuditLogs(env: Env, limit = 100): Promise<any[]> {
  return all<any>(
    env,
    `SELECT a.*, u.username AS actor_username, u.display_name AS actor_name, u.avatar_url AS actor_avatar
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
     ORDER BY a.created_at DESC LIMIT ?`,
    limit,
  );
}

/* ------------------------------------------------------------------ 禁言 */

/** 用户是否处于禁言中（muted_until 在未来） */
export function isMuted(user: { muted_until?: number | null }): boolean {
  return !!user.muted_until && user.muted_until > Date.now();
}

export type { Category, Post, Topic, TopicRow, User };
