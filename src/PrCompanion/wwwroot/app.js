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
  return new Promise((resolve) => setTimeout(() => resolve(demoData()), force ? 320 : 120));
}

const openUrl = (url) => (demo ? window.open(url, "_blank", "noopener") : send({ type: "open", url }));

async function copyText(text, what, message) {
  try {
    if (demo) {
      if (!navigator.clipboard) throw new Error("Clipboard is unavailable.");
      await navigator.clipboard.writeText(text);
    } else await request("copy", { text });
    toast(message || `Copied ${what}`, message ? 3200 : 1800);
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
function shortAgo(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 45) return "now";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  const d = Math.round(s / 86400);
  return d < 60 ? `${d}d` : `${Math.floor(d / 30)}mo`;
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
  open: "M6 4a2 2 0 0 0-2 2v8c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2v-2.5a.5.5 0 0 0-1 0V14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2.5a.5.5 0 0 0 0-1H6Zm5.5 0a.5.5 0 0 0 0 1h2.8l-4.65 4.65a.5.5 0 0 0 .7.7L15 5.71V8.5a.5.5 0 0 0 1 0v-4a.5.5 0 0 0-.5-.5h-4Z",
  copy: "M8 2a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h6a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8ZM7 4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4ZM4 6a2 2 0 0 1 1-1.73V14.5A2.5 2.5 0 0 0 7.5 17h6.23A2 2 0 0 1 12 18H7.5A3.5 3.5 0 0 1 4 14.5V6Z",
  back: "M9.35 4.15a.5.5 0 0 1 0 .7L4.71 9.5H16.5a.5.5 0 0 1 0 1H4.71l4.64 4.65a.5.5 0 0 1-.7.7l-5.5-5.5a.5.5 0 0 1 0-.7l5.5-5.5a.5.5 0 0 1 .7 0Z",
  close: "M5.28 4.22a.75.75 0 0 0-1.06 1.06L8.94 10l-4.72 4.72a.75.75 0 1 0 1.06 1.06L10 11.06l4.72 4.72a.75.75 0 1 0 1.06-1.06L11.06 10l4.72-4.72a.75.75 0 0 0-1.06-1.06L10 8.94 5.28 4.22Z",
  pr: "M5.5 3a2 2 0 1 0 .5 3.94v6.12a2 2 0 1 0 1 0V6.94A2 2 0 0 0 5.5 3Zm0 1a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm0 10a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm7-9.5H10a.5.5 0 0 0 0 1h2.5A1.5 1.5 0 0 1 14 7v6.06a2 2 0 1 0 1 0V7a2.5 2.5 0 0 0-2.5-2.5ZM14.5 14a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z",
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
    if (pr.role !== "author" || !pr.repoUrl) continue;
    const existing = repos.get(pr.repoUrl);
    if (existing) { existing.count += 1; continue; }
    repos.set(pr.repoUrl, {
      value: pr.repoUrl,
      repo: pr.repo || "",
      org: pr.org || "",
      provider: pr.provider || "github",
      count: 1,
      label: `${pr.repo} · ${pr.org} (${pr.provider === "ado" ? "Azure DevOps" : "GitHub"})`,
    });
  }
  const options = [...repos.values()];
  const counts = new Map();
  for (const o of options) counts.set(o.label, (counts.get(o.label) || 0) + 1);
  for (const o of options) if (counts.get(o.label) > 1) o.label += ` — ${o.value}`;
  return options.sort((a, b) => a.label.localeCompare(b.label));
}

function filterRepositoryOptions(options, query) {
  const q = (query || "").trim().toLowerCase();
  const matched = q
    ? options.filter((o) => [o.repo, o.org, o.label].some((f) => f && f.toLowerCase().includes(q)))
    : [...options];
  return matched.sort((a, b) => {
    if (q) {
      const aStarts = (a.repo || "").toLowerCase().startsWith(q) ? 1 : 0;
      const bStarts = (b.repo || "").toLowerCase().startsWith(q) ? 1 : 0;
      if (aStarts !== bStarts) return bStarts - aStarts;
    }
    if ((b.count || 0) !== (a.count || 0)) return (b.count || 0) - (a.count || 0);
    return a.label.localeCompare(b.label);
  });
}

function providerStatus(data, id) {
  if (!data) return "loading";
  const p = data.providers?.[id];
  if (p?.status) return p.status;
  const accts = (data.accounts || []).filter((a) => a.provider === id);
  if (accts.length) return p?.ok === false ? "error" : "ready";
  if (id === "ado" && p?.ok) return "no_orgs";
  return "signed_out";
}

function needsSetup(data) {
  return !!data && (data.accounts || []).length === 0;
}

function bannerFailures(data) {
  if (!data || needsSetup(data)) return [];
  const accts = data.accounts || [];
  return Object.entries(data.providers || {}).filter(([id, p]) =>
    !p.ok && (p.status === "error" || accts.some((a) => a.provider === id)),
  );
}

function staleProviders(data) {
  if (!data || needsSetup(data)) return [];
  return Object.entries(data.providers || {}).filter(([, p]) => p && p.status === "stale");
}

// ---------- state ----------
const settings = JSON.parse(localStorage.getItem("prc.settings") || "null") || { provider: "all" };
const queryParams = new URLSearchParams(location.search);
const demoState = { mode: queryParams.get("state") || "ok" };
const initialView = (() => {
  const requested = queryParams.get("view");
  if (requested && ["list", "welcome", "setup", "accounts", "help"].includes(requested)) return requested;
  if (demoState.mode === "welcome") return "welcome";
  return "list";
})();
const initialStep = queryParams.get("step") === "ado" ? "ado" : "github";
const state = { data: null, loadedAt: 0, loading: false, query: "", expanded: null, cursor: -1, view: initialView, prevView: "list", setupStep: initialStep, searchOpen: false, panelIndex: -1 };
const saveSettings = () => localStorage.setItem("prc.settings", JSON.stringify(settings));

