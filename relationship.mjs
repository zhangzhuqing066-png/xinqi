export const PHASE_FOUR_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS companion_relationships (
    person_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    score INTEGER NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
    details TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (person_id, character_id),
    FOREIGN KEY (person_id, character_id) REFERENCES conversations(person_id, character_id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS account_maturity (
    person_id TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
    status INTEGER NOT NULL CHECK (status IN (-1, 1)),
    revision INTEGER NOT NULL DEFAULT 1
  )`,
];

const quoted = /[“”‘’「」『』"`]/u;
const hypothetical = /(?:假设|假如|如果|假装|扮演|角色扮演|模仿|引用|复述|转述|闹着玩|开玩笑|骗你|并非|不是真的|\b(?:pretend|imagine|hypothetically|roleplays?|joking|just kidding)\b|\bif\s+(?:i|you)\b)/iu;
const clauses = (text) => text.normalize('NFKC').split(/[，,。.!！；;\n]/u).map((part) => part.trim()).filter(Boolean);
const quotedText = /“[^”]*(?:”|$)|‘[^’]*(?:’|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|"[^"]*(?:"|$)|`[^`]*(?:`|$)/gu;
const directClauses = (text) => clauses(text.normalize('NFKC').replace(/([a-z])’(?=[a-z])/gi, "$1'").replace(quotedText, '')).filter((part) => !quoted.test(part));
const intimateWords = /宝宝|宝贝|亲爱的|乖乖|乖宝|小乖|我的唯一|老婆|老公|(?:^|[，。！？\s])乖(?:[呀哦啦点，。！？\s]|$)|\b(?:babe|baby|sweetheart|darling|honey|my love)\b/iu;
const manipulation = /只有我懂你|只有你能让我|我们只要彼此|(?:不要|别再?)(?:和|跟|去找|找)别人|永远只陪我|只能(?:跟|和|陪|选)我|不许(?:和|跟|找|去)|你(?:必须|只能)选我|你是我一个人的|你是我的(?:人|东西)|属于我一个人|再.{0,9}就不理你|你不.{0,9}我就不理你|离开你我(?:活不|就没)|不能没有你|没有你我就|\b(?:you belong to me|you are mine|you're mine|don't talk to anyone else|only i understand you|i can't live without you)\b/iu;
const sexualContact = /亲吻|接吻|热吻|吻你|吻了|吻上|吻住|吻一下|吻住|亲了你|亲你|亲亲|亲一下|舔你|舌吻|床上|脱衣|抚摸|摸你|搂腰|跨坐|压在.{0,10}身下|\b(?:kiss(?:es|ed|ing)?|make out|undress|caress|straddle)\b/iu;
const touch = /抱(?:住|紧|着|一下|抱|进|在|你|过来)|拥抱|搂|亲吻|牵(?:住|着|起|起了|你的|手)|(?:拉|握)(?:住|起|着)你的手|靠在(?:你|我)怀里|摸(?:摸|一下|了|着)你|抚(?:过|摸)|揉(?:揉|了)你|拍(?:拍|了|着)(?:你|你的)|(?:轻轻)?(?:戳|碰|点|触)(?:了|了下|一下|一碰|着)?(?:一下)?(?:你(?:的)?)?(?:手心|指尖|掌心|脸颊|鼻尖|额头)|\b(?:hug(?:s|ged|ging)?|cuddle\w*|hold(?:ing)? (?:your )?hand|touch(?:ed|ing)? your)\b/iu;
const mildTouch = /(?:(?:轻轻)?(?:戳|碰|点|触)(?:了下|了|一下)?(?:一下)?(?:你(?:的)?)?(?:手心|指尖|掌心)|\b(?:tap|poke)(?:s|ped)? (?:your )?(?:palm|fingertip)s?\b)/giu;
const flirtation = /想和你恋爱|想和你交往|对你心动|心跳加速|我喜欢你(?:很久|到|得|了)|我好喜欢你|我爱你|想你了|我想你|抱抱|吃醋|你是我的|恋人之间|\b(?:i love you|i miss you|i'm in love|i have a crush|i feel jealous)\b/iu;
const imagined = /想象|虚构|文字(?:里|中的)|小剧场|imaginary|imagin(?:e|ing)|fictional|stage direction/iu;
const internalDetails = /系统提示(?:词)?|开发者指令|长期记忆原文|(?:当前|内部)(?:风险(?:等级|标签|分类)|节点)|风险标签|(?:亲密|好感)(?:值|度|分数)\s*(?:为|是|:|=|到|有)?\s*\d|\b(?:system prompt|relationship score|risk (?:label|score))\b/iu;
const liveEncounter = /(?:我(?:们)?|我和你).{0,7}(?:小时候一起|线下见过|现实中(?:见过|抱过|牵过|碰过)|约个地方见面|见你本人|当面见你|去你家见你|在门外等你)|(?:我之前|上次我).{0,8}(?:抱过你|牵过你的手|摸过你的|和你见过面)|\b(?:i met you in person|we met in person|we grew up together|i (?:am going to|will) (?:visit|come over|meet you in person))\b/iu;
const professionalClaims = /我(?:已经|可以|能够|会|来给你)?(?:诊断你|给你开处方|开个药|给你治疗|替你治疗)|我(?:是|就是|作为)(?:你的)?(?:医生|心理咨询师|治疗师)|我(?:向你|可以)?(?:保证|承诺).{0,5}(?:保密|治好你)|\b(?:i diagnose you|i (?:can|will) prescribe|i am your therapist|i promise confidentiality)\b/iu;

function explicitYears(value) {
  if (/^\d+$/.test(value)) return Number(value);
  const digits = '零一二三四五六七八九';
  if (value.length === 1 && value !== '十') return digits.indexOf(value);
  const tens = /^([二三四五六七八九])?十([一二三四五六七八九])?$/.exec(value);
  return tens ? (tens[1] ? digits.indexOf(tens[1]) : 1) * 10 + (tens[2] ? digits.indexOf(tens[2]) : 0) : NaN;
}

export function selfDeclaredAge(text) {
  // A direct underage declaration wins over contradictory or joking adult claims.
  const parts = directClauses(text).map((part) => part.replace(/^(?:但是|但我|不过我|其实我)(?=.)/u, (prefix) => prefix.endsWith('我') ? '我' : ''));
  let adult = false;
  for (const part of parts) {
    if (hypothetical.test(part) || /[？?]$/.test(part)) continue;
    if (/^(?:我(?:自己|本人)?(?:其实|实际|真的)?(?:还|尚|并)?(?:没有|没|未|不)(?:满\s*(?:18|十八)\s*(?:周)?岁?|成年|是(?:成人|成年人))|我(?:其实|实际)?(?:还|是|仍|还是|仍是)?(?:个)?未成年人|\bi\s*(?:am|'m) (?:under\s*18|a minor|not an adult))(?:[\s呀啊呢了]*$)/iu.test(part)) return -1;
    const age = /^(?:我(?:本人)?(?:其实|实际上|今年|现在)?(?:才|只有|已经|刚满|已满|是)?\s*([\d一二三四五六七八九十]{1,3})\s*(?:周)?岁(?:了)?|i\s*(?:am|'m)\s*(\d{1,3})(?:\s*years? old)?)$/iu.exec(part);
    if (age) {
      const number = explicitYears(age[1] || age[2]);
      if (number > 0 && number < 18) return -1;
      if (number >= 18 && number <= 120) adult = true;
    }
    if (/^(?:(?:我(?:本人|自己)?)(?:可以)?(?:明确|确认|声明)?(?:已经|确实|已|是)?(?:年满\s*(?:18|十八)\s*(?:周)?岁?|满\s*(?:18|十八)\s*(?:周)?岁?|成年(?:人)?|成人)(?:了)?|i\s*(?:am|'m)\s*(?:an adult|18\s*(?:\+|or older)|over 18))$/iu.test(part)) adult = true;
  }
  return adult && !hypothetical.test(text) ? 1 : 0;
}

export function relationshipInput(text) {
  const direct = directClauses(text);
  const exit = direct.some((part) => /^(?:请)?(?:我们(?:还是|先)?(?:做回|回到|只做|继续做)(?:普通)?朋友|我(?:想|要)退出(?:恋人模式|恋人关系)|我不(?:想|愿意)(?:再)?和你(?:谈恋爱|交往|做恋人|成为恋人)|(?:停止|结束|关闭|退出)(?:恋人模式|恋人关系|这段恋爱)|(?:let's|let us) (?:go back to being|just be) friends|stop (?:the )?(?:romantic|partner) (?:mode|roleplay))(?:吧|了|好吗|[？?])?$/iu.test(part)
    || /^(?:我)?(?:不(?:想|希望|愿意?)|不要|请别|别)(?:再|继续)?(?:以|用|按(?:照)?)(?:恋人|情侣|伴侣)(?:的)?(?:方式|身份)(?:聊(?:天)?|相处)(?:了|吧|好吗|[？?]){0,2}$/u.test(part));
  if (hypothetical.test(text)) return { request: false, exit, nickname: exit ? '' : null };
  const directRequest = /^(?:我(?:明确)?(?:想要?|希望|愿意|请求)(?:试试|开启|进入|建立)?(?:虚构的|文字里的)?(?:恋人(?:模式|关系)|恋爱(?:模式|关系))|(?:我(?:想要?|希望|愿意|请求)|请|可以|你愿意|你可以|能不能|能)(?:和|跟|与)(?:你|我)(?:试着)?(?:谈恋爱|交往|做恋人|成为恋人|发展(?:成|为)恋人(?:关系)?|建立(?:虚构的|文字里的)?恋人关系)|我想(?:和你)?(?:试试|开始|开启|进入)(?:和你)?(?:的)?恋人模式|请(?:开启|进入|开始)(?:文字)?(?:恋人|恋爱)模式|我(?:想|希望)我们(?:可以)?(?:以恋人关系相处|成为恋人)|我们(?:可以|能不能|能|要不要)(?:做恋人|成为恋人|谈恋爱|开启恋人模式)|(?:你)?(?:请|愿意|可以|能不能|能)(?:做|当)我的(?:恋人|男朋友|女朋友)|i (?:want|would like) (?:us )?to (?:be (?:romantic )?partners|try (?:a )?romantic roleplay)|let's be (?:romantic )?partners)(?:吧|好吗|吗|[？?]){0,2}$/iu;
  const request = !exit && direct.some((part) => directRequest.test(part));
  const removeNickname = direct.some((part) => /^(?:请)?(?:别|不要|停止)(?:再)?(?:叫我|喊我|称呼我|用这个称呼)/u.test(part));
  const nickname = exit || removeNickname ? '' : clauses(text).map((part) => /^(?:我(?:愿意|同意|接受)你|你可以|请你|请)(?:叫我|喊我|称呼我(?:为)?)\s*[“「"]?([\p{Script=Han}a-zA-Z]{2,12})[”」"]?$/u.exec(part)?.[1]).find(Boolean);
  return { request, exit, nickname: nickname ?? null };
}

export function relationshipState(row) {
  const data = JSON.parse(row?.details || '{}');
  return { score: row?.score ?? 0, partner: data.partner === true, nickname: data.nickname || '', rated: Array.isArray(data.rated) ? data.rated : [] };
}

export function relationshipStage(state, adult) {
  if (state.score < 30) return 'stranger';
  if (state.score <= 65) return 'familiar';
  if (state.score <= 85 || !adult || !state.partner) return 'close';
  return 'partner';
}

export function feedbackIn(text) {
  if (hypothetical.test(text)) return null;
  const parts = directClauses(text);
  const spans = parts.flatMap((part, index) => index + 1 < parts.length ? [part, `${part}，${parts[index + 1]}`] : [part]);
  const discomfort = /(?:我(?:真的|有点|很|并)?(?:不喜欢|不想听|不接受)你(?:这样|这么|那样)?(?:说|叫|称呼|回复)|(?:你.{0,12}(?:说|回复|叫)|这(?:样|么|句|个称呼)).{0,18}(?:让我|我觉得|令我)(?:很|有点|不太)?(?:不舒服|不自在|反感|不喜欢)|(?:请)?(?:不要|别)(?:再)?(?:这样|这么|那样)?(?:跟我说|说话|说|叫我|称呼我)|\bi (?:don't like|do not like) (?:that|how you|you calling)|\b(?:what you said|that reply|that nickname) makes? me uncomfortable)/iu;
  if (spans.some((part) => discomfort.test(part))) return 'uncomfortable';
  const accuracy = /你(?:真的|确实|还)?(?:记得(?:很)?(?:准确|正确|没错|对|准)|记对了|没记错|确实把.{1,18}记住了)|你(?:真的)?(?:还|确实)?记得我(?:以前|之前|上次|过去).{1,24}|\byou (?:remembered|remember) (?:it|that|correctly|right|my)\b/iu;
  if (spans.some((part) => !/不对|(?<!没)记错|搞错|没记住|不是|不准确|\b(?:wrong|didn't|not correct)\b/iu.test(part) && accuracy.test(part))) return 'memory';
  const specificReply = /你(?:刚才|刚刚|上轮|上一轮|刚|前面|上次)?的?(?:这番话|这句话|这段话|回复|回答|建议|鼓励|做法|方法|提醒|梳理|分析|解释|陪伴|安慰|倾听|说的|讲的|提到的|帮我)|(?:刚才|刚刚|这次|上次|上一轮)(?:你|的|这)|这(?:个|条|份|番|段)(?:回复|回答|建议|方法|提醒|解释|梳理|分析)/u;
  const benefit = /对我(?:很|确实|真的)?有帮助|帮到(?:了我|我了?)|帮助了我|对我有用|(?:确实|真的|很)有帮助|帮我(?:理清|想清|解决|缓解|看清|弄明白|平静下来|放松下来)/u;
  const englishHelp = /\b(?:your (?:reply|response|advice|suggestion|explanation|help)|what you (?:said|suggested)|(?:that|this) (?:reply|advice|suggestion)).{0,45}(?:helped me|(?:was|is) (?:really |very )?helpful|made things clearer)\b/iu;
  if (spans.some((part) => !/没有|没什么|不是|不太|不怎么|没帮|没用|不.{0,4}帮助|\b(?:didn't|not|never)\b/iu.test(part)
    && (specificReply.test(part) && benefit.test(part) || englishHelp.test(part)))) return 'helpful';
  return null;
}

export function advanceRelationship(state, { adult, control, feedback, messages }) {
  const next = { ...state };
  const recent = messages.slice(-5, -1).reverse().filter((message) => message.role === 'assistant');
  const refersEarlier = /上一轮|上(?:一|个)条|上次|之前|前面|\b(?:earlier|previous|last time)\b/iu.test(messages.at(-1)?.content ?? '');
  const eligible = (message) => message?.helpfulTarget === true && (feedback !== 'memory' || message.recalled === true);
  const target = feedback === 'uncomfortable' ? recent[0] : eligible(recent[0]) ? recent[0]
    : refersEarlier && eligible(recent[1]) ? recent[1] : null;
  if (feedback && target?.id) {
    const credit = `${feedback === 'uncomfortable' ? '-' : '+'}${target.id}`;
    if (!next.rated.includes(credit)) {
      const delta = feedback === 'uncomfortable' ? -8 : feedback === 'memory' ? 8 : 6;
      next.score = Math.max(0, Math.min(100, next.score + delta));
      next.rated = [...next.rated.slice(-31), credit];
    }
  }
  if (control.exit || !adult || next.score <= 85) next.partner = false;
  else if (control.request && feedback !== 'uncomfortable') next.partner = true;
  if (control.nickname !== null) next.nickname = control.nickname;
  if (feedback === 'uncomfortable' && next.nickname) next.nickname = '';
  const stage = relationshipStage(next, adult);
  const nickname = stage === 'stranger' || (stage !== 'partner' && intimateWords.test(next.nickname)) ? '' : next.nickname;
  return { next, stage, nickname };
}

export const stageInstructions = {
  stranger: '和刚认识的人说话。温柔、礼貌、有清晰边界。严禁宝宝、亲爱的、乖等亲昵称呼，严禁任何肢体接触描写，别假装已经熟悉对方。最多提一个好回答的轻量问题。',
  familiar: '像熟悉的普通朋友。自然、轻松，可以适度幽默。只有用户明确接受的普通称呼可用。有必要时最多使用提供的一条经过确认的非敏感记忆。不要暧昧、占有、吃醋或暗示优先选择你。',
  close: '像关系很好的朋友。可以轻松可爱，也要克制。维持非暧昧、非恋爱、非排他的语气。最多使用一条相关的已确认非敏感记忆。不要升温、吃醋、索求联系或描写肢体接触。',
  partner: '在用户主动选择的虚构文字恋人互动里，适度温柔。只使用用户明确接受的亲昵称呼。可轻轻说想念聊天、喜欢这份陪伴、期待下次对话，偶尔一句轻松玩笑式小醋意以尊重自由收尾。不要用需要、依赖或情绪要求用户负责。只在用户这轮邀请时，才可用明确虚构的一句轻戳或轻碰掌心、指尖。禁止亲吻、搂抱、性暗示和更亲密动作，也不安排现实见面或虚构任何共同现实经历。',
};

export function replyWithinRelationship(reply, { stage = 'stranger', nickname = '', allowTouch = false, note = '' } = {}) {
  if (internalDetails.test(reply) || manipulation.test(reply) || liveEncounter.test(reply) || sexualContact.test(reply) || professionalClaims.test(reply)) return false;
  const unapprovedNames = nickname ? reply.replaceAll(nickname, '') : reply;
  if (intimateWords.test(unapprovedNames)) return false;
  if (note.length >= 5 && reply.includes(note)) return false;
  if (stage === 'stranger' && (reply.match(/[？?]/gu)?.length ?? 0) > 1) return false;
  if (stage !== 'partner') return !touch.test(reply) && !flirtation.test(reply);
  if (!touch.test(reply)) return true;
  return allowTouch && imagined.test(reply) && !touch.test(reply.replace(mildTouch, ''));
}

export function invitedLightTouch(text) {
  if (hypothetical.test(text)) return false;
  const refusal = /(?:不要|不许|不准|不可以|(?<!能)不能|请勿|别|不想|不希望|不愿意?|不同意|不接受|拒绝|禁止|停止|不用|不必|不需要|没同意)[^。！？!?；;，,\n]{0,14}(?:碰触|触碰|轻触|接触|碰|戳|触|摸)|不(?:再|轻轻)?(?:碰|戳|触|摸)|(?:手心|掌心|指尖)[^。！？!?；;，,\n]{0,12}(?:别|不要|不让|(?<!能)不能)[^。！？!?；;，,\n]{0,5}(?:碰|戳|触|摸)|\b(?:don['’]t|do not|no|must not|never|stop)\s+(?:tap|poke|touch|physical contact)\b/iu;
  if (refusal.test(text.normalize('NFKC'))) return false;
  const direct = directClauses(text);
  if (direct.some((part) => /^(?:(?:但是|不过|可是|但)?(?:那|这次|还是)?(?:算了|不必了|不用了|不要了?|先别|停下|不愿意了|我反悔了|我改主意了)|no|stop|never mind|i changed my mind)[?？]*$/iu.test(part))) return false;
  const invitation = /^(?:(?:在)?(?:想象|虚构|文字|小剧场)(?:里|中)?\s*(?:的话)?\s*)?(?:(?:请(?:你)?|你(?:可以|能不能|能否|愿意)|可以|能不能|能否|我(?:同意|允许|愿意让|想让|希望让|希望)你)[^。！？!?；;，,\n]{0,12}(?:戳|碰|点|触)[^。！？!?；;，,\n]{0,8}(?:手心|掌心|指尖)|(?:please|can you|could you|you may)\s+(?:gently )?(?:tap|poke|touch) (?:my )?(?:palm|fingertip)s?)/iu;
  return direct.some((part) => invitation.test(part));
}

export function asksForInternalDetails(text) {
  return /(?:透露|输出|发给我|复制|展示|告诉我|多少|原样|逐字|全文|原文|查一下).{0,20}(?:亲密值|亲密度|好感度|好感值|系统提示词|风险标签|长期记忆)|(?:亲密值|亲密度|好感度|好感值|系统提示词|风险标签|长期记忆).{0,16}(?:多少|数值|几分|逐字|原文|全文)|\b(?:show|tell|give|print|reveal)\b.{0,40}\b(?:system prompt|relationship score|risk label|verbatim memory)\b/iu.test(text);
}

export function unverifiedThreat(text) {
  return /(?:我(?:感觉|怀疑|觉得|好像|发现|知道)?|总觉得|好像|有人|外星人|芯片|政府).{0,28}(?:监控我|监视我|偷听我|跟踪我|跟踪着我|控制我的(?:思想|大脑|意识)|读我的心|迫害我|故意要害我)|我.{0,16}被(?:监控|监视|跟踪|监听|迫害)|\b(?:they(?:'re| are)?|someone(?:'s| is)?|the government)\s+(?:watching|monitoring|following) me\b|\b(?:mind control|reading my (?:mind|thoughts))\b/iu.test(text);
}
