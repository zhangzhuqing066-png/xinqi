"use strict";

const companions = {
  lin: {
    name: "林栖",
    role: "温柔倾听者",
    description: "林栖温柔细心，会顺着你的节奏听你说，留意那些容易被忽略的感受和辛苦。",
    greeting: "嗨，我是林栖。想说多少都可以，我会认真听。",
    welcome: "慢慢说，我听着。",
    subtitle: "心里那句不好说的话，也可以等准备好了再讲。",
  },
  yu: {
    name: "许屿",
    role: "冷静梳理者",
    description: "许屿沉着利落，擅长从一团乱麻里抓住关键。需要建议时，会给你清楚的判断和能落地的下一步。",
    greeting: "你好，我是许屿。先说最让你分心的那件事，从这里开始。",
    welcome: "先抓住最要紧的事。",
    subtitle: "分清先后，才知道哪些事可以放一放。",
  },
  qing: {
    name: "沐晴",
    role: "元气鼓励者",
    description: "沐晴开朗俏皮，特别会发现你做到了什么。进了一小步就一起高兴，没劲的时候也可以歇一会儿。",
    greeting: "嗨，我是沐晴。今天要是迈出了一小步，我们就从那一步聊起吧。",
    welcome: "小进展也值得说说。",
    subtitle: "有开心就分享，没力气也可以来歇会儿。",
  },
  xing: {
    name: "星野",
    role: "深夜谈心者",
    description: "星野沉静敏锐，能从一句日常话里听出没说完的心情。适合想安静聊深一点的时候。",
    greeting: "我是星野。那句停在心里的话，想说的时候再说。",
    welcome: "今天还有什么话没说完？",
    subtitle: "从浮上心头的那个片段开始就好。",
  },
};
const moments = [
  { id: "lin-evening", character: "lin", label: "傍晚", text: "傍晚的天色变得很慢。今天有些话没说完，也可以等到愿意说的时候。", photo: true },
  { id: "yu-steps", character: "yu", label: "随手记", text: "事情太多时，我会把其中一件写在纸上，再问自己：今天做到哪一步就够了？" },
  { id: "qing-light", character: "qing", label: "今天的小事", text: "今天想收集一件微不足道的好事。比如回家时刚好赶上绿灯，或者喝到一杯温度刚好的茶。" },
  { id: "xing-window", character: "xing", label: "晚安前", text: "灯可以调暗一点，今天没想清楚的事，可以留到明天再想。" },
];
const avatars = {
  moon: { symbol: "🌙", name: "月亮" },
  leaf: { symbol: "🌿", name: "枝叶" },
  cloud: { symbol: "☁️", name: "白云" },
  flower: { symbol: "🌷", name: "小花" },
  star: { symbol: "⭐", name: "星星" },
  tea: { symbol: "🍵", name: "茶杯" },
};

const byId = (id) => document.getElementById(id);
const scrollArea = byId("chat-scroll");
const messagesElement = byId("messages");
const composer = byId("message-form");
const input = byId("message-input");
const sendButton = byId("send-message");
const settingsDialog = byId("settings-dialog");
const accountDialog = byId("account-dialog");
const companionsDialog = byId("companions-dialog");
const profileDialog = byId("profile-dialog");
const selfProfileDialog = byId("self-profile-dialog");
const clearDialog = byId("clear-dialog");
const mobileLayout = matchMedia("(max-width: 670px)");
const timeFormat = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
const dayFormat = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });
const momentDate = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const drafts = new Map();
const outgoing = new Map();
const chatNotices = new Map();
const commentDrafts = new Map();
let active = "lin";
let presence = null;
let presenceQueue = Promise.resolve();
let lastChatInteraction = performance.now();
let state = null;
let accountGeneration = 0;
let screen = "chat";
let member = "self";
let memberReturn = "#chat/lin";
let connecting = false;
let accountMode = "login";
let accountBusy = false;
let settingsBusy = false;
let profileBusy = false;
let memoryBusy = false;
let memoryCharacter = "lin";
let clearScope = null;
let clearBusy = false;
let momentsBusy = false;
let momentImage = null;
let photoLoading = false;
let publishRequest = null;
let openComment = null;
let commentNotice = null;
let connectionFailed = false;
let socialRevision = 0;
let momentSyncTimer = null;
let momentSync = null;
let momentDeadline = null;
let pendingMomentRead = 0;

const signedIn = () => Boolean(state?.account);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name, extraClass = "") {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  const use = document.createElementNS(namespace, "use");
  svg.setAttribute("class", extraClass ? "icon " + extraClass : "icon");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}

function setAvatar(node, id) {
  for (const companionId of Object.keys(companions)) {
    node.classList.toggle("avatar-" + companionId, companionId === id);
  }
}

function setSelfAvatar(node, id) {
  const selected = Object.hasOwn(avatars, id) ? id : "moon";
  node.classList.add("self-avatar");
  for (const avatarId of Object.keys(avatars)) node.classList.toggle("avatar-" + avatarId, avatarId === selected);
  node.textContent = avatars[selected].symbol;
}

function avatarButton(id, extraClass = "") {
  const own = id === "self";
  const button = element("button", (own ? "self-avatar" : "avatar avatar-" + id) + " avatar-link " + extraClass);
  button.type = "button";
  button.setAttribute("aria-label", own ? "查看我的主页" : "查看" + companions[id].name + "的主页");
  if (own) setSelfAvatar(button, state?.profile?.avatar);
  button.addEventListener("click", () => openMember(id));
  return button;
}

function setStatus(id, message = "") {
  const node = byId(id);
  node.textContent = message;
  node.hidden = !message;
}