function openView(view, step) {
  if (state.view !== view && (view === "help" || view === "accounts" || view === "setup" || view === "welcome")) state.prevView = state.view;
  if (step) state.setupStep = step;
  else if (view === "setup") state.setupStep = "github";
  state.view = view;
  render();
}

function closeSubView() {
  state.view = state.prevView && state.prevView !== state.view ? state.prevView : "list";
  render();
}

function completeWelcome(target) {
  localStorage.setItem("prc.welcomed", "1");
  state.setupStep = "github";
  state.view = target || "setup";
  render();
}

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
const TITLES = { list: "My pull requests", setup: "PR Companion", welcome: "PR Companion", accounts: "PR Companion", help: "PR Companion" };

function activeView() {
  if (state.view === "list" && needsSetup(state.data)) {
    return typeof demo !== "undefined" && !demo && !localStorage.getItem("prc.welcomed") ? "welcome" : "setup";
  }
  return state.view;
}

function render() {
  const view = activeView();
  const inWizard = view === "welcome" || view === "setup";
  $("page-title").textContent = TITLES[view] || "PR Companion";
  $("help-btn").setAttribute("aria-pressed", String(view === "help"));
  $("refresh").hidden = inWizard;
  $("list").hidden = view !== "list";
  $("welcome").hidden = view !== "welcome";
  $("setup").hidden = view !== "setup";
  $("accounts").hidden = view !== "accounts";
  $("help").hidden = view !== "help";
  document.querySelector(".foot").hidden = inWizard;
  for (const el of document.querySelectorAll(".filters")) el.hidden = view !== "list";
  if (view !== "list") closeSearchPanel();
  renderSearchControls();
  if (view === "welcome") renderWelcome();
  else if (view === "setup") renderSetup();
  else if (view === "accounts") renderAccounts();
  else if (view === "help") renderHelp();
  else renderList();
  renderBanner(view);
  renderFooter(view);
}

function closeSearchPanel() {
  state.searchOpen = false;
  state.panelIndex = -1;
  $("search-panel").hidden = true;
  $("search").setAttribute("aria-expanded", "false");
}

function openSearchPanel() {
  state.searchOpen = true;
  state.panelIndex = -1;
  renderSearchPanel();
}

function selectProviderFilter(provider) {
  settings.provider = provider;
  if (provider !== "all" && settings.repo) {
    const match = (state.data?.prs || []).find((pr) => pr.role === "author" && pr.repoUrl === settings.repo);
    if (match && match.provider !== provider) settings.repo = "";
  }
  saveSettings();
  state.cursor = -1;
  state.panelIndex = -1;
  render();
}

function selectRepoFilter(option) {
  const next = option && settings.repo !== option.value ? option.value : "";
  settings.repo = next;
  const q = state.query.trim().toLowerCase();
  if (next && q && [option.repo, option.org, option.label].some((f) => f && f.toLowerCase().includes(q))) {
    state.query = "";
    $("search").value = "";
  }
  saveSettings();
  state.cursor = -1;
  closeSearchPanel();
  render();
}

function clearAllFilters() {
  state.query = "";
  $("search").value = "";
  settings.repo = "";
  settings.provider = "all";
  saveSettings();
  state.cursor = -1;
  closeSearchPanel();
  render();
}

function renderSearchControls() {
  const searchWrap = $("search").closest(".search");
  const hasQuery = state.query.length > 0;
  searchWrap.classList.toggle("has-query", hasQuery);
  $("search-clear").hidden = !hasQuery;

  const chipsEl = $("active-filters");
  const chips = [];
  if (settings.provider !== "all") {
    chips.push(
      h("span", { class: "filter-chip" },
        providerBadge(settings.provider),
        h("span", { class: "filter-chip-label" }, PROVIDER[settings.provider] || settings.provider),
        h("button", {
          class: "filter-chip-remove",
          type: "button",
          title: `Remove ${PROVIDER[settings.provider] || settings.provider} filter`,
          "aria-label": `Remove ${PROVIDER[settings.provider] || settings.provider} filter`,
          onclick: () => selectProviderFilter("all"),
        }, icon("close")),
      ),
    );
  }
  if (settings.repo) {
    const allRepos = repositoryOptions(state.data?.prs || []);
    const selected = allRepos.find((o) => o.value === settings.repo);
    const label = selected ? selected.repo : "Selected repository";
    const title = selected ? selected.label : "Selected repository (unavailable)";
    chips.push(
      h("span", { class: "filter-chip", title },
        selected ? providerBadge(selected.provider) : null,
        h("span", { class: "filter-chip-label" }, label),
        h("button", {
          class: "filter-chip-remove",
          type: "button",
          title: `Remove ${label} filter`,
          "aria-label": `Remove ${label} filter`,
          onclick: () => { settings.repo = ""; saveSettings(); state.cursor = -1; render(); },
        }, icon("close")),
      ),
    );
  }
  if (chips.length > 1) {
    chips.push(h("button", { class: "filter-clear-all", type: "button", onclick: clearAllFilters }, "Clear all"));
  }
  chipsEl.hidden = chips.length === 0;
  chipsEl.replaceChildren(...chips);

  if (state.searchOpen) renderSearchPanel();
  else $("search-panel").hidden = true;
}

