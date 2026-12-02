"use strict";

// ---------- host bridge (same contract style as Open Calendar Companion) ----------
const host = window.chrome && window.chrome.webview;
const demo = !host || location.search.includes("demo");
const pending = new Map();
let nextId = 1;

function send(msg) { if (host) host.postMessage(msg); }

function load(force) {
  if (demo) return new Promise((resolve, reject) => setTimeout(() => {
    const d = demoData();
    demoState.mode === "signedout" ? reject(new Error("signedout")) : resolve(d);
  }, force ? 700 : 150));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    send({ type: "load", id, force: !!force });
  });
}

function openUrl(url) { demo ? window.open(url, "_blank", "noopener") : send({ type: "open", url }); }
function copyText(text, what) {
  if (demo) navigator.clipboard?.writeText(text).catch(() => {});
  else send({ type: "copy", text });
  toast(`Copied ${what}`);
}

if (host) {
  host.addEventListener("message", (e) => {
    const m = e.data;
    if (m.type === "data" || m.type === "error") {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      m.type === "data" ? p.resolve(m) : p.reject(new Error(m.message));
    } else if (m.type === "refresh") {
      refresh(true);
    } else if (m.type === "shown") {
      onShown();
    }
  });
}

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "narrow" });
function ago(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 45) return "now";
  if (s < 3600) return rtf.format(-Math.round(s / 60), "minute");
  if (s < 86400) return rtf.format(-Math.round(s / 3600), "hour");
  return rtf.format(-Math.round(s / 86400), "day");
}

// Always textContent, never innerHTML, for PR data: titles and branch names are untrusted.
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") Object.entries(v).forEach(([p, val]) => el.style.setProperty(p, val));
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

const ICONS = {
  x: "M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm-2.65 4.65a.5.5 0 0 0-.7.7L9.29 10l-2.64 2.65a.5.5 0 0 0 .7.7L10 10.71l2.65 2.64a.5.5 0 0 0 .7-.7L10.71 10l2.64-2.65a.5.5 0 0 0-.7-.7L10 9.29 7.35 6.65Z",
  check: "M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm3.36 5.15a.5.5 0 0 0-.71 0L8.5 11.29 7.35 10.15a.5.5 0 1 0-.7.7l1.5 1.5c.19.2.5.2.7 0l4.5-4.5a.5.5 0 0 0 0-.7Z",
  pending: "M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm0 1a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm-.5 3a.5.5 0 0 1 .5.5V10h2.5a.5.5 0 0 1 0 1h-3a.5.5 0 0 1-.5-.5v-4a.5.5 0 0 1 .5-.5Z",
  unknown: "M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm0 1a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 10.25a.75.75 0 1 1 0 1.5.75.75 0 0 1 0-1.5ZM10 5.5c1.38 0 2.5 1.04 2.5 2.4 0 .99-.55 1.5-1.07 1.9-.5.38-.93.67-.93 1.2v.25a.5.5 0 0 1-1 0V11c0-1.03.74-1.56 1.25-1.94.47-.36.75-.6.75-1.16 0-.77-.65-1.4-1.5-1.4s-1.5.63-1.5 1.4a.5.5 0 0 1-1 0c0-1.36 1.12-2.4 2.5-2.4Z",
  changes: "M4 4.5A2.5 2.5 0 0 1 6.5 2h7A2.5 2.5 0 0 1 16 4.5v6a2.5 2.5 0 0 1-2.5 2.5H9.7l-3.35 2.86A.8.8 0 0 1 5 15.25V13a1 1 0 0 1-1-1V4.5Zm6.5 1a.5.5 0 0 0-1 0v3a.5.5 0 0 0 1 0v-3Zm-.5 5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z",
  comment: "M4 4.5A2.5 2.5 0 0 1 6.5 2h7A2.5 2.5 0 0 1 16 4.5v6a2.5 2.5 0 0 1-2.5 2.5H9.7l-3.35 2.86A.8.8 0 0 1 5 15.25V13a1 1 0 0 1-1-1V4.5ZM6.5 3A1.5 1.5 0 0 0 5 4.5V12h1v3.1L9.33 12h4.17A1.5 1.5 0 0 0 15 10.5v-6A1.5 1.5 0 0 0 13.5 3h-7Z",
  conflict: "M8.68 2.79a1.5 1.5 0 0 1 2.64 0l6.5 12A1.5 1.5 0 0 1 16.5 17h-13a1.5 1.5 0 0 1-1.32-2.21l6.5-12ZM10 6.5a.5.5 0 0 0-.5.5v4.5a.5.5 0 0 0 1 0V7a.5.5 0 0 0-.5-.5Zm0 7a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z",
  approved: "M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm3.36 5.15a.5.5 0 0 0-.71 0L8.5 11.29 7.35 10.15a.5.5 0 1 0-.7.7l1.5 1.5c.19.2.5.2.7 0l4.5-4.5a.5.5 0 0 0 0-.7Z",
  people: "M7 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm6.5 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM2 13.5C2 11.57 3.57 10.5 7 10.5s5 1.07 5 3V16H2v-2.5Zm11-3c2.7 0 5 .8 5 2.5V16h-5v-2.5c0-1.17-.42-2.2-1.27-3 .4-.03.82-.03 1.27-.03Z",
  external: "M6 4a2 2 0 0 0-2 2v8c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2v-2.5a.5.5 0 0 0-1 0V14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2.5a.5.5 0 0 0 0-1H6Zm5.5 0a.5.5 0 0 0 0 1h2.8l-4.65 4.65a.5.5 0 0 0 .7.7L15 5.71V8.5a.5.5 0 0 0 1 0v-4a.5.5 0 0 0-.5-.5h-4Z",
  branch: "M6 3a2 2 0 0 0-.5 3.94v6.12a2 2 0 1 0 1 0V11c0-.55.45-1 1-1h4a2 2 0 0 0 2-2v-.06a2 2 0 1 0-1 0V8a1 1 0 0 1-1 1h-4c-.37 0-.7.1-1 .27V6.94A2 2 0 0 0 6 3Z",
  arrow: "M10.65 4.15a.5.5 0 0 1 .7 0l5.5 5.5a.5.5 0 0 1 0 .7l-5.5 5.5a.5.5 0 0 1-.7-.7L15.29 10.5H3.5a.5.5 0 0 1 0-1h11.79l-4.64-4.65a.5.5 0 0 1 0-.7Z",
  warn: "M8.68 2.79a1.5 1.5 0 0 1 2.64 0l6.5 12A1.5 1.5 0 0 1 16.5 17h-13a1.5 1.5 0 0 1-1.32-2.21l6.5-12ZM10 6.5a.5.5 0 0 0-.5.5v4.5a.5.5 0 0 0 1 0V7a.5.5 0 0 0-.5-.5Zm0 7a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z",
  back: "M9.35 4.15a.5.5 0 0 1 0 .7L4.71 9.5H16.5a.5.5 0 0 1 0 1H4.71l4.64 4.65a.5.5 0 0 1-.7.7l-5.5-5.5a.5.5 0 0 1 0-.7l5.5-5.5a.5.5 0 0 1 .7 0Z",
};
function icon(name, cls) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  if (cls) svg.setAttribute("class", cls);
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", ICONS[name]);
  svg.append(p);
  return svg;
}

