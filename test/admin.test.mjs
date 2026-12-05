import assert from 'node:assert/strict';
import { pbkdf2Sync, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { recordChatActivity } from '../analytics.mjs';
import { createApp, SCHEMA } from '../server-app.mjs';

const fixturePassword = 'a fixture passphrase for admin';
const fixtureSalt = 'a78b5c890c11755aeed3a8f81f9ab436';
const credential = `${fixtureSalt}:${pbkdf2Sync(fixturePassword, fixtureSalt, 100_000, 32, 'sha256').toString('hex')}`;

function setup(t) {
  const sqlite = new DatabaseSync(':memory:');
  for (const statement of SCHEMA) sqlite.exec(statement);
  t.after(() => sqlite.close());
  const database = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      return { bind: (...args) => ({
        first: () => stmt.get(...args) ?? null,
        all: () => ({ results: stmt.all(...args) }),
        run: () => stmt.columns().length ? { results: stmt.all(...args), meta: { changes: 0 } }
          : { results: [], meta: stmt.run(...args) },
      }) };
    },
    batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const result = statements.map((statement) => statement.run());
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const app = createApp({ database, apiKey: 'fixture-key', adminCredential: credential });
  const request = (path, { method = 'GET', body, cookie, headers } = {}) => new Request(`https://test.xinqi.invalid${path}`, {
    method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const call = async (path, options) => {
    const response = await app(request(path, options));
    return { status: response.status, data: response.status === 204 ? null : await response.json(),
      setCookie: response.headers.get('set-cookie'), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  };
  const login = () => call('/api/login', { method: 'POST', body: { identifier: 'xinqi.admin', password: fixturePassword } });
  const register = (alias = '测试账号') => call('/api/register', { method: 'POST', body: { alias, password: 'a separate test passphrase' } });
  return { sqlite, database, app, call, request, login, register };
}

test('email and phone accounts sign in with normalized identifiers and keep contacts private', async (t) => {
  const h = setup(t);
  const password = 'a fixture contact passphrase';
  const submit = (action, identifier, secret = password) => h.call(`/api/${action}`, {
    method: 'POST', body: { identifier, password: secret },
  });
  const cases = [
    { entered: '  Example.Name+test@EXAMPLE.INVALID ', normalized: 'example.name+test@example.invalid' },
    { entered: '13900000000', normalized: '+86 139-0000-0000' },
  ];
  const aliases = new Set();
  for (const { entered, normalized } of cases) {
    const registration = await submit('register', entered);
    assert.equal(registration.status, 200);
    const { alias } = registration.data.account;
    assert.match(alias, /^栖友[a-f0-9]{14}$/u);
    aliases.add(alias);
    assert.equal((await submit('register', normalized)).status, 409);
    assert.equal((await submit('login', normalized, 'wrong fixture passphrase')).status, 401);
    const login = await submit('login', normalized);
    assert.equal(login.status, 200);
    assert.deepEqual(login.data.account, { alias });
    assert.ok(!JSON.stringify(login.data).includes(normalized));
    const saved = h.sqlite.prepare('SELECT alias_key, profile FROM people WHERE alias = ?').get(alias);
    assert.match(saved.alias_key, /^contact:[a-f0-9]{64}$/u);
    assert.equal(JSON.parse(saved.profile).nickname, '');
    const contactAsNickname = await h.call('/api/profile', { method: 'PATCH', cookie: login.cookie, body: { nickname: normalized } });
    assert.equal(contactAsNickname.status, 400);
  }
  assert.equal(aliases.size, 2);
  for (const invalid of ['name@@example.invalid', '1390000', '仅昵称']) assert.equal((await submit('register', invalid)).status, 400);
  const previous = await h.register('000123');
  const legacy = await submit('login', '000123', 'a separate test passphrase');
  assert.equal(previous.status, 200);
  assert.equal(legacy.status, 200);
  assert.deepEqual(legacy.data.account, previous.data.account);
});

test('administrator sessions are independent of product accounts and are revoked on sign-out', async (t) => {
  const h = setup(t);
  assert.equal((await h.call('/api/admin/workflow')).status, 404);
  const ordinary = await h.register();
  assert.equal(ordinary.status, 200);
  assert.equal(ordinary.data.admin, undefined);
  assert.equal((await h.call('/api/admin/memories', { cookie: ordinary.cookie })).status, 404);
  assert.equal(await h.app.canReadAdmin(h.request('/admin', { cookie: ordinary.cookie })), false);
  assert.equal((await h.register('xinqi.admin')).status, 400);
  const wrong = await h.call('/api/login', { method: 'POST', body: { alias: 'xinqi.admin', password: 'wrong-test-pass' } });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.data.code, 'invalid_credentials');
  const admin = await h.login();
  assert.equal(admin.status, 200);
  assert.deepEqual(admin.data, { account: null, admin: true });
  assert.match(admin.setCookie, /HttpOnly; SameSite=Strict; Max-Age=28800; Secure/);
  assert.equal(await h.app.canReadAdmin(h.request('/admin', { cookie: admin.cookie })), true);
  assert.deepEqual((await h.call('/api/state', { cookie: admin.cookie })).data, { account: null, admin: true });
  assert.equal((await h.call('/api/chat', { method: 'POST', cookie: admin.cookie, body: {} })).status, 401);
  const foreign = await h.call('/api/admin/workflow', { method: 'PUT', cookie: admin.cookie, headers: { Origin: 'https://elsewhere.invalid' }, body: {} });
  assert.equal(foreign.status, 403);
  assert.equal((await h.call('/api/admin/logout', { method: 'POST', cookie: admin.cookie })).status, 200);
  assert.equal(await h.app.canReadAdmin(h.request('/admin', { cookie: admin.cookie })), false);
});

test('workflow drafts are exercised without writing data and saved settings affect subsequent chats', async (t) => {
  const h = setup(t);
  const prompts = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    const instructions = messages[0].content;
    prompts.push(instructions);
    const result = instructions.includes('负责审查')
      ? { outcome: 'normal', intent: 'listen', concern: 'none', imageReview: 'none' }
      : { reply: '你可以先歇一会儿。', like: false, memories: [] };
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] });
  });
  const { cookie } = await h.login();
  const { data: initial } = await h.call('/api/admin/workflow', { cookie });
  assert.equal(initial.revision, 0);
  assert.equal(initial.nodes.length, 6);
  assert.equal(initial.riskLevels.length, 5);
  const settings = { classification: '风险语境补充', response: '回复语气补充',
    rules: [{ id: 'rule_123', name: '样本规则', phrase: '示例表达甲', level: 'high', enabled: true }] };
  const debug = (message, localOnly) => h.call('/api/admin/test', { method: 'POST', cookie,
    body: { settings, message, character: 'lin', surface: 'chat', localOnly } });
  const run = await debug('这是示例表达甲。', true);
  assert.equal(run.data.outcome, 'high');
  assert.match(run.data.steps.find((step) => step.step === 'local').detail, /样本规则/);
  assert.equal(prompts.length, 0);
  assert.equal((await debug('我正在伤害自己，示例表达甲。', true)).data.outcome, 'urgent');
  assert.equal((await debug('今天工作有点累。', true)).data.outcome, 'model_required');
  const live = await debug('今天工作有点累。', false);
  assert.equal(live.data.outcome, 'normal');
  assert.match(prompts[0], /风险语境补充/);
  assert.match(prompts[1], /回复语气补充/);
  assert.equal(h.sqlite.prepare('SELECT count(*) AS n FROM conversations').get().n, 0);
  assert.equal((await h.call('/api/admin/workflow', { cookie })).data.revision, 0);

  const persist = (revision, workflow) => h.call('/api/admin/workflow', { method: 'PUT', cookie, body: { revision, settings: workflow } });
  assert.equal((await persist(0, settings)).data.revision, 1);
  assert.equal((await persist(0, settings)).status, 409);
  assert.equal((await persist(1, { ...settings, rules: [{ ...settings.rules[0], level: 'normal' }] })).status, 400);
  const ordinary = await h.register();
  const chat = await h.call('/api/chat', { method: 'POST', cookie: ordinary.cookie,
    body: { characterId: 'lin', requestId: randomUUID(), message: '这是示例表达甲。' } });
  assert.equal(chat.data.outcome, 'private');
  assert.equal(chat.data.steps, undefined);
  assert.equal(prompts.length, 2);
});