function renderSearchPanel() {
  const panel = $("search-panel");
  if (!state.searchOpen || activeView() !== "list" || !state.data) {
    panel.hidden = true;
    $("search").setAttribute("aria-expanded", "false");
    return;
  }

  const authored = (state.data.prs || []).filter((pr) => pr.role === "author");
  const ghCount = authored.filter((pr) => pr.provider === "github").length;
  const adoCount = authored.filter((pr) => pr.provider === "ado").length;
  const scopedPrs = authored.filter((pr) => settings.provider === "all" || pr.provider === settings.provider);
  const allOptions = repositoryOptions(scopedPrs);
  const query = state.query.trim();
  const repos = filterRepositoryOptions(allOptions, query);

  const showProviders = !query && ((ghCount > 0 && adoCount > 0) || settings.provider !== "all");
  if (!showProviders && repos.length === 0) {
    panel.hidden = true;
    $("search").setAttribute("aria-expanded", "false");
    return;
  }

  if (state.panelIndex >= repos.length) state.panelIndex = repos.length - 1;

  const sections = [];
  if (showProviders) {
    const pills = [
      { id: "all", label: "All", count: authored.length },
      { id: "github", label: "GitHub", count: ghCount },
      { id: "ado", label: "Azure DevOps", count: adoCount },
    ].filter((p) => p.id === "all" || p.count > 0 || settings.provider === p.id);

    sections.push(
      h("div", { class: "search-panel-section" },
        h("div", { class: "search-panel-head" }, h("span", {}, "Source")),
        h("div", { class: "provider-pills" },
          ...pills.map((p) =>
            h("button", {
              class: `provider-pill${settings.provider === p.id ? " active" : ""}`,
              type: "button",
              onclick: () => selectProviderFilter(p.id),
            },
            p.id !== "all" ? providerBadge(p.id) : null,
            p.label,
            h("span", { class: "pill-count" }, String(p.count))),
          ),
        ),
      ),
    );
  }

  if (repos.length > 0) {
    sections.push(
      h("div", { class: "search-panel-section" },
        h("div", { class: "search-panel-head" },
          h("span", {}, query ? "Matching repositories" : "Repositories"),
          settings.repo
            ? h("button", { class: "link", type: "button", onclick: () => selectRepoFilter(null) }, "Show all")
            : null,
        ),
        h("div", { class: "repo-list" },
          ...repos.map((opt, idx) => {
            const isSelected = settings.repo === opt.value;
            const isActive = idx === state.panelIndex;
            return h("button", {
              class: `repo-option${isSelected ? " selected" : ""}${isActive ? " active" : ""}`,
              type: "button",
              role: "option",
              "aria-selected": String(isSelected),
              title: opt.label,
              onmouseenter: () => { state.panelIndex = idx; updatePanelActive(); },
              onclick: () => selectRepoFilter(opt),
            },
            providerBadge(opt.provider),
            h("span", { class: "repo-option-text" },
              h("span", { class: "repo-option-name" }, opt.repo || opt.label),
              opt.org ? h("span", { class: "repo-option-org" }, opt.org) : null,
            ),
            h("span", { class: "repo-option-count" }, String(opt.count)),
            isSelected ? h("span", { class: "repo-option-check", "aria-hidden": "true" }, "✓") : null);
          }),
        ),
      ),
    );
  }

  panel.replaceChildren(...sections);
  panel.hidden = false;
  $("search").setAttribute("aria-expanded", "true");
}

function updatePanelActive() {
  const opts = [...$("search-panel").querySelectorAll(".repo-option")];
  opts.forEach((el, i) => el.classList.toggle("active", i === state.panelIndex));
  if (state.panelIndex >= 0) opts[state.panelIndex]?.scrollIntoView({ block: "nearest" });
}

