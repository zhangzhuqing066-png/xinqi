export const memoryCategories = Object.freeze(['hobby', 'routine', 'preference', 'agreement', 'other']);

const categoryCues = [
  ['agreement', /约定|承诺|答应|说好(?:了)?|下次.{0,8}(?:一起|继续|再聊)|\b(?:we (?:agreed|promised)|we'll (?:talk|discuss)|let's.{0,32}next time)\b/iu],
  ['preference', /聊天(?:时|偏好|方式)|(?:回复|回答|回应|对话)(?:时|方式|偏好)|(?:我(?:更)?(?:希望|喜欢)你|(?:可以|请)先听我)|偏好.{0,12}(?:倾听|总结|回答|建议)|\b(?:(?:chat|conversation) preferences?|prefer (?:shorter?|longer?|direct) replies|when we chat)\b/iu],
  ['hobby', /爱好|兴趣|喜欢|热爱|\b(?:hobb(?:y|ies)|enjoy|love|like|fond of|my interests)\b/iu],
  ['routine', /习惯|日常|平时|通常|经常|每天|每晚|每(?:一|个)?(?:天|周|星期|月)|睡前|起床后|早餐前|固定|\b(?:usually|often|every (?:day|week|morning|evening|night)|routine|habit|before bed)\b/iu],
  ['hobby', /业余|闲暇|闲时|有空|\bfree time\b/iu],
];

export function storedMemoryCategory({ text, category } = {}) {
  if (memoryCategories.includes(category)) return category;
  const value = typeof text === 'string' ? text.normalize('NFKC') : '';
  return categoryCues.find(([, pattern]) => pattern.test(value))?.[0] ?? 'other';
}