const AV_COLORS = ["#a4262c", "#ca5010", "#8764b8", "#038387", "#0078d4", "#498205", "#c239b3", "#5c2e91"];
function avatar(name) {
  let n = 0;
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  const initials = name.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  return h("span", { class: "avatar", style: { "--av": AV_COLORS[n % AV_COLORS.length] } }, initials);
}

const PROVIDER = { github: "GitHub", ado: "Azure DevOps" };
const SRC_LABEL = { github: "GH", ado: "ADO" };
const TONE = { danger: "var(--danger)", warn: "var(--warn)", ok: "var(--ok)", idle: "var(--idle)", brand: "var(--brand)" };

// ---------- classification ----------
// Unknown check or policy state never counts as passing; the PR stays in "Waiting".
const MINE_BUCKETS = [
  { id: "action", label: "Needs you", title: "Needs your action", tone: "danger" },
  { id: "ready", label: "Approved", title: "Approved and passing", tone: "ok" },
  { id: "waiting", label: "Waiting", title: "Waiting on others", tone: "brand" },
  { id: "draft", label: "Drafts", title: "Drafts", tone: "idle" },
];
const REVIEW_BUCKETS = [
  { id: "todo", label: "To review", title: "Waiting for your review", tone: "warn" },
  { id: "rereview", label: "Updated", title: "Updated since your review", tone: "brand" },
  { id: "done", label: "Reviewed", title: "You reviewed", tone: "idle" },
  { id: "team", label: "Team", title: "Requested from your team", tone: "idle" },
];

function needsAction(pr) {
  return pr.checks.state === "failure" || pr.review === "changes" || pr.conflicts ||
    pr.unresolved > 0 || pr.policies?.some((p) => p.state === "failure");
}
function bucketOf(pr) {
  if (pr.role === "author") {
    if (pr.draft) return "draft";
    if (needsAction(pr)) return "action";
    const policiesOk = !pr.policies || pr.policies.every((p) => p.state === "success");
    if (pr.review === "approved" && pr.checks.state === "success" && policiesOk) return "ready";
    return "waiting";
  }
  if (pr.requestedVia === "team" && !pr.myVote) return "team";
  if (!pr.myVote) return "todo";
  return pr.updatedSinceMyVote ? "rereview" : "done";
}

