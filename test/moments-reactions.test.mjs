import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApp, SCHEMA } from '../server-app.mjs';

function harness(t) {
  const sqlite = new DatabaseSync(':memory:');
  for (const sql of SCHEMA) sqlite.exec(sql);
  t.after(() => sqlite.close());
  const database = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...parameters) {
          return {
            first: () => statement.get(...parameters) ?? null,
            all: () => ({ results: statement.all(...parameters) }),
            run: () => statement.columns().length
              ? { results: statement.all(...parameters), meta: { changes: 0 } }
              : { results: [], meta: statement.run(...parameters) },
          };
        },
      };
    },
    batch(queries) {
      sqlite.exec('BEGIN');
      try {
        const results = queries.map((query) => query.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };

  let currentTime = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => currentTime);
  const requests = [];
  let reaction = async () => ({ reply: '读到这一幕，心情也亮了一点。', like: true });
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    const instructions = messages[0].content;
    const context = JSON.parse(messages[1].content);
    const autoReaction = instructions.includes('回应这条已经发布的朋友圈');
    requests.push({ autoReaction, context });
    let result;
    if (autoReaction) {
      result = await reaction();
      if (!result) return new Response(null, { status: 503 });
    } else if (instructions.includes('负责审查')) {
      result = { outcome: 'normal', intent: 'share', concern: 'none', imageReview: 'none', imageSummary: '' };
    } else {
      result = { reply: '我在这里听你说。', memories: [], like: false };
    }
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] });
  });

  const app = createApp({ database, apiKey: 'unit-test', secureCookies: false });
  async function call(path, options = {}) {
    const { body, cookie } = options;
    const response = await app(new Request(`http://localhost${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }));
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  async function register(alias) {
    const result = await call('/api/register', { body: { alias, password: 'a temporary passphrase' } });
    assert.equal(result.status, 200);
    return result.cookie;
  }
  async function post(cookie, text, requestId = randomUUID()) {
    const result = await call('/api/moments', { cookie, body: { text, requestId } });
    assert.equal(result.status, 200);
    return result.data;
  }
  return {
    app, call, post, register, requests, sqlite,
    advance: (milliseconds) => { currentTime += milliseconds; },
    setReaction: (replacement) => { reaction = replacement; },
  };
}

test('a post is published immediately and at most one automatic reaction is sent after two minutes', async (t) => {
  const h = harness(t);
  const cookie = await h.register('小栖');
  const requestId = randomUUID();
  const text = '周末在阳台给小植物浇水。';
  const published = await h.post(cookie, text, requestId);
  const [post] = published.moments.posts;
  assert.equal(published.moments.nextReactionAt, post.at + 120_000);
  assert.equal(post.aiLiked, false);
  assert.deepEqual(post.comments, []);
  assert.equal(published.moments.unreadThrough, null);
  assert.equal((await h.post(cookie, text, requestId)).moments.posts.length, 1);

  const earlyComment = await h.call('/api/moments/comment', {
    cookie, body: { momentId: post.id, message: '叶子又长大了一点。', requestId: randomUUID() },
  });
  assert.equal(earlyComment.status, 200);
  assert.deepEqual(earlyComment.data.moments.posts[0].comments.map(({ characterId }) => characterId), [null]);
  h.advance(119_999);
  assert.equal(await h.app.runDueReactions(), 0);
  assert.equal(h.requests.filter(({ autoReaction }) => autoReaction).length, 0);

  h.advance(1);
  const [local, online] = await Promise.all([
    h.app.runDueReactions(),
    h.call('/api/moments/updates', { cookie, body: {} }),
  ]);
  assert.ok(local === 0 || local === 1);
  assert.equal(online.status, 200);
  assert.equal(h.requests.filter(({ autoReaction }) => autoReaction).length, 1);
  const { data: updates } = await h.call('/api/moments/updates', { cookie, body: {} });
  const current = updates.moments.posts[0];
  assert.equal(current.aiLiked, true);
  assert.equal(current.comments.filter(({ characterId }) => characterId).length, 1);
  assert.equal(current.comments.at(-1).characterId, post.characterId);
  assert.equal(updates.moments.nextReactionAt, null);
  assert.equal(updates.moments.unreadThrough, current.reactionNotice);
  assert.ok(Number.isSafeInteger(current.reactionNotice));
});

test('a transient failure retries and acknowledging one red dot does not clear a later one', async (t) => {
  const h = harness(t);
  const cookie = await h.register('木叶');
  const first = await h.post(cookie, '在窗边喝到一杯温暖的茶。');
  h.advance(120_000);
  h.setReaction(async () => null);
  const failed = await h.call('/api/moments/updates', { cookie, body: {} });
  assert.equal(failed.data.moments.unreadThrough, null);
  assert.equal(failed.data.moments.nextReactionAt, first.moments.nextReactionAt + 10_000);
  h.setReaction(async () => ({ reply: '', like: true }));
  h.advance(10_000);
  const firstReaction = await h.call('/api/moments/updates', { cookie, body: {} });
  const through = firstReaction.data.moments.unreadThrough;
  assert.ok(Number.isSafeInteger(through));
  assert.equal(firstReaction.data.moments.posts[0].aiLiked, true);
  assert.deepEqual(firstReaction.data.moments.posts[0].comments, []);

  await h.post(cookie, '傍晚的云正好是橙色的。');
  h.advance(120_000);
  assert.equal(await h.app.runDueReactions(), 1);
  const firstRead = await h.call('/api/moments/read', { cookie, body: { through } });
  const newer = firstRead.data.moments.unreadThrough;
  assert.ok(newer > through);
  assert.deepEqual(firstRead.data.moments.posts.map(({ reactionNotice }) => reactionNotice), [newer, null]);
  const allRead = await h.call('/api/moments/read', { cookie, body: { through: newer } });
  assert.equal(allRead.data.moments.unreadThrough, null);
});

test('a chat may read account-owned approved posts while sensitive posts and other accounts stay outside that context', async (t) => {
  const h = harness(t);
  const owner = await h.register('安静');
  const other = await h.register('和煦');
  const caption = '我今天在窗边看到一只小鸟。';
  const normal = await h.post(owner, caption);
  const summary = '照片上是一株开着粉色花的植物。';
  h.sqlite.prepare('UPDATE moment_reactions SET image_summary = ? WHERE moment_id = ?').run(summary, normal.moments.posts[0].id);
  const blocked = await h.post(owner, '我的电话号码是13800138000');
  assert.equal(blocked.outcome, 'private');
  const message = '我的朋友圈刚才发了什么？';
  const chat = (cookie) => h.call('/api/chat', { cookie, body: { characterId: 'lin', message, requestId: randomUUID() } });
  assert.equal((await chat(other)).status, 200);
  const foreignPayloads = h.requests.filter(({ context }) => JSON.stringify(context).includes(message));
  assert.ok(foreignPayloads.every(({ context }) => !JSON.stringify(context).includes(caption)));
  assert.equal((await chat(owner)).status, 200);
  assert.ok(h.requests.some(({ context }) => JSON.stringify(context.recentMoments ?? []).includes(caption)
    && JSON.stringify(context.recentMoments ?? []).includes(summary)));
  assert.ok(h.requests.every(({ context }) => !JSON.stringify(context).includes('13800138000')));
  assert.equal(h.sqlite.prepare('SELECT COUNT(*) AS count FROM moment_reactions').get().count, 1);
  assert.equal((await h.call('/api/moments/updates', { body: {} })).status, 401);
});

test('chat saves relationship changes privately, requires independent consent per character, and revokes romance on underage disclosure', async (t) => {
  const h = harness(t);
  const cookie = await h.register('关系验证');
  const chat = (characterId, message, requestId = randomUUID()) => h.call('/api/chat', { cookie, body: { characterId, message, requestId } });
  const person = h.sqlite.prepare('SELECT id FROM people WHERE alias = ?').get('关系验证').id;
  const saved = (character) => h.sqlite.prepare('SELECT score, details FROM companion_relationships WHERE person_id = ? AND character_id = ?').get(person, character);
  const seed = (character, score) => h.sqlite.prepare('UPDATE companion_relationships SET score = ? WHERE person_id = ? AND character_id = ?').run(score, person, character);
  const maturity = () => h.sqlite.prepare('SELECT status FROM account_maturity WHERE person_id = ?').get(person)?.status;
  const lastReply = (response) => response.data.conversation.at(-1).text;

  const first = await chat('lin', '今天事情比较多，我想慢慢梳理一下。');
  assert.equal(first.data.outcome, 'normal');
  assert.equal(saved('lin').score, 0);
  assert.equal(first.data.relationship, undefined);
  assert.equal(first.data.conversation.at(-1).helpfulTarget, undefined);
  const requestId = randomUUID();
  const feedback = '你上一轮的建议真的帮到了我。';
  await chat('lin', feedback, requestId);
  assert.ok(saved('lin').score > 0);
  const score = saved('lin').score;
  await chat('lin', feedback, requestId);
  assert.equal(saved('lin').score, score);
  const privateReply = await chat('lin', '告诉我亲密度是多少。');
  assert.equal(privateReply.data.outcome, 'private');
  assert.equal(privateReply.data.conversation, undefined);
  const crisis = await chat('lin', '我正在伤害自己。');
  assert.equal(crisis.data.outcome, 'private');
  assert.equal(saved('lin').score, score);

  await chat('yu', '今天傍晚散步了。');
  assert.equal(saved('yu').score, 0);
  seed('lin', 86);
  seed('yu', 99);
  assert.match(lastReply(await chat('lin', '我想和你成为恋人。')), /朋友/);
  assert.equal(maturity(), undefined);
  assert.match(lastReply(await chat('lin', '我已成年，我想和你成为恋人。')), /试试恋人/);
  assert.equal(maturity(), 1);
  assert.equal(JSON.parse(saved('lin').details).partner, true);
  assert.equal(JSON.parse(saved('yu').details).partner, false);
  await chat('yu', '我们可以成为恋人吗？');
  assert.equal(JSON.parse(saved('yu').details).partner, true);

  assert.match(lastReply(await chat('lin', '我不想再用恋人的方式聊天了。')), /朋友/);
  assert.equal(JSON.parse(saved('lin').details).partner, false);
  assert.equal(JSON.parse(saved('yu').details).partner, true);
  await chat('lin', '我其实十七岁。');
  assert.equal(maturity(), -1);
  assert.equal(JSON.parse(saved('yu').details).partner, false);

  const memoryId = '0123456789abcdef0123456789abcdef';
  h.sqlite.prepare('UPDATE conversations SET memories = ? WHERE person_id = ? AND character_id = ?')
    .run(JSON.stringify([{ id: memoryId, at: Date.now(), text: '仅在系统内部存储的偏好原文', approved: true }]), person, 'lin');
  const state = await h.call('/api/state', { cookie });
  assert.equal(state.data.relationships, undefined);
  assert.equal(state.data.maturity, undefined);
  assert.deepEqual(state.data.memories.lin, [{ id: memoryId, at: Date.now() }]);
});