function renderList() {
  hideStatusTooltip();
  const list = $("list");
  if (!state.data) { list.replaceChildren(); return; }
  const prs = visiblePrs().sort((a, b) => new Date(b.updated) - new Date(a.updated));
  const groups = MINE_BUCKETS.map((b) => ({ ...b, items: prs.filter((p) => bucketOf(p) === b.id) })).filter((g) => g.items.length);
  if (!groups.length) {
    const accounts = state.data.accounts || [];
    const allDisabled = accounts.length > 0 && accounts.every((a) => !a.enabled);
    if (allDisabled) {
      list.replaceChildren(
        h("div", { class: "empty" },
          h("div", { class: "big" }, "All accounts are turned off"),
          h("p", {}, "Turn on a GitHub account or Azure DevOps organization in Settings to see your pull requests."),
          h("div", { class: "empty-actions" }, h("button", { class: "btn accent", onclick: () => openView("accounts") }, "Open Settings")),
        ),
      );
      return;
    }
    const [big, sub] = state.query
      ? ["No matching pull requests", `Nothing matches "${state.query}".`]
      : settings.repo
        ? ["No matching pull requests", "No open pull requests in this repository."]
        : settings.provider !== "all"
          ? ["No matching pull requests", `No open ${PROVIDER[settings.provider] || settings.provider} pull requests.`]
          : ["You're all caught up", "Open pull requests you create will show up here."];
    const extraActions = [];
    if (state.query || settings.repo || settings.provider !== "all") {
      extraActions.push(h("button", { class: "btn", onclick: clearAllFilters }, "Clear filters"));
    } else {
      const ghCount = accounts.filter((a) => a.provider === "github").length;
      const adoCount = accounts.filter((a) => a.provider === "ado").length;
      if (!adoCount) extraActions.push(h("button", { class: "link", onclick: () => openView("accounts") }, "Add Azure DevOps"));
      else if (!ghCount) extraActions.push(h("button", { class: "link", onclick: () => openView("accounts") }, "Add GitHub"));
    }
    list.replaceChildren(
      h("div", { class: "empty" },
        h("div", { class: "big" }, big),
        h("p", {}, sub),
        extraActions.length ? h("div", { class: "empty-actions" }, ...extraActions) : null,
      ),
    );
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
      "aria-expanded": String(open),
      "data-key": pr.key,
      title: `${PROVIDER[pr.provider]} · ${pr.account}`,
      onclick: (e) => { if (!e.target.closest("button, .detail") && window.getSelection()?.isCollapsed !== false) toggle(pr.key); },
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
    h(
      "div",
      { class: "row-end" },
      h("div", { class: "age", title: `${pr.dateLabel || "Updated"} ${new Date(pr.updated).toLocaleString()}` }, shortAgo(pr.updated)),
      h(
        "button",
        {
          type: "button",
          class: "open-btn",
          title: "Open in browser (Enter)",
          "aria-label": `Open ${pr.title} in browser`,
          onclick: (e) => { e.stopPropagation(); openUrl(pr.url); },
        },
        icon("open"),
      ),
    ),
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

function renderBanner(view = activeView()) {
  const b = $("banner");
  const failed = bannerFailures(state.data);
  if (view !== "list" || !failed.length) { b.hidden = true; return; }
  b.replaceChildren(
    icon("warn", "glyph"),
    h(
      "div",
      { class: "body" },
      ...failed.map(([id, p]) =>
        h("div", {}, h("b", {}, `${PROVIDER[id]} needs attention`), h("p", {}, p.message || "Couldn't refresh right now."),
          p.lastSuccess ? h("p", {}, `Showing saved results from ${ago(p.lastSuccess)}.`) : null, p.fix ? cmd(null, p.fix) : null),
      ),
      h("button", { class: "btn", onclick: () => refresh(true) }, "Retry"),
    ),
  );
  b.hidden = false;
}

function renderFooter(view = activeView()) {
  const updated = $("updated");
  updated.removeAttribute("title");
  if (view === "welcome") {
    updated.textContent = state.loading ? "Checking your accounts…" : "Uses your local sign-in · Ctrl+Alt+P";
    $("filter").textContent = "";
    return;
  }
  const stale = view === "list" && !state.loading ? staleProviders(state.data) : [];
  if (stale.length) {
    const times = stale.map(([, p]) => p.lastSuccess).filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b));
    const when = times[0] ? ago(times[0]) : state.loadedAt ? ago(new Date(state.loadedAt).toISOString()) : "";
    const names = stale.map(([id]) => PROVIDER[id] || id).join(", ");
    const detail = stale.map(([id, p]) => `${PROVIDER[id] || id}: ${p.message || "Refresh delayed."}`).join("\n");
    updated.replaceChildren(
      when ? `Updated ${when} · ` : "",
      h("span", { class: "foot-warn", title: detail }, `${names} retry pending`),
    );
  } else {
    updated.textContent = state.loading ? "Refreshing…" : state.loadedAt ? `Updated ${ago(new Date(state.loadedAt).toISOString())}` : "";
  }
  $("filter").textContent = view === "list" && settings.provider !== "all" ? `${PROVIDER[settings.provider]} only` : "";
}

const INSTALL_URL = {
  github: "https://cli.github.com",
  ado: "https://learn.microsoft.com/cli/azure/install-azure-cli-windows",
};

function statusPill(id) {
  const st = providerStatus(state.data, id);
  const count = (state.data?.accounts || []).filter((a) => a.provider === id && a.enabled).length;
  const spec = {
    loading: ["Checking…", ""],
    ready: [count ? `Connected (${count})` : "Connected", "good"],
    stale: ["Cached · retrying", "warn"],
    no_orgs: ["Add an organization", "warn"],
    signed_out: ["Not signed in", "warn"],
    not_installed: ["Needs CLI", "bad"],
    error: ["Needs attention", "bad"],
  }[st] || ["Unknown", ""];
  return h("span", { class: `pill${spec[1] ? " " + spec[1] : ""}` }, h("span", { class: "dot", "aria-hidden": "true" }), spec[0]);
}

function providerBadge(id, large) {
  return h("img", { class: `provider-icon ${id}${large ? " lg" : ""}`, src: PROVIDER_ICON[id], alt: "", "aria-hidden": "true" });
}

function orgForm(onCancel) {
  const nameInput = h("input", { placeholder: "Organization name (e.g. contoso)", "aria-label": "Organization name", maxlength: "50" });
  const tenantInput = h("input", { placeholder: "Work tenant or domain (optional)", "aria-label": "Azure tenant ID or domain", maxlength: "255" });
  return h(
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
            state.data.providers.ado = { ok: true, status: "ready" };
            state.addingOrganization = false;
            state.view = "list";
            render();
          } else {
            await request("addOrganization", { name, tenant });
            state.addingOrganization = false;
            state.view = "list";
            await refresh(true);
          }
        } catch (err) { toast(err.message); }
      },
    },
    nameInput,
    tenantInput,
    h(
      "div",
      { class: "actions" },
      h("button", { type: "submit", class: "btn accent" }, "Add organization"),
      onCancel ? h("button", { type: "button", class: "btn", onclick: onCancel }, "Cancel") : null,
    ),
  );
}

function wizardDots(activeIndex, centered) {
  return h(
    "div",
    { class: `wizard-dots${centered ? " centered" : ""}`, "aria-label": `Step ${activeIndex + 1} of 3` },
    ...[0, 1, 2].map((i) => h("span", { class: i === activeIndex ? "active" : "" })),
  );
}

function renderWelcome() {
  $("welcome").replaceChildren(
    h(
      "div",
      { class: "wizard-center" },
      h("div", { class: "wizard-mark", "aria-hidden": "true" }, icon("pr")),
      h("h2", {}, "Welcome to PR Companion"),
      h("p", { class: "panel-lead" }, "See your open GitHub and Azure DevOps pull requests right from your taskbar."),
      h("button", { class: "btn accent", onclick: () => completeWelcome("setup") }, "Continue"),
    ),
    wizardDots(0, true),
  );
}