function signals(pr) {
  const out = [];
  const s = (cls, ic, text) => out.push(h("span", { class: `sig ${cls}` }, icon(ic), text));
  if (pr.conflicts) s("bad", "conflict", "Merge conflicts");
  const c = pr.checks;
  const n = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
  if (c.state === "failure") s("bad", "x", `${c.failed} of ${n(c.total, "check")} failed`);
  else if (c.state === "pending") s("idle", "pending", `${n(c.total - c.passed, "check")} running`);
  else if (c.state === "success") s("good", "check", `${n(c.total, "check")} passed`);
  else s("idle", "unknown", "Checks unknown");
  const failedPolicies = pr.policies?.filter((p) => p.state === "failure").length;
  if (failedPolicies) s("bad", "x", `${failedPolicies} ${failedPolicies === 1 ? "policy" : "policies"} failed`);
  if (pr.role === "author") {
    if (pr.review === "changes") s("bad", "changes", "Changes requested");
    else if (pr.review === "approved") s("good", "approved", "Approved");
    else if (!pr.draft) s("idle", "people", `${n(pr.reviewers.filter((r) => !r.vote).length, "review")} pending`);
  } else {
    s("idle", "people", `by ${pr.author}`);
    if (pr.myVote === "approved") s("good", "approved", "You approved");
    else if (pr.myVote === "changes") s("warn", "changes", "You requested changes");
  }
  if (pr.unresolved) s("warn", "comment", `${pr.unresolved} unresolved`);
  return out;
}

// ---------- state ----------
const settings = JSON.parse(localStorage.getItem("prc.settings") || "null") || { tab: "mine", provider: "all" };
const state = {
  data: null, loadedAt: 0, loading: false, query: "", bucket: null,
  expanded: null, cursor: -1, view: "list",
};
const demoState = { mode: new URLSearchParams(location.search).get("state") || "ok" };
function saveSettings() {
  localStorage.setItem("prc.settings", JSON.stringify(settings));
  send({ type: "saveSettings", settings });
}

function visiblePrs(tab) {
  const q = state.query.trim().toLowerCase();
  return (state.data?.prs || []).filter((pr) =>
    (tab === "mine" ? pr.role === "author" : pr.role === "reviewer") &&
    (settings.provider === "all" || settings.provider === pr.provider) &&
    (!q || [pr.title, pr.repo, pr.org, pr.author, pr.head, `#${pr.number}`, `!${pr.number}`].some((f) => f && f.toLowerCase().includes(q))));
}

// ---------- rendering ----------
function render() {
  renderTabs();
  $("providerText").textContent = settings.provider === "all" ? "All sources" : PROVIDER[settings.provider];
  $("list").hidden = state.view !== "list";
  $("accounts").hidden = state.view !== "accounts";
  $("summary").hidden = state.view !== "list";
  if (state.view === "accounts") renderAccounts();
  else { renderSummary(); renderList(); }
  renderBanner();
  renderFooter();
}

function renderTabs() {
  for (const t of document.querySelectorAll(".tab")) t.setAttribute("aria-selected", String(t.dataset.tab === settings.tab));
  const mine = visiblePrs("mine"), reviews = visiblePrs("reviews");
  const action = mine.filter((p) => bucketOf(p) === "action").length;
  const todo = reviews.filter((p) => ["todo", "rereview"].includes(bucketOf(p))).length;
  setCount($("countMine"), action || mine.length, action > 0);
  setCount($("countReviews"), todo, todo > 0);
}
function setCount(el, n, hot) { el.textContent = n || ""; el.hidden = !n; el.classList.toggle("hot", hot); }

function buckets() { return settings.tab === "mine" ? MINE_BUCKETS : REVIEW_BUCKETS; }

function renderSummary() {
  const prs = visiblePrs(settings.tab);
  $("summary").replaceChildren(...buckets().map((b) => {
    const n = prs.filter((p) => bucketOf(p) === b.id).length;
    return h("button", {
      class: `tile${state.bucket === b.id ? " active" : ""}${n ? "" : " zero"}`,
      style: { "--tone": TONE[b.tone] }, title: `Show only: ${b.title}`, "aria-pressed": String(state.bucket === b.id),
      onclick: () => { state.bucket = state.bucket === b.id ? null : b.id; state.cursor = -1; render(); },
    }, h("span", { class: "n" }, String(n)), h("span", { class: "l" }, b.label));
  }));
}

function renderList() {
  const list = $("list");
  if (!state.data) { list.replaceChildren(); return; }
  const prs = visiblePrs(settings.tab).sort((a, b) => new Date(b.updated) - new Date(a.updated));
  const groups = buckets().filter((b) => !state.bucket || state.bucket === b.id)
    .map((b) => ({ ...b, items: prs.filter((p) => bucketOf(p) === b.id) })).filter((g) => g.items.length);

  if (!groups.length) {
    const msg = state.query ? ["No matches", `Nothing matches "${state.query}".`]
      : settings.tab === "mine" ? ["No open pull requests", "PRs you create in connected accounts appear here."]
      : ["You're all caught up", "No one is waiting for your review."];
    list.replaceChildren(h("div", { class: "empty" }, h("div", { class: "big" }, msg[0]), msg[1]));
    return;
  }
  list.replaceChildren(...groups.flatMap((g) => [
    h("div", { class: "group", style: { "--tone": TONE[g.tone] } }, h("span", { class: "dot" }), g.title, h("span", { class: "gc" }, String(g.items.length))),
    ...g.items.map(prRow),
  ]));
  applyCursor();
}