test('admin memory is read-only and activity uses a single foreground cursor per account', async (t) => {
  const h = setup(t);
  const { cookie: admin } = await h.login();
  const { cookie: user } = await h.register();
  const { id } = h.sqlite.prepare('SELECT id FROM people WHERE alias = ?').get('测试账号');
  const notes = [{ text: '周末喜欢画水彩', at: 2000, approved: true }, { text: '旧版本未审核', at: 5000 }];
  h.sqlite.prepare('INSERT INTO conversations (person_id, character_id, memories) VALUES (?, ?, ?)').run(id, 'lin', JSON.stringify(notes));
  const saved = await h.call('/api/admin/memories?alias=测试&character=lin', { cookie: admin });
  assert.deepEqual(saved.data.rows, [{ alias: '测试账号', character: 'lin', text: '周末喜欢画水彩', at: 2000 }]);
  assert.equal((await h.call('/api/admin/memories', { method: 'DELETE', cookie: admin })).status, 404);
  assert.equal((await h.call('/api/admin/activity', { cookie: user })).status, 404);
  const now = Date.now() - 60_000;
  const sample = (action, tab, character, offset) => recordChatActivity(h.database, { action, tab, character, personId: id, now: now + offset });
  await sample('start', 'first_tab', 'lin', 0);
  await sample('pulse', 'first_tab', 'lin', 10_000);
  await sample('start', 'second_tab', 'yu', 10_000);
  await sample('pulse', 'first_tab', 'lin', 18_000);
  await sample('pulse', 'second_tab', 'yu', 20_000);
  await sample('stop', 'second_tab', 'yu', 24_000);
  await sample('start', 'later_tab', 'lin', 25_000);
  await sample('pulse', 'later_tab', 'lin', 54_000);
  const result = await h.call('/api/admin/activity?days=0', { cookie: admin });
  assert.deepEqual(result.data.rows.map(({ character, activeMs }) => [character, activeMs]), [['yu', 14_000], ['lin', 10_000]]);
  await h.call('/api/profile', { method: 'PATCH', cookie: user, body: { nickname: '松果测时' } });
  const filtered = await h.call('/api/admin/activity?days=0&alias=' + encodeURIComponent('松果测时'), { cookie: admin });
  assert.deepEqual(filtered.data.rows, result.data.rows);
  const ping = await h.call('/api/activity/chat', { method: 'POST', cookie: user, body: { action: 'start', character: 'qing', tab: randomUUID() } });
  assert.equal(ping.status, 204);
});