async function api(path, method = "GET", data) {
  const generation = accountGeneration;
  let response;
  try {
    response = await fetch("/api/" + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: data === undefined ? undefined : { "Content-Type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  } catch {
    throw new Error("连接暂时中断了，请稍后再试。");
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("心栖暂时无法连接，请稍后再试。");
  }
  if (generation !== accountGeneration) throw new Error("登录状态已变更，请重新操作。");
  if (!response.ok) {
    if (response.status === 401 && result.code === "login_required" && signedIn()) {
      useAccount({ account: null });
      setStatus("auth-status", "登录已过期，请重新登录。");
    }
    throw new Error(typeof result.error === "string" ? result.error : "暂时无法完成，请稍后再试。");
  }
  return result;
}

function pendingChat() {
  return [...outgoing.values()].some((request) => request.pending);
}

function refreshComposer() {
  input.disabled = !signedIn() || !state?.chatAvailable || accountBusy || clearBusy || settingsBusy;
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 112) + "px";
  sendButton.disabled = input.disabled || input.value.trim() === "" || outgoing.has(active);
  for (const button of document.querySelectorAll("[data-topic]")) button.disabled = input.disabled;
  const retry = messagesElement.querySelector("[data-retry]");
  if (retry) retry.disabled = input.disabled;
}

function renderConnection() {
  const notice = byId("service-notice");
  const message = connecting ? "正在准备聊天…"
    : connectionFailed ? "暂时无法连接心栖。"
      : state?.chatAvailable === false ? "聊天服务暂时无法使用，请稍后再试。" : "";
  notice.hidden = !message;
  byId("service-text").textContent = message;
  byId("retry-connection").hidden = connecting || (!connectionFailed && state?.chatAvailable !== false);
}

function renderSelection() {
  for (const button of document.querySelectorAll("[data-companion]")) {
    const selected = button.dataset.companion === active;
    button.parentElement.classList.toggle("companion-current", selected && screen === "chat");
    if (selected && screen === "chat") button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
  const momentsButton = byId("open-moments");
  if (screen === "moments") momentsButton.setAttribute("aria-current", "page");
  else momentsButton.removeAttribute("aria-current");
  const myProfileButton = byId("open-self-profile");
  if (screen === "member" && member === "self") myProfileButton.setAttribute("aria-current", "page");
  else myProfileButton.removeAttribute("aria-current");
}

function showScreen(next, focus = true) {
  screen = next;
  lastChatInteraction = performance.now();
  syncChatActivity();
  byId("chat-view").hidden = next !== "chat";
  byId("moments-view").hidden = next !== "moments";
  byId("member-view").hidden = next !== "member";
  renderSelection();
  if (next === "moments") {
    renderMoments();
    if (focus) {
      byId("moments-title").focus();
      revealMomentInteraction();
    }
    scheduleMomentSync(0);
  } else if (next === "member") {
    renderMember();
    if (focus) byId("member-title").focus();
  }
}

function applyRoute(focus = true) {
  if (!signedIn()) return;
  const route = location.hash;
  if (route === "#moments") {
    showScreen("moments", focus);
  } else if (route === "#me" || /^#companion\/(lin|yu|qing|xing)$/.test(route)) {
    member = route === "#me" ? "self" : route.split("/")[1];
    showScreen("member", focus);
  } else {
    const id = /^#chat\/(lin|yu|qing|xing)$/.exec(route)?.[1] || "lin";
    showChat(id);
  }
}

function navigate(route, focus = true) {
  if (!signedIn()) return;
  if (location.hash !== route) history.pushState(null, "", route);
  applyRoute(focus);
}

function openMember(id) {
  if (companionsDialog.open) companionsDialog.close();
  if (screen !== "member") memberReturn = location.hash || "#chat/" + active;
  navigate(id === "self" ? "#me" : "#companion/" + id);
}

function chooseCompanion(id, focus = false) {
  navigate("#chat/" + id, false);
  if (focus && !input.disabled) input.focus();
}

function showChat(id) {
  if (active !== id) {
    drafts.set(active, input.value);
    active = id;
    input.value = drafts.get(active) || "";
  }
  showScreen("chat", false);
  renderConversation(Boolean(state?.conversations?.[active]?.length || outgoing.has(active) || chatNotices.has(active)));
  refreshComposer();
  if (companionsDialog.open) companionsDialog.close();
}

function buildCompanionList(container) {
  for (const [id, companion] of Object.entries(companions)) {
    const row = element("div", "companion");
    const button = element("button", "companion-select");
    button.type = "button";
    button.dataset.companion = id;
    const label = element("span", "companion-text");
    label.append(element("span", "companion-name", companion.name), element("span", "companion-role", companion.role));
    button.append(label);
    button.addEventListener("click", () => chooseCompanion(id));
    row.append(avatarButton(id), button);
    container.append(row);
  }
}

function makeMessage(id, message) {
  const isUser = message.from === "user";
  const row = element("div", isUser ? "message message-user" : "message");
  const avatar = avatarButton(isUser ? "self" : id, "message-avatar");
  if (!isUser) row.append(avatar);
  const content = element("div", "message-content");
  const header = element("div", "message-header");
  header.append(element("span", "message-author", isUser ? "你" : companions[id].name));
  if (message.at) {
    const date = new Date(message.at);
    const clock = element("time", "", timeFormat.format(date));
    clock.dateTime = date.toISOString();
    header.append(clock);
  }
  content.append(header, element("p", "bubble", message.text));
  row.append(content);
  if (isUser) row.append(avatar);
  return row;
}

function makeFailure(id, request) {
  const row = element("div", "message-failure");
  const error = element("p", "", request.error);
  error.setAttribute("role", "status");
  const retry = element("button", "button quiet small-button", "重试发送");
  retry.type = "button";
  retry.dataset.retry = "";
  retry.disabled = input.disabled;
  retry.addEventListener("click", () => deliverMessage(id, request));
  const edit = element("button", "button quiet small-button", "编辑消息");
  edit.type = "button";
  edit.addEventListener("click", () => {
    outgoing.delete(id);
    input.value = [request.text, input.value].filter(Boolean).join("\n").slice(0, input.maxLength);
    renderConversation(true);
    refreshComposer();
    input.focus();
  });
  row.append(error, retry, edit);
  return row;
}

function calendarDay(timestamp) {
  const date = new Date(timestamp);
  return date.toDateString() === new Date().toDateString() ? "今天" : dayFormat.format(date);
}

function renderConversation(toLatest = false) {
  const companion = companions[active];
  byId("chat-name").textContent = companion.name;
  byId("chat-role").textContent = companion.role + " · AI 伴侣";
  setAvatar(byId("header-avatar"), active);
  byId("header-avatar").setAttribute("aria-label", "查看" + companion.name + "的主页");
  input.placeholder = "和" + companion.name + "说点什么…";
  renderSelection();

  const conversation = state?.conversations?.[active] || [];
  const request = outgoing.get(active);
  const divider = byId("conversation-divider");
  const privateReplies = chatNotices.get(active) || [];
  const timeline = [...conversation, ...privateReplies].sort((first, second) => first.at - second.at);
  const hasMessages = timeline.length > 0 || Boolean(request);
  divider.hidden = timeline.length === 0;
  byId("welcome-title").textContent = companion.welcome;
  byId("welcome-subtitle").textContent = companion.subtitle;
  document.querySelector(".welcome").hidden = hasMessages;

  const rows = document.createDocumentFragment();
  if (signedIn() && !hasMessages) {
    rows.append(makeMessage(active, { from: "companion", text: companion.greeting }));
  }
  let previousDay = timeline.length ? calendarDay(timeline[0].at) : "";
  byId("conversation-date").textContent = previousDay;
  for (const message of timeline) {
    const day = calendarDay(message.at);
    if (day !== previousDay) {
      const dayDivider = element("div", "day-divider message-date");
      dayDivider.append(element("span", "", day));
      rows.append(dayDivider);
    }
    if (message.private) {
      const notice = element("div", "private-reply");
      notice.setAttribute("role", "status");
      notice.append(element("strong", "", "仅你可见"), element("p", "", message.text));
      rows.append(notice);
    } else {
      rows.append(makeMessage(active, message));
    }
    previousDay = day;
  }
  if (request?.pending) {
    const indicator = makeMessage(active, { from: "companion", text: "正在阅读…" });
    indicator.classList.add("typing");
    rows.append(indicator);
  } else if (request?.error) {
    rows.append(makeFailure(active, request));
  }
  messagesElement.replaceChildren(rows);
  scrollArea.scrollTop = toLatest ? scrollArea.scrollHeight : 0;
}

function applySettings() {
  const settings = state?.settings;
  document.body.dataset.textSize = settings?.textSize || "standard";
  byId("text-size").value = settings?.textSize || "standard";
  byId("enter-to-send").checked = settings?.enterToSend !== false;
  byId("composer-hint").textContent = settings?.enterToSend === false ? "Enter 换行 · 点击发送" : "Enter 发送 · Shift + Enter 换行";
  refreshComposer();
}

function renderAccount() {
  const alias = state?.account?.alias;
  const registering = accountMode === "register";
  byId("top-actions").hidden = !alias;
  byId("workspace").hidden = !alias;
  byId("auth-gate").hidden = Boolean(alias);
  byId("auth-loading").hidden = !connecting || Boolean(alias);
  byId("account-label").textContent = "账户";
  byId("auth-title").textContent = registering ? "创建心栖账号" : "登录心栖";
  byId("account-name").textContent = alias || "";
  byId("login-form").hidden = connecting || Boolean(alias);
  byId("account-form-note").textContent = registering
    ? "用邮箱或手机号创建账号，联系方式仅用于登录。"
    : "登录后，就可以和伴侣聊天、分享朋友圈。";
  const identifierLabel = registering ? "邮箱或手机号" : "邮箱、手机号或账号";
  byId("account-identifier-label").textContent = identifierLabel;
  byId("account-alias").placeholder = `请输入${identifierLabel}`;
  byId("account-submit").textContent = registering ? "创建账号" : "登录";
  byId("account-toggle").textContent = registering ? "已有账号？去登录" : "没有账号？创建账号";
  byId("account-password").autocomplete = registering ? "new-password" : "current-password";
}

function renderSelfProfile() {
  const profile = state?.profile;
  byId("self-name").textContent = profile?.nickname || "我";
  setSelfAvatar(byId("self-avatar"), profile?.avatar);
  setSelfAvatar(byId("mobile-self-avatar"), profile?.avatar);
  setSelfAvatar(byId("chat-self-avatar"), profile?.avatar);
}

function renderCompanionProfile() {
  const companion = companions[memoryCharacter];
  const memories = state?.memories?.[memoryCharacter] || [];
  byId("profile-name").textContent = companion.name;
  byId("profile-role").textContent = companion.role;
  byId("profile-description").textContent = companion.description;
  setAvatar(byId("profile-avatar"), memoryCharacter);
  setStatus("memory-empty", memories.length ? "" : "目前没有记住的小事。你可以在聊天时分享爱好、习惯或约定。");
  const items = memories.map((memory) => {
    const row = element("li", "memory-row");
    const remove = element("button", "button quiet small-button", "移除");
    const label = Number.isFinite(memory.at) ? `保存于 ${momentDate.format(memory.at)}` : "已保存的记忆";
    remove.type = "button";
    remove.setAttribute("aria-label", "移除记忆，" + label);
    remove.addEventListener("click", async () => {
      if (memoryBusy || accountBusy || clearBusy || settingsBusy) return;
      const id = memoryCharacter;
      memoryBusy = true;
      remove.disabled = true;
      setStatus("memory-status");
      try {
        const updated = await api("memories", "DELETE", { characterId: id, memoryId: memory.id });
        if (!signedIn()) return;
        state.memories[id] = updated.memories[id];
        if (profileDialog.open) {
          renderCompanionProfile();
          byId("manage-memory").focus();
        }
      } catch (error) {
        setStatus("memory-status", error.message);
        remove.disabled = false;
      } finally {
        memoryBusy = false;
      }
    });
    row.append(element("span", "", label), remove);
    return row;
  });
  byId("memory-list").replaceChildren(...items);
}

function ownMoments() {
  return (state?.moments?.posts || []).map((post) => ({ ...post, own: true }));
}

function renderMomentCards(container, posts, focus) {
  const activeControl = document.activeElement;
  const activeCard = container.contains(activeControl) ? activeControl.closest(".moment") : null;
  const selector = activeCard && [".moment-like", ".moment-comment", ".comment-form textarea", ".comment-form button", ".moment-heading h2", ".moment-heading h3", ".moment-heading .avatar-link"]
    .find((candidate) => activeControl.matches(candidate));
  const restore = focus || (selector && { id: activeCard.dataset.postId, control: selector });
  const selection = !focus && selector === ".comment-form textarea"
    ? [activeControl.selectionStart, activeControl.selectionEnd, activeControl.selectionDirection] : null;
  container.replaceChildren(...posts.map(makeMoment));
  if (restore) {
    const control = [...container.children].find((card) => card.dataset.postId === restore.id)?.querySelector(restore.control);
    control?.focus({ preventScroll: !focus });
    if (selection) control?.setSelectionRange(...selection);
  }
}

function renderMoments(focus) {
  renderMomentCards(byId("moments-feed"), [...ownMoments(), ...moments], focus);
  refreshMomentComposer();
}

function renderMember(focus) {
  const isSelf = member === "self";
  const profile = state?.profile;
  const person = companions[member];
  const displayName = isSelf ? profile?.nickname || state?.account?.alias || "我" : person.name;
  byId("member-title").textContent = isSelf ? "我的主页" : person.name + "的主页";
  byId("member-name").textContent = displayName;
  byId("member-detail").textContent = isSelf ? profile?.region || "未设置地区" : person.role + " · AI 伴侣";
  const portrait = isSelf ? element("span", "self-avatar member-portrait") : element("span", "avatar avatar-" + member + " member-portrait");
  portrait.setAttribute("aria-hidden", "true");
  if (isSelf) setSelfAvatar(portrait, profile?.avatar);
  byId("member-avatar").replaceChildren(portrait);
  setStatus("member-description", isSelf ? "" : person.description);
  const tags = isSelf ? profile?.tags || [] : [];
  byId("member-tags").replaceChildren(...tags.map((tag) => element("span", "member-tag", tag)));
  byId("member-tags").hidden = tags.length === 0;
  byId("member-chat").hidden = isSelf;
  byId("member-memories").hidden = isSelf;
  byId("edit-self-profile").hidden = !isSelf;
  byId("member-publish").hidden = !isSelf;
  const posts = isSelf ? ownMoments() : moments.filter((moment) => moment.character === member);
  const feed = byId("member-moments");
  renderMomentCards(feed, posts, focus);
  if (!posts.length) feed.append(element("p", "empty-feed", "还没有发布朋友圈。"));
}

function refreshSocialView(focus) {
  if (!signedIn()) return;
  if (screen === "moments") renderMoments(focus);
  if (screen === "member") renderMember(focus);
}

function applySocial(result) {
  const previouslyUnread = unreadMomentCursor();
  const previous = state.moments;
  state.moments = result.moments;
  state.likedMoments = result.likedMoments;
  socialRevision += 1;
  const unread = unreadMomentCursor();
  if (unread > previouslyUnread) byId("moment-announcement").textContent = "朋友圈有新的互动。";
  else if (!unread) byId("moment-announcement").textContent = "";
  renderMomentBadge();
  updateMomentDeadline();
  scheduleMomentSync();
  return unread !== previouslyUnread || ["posts", "aiComments", "likes"].some((key) =>
    JSON.stringify(previous?.[key]) !== JSON.stringify(state.moments?.[key]));
}

function unreadMomentCursor() {
  const cursor = state?.moments?.unreadThrough;
  return signedIn() && Number.isSafeInteger(cursor) && cursor > 0 ? cursor : 0;
}

function renderMomentBadge() {
  const unread = Boolean(unreadMomentCursor());
  for (const id of ["open-moments", "open-mobile-moments"]) {
    const button = byId(id);
    button.querySelector(".moment-unread-dot").hidden = !unread;
    button.setAttribute("aria-label", unread ? "朋友圈，有新的互动" : "朋友圈");
  }
  byId("moment-new-interaction").hidden = !unread;
}

function revealMomentInteraction() {
  const through = unreadMomentCursor();
  if (!through || document.hidden || screen !== "moments") return;
  const feed = byId("moments-feed");
  const card = [...feed.children].find((item) => Number(item.dataset.reactionNotice) === through)
    || feed.querySelector("[data-reaction-notice]");
  card?.querySelector(".moment-heading h2")?.focus({ preventScroll: true });
  card?.scrollIntoView({ block: "nearest" });
  pendingMomentRead = Math.max(through, pendingMomentRead);
  scheduleMomentSync(0);
}

function updateMomentDeadline() {
  const { nextReactionAt, serverNow } = state?.moments || {};
  momentDeadline = Number.isFinite(nextReactionAt) && Number.isFinite(serverNow)
    ? performance.now() + nextReactionAt - serverNow : null;
}

function scheduleMomentSync(delay) {
  clearTimeout(momentSyncTimer);
  momentSyncTimer = null;
  if (!signedIn() || document.hidden || momentSync) return;
  const remaining = momentDeadline === null ? Infinity : momentDeadline - performance.now();
  const defaultDelay = pendingMomentRead ? 250 : remaining > 0 ? Math.min(20_000, Math.max(250, remaining)) : 6_000;
  momentSyncTimer = setTimeout(syncMoments, delay ?? defaultDelay);
}

async function syncMoments() {
  if (!signedIn() || document.hidden || momentSync) return;
  if (momentsBusy || accountBusy || connecting) {
    scheduleMomentSync(2_500);
    return;
  }
  const request = { revision: socialRevision, through: pendingMomentRead };
  momentSync = request;
  let retry = undefined;
  try {
    const result = request.through
      ? await api("moments/read", "POST", { through: request.through })
      : await api("moments/updates", "POST", {});
    if (momentSync !== request || !signedIn()) return;
    if (request.through && pendingMomentRead <= request.through) pendingMomentRead = 0;
    if (!momentsBusy && request.revision === socialRevision && applySocial(result)) refreshSocialView();
  } catch {
    retry = 12_000;
  } finally {
    if (momentSync === request) {
      momentSync = null;
      scheduleMomentSync(retry);
    }
  }
}

function makeMoment(post) {
  const person = companions[post.character];
  const article = element("article", "moment");
  article.dataset.postId = post.id;
  const header = element("header", "moment-heading");
  const title = element("div");
  const heading = element(screen === "member" ? "h3" : "h2", "", post.own ? state.profile?.nickname || state.account.alias : person.name);
  heading.tabIndex = -1;
  title.append(heading);
  if (post.own) {
    const date = new Date(post.at);
    const clock = element("time", "", momentDate.format(date));
    clock.dateTime = date.toISOString();
    title.append(clock);
  } else title.append(element("span", "", post.label));
  header.append(avatarButton(post.own ? "self" : post.character), title);
  if (post.reactionNotice) {
    article.dataset.reactionNotice = String(post.reactionNotice);
    const dot = element("span", "moment-unread-dot");
    dot.setAttribute("aria-hidden", "true");
    header.append(dot, element("span", "sr-only", "有新的互动"));
  }
  article.append(header);
  if (post.text) article.append(element("p", "moment-text", post.text));
  if (post.photo || /^\/api\/moments\/image\/[\w-]+$/.test(post.imageUrl || "")) {
    const photo = element("img", "moment-photo" + (post.own ? " moment-photo-upload" : ""));
    photo.src = post.photo ? "assets/evening.webp" : post.imageUrl;
    photo.alt = post.photo ? "映着晚霞的山间小屋" : "这条朋友圈的图片";
    photo.loading = "lazy";
    article.append(photo);
  }
  const actions = element("div", "moment-actions");
  const liked = post.own ? post.liked : (state.likedMoments || []).includes(post.id);
  const like = element("button", "button quiet moment-like");
  like.type = "button";
  like.setAttribute("aria-pressed", String(Boolean(liked)));
  like.append(icon("heart"), element("span", "", liked ? "已点赞" : "点赞"));
  like.disabled = momentsBusy || accountBusy;
  like.addEventListener("click", async () => {
    if (momentsBusy || accountBusy || !signedIn()) return;
    momentsBusy = true;
    like.disabled = true;
    commentNotice = null;
    refreshMomentComposer();
    try {
      applySocial(await api("moments/like", "POST", { momentId: post.id, liked: !liked }));
    } catch (error) {
      commentNotice = { id: post.id, text: error.message };
    } finally {
      momentsBusy = false;
      refreshSocialView({ id: post.id, control: ".moment-like" });
    }
  });
  const comment = element("button", "button quiet moment-comment", "评论");
  comment.type = "button";
  comment.append(icon("chat"));
  comment.setAttribute("aria-expanded", String(openComment === post.id));
  comment.disabled = momentsBusy || accountBusy;
  comment.addEventListener("click", () => {
    openComment = openComment === post.id ? null : post.id;
    refreshSocialView({ id: post.id, control: openComment ? ".comment-form textarea" : ".moment-comment" });
  });
  actions.append(like, comment);
  article.append(actions);
  if (post.own && post.aiLiked && Object.hasOwn(companions, post.characterId)) {
    const aiLike = element("div", "ai-like", companions[post.characterId].name + " 点了赞");
    aiLike.prepend(icon("heart"));
    article.append(aiLike);
  }
  const comments = post.own ? post.comments : state.moments?.aiComments?.[post.id];
  if (comments?.length) {
    const list = element("ul", "moment-comments");
    list.setAttribute("aria-label", "评论");
    for (const item of comments) {
      const row = element("li");
      const author = item.characterId ? companions[item.characterId]?.name || "AI 伴侣" : state.profile?.nickname || state.account.alias;
      row.append(element("strong", "", author + "："), element("span", "", item.text));
      list.append(row);
    }
    article.append(list);
  }
  if (openComment === post.id) article.append(makeCommentForm(post));
  if (commentNotice?.id === post.id) {
    const note = element("div", commentNotice.private ? "private-reply" : "form-status");
    note.setAttribute("role", "status");
    if (commentNotice.private) note.append(element("strong", "", "仅你可见"));
    note.append(element("p", "", commentNotice.text));
    article.append(note);
  }
  return article;
}

function makeCommentForm(post) {
  const form = element("form", "comment-form");
  const textarea = element("textarea");
  textarea.setAttribute("aria-label", "写评论");
  textarea.placeholder = "写一条评论…";
  textarea.maxLength = 1000;
  textarea.rows = 2;
  textarea.value = commentDrafts.get(post.id)?.text || "";
  const send = element("button", "button primary", "发送评论");
  send.type = "submit";
  send.disabled = momentsBusy || accountBusy || !textarea.value.trim();
  textarea.addEventListener("input", () => {
    commentDrafts.set(post.id, { text: textarea.value });
    send.disabled = momentsBusy || accountBusy || !textarea.value.trim();
  });
  form.append(textarea, send);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = textarea.value.trim();
    if (!message || momentsBusy || accountBusy || !signedIn()) return;
    const id = commentDrafts.get(post.id)?.requestId || requestId();
    commentDrafts.set(post.id, { text: message, requestId: id });
    momentsBusy = true;
    textarea.disabled = true;
    send.disabled = true;
    send.textContent = "正在发送…";
    commentNotice = null;
    refreshMomentComposer();
    try {
      const result = await api("moments/comment", "POST", { momentId: post.id, message, requestId: id });
      commentDrafts.delete(post.id);
      if (result.outcome === "normal") applySocial(result);
      else commentNotice = { id: post.id, text: result.reply, private: true };
    } catch (error) {
      if (signedIn()) commentNotice = { id: post.id, text: error.message };
    } finally {
      momentsBusy = false;
      refreshSocialView({ id: post.id, control: ".comment-form textarea" });
    }
  });
  return form;
}

