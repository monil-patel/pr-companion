"use strict";

// ---------- host bridge ----------
const host = window.chrome && window.chrome.webview;
const demo = !host || location.search.includes("demo");
const pending = new Map();
let nextId = 1;

const send = (msg) => { if (host) host.postMessage(msg); };
window.addEventListener("error", (e) => send({ type: "clientError", message: e.message }));
window.addEventListener("unhandledrejection", (e) => send({ type: "clientError", message: String(e.reason?.message || e.reason) }));

function request(type, payload = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    send({ type, id, ...payload });
  });
}

function load(force) {
  if (!demo) return request("load", { force: !!force });
  return new Promise((resolve, reject) =>
    setTimeout(() => (demoState.mode === "signedout" ? reject(new Error("signedout")) : resolve(demoData())), force ? 400 : 120),
  );
}

const openUrl = (url) => (demo ? window.open(url, "_blank", "noopener") : send({ type: "open", url }));

async function copyText(text, what) {
  try {
    if (demo) {
      if (!navigator.clipboard) throw new Error("Clipboard is unavailable.");
      await navigator.clipboard.writeText(text);
    } else await request("copy", { text });
    toast(`Copied ${what}`);
  } catch (err) {
    toast(`Could not copy ${what}: ${err.message}`);
  }
}