function renderGitHubStep() {
  const st = providerStatus(state.data, "github");
  const accts = (state.data?.accounts || []).filter((a) => a.provider === "github");
  const connected = st === "ready" && accts.length > 0;
  let body;
  if (connected) {
    body = [
      h(
        "div",
        { class: "wizard-connected" },
        icon("check", "glyph good"),
        h("div", {}, h("strong", {}, "GitHub is connected"), h("span", {}, `Signed in as ${accts.map((a) => a.label).join(", ")}`)),
      ),
      h("p", { class: "setup-note" }, "Need a second account later? You can connect more anytime in Settings."),
    ];
  } else if (st === "not_installed") {
    body = [
      h("p", { class: "setup-copy" }, "Install GitHub CLI in Terminal, then sign in:"),
      h("div", { class: "cmds" }, cmd("Install", "winget install GitHub.cli"), cmd("Sign in", "gh auth login")),
      h("div", { class: "wizard-check" },
        h("button", { class: "btn accent", disabled: state.loading, onclick: () => refresh(true) }, state.loading ? "Checking…" : "Check sign-in"),
        h("button", { class: "link", onclick: () => openUrl(INSTALL_URL.github) }, "Download installer"),
      ),
    ];
  } else {
    body = [
      h("p", { class: "setup-copy" }, "Run this command in Terminal and finish signing in through your browser:"),
      h("div", { class: "cmds" }, cmd(null, "gh auth login")),
      h("div", { class: "wizard-check" },
        h("button", { class: "btn accent", disabled: state.loading, onclick: () => refresh(true) }, state.loading ? "Checking…" : "Check sign-in"),
      ),
    ];
  }
  return [
    h(
      "div",
      { class: "wizard-body" },
      h("div", { class: "wizard-kicker" }, "Step 1 of 2 · GitHub"),
      h("div", { class: "wizard-head" }, providerBadge("github", true), h("h2", {}, "Connect GitHub")),
      h("p", { class: "wizard-desc" }, "Sign in to see your open GitHub pull requests."),
      ...body,
    ),
    h(
      "div",
      { class: "wizard-nav" },
      h("div", { class: "nav-left" }, h("button", { class: "btn", onclick: () => { state.view = "welcome"; render(); } }, "Back")),
      wizardDots(1, false),
      h("div", { class: "nav-right" },
        h("button", { class: connected ? "btn accent" : "btn", onclick: () => { state.setupStep = "ado"; state.addingOrganization = false; render(); } }, connected ? "Continue" : "Skip"),
      ),
    ),
  ];
}

function renderAdoStep() {
  const st = providerStatus(state.data, "ado");
  const accts = (state.data?.accounts || []).filter((a) => a.provider === "ado");
  const connected = st === "ready" && accts.length > 0;
  const anyConnected = !needsSetup(state.data);
  let body;
  if (connected) {
    body = [
      h(
        "div",
        { class: "wizard-connected" },
        icon("check", "glyph good"),
        h("div", {}, h("strong", {}, "Azure DevOps is connected"), h("span", {}, `Tracking ${accts.map((a) => a.label).join(", ")}`)),
      ),
      state.addingOrganization
        ? orgForm(() => { state.addingOrganization = false; render(); })
        : h("button", { class: "link add", onclick: () => { state.addingOrganization = true; render(); } }, "Add another organization"),
    ];
  } else if (st === "no_orgs") {
    body = [
      h("p", { class: "setup-copy" }, "You're signed in. Enter the organization name from your dev.azure.com/<org> URL:"),
      orgForm(null),
    ];
  } else if (st === "not_installed") {
    body = [
      h("p", { class: "setup-copy" }, "Install Azure CLI in Terminal, then sign in:"),
      h("div", { class: "cmds" }, cmd("Install", "winget install Microsoft.AzureCLI"), cmd("Sign in", "az login --allow-no-subscriptions")),
      h("div", { class: "wizard-check" },
        h("button", { class: anyConnected ? "btn" : "btn accent", disabled: state.loading, onclick: () => refresh(true) }, state.loading ? "Checking…" : "Check sign-in"),
        h("button", { class: "link", onclick: () => openUrl(INSTALL_URL.ado) }, "Install guide"),
      ),
    ];
  } else {
    body = [
      h("p", { class: "setup-copy" }, "Run this command in Terminal, then check sign-in to add your organization:"),
      h("div", { class: "cmds" }, cmd(null, "az login --allow-no-subscriptions")),
      h("p", { class: "setup-note" }, "Works even if your work account does not have an Azure subscription."),
      h("div", { class: "wizard-check" },
        h("button", { class: anyConnected ? "btn" : "btn accent", disabled: state.loading, onclick: () => refresh(true) }, state.loading ? "Checking…" : "Check sign-in"),
      ),
    ];
  }
  const finishBtn = anyConnected
    ? h("button", { class: "btn accent", onclick: () => { state.view = "list"; render(); } }, "Done")
    : h("button", { class: "btn", disabled: true, title: "Connect GitHub or Azure DevOps first" }, "Done");
  return [
    h(
      "div",
      { class: "wizard-body" },
      h("div", { class: "wizard-kicker" }, "Step 2 of 2 · Azure DevOps"),
      h("div", { class: "wizard-head" }, providerBadge("ado", true), h("h2", {}, "Connect Azure DevOps")),
      h("p", { class: "wizard-desc" }, "Sign in and add your organization to see Azure DevOps pull requests."),
      ...body,
    ),
    h(
      "div",
      { class: "wizard-nav" },
      h("div", { class: "nav-left" }, h("button", { class: "btn", onclick: () => { state.setupStep = "github"; render(); } }, "Back")),
      wizardDots(2, false),
      h("div", { class: "nav-right" }, finishBtn),
    ),
  ];
}