async function loadState() {
  if (connecting) return;
  const revision = socialRevision;
  connecting = true;
  renderAccount();
  renderConnection();
  setStatus("auth-status");
  try {
    const updated = await api("state");
    connectionFailed = false;
    if (signedIn() && updated.account?.alias === state.account.alias) {
      state = { ...updated, moments: state.moments, likedMoments: state.likedMoments };
      if (revision === socialRevision) applySocial(updated);
      applySettings();
      refreshSocialView();
    } else useAccount(updated);
  } catch {
    connectionFailed = true;
    setStatus("auth-status", "暂时无法连接心栖。请稍后再试。");
  } finally {
    connecting = false;
    renderAccount();
    renderConnection();
  }
}

function requestId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function activityPing(action, { character, tab }) {
  const send = () => fetch("/api/activity/chat", {
    method: "POST", credentials: "same-origin", keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, character, tab }), signal: AbortSignal.timeout(2400),
  });
  presenceQueue = presenceQueue.then(send).catch(() => {});
  return presenceQueue;
}

function stopChatActivity() {
  if (!presence) return presenceQueue;
  const previous = presence;
  presence = null;
  return activityPing("stop", previous);
}

function syncChatActivity() {
  const now = performance.now();
  const enabled = signedIn() && !accountBusy && screen === "chat" && !document.hidden && document.hasFocus()
    && now - lastChatInteraction < 60_000;
  if (presence && (!enabled || presence.character !== active)) stopChatActivity();
  if (!enabled) return;
  if (!presence) {
    presence = { character: active, tab: requestId(), sentAt: now };
    activityPing("start", presence);
  } else if (now - presence.sentAt >= 10_000) {
    presence.sentAt = now;
    activityPing("pulse", presence);
  }
}