if (host) {
  host.addEventListener("message", (e) => {
    const m = e.data;
    if (m.type === "data" || m.type === "error") {
      const p = pending.get(m.id);
      if (!p) { if (m.type === "error") toast(m.message); return; }
      pending.delete(m.id);
      m.type === "error" ? p.reject(new Error(m.message)) : p.resolve(m);
    } else if (m.type === "refresh") refresh(true);
    else if (m.type === "shown") onShown();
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
  warn: "M8.68 2.79a1.5 1.5 0 0 1 2.64 0l6.5 12A1.5 1.5 0 0 1 16.5 17h-13a1.5 1.5 0 0 1-1.32-2.21l6.5-12ZM10 6.5a.5.5 0 0 0-.5.5v4.5a.5.5 0 0 0 1 0V7a.5.5 0 0 0-.5-.5Zm0 7a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z",
  chevron: "M4.15 7.15a.5.5 0 0 1 .7 0L10 12.29l5.15-5.14a.5.5 0 0 1 .7.7l-5.5 5.5a.5.5 0 0 1-.7 0l-5.5-5.5a.5.5 0 0 1 0-.7Z",
  copy: "M8 2a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h6a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8ZM7 4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4ZM4 6a2 2 0 0 1 1-1.73V14.5A2.5 2.5 0 0 0 7.5 17h6.23A2 2 0 0 1 12 18H7.5A3.5 3.5 0 0 1 4 14.5V6Z",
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

const PROVIDER = { github: "GitHub", ado: "Azure DevOps" };
const PROVIDER_ICON = { github: "icons/github.svg", ado: "icons/azure-devops.svg" };

// ---------- classification ----------
// Unknown check or policy state never counts as passing; the PR stays in "Waiting".
const MINE_BUCKETS = [
  { id: "action", title: "Needs your action" },
  { id: "ready", title: "Ready to merge" },
  { id: "waiting", title: "Waiting on others" },
  { id: "draft", title: "Drafts" },
];
function needsAction(pr) {
  return pr.checks.state === "failure" || pr.review === "changes" || pr.conflicts || pr.unresolved > 0 || pr.policies?.some((p) => p.state === "failure");
}
function bucketOf(pr) {
  if (pr.draft) return "draft";
  if (needsAction(pr)) return "action";
  const policiesOk = !pr.policies || pr.policies.every((p) => p.state === "success");
  return pr.mergeReady && pr.review === "approved" && pr.checks.state === "success" && policiesOk ? "ready" : "waiting";
}

const n = (count, word, plural) => `${count} ${count === 1 ? word : plural || word + "s"}`;
function status(pr) {
  const parts = [], entries = [];
  const add = (text, items = []) => {
    const details = items.map((item) => item.name).filter(Boolean);
    parts.push(text + (details.length ? `: ${details.join(", ")}` : ""));
    entries.push({ text, details });
  };
  const c = pr.checks;
  const policies = (st) => pr.policies?.filter((p) => p.state === st) || [];
  const failedPolicies = policies("failure"), pendingPolicies = policies("pending"), unknownPolicies = policies("unknown");
  if (pr.conflicts) add("Merge conflicts");
  if (c.state === "failure") add(`${c.failed} of ${n(c.total, "check")} failed`, c.items.filter((i) => i.state === "failure"));
  if (failedPolicies.length) add(`${n(failedPolicies.length, "policy", "policies")} failed`, failedPolicies);
  if (pr.review === "changes") add("Changes requested");
  if (pr.unresolved) add(n(pr.unresolved, "unresolved comment"));
  if (c.state === "pending") add(`${n(c.total - c.passed, "check")} running`);
  if (c.state === "unknown") add("Checks unknown");
  if (pendingPolicies.length) add(`${n(pendingPolicies.length, "policy", "policies")} pending`, pendingPolicies);
  if (unknownPolicies.length) add(`${n(unknownPolicies.length, "policy", "policies")} unknown`, unknownPolicies);
  if (pr.draft) add("Draft");
  if (pr.review === "unknown") add("Review status unknown");
  else if (pr.review !== "approved" && pr.review !== "changes") {
    const waiting = pr.reviewers.filter((r) => !r.vote).length;
    add(waiting ? `Waiting on ${n(waiting, "reviewer")}` : "No reviewers");
  }
  const ready = bucketOf(pr) === "ready";
  if (ready) add("Ready to merge");
  else if (!parts.length) add("Merge readiness not confirmed");
  const bad = pr.conflicts || c.state === "failure" || failedPolicies.length > 0 || pr.review === "changes";
  return { sev: bad ? "bad" : ready ? "good" : "warn", parts, entries };
}

function repositoryOptions(prs) {
  const repos = new Map();
  for (const pr of prs) {
    if (pr.role !== "author" || !pr.repoUrl || repos.has(pr.repoUrl)) continue;
    repos.set(pr.repoUrl, { value: pr.repoUrl, label: `${pr.repo} · ${pr.org} (${pr.provider === "ado" ? "Azure DevOps" : "GitHub"})` });
  }
  const options = [...repos.values()];
  const counts = new Map();
  for (const o of options) counts.set(o.label, (counts.get(o.label) || 0) + 1);
  for (const o of options) if (counts.get(o.label) > 1) o.label += ` — ${o.value}`;
  return options.sort((a, b) => a.label.localeCompare(b.label));
}

// ---------- state ----------
const settings = JSON.parse(localStorage.getItem("prc.settings") || "null") || { provider: "all" };
const state = { data: null, loadedAt: 0, loading: false, query: "", expanded: null, cursor: -1, view: "list" };
const demoState = { mode: new URLSearchParams(location.search).get("state") || "ok" };
const saveSettings = () => localStorage.setItem("prc.settings", JSON.stringify(settings));

function visiblePrs() {
  const q = state.query.trim().toLowerCase();
  return (state.data?.prs || []).filter(
    (pr) =>
      pr.role === "author" &&
      (settings.provider === "all" || settings.provider === pr.provider) &&
      (!settings.repo || settings.repo === pr.repoUrl) &&
      (!q || [pr.title, pr.repo, pr.org, pr.author, pr.head, `#${pr.number}`, `!${pr.number}`].some((f) => f && f.toLowerCase().includes(q))),
  );
}

// ---------- rendering ----------
function render() {
  const settingsView = state.view === "accounts";
  $("list").hidden = settingsView;
  for (const el of document.querySelectorAll(".filters")) el.hidden = settingsView;
  $("accounts").hidden = !settingsView;
  renderRepoFilter();
  settingsView ? renderAccounts() : renderList();
  renderBanner();
  renderFooter();
}

function renderRepoFilter() {
  const select = $("repo-filter");
  const prs = (state.data?.prs || []).filter((pr) => settings.provider === "all" || pr.provider === settings.provider);
  const options = repositoryOptions(prs);
  if (settings.repo && !options.some((o) => o.value === settings.repo))
    options.unshift({ value: settings.repo, label: "Selected repository (unavailable)" });
  select.replaceChildren(h("option", { value: "" }, "All repositories"), ...options.map((o) => h("option", { value: o.value }, o.label)));
  select.value = settings.repo || "";
  select.title = select.selectedOptions[0]?.textContent || "All repositories";
  select.disabled = !options.length;
}

function renderList() {
  hideStatusTooltip();
  const list = $("list");
  if (!state.data) { list.replaceChildren(); return; }
  const prs = visiblePrs().sort((a, b) => new Date(b.updated) - new Date(a.updated));
  const groups = MINE_BUCKETS.map((b) => ({ ...b, items: prs.filter((p) => bucketOf(p) === b.id) })).filter((g) => g.items.length);
  if (!groups.length) {
    const [big, sub] = state.query
      ? ["No results", `Nothing matches "${state.query}".`]
      : settings.repo
        ? ["No results", "No pull requests match the selected repository."]
        : ["No open pull requests", "Pull requests you create appear here."];
    list.replaceChildren(h("div", { class: "empty" }, h("div", { class: "big" }, big), sub));
    return;
  }
  list.replaceChildren(
    ...groups.flatMap((g) => [h("div", { class: "group" }, g.title, h("span", { class: "gc" }, String(g.items.length))), ...g.items.map(prRow)]),
  );
  applyCursor();
}

const numberOf = (pr) => `${pr.provider === "github" ? "#" : "!"}${pr.number}`;

function prRow(pr) {
  const open = state.expanded === pr.key;
  const st = status(pr);
  return h(
    "div",
    {
      class: `pr${open ? " open" : ""}`,
      role: "listitem",
      tabindex: "0",
      "data-key": pr.key,
      title: `${PROVIDER[pr.provider]} · ${pr.account}`,
      onclick: (e) => { if (!e.target.closest("button") && window.getSelection()?.isCollapsed !== false) openUrl(pr.url); },
      oncontextmenu: (e) => { e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); prMenu(pr, e.clientX, e.clientY); },
    },
    h(
      "button",
      {
        type: "button",
        class: "status-icon",
        title: "",
        "aria-label": `Status: ${st.parts.join(". ")}`,
        "aria-describedby": "status-tooltip",
        onmouseenter: (e) => showStatusTooltip(e.currentTarget, st),
        onmouseleave: (e) => { if (document.activeElement !== e.currentTarget && !e.relatedTarget?.closest?.("#status-tooltip")) hideStatusTooltip(); },
        onfocus: (e) => showStatusTooltip(e.currentTarget, st),
        onblur: (e) => { if (!e.currentTarget.matches(":hover") && !$("status-tooltip").matches(":hover")) hideStatusTooltip(); },
        onclick: (e) => showStatusTooltip(e.currentTarget, st),
      },
      icon(st.sev === "bad" ? "x" : st.sev === "good" ? "check" : "warn", `glyph ${st.sev}`),
    ),
    h(
      "div",
      { class: "main" },
      h("div", { class: "t" }, pr.title),
      h(
        "div",
        { class: "sub" },
        h("img", { class: `provider-icon ${pr.provider}`, src: PROVIDER_ICON[pr.provider], alt: PROVIDER[pr.provider], title: PROVIDER[pr.provider] }),
        h("span", { class: "sub-text" }, `${pr.org}/${pr.repo} · ${numberOf(pr)}`),
      ),
    ),
    h("div", { class: "age", title: `${pr.dateLabel || "Updated"} ${new Date(pr.updated).toLocaleString()}` }, `${pr.dateLabel === "Created" ? "Created " : ""}${ago(pr.updated)}`),
    h("button", { class: "chev", title: open ? "Hide details (Space)" : "Show details (Space)", "aria-expanded": String(open), onclick: () => toggle(pr.key) }, icon("chevron")),
    open ? detail(pr) : null,
  );
}

function showStatusTooltip(target, st) {
  const tip = $("status-tooltip");
  const glyph = st.sev === "bad" ? "x" : st.sev === "good" ? "check" : "warn";
  tip.replaceChildren(
    h("div", { class: "status-tooltip-header" }, icon(glyph, `glyph ${st.sev}`), "Pull request status"),
    ...st.entries.map((e) =>
      h(
        "div",
        { class: "status-tooltip-fact" },
        h("div", { class: "status-tooltip-label" }, e.text),
        e.details.length ? h("ul", { class: "status-tooltip-details" }, e.details.map((d) => h("li", {}, d))) : null,
      ),
    ),
  );
  tip.hidden = false;
  const app = $("app").getBoundingClientRect(), anchor = target.getBoundingClientRect(), b = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(4, Math.min(anchor.right - app.left, app.width - b.width - 4))}px`;
  tip.style.top = `${Math.max(4, Math.min(anchor.top - app.top, app.height - b.height - 4))}px`;
}

const hideStatusTooltip = () => { $("status-tooltip").hidden = true; };
$("status-tooltip").addEventListener("mouseleave", (e) => {
  if (!e.relatedTarget?.closest?.(".status-icon") && !document.activeElement?.matches?.(".status-icon")) hideStatusTooltip();
});
$("list").addEventListener("scroll", hideStatusTooltip);

function detail(pr) {
  const voteText = { approved: "Approved", changes: "Requested changes", suggestions: "Approved with suggestions", waiting: "Waiting for author", commented: "Commented" };
  const stateIcon = { success: ["check", "good"], failure: ["x", "bad"], pending: ["pending", "warn"], unknown: ["unknown", "warn"] };
  const line = (ic, cls, name, val) =>
    h("div", { class: "line" }, ic ? icon(ic, `glyph ${cls}`) : null, h("span", { class: "name", title: name }, name), val ? h("span", { class: "val" }, val) : null);
  const resultLines = (items) => {
    if (!items.length) return line("unknown", "warn", "No status reported");
    const passed = items.filter((i) => i.state === "success").length;
    return [
      ...items.filter((i) => i.state !== "success").map((i) => line(...stateIcon[i.state], i.name, i.note || i.duration)),
      passed ? line("check", "good", `${passed} passed`) : null,
    ];
  };
  return h(
    "div",
    { class: "detail" },
    h(
      "dl",
      { class: "kv" },
      h("dt", {}, "Branch"),
      h("dd", {}, h("code", { title: `${pr.head} → ${pr.base}` }, `${pr.head} → ${pr.base}`)),
      h("dt", {}, "Reviewers"),
      h("dd", {}, pr.reviewers.length ? pr.reviewers.map((r) => line(null, "", r.name + (r.required ? " (required)" : ""), r.vote ? voteText[r.vote] : "Pending")) : line(null, "", "None")),
      pr.policies ? [h("dt", {}, "Policies"), h("dd", {}, resultLines(pr.policies))] : null,
      h("dt", {}, pr.provider === "github" ? "Checks" : "Builds"),
      h("dd", {}, resultLines(pr.checks.items || [])),
    ),
  );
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
  b.replaceChildren(
    icon("warn", "glyph"),
    h(
      "div",
      { class: "body" },
      ...failed.map(([id, p]) =>
        h("div", {}, h("b", {}, `${PROVIDER[id]} needs attention`), h("p", {}, p.message || "The provider could not refresh."),
          p.lastSuccess ? h("p", {}, `Showing cached results from ${ago(p.lastSuccess)}.`) : null, p.fix ? cmd(null, p.fix) : null),
      ),
      h("button", { class: "btn", onclick: () => refresh(true) }, "Retry"),
    ),
  );
  b.hidden = false;
}

function renderFooter() {
  $("updated").textContent = state.loading ? "Refreshing…" : state.loadedAt ? `Updated ${ago(new Date(state.loadedAt).toISOString())}` : "";
  $("filter").textContent = settings.provider === "all" ? "" : `${PROVIDER[settings.provider]} only`;
}

const toggleSwitch = (checked, label, onchange) =>
  h("label", { class: "switch" }, h("input", { type: "checkbox", role: "switch", checked, "aria-label": label, onchange }), h("span"));

function renderAccounts() {
  const accts = state.data?.accounts || [];
  const cards = (provider) =>
    accts.filter((a) => a.provider === provider).map((a) =>
      h(
        "div",
        { class: "card" },
        h("div", { class: "text" }, h("div", {}, a.label), h("div", { class: `desc${a.ok ? "" : " bad"}` }, a.scope)),
        toggleSwitch(a.enabled, `Show pull requests from ${a.label}`, async (e) => {
          const enabled = e.target.checked;
          try {
            if (demo) { a.enabled = enabled; render(); }
            else { await request("toggleAccount", { accountId: a.id, enabled }); await refresh(true); }
          } catch (err) { e.target.checked = !enabled; toast(err.message); }
        }),
        provider === "ado"
          ? h("button", {
              class: "link",
              onclick: async () => {
                try {
                  if (demo) { state.data.accounts = state.data.accounts.filter((i) => i.id !== a.id); render(); }
                  else { await request("removeOrganization", { name: a.label }); await refresh(true); }
                } catch (err) { toast(err.message); }
              },
            }, "Remove")
          : null,
      ),
    );
  const nameInput = h("input", { placeholder: "Organization name", "aria-label": "Organization name", maxlength: "50" });
  const tenantInput = h("input", { placeholder: "Tenant ID or domain (optional)", "aria-label": "Azure tenant ID or domain", maxlength: "255" });
  const form = h(
    "form",
    {
      class: "organization-form",
      onsubmit: async (e) => {
        e.preventDefault();
        const name = nameInput.value.trim(), tenant = tenantInput.value.trim();
        if (!name) return toast("Enter an organization name.");
        try {
          if (demo) {
            state.data.accounts.push({ id: `ado:${name}`, provider: "ado", label: name, ok: true, enabled: true, scope: `dev.azure.com/${name}` });
            state.addingOrganization = false;
            render();
          } else {
            await request("addOrganization", { name, tenant });
            state.addingOrganization = false;
            await refresh(true);
          }
        } catch (err) { toast(err.message); }
      },
    },
    nameInput,
    tenantInput,
    h("div", { class: "actions" }, h("button", { type: "submit", class: "btn accent" }, "Add"), h("button", { type: "button", class: "btn", onclick: () => { state.addingOrganization = false; render(); } }, "Cancel")),
  );

  $("accounts").replaceChildren(
    h("button", { class: "icon-btn back", title: "Back", "aria-label": "Back", onclick: () => { state.view = "list"; render(); } }, icon("back")),
    h("h2", {}, "Settings"),
    h("h3", {}, "GitHub accounts"),
    h("p", { class: "hint" }, "Enabled accounts appear together in your pull request list."),
    ...cards("github"),
    h("button", { class: "link add", onclick: () => copyText("gh auth login", "sign-in command") }, "Copy GitHub sign-in command"),
    h("h3", {}, "Azure DevOps organizations"),
    h("p", { class: "hint" }, "Choose which organizations to include from your az sign-in."),
    ...cards("ado"),
    state.addingOrganization ? form : h("button", { class: "link add", onclick: () => { state.addingOrganization = true; render(); } }, "Add organization"),
  );
}

// ---------- keyboard cursor ----------
const rows = () => [...document.querySelectorAll(".pr")];
const applyCursor = () => rows().forEach((r, i) => r.classList.toggle("cursor", i === state.cursor));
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
  if (e.target.closest?.("select")) return;
  if (!$("menu").hidden) {
    if (e.key === "Escape") { e.preventDefault(); hideMenu(true); }
    else if (e.key === "Tab") hideMenu();
    else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      const buttons = [...$("menu").querySelectorAll("button:not(:disabled)")];
      const idx = buttons.indexOf(document.activeElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (idx + (e.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
    return;
  }
  if (e.key === "Escape") {
    if (!$("status-tooltip").hidden) return hideStatusTooltip();
    if (state.view === "accounts") { state.view = "list"; return render(); }
    if (state.query) { $("search").value = ""; state.query = ""; return render(); }
    if (state.expanded) { state.expanded = null; return renderList(); }
    return send({ type: "hide" });
  }
  if (e.target === $("search")) {
    if (e.key === "ArrowDown") { e.preventDefault(); $("search").blur(); moveCursor(1); }
    return;
  }
  if (e.target.closest?.("input, textarea")) return;
  if (e.target.closest?.("button") && (e.key === "Enter" || e.key === " ")) return;
  if ((e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && currentPr()) {
    e.preventDefault();
    const b = (document.activeElement?.closest?.(".pr") || rows()[state.cursor]).getBoundingClientRect();
    prMenu(currentPr(), b.left + 12, b.top + 12);
  } else if (e.key === "/") { e.preventDefault(); $("search").focus(); }
  else if (e.key === "ArrowDown" || e.key === "j") { e.preventDefault(); moveCursor(1); }
  else if (e.key === "ArrowUp" || e.key === "k") { e.preventDefault(); moveCursor(-1); }
  else if (e.key === "Enter" && currentPr()) { e.preventDefault(); openUrl(currentPr().url); }
  else if (e.key === " " && currentPr()) { e.preventDefault(); toggle(currentPr().key); }
  else if (e.key === "c" && currentPr()) copyText(currentPr().url, "link");
  else if (e.key === "r") refresh(true);
});

// ---------- menus ----------
let menuAnchor;
function showMenu(items, x, y) {
  const m = $("menu");
  const hasChecks = items.some((it) => it.checked != null);
  menuAnchor = document.activeElement;
  hideStatusTooltip();
  m.replaceChildren(
    ...items.map((it) => {
      if (it === "-") return h("hr");
      if (it.header) return h("div", { class: "label" }, it.header);
      return h(
        "button",
        {
          role: it.checked == null ? "menuitem" : "menuitemradio",
          "aria-checked": it.checked == null ? null : String(!!it.checked),
          disabled: it.disabled,
          onclick: () => { hideMenu(true); it.run(); },
        },
        hasChecks ? h("span", { class: "check", "aria-hidden": "true" }, it.checked ? "✓" : "") : null,
        h("span", { class: "menu-text" }, it.label),
        it.kbd ? h("span", { class: "kbd", "aria-hidden": "true" }, it.kbd) : null,
      );
    }),
  );
  m.hidden = false;
  const r = m.getBoundingClientRect(), app = $("app").getBoundingClientRect();
  m.style.left = `${Math.max(4, Math.min(x - app.left, app.width - r.width - 4))}px`;
  m.style.top = `${Math.max(4, Math.min(y - app.top, app.height - r.height - 4))}px`;
  m.querySelector("button:not(:disabled)")?.focus();
}

function hideMenu(restoreFocus = false) {
  $("menu").hidden = true;
  if (restoreFocus && menuAnchor?.isConnected) menuAnchor.focus({ preventScroll: true });
}
document.addEventListener("mousedown", (e) => { if (!e.target.closest(".menu")) hideMenu(); });

const prMenu = (pr, x, y) => showMenu(prMenuItems(pr), x, y);

function prMenuItems(pr) {
  return [
    { label: "Open in browser", kbd: "Enter", run: () => openUrl(pr.url) },
    { label: pr.provider === "github" ? "Open checks" : "Open builds", run: () => openUrl(pr.checksUrl || pr.url) },
    { label: "Open repository", run: () => openUrl(pr.repoUrl) },
    "-",
    { label: "Copy link", kbd: "C", run: () => copyText(pr.url, "link") },
    { label: "Copy branch name", run: () => copyText(pr.head, "branch name") },
    { label: "Copy as Markdown", run: () => copyText(`[${pr.org}/${pr.repo}${numberOf(pr)}: ${pr.title}](${pr.url})`, "Markdown link") },
  ];
}

$("more").addEventListener("click", (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const pick = (p) => () => { settings.provider = p; saveSettings(); state.cursor = -1; render(); };
  const items = [
    { header: "Show" },
    { label: "All", checked: settings.provider === "all", run: pick("all") },
    { label: "GitHub", checked: settings.provider === "github", run: pick("github") },
    { label: "Azure DevOps", checked: settings.provider === "ado", run: pick("ado") },
    "-",
    { label: "Refresh", kbd: "R", run: () => refresh(true) },
    { label: "Settings", run: () => { state.view = "accounts"; render(); } },
  ];
  if (demo)
    items.push(
      "-",
      { header: "Preview state" },
      { label: "Signed in", checked: demoState.mode === "ok", run: () => setDemo("ok") },
      { label: "Azure DevOps expired", checked: demoState.mode === "adoerror", run: () => setDemo("adoerror") },
      { label: "Signed out", checked: demoState.mode === "signedout", run: () => setDemo("signedout") },
      { label: "Nothing open", checked: demoState.mode === "empty", run: () => setDemo("empty") },
    );
  showMenu(items, r.right - 200, r.bottom + 4);
});

$("search").addEventListener("input", (e) => { state.query = e.target.value; state.cursor = -1; render(); });
$("repo-filter").addEventListener("change", (e) => { settings.repo = e.target.value; saveSettings(); state.cursor = -1; render(); });
$("refresh").addEventListener("click", () => refresh(true));

// ---------- loading ----------
function showStatus(text) { const s = $("status"); s.textContent = text; s.hidden = !text; }
let toastTimer;
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 1800);
}

async function refresh(force) {
  if (state.loading) { state.refreshAgain = true; return; }
  state.loading = true;
  $("refresh").classList.add("spinning");
  renderFooter();
  try {
    state.data = await load(force);
    state.loadedAt = Date.now();
    showStatus("");
    send({ type: "badge", count: (state.data?.prs || []).filter((p) => p.role === "author" && bucketOf(p) === "action").length });
  } catch (err) {
    if (err.message === "signedout") { state.data = null; signedOut(); }
    else showStatus(`Couldn't load pull requests. ${err.message}`);
  } finally {
    state.loading = false;
    $("refresh").classList.remove("spinning");
    state.data ? render() : renderFooter();
    if (state.refreshAgain) { state.refreshAgain = false; refresh(true); }
  }
}