test('administrators can query retained approved messages from real chats by account, nickname and role', async (t) => {
  const h = setup(t);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const userText = '今天在花园里散步，心情松快了一点。';
  const companionText = '这段散步给你留了一点喘息的空间。';
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    const result = messages[0].content.includes('负责审查')
      ? { outcome: 'normal', intent: 'listen', concern: 'none', imageReview: 'none' }
      : { reply: companionText, like: false, memories: [] };
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] });
  });

  const { cookie: admin } = await h.login();
  const { cookie: user } = await h.register('SampleAccount');
  const { cookie: otherUser } = await h.register('他人样本');
  const chat = (cookie, characterId, message) => h.call('/api/chat', {
    method: 'POST', cookie, body: { characterId, requestId: randomUUID(), message },
  });
  const lookup = (query = '', cookie = admin) => h.call(`/api/admin/conversations${query}`, { cookie });
  assert.equal((await h.call('/api/admin/conversations')).status, 404);
  assert.equal((await lookup('', user)).status, 404);
  assert.equal((await h.call('/api/admin/conversations', { method: 'DELETE', cookie: admin })).status, 404);
  assert.equal((await h.call('/api/profile', { method: 'PATCH', cookie: user, body: { nickname: '春日样本' } })).status, 200);
  assert.equal((await chat(user, 'lin', userText)).data.outcome, 'normal');
  assert.equal((await chat(user, 'yu', '另一个角色的消息。')).data.outcome, 'normal');
  assert.equal((await chat(otherUser, 'lin', '另一个账号的消息。')).data.outcome, 'normal');
  assert.equal((await chat(user, 'lin', '这是我的邮箱 fixture@example.invalid。')).data.outcome, 'private');

  const record = h.sqlite.prepare(`SELECT person_id, messages FROM conversations
    WHERE character_id = 'lin' AND person_id = (SELECT id FROM people WHERE alias = 'SampleAccount')`).get();
  const legacy = { from: 'user', text: '旧版本消息', at: now + 1 };
  const extras = [legacy, { ...legacy, approved: false }, { ...legacy, approved: 1 },
    { ...legacy, approved: true, from: 'system' }, { ...legacy, approved: true, at: String(now) },
    { ...legacy, approved: true, text: true }, '旧字符串', null];
  h.sqlite.prepare('UPDATE conversations SET messages = ? WHERE person_id = ? AND character_id = ?')
    .run(JSON.stringify([...JSON.parse(record.messages), ...extras]), record.person_id, 'lin');

  const fromAccount = await lookup('?alias=sampleacc&character=lin');
  assert.equal(fromAccount.status, 200);
  const expected = { rows: [
    { alias: 'SampleAccount', character: 'lin', from: 'user', text: userText, at: now },
    { alias: 'SampleAccount', character: 'lin', from: 'companion', text: companionText, at: now },
  ], page: 1, hasNext: false };
  assert.deepEqual(fromAccount.data, expected);
  assert.deepEqual((await lookup(`?alias=${encodeURIComponent('春日')}&character=lin`)).data, expected);
  assert.equal((await lookup('?character=other')).status, 400);
  assert.equal((await lookup()).data.rows.length, 6);

  const cleared = await h.call('/api/conversations', { method: 'DELETE', cookie: user, body: { characterId: 'lin' } });
  assert.equal(cleared.status, 200);
  assert.deepEqual((await lookup('?alias=sampleacc&character=lin')).data.rows, []);
  assert.equal((await lookup('?alias=sampleacc&character=yu')).data.rows.length, 2);
});