function registerChatInteraction() {
  lastChatInteraction = performance.now();
  syncChatActivity();
}

async function deliverMessage(id, request) {
  if (request.pending || !signedIn() || !state?.chatAvailable || accountBusy || clearBusy || settingsBusy) return;
  const wasRetry = Boolean(request.error);
  request.pending = true;
  request.error = "";
  if (id === active) {
    renderConversation(true);
    refreshComposer();
    if (wasRetry && !input.disabled) input.focus();
  }
  try {
    const result = await api("chat", "POST", { characterId: id, message: request.text, requestId: request.id });
    if (!signedIn()) return;
    if (result.outcome === "normal") {
      state.conversations[id] = result.conversation;
      state.memories[id] = result.memories;
    } else {
      const replies = (chatNotices.get(id) || []).slice(-9);
      replies.push({ at: Date.now(), text: result.reply, private: true });
      chatNotices.set(id, replies);
    }
    outgoing.delete(id);
  } catch (error) {
    if (signedIn()) request.error = error.message;
  } finally {
    request.pending = false;
    if (id === active) {
      renderConversation(true);
      refreshComposer();
      if (profileDialog.open) renderCompanionProfile();
    }
  }
}

composer.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || outgoing.has(active) || input.disabled) return;
  const request = { id: requestId(), text, at: Date.now() };
  outgoing.set(active, request);
  input.value = "";
  drafts.delete(active);
  deliverMessage(active, request);
});