function prRow(pr) {
  const open = state.expanded === pr.key;
  const num = pr.provider === "github" ? `#${pr.number}` : `!${pr.number}`;
  return h("div", {
    class: `pr${open ? " open" : ""}`, role: "listitem", tabindex: "0", "data-key": pr.key, "aria-expanded": String(open),
    onclick: (e) => { if (!e.target.closest(".detail, .open-btn")) toggle(pr.key); },
    oncontextmenu: (e) => { e.preventDefault(); prMenu(pr, e.clientX, e.clientY); },
  },
  h("div", { class: "meta" },
    h("span", { class: `src ${pr.provider}`, title: `${PROVIDER[pr.provider]} · ${pr.account}` }, SRC_LABEL[pr.provider]),
    h("span", { class: "repo", title: `${pr.org}/${pr.repo}` }, `${pr.org}/${pr.repo}`),
    h("span", { class: "num" }, num), "·",
    h("span", { class: "age", title: `Updated ${new Date(pr.updated).toLocaleString()}` }, ago(pr.updated))),
  h("div", { class: "t", title: pr.title }, pr.draft ? h("span", { class: "draft" }, "Draft") : null, pr.title),
  h("div", { class: "signals" }, signals(pr)),
  h("button", { class: "open-btn", title: "Open in browser (O)", onclick: () => openUrl(pr.url) }, icon("external"), "Open"),
  open ? detail(pr) : null);
}

function detail(pr) {
  const voteText = { approved: "Approved", changes: "Changes requested", suggestions: "Approved with suggestions", waiting: "Waiting for author", commented: "Commented" };
  const voteIcon = { approved: ["approved", "good"], suggestions: ["approved", "good"], changes: ["changes", "bad"], waiting: ["pending", "warn"], commented: ["comment", "idle"] };
  const stateIcon = { success: ["check", "good"], failure: ["x", "bad"], pending: ["pending", "idle"], unknown: ["unknown", "idle"] };
  const row = (ic, cls, name, val) => h("div", { class: "row" }, h("span", { class: `sig ${cls}` }, icon(ic)), h("span", { class: "name", title: name }, name), val ? h("span", { class: "val" }, val) : null);

  return h("div", { class: "detail" },
    h("div", { class: "branch", title: `${pr.head} → ${pr.base}` }, icon("branch"), h("span", {}, pr.head), icon("arrow"), h("span", {}, pr.base)),
    h("h4", {}, "Reviewers"),
    h("div", { class: "rows" }, pr.reviewers.length ? pr.reviewers.map((r) => h("div", { class: "row" }, avatar(r.name),
      h("span", { class: "name" }, r.name + (r.required ? " (required)" : "")),
      h("span", { class: `sig ${r.vote ? voteIcon[r.vote][1] : "idle"}` }, r.vote ? icon(voteIcon[r.vote][0]) : null, r.vote ? voteText[r.vote] : "Pending")))
      : h("div", { class: "row" }, h("span", { class: "name" }, "No reviewers yet"))),
    pr.policies ? [h("h4", {}, "Branch policies"), h("div", { class: "rows" }, pr.policies.map((p) => row(...stateIcon[p.state], p.name, p.note)))] : null,
    h("h4", {}, pr.provider === "github" ? "Checks" : "Builds"),
    h("div", { class: "rows" }, pr.checks.items?.length ? pr.checks.items.map((c) => row(...stateIcon[c.state], c.name, c.duration))
      : row("unknown", "idle", "No status reported", null)),
    h("div", { class: "actions" },
      h("button", { class: "btn primary", onclick: () => openUrl(pr.url) }, "Open PR"),
      h("button", { class: "btn", onclick: () => openUrl(pr.checksUrl || pr.url) }, pr.provider === "github" ? "Checks" : "Builds"),
      h("button", { class: "btn", onclick: () => copyText(pr.head, "branch name") }, "Copy branch")));
}

function toggle(key) {
  state.expanded = state.expanded === key ? null : key;
  renderList();
  const el = document.querySelector(`.pr[data-key="${CSS.escape(key)}"]`);
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: "nearest" });
}

function renderBanner() {
  const b = $("banner");
  const failed = state.data && Object.entries(state.data.providers).filter(([, p]) => !p.ok);
  if (state.view !== "list" || !failed?.length) { b.hidden = true; return; }
  const [id, p] = failed[0];
  b.replaceChildren(icon("warn"), h("div", { class: "b-body" },
    h("div", {}, h("b", {}, `${PROVIDER[id]}: `), p.message, " Showing results from ", ago(p.lastSuccess), "."),
    h("div", {}, "Run ", h("code", {}, p.fix), " then ", h("button", { onclick: () => refresh(true) }, "retry"), ".")));
  b.hidden = false;
}

