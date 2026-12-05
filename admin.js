"use strict";

const byId = (id) => document.getElementById(id);
const views = {
  monitoring: ["数据监控", "查看用户活跃、角色使用和 AI 回复表现。"],
  workflow: ["AI 工作流", "查看消息如何分流，调试提示词和风险规则。"],
  conversations: ["聊天记录", "查看已保存的用户消息和 AI 回复。"],
  memories: ["长期记忆", "按账号和角色查看已经保存的记忆。"],
  activity: ["聊天时长", "查看每位用户和不同角色的聊天活跃时间。"],
};
const panels = { conversations: "conversation", memories: "memory", "memory-library": "memory-library", activity: "activity" };
const emptyRecords = {
  conversations: "暂时没有符合条件的聊天记录。",
  memories: "暂时没有符合条件的记忆。",
  "memory-library": "暂无符合条件的用户记忆。",
  activity: "暂时没有符合条件的聊天时长。",
};
const conversationHint = "点击查询查看已保存的记录。";
const roleStageNames = { stranger: "初识", familiar: "熟悉朋友", close: "好朋友", partner: "文字恋人" };
const memoryCategoryNames = { hobby: "爱好", routine: "日常习惯", preference: "聊天偏好", agreement: "约定与承诺", other: "其他" };
const dateFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short" });
let activeView = "workflow";
let memoryView = "memory-library";
let memoryProfileRequest = 0;
let monitoringRequest = 0;
let loaded = null;
let draft = null;
let saveBusy = false;
let testBusy = false;
let selectedPrompt = "classification";
const tableState = Object.fromEntries(Object.keys(panels).map((view) => [view, { request: 0, page: 1 }]));
const countFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const ratioFormat = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function feedback(message = "", error = false) {
  const output = byId("alert");
  output.textContent = message;
  output.hidden = !message;
  output.toggleAttribute("data-error", error);
}