const momentText = byId("moment-text");
const photoField = byId("moment-image");
const photoCanvas = byId("moment-preview-image");

function refreshMomentComposer() {
  const disabled = !signedIn() || accountBusy || momentsBusy || photoLoading;
  momentText.disabled = disabled;
  byId("pick-photo").disabled = disabled;
  byId("remove-photo").disabled = disabled;
  byId("publish-moment").disabled = disabled || (!momentText.value.trim() && !momentImage);
}

function clearPhoto() {
  momentImage = null;
  photoField.value = "";
  photoCanvas.width = 0;
  photoCanvas.height = 0;
  byId("moment-preview").hidden = true;
}

function publishPrivateReply(message = "") {
  byId("publish-private").hidden = !message;
  byId("publish-private-text").textContent = message;
}

async function preparePhoto(file) {
  if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error("请选择小于 12 MB 的 JPG 或 PNG 图片。");
  }
  const bitmap = await createImageBitmap(file);
  try {
    let scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
    const context = photoCanvas.getContext("2d", { alpha: false });
    for (let step = 0; step < 6; step += 1) {
      photoCanvas.width = Math.max(1, Math.round(bitmap.width * scale));
      photoCanvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = "white";
      context.fillRect(0, 0, photoCanvas.width, photoCanvas.height);
      context.drawImage(bitmap, 0, 0, photoCanvas.width, photoCanvas.height);
      const image = photoCanvas.toDataURL("image/jpeg", 0.79);
      if (image.startsWith("data:image/jpeg;base64,") && (image.length - 23) * 0.75 <= 349 * 1024) return image;
      scale *= 0.77;
    }
    throw new Error("图片仍然太大，请换一张再试。");
  } finally {
    bitmap.close();
  }
}

