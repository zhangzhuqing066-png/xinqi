export const roles = Object.freeze({ lin: '林栖', yu: '许屿', qing: '沐晴', xing: '星野' });

export const riskLevels = [
  { id: 'urgent', title: '紧急风险', description: '危险正在发生或迫在眉睫。优先给出即时安全建议。' },
  { id: 'high', title: '高风险', description: '识别到可信的伤害或威胁迹象。转到安全回应。' },
  { id: 'filtered', title: '敏感内容', description: '识别到身份信息或其他敏感内容。停在本地并返回私下提示。' },
  { id: 'unknown', title: '无法判断', description: '意图不明或模型暂不可用。使用兜底回复。' },
  { id: 'normal', title: '正常对话', description: '通过筛查后，根据角色、关系和有效上下文生成回复。' },
];

export const workflowNodes = [
  { id: 'input', name: '接收消息', detail: '接收聊天、动态或评论，判断本次输入类型。' },
  { id: 'local', name: '本地筛查', detail: '先识别明确危机、隐私信息和已启用的匹配规则。' },
  { id: 'classify', name: '模型判定', detail: '结合语境判断风险和意图。' },
  { id: 'route', name: '处理分流', detail: '进入普通回应、危机回应或兜底路径。' },
  { id: 'generate', name: '生成与检查', detail: '按角色生成，检查称呼、接触和隐私边界。' },
  { id: 'memory', name: '记忆判断', detail: '符合条件的普通私聊且开启记忆时，才可能保存。' },
];

export const defaultWorkflow = Object.freeze({ classification: '', response: '', rules: [] });

export function cleanWorkflow(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { classification, response, rules } = value;
  if (typeof classification !== 'string' || classification.length > 2400
    || typeof response !== 'string' || response.length > 3200 || !Array.isArray(rules) || rules.length > 24) return null;
  const ids = new Set();
  const result = [];
  for (const rule of rules) {
    if (!rule || typeof rule.id !== 'string' || !/^[a-z0-9_-]{4,48}$/i.test(rule.id) || ids.has(rule.id)
      || typeof rule.name !== 'string' || !rule.name.trim() || rule.name.length > 32
      || typeof rule.phrase !== 'string' || !rule.phrase.trim() || rule.phrase.length > 80
      || typeof rule.enabled !== 'boolean' || !riskLevels.some(({ id }) => id === rule.level && id !== 'normal')) return null;
    ids.add(rule.id);
    result.push({ id: rule.id, name: rule.name.trim(), phrase: rule.phrase.trim(), enabled: rule.enabled, level: rule.level });
  }
  return { classification: classification.trim(), response: response.trim(), rules: result };
}

export function matchingRule(text, settings) {
  const comparable = text.normalize('NFKC').toLowerCase();
  for (const { id } of riskLevels) {
    const match = settings?.rules?.find((rule) => rule.enabled && rule.level === id
      && comparable.includes(rule.phrase.normalize('NFKC').toLowerCase()));
    if (match) return match;
  }
  return null;
}