test('administrator conversation results paginate newest first and skip malformed chat data', async (t) => {
  const h = setup(t);
  const { cookie } = await h.login();
  await h.register();
  const personId = h.sqlite.prepare('SELECT id FROM people WHERE alias = ?').get('测试账号').id;
  const messages = Array.from({ length: 31 }, (_, at) => ({ from: 'user', text: `消息 ${at}`, at, approved: true }));
  const seed = h.sqlite.prepare('INSERT INTO conversations (person_id, character_id, messages) VALUES (?, ?, ?)');
  seed.run(personId, 'lin', JSON.stringify(messages));
  seed.run(personId, 'yu', '{invalid');
  seed.run(personId, 'qing', JSON.stringify({ object: { ...messages[0], at: 200 } }));
  const first = await h.call('/api/admin/conversations', { cookie });
  const second = await h.call('/api/admin/conversations?page=2', { cookie });
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.deepEqual(first.data.rows.map(({ at }) => at), Array.from({ length: 30 }, (_, index) => 30 - index));
  assert.deepEqual(second.data.rows.map(({ at }) => at), [0]);
  assert.deepEqual([first.data.page, first.data.hasNext, second.data.page, second.data.hasNext], [1, true, 2, false]);
});

test('the admin memory library groups approved notes across characters into one package per account', async (t) => {
  const h = setup(t);
  const { cookie: admin } = await h.login();
  const { cookie: user } = await h.register('记忆样本甲');
  await h.register('记忆样本乙');
  await h.call('/api/profile', { method: 'PATCH', cookie: user, body: { nickname: '松果样本' } });

  const seed = h.sqlite.prepare(`INSERT INTO conversations (person_id, character_id, memories)
    VALUES ((SELECT id FROM people WHERE alias = ?), ?, ?)`);
  const save = (alias, character, notes) => seed.run(alias, character, JSON.stringify(notes));
  const note = (text, at, category) => ({ text, at, category, approved: true });
  save('记忆样本甲', 'lin', [
    note('周末喜欢画水彩', 1000),
    note('每天早上喝一杯温水', 2000, 'routine'),
    note('聊天时偏好先听总结', 3000, 'preference'),
    note('约定下次聊那本书', 4000, 'agreement'),
    note('用蓝封面的笔记本', 5000, 'other'),
    { text: '旧版本未审核', at: 9000 },
    { ...note('数字标记不算审核', 9100, 'hobby'), approved: 1 },
    { ...note('无效时间记忆', 9200, 'hobby'), at: '9200' },
  ]);
  save('记忆样本甲', 'yu', [note('每晚散步', 6000, 'routine')]);
  save('记忆样本乙', 'lin', [note('喜欢做拼图', 7000, 'hobby')]);

  const library = '/api/admin/memory-library';
  const detail = (account, character = '') => `${library}/detail?${new URLSearchParams({ account, character })}`;
  assert.equal((await h.call(library)).status, 404);
  const listed = await h.call(library, { cookie: admin });
  const [second, first] = listed.data.rows;
  assert.deepEqual(listed.data.rows.map(({ alias, count }) => [alias, count]), [['记忆样本乙', 1], ['记忆样本甲', 6]]);
  assert.notEqual(first.accountId, second.accountId);
  assert.equal((await h.call(detail(first.accountId), { cookie: user })).status, 404);
  assert.equal((await h.call(detail(first.accountId, 'invalid'), { cookie: admin })).status, 400);
  const filtered = await h.call(`${library}?${new URLSearchParams({ alias: '松果', character: 'lin' })}`, { cookie: admin });
  assert.equal(filtered.status, 200);
  assert.deepEqual(filtered.data, { rows: [{ accountId: first.accountId, alias: '记忆样本甲', count: 5, at: 5000 }], page: 1, hasNext: false });
  const selected = await h.call(detail(first.accountId), { cookie: admin });
  assert.equal(selected.status, 200);
  assert.deepEqual(selected.data, { groups: [
    { category: 'hobby', items: [{ text: '周末喜欢画水彩', at: 1000, character: 'lin' }] },
    { category: 'routine', items: [{ text: '每晚散步', at: 6000, character: 'yu' }, { text: '每天早上喝一杯温水', at: 2000, character: 'lin' }] },
    { category: 'preference', items: [{ text: '聊天时偏好先听总结', at: 3000, character: 'lin' }] },
    { category: 'agreement', items: [{ text: '约定下次聊那本书', at: 4000, character: 'lin' }] },
    { category: 'other', items: [{ text: '用蓝封面的笔记本', at: 5000, character: 'lin' }] },
  ] });
  const otherRole = await h.call(detail(first.accountId, 'yu'), { cookie: admin });
  assert.deepEqual(otherRole.data.groups.flatMap(({ items }) => items), [{ text: '每晚散步', at: 6000, character: 'yu' }]);
  const otherAccount = await h.call(detail(second.accountId), { cookie: admin });
  assert.deepEqual(otherAccount.data.groups.flatMap(({ items }) => items), [{ text: '喜欢做拼图', at: 7000, character: 'lin' }]);
  assert.equal((await h.call(detail(first.accountId), { method: 'DELETE', cookie: admin })).status, 404);
});