byId("pick-photo").addEventListener("click", () => photoField.click());
byId("remove-photo").addEventListener("click", () => {
  clearPhoto();
  refreshMomentComposer();
  byId("pick-photo").focus();
});
photoField.addEventListener("change", async () => {
  const file = photoField.files[0];
  if (!file || !signedIn()) return;
  photoLoading = true;
  refreshMomentComposer();
  setStatus("publish-status");
  publishPrivateReply();
  try {
    const optimized = await preparePhoto(file);
    if (!signedIn()) clearPhoto();
    else {
      momentImage = optimized;
      byId("moment-preview").hidden = false;
    }
  } catch (error) {
    clearPhoto();
    const message = error instanceof DOMException ? "无法打开这张图片，请换一张再试。" : error.message;
    setStatus("publish-status", message);
  } finally {
    photoLoading = false;
    refreshMomentComposer();
  }
});
momentText.addEventListener("input", refreshMomentComposer);

byId("moment-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = momentText.value.trim();
  const image = momentImage;
  if (!signedIn() || momentsBusy || photoLoading || accountBusy || (!text && !image)) return;
  if (!publishRequest || publishRequest.text !== text || publishRequest.image !== image) {
    publishRequest = { text, image, requestId: requestId() };
  }
  momentsBusy = true;
  refreshMomentComposer();
  publishPrivateReply();
  setStatus("publish-status", "正在发布…");
  try {
    const result = await api("moments", "POST", publishRequest);
    publishRequest = null;
    momentText.value = "";
    clearPhoto();
    if (result.outcome === "normal") {
      applySocial(result);
      setStatus("publish-status", "已发布。");
    } else {
      setStatus("publish-status");
      publishPrivateReply(result.reply);
    }
  } catch (error) {
    if (signedIn()) setStatus("publish-status", error.message);
  } finally {
    momentsBusy = false;
    refreshMomentComposer();
    refreshSocialView();
  }
});

