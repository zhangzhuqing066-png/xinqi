export const builtInMoments = Object.freeze({
  'lin-evening': ['lin', '傍晚的天色变得很慢。今天有些话没说完，也可以等到愿意说的时候。'],
  'yu-steps': ['yu', '事情太多时，我会把其中一件写在纸上，再问自己：今天做到哪一步就够了？'],
  'qing-light': ['qing', '今天想收集一件微不足道的好事。比如回家时刚好赶上绿灯，或者喝到一杯温度刚好的茶。'],
  'xing-window': ['xing', '灯可以调暗一点，今天没想清楚的事，可以留到明天再想。'],
});

export const PHASE_TWO_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS user_moments (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES people(id),
    request_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    message TEXT NOT NULL,
    image TEXT,
    posted_at INTEGER NOT NULL,
    liked INTEGER NOT NULL DEFAULT 0,
    ai_liked INTEGER NOT NULL DEFAULT 0,
    UNIQUE(person_id, request_id)
  )`,
  `CREATE INDEX IF NOT EXISTS user_moments_feed ON user_moments (person_id, posted_at DESC)`,
  `CREATE TABLE IF NOT EXISTS moment_comments (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES people(id),
    moment_id TEXT NOT NULL,
    request_id TEXT,
    character_id TEXT,
    message TEXT NOT NULL,
    posted_at INTEGER NOT NULL,
    UNIQUE(person_id, request_id)
  )`,
  `CREATE INDEX IF NOT EXISTS moment_comments_thread ON moment_comments (person_id, moment_id, posted_at DESC)`,
  `CREATE INDEX IF NOT EXISTS moment_comments_recent ON moment_comments (person_id, posted_at DESC)`,
  `CREATE TABLE IF NOT EXISTS moment_locks (
    person_id TEXT PRIMARY KEY REFERENCES people(id),
    lock_key TEXT NOT NULL,
    lock_at INTEGER NOT NULL
  )`,
];

export const PHASE_THREE_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS moment_reactions (
    moment_id TEXT PRIMARY KEY REFERENCES user_moments(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people(id),
    image_summary TEXT NOT NULL DEFAULT '',
    available_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    lease_token TEXT,
    lease_until INTEGER,
    finished_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS moment_reactions_due ON moment_reactions (available_at) WHERE finished_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS moment_reactions_owner ON moment_reactions (person_id, available_at) WHERE finished_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS moment_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    moment_id TEXT NOT NULL UNIQUE REFERENCES user_moments(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people(id),
    read_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS moment_notifications_unread ON moment_notifications (person_id, id) WHERE read_at IS NULL`,
];

const maxImageBytes = 350 * 1024;
const maxImageSide = 1600;
export const postBodyLimit = Math.ceil(maxImageBytes / 3) * 4 + 8192;

function dimensionsAllowed(width, height) {
  return width > 0 && height > 0 && width <= maxImageSide && height <= maxImageSide;
}

function joinBytes(chunks) {
  const joined = new Uint8Array(chunks.reduce((length, chunk) => length + chunk.length, 0));
  let position = 0;
  for (const chunk of chunks) {
    joined.set(chunk, position);
    position += chunk.length;
  }
  return joined;
}

function stripPngMetadata(bytes) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!signature.every((byte, index) => bytes[index] === byte)) return null;
  const view = new DataView(bytes.buffer);
  const chunks = [bytes.subarray(0, 8)];
  let hasImageData = false;
  for (let start = 8; start + 12 <= bytes.length;) {
    const size = view.getUint32(start);
    const end = start + 12 + size;
    if (end > bytes.length) return null;
    const type = String.fromCharCode(...bytes.subarray(start + 4, start + 8));
    if (start === 8) {
      if (type !== 'IHDR' || size !== 13 || !dimensionsAllowed(view.getUint32(start + 8), view.getUint32(start + 12))) return null;
    } else if (type === 'IHDR') return null;
    if (type === 'IDAT') hasImageData = true;
    if (['IHDR', 'IDAT', 'PLTE', 'tRNS', 'IEND'].includes(type)) chunks.push(bytes.subarray(start, end));
    else if (/^[A-Z]/.test(type)) return null;
    if (type === 'IEND') return hasImageData && size === 0 && end === bytes.length ? joinBytes(chunks) : null;
    start = end;
  }
  return null;
}

function stripJpegMetadata(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer);
  const chunks = [bytes.subarray(0, 2)];
  let hasDimensions = false;
  let hasScan = false;
  let start = 2;
  while (start + 1 < bytes.length) {
    if (bytes[start] !== 0xff) return null;
    let kindAt = start + 1;
    while (bytes[kindAt] === 0xff) kindAt += 1;
    const kind = bytes[kindAt];
    const sizeAt = kindAt + 1;
    if (kind === 0xd9) {
      return hasDimensions && hasScan && sizeAt === bytes.length ? joinBytes([...chunks, bytes.subarray(start, sizeAt)]) : null;
    }
    if (kind < 0xc0 || kind === 0xd8 || (kind >= 0xd0 && kind <= 0xd7) || sizeAt + 2 > bytes.length) return null;
    const size = view.getUint16(sizeAt);
    const end = sizeAt + size;
    if (size < 2 || end > bytes.length) return null;
    if ([0xc0, 0xc1, 0xc2].includes(kind)) {
      if (size < 8 || !dimensionsAllowed(view.getUint16(sizeAt + 5), view.getUint16(sizeAt + 3))) return null;
      hasDimensions = true;
    }
    if (kind === 0xda) {
      if (!hasDimensions) return null;
      let next = end;
      while (next + 1 < bytes.length) {
        if (bytes[next] === 0xff) {
          let codeAt = next + 1;
          while (bytes[codeAt] === 0xff) codeAt += 1;
          const code = bytes[codeAt];
          if (code !== 0 && (code < 0xd0 || code > 0xd7)) break;
          next = codeAt;
        }
        next += 1;
      }
      chunks.push(bytes.subarray(start, next));
      hasScan = true;
      start = next;
      continue;
    }
    if (kind !== 0xfe && (kind < 0xe0 || kind > 0xef)) chunks.push(bytes.subarray(start, end));
    start = end;
  }
  return null;
}

function imageParts(dataUrl) {
  const match = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match || match[2].length % 4 !== 0) return null;
  return { mime: match[1], data: match[2] };
}

function imageBytes(data) {
  return Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
}

export function storedImage(dataUrl) {
  const parts = imageParts(dataUrl);
  return { mime: parts.mime, bytes: imageBytes(parts.data) };
}

export function normalizedImage(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length > postBodyLimit) return null;
  const parts = imageParts(dataUrl);
  if (!parts) return null;
  const bytes = imageBytes(parts.data);
  if (bytes.length > maxImageBytes) return null;
  const cleaned = parts.mime === 'image/jpeg' ? stripJpegMetadata(bytes) : stripPngMetadata(bytes);
  if (!cleaned) return null;
  let binary = '';
  for (let start = 0; start < cleaned.length; start += 0x8000) {
    binary += String.fromCharCode(...cleaned.subarray(start, start + 0x8000));
  }
  return `data:${parts.mime};base64,${btoa(binary)}`;
}