function renderFooter() {
  $("updated").textContent = state.loading ? "Refreshing…" : state.loadedAt ? `Updated ${ago(new Date(state.loadedAt).toISOString())}` : "";
  const prov = state.data?.providers || {};
  $("providers").replaceChildren(...Object.entries(prov).map(([id, p]) =>
    h("span", { title: p.ok ? `${PROVIDER[id]} connected` : p.message }, h("i", { class: p.ok ? "" : "bad" }), PROVIDER[id])));
}

function renderAccounts() {
  const accts = state.data?.accounts || [];
  const section = (provider) => accts.filter((a) => a.provider === provider).map((a) =>
    h("div", { class: "acct" },
      h("div", { class: "head" }, h("span", { class: `src ${a.provider}` }, SRC_LABEL[a.provider]), a.label, h("span", { class: "spacer" }),
        h("span", { class: `pill ${a.ok ? "ok" : "bad"}` }, a.ok ? "Signed in" : "Needs sign-in")),
      h("div", { class: "sub" }, "Credential: ", h("code", {}, a.credential)),
      a.scope ? h("div", { class: "sub" }, a.scope) : null,
      h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: a.enabled, onchange: (e) => { a.enabled = e.target.checked; send({ type: "toggleAccount", id: a.id, enabled: a.enabled }); } }), "Show PRs from this account"),
      a.projects ? h("div", { class: "sub" }, "Projects: ", a.projects.join(", "), " · ", h("button", { class: "link" }, "Edit")) : null,
      !a.ok ? h("div", { class: "sub" }, "Fix: ", h("code", {}, a.fix)) : null));

  $("accounts").replaceChildren(
    h("button", { class: "btn", onclick: () => { state.view = "list"; render(); } }, icon("back"), "Back"),
    h("h3", { style: { "margin-top": "14px" } }, "GitHub"),
    h("p", { class: "hint" }, "Uses accounts signed in with gh. The app never switches your active gh account."),
    section("github"),
    h("button", { class: "link" }, "+ Add GitHub host or account"),
    h("h3", { style: { "margin-top": "18px" } }, "Azure DevOps"),
    h("p", { class: "hint" }, "Uses an Entra token from az for each organization's tenant. The app never changes your active subscription."),
    section("ado"),
    h("button", { class: "link" }, "+ Add Azure DevOps organization"),
    h("h3", { style: { "margin-top": "18px" } }, "Behavior"),
    h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: true }), "Refresh every 5 minutes while open, every 15 in the background"),
    h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: true }), "Show a taskbar badge when a PR needs you"),
    h("label", { class: "toggle" }, h("input", { type: "checkbox" }), "Start with Windows"));
}

// ---------- keyboard cursor ----------
function rows() { return [...document.querySelectorAll(".pr")]; }
function applyCursor() {
  rows().forEach((r, i) => r.classList.toggle("cursor", i === state.cursor));
}
function moveCursor(delta) {
  const r = rows();
  if (!r.length) return;
  state.cursor = Math.max(0, Math.min(r.length - 1, state.cursor + delta));
  applyCursor();
  r[state.cursor].focus({ preventScroll: true });
  r[state.cursor].scrollIntoView({ block: "nearest" });
}
function currentPr() {
  const key = document.activeElement?.closest?.(".pr")?.dataset.key || rows()[state.cursor]?.dataset.key;
  return state.data?.prs.find((p) => p.key === key);
}

document.addEventListener("keydown", (e) => {
  const inSearch = e.target === $("search");
  if (e.key === "Escape") {
    if (!$("menu").hidden) return hideMenu();
    if (state.view === "accounts") { state.view = "list"; return render(); }
    if (state.query) { $("search").value = ""; state.query = ""; return render(); }
    if (state.expanded) { state.expanded = null; return renderList(); }
    return send({ type: "hide" });
  }
  if (inSearch) { if (e.key === "ArrowDown") { e.preventDefault(); $("search").blur(); moveCursor(1); } return; }
  if (e.key === "/" ) { e.preventDefault(); $("search").focus(); }
  else if (e.key === "ArrowDown" || e.key === "j") { e.preventDefault(); moveCursor(1); }
  else if (e.key === "ArrowUp" || e.key === "k") { e.preventDefault(); moveCursor(-1); }
  else if (e.key === "Enter" && currentPr()) { e.preventDefault(); toggle(currentPr().key); }
  else if (e.key === "o" && currentPr()) openUrl(currentPr().url);
  else if (e.key === "c" && currentPr()) copyText(currentPr().url, "link");
  else if (e.key === "1") setTab("mine");
  else if (e.key === "2") setTab("reviews");
  else if (e.key === "r") refresh(true);
});

// ---------- menus ----------
function showMenu(items, x, y) {
  const m = $("menu");
  m.replaceChildren(...items.map((it) => it === "-" ? h("hr") :
    h("button", { role: "menuitem", onclick: () => { hideMenu(); it.run(); } },
      h("span", { class: "check" }, it.checked ? "✓" : ""), it.label, it.kbd ? h("span", { class: "kbd" }, it.kbd) : null)));
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  m.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
  m.querySelector("button")?.focus();
}
function hideMenu() { $("menu").hidden = true; }
document.addEventListener("mousedown", (e) => { if (!e.target.closest(".menu")) hideMenu(); });