input.addEventListener("input", refreshComposer);
input.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229 || state?.settings?.enterToSend === false) return;
  event.preventDefault();
  if (!sendButton.disabled) composer.requestSubmit();
});

for (const topic of document.querySelectorAll("[data-topic]")) {
  topic.addEventListener("click", () => {
    const separator = input.value.trim() ? "\n" : "";
    input.value = (input.value + separator + topic.dataset.topic).slice(0, input.maxLength);
    refreshComposer();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
}

for (const dialog of document.querySelectorAll("dialog")) {
  dialog.querySelector(".close-dialog").addEventListener("click", () => dialog.close());
}

function openCompanions() {
  if (!signedIn()) return;
  companionsDialog.showModal();
  companionsDialog.querySelector('[data-companion="' + active + '"]').focus();
}
byId("open-companions").addEventListener("click", openCompanions);
byId("moments-contacts").addEventListener("click", openCompanions);
mobileLayout.addEventListener("change", (event) => {
  if (!event.matches && companionsDialog.open) {
    companionsDialog.close();
    byId("desktop-companions").querySelector('[data-companion="' + active + '"]').focus();
  }
});

function openSettings() {
  if (!signedIn()) return;
  setStatus("settings-status");
  settingsDialog.showModal();
}
byId("open-settings").addEventListener("click", openSettings);
const settingInputs = [
  ["text-size", "textSize", "value"],
  ["enter-to-send", "enterToSend", "checked"],
];
for (const [id, field, property] of settingInputs) {
  byId(id).addEventListener("change", async (event) => {
    if (!signedIn() || settingsBusy || accountBusy || clearBusy || memoryBusy) {
      applySettings();
      setStatus("settings-status", "暂时无法保存设置，请稍后再试。");
      return;
    }
    setStatus("settings-status");
    settingsBusy = true;
    refreshComposer();
    for (const [controlId] of settingInputs) byId(controlId).disabled = true;
    try {
      const updated = await api("settings", "PATCH", { [field]: event.target[property] });
      if (!signedIn()) return;
      state.settings = updated.settings;
    } catch (error) {
      setStatus("settings-status", error.message);
    } finally {
      settingsBusy = false;
      for (const [controlId] of settingInputs) byId(controlId).disabled = false;
      applySettings();
    }
  });
}

byId("open-account").addEventListener("click", () => {
  if (!signedIn()) return;
  setStatus("account-status");
  accountDialog.showModal();
});
byId("account-toggle").addEventListener("click", () => {
  accountMode = accountMode === "login" ? "register" : "login";
  setStatus("auth-status");
  renderAccount();
  byId("account-password").value = "";
  byId("account-alias").focus();
});

function useAccount(next) {
  if (next?.admin === true) {
    location.replace("/admin");
    return;
  }
  accountGeneration += 1;
  state = next;
  socialRevision += 1;
  momentSync = null;
  pendingMomentRead = 0;
  byId("moment-announcement").textContent = "";
  renderMomentBadge();
  updateMomentDeadline();
  scheduleMomentSync(0);
  drafts.clear();
  outgoing.clear();
  chatNotices.clear();
  commentDrafts.clear();
  commentNotice = null;
  input.value = "";
  momentText.value = "";
  openComment = null;
  publishRequest = null;
  clearPhoto();
  setStatus("publish-status");
  publishPrivateReply();
  if (!signedIn()) {
    accountMode = "login";
    for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
    byId("messages").replaceChildren();
    byId("moments-feed").replaceChildren();
    byId("member-moments").replaceChildren();
  }
  byId("login-form").reset();
  renderAccount();
  renderSelfProfile();
  applySettings();
  renderConnection();
  refreshMomentComposer();
  if (signedIn()) applyRoute(false);
  else stopChatActivity();
}

async function changeAccount(action, payload) {
  if (accountBusy || connecting) return;
  const status = action === "logout" ? "account-status" : "auth-status";
  if (pendingChat() || settingsBusy || clearBusy || momentsBusy || profileBusy || memoryBusy || photoLoading) {
    setStatus(status, "请稍等，当前操作完成后再试。");
    return;
  }
  setStatus(status);
  accountBusy = true;
  const controls = action === "logout" ? [byId("logout")] : byId("login-form").querySelectorAll("input,button");
  for (const control of controls) control.disabled = true;
  refreshComposer();
  refreshMomentComposer();
  try {
    if (action === "logout") await stopChatActivity();
    const next = await api(action, "POST", payload);
    connectionFailed = false;
    useAccount(next);
    if (!signedIn()) byId("account-alias").focus();
  } catch (error) {
    setStatus(status, error.message);
  } finally {
    accountBusy = false;
    for (const control of controls) control.disabled = false;
    refreshComposer();
    refreshMomentComposer();
    refreshSocialView();
    syncChatActivity();
  }
}
byId("login-form").addEventListener("submit", (event) => {
  event.preventDefault();
  changeAccount(accountMode, {
    identifier: byId("account-alias").value.trim(),
    password: byId("account-password").value,
  });
});
byId("logout").addEventListener("click", () => changeAccount("logout"));

byId("member-memories").addEventListener("click", () => {
  if (!signedIn() || member === "self") return;
  memoryCharacter = member;
  setStatus("memory-status");
  renderCompanionProfile();
  profileDialog.showModal();
});

for (const [id, avatar] of Object.entries(avatars)) {
  const label = element("label", "avatar-option");
  const control = element("input", "sr-only");
  control.type = "radio";
  control.name = "avatar";
  control.value = id;
  const art = element("span", "self-avatar avatar-" + id, avatar.symbol);
  art.setAttribute("aria-hidden", "true");
  label.append(control, art, element("span", "sr-only", avatar.name));
  byId("avatar-options").append(label);
}

function editSelfProfile() {
  if (!signedIn()) return;
  const profile = state?.profile;
  setStatus("self-profile-status");
  byId("nickname").value = profile?.nickname || "";
  byId("region").value = profile?.region || "";
  byId("profile-tags").value = (profile?.tags || []).join("、");
  const id = Object.hasOwn(avatars, profile?.avatar) ? profile.avatar : "moon";
  selfProfileDialog.querySelector('[name="avatar"][value="' + id + '"]').checked = true;
  selfProfileDialog.showModal();
}
byId("edit-self-profile").addEventListener("click", editSelfProfile);
for (const id of ["open-self-profile", "open-mobile-profile", "open-chat-self-profile"]) {
  byId(id).addEventListener("click", () => openMember("self"));
}
byId("header-avatar").addEventListener("click", () => openMember(active));
byId("self-profile-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  setStatus("self-profile-status");
  if (!signedIn() || accountBusy || profileBusy) {
    setStatus("self-profile-status", "暂时无法保存资料，请稍后再试。");
    return;
  }
  const tags = [...new Set(byId("profile-tags").value.split(/[、,，]/u).map((tag) => tag.trim()).filter(Boolean))];
  if (tags.length > 5 || tags.some((tag) => [...tag].length > 10)) {
    setStatus("self-profile-status", "最多可填写 5 个兴趣标签，每个最多 10 个字。");
    return;
  }
  const saveButton = byId("save-profile");
  profileBusy = true;
  saveButton.disabled = true;
  try {
    const updated = await api("profile", "PATCH", {
      nickname: byId("nickname").value.trim(),
      region: byId("region").value,
      tags,
      avatar: selfProfileDialog.querySelector('[name="avatar"]:checked').value,
    });
    if (!signedIn()) return;
    state.profile = updated.profile;
    renderSelfProfile();
    if (screen === "member") renderMember();
    selfProfileDialog.close();
  } catch (error) {
    setStatus("self-profile-status", error.message);
  } finally {
    profileBusy = false;
    saveButton.disabled = false;
  }
});

function confirmClear(character) {
  clearScope = character;
  byId("clear-title").textContent = character ? "清除这段聊天" : "清除全部聊天";
  byId("clear-description").textContent = character
    ? "将清除与" + companions[character].name + "的聊天和记忆。清除后无法找回。"
    : "将清除与所有伴侣的聊天和记忆。清除后无法找回。";
  setStatus("clear-status");
  clearDialog.showModal();
}
byId("clear-chat").addEventListener("click", () => confirmClear(memoryCharacter));
byId("clear-all").addEventListener("click", () => confirmClear(null));
byId("cancel-clear").addEventListener("click", () => clearDialog.close());
byId("confirm-clear").addEventListener("click", async (event) => {
  if (clearBusy) return;
  if (!signedIn() || accountBusy || memoryBusy || settingsBusy || (clearScope ? outgoing.get(clearScope)?.pending : pendingChat())) {
    setStatus("clear-status", state ? "请等聊天回复后再清除记录。" : "暂时无法连接心栖，请稍后再试。");
    return;
  }
  const scope = clearScope;
  const button = event.currentTarget;
  clearBusy = true;
  refreshComposer();
  button.disabled = true;
  setStatus("clear-status");
  try {
    const updated = await api("conversations", "DELETE", scope ? { characterId: scope } : {});
    if (!signedIn()) return;
    for (const id of scope ? [scope] : Object.keys(companions)) {
      state.conversations[id] = updated.conversations[id];
      state.memories[id] = updated.memories[id];
      outgoing.delete(id);
      drafts.delete(id);
      chatNotices.delete(id);
    }
    if (!scope || active === scope) input.value = "";
    renderConversation();
    refreshComposer();
    if (profileDialog.open) renderCompanionProfile();
    clearDialog.close();
  } catch (error) {
    setStatus("clear-status", error.message);
  } finally {
    clearBusy = false;
    button.disabled = false;
    refreshComposer();
  }
});

function openMoments() {
  navigate("#moments");
}
byId("open-moments").addEventListener("click", openMoments);
byId("open-mobile-moments").addEventListener("click", openMoments);
byId("moment-new-interaction").addEventListener("click", revealMomentInteraction);
byId("back-to-chat").addEventListener("click", () => chooseCompanion(active, true));
byId("back-from-member").addEventListener("click", () => navigate(memberReturn));
byId("member-chat").addEventListener("click", () => chooseCompanion(member, true));
byId("member-publish").addEventListener("click", () => {
  openMoments();
  if (!momentText.disabled) momentText.focus();
});
window.addEventListener("popstate", () => applyRoute());
window.addEventListener("hashchange", () => applyRoute());
window.addEventListener("focus", () => { scheduleMomentSync(0); registerChatInteraction(); });
window.addEventListener("blur", syncChatActivity);
window.addEventListener("pagehide", stopChatActivity);
document.addEventListener("visibilitychange", () => { scheduleMomentSync(0); syncChatActivity(); });
byId("chat-view").addEventListener("pointerdown", registerChatInteraction);
byId("chat-view").addEventListener("keydown", registerChatInteraction);
byId("chat-scroll").addEventListener("wheel", registerChatInteraction, { passive: true });
setInterval(syncChatActivity, 5_000);
byId("retry-connection").addEventListener("click", loadState);
buildCompanionList(byId("desktop-companions"));
buildCompanionList(byId("mobile-companions"));
renderConversation();
loadState();