test('chat saves verified memories automatically for new and legacy accounts and users can remove them', async (t) => {
  const h = setup(t);
  const examples = [
    { text: '喜欢画水彩', evidence: '我喜欢画水彩', category: 'hobby' },
    { text: '每天晚上听古典音乐', evidence: '我每天晚上都听古典音乐' },
    { text: '聊天时偏好先听总结', evidence: '聊天时我偏好先听总结', category: 'preference' },
    { text: '下次聊那本书', evidence: '我承诺下次聊那本书' },
  ];
  const model = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    const latest = JSON.parse(messages[1].content).conversation.at(-1).text;
    const result = messages[0].content.includes('负责审查')
      ? { outcome: 'normal', intent: 'listen', concern: 'none', imageReview: 'none' }
      : { reply: '这件小事值得自己留意。', like: false, memories: [
        ...examples.filter(({ evidence }) => latest.includes(evidence)),
        { text: '喜欢收集邮票', evidence: '我喜欢收集邮票', category: 'hobby' },
        ...(latest === '我不喜欢跳舞' ? [
          { text: '喜欢跳舞', evidence: '喜欢跳舞', category: 'hobby' },
          { text: '喜欢跳舞', evidence: '我不喜欢跳舞', category: 'hobby' },
        ] : []),
      ] };
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] });
  });

  const alias = '默认记忆样本';
  const { cookie: user, data: registered } = await h.register(alias);
  const { cookie: admin } = await h.login();
  const chat = (message) => h.call('/api/chat', { method: 'POST', cookie: user,
    body: { characterId: 'lin', message, requestId: randomUUID() } });
  const { id } = h.sqlite.prepare('SELECT id FROM people WHERE alias = ?').get(alias);
  const detail = `/api/admin/memory-library/detail?${new URLSearchParams({ account: id })}`;
  const profile = () => h.call(detail, { cookie: admin });

  assert.equal(registered.settings.rememberNote, true);
  assert.equal((await chat(examples[0].evidence)).data.memories.length, 1);
  h.sqlite.prepare("UPDATE people SET settings = json_set(settings, '$.rememberNote', json('false')) WHERE id = ?").run(id);
  assert.equal((await h.call('/api/state', { cookie: user })).data.settings.rememberNote, true);
  let turn;
  for (const example of examples.slice(1)) {
    turn = await chat(example.evidence);
    assert.equal(turn.data.outcome, 'normal');
  }
  assert.equal(turn.data.memories.length, 4);
  assert.ok(turn.data.memories.every((item) => Object.keys(item).sort().join() === 'at,id'));
  assert.deepEqual((await chat('我不喜欢跳舞')).data.memories, turn.data.memories);
  assert.deepEqual((await h.call('/api/state', { cookie: user })).data.memories.lin, turn.data.memories);
  const modelCalls = model.mock.callCount();
  assert.deepEqual((await chat('你的名字和爱好是什么？')).data.memories, turn.data.memories);
  assert.equal(model.mock.callCount(), modelCalls);
  const saved = h.sqlite.prepare(`SELECT c.memories FROM conversations c JOIN people p ON p.id = c.person_id
    WHERE p.alias = ? AND c.character_id = 'lin'`).get(alias);
  assert.deepEqual(JSON.parse(saved.memories).map(({ text, category, approved }) => [text, category, approved]), [
    ['喜欢画水彩', 'hobby', true],
    ['每天晚上都听古典音乐', 'routine', true],
    ['聊天时偏好先听总结', 'preference', true],
    ['承诺下次聊那本书', 'agreement', true],
  ]);
  assert.deepEqual((await profile()).data.groups.map(({ items }) => items.length), [1, 1, 1, 1, 0]);

  const memoryId = turn.data.memories[0].id;
  const deleted = await h.call('/api/memories', { method: 'DELETE', cookie: user, body: { characterId: 'lin', memoryId } });
  assert.equal(deleted.status, 200);
  assert.deepEqual((await profile()).data.groups.map(({ items }) => items.length), [0, 1, 1, 1, 0]);
  assert.equal((await h.call('/api/settings', { method: 'PATCH', cookie: user, body: { rememberNote: false } })).status, 400);
  assert.equal((await h.call('/api/memories', { method: 'DELETE', cookie: user, body: {} })).status, 200);
  assert.deepEqual((await profile()).data.groups.map(({ items }) => items.length), [0, 0, 0, 0, 0]);
  assert.deepEqual((await h.call('/api/admin/memory-library', { cookie: admin })).data.rows, []);
});

