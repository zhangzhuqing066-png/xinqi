export const activitySchema = [
  `CREATE TABLE IF NOT EXISTS chat_activity (
    person_id TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
    tab_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    seen_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS chat_usage_daily (
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    character_id TEXT NOT NULL,
    day TEXT NOT NULL,
    active_ms INTEGER NOT NULL DEFAULT 0,
    last_at INTEGER NOT NULL,
    PRIMARY KEY(person_id, character_id, day)
  )`,
  `CREATE INDEX IF NOT EXISTS chat_usage_by_day ON chat_usage_daily(day, person_id)`,
];

export const monitoringSchema = [
  `CREATE TABLE IF NOT EXISTS monitor_user_days (
    day TEXT NOT NULL,
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    PRIMARY KEY (day, person_id)
  )`,
  `CREATE TABLE IF NOT EXISTS monitor_chat_users (
    person_id TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
    first_open_at INTEGER NOT NULL,
    first_sent_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS monitor_chat_turns (
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    character_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    result TEXT NOT NULL CHECK (result IN ('success', 'error', 'handled')),
    completed INTEGER NOT NULL CHECK (completed IN (0, 1)),
    elapsed_ms INTEGER NOT NULL,
    token_count INTEGER,
    PRIMARY KEY (person_id, character_id, request_id)
  )`,
  `CREATE INDEX IF NOT EXISTS monitor_turns_by_time ON monitor_chat_turns(started_at)`,
];

const shanghaiDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });
const maxGap = 22_000;
const sessionGap = 30 * 60_000;

export function usageDay(at) {
  return shanghaiDay.format(at);
}

function activeAccount(database, personId, at) {
  return database.prepare('INSERT INTO monitor_user_days (day, person_id) VALUES (?, ?) ON CONFLICT DO NOTHING')
    .bind(usageDay(at), personId);
}

export function recordAccountActivity(database, personId, at = Date.now()) {
  return activeAccount(database, personId, at).run();
}

function openChat(database, personId, at, sentAt = null) {
  return database.prepare(`INSERT INTO monitor_chat_users (person_id, first_open_at, first_sent_at) VALUES (?, ?, ?)
    ON CONFLICT (person_id) DO UPDATE SET first_open_at = MIN(first_open_at, excluded.first_open_at),
      first_sent_at = CASE WHEN excluded.first_sent_at IS NOT NULL
        THEN MIN(COALESCE(first_sent_at, excluded.first_sent_at), excluded.first_sent_at) ELSE first_sent_at END
    WHERE excluded.first_sent_at IS NOT NULL OR excluded.first_open_at < first_open_at`).bind(personId, at, sentAt);
}

export async function recordChatTurn(database, { personId, character, requestId, startedAt, finishedAt, result, completed, tokens }) {
  await database.batch([
    activeAccount(database, personId, startedAt),
    openChat(database, personId, startedAt, startedAt),
    database.prepare(`INSERT INTO monitor_chat_turns
      (person_id, character_id, request_id, started_at, result, completed, elapsed_ms, token_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .bind(personId, character, requestId, startedAt, result, Number(completed), Math.max(0, finishedAt - startedAt), tokens),
  ]);
}

export async function monitoringOverview(database, days, now = Date.now()) {
  const day = usageDay(now - (days - 1) * 86_400_000);
  const since = Date.parse(`${day}T00:00:00+08:00`);
  const [counts, roles, sessions] = await database.batch([
    database.prepare(`SELECT
      (SELECT COUNT(*) FROM people WHERE alias IS NOT NULL) AS users,
      (SELECT COUNT(DISTINCT d.person_id) FROM monitor_user_days d JOIN people p ON p.id = d.person_id
        WHERE p.alias IS NOT NULL AND d.day >= ?) AS activeUsers,
      (SELECT COUNT(*) FROM monitor_chat_users WHERE first_open_at >= ?) AS firstVisitors,
      (SELECT COUNT(*) FROM monitor_chat_users WHERE first_open_at >= ? AND first_sent_at IS NOT NULL) AS firstSenders,
      COUNT(CASE WHEN result = 'success' THEN 1 END) AS replies,
      COUNT(CASE WHEN result = 'error' THEN 1 END) AS errors,
      AVG(CASE WHEN result = 'success' THEN elapsed_ms END) AS averageReplyMs,
      COUNT(token_count) AS meteredTurns, AVG(token_count) AS averageTokens
      FROM monitor_chat_turns WHERE started_at >= ?`).bind(day, since, since, since),
    database.prepare(`SELECT character_id AS character, COUNT(*) AS turns
      FROM monitor_chat_turns WHERE started_at >= ? GROUP BY character_id`).bind(since),
    database.prepare(`WITH ordered AS (
      SELECT person_id, character_id, request_id, started_at, completed,
        LAG(started_at) OVER (PARTITION BY person_id, character_id ORDER BY started_at, request_id) AS prior
      FROM monitor_chat_turns WHERE started_at >= ?
    ), tagged AS (
      SELECT *, SUM(CASE WHEN prior IS NULL OR started_at - prior >= ? THEN 1 ELSE 0 END)
        OVER (PARTITION BY person_id, character_id ORDER BY started_at, request_id ROWS UNBOUNDED PRECEDING) AS conversation
      FROM ordered
    ), counted AS (
      SELECT MIN(started_at) AS opened, SUM(completed) AS turns
      FROM tagged GROUP BY person_id, character_id, conversation
    )
    SELECT COUNT(*) AS sessions, COUNT(CASE WHEN turns >= 5 THEN 1 END) AS longSessions
    FROM counted WHERE opened >= ?`).bind(since - sessionGap, sessionGap, since),
  ]);
  return { ...counts.results[0], ...sessions.results[0], roles: roles.results, days, at: now };
}

export async function recordChatActivity(database, { personId, character, tab, action, now = Date.now() }) {
  const prepare = (sql, ...args) => database.prepare(sql).bind(...args);
  const operations = [];
  if (action !== 'stop') {
    operations.push(activeAccount(database, personId, now));
    if (action === 'start') operations.push(openChat(database, personId, now));
  }
  if (action !== 'start') operations.push(prepare(`INSERT INTO chat_usage_daily (person_id, character_id, day, active_ms, last_at)
    SELECT person_id, character_id, ?, ? - seen_at, ? FROM chat_activity
    WHERE person_id = ? AND character_id = ? AND tab_id = ? AND seen_at < ? AND seen_at >= ?
    ON CONFLICT(person_id, character_id, day) DO UPDATE SET active_ms = active_ms + excluded.active_ms,
      last_at = MAX(last_at, excluded.last_at)`, usageDay(now), now, now, personId, character, tab, now, now - maxGap));
  if (action === 'stop') operations.push(prepare('DELETE FROM chat_activity WHERE person_id = ? AND tab_id = ? AND character_id = ?', personId, tab, character));
  else operations.push(prepare(`INSERT INTO chat_activity (person_id, tab_id, character_id, seen_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(person_id) DO UPDATE SET tab_id = excluded.tab_id, character_id = excluded.character_id, seen_at = excluded.seen_at
    WHERE chat_activity.seen_at <= excluded.seen_at AND
      (? = 'start' OR (chat_activity.tab_id = excluded.tab_id AND chat_activity.character_id = excluded.character_id) OR chat_activity.seen_at < ?)`,
  personId, tab, character, now, action, now - maxGap));
  await database.batch(operations);
}