function prMenu(pr, x, y) {
  showMenu([
    { label: "Open in browser", kbd: "O", run: () => openUrl(pr.url) },
    { label: pr.provider === "github" ? "Open checks" : "Open builds", run: () => openUrl(pr.checksUrl || pr.url) },
    { label: "Open repository", run: () => openUrl(pr.repoUrl) },
    "-",
    { label: "Copy link", kbd: "C", run: () => copyText(pr.url, "link") },
    { label: "Copy branch name", run: () => copyText(pr.head, "branch name") },
    { label: "Copy as Markdown", run: () => copyText(`[${pr.org}/${pr.repo}${pr.provider === "github" ? "#" : "!"}${pr.number}: ${pr.title}](${pr.url})`, "Markdown link") },
  ], x, y);
}

$("more").addEventListener("click", (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const items = [
    { label: "Refresh", kbd: "R", run: () => refresh(true) },
    { label: "Accounts and settings…", run: () => { state.view = "accounts"; render(); } },
    "-",
    { label: "Open GitHub pull requests", run: () => openUrl("https://github.com/pulls") },
    { label: "Open Azure DevOps pull requests", run: () => openUrl("https://dev.azure.com/") },
  ];
  if (demo) items.push("-",
    { label: "Demo: all providers healthy", checked: demoState.mode === "ok", run: () => setDemo("ok") },
    { label: "Demo: Azure DevOps token expired", checked: demoState.mode === "adoerror", run: () => setDemo("adoerror") },
    { label: "Demo: not signed in", checked: demoState.mode === "signedout", run: () => setDemo("signedout") },
    { label: "Demo: nothing open", checked: demoState.mode === "empty", run: () => setDemo("empty") });
  showMenu(items, r.right - 240, r.bottom + 4);
});

$("providerBtn").addEventListener("click", (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const pick = (p) => () => { settings.provider = p; saveSettings(); state.cursor = -1; render(); };
  showMenu([
    { label: "All sources", checked: settings.provider === "all", run: pick("all") },
    { label: "GitHub", checked: settings.provider === "github", run: pick("github") },
    { label: "Azure DevOps", checked: settings.provider === "ado", run: pick("ado") },
  ], r.right - 210, r.bottom + 4);
});

for (const t of document.querySelectorAll(".tab")) t.addEventListener("click", () => setTab(t.dataset.tab));
function setTab(tab) {
  settings.tab = tab; saveSettings();
  state.bucket = null; state.expanded = null; state.cursor = -1; state.view = "list";
  render();
}
$("search").addEventListener("input", (e) => { state.query = e.target.value; state.cursor = -1; render(); });
$("refresh").addEventListener("click", () => refresh(true));

// ---------- loading ----------
function showStatus(text) { const s = $("status"); s.textContent = text; s.hidden = !text; }
let toastTimer;
function toast(text) {
  const t = $("toast"); t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 1800);
}

async function refresh(force) {
  if (state.loading) return;
  state.loading = true;
  $("refresh").classList.add("spinning");
  renderFooter();
  try {
    state.data = await load(force);
    state.loadedAt = Date.now();
    showStatus("");
    sendBadge();
  } catch (err) {
    if (err.message === "signedout") { state.data = null; signedOut(); }
    else if (!state.data) showStatus(`Couldn't load pull requests. ${err.message}`);
  } finally {
    state.loading = false;
    $("refresh").classList.remove("spinning");
    if (state.data) render();
    else renderFooter();
  }
}

function signedOut() {
  render();
  $("list").replaceChildren(h("div", { class: "empty" },
    h("div", { class: "big" }, "Connect your accounts"),
    h("p", {}, "Sign in with the CLIs you already use. Then press Refresh."),
    h("div", { class: "acct", style: { "text-align": "left" } }, h("div", { class: "head" }, h("span", { class: "src github" }, "GH"), "GitHub"), h("div", { class: "sub" }, h("code", {}, "gh auth login"))),
    h("div", { class: "acct", style: { "text-align": "left" } }, h("div", { class: "head" }, h("span", { class: "src ado" }, "ADO"), "Azure DevOps"), h("div", { class: "sub" }, h("code", {}, "az login --allow-no-subscriptions"))),
    h("button", { class: "btn", style: { margin: "8px auto 0" }, onclick: () => refresh(true) }, "Refresh")));
  $("summary").replaceChildren();
}

function sendBadge() {
  const n = (state.data?.prs || []).filter((p) => p.role === "author" ? bucketOf(p) === "action" : ["todo", "rereview"].includes(bucketOf(p))).length;
  send({ type: "badge", count: n });
}

