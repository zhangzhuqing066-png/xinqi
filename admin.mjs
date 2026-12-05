import { builtInWorkflowPrompts, replyToChat, screenMoment } from './companion.mjs';
import { monitoringOverview, usageDay } from './analytics.mjs';
import { memoryCategories, storedMemoryCategory } from './memory.mjs';
import { cleanWorkflow, defaultWorkflow, riskLevels, roles, workflowNodes } from './workflow.mjs';

export const adminSchema = [
  `CREATE TABLE IF NOT EXISTS administration_sessions (
    token_hash TEXT PRIMARY KEY,
    credential_version TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS administration_workflow (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL,
    settings TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
];

const adminCookie = 'xinqi_admin_session';
const maxAge = 8 * 60 * 60;
const pageSize = 30;
const accountMatches = `(instr(lower(p.alias), lower(?)) > 0 OR
  instr(lower(CASE WHEN json_valid(p.profile) THEN json_extract(p.profile, '$.nickname') END), lower(?)) > 0)`;

const retainedMemories = `WITH entries AS (
  SELECT p.id AS person_id, p.alias, p.profile, c.character_id AS character, m.key AS position,
    CASE WHEN m.type = 'object' THEN m.value END AS memory
  FROM conversations c JOIN people p ON p.id = c.person_id,
    json_each(CASE WHEN json_valid(c.memories) THEN
      CASE WHEN json_type(c.memories) = 'array' THEN c.memories ELSE '[]' END
    ELSE '[]' END) m
  WHERE p.alias IS NOT NULL
), retained AS (
  SELECT person_id, alias, profile, character, position, json_extract(memory, '$.text') AS text,
    json_extract(memory, '$.at') AS at, json_extract(memory, '$.category') AS category
  FROM entries WHERE json_type(memory, '$.approved') = 'true'
    AND json_type(memory, '$.text') = 'text' AND length(trim(json_extract(memory, '$.text'))) > 0
    AND json_type(memory, '$.at') IN ('integer', 'real') AND json_extract(memory, '$.at') BETWEEN 0 AND 8640000000000000
)`;

export function isAdminAlias(alias) {
  // The period makes this alias unavailable to ordinary account registration.
  return typeof alias === 'string' && alias.normalize('NFKC').trim().toLowerCase() === 'xinqi.admin';
}

export function isAdminAsset(pathname) {
  return pathname === '/admin' || pathname === '/admin/' || pathname.startsWith('/admin/');
}

function pagination(url) {
  const page = Number(url.searchParams.get('page') || 1);
  return Number.isSafeInteger(page) ? Math.min(1000, Math.max(1, page)) : 1;
}

export function createAdministration({ database, apiKey, credential, secureCookies, readBody, json, problem, throttle,
  rateKey, randomToken, hashSession, derivePassword, sameHash }) {
  const secret = /^([a-f0-9]{32}):([a-f0-9]{64})$/.exec(credential || '');
  let fingerprint;
  const prepare = (sql, ...args) => database.prepare(sql).bind(...args);
  const first = (sql, ...args) => prepare(sql, ...args).first();
  const run = (sql, ...args) => prepare(sql, ...args).run();
  const all = async (sql, ...args) => (await prepare(sql, ...args).all()).results;
  const credentialVersion = () => (fingerprint ??= hashSession(credential));

  function sessionResponse(token, data) {
    const response = json(data);
    response.headers.set('Set-Cookie', `${adminCookie}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? maxAge : 0}${secureCookies ? '; Secure' : ''}`);
    return response;
  }

  async function current(request) {
    if (!secret) return null;
    const cookie = request.headers.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${adminCookie}=`));
    const token = cookie?.slice(adminCookie.length + 1);
    if (!/^[a-f0-9]{64}$/.test(token || '')) return null;
    const [hash, version] = await Promise.all([hashSession(token), credentialVersion()]);
    return first('SELECT token_hash FROM administration_sessions WHERE token_hash = ? AND credential_version = ? AND expires_at > ?', hash, version, Date.now());
  }

  async function login(request, password) {
    throttle(`admin-sign-in:${rateKey(request)}`, 8, 60_000);
    const valid = typeof password === 'string' && password.length >= 8 && password.length <= 128;
    const derived = await derivePassword(valid ? password : '', secret?.[1] ?? '00000000000000000000000000000000');
    if (!valid || !secret || !sameHash(derived, secret[2])) throw problem(401, '昵称或密码不正确。', 'invalid_credentials');
    const token = randomToken();
    const [version, hash, previous] = await Promise.all([credentialVersion(), hashSession(token), current(request)]);
    const now = Date.now();
    await database.batch([
      prepare('DELETE FROM administration_sessions WHERE expires_at <= ? OR token_hash = ? OR credential_version <> ?', now, previous?.token_hash ?? '', version),
      prepare('INSERT INTO administration_sessions(token_hash, credential_version, expires_at) VALUES (?, ?, ?)', hash, version, now + maxAge * 1000),
    ]);
    return sessionResponse(token, { account: null, admin: true });
  }

  async function workflow() {
    const row = await first('SELECT revision, settings, updated_at FROM administration_workflow WHERE id = 1');
    return { revision: row?.revision ?? 0, settings: row ? cleanWorkflow(JSON.parse(row.settings)) ?? defaultWorkflow : defaultWorkflow,
      updatedAt: row?.updated_at ?? null };
  }

  async function saveWorkflow(request) {
    const draft = await readBody(request, false, 65_536);
    const settings = cleanWorkflow(draft.settings);
    if (!settings || !Number.isSafeInteger(draft.revision) || draft.revision < 0) throw problem(400, '请检查提示词和风险规则后再保存。');
    const values = [JSON.stringify(settings), Date.now()];
    const changed = draft.revision === 0
      ? await run('INSERT INTO administration_workflow VALUES (1, 1, ?, ?) ON CONFLICT(id) DO NOTHING', ...values)
      : await run('UPDATE administration_workflow SET revision = revision + 1, settings = ?, updated_at = ? WHERE id = 1 AND revision = ?', ...values, draft.revision);
    if (!changed.meta.changes) throw problem(409, '其他页面已保存新版，请重新加载后合并修改。', 'workflow_changed');
    return await workflow();
  }

  async function testWorkflow(request, session) {
    throttle(`admin-test:${session.token_hash}`, 18, 60_000);
    const body = await readBody(request, false, 65_536);
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const { character, surface, localOnly } = body;
    const settings = cleanWorkflow(body.settings);
    if (!settings || !message || message.length > 2000 || !Object.hasOwn(roles, character)
      || !['chat', 'moment', 'comment'].includes(surface) || typeof localOnly !== 'boolean') throw problem(400, '请选择测试场景，并输入测试消息。');
    const steps = [];
    const start = Date.now();
    const trace = (step, label, detail) => steps.push({ step, label, detail, ms: Date.now() - start });
    const execute = surface === 'moment' ? screenMoment : replyToChat;
    const result = await execute({ character, apiKey, surface, localOnly, workflow: settings, trace,
      messages: [{ role: 'user', content: message }] });
    if (surface === 'moment' && result.outcome === 'normal') trace('generate', '通过发布检查', '真实发布后才会安排角色互动');
    trace('memory', '调试不写入数据', '这次测试不会添加对话、动态或记忆');
    return { outcome: result.outcome, reply: result.reply ?? '', steps, duration: Date.now() - start };
  }

  function filterParameters(url) {
    const alias = (url.searchParams.get('alias') || '').trim().slice(0, 32);
    const role = url.searchParams.get('character') || '';
    if (role && !Object.hasOwn(roles, role)) throw problem(400, '请选择有效的角色。');
    return { alias, role, page: pagination(url) };
  }

  async function conversations(url) {
    const { alias, role, page } = filterParameters(url);
    const entries = await all(`WITH retained AS (
      SELECT p.id AS person_id, p.alias, c.character_id AS character, m.key AS position,
        CASE WHEN m.type = 'object' THEN m.value END AS message
      FROM conversations c JOIN people p ON p.id = c.person_id,
        json_each(CASE WHEN json_valid(c.messages) THEN
          CASE WHEN json_type(c.messages) = 'array' THEN c.messages ELSE '[]' END
        ELSE '[]' END) m
      WHERE p.alias IS NOT NULL AND (? = '' OR c.character_id = ?)
        AND ${accountMatches}
    )
    SELECT alias, character, json_extract(message, '$.from') AS "from",
      json_extract(message, '$.text') AS text, json_extract(message, '$.at') AS at
    FROM retained WHERE json_type(message, '$.approved') = 'true'
      AND json_extract(message, '$.from') IN ('user', 'companion')
      AND json_type(message, '$.text') = 'text' AND length(trim(json_extract(message, '$.text'))) > 0
      AND json_type(message, '$.at') IN ('integer', 'real') AND json_extract(message, '$.at') BETWEEN 0 AND 8640000000000000
    ORDER BY at DESC, person_id, character, position LIMIT ? OFFSET ?`, role, role, alias, alias, pageSize + 1, (page - 1) * pageSize);
    return { rows: entries.slice(0, pageSize), page, hasNext: entries.length > pageSize };
  }

  async function memories(url) {
    const { alias, role, page } = filterParameters(url);
    const entries = await all(`SELECT p.alias, c.character_id AS character, json_extract(m.value, '$.text') AS text,
      json_extract(m.value, '$.at') AS at
      FROM conversations c JOIN people p ON p.id = c.person_id, json_each(c.memories) m
      WHERE p.alias IS NOT NULL AND instr(lower(p.alias), lower(?)) > 0 AND (? = '' OR c.character_id = ?)
        AND json_extract(m.value, '$.approved') = 1 AND json_type(m.value, '$.text') = 'text'
      ORDER BY at DESC, p.id, c.character_id, m.key LIMIT ? OFFSET ?`, alias, role, role, pageSize + 1, (page - 1) * pageSize);
    return { rows: entries.slice(0, pageSize), page, hasNext: entries.length > pageSize };
  }

  async function memoryLibrary(url) {
    const { alias, role, page } = filterParameters(url);
    const entries = await all(`${retainedMemories}
      SELECT p.person_id AS accountId, p.alias, COUNT(*) AS count, MAX(at) AS at
      FROM retained p WHERE (? = '' OR character = ?) AND ${accountMatches}
      GROUP BY person_id, p.alias ORDER BY at DESC, person_id LIMIT ? OFFSET ?`,
    role, role, alias, alias, pageSize + 1, (page - 1) * pageSize);
    return { rows: entries.slice(0, pageSize), page, hasNext: entries.length > pageSize };
  }

  async function memoryLibraryDetail(url) {
    const { role } = filterParameters(url);
    const accountId = url.searchParams.get('account') || '';
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(accountId)) throw problem(400, '请选择有效的记忆包。');
    const entries = await all(`${retainedMemories}
      SELECT text, at, category, character FROM retained WHERE person_id = ? AND (? = '' OR character = ?)
      ORDER BY at DESC, character, position`, accountId, role, role);
    const groups = memoryCategories.map((category) => ({ category, items: [] }));
    const byCategory = Object.fromEntries(groups.map(({ category, items }) => [category, items]));
    for (const { text, at, character, category } of entries) {
      byCategory[storedMemoryCategory({ text, category })].push({ text, at, character });
    }
    return { groups };
  }

  async function monitoring(url) {
    const days = Number(url.searchParams.get('days') || 7);
    if (![1, 7, 30, 90].includes(days)) throw problem(400, '请选择有效的统计时段。');
    return await monitoringOverview(database, days);
  }

  async function activity(url) {
    const { alias, role, page } = filterParameters(url);
    const days = Number(url.searchParams.get('days') || 30);
    if (![0, 7, 30, 90].includes(days)) throw problem(400, '请选择有效的统计时段。');
    const since = days ? usageDay(Date.now() - (days - 1) * 86_400_000) : '';
    const entries = await all(`SELECT p.alias, u.character_id AS character, SUM(u.active_ms) AS activeMs, MAX(u.last_at) AS at
      FROM chat_usage_daily u JOIN people p ON p.id = u.person_id
      WHERE u.day >= ? AND ${accountMatches} AND (? = '' OR u.character_id = ?)
      GROUP BY u.person_id, u.character_id ORDER BY activeMs DESC, p.id, u.character_id LIMIT ? OFFSET ?`,
    since, alias, alias, role, role, pageSize + 1, (page - 1) * pageSize);
    return { rows: entries.slice(0, pageSize), page, hasNext: entries.length > pageSize };
  }

  async function handle(request, url) {
    const session = await current(request);
    if (!session) throw problem(404, '这里没有可用的内容。');
    switch (`${request.method} ${url.pathname}`) {
      case 'GET /api/admin/workflow': return json({ ...await workflow(), nodes: workflowNodes, riskLevels, roles,
        prompts: builtInWorkflowPrompts(), modelAvailable: Boolean(apiKey) });
      case 'PUT /api/admin/workflow': return json(await saveWorkflow(request));
      case 'POST /api/admin/test': return json(await testWorkflow(request, session));
      case 'GET /api/admin/conversations': return json(await conversations(url));
      case 'GET /api/admin/memories': return json(await memories(url));
      case 'GET /api/admin/memory-library': return json(await memoryLibrary(url));
      case 'GET /api/admin/memory-library/detail': return json(await memoryLibraryDetail(url));
      case 'GET /api/admin/monitoring': return json(await monitoring(url));
      case 'GET /api/admin/activity': return json(await activity(url));
      case 'POST /api/admin/logout':
        await run('DELETE FROM administration_sessions WHERE token_hash = ?', session.token_hash);
        return sessionResponse('', { account: null });
      default: throw problem(404, '这里没有可用的内容。');
    }
  }

  return { current, handle, login, workflow };
}