function renderSetup() {
  const children = state.setupStep === "ado" ? renderAdoStep() : renderGitHubStep();
  $("setup").replaceChildren(...children.filter(Boolean));
}

function renderHelp() {
  const kbd = (...keys) => h("span", { class: "kbd-keys" }, ...keys.map((k) => h("kbd", {}, k)));
  const shortcut = (label, ...keys) => h("div", { class: "kbd-row" }, h("span", {}, label), kbd(...keys));
  const ghSt = providerStatus(state.data, "github");
  const adoSt = providerStatus(state.data, "ado");
  const missingCli = ghSt === "not_installed" || adoSt === "not_installed";
  $("help").replaceChildren(
    h("button", { class: "icon-btn back", title: "Back", "aria-label": "Back", onclick: closeSubView }, icon("back")),
    h("h2", {}, "User guide"),
    h("p", { class: "panel-lead" }, "How to connect your accounts, read PR status, and move faster."),
    h(
      "div",
      { class: "help-section" },
      h("h3", {}, "1. Connect your accounts"),
      h(
        "div",
        { class: "probe-strip" },
        h("div", { class: "probe-row" }, providerBadge("github"), h("span", { class: "probe-name" }, "GitHub"), statusPill("github")),
        h("div", { class: "probe-row" }, providerBadge("ado"), h("span", { class: "probe-name" }, "Azure DevOps"), statusPill("ado")),
      ),
      h(
        "div",
        { class: "cmds" },
        ghSt === "not_installed" ? cmd("Install gh", "winget install GitHub.cli") : null,
        cmd("GitHub", "gh auth login"),
        adoSt === "not_installed" ? cmd("Install az", "winget install Microsoft.AzureCLI") : null,
        cmd("Azure", "az login --allow-no-subscriptions"),
      ),
      h("p", { class: "setup-note" }, "GitHub picks up all signed-in accounts automatically, including work and Enterprise accounts. For Azure DevOps, add each organization you want to track in Settings."),
      h(
        "div",
        { class: "help-actions" },
        h("button", { class: "btn", onclick: () => openView("setup") }, missingCli ? "Install & sign-in steps" : "Sign-in steps"),
        h("button", { class: "btn", onclick: () => openView("accounts") }, "Open Settings"),
      ),
    ),
    h(
      "div",
      { class: "help-section" },
      h("h3", {}, "2. Read pull request status"),
      h(
        "ul",
        { class: "help-list" },
        h("li", {}, icon("x", "glyph bad"), h("div", {}, h("strong", {}, "Needs your action: "), "Failing checks or policies, requested changes, merge conflicts, or unresolved comments.")),
        h("li", {}, icon("warn", "glyph warn"), h("div", {}, h("strong", {}, "Waiting or draft: "), "Checks still running, waiting on reviewers, or still in draft.")),
        h("li", {}, icon("check", "glyph good"), h("div", {}, h("strong", {}, "Ready to merge: "), "Approved with all checks and policies passing.")),
      ),
      h("p", { class: "setup-note" }, "Hover or click a status icon on any PR to see every blocker and failing check."),
    ),
    h(
      "div",
      { class: "help-section" },
      h("h3", {}, "3. Work with pull requests"),
      h(
        "ul",
        { class: "help-bullets" },
        h("li", {}, h("strong", {}, "See details: "), "Click any row to inspect branch, reviewers, policies, and checks."),
        h("li", {}, h("strong", {}, "Open in browser: "), "Hover a row and click the open button, or press Enter."),
        h("li", {}, h("strong", {}, "Quick actions: "), "Right-click any row to open checks, visit the repo, or copy the link, branch, or Markdown."),
        h("li", {}, h("strong", {}, "Filter your list: "), "Search by title, repo, branch, or PR number, pick a repo, or switch providers in More (⋯)."),
      ),
    ),
    h(
      "div",
      { class: "help-section" },
      h("h3", {}, "4. Keyboard shortcuts"),
      h(
        "div",
        { class: "kbd-table" },
        shortcut("Open or hide PR Companion", "Ctrl", "Alt", "P"),
        shortcut("Search pull requests", "/"),
        shortcut("Move selection", "↑", "↓", "J", "K"),
        shortcut("Expand or collapse details", "Space"),
        shortcut("Open selected PR in browser", "Enter"),
        shortcut("Copy selected PR link", "C"),
        shortcut("Refresh now", "R"),
        shortcut("Open user guide", "?"),
        shortcut("Close menu, panel, or flyout", "Esc"),
      ),
    ),
    h(
      "div",
      { class: "help-section" },
      h("h3", {}, "5. Privacy"),
      h("p", { class: "setup-copy" }, "Everything runs locally on your PC. PR Companion uses your existing GitHub CLI and Azure CLI sessions and never stores passwords or tokens."),
      h(
        "div",
        { class: "help-actions" },
        h("button", { class: "link", onclick: () => openView("welcome") }, "Run setup walkthrough"),
      ),
    ),
  );
}

const toggleSwitch = (checked, label, onchange) =>
  h("label", { class: "switch" }, h("input", { type: "checkbox", role: "switch", checked, "aria-label": label, onchange }), h("span"));