let lastShown = 0;
function onShown() {
  if (Date.now() - state.loadedAt > 60000) refresh(false);
  else renderFooter();
  if (Date.now() - lastShown > 5 * 60000) { state.expanded = null; state.cursor = -1; render(); }
  lastShown = Date.now();
}

function setDemo(mode) {
  demoState.mode = mode;
  const u = new URL(location.href);
  u.searchParams.set("state", mode);
  history.replaceState(null, "", u);
  refresh(true);
}

setInterval(renderFooter, 30000);
if (demo) document.body.classList.toggle("demo-frame", !new URLSearchParams(location.search).has("fill"));
render();
refresh(false);

// ---------- demo data (fictional) ----------
function demoData() {
  const t = (mins) => new Date(Date.now() - mins * 60000).toISOString();
  const ok = (name, duration) => ({ name, state: "success", duration });
  const bad = (name, duration) => ({ name, state: "failure", duration });
  const run = (name) => ({ name, state: "pending", duration: "running" });
  const checks = (items) => {
    const failed = items.filter((i) => i.state === "failure").length;
    const passed = items.filter((i) => i.state === "success").length;
    const state = !items.length ? "unknown" : failed ? "failure" : passed === items.length ? "success" : "pending";
    return { state, total: items.length, failed, passed, items };
  };
  const gh = (o) => ({
    provider: "github", account: "alex-dev · github.com", key: `gh/${o.org}/${o.repo}/${o.number}`,
    url: `https://github.com/${o.org}/${o.repo}/pull/${o.number}`, checksUrl: `https://github.com/${o.org}/${o.repo}/pull/${o.number}/checks`,
    repoUrl: `https://github.com/${o.org}/${o.repo}`, base: "main", unresolved: 0, conflicts: false, draft: false, ...o,
  });
  const ado = (o) => ({
    provider: "ado", account: "alex@contoso.com · contoso", key: `ado/${o.org}/${o.repo}/${o.number}`,
    url: `https://dev.azure.com/contoso/${o.org}/_git/${o.repo}/pullrequest/${o.number}`,
    repoUrl: `https://dev.azure.com/contoso/${o.org}/_git/${o.repo}`, base: "main", unresolved: 0, conflicts: false, draft: false, ...o,
  });

  let prs = [
    gh({ org: "contoso", repo: "web-portal", number: 4821, role: "author", author: "alex-dev", title: "Fix token refresh race when two tabs sign in at the same time",
      head: "alex/token-refresh-race", updated: t(12), review: "changes", unresolved: 3,
      checks: checks([ok("build (windows)", "4m"), bad("e2e (chromium)", "11m"), ok("lint", "40s"), ok("unit", "2m")]),
      reviewers: [{ name: "Priya Shah", vote: "changes", required: true }, { name: "Jordan Kim", vote: "commented" }] }),
    ado({ org: "Platform", repo: "deploy-config", number: 30544, role: "author", author: "Alex Doe", title: "Raise ingestion worker memory limit for EU region",
      head: "users/alex/eu-memory", updated: t(48), review: "pending", unresolved: 0,
      checks: checks([bad("Deploy-Config-CI", "6m")]),
      policies: [{ name: "Required reviewers", state: "pending", note: "1 of 2" }, { name: "Build: Deploy-Config-CI", state: "failure", note: "Failed" }, { name: "Linked work item", state: "success", note: "AB#91822" }],
      reviewers: [{ name: "Sam Rivera", vote: null, required: true }, { name: "Platform Approvers", vote: "suggestions", required: true }] }),
    gh({ org: "contoso", repo: "design-system", number: 912, role: "author", author: "alex-dev", title: "Add density tokens for compact lists",
      head: "alex/density-tokens", updated: t(190), review: "pending", conflicts: true,
      checks: checks([ok("build", "3m"), ok("visual-regression", "8m")]),
      reviewers: [{ name: "Taylor Morgan", vote: null }] }),
    gh({ org: "contoso", repo: "cli", number: 2207, role: "author", author: "alex-dev", title: "Support --json output for status command",
      head: "alex/status-json", updated: t(25), review: "approved",
      checks: checks([ok("build (ubuntu)", "3m"), ok("build (windows)", "5m"), ok("test", "6m")]),
      reviewers: [{ name: "Jordan Kim", vote: "approved" }, { name: "Morgan Lee", vote: "approved" }] }),
    ado({ org: "Platform", repo: "service-mesh", number: 30611, role: "author", author: "Alex Doe", title: "Rotate mTLS certificates without restarting sidecars",
      head: "users/alex/mtls-rotate", updated: t(70), review: "approved",
      checks: checks([ok("Mesh-PR", "14m")]),
      policies: [{ name: "Required reviewers", state: "success", note: "2 of 2" }, { name: "Build: Mesh-PR", state: "success", note: "Succeeded" }, { name: "Comments resolved", state: "success", note: "All resolved" }],
      reviewers: [{ name: "Sam Rivera", vote: "approved", required: true }, { name: "Chris Park", vote: "approved", required: true }] }),
    gh({ org: "contoso", repo: "web-portal", number: 4830, role: "author", author: "alex-dev", title: "Lazy-load the settings panel",
      head: "alex/lazy-settings", updated: t(6), review: "pending",
      checks: checks([ok("build (windows)", "4m"), run("e2e (chromium)"), run("unit")]),
      reviewers: [{ name: "Priya Shah", vote: null }, { name: "Jordan Kim", vote: null }] }),
    ado({ org: "Data", repo: "pipelines", number: 30480, role: "author", author: "Alex Doe", title: "Backfill job for missing telemetry partitions",
      head: "users/alex/backfill", updated: t(60 * 26), review: "pending",
      checks: checks([]),
      policies: [{ name: "Required reviewers", state: "pending", note: "0 of 1" }, { name: "Build: Data-PR", state: "unknown", note: "Not queued" }],
      reviewers: [{ name: "Data Reviewers", vote: null, required: true }] }),
    gh({ org: "contoso", repo: "docs", number: 377, role: "author", author: "alex-dev", draft: true, title: "Draft: Architecture overview for the sync service",
      head: "alex/sync-arch", updated: t(60 * 50), review: "pending",
      checks: checks([ok("markdown-lint", "20s")]), reviewers: [] }),

    gh({ org: "contoso", repo: "web-portal", number: 4815, role: "reviewer", author: "Priya Shah", title: "Migrate notification center to the new event bus",
      head: "priya/event-bus", updated: t(35), review: "pending", myVote: null, requestedVia: "direct", unresolved: 0,
      checks: checks([ok("build (windows)", "4m"), ok("e2e (chromium)", "12m"), ok("unit", "2m")]),
      reviewers: [{ name: "You", vote: null }, { name: "Jordan Kim", vote: "approved" }] }),
    ado({ org: "Platform", repo: "deploy-config", number: 30590, role: "reviewer", author: "Sam Rivera", title: "Enable zone-redundant storage in staging",
      head: "users/sam/zrs-staging", updated: t(60 * 20), review: "pending", myVote: null, requestedVia: "direct",
      checks: checks([ok("Deploy-Config-CI", "6m")]),
      policies: [{ name: "Required reviewers", state: "pending", note: "0 of 2" }, { name: "Build: Deploy-Config-CI", state: "success", note: "Succeeded" }],
      reviewers: [{ name: "You", vote: null, required: true }, { name: "Chris Park", vote: null, required: true }] }),
    gh({ org: "contoso", repo: "cli", number: 2199, role: "reviewer", author: "Morgan Lee", title: "Retry transient network failures in upload command",
      head: "morgan/upload-retry", updated: t(15), review: "pending", myVote: "changes", updatedSinceMyVote: true, unresolved: 2, requestedVia: "direct",
      checks: checks([ok("build (ubuntu)", "3m"), run("test")]),
      reviewers: [{ name: "You", vote: "changes" }] }),
    ado({ org: "Platform", repo: "service-mesh", number: 30502, role: "reviewer", author: "Chris Park", title: "Expose retry budget metrics",
      head: "users/chris/retry-metrics", updated: t(60 * 5), review: "approved", myVote: "approved", updatedSinceMyVote: false, requestedVia: "direct",
      checks: checks([ok("Mesh-PR", "13m")]),
      policies: [{ name: "Required reviewers", state: "success", note: "2 of 2" }, { name: "Build: Mesh-PR", state: "success", note: "Succeeded" }],
      reviewers: [{ name: "You", vote: "approved", required: true }, { name: "Sam Rivera", vote: "approved", required: true }] }),
    gh({ org: "contoso", repo: "design-system", number: 905, role: "reviewer", author: "Taylor Morgan", title: "Update focus ring colors for high contrast",
      head: "taylor/hc-focus", updated: t(60 * 3), review: "pending", myVote: null, requestedVia: "team",
      checks: checks([ok("build", "3m"), ok("visual-regression", "7m")]),
      reviewers: [{ name: "design-system-maintainers", vote: null }] }),
  ];

  const providers = {
    github: { ok: true },
    ado: demoState.mode === "adoerror"
      ? { ok: false, message: "The Azure DevOps token expired.", fix: "az login --tenant contoso.onmicrosoft.com", lastSuccess: t(42) }
      : { ok: true },
  };
  if (demoState.mode === "empty") prs = [];
  return {
    prs, providers,
    accounts: [
      { id: "gh1", provider: "github", label: "alex-dev · github.com", ok: true, enabled: true, credential: "gh auth token --hostname github.com --user alex-dev", scope: "All repositories you can access" },
      { id: "gh2", provider: "github", label: "alex_contoso · github.com (EMU)", ok: true, enabled: true, credential: "gh auth token --hostname github.com --user alex_contoso", scope: "Owners: contoso" },
      { id: "ado1", provider: "ado", label: "contoso · dev.azure.com", ok: providers.ado.ok, enabled: true, credential: "az account get-access-token --resource 499b84ac-… --tenant contoso", projects: ["Platform", "Data"], fix: providers.ado.fix },
    ],
  };
}