const cmd = (who, text) =>
  h("div", { class: "cmd" }, who ? h("span", { class: "who" }, who) : null, h("code", { title: text }, text),
    h("button", { class: "icon-btn", title: "Copy", "aria-label": `Copy ${text}`, onclick: () => copyText(text, "command") }, icon("copy")));

function signedOut() {
  render();
  $("list").replaceChildren(
    h("div", { class: "empty" }, h("div", { class: "big" }, "Sign in to get started"), "Run these in a terminal, then refresh.",
      h("div", { class: "cmds" }, cmd("GitHub", "gh auth login"), cmd("Azure DevOps", "az login --allow-no-subscriptions")),
      h("button", { class: "btn accent", onclick: () => refresh(true) }, "Refresh")),
  );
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
setInterval(() => { if (!document.hidden) refresh(false); }, 5 * 60000);
if (demo) document.body.classList.toggle("demo-frame", !new URLSearchParams(location.search).has("fill"));
send({ type: "clientReady", demo });
render();
refresh(false);

// ---------- demo data (fictional) ----------
function demoData() {
  const t = (mins) => new Date(Date.now() - mins * 60000).toISOString();
  const ck = (items) => {
    const failed = items.filter((i) => i.state === "failure").length, passed = items.filter((i) => i.state === "success").length;
    return { state: !items.length ? "unknown" : failed ? "failure" : passed === items.length ? "success" : "pending", total: items.length, failed, passed, items };
  };
  const pr = (provider, org, repo, number, title, head, updated, extra) => ({
    provider, org, repo, number, title, head, updated, role: "author", base: "main", unresolved: 0, conflicts: false, draft: false,
    account: provider === "github" ? "alex-dev · github.com" : "alex@contoso.com · contoso",
    author: provider === "github" ? "alex-dev" : "Alex Doe",
    key: `${provider}/${org}/${repo}/${number}`,
    url: provider === "github" ? `https://github.com/${org}/${repo}/pull/${number}` : `https://dev.azure.com/contoso/${org}/_git/${repo}/pullrequest/${number}`,
    checksUrl: provider === "github" ? `https://github.com/${org}/${repo}/pull/${number}/checks` : null,
    repoUrl: provider === "github" ? `https://github.com/${org}/${repo}` : `https://dev.azure.com/contoso/${org}/_git/${repo}`,
    ...extra,
  });
  let prs = [
    pr("github", "contoso", "web-portal", 4821, "Fix token refresh race when two tabs sign in", "alex/token-refresh-race", t(12), {
      review: "changes", unresolved: 3, checks: ck([{ name: "build (windows)", state: "success", duration: "4m" }, { name: "e2e (chromium)", state: "failure", duration: "11m" }]),
      reviewers: [{ name: "Priya Shah", vote: "changes", required: true }, { name: "Jordan Kim", vote: "commented" }],
    }),
    pr("ado", "Platform", "deploy-config", 30544, "Raise ingestion worker memory limit for EU region", "users/alex/eu-memory", t(48), {
      review: "pending", checks: ck([{ name: "Deploy-Config-CI", state: "failure", duration: "6m" }]),
      policies: [{ name: "Required reviewers", state: "pending", note: "1 of 2" }, { name: "Build: Deploy-Config-CI", state: "failure", note: "Failed" }, { name: "Linked work item", state: "success", note: "AB#91822" }],
      reviewers: [{ name: "Sam Rivera", vote: null, required: true }],
    }),
    pr("github", "contoso", "cli", 2207, "Support --json output for status command", "alex/status-json", t(25), {
      review: "approved", checks: ck([{ name: "build (windows)", state: "success", duration: "5m" }, { name: "test", state: "success", duration: "6m" }]),
      reviewers: [{ name: "Jordan Kim", vote: "approved" }],
    }),
    pr("github", "contoso", "web-portal", 4830, "Lazy-load the settings panel", "alex/lazy-settings", t(6), {
      review: "pending", checks: ck([{ name: "build (windows)", state: "success", duration: "4m" }, { name: "unit", state: "pending", duration: "running" }]),
      reviewers: [{ name: "Priya Shah", vote: null }],
    }),
    pr("github", "contoso", "docs", 377, "Draft: Architecture overview for the sync service", "alex/sync-arch", t(60 * 50), {
      draft: true, review: "pending", checks: ck([{ name: "markdown-lint", state: "success", duration: "20s" }]), reviewers: [],
    }),
  ].map((item) => ({ ...item, mergeReady: item.review === "approved" && item.checks.state === "success" }));
  if (demoState.mode === "empty") prs = [];
  const adoState = demoState.mode === "adoerror"
    ? { ok: false, message: "The Azure DevOps token expired.", fix: "az login --tenant contoso.onmicrosoft.com", lastSuccess: t(42) }
    : { ok: true };
  return {
    prs,
    providers: { github: { ok: true }, ado: adoState },
    accounts: [
      { id: "gh1", provider: "github", label: "alex-dev · github.com", ok: true, enabled: true, scope: "All accessible repositories" },
      { id: "ado1", provider: "ado", label: "contoso", ok: adoState.ok, enabled: true, scope: "dev.azure.com/contoso", fix: adoState.fix },
    ],
  };
}