function renderAccounts() {
  const accts = state.data?.accounts || [];
  const ghAccounts = accts.filter((a) => a.provider === "github");
  const adoAccounts = accts.filter((a) => a.provider === "ado");
  const ghStatus = providerStatus(state.data, "github");
  const adoStatus = providerStatus(state.data, "ado");

  const cards = (list, provider) =>
    list.map((a) =>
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

  const ghEmptyHelper = !ghAccounts.length
    ? h("div", { class: "inline-setup" },
        h("p", { class: "setup-copy" }, ghStatus === "not_installed" ? "Install GitHub CLI to sign in and show your GitHub pull requests." : "Sign in with GitHub CLI to show your GitHub pull requests here."),
        ghStatus === "not_installed" ? cmd("Install", "winget install GitHub.cli") : null,
        cmd("Sign in", "gh auth login"),
        h("div", { class: "setup-links" },
          h("button", { class: "link", onclick: () => refresh(true) }, "Check sign-in"),
          ghStatus === "not_installed" ? h("button", { class: "link", onclick: () => openUrl(INSTALL_URL.github) }, "Download from cli.github.com") : null,
        ),
      )
    : null;

  const adoEmptyHelper = !adoAccounts.length && (adoStatus === "not_installed" || adoStatus === "signed_out")
    ? h("div", { class: "inline-setup" },
        h("p", { class: "setup-copy" }, adoStatus === "not_installed" ? "Install Azure CLI to sign in and show your Azure DevOps pull requests." : "Sign in with Azure CLI, then add each organization you want to track."),
        adoStatus === "not_installed" ? cmd("Install", "winget install Microsoft.AzureCLI") : null,
        cmd("Sign in", "az login --allow-no-subscriptions"),
        h("div", { class: "setup-links" },
          h("button", { class: "link", onclick: () => refresh(true) }, "Check sign-in"),
          adoStatus === "not_installed" ? h("button", { class: "link", onclick: () => openUrl(INSTALL_URL.ado) }, "Install guide") : null,
        ),
      )
    : null;

  $("accounts").replaceChildren(
    ...[
      h("button", { class: "icon-btn back", title: "Back", "aria-label": "Back", onclick: closeSubView }, icon("back")),
      h("h2", {}, "Settings"),
      h("div", { class: "setup-head", style: { "margin-top": "18px" } }, providerBadge("github"), h("h3", {}, "GitHub accounts"), statusPill("github")),
      h("p", { class: "hint" }, "Turn accounts on or off to choose which GitHub pull requests show up in your list."),
      ...cards(ghAccounts, "github"),
      ghEmptyHelper,
      ghAccounts.length
        ? h("button", { class: "link add", onclick: () => copyText("gh auth login", "sign-in command", "Copied gh auth login — run it in Terminal, then click Refresh.") }, "Connect another GitHub account")
        : null,
      h("div", { class: "setup-head", style: { "margin-top": "20px" } }, providerBadge("ado"), h("h3", {}, "Azure DevOps organizations"), statusPill("ado")),
      h("p", { class: "hint" }, "Add your Azure DevOps organizations to see pull requests from those teams."),
      ...cards(adoAccounts, "ado"),
      adoEmptyHelper,
      state.addingOrganization ? orgForm(() => { state.addingOrganization = false; render(); }) : h("button", { class: "link add", onclick: () => { state.addingOrganization = true; render(); } }, "Add organization"),
    ].filter(Boolean),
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
    if (!$("search-panel").hidden) { e.preventDefault(); return closeSearchPanel(); }
    if (state.view === "accounts" || state.view === "help" || ((state.view === "setup" || state.view === "welcome") && !needsSetup(state.data))) return closeSubView();
    if (state.query) { $("search").value = ""; state.query = ""; return render(); }
    if (state.expanded) { state.expanded = null; return renderList(); }
    return send({ type: "hide" });
  }
  if (e.target === $("search")) {
    const panelVisible = !$("search-panel").hidden;
    const opts = panelVisible ? [...$("search-panel").querySelectorAll(".repo-option")] : [];
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (opts.length) {
        state.panelIndex = (state.panelIndex + 1) % opts.length;
        updatePanelActive();
      } else {
        closeSearchPanel();
        $("search").blur();
        moveCursor(1);
      }
    } else if (e.key === "ArrowUp" && opts.length) {
      e.preventDefault();
      state.panelIndex = state.panelIndex <= 0 ? opts.length - 1 : state.panelIndex - 1;
      updatePanelActive();
    } else if (e.key === "Enter" && panelVisible) {
      if (state.panelIndex >= 0 && opts[state.panelIndex]) {
        e.preventDefault();
        opts[state.panelIndex].click();
      } else {
        closeSearchPanel();
      }
    } else if (e.key === "Backspace" && !$("search").value) {
      if (settings.repo) {
        e.preventDefault();
        settings.repo = "";
        saveSettings();
        state.cursor = -1;
        render();
      } else if (settings.provider !== "all") {
        e.preventDefault();
        selectProviderFilter("all");
      }
    }
    return;
  }
  if (e.target.closest?.("input, textarea")) return;
  if (e.target.closest?.("button") && (e.key === "Enter" || e.key === " ")) return;
  if (e.key === "?") { e.preventDefault(); return state.view === "help" ? closeSubView() : openView("help"); }
  if (activeView() !== "list") {
    if (e.key === "r") refresh(true);
    return;
  }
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
  const pick = (p) => () => selectProviderFilter(p);
  const items = [
    { header: "Show" },
    { label: "All", checked: settings.provider === "all", run: pick("all") },
    { label: "GitHub", checked: settings.provider === "github", run: pick("github") },
    { label: "Azure DevOps", checked: settings.provider === "ado", run: pick("ado") },
    "-",
    { label: "Refresh", kbd: "R", run: () => refresh(true) },
    { label: "Settings", run: () => openView("accounts") },
    { label: "User guide", kbd: "?", run: () => openView("help") },
    { label: "Setup walkthrough", run: () => openView("welcome") },
  ];
  if (demo)
    items.push(
      "-",
      { header: "Preview state" },
      { label: "Welcome (first run)", checked: demoState.mode === "welcome", run: () => setDemo("welcome", "welcome") },
      { label: "Signed in", checked: demoState.mode === "ok", run: () => setDemo("ok", "list") },
      { label: "Not signed in", checked: demoState.mode === "signedout", run: () => setDemo("signedout", "list") },
      { label: "CLIs not installed", checked: demoState.mode === "nocli", run: () => setDemo("nocli", "list") },
      { label: "Azure signed in, no org", checked: demoState.mode === "noorg", run: () => setDemo("noorg", "list") },
      { label: "Azure DevOps expired", checked: demoState.mode === "adoerror", run: () => setDemo("adoerror", "list") },
      { label: "Nothing open", checked: demoState.mode === "empty", run: () => setDemo("empty", "list") },
    );
  showMenu(items, r.right - 200, r.bottom + 4);
});

