import { reactToMoment, replyToChat, screenMoment } from './companion.mjs';
import { adminSchema, createAdministration, isAdminAlias } from './admin.mjs';
import { storedMemoryCategory } from './memory.mjs';
import { activitySchema, monitoringSchema, recordAccountActivity, recordChatActivity, recordChatTurn } from './analytics.mjs';
import { PHASE_FOUR_SCHEMA, relationshipInput, relationshipState, selfDeclaredAge } from './relationship.mjs';
import { builtInMoments, normalizedImage, PHASE_THREE_SCHEMA, PHASE_TWO_SCHEMA, postBodyLimit, storedImage } from './social.mjs';

export { PHASE_THREE_SCHEMA, PHASE_TWO_SCHEMA } from './social.mjs';
export { PHASE_FOUR_SCHEMA } from './relationship.mjs';
export const ADMIN_SCHEMA = [...adminSchema, ...activitySchema, ...monitoringSchema];

const characters = ['lin', 'yu', 'qing', 'xing'];
const avatars = ['moon', 'leaf', 'cloud', 'flower', 'star', 'tea'];
const regions = ['', '华北', '东北', '华东', '华中', '华南', '西南', '西北', '港澳台', '海外', '不愿透露'];
const defaultProfile = { nickname: '', avatar: 'moon', region: '', tags: [] };
const defaultSettings = { enterToSend: true, textSize: 'standard' };
const cookieName = 'xinqi_session';
const sessionLife = 60 * 60 * 24 * 90;
const bodyLimit = 16 * 1024;
const reactionDelay = 120_000;
const reactionLease = 60_000;
const encoder = new TextEncoder();
const activityRoutes = new Set(['GET /api/state', 'PATCH /api/profile', 'PATCH /api/settings',
  'POST /api/moments', 'POST /api/moments/comment', 'POST /api/moments/like', 'DELETE /api/conversations', 'DELETE /api/memories']);

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY,
    alias TEXT,
    alias_key TEXT UNIQUE,
    password_hash TEXT,
    password_salt TEXT,
    profile TEXT NOT NULL DEFAULT '{"nickname":"","avatar":"moon","region":"","tags":[]}',
    settings TEXT NOT NULL DEFAULT '{"enterToSend":true,"textSize":"standard"}',
    memory_epoch INTEGER NOT NULL DEFAULT 0,
    likes TEXT NOT NULL DEFAULT '[]'
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    session_hash TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES people(id),
    original_guest_id TEXT REFERENCES people(id),
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS conversations (
    person_id TEXT NOT NULL REFERENCES people(id),
    character_id TEXT NOT NULL,
    messages TEXT NOT NULL DEFAULT '[]',
    memories TEXT NOT NULL DEFAULT '[]',
    score INTEGER NOT NULL DEFAULT 0,
    memory_version INTEGER NOT NULL DEFAULT 0,
    lock_key TEXT,
    lock_at INTEGER,
    PRIMARY KEY(person_id, character_id)
  )`,
  ...PHASE_TWO_SCHEMA,
  ...PHASE_THREE_SCHEMA,
  ...PHASE_FOUR_SCHEMA,
  ...ADMIN_SCHEMA,
];

export const browserHeaders = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

class HttpError extends Error {
  constructor(status, message, code = 'request_failed') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function randomToken(size = 32) {
  return hex(crypto.getRandomValues(new Uint8Array(size)));
}

async function hashSession(token) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token))));
}

async function derivePassword(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const hash = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: 100_000 }, material, 256);
  return hex(new Uint8Array(hash));
}

function sameHash(actual, expected) {
  let difference = actual.length ^ expected.length;
  for (let index = 0; index < actual.length; index += 1) {
    difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

function personalInformation(value) {
  const compact = value.normalize('NFKC').replace(/[\s\p{P}]/gu, '');
  return /\d{7,}/.test(compact)
    || /\d{17}[\dXx]/.test(compact)
    || /[\w.+-]+\s*[@＠]\s*[\w.-]+\.[a-z]{2,}/i.test(value)
    || /(?:手机号|电话号码|身份证|真实姓名|住址|门牌|护照|银行卡|微信号|QQ号|\bhttps?:)/i.test(value)
    || /(?:省|市|区|县).{1,10}(?:路|街|弄|号|小区|室|单元)/u.test(value);
}

function profileText(value, length) {
  if (typeof value !== 'string') throw new HttpError(400, '请检查个人资料后再保存。');
  const trimmed = value.normalize('NFKC').trim();
  if (Array.from(trimmed).length > length || /\p{C}/u.test(trimmed) || personalInformation(trimmed)) {
    throw new HttpError(400, '请使用昵称和兴趣标签，避免填写联系方式、证件或详细地址。');
  }
  return trimmed;
}

function contactIdentifier(input) {
  if (input.includes('@')) {
    const parts = input.toLowerCase().split('@');
    const [local, domain] = parts;
    const labels = domain?.split('.') ?? [];
    const localWords = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
    if (parts.length !== 2 || local.length > 64 || !localWords.test(local) || labels.length < 2
        || !/^[a-z][a-z0-9-]{1,62}$/.test(labels.at(-1))
        || !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
      throw new HttpError(400, '请输入有效的邮箱地址。');
    }
    return `email:${local}@${domain}`;
  }

  if (!/^[+\d][\d ()-]*$/.test(input)) return null;
  const digitsAndPrefix = input.replace(/[ ()-]/g, '');
  if (!digitsAndPrefix.startsWith('+') && digitsAndPrefix.length < 7) return null;
  const phone = digitsAndPrefix.replace(/^00/, '+');
  const mainland = /^(?:\+86)?(1[3-9]\d{9})$/.exec(phone);
  if (mainland) return `phone:+86${mainland[1]}`;
  if (/^\+(?!86)[1-9]\d{7,14}$/.test(phone)) return `phone:${phone}`;
  throw new HttpError(400, '请输入有效的手机号。');
}

async function credentials(body, requireContact = false) {
  const input = body.identifier ?? body.alias;
  if (typeof input !== 'string' || input.length > 254) throw new HttpError(400, '请检查邮箱或手机号。');
  const password = body.password;
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new HttpError(400, '密码需为 8 至 128 个字符。');
  }
  const normalized = input.normalize('NFKC').trim();
  const contact = contactIdentifier(normalized);
  // Only the lookup key is stored. The display alias is generated independently.
  if (contact) return { aliasKey: `contact:${await hashSession(`xinqi:${contact}`)}`, password };
  if (requireContact) throw new HttpError(400, '请输入有效的邮箱或手机号。');

  const alias = profileText(input, 16);
  if (!/^[\p{L}\p{N}_-]{2,16}$/u.test(alias)) throw new HttpError(400, '昵称需为 2 至 16 个文字、数字、下划线或短横线。');
  return { alias, aliasKey: alias.toLowerCase(), password };
}

function cookieValue(request) {
  const entry = request.headers.get('cookie')?.split(';').map((value) => value.trim())
    .find((value) => value.startsWith(`${cookieName}=`));
  const token = entry?.slice(cookieName.length + 1);
  return /^[a-f0-9]{64}$/.test(token || '') ? token : null;
}

async function readBody(request, optional = false, limit = bodyLimit) {
  if (!request.body && optional) return {};
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new HttpError(415, '请刷新页面后再试。');
  }
  if (Number(request.headers.get('content-length')) > limit) throw new HttpError(413, '这次的内容太长了。');
  const reader = request.body?.getReader();
  let size = 0;
  let text = '';
  const decoder = new TextDecoder();
  while (reader) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new HttpError(413, '这次的内容太长了。');
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, '请刷新页面后再试。');
  }
}

function checkOrigin(request) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if ((origin && origin !== new URL(request.url).origin) || site === 'cross-site' || site === 'same-site') {
    throw new HttpError(403, '请在心栖页面内进行此操作。');
  }
}

function characterId(value, optional = false) {
  if (optional && value === undefined) return null;
  if (!characters.includes(value)) throw new HttpError(400, '请先选择一位聊天伴侣。');
  return value;
}

function conversationView(row) {
  // Phase-one messages and memories may include material allowed by the earlier policy.
  const approved = (value) => JSON.parse(value ?? '[]')
    .filter((entry) => entry?.approved === true)
    .map(({ approved, ...entry }) => entry);
  return {
    conversation: approved(row?.messages),
    memories: approved(row?.memories),
  };
}

function publicConversation({ conversation, memories }) {
  return {
    conversation: conversation.map(({ id, from, text, at }) => ({ id, from, text, at })),
    memories: memories.map(({ id, at }) => ({ id, at })),
  };
}

function publicInteraction(result) {
  return result.outcome === 'normal' ? result : { outcome: 'private', reply: result.reply };
}

function approvedRecords(previous, entries) {
  const legacy = JSON.parse(previous ?? '[]').filter((entry) => entry?.approved !== true);
  return JSON.stringify(legacy.concat(entries.map((entry) => ({ ...entry, approved: true }))));
}

function submittedId(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{16,64}$/.test(value)) {
    throw new HttpError(400, '请刷新页面后重新发送。');
  }
  return value;
}

const unknownReply = Object.freeze({ outcome: 'unknown', reply: '我还没能理解这次的内容。你可以换一种说法，再试一次。' });

async function screening(options, classifyOnly = false) {
  try {
    const result = await (classifyOnly ? screenMoment(options) : replyToChat(options));
    if (classifyOnly && result?.outcome === 'normal') {
      const imageSummary = typeof result.imageSummary === 'string' ? result.imageSummary.trim().slice(0, 320) : '';
      if (options.image && !imageSummary) return unknownReply;
      return { outcome: 'normal', imageSummary: options.image ? imageSummary : '' };
    }
    if (typeof result?.reply !== 'string' || !result.reply.trim()) {
      if (options.telemetry) options.telemetry.result = 'error';
      return unknownReply;
    }
    if (result.outcome === 'normal') return result;
    if (['filtered', 'high', 'urgent', 'unknown'].includes(result.outcome)) {
      return { outcome: result.outcome, reply: result.reply };
    }
  } catch {
    if (options.telemetry) options.telemetry.result = 'error';
    return unknownReply;
  }
  if (options.telemetry) options.telemetry.result = 'error';
  return unknownReply;
}

function savedMemories(current, notes, at) {
  const updated = [...current];
  for (const note of notes.slice(0, 4)) {
    if (typeof note?.text !== 'string') continue;
    const text = note.text.trim().slice(0, 120);
    if (!text || personalInformation(text) || updated.some((item) => item.text === text)) continue;
    updated.push({ id: randomToken(16), text, category: storedMemoryCategory(note), at });
  }
  return updated.slice(-24);
}

export function createApp({ database, apiKey = '', adminCredential = '', secureCookies = true, rateKey = () => '' }) {
  const prepare = (sql, ...args) => database.prepare(sql).bind(...args);
  const first = (sql, ...args) => prepare(sql, ...args).first();
  const run = (sql, ...args) => prepare(sql, ...args).run();
  const all = async (sql, ...args) => (await prepare(sql, ...args).all()).results;
  const rates = new Map();

  async function monitor(operation) {
    try {
      return await operation();
    } catch {
      console.warn('Could not record monitoring data');
    }
  }

  function throttle(key, maximum, period) {
    const now = Date.now();
    if (rates.size >= 1024) {
      for (const [entry, value] of rates) if (value.until <= now) rates.delete(entry);
      if (rates.size >= 1024) rates.delete(rates.keys().next().value);
    }
    let bucket = rates.get(key);
    if (!bucket || bucket.until <= now) {
      bucket = { hits: 0, until: now + period };
      rates.set(key, bucket);
    }
    if (bucket.hits >= maximum) throw new HttpError(429, '操作有点频繁，请稍等一会儿再试。', 'slow_down');
    bucket.hits += 1;
  }

  function json(data, status = 200, token) {
    const headers = new Headers({
      ...browserHeaders,
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
    });
    if (token !== undefined) {
      const secure = secureCookies ? '; Secure' : '';
      headers.set('Set-Cookie', `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? sessionLife : 0}${secure}`);
    }
    return new Response(JSON.stringify(data), { status, headers });
  }

  const administration = createAdministration({ database, apiKey, credential: adminCredential, secureCookies, json, readBody,
    problem: (status, message, code) => new HttpError(status, message, code), throttle, rateKey, randomToken,
    hashSession, derivePassword, sameHash });
  const workflowSettings = async () => (await administration.workflow()).settings;

  async function newSession() {
    const token = randomToken();
    return { token, hash: await hashSession(token), expires: Date.now() + sessionLife * 1000 };
  }

  async function currentSession(request) {
    const token = cookieValue(request);
    if (!token) return null;
    return first(`SELECT s.session_hash, s.person_id, p.alias
      FROM sessions s JOIN people p ON p.id = s.person_id
      WHERE s.session_hash = ? AND s.expires_at > ? AND p.alias IS NOT NULL`, await hashSession(token), Date.now());
  }

  async function momentFeed(personId, likes) {
    const [posts, comments, reactionStatus] = await database.batch([
      prepare(`SELECT p.id, p.character_id, p.message, p.posted_at, p.liked, p.ai_liked,
        p.image IS NOT NULL AS has_image, n.id AS reaction_notice
        FROM user_moments p LEFT JOIN moment_notifications n
          ON n.moment_id = p.id AND n.person_id = p.person_id AND n.read_at IS NULL
        WHERE p.person_id = ? ORDER BY p.posted_at DESC, p.id LIMIT 60`, personId),
      prepare(`SELECT id, moment_id, character_id, message, posted_at FROM moment_comments
        WHERE person_id = ? ORDER BY posted_at DESC, rowid DESC LIMIT 600`, personId),
      prepare(`SELECT
        (SELECT MAX(id) FROM moment_notifications WHERE person_id = ? AND read_at IS NULL) AS unread_through,
        (SELECT MIN(available_at) FROM moment_reactions WHERE person_id = ? AND finished_at IS NULL) AS next_reaction_at`,
      personId, personId),
    ]);
    const byMoment = new Map();
    for (const comment of comments.results.reverse()) {
      if (!byMoment.has(comment.moment_id)) byMoment.set(comment.moment_id, []);
      byMoment.get(comment.moment_id).push({
        id: comment.id, characterId: comment.character_id, text: comment.message, at: comment.posted_at,
      });
    }
    const status = reactionStatus.results[0];
    return {
      posts: posts.results.map((post) => ({
        id: post.id, characterId: post.character_id, text: post.message, at: post.posted_at,
        liked: Boolean(post.liked), aiLiked: Boolean(post.ai_liked),
        reactionNotice: post.reaction_notice,
        imageUrl: post.has_image ? `/api/moments/image/${post.id}` : null,
        comments: byMoment.get(post.id) ?? [],
      })),
      aiComments: Object.fromEntries(Object.keys(builtInMoments).map((key) => [key, byMoment.get(key) ?? []])),
      likes,
      unreadThrough: status.unread_through,
      nextReactionAt: status.next_reaction_at,
      serverNow: Date.now(),
    };
  }

  async function state(personId) {
    const [person, rows] = await database.batch([
      prepare('SELECT alias, profile, settings, likes FROM people WHERE id = ?', personId),
      prepare('SELECT character_id, messages, memories FROM conversations WHERE person_id = ?', personId),
    ]);
    const record = person.results[0];
    const likedMoments = JSON.parse(record.likes);
    const response = {
      account: { alias: record.alias },
      profile: { ...defaultProfile, ...JSON.parse(record.profile) },
      settings: { ...defaultSettings, ...JSON.parse(record.settings), rememberNote: true },
      conversations: {},
      memories: {},
      moments: await momentFeed(personId, likedMoments),
      likedMoments,
      chatAvailable: Boolean(apiKey),
    };
    for (const id of characters) {
      const row = rows.results.find((entry) => entry.character_id === id);
      const { conversation, memories } = publicConversation(conversationView(row));
      response.conversations[id] = conversation;
      response.memories[id] = memories;
    }
    return response;
  }

  async function register(request, session) {
    if (session) throw new HttpError(409, '请先退出当前账户。');
    throttle(`auth:${rateKey(request)}`, 14, 60_000);
    const body = await readBody(request);
    const { alias, aliasKey, password } = await credentials(body, Object.hasOwn(body, 'identifier'));
    const id = randomToken(16);
    const displayAlias = alias ?? `栖友${id.slice(0, 14)}`;
    const salt = randomToken(16);
    const [passwordHash, replacement] = await Promise.all([derivePassword(password, salt), newSession()]);
    const [changed] = await database.batch([
      prepare(`INSERT INTO people (id, alias, alias_key, password_hash, password_salt, settings) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (alias_key) DO NOTHING`, id, displayAlias, aliasKey, passwordHash, salt, JSON.stringify(defaultSettings)),
      prepare(`INSERT INTO sessions (session_hash, person_id, expires_at)
        SELECT ?, id, ? FROM people WHERE id = ?`, replacement.hash, replacement.expires, id),
    ]);
    if (!changed.meta.changes) throw new HttpError(409, alias ? '此昵称不可用，请换一个昵称。' : '此邮箱或手机号已注册，请直接登录。');
    await monitor(() => recordAccountActivity(database, id));
    return json(await state(id), 200, replacement.token);
  }

  async function login(request, session) {
    if (session) throw new HttpError(409, '请先退出当前账户。');
    throttle(`auth:${rateKey(request)}`, 14, 60_000);
    const body = await readBody(request);
    if (isAdminAlias(body.identifier ?? body.alias)) return administration.login(request, body.password);
    const { aliasKey, password } = await credentials(body);
    const person = await first('SELECT id, password_hash, password_salt FROM people WHERE alias_key = ?', aliasKey);
    const derived = await derivePassword(password, person?.password_salt || '00000000000000000000000000000000');
    if (!sameHash(derived, person?.password_hash || '') || !person) throw new HttpError(401, '登录信息或密码不正确。', 'invalid_credentials');
    const replacement = await newSession();
    await run('INSERT INTO sessions (session_hash, person_id, expires_at) VALUES (?, ?, ?)', replacement.hash, person.id, replacement.expires);
    await monitor(() => recordAccountActivity(database, person.id));
    return json(await state(person.id), 200, replacement.token);
  }

  async function logout(session) {
    await run('DELETE FROM sessions WHERE session_hash = ?', session.session_hash);
    return json({ account: null }, 200, '');
  }

  async function updateProfile(request, id) {
    const body = await readBody(request);
    if (Object.keys(body).some((key) => !Object.hasOwn(defaultProfile, key))) throw new HttpError(400, '此资料无法保存。');
    const patch = {};
    if (Object.hasOwn(body, 'nickname')) patch.nickname = profileText(body.nickname, 16);
    if (Object.hasOwn(body, 'avatar')) {
      if (!avatars.includes(body.avatar)) throw new HttpError(400, '请选择一个头像。');
      patch.avatar = body.avatar;
    }
    if (Object.hasOwn(body, 'region')) {
      if (!regions.includes(body.region)) throw new HttpError(400, '请选择列表里的地区。');
      patch.region = body.region;
    }
    if (Object.hasOwn(body, 'tags')) {
      if (!Array.isArray(body.tags) || body.tags.length > 5) throw new HttpError(400, '最多可以保存 5 个标签。');
      patch.tags = [...new Set(body.tags.map((tag) => profileText(tag, 10)).filter(Boolean))];
    }
    await run('UPDATE people SET profile = json_patch(profile, ?) WHERE id = ?', JSON.stringify(patch), id);
  }

  async function updateSettings(request, id) {
    const patch = await readBody(request);
    for (const [key, value] of Object.entries(patch)) {
      if (!Object.hasOwn(defaultSettings, key) || (key === 'textSize' ? !['standard', 'large'].includes(value) : typeof value !== 'boolean')) {
        throw new HttpError(400, '请检查设置后再保存。');
      }
    }
    await run('UPDATE people SET settings = json_patch(settings, ?) WHERE id = ?', JSON.stringify(patch), id);
  }

  async function clearConversation(request, id) {
    const body = await readBody(request, true);
    const selected = characterId(body.characterId, true);
    await database.batch([
      prepare('DELETE FROM companion_relationships WHERE person_id = ? AND (? IS NULL OR character_id = ?)', id, selected, selected),
      prepare('DELETE FROM conversations WHERE person_id = ? AND (? IS NULL OR character_id = ?)', id, selected, selected),
    ]);
  }

  async function deleteMemory(request, id) {
    const body = await readBody(request, true);
    const selected = characterId(body.characterId, true);
    if (body.memoryId === undefined) {
      await run("UPDATE conversations SET memories = '[]', memory_version = memory_version + 1 WHERE person_id = ? AND (? IS NULL OR character_id = ?)", id, selected, selected);
      return;
    }
    if (!selected || typeof body.memoryId !== 'string' || !/^[a-f0-9]{32}$/.test(body.memoryId)) throw new HttpError(400, '请选择要删除的记忆。');
    await run(`UPDATE conversations SET memories = (SELECT json_group_array(json(entry.value))
      FROM json_each(conversations.memories) entry WHERE json_extract(entry.value, '$.id') <> ?),
      memory_version = memory_version + 1 WHERE person_id = ? AND character_id = ?`, body.memoryId, id, selected);
  }

  async function likeMoment(request, id) {
    const { momentId, liked } = await readBody(request);
    if (typeof momentId !== 'string' || typeof liked !== 'boolean') throw new HttpError(400, '找不到这条朋友圈。');
    if (!Object.hasOwn(builtInMoments, momentId)) {
      const updated = await run('UPDATE user_moments SET liked = ? WHERE id = ? AND person_id = ?', Number(liked), momentId, id);
      if (!updated.meta.changes) throw new HttpError(404, '找不到这条朋友圈。');
      return;
    }
    if (liked) {
      await run(`UPDATE people SET likes = json_insert(likes, '$[#]', ?) WHERE id = ?
        AND NOT EXISTS (SELECT 1 FROM json_each(people.likes) WHERE value = ?)`, momentId, id, momentId);
      return;
    }
    await run(`UPDATE people SET likes = (SELECT json_group_array(entry.value)
      FROM json_each(people.likes) entry WHERE entry.value <> ?) WHERE id = ?`, momentId, id);
  }

  async function momentImage(momentId, personId, headOnly) {
    const record = await first('SELECT image FROM user_moments WHERE id = ? AND person_id = ?', momentId, personId);
    if (!record?.image) throw new HttpError(404, '找不到这张图片。');
    const { mime, bytes } = storedImage(record.image);
    return new Response(headOnly ? null : bytes, { headers: {
      ...browserHeaders,
      'Cache-Control': 'private, no-store',
      'Content-Type': mime,
      'Content-Length': String(bytes.length),
      'Cross-Origin-Resource-Policy': 'same-origin',
    } });
  }

  async function momentState(personId) {
    const person = await first('SELECT likes FROM people WHERE id = ?', personId);
    const likedMoments = JSON.parse(person.likes);
    return { outcome: 'normal', moments: await momentFeed(personId, likedMoments), likedMoments };
  }

  async function markMomentReactionsRead(request, personId) {
    const { through } = await readBody(request);
    if (!Number.isSafeInteger(through) || through < 1) throw new HttpError(400, '请刷新朋友圈后再试。');
    await run(`UPDATE moment_notifications SET read_at = ?
      WHERE person_id = ? AND read_at IS NULL AND id <= ?
      AND EXISTS (SELECT 1 FROM moment_notifications WHERE person_id = ? AND id = ?)`,
    Date.now(), personId, through, personId, through);
    return await momentState(personId);
  }

  async function runMomentReaction(momentId) {
    const started = Date.now();
    const token = randomToken(16);
    const job = await first(`UPDATE moment_reactions SET lease_token = ?, lease_until = ?, attempts = attempts + 1
      WHERE moment_id = ? AND finished_at IS NULL AND available_at <= ? AND (lease_until IS NULL OR lease_until <= ?)
      RETURNING person_id, image_summary, attempts`, token, started + reactionLease, momentId, started, started);
    if (!job) return false;
    const personId = job.person_id;
    const post = await first('SELECT message, character_id FROM user_moments WHERE id = ? AND person_id = ?', momentId, personId);
    let reaction;
    if (post) {
      try {
        reaction = await reactToMoment({ character: post.character_id, text: post.message, imageSummary: job.image_summary, apiKey,
          workflow: await workflowSettings() });
      } catch {
        reaction = null;
      }
    }
    const replied = typeof reaction?.reply === 'string' ? reaction.reply.trim() : '';
    const liked = reaction?.like === true;
    const finished = Date.now();
    if (!replied && !liked) {
      const backoff = Math.min(300_000, 10_000 * 2 ** Math.min(5, job.attempts - 1));
      // A slow attempt cannot unlock a lease that another worker acquired in the meantime.
      await run(`UPDATE moment_reactions SET available_at = ?, lease_token = NULL, lease_until = NULL
        WHERE moment_id = ? AND lease_token = ?`, finished + backoff, momentId, token);
      return false;
    }
    const owned = 'EXISTS (SELECT 1 FROM moment_reactions WHERE moment_id = ? AND lease_token = ? AND finished_at IS NULL)';
    const operations = [];
    if (replied) {
      operations.push(prepare(`INSERT INTO moment_comments (id, person_id, moment_id, character_id, message, posted_at)
        SELECT ?, ?, ?, ?, ?, ? WHERE ${owned}`, randomToken(16), personId, momentId, post.character_id, replied, finished, momentId, token));
    }
    if (liked) {
      operations.push(prepare(`UPDATE user_moments SET ai_liked = 1 WHERE id = ? AND person_id = ? AND ${owned}`,
      momentId, personId, momentId, token));
    }
    operations.push(
      prepare(`INSERT INTO moment_notifications (moment_id, person_id) SELECT ?, ? WHERE ${owned}`, momentId, personId, momentId, token),
      prepare(`UPDATE moment_reactions SET finished_at = ?, lease_token = NULL, lease_until = NULL
        WHERE moment_id = ? AND lease_token = ? AND finished_at IS NULL`, finished, momentId, token),
    );
    const results = await database.batch(operations);
    return Boolean(results.at(-1).meta.changes);
  }

  async function runDueReactions(personId = null) {
    if (!apiKey) return 0;
    const now = Date.now();
    const due = `finished_at IS NULL AND available_at <= ? AND (lease_until IS NULL OR lease_until <= ?)`;
    const pending = personId === null
      ? await all(`SELECT moment_id FROM moment_reactions WHERE ${due} ORDER BY available_at LIMIT 4`, now, now)
      : await all(`SELECT moment_id FROM moment_reactions WHERE person_id = ? AND ${due} ORDER BY available_at LIMIT 1`, personId, now, now);
    const completed = await Promise.all(pending.map(({ moment_id }) => runMomentReaction(moment_id)));
    return completed.filter(Boolean).length;
  }

  async function recentApprovedMoments(personId) {
    const rows = await all(`SELECT p.message, p.posted_at, r.image_summary
      FROM user_moments p LEFT JOIN moment_reactions r ON r.moment_id = p.id AND r.person_id = p.person_id
      WHERE p.person_id = ? AND (p.message <> '' OR r.image_summary <> '')
      ORDER BY p.posted_at DESC, p.id LIMIT 6`, personId);
    return rows.map((row) => ({ text: row.message, imageSummary: row.image_summary ?? '', at: row.posted_at }));
  }

  async function momentInteraction(request, session, surface) {
    const id = session.person_id;
    const publishing = surface === 'moment';
    throttle(`moments-source:${rateKey(request)}`, 70, 60_000);
    const body = await readBody(request, false, publishing ? postBodyLimit : bodyLimit);
    const requestId = submittedId(body.requestId);
    const entered = publishing ? body.text : body.message;
    const message = typeof entered === 'string' ? entered.trim() : '';
    const image = publishing && body.image != null ? normalizedImage(body.image) : null;
    if (publishing && body.image != null && !image) throw new HttpError(400, '请选择一张清晰的 JPEG 或 PNG 图片后重试。', 'invalid_image');
    if ((!message && !image) || message.length > 1000) throw new HttpError(400, '请写下 1 至 1000 字，发布时也可以只选一张图片。');

    let target = null;
    if (!publishing) {
      if (typeof body.momentId !== 'string') throw new HttpError(400, '找不到这条朋友圈。');
      const builtIn = Object.hasOwn(builtInMoments, body.momentId) && builtInMoments[body.momentId];
      target = builtIn ? { character_id: builtIn[0], message: builtIn[1] }
        : await first(`SELECT p.character_id, p.message, r.image_summary,
          r.moment_id IS NOT NULL AND r.finished_at IS NULL AS waiting_reaction
          FROM user_moments p LEFT JOIN moment_reactions r ON r.moment_id = p.id
          WHERE p.id = ? AND p.person_id = ?`, body.momentId, id);
      if (!target) throw new HttpError(404, '找不到这条朋友圈。');
    }
    const entry = randomToken(16);
    const selected = publishing ? characters[Number.parseInt(entry.slice(0, 2), 16) % characters.length] : target.character_id;
    const lock = randomToken(16);
    const now = Date.now();
    const acquired = await run(`INSERT INTO moment_locks (person_id, lock_key, lock_at) VALUES (?, ?, ?)
      ON CONFLICT (person_id) DO UPDATE SET lock_key = excluded.lock_key, lock_at = excluded.lock_at
      WHERE moment_locks.lock_at < ?`, id, lock, now, now - 120_000);
    if (!acquired.meta.changes) throw new HttpError(409, '刚刚的互动仍在处理，请稍后再试。', 'moments_busy');

    try {
      const existing = publishing
        ? await first('SELECT message, image FROM user_moments WHERE person_id = ? AND request_id = ?', id, requestId)
        : await first('SELECT message, moment_id FROM moment_comments WHERE person_id = ? AND request_id = ?', id, requestId);
      if (existing) {
        const sameTarget = publishing ? existing.image === image : existing.moment_id === body.momentId;
        if (existing.message !== message || !sameTarget) throw new HttpError(409, '这次的内容有变动，请重新发送。', 'request_conflict');
        return await momentState(id);
      }
      throttle(`moments:${id}`, 12, 60_000);
      const classifyOnly = publishing || Boolean(target?.waiting_reaction);
      const result = await screening({
        character: selected, messages: [{ role: 'user', content: message }], surface, image,
        momentContext: [target?.message, target?.image_summary].filter(Boolean).join('\n') || undefined, apiKey,
        workflow: await workflowSettings(),
      }, classifyOnly);
      if (result.outcome !== 'normal') return result;
      const finished = Date.now();
      const momentId = publishing ? entry : body.momentId;
      const active = `EXISTS (SELECT 1 FROM moment_locks WHERE person_id = ? AND lock_key = ?)
        AND EXISTS (SELECT 1 FROM sessions WHERE session_hash = ? AND expires_at > ?)`;
      const sessionValues = [id, lock, session.session_hash, finished];
      const create = publishing
        ? prepare(`INSERT INTO user_moments (id, person_id, request_id, character_id, message, image, posted_at)
          SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${active}`, entry, id, requestId, selected, message, image, finished, ...sessionValues)
        : prepare(`INSERT INTO moment_comments (id, person_id, moment_id, request_id, message, posted_at)
          SELECT ?, ?, ?, ?, ?, ? WHERE ${active}`, entry, id, momentId, requestId, message, now, ...sessionValues);
      const savedEntry = publishing ? 'user_moments' : 'moment_comments';
      const exists = `EXISTS (SELECT 1 FROM ${savedEntry} WHERE id = ? AND person_id = ?)`;
      const operations = [create];
      if (publishing) {
        operations.push(prepare(`INSERT INTO moment_reactions (moment_id, person_id, image_summary, available_at)
          SELECT ?, ?, ?, ? WHERE ${exists}`, entry, id, result.imageSummary, finished + reactionDelay, entry, id));
      } else if (!classifyOnly) {
        operations.push(prepare(`INSERT INTO moment_comments (id, person_id, moment_id, character_id, message, posted_at)
          SELECT ?, ?, ?, ?, ?, ? WHERE ${exists}`, randomToken(16), id, momentId, selected, result.reply, finished, entry, id));
        if (result.like === true && !Object.hasOwn(builtInMoments, momentId)) {
          operations.push(prepare(`UPDATE user_moments SET ai_liked = 1 WHERE id = ? AND person_id = ? AND ${exists}`, momentId, id, entry, id));
        }
      }
      const [saved] = await database.batch(operations);
      if (!saved.meta.changes) throw new HttpError(409, '登录状态已变化，请重新登录后再试。', 'login_required');
      return await momentState(id);
    } finally {
      await run('DELETE FROM moment_locks WHERE person_id = ? AND lock_key = ?', id, lock);
    }
  }

  async function revokeRelationship(id, character, forgetNickname) {
    await run(`UPDATE companion_relationships
      SET details = json_set(details, '$.partner', json('false'), '$.nickname', CASE WHEN ? THEN '' ELSE json_extract(details, '$.nickname') END)
      WHERE person_id = ? AND (? IS NULL OR character_id = ?)`, Number(forgetNickname), id, character, character);
  }

  async function chat(request, session) {
    const body = await readBody(request);
    const selected = characterId(body.characterId);
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (message.length < 1 || message.length > 2000) throw new HttpError(400, '请发送 1 至 2000 字的消息。');
    const requestId = submittedId(body.requestId);
    const id = session.person_id;
    await run('INSERT INTO conversations (person_id, character_id) VALUES (?, ?) ON CONFLICT DO NOTHING', id, selected);
    const lock = randomToken(16);
    const now = Date.now();
    const row = await first(`UPDATE conversations SET lock_key = ?, lock_at = ?
      WHERE person_id = ? AND character_id = ? AND (lock_key IS NULL OR lock_at < ?)
      RETURNING messages, memories, memory_version`, lock, now, id, selected, now - 120_000);
    if (!row) throw new HttpError(409, '对方还在回复上一条消息，请稍后重试。', 'chat_busy');
    let telemetry;
    let completed = false;
    try {
      const prior = conversationView(row);
      const original = prior.conversation.find((entry) => entry.from === 'user' && entry.id === requestId);
      if (original) {
        if (original.text !== message) throw new HttpError(409, '这条消息已更新，请重新发送。', 'request_conflict');
        return { outcome: 'normal', ...publicConversation(prior) };
      }
      throttle(`chat:${id}`, 18, 60_000);
      throttle(`chat-source:${rateKey(request)}`, 75, 60_000);
      telemetry = { result: 'handled', calls: 0, metered: 0, tokens: 0 };
      const declared = selfDeclaredAge(message);
      const { exit, nickname } = relationshipInput(message);
      if (declared === -1) {
        await database.batch([
          prepare(`INSERT INTO account_maturity (person_id, status) VALUES (?, -1)
            ON CONFLICT(person_id) DO UPDATE SET status = -1, revision = revision + 1 WHERE status <> -1`, id),
          prepare(`UPDATE companion_relationships SET details = json_set(details, '$.partner', json('false'), '$.nickname', '') WHERE person_id = ?`, id),
        ]);
      } else if (exit) {
        await revokeRelationship(id, selected, true);
      } else if (nickname === '') {
        await run(`UPDATE companion_relationships SET details = json_set(details, '$.nickname', '') WHERE person_id = ? AND character_id = ?`, id, selected);
      }
      const [recentMoments, savedRelationship, maturity, workflow] = await Promise.all([
        recentApprovedMoments(id),
        first('SELECT score, details FROM companion_relationships WHERE person_id = ? AND character_id = ?', id, selected),
        first('SELECT status, revision FROM account_maturity WHERE person_id = ?', id),
        workflowSettings(),
      ]);
      const messages = prior.conversation.slice(-24).map((entry) => ({
        role: entry.from === 'user' ? 'user' : 'assistant', content: entry.text,
        id: entry.id, helpfulTarget: entry.helpfulTarget === true, recalled: entry.recalled === true,
      }));
      messages.push({ role: 'user', content: message });
      const relationship = relationshipState(savedRelationship);
      const adult = declared === 1 || maturity?.status === 1;
      const result = await screening({ character: selected, messages, memories: prior.memories, rememberNote: true, recentMoments,
        relationship, adult, surface: 'chat', apiKey, workflow, telemetry });
      if (result.outcome !== 'normal') return exit && result.outcome === 'unknown'
        ? { outcome: 'private', reply: '好，我们接下来按朋友的方式聊。' } : result;
      const finished = Date.now();
      const conversation = prior.conversation.concat(
        { id: requestId, from: 'user', text: message, at: now },
        { id: randomToken(16), from: 'companion', text: result.reply, at: finished,
          helpfulTarget: result.helpfulTarget === true, recalled: result.recalled === true },
      ).slice(-120);
      const notes = Array.isArray(result.memories) ? result.memories : [];
      const memories = savedMemories(prior.memories, notes, finished);
      const { score, ...details } = result.relationship ?? relationship;
      const operations = [prepare(`UPDATE conversations SET messages = ?,
        memories = CASE WHEN memory_version = ? THEN ? ELSE memories END
        WHERE person_id = ? AND character_id = ? AND lock_key = ?
          AND EXISTS (SELECT 1 FROM sessions WHERE session_hash = ? AND expires_at > ?)
          AND COALESCE((SELECT revision FROM account_maturity WHERE person_id = ?), 0) = ?`,
      approvedRecords(row.messages, conversation), row.memory_version, approvedRecords(row.memories, memories),
      id, selected, lock, session.session_hash, finished, id, maturity?.revision ?? 0)];
      const accepted = `EXISTS (SELECT 1 FROM conversations WHERE person_id = ? AND character_id = ? AND lock_key = ?
        AND json_extract(messages, '$[#-2].id') = ?)`;
      operations.push(prepare(`INSERT INTO companion_relationships (person_id, character_id, score, details)
        SELECT ?, ?, ?, ? WHERE ${accepted}
        ON CONFLICT(person_id, character_id) DO UPDATE SET score = excluded.score, details = excluded.details`,
      id, selected, score, JSON.stringify(details), id, selected, lock, requestId));
      if (declared === 1) operations.push(prepare(`INSERT INTO account_maturity (person_id, status) SELECT ?, 1 WHERE ${accepted}
        ON CONFLICT(person_id) DO UPDATE SET status = 1, revision = revision + 1 WHERE status <> 1`, id, id, selected, lock, requestId));
      operations.push(prepare(`SELECT messages, memories FROM conversations WHERE person_id = ? AND character_id = ? AND lock_key = ?`, id, selected, lock));
      const committed = await database.batch(operations);
      if (!committed[0].meta.changes) throw new HttpError(409, '聊天记录刚刚有变化，请重试这条消息。', 'chat_changed');
      completed = telemetry.result !== 'error';
      return { outcome: 'normal', ...publicConversation(conversationView(committed.at(-1).results[0])) };
    } catch (error) {
      if (telemetry) telemetry.result = 'error';
      throw error;
    } finally {
      const finishedAt = Date.now();
      await run('UPDATE conversations SET lock_key = NULL, lock_at = NULL WHERE person_id = ? AND character_id = ? AND lock_key = ?', id, selected, lock);
      if (telemetry) await monitor(() => recordChatTurn(database, {
        personId: id, character: selected, requestId, startedAt: now, finishedAt, completed, result: telemetry.result,
        tokens: telemetry.calls > 0 && telemetry.metered === telemetry.calls ? telemetry.tokens : null,
      }));
    }
  }

  async function handleRequest(request) {
    try {
      const url = new URL(request.url);
      const { pathname } = url;
      const route = `${request.method} ${pathname}`;
      if (route === 'GET /api/health') return json({ ok: true, app: 'xinqi' });
      checkOrigin(request);
      if (pathname.startsWith('/api/admin/')) return await administration.handle(request, url);
      if (route === 'GET /api/state' && await administration.current(request)) return json({ account: null, admin: true });
      const session = await currentSession(request);
      if (route === 'POST /api/register') return await register(request, session);
      if (route === 'POST /api/login') return await login(request, session);
      if (!session) {
        if (route === 'GET /api/state') return json({ account: null });
        throw new HttpError(401, '请注册或登录后再继续。', 'login_required');
      }
      const id = session.person_id;
      if (activityRoutes.has(route)) await monitor(() => recordAccountActivity(database, id));
      const imageMatch = /^\/api\/moments\/image\/([a-f0-9]{32})$/.exec(pathname);
      if (imageMatch && ['GET', 'HEAD'].includes(request.method)) {
        return await momentImage(imageMatch[1], id, request.method === 'HEAD');
      }
      switch (route) {
        case 'GET /api/state': break;
        case 'POST /api/logout': return await logout(session);
        case 'POST /api/chat': return json(publicInteraction(await chat(request, session)));
        case 'POST /api/activity/chat': {
          throttle(`chat-activity:${id}`, 60, 60_000);
          const body = await readBody(request);
          const character = characterId(body.character);
          if (typeof body.tab !== 'string' || !/^[a-zA-Z0-9_-]{16,64}$/.test(body.tab)
            || !['start', 'pulse', 'stop'].includes(body.action)) throw new HttpError(400, '聊天活动记录不正确。');
          await recordChatActivity(database, { personId: id, character, tab: body.tab, action: body.action });
          return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
        }
        case 'PATCH /api/profile': await updateProfile(request, id); break;
        case 'PATCH /api/settings': await updateSettings(request, id); break;
        case 'DELETE /api/conversations': await clearConversation(request, id); break;
        case 'DELETE /api/memories': await deleteMemory(request, id); break;
        case 'POST /api/moments/like': await likeMoment(request, id); break;
        case 'POST /api/moments': return json(publicInteraction(await momentInteraction(request, session, 'moment')));
        case 'POST /api/moments/comment': return json(publicInteraction(await momentInteraction(request, session, 'comment')));
        case 'POST /api/moments/updates':
          throttle(`moments-updates:${id}`, 60, 60_000);
          await runDueReactions(id);
          return json(await momentState(id));
        case 'POST /api/moments/read': return json(await markMomentReactionsRead(request, id));
        default: throw new HttpError(404, '这里没有可用的内容。');
      }
      return json(await state(id));
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message, code: error.code }, error.status);
      return json({ error: '刚刚没有完成这次操作，请稍后再试。', code: 'temporary_error' }, 500);
    }
  }
  handleRequest.runDueReactions = runDueReactions;
  handleRequest.canReadAdmin = async (request) => Boolean(await administration.current(request));
  return handleRequest;
}