test('monitoring counts first opens, deduplicated turns, completed sessions and real response usage', async (t) => {
  const h = setup(t);
  let now = Date.parse('2026-12-02T09:00:00+08:00');
  t.mock.method(Date, 'now', () => now);
  await h.register('较早注册样本');
  now += 2 * 86_400_000;
  const { cookie: speaker } = await h.register('首轮开口样本');
  const { cookie: viewer } = await h.register('仅浏览样本');
  const { cookie: admin } = await h.login();
  const uri = '/api/admin/monitoring?days=1';
  assert.equal((await h.call(uri, { cookie: speaker })).status, 404);
  assert.equal((await h.call('/api/admin/monitoring?days=3', { cookie: admin })).status, 400);
  for (const cookie of [speaker, viewer]) {
    assert.equal((await h.call('/api/activity/chat', { method: 'POST', cookie,
      body: { character: 'lin', tab: randomUUID(), action: 'start' } })).status, 204);
  }

  let failReply = false;
  const model = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    const classify = messages[0].content.includes('负责审查');
    now += classify ? 100 : 250;
    if (!classify && failReply) return new Response(null, { status: 503 });
    const result = classify ? { outcome: 'normal', intent: 'listen', concern: 'none', imageReview: 'none' }
      : { reply: '那一刻听起来很平静。', like: false, memories: [] };
    return Response.json({ usage: { total_tokens: classify ? 120 : 280 },
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] });
  });
  const firstRequest = randomUUID();
  const send = (characterId, message, requestId = randomUUID()) => h.call('/api/chat', {
    method: 'POST', cookie: speaker, body: { characterId, message, requestId },
  });
  const ordinary = '今天在湖边散了会儿步。';
  assert.equal((await send('lin', ordinary, firstRequest)).data.outcome, 'normal');
  assert.equal((await send('lin', ordinary, firstRequest)).data.outcome, 'normal');
  for (let turn = 1; turn < 5; turn += 1) assert.equal((await send('lin', ordinary)).data.outcome, 'normal');
  assert.equal(model.mock.callCount(), 10);
  now += 30 * 60_000;
  failReply = true;
  assert.equal((await send('lin', ordinary)).data.outcome, 'private');
  assert.equal((await send('xing', '你的名字和爱好是什么？')).data.outcome, 'normal');
  assert.equal((await send('qing', '我的手机号是13900000000。')).data.outcome, 'private');
  assert.equal(model.mock.callCount(), 12);
  assert.equal(h.sqlite.prepare('SELECT COUNT(*) AS count FROM monitor_chat_turns').get().count, 8);
  const overview = await h.call(uri, { cookie: admin });
  assert.equal(overview.status, 200);
  assert.deepEqual(overview.data, {
    users: 3, activeUsers: 2, firstVisitors: 2, firstSenders: 1, replies: 5, errors: 1,
    averageReplyMs: 350, meteredTurns: 5, averageTokens: 400, sessions: 4, longSessions: 1,
    roles: [{ character: 'lin', turns: 6 }, { character: 'qing', turns: 1 }, { character: 'xing', turns: 1 }],
    days: 1, at: now,
  });
});