$("search").addEventListener("focus", () => openSearchPanel());
$("search").addEventListener("click", () => { if (!state.searchOpen) openSearchPanel(); });
$("search").addEventListener("blur", () => closeSearchPanel());
$("search").addEventListener("input", (e) => {
  state.query = e.target.value;
  state.cursor = -1;
  state.searchOpen = true;
  state.panelIndex = -1;
  render();
});
$("search-clear").addEventListener("click", () => {
  state.query = "";
  $("search").value = "";
  state.cursor = -1;
  render();
  $("search").focus();
});
$("search-panel").addEventListener("mousedown", (e) => e.preventDefault());
document.addEventListener("mousedown", (e) => { if (!e.target.closest(".filters")) closeSearchPanel(); });
$("refresh").addEventListener("click", () => refresh(true));
$("help-btn").addEventListener("click", () => (activeView() === "help" ? closeSubView() : openView("help")));

// ---------- loading ----------
function showStatus(text) { const s = $("status"); s.textContent = text; s.hidden = !text; }
let toastTimer;
function toast(text, ms = 1800) {
  const t = $("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

async function refresh(force) {
  if (state.loading) { state.refreshAgain = true; return; }
  state.loading = true;
  $("refresh").classList.add("spinning");
  renderFooter();
  if (activeView() === "setup") renderSetup();
  try {
    state.data = await load(force);
    state.loadedAt = Date.now();
    showStatus("");
    send({ type: "badge", count: (state.data?.prs || []).filter((p) => p.role === "author" && bucketOf(p) === "action").length });
  } catch (err) {
    showStatus(`Couldn't load pull requests. ${err.message}`);
  } finally {
    state.loading = false;
    $("refresh").classList.remove("spinning");
    render();
    if (state.refreshAgain) { state.refreshAgain = false; refresh(true); }
  }
}

const cmd = (who, text) =>
  h("div", { class: "cmd" }, who ? h("span", { class: "who" }, who) : null, h("code", { title: text }, text),
    h("button", { class: "icon-btn", title: "Copy", "aria-label": `Copy ${text}`, onclick: () => copyText(text, "command") }, icon("copy")));

let lastShown = 0;
function onShown() {
  closeSearchPanel();
  if (Date.now() - state.loadedAt > 60000) refresh(false);
  else renderFooter();
  if (Date.now() - lastShown > 5 * 60000) { state.expanded = null; state.cursor = -1; render(); }
  lastShown = Date.now();
}

function setDemo(mode, view) {
  demoState.mode = mode;
  if (view) state.view = view;
  const u = new URL(location.href);
  u.searchParams.set("state", mode);
  u.searchParams.delete("view");
  history.replaceState(null, "", u);
  refresh(true);
}

setInterval(renderFooter, 30000);
setInterval(() => { if (!document.hidden) refresh(false); }, 5 * 60000);
if (new URLSearchParams(location.search).has("dev") && $("dev-badge")) $("dev-badge").hidden = false;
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
  if (demoState.mode === "signedout") {
    return {
      prs: [],
      providers: {
        github: { ok: false, status: "signed_out", message: "No GitHub accounts are signed in.", fix: "gh auth login" },
        ado: { ok: true, status: "signed_out", message: "Azure CLI is not signed in.", fix: "az login --allow-no-subscriptions" },
      },
      accounts: [],
    };
  }
  if (demoState.mode === "nocli") {
    return {
      prs: [],
      providers: {
        github: { ok: false, status: "not_installed", message: "GitHub CLI (gh) is not installed.", fix: "winget install GitHub.cli" },
        ado: { ok: true, status: "not_installed", message: "Azure CLI (az) is not installed.", fix: "winget install Microsoft.AzureCLI" },
      },
      accounts: [],
    };
  }
  if (demoState.mode === "noorg") {
    return {
      prs: [],
      providers: {
        github: { ok: false, status: "signed_out", message: "No GitHub accounts are signed in.", fix: "gh auth login" },
        ado: { ok: true, status: "no_orgs", message: "No Azure DevOps organizations added yet." },
      },
      accounts: [],
    };
  }
  if (demoState.mode === "empty") prs = [];
  const adoState = demoState.mode === "adoerror"
    ? { ok: false, status: "error", message: "The Azure DevOps token expired.", fix: "az login --tenant contoso.onmicrosoft.com", lastSuccess: t(42) }
    : { ok: true, status: "ready" };
  return {
    prs,
    providers: { github: { ok: true, status: "ready" }, ado: adoState },
    accounts: [
      { id: "gh1", provider: "github", label: "alex-dev · github.com", ok: true, enabled: true, scope: "All repositories" },
      { id: "ado1", provider: "ado", label: "contoso", ok: adoState.ok, enabled: true, scope: "dev.azure.com/contoso", fix: adoState.fix },
    ],
  };
}