async function api(route, method = "GET", data) {
  const response = await fetch(`/api/admin/${route}`, {
    method, credentials: "same-origin", cache: "no-store",
    headers: data === undefined ? undefined : { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (response.status === 404 || response.status === 401) {
    location.replace("/");
    throw new Error("登录已过期，请重新登录。");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "暂时无法完成，请稍后重试。");
  return result;
}

function option(value, text) {
  const node = element("option", text);
  node.value = value;
  return node;
}

function riskTitle(id) {
  return loaded?.riskLevels.find((risk) => risk.id === id)?.title || (id === "model_required" ? "等待模型判定" : id);
}

function formatDate(at) {
  return Number.isFinite(at) ? dateFormat.format(at) : "—";
}

function updateControls() {
  const ready = Boolean(loaded);
  const dirty = ready && JSON.stringify(draft) !== JSON.stringify(loaded.settings);
  byId("revision").textContent = !ready ? "载入中" : dirty ? "有未保存的修改" : loaded.revision === 0 ? "使用内置规则" : `已保存 · 第 ${loaded.revision} 版`;
  byId("revision").toggleAttribute("data-dirty", dirty);
  byId("save-workflow").disabled = !dirty || saveBusy;
  byId("reload-workflow").disabled = saveBusy;
  byId("add-rule").disabled = !ready || saveBusy || draft.rules.length >= 24;
  byId("run-test").disabled = !ready || testBusy || saveBusy;
  byId("classification").disabled = !ready || saveBusy;
  byId("response").disabled = !ready || saveBusy;
  byId("query-conversations").disabled = !ready;
  byId("query-memories").disabled = !ready;
  for (const control of byId("rules").querySelectorAll("input,select,button")) control.disabled = saveBusy;
}

function showFlow(result) {
  const visited = new Set(result?.steps.map(({ step }) => step) || []);
  const nodes = loaded.nodes.map(({ id, name, detail }) => {
    const item = element("li");
    item.toggleAttribute("data-visited", visited.has(id));
    item.append(element("strong", name), element("p", detail));
    return item;
  });
  const risks = loaded.riskLevels.map(({ id, title, description }) => {
    const item = element("span", title, "risk");
    item.dataset.risk = id;
    item.title = description;
    item.toggleAttribute("data-selected", result?.outcome === id);
    return item;
  });
  byId("flow").replaceChildren(...nodes);
  byId("risk-branches").replaceChildren(...risks);
}

function showBasePrompt() {
  const prompts = loaded.prompts;
  if (selectedPrompt === "roles") {
    const roleText = Object.values(prompts.roles);
    const stages = Object.entries(prompts.relationship).map(([key, value]) => `${roleStageNames[key]}\n${value}`);
    byId("base-prompt").textContent = roleText.concat(stages).join("\n\n");
  } else byId("base-prompt").textContent = prompts[selectedPrompt];
  for (const button of byId("prompt-tabs").querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.prompt === selectedPrompt));
}

function field(title, input) {
  const label = element("label", title, "field");
  label.append(input);
  return label;
}

function renderRules() {
  const cards = draft.rules.map((rule) => {
    const row = element("div", undefined, "rule");
    const name = element("input");
    name.maxLength = 32;
    name.value = rule.name;
    name.placeholder = "规则名称";
    const phrase = element("input");
    phrase.maxLength = 80;
    phrase.value = rule.phrase;
    phrase.placeholder = "按原文匹配";
    const level = element("select");
    level.replaceChildren(...loaded.riskLevels.filter(({ id }) => id !== "normal").map(({ id, title }) => option(id, title)));
    level.value = rule.level;
    const check = element("input");
    check.type = "checkbox";
    check.checked = rule.enabled;
    const toggle = element("label", undefined, "rule-toggle");
    toggle.append(check, element("span", "启用"));
    const remove = element("button", "移除", "button secondary rule-delete");
    remove.type = "button";
    remove.setAttribute("aria-label", "移除规则");
    remove.addEventListener("click", () => {
      draft.rules = draft.rules.filter(({ id }) => id !== rule.id);
      renderRules();
      byId("add-rule").focus();
    });
    for (const [input, key] of [[name, "name"], [phrase, "phrase"], [level, "level"], [check, "enabled"]]) {
      input.addEventListener("input", () => {
        rule[key] = key === "enabled" ? input.checked : input.value;
        updateControls();
      });
    }
    row.append(field("名称", name), field("匹配文字", phrase), field("分流等级", level), toggle, remove);
    return row;
  });
  byId("rules").replaceChildren(...cards);
  byId("rule-empty").hidden = cards.length > 0;
  updateControls();
}

async function loadWorkflow() {
  feedback();
  byId("main").setAttribute("aria-busy", "true");
  try {
    loaded = await api("workflow");
    draft = structuredClone(loaded.settings);
    for (const id of ["classification", "response"]) byId(id).value = draft[id];
    byId("model-status").textContent = loaded.modelAvailable ? "可检查本地规则，也可调用真实模型。" : "真实模型未连接，仍可检查本地规则。";
    const modelMode = byId("test-mode");
    modelMode.options[1].disabled = !loaded.modelAvailable;
    if (!loaded.modelAvailable) modelMode.value = "local";
    const roleOptions = () => Object.entries(loaded.roles).map(([id, name]) => option(id, name));
    byId("test-character").replaceChildren(...roleOptions());
    for (const select of document.querySelectorAll("select[data-roles]")) select.replaceChildren(option("", "全部角色"), ...roleOptions());
    byId("test-result").hidden = true;
    showFlow();
    byId("risk-guide").replaceChildren(...loaded.riskLevels.flatMap(({ title, description }) => [element("dt", title), element("dd", description)]));
    showBasePrompt();
    renderRules();
    if (activeView === "memories") await loadRecords(memoryView, 1, true);
    if (activeView === "activity") await loadRecords(activeView, 1);
    if (activeView === "monitoring") await loadMonitoring();
  } catch (error) {
    feedback(error.message || "无法加载工作流。", true);
  } finally {
    byId("main").setAttribute("aria-busy", "false");
    updateControls();
  }
}

function validatedDraft() {
  if (draft.rules.some((rule) => !rule.name.trim() || !rule.phrase.trim())) throw new Error("请为每条风险规则填好名称和匹配文字。");
  return structuredClone(draft);
}

async function saveWorkflow() {
  if (!loaded || saveBusy) return;
  saveBusy = true;
  updateControls();
  feedback();
  try {
    const saved = await api("workflow", "PUT", { revision: loaded.revision, settings: validatedDraft() });
    loaded = { ...loaded, ...saved };
    draft = structuredClone(saved.settings);
    byId("classification").value = draft.classification;
    byId("response").value = draft.response;
    renderRules();
    feedback("工作流已保存，并应用到后续消息。");
  } catch (error) {
    feedback(error.message, true);
  } finally {
    saveBusy = false;
    updateControls();
  }
}

function displayTest(result) {
  showFlow(result);
  const title = byId("result-risk");
  title.textContent = riskTitle(result.outcome);
  title.className = "risk";
  title.dataset.risk = result.outcome;
  byId("result-time").textContent = `${(result.duration / 1000).toFixed(2)} 秒`;
  const output = byId("result-reply");
  output.textContent = result.reply || "这次试跑仅完成内容筛查。";
  byId("test-steps").replaceChildren(...result.steps.map(({ label, detail, ms }) => {
    const item = element("li");
    item.append(element("strong", label), element("small", `${riskTitle(detail)} · ${(ms / 1000).toFixed(2)} 秒`));
    return item;
  }));
  byId("test-result").hidden = false;
}

async function runTest(event) {
  event.preventDefault();
  if (!loaded || testBusy) return;
  testBusy = true;
  updateControls();
  feedback();
  byId("run-test").textContent = "试跑中…";
  try {
    const result = await api("test", "POST", {
      settings: validatedDraft(), message: byId("test-message").value, character: byId("test-character").value,
      surface: byId("test-surface").value, localOnly: byId("test-mode").value !== "model",
    });
    displayTest(result);
  } catch (error) {
    feedback(error.message, true);
  } finally {
    byId("run-test").textContent = "试跑当前草稿";
    testBusy = false;
    updateControls();
  }
}

function formatDuration(ms) {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 1) return "不足 1 秒";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return [hours ? `${hours} 小时` : "", minutes ? `${minutes} 分` : "", seconds % 60 ? `${seconds % 60} 秒` : ""].filter(Boolean).join(" ");
}

function formatRatio(numerator, denominator) {
  return denominator ? ratioFormat.format(numerator / denominator) : "—";
}

function renderMetrics(id, entries) {
  byId(id).replaceChildren(...entries.map(([label, value, detail]) => {
    const item = element("div", undefined, "metric");
    item.append(element("dt", label), element("dd", value));
    if (detail) item.append(element("small", detail));
    return item;
  }));
}

async function loadMonitoring(refresh = false) {
  if (!loaded || activeView !== "monitoring") return;
  const request = ++monitoringRequest;
  const days = Number(byId("monitor-filter").elements.days.value);
  const status = byId("monitor-status");
  const results = byId("monitor-results");
  if (refresh) {
    status.textContent = "正在读取统计…";
    if (results.dataset.days !== String(days)) results.hidden = true;
  }
  try {
    const data = await api(`monitoring?days=${days}`);
    if (request !== monitoringRequest || activeView !== "monitoring") return;
    const attempts = data.replies + data.errors;
    renderMetrics("monitor-users", [
      ["注册用户数", countFormat.format(data.users)],
      ["用户活跃率", formatRatio(data.activeUsers, data.users), `${data.activeUsers} 位活跃用户 · 登录、打开应用或主动操作`],
      ["用户首轮开口率", formatRatio(data.firstSenders, data.firstVisitors), `${data.firstSenders} / ${data.firstVisitors} 位首次打开聊天页的用户`],
      ["单次对话满 5 轮比例", formatRatio(data.longSessions, data.sessions), `${data.longSessions} / ${data.sessions} 次对话 · 同角色间隔 30 分钟重新计次`],
    ]);
    renderMetrics("monitor-replies", [
      ["AI 回复成功率", formatRatio(data.replies, attempts), `${data.replies} / ${attempts} 轮模型处理成功`],
      ["AI 回复异常率", formatRatio(data.errors, attempts), `${data.errors} / ${attempts} 轮请求异常或回复未通过检查`],
      ["平均每轮回复耗时", data.averageReplyMs === null ? "—" : `${(data.averageReplyMs / 1000).toFixed(2)} 秒`, "按成功回复的轮次统计"],
      ["平均每轮 Token", data.averageTokens === null ? "—" : countFormat.format(data.averageTokens), `${data.meteredTurns} 轮用量完整 · 输入与输出合计`],
    ]);
    const total = data.roles.reduce((sum, role) => sum + role.turns, 0);
    const counts = new Map(data.roles.map(({ character, turns }) => [character, turns]));
    byId("monitor-roles").replaceChildren(...Object.entries(loaded.roles).map(([id, name]) => {
      const turns = counts.get(id) ?? 0;
      const row = element("li");
      const bar = element("progress");
      bar.max = total || 1;
      bar.value = turns;
      bar.setAttribute("aria-label", `${name}使用占比`);
      row.append(element("strong", name), bar,
        element("span", `${countFormat.format(turns)} 轮 · ${formatRatio(turns, total)}`, "muted"));
      return row;
    }));
    results.dataset.days = String(days);
    results.hidden = false;
    status.textContent = `更新于 ${formatDate(data.at)}`;
  } catch (error) {
    if (request === monitoringRequest && activeView === "monitoring") status.textContent = error.message;
  }
}

async function showMemoryProfile({ alias, accountId }, character) {
  const dialog = byId("memory-profile");
  const status = byId("memory-profile-status");
  const content = byId("memory-profile-groups");
  const request = ++memoryProfileRequest;
  byId("memory-profile-context").textContent = character ? `${alias} · ${loaded.roles[character]}` : alias;
  status.textContent = "正在读取记忆包…";
  content.replaceChildren();
  dialog.showModal();
  const params = new URLSearchParams({ account: accountId });
  if (character) params.set("character", character);
  try {
    const { groups } = await api(`memory-library/detail?${params}`);
    if (request !== memoryProfileRequest || !dialog.open) return;
    const sections = groups.filter(({ items }) => items.length).map(({ category, items }) => {
      const section = element("section", undefined, "memory-profile-group");
      const list = element("ul");
      for (const { text, at, character: source } of items) {
        const item = element("li");
        item.append(element("p", text));
        item.append(element("small", `${loaded.roles[source] || source} · ${formatDate(at)}`));
        list.append(item);
      }
      section.append(element("h3", memoryCategoryNames[category] || memoryCategoryNames.other), list);
      return section;
    });
    content.replaceChildren(...sections);
    status.textContent = sections.length ? "" : "暂无已保存的小事。";
  } catch (error) {
    if (request === memoryProfileRequest && dialog.open) status.textContent = error.message;
  }
}

function changeMemoryView(view) {
  if (view === memoryView) return;
  tableState[memoryView].request += 1;
  memoryView = view;
  const library = view === "memory-library";
  byId("memory-entries").hidden = library;
  byId("memory-library").hidden = !library;
  const label = library ? "站内账号或昵称" : "站内账号";
  byId("memory-alias-label").textContent = label;
  byId("memory-filter").elements.alias.placeholder = `搜索${label}`;
  for (const button of document.querySelectorAll("[data-memory-view]")) {
    button.setAttribute("aria-pressed", String(button.dataset.memoryView === view));
  }
  loadRecords(view, 1, true);
}

async function loadRecords(view, page, submitted = false) {
  if (!loaded) return;
  const prefix = panels[view];
  const current = tableState[view];
  const request = ++current.request;
  const filter = view === "memory-library" ? "memory" : prefix;
  const formData = new FormData(byId(`${filter}-filter`));
  let params = new URLSearchParams(formData);
  if (view !== "activity") {
    if (submitted || current.filters === undefined) current.filters = params.toString();
    else params = new URLSearchParams(current.filters);
  }
  params.set("page", String(page));
  const status = byId(`${prefix}-status`);
  const body = byId(`${prefix}-rows`);
  const pager = byId(`${prefix}-pager`);
  if ((view === "conversations" || view === "memory-library") && page === 1) {
    body.replaceChildren();
    pager.hidden = true;
  }
  status.textContent = "查询中…";
  try {
    const result = await api(`${view}?${params}`);
    if (request !== current.request) return;
    current.page = result.page;
    status.textContent = result.rows.length ? "" : emptyRecords[view];
    const rows = result.rows.map((item) => {
      const row = element("tr");
      if (view === "memory-library") {
        const action = element("td");
        const open = element("button", "查看记忆包", "button secondary");
        open.type = "button";
        open.setAttribute("aria-label", `查看记忆包，${item.alias}`);
        open.addEventListener("click", () => showMemoryProfile(item, params.get("character")));
        action.append(open);
        row.append(element("td", item.alias), element("td", item.count), element("td", formatDate(item.at), "memory-library-date"), action);
        return row;
      }
      const role = loaded.roles[item.character] || item.character;
      row.append(element("td", item.alias), element("td", role));
      if (view === "conversations") {
        row.append(element("td", item.from === "user" ? "用户" : "AI"), element("td", item.text, "conversation-message"),
          element("td", formatDate(item.at)));
        return row;
      }
      const value = view === "memories" ? item.text : formatDuration(item.activeMs);
      row.append(element("td", value), element("td", formatDate(item.at)));
      return row;
    });
    body.replaceChildren(...rows);
    pager.hidden = result.page === 1 && !result.hasNext;
    pager.querySelector('[data-page="previous"]').disabled = result.page === 1;
    pager.querySelector('[data-page="next"]').disabled = !result.hasNext;
    pager.querySelector('[data-page="number"]').textContent = `第 ${result.page} 页`;
  } catch (error) {
    if (request === current.request) status.textContent = error.message;
  }
}

function changeView(view) {
  if (activeView === "conversations" && view !== activeView) {
    tableState.conversations.request += 1;
    byId("conversation-rows").replaceChildren();
    byId("conversation-status").textContent = conversationHint;
    byId("conversation-pager").hidden = true;
  }
  if (activeView === "memories" && view !== activeView) tableState[memoryView].request += 1;
  activeView = view;
  feedback();
  const [title, description] = views[view];
  byId("page-title").textContent = title;
  byId("page-description").textContent = description;
  byId("workspace-actions").hidden = view !== "workflow";
  for (const button of document.querySelectorAll("[data-view]")) {
    const selected = button.dataset.view === view;
    if (selected) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
    byId(`view-${button.dataset.view}`).hidden = !selected;
  }
  if (view === "memories") loadRecords(memoryView, 1, true);
  if (view === "activity") loadRecords(view, 1);
  if (view === "monitoring") loadMonitoring(true);
  window.scrollTo(0, 0);
}

for (const button of document.querySelectorAll("[data-view]")) button.addEventListener("click", () => changeView(button.dataset.view));
byId("monitor-filter").addEventListener("submit", (event) => {
  event.preventDefault();
  loadMonitoring(true);
});
byId("monitor-filter").elements.days.addEventListener("change", () => loadMonitoring(true));
setInterval(() => {
  if (!document.hidden) loadMonitoring();
}, 30_000);
for (const button of document.querySelectorAll("[data-memory-view]")) button.addEventListener("click", () => changeMemoryView(button.dataset.memoryView));
byId("memory-profile").addEventListener("close", (event) => {
  if (event.currentTarget.open) return;
  memoryProfileRequest += 1;
  byId("memory-profile-context").textContent = "";
  byId("memory-profile-status").textContent = "";
  byId("memory-profile-groups").replaceChildren();
});
for (const button of byId("prompt-tabs").querySelectorAll("button")) button.addEventListener("click", () => {
  selectedPrompt = button.dataset.prompt;
  if (loaded) showBasePrompt();
});
for (const id of ["classification", "response"]) byId(id).addEventListener("input", () => {
  if (!draft) return;
  draft[id] = byId(id).value;
  updateControls();
});
byId("add-rule").addEventListener("click", () => {
  const id = crypto.randomUUID();
  draft.rules.push({ id, name: "", phrase: "", enabled: true, level: "high" });
  renderRules();
  byId("rules").lastElementChild.querySelector("input").focus();
});
byId("reload-workflow").addEventListener("click", loadWorkflow);
byId("save-workflow").addEventListener("click", saveWorkflow);
byId("test-form").addEventListener("submit", runTest);
byId("sign-out").addEventListener("click", async () => {
  try {
    await api("logout", "POST");
    location.replace("/");
  } catch (error) {
    feedback(error.message, true);
  }
});
for (const [view, prefix] of Object.entries(panels)) {
  if (view !== "memory-library") {
    byId(`${prefix}-filter`).addEventListener("submit", (event) => {
      event.preventDefault();
      loadRecords(view === "memories" ? memoryView : view, 1, true);
    });
  }
  const pager = byId(`${prefix}-pager`);
  pager.querySelector('[data-page="previous"]').addEventListener("click", () => loadRecords(view, tableState[view].page - 1));
  pager.querySelector('[data-page="next"]').addEventListener("click", () => loadRecords(view, tableState[view].page + 1));
}
loadWorkflow();
