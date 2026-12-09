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

function load(force, options = {}) {
  if (!demo) {
    return request("load", {
      force: !!force,
      refreshAuth: !!options.refreshAuth,
      provider: options.provider || "all",
    });
  }
  return new Promise((resolve) => setTimeout(() => resolve(demoData()), force ? 320 : 120));
}

function loadPrDetails(pr) {
  if (!demo) {
    return request("loadPrDetails", {
      provider: pr.provider,
      account: pr.account,
      host: pr.host || "",
      org: pr.org,
      projectId: pr.projectId || "",
      repo: pr.repo,
      number: pr.number,
    });
  }
  return new Promise((resolve) => setTimeout(() => resolve(demoPrDetails(pr)), 240));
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
    else if (m.type === "backgroundRefresh") onBackgroundRefresh();
    else if (m.type === "shown") onShown();
    else if (m.type === "updateAvailable") receiveUpdate(m.update);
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
  search: "M8.5 3a5.5 5.5 0 0 1 4.38 8.83l4.15 4.15a.75.75 0 0 1-1.06 1.06l-4.15-4.15A5.5 5.5 0 1 1 8.5 3Zm0 1.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
  chevron: "M5.22 7.22a.75.75 0 0 1 1.06 0L10 10.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 8.28a.75.75 0 0 1 0-1.06Z",
  pr: "M5.5 3a2 2 0 1 0 .5 3.94v6.12a2 2 0 1 0 1 0V6.94A2 2 0 0 0 5.5 3Zm0 1a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm0 10a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm7-9.5H10a.5.5 0 0 0 0 1h2.5A1.5 1.5 0 0 1 14 7v6.06a2 2 0 1 0 1 0V7a2.5 2.5 0 0 0-2.5-2.5ZM14.5 14a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z",
  branch: "M6 3a2 2 0 1 0 .5 3.94v6.12a2 2 0 1 0 1 0V11.5h2A3.5 3.5 0 0 0 13 8V6.94a2 2 0 1 0-1 0V8a2.5 2.5 0 0 1-2.5 2.5h-2V6.94A2 2 0 0 0 6 3Zm0 1a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm0 10a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm6.5-10a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z",
  people: "M8 5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM6.5 7.5a1.5 1.5 0 1 1 3 0 1.5 1.5 0 0 1-3 0ZM13.5 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm-1 2a1 1 0 1 1 2 0 1 1 0 0 1-2 0ZM3 14.5A2.5 2.5 0 0 1 5.5 12h5a2.5 2.5 0 0 1 2.5 2.5v.5a.5.5 0 0 1-1 0v-.5A1.5 1.5 0 0 0 10.5 13h-5A1.5 1.5 0 0 0 4 14.5v.5a.5.5 0 0 1-1 0v-.5Zm11-2a2 2 0 0 1 2 2v.5a.5.5 0 0 1-1 0v-.5a1 1 0 0 0-1-1h-.5a.5.5 0 0 1 0-1h.5Z",
  comment: "M4.5 4A2.5 2.5 0 0 0 2 6.5v6A2.5 2.5 0 0 0 4.5 15h1.5v2.25a.5.5 0 0 0 .82.38L9.97 15h5.53A2.5 2.5 0 0 0 18 12.5v-6A2.5 2.5 0 0 0 15.5 4h-11ZM3 6.5A1.5 1.5 0 0 1 4.5 5h11A1.5 1.5 0 0 1 17 6.5v6a1.5 1.5 0 0 1-1.5 1.5H9.8a.5.5 0 0 0-.32.12L7 16.18V14.5a.5.5 0 0 0-.5-.5h-2A1.5 1.5 0 0 1 3 12.5v-6Z",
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
// Unknown check or policy state never counts as passing; the PR stays in "Open".
const MINE_BUCKETS = [
  { id: "ready", title: "Ready to merge" },
  { id: "open", title: "Open" },
  { id: "draft", title: "Drafts" },
];
const REVIEW_BUCKETS = [
  { id: "direct", title: "Direct requests" },
  { id: "group", title: "Team & group requests" },
  { id: "reviewed", title: "Reviewed by you" },
  { id: "draft", title: "Drafts" },
];
function needsAction(pr) {
  return pr.checks.state === "failure" || pr.review === "changes" || pr.conflicts || pr.unresolved > 0 || pr.policies?.some((p) => p.state === "failure");
}
function bucketOf(pr) {
  if (pr.draft) return "draft";
  if (needsAction(pr)) return "open";
  const policiesOk = !pr.policies || pr.policies.every((p) => p.state === "success");
  return pr.mergeReady && pr.review === "approved" && pr.checks.state === "success" && policiesOk ? "ready" : "open";
}
function reviewBucketOf(pr) {
  if (pr.draft) return "draft";
  if (pr.myVote) return "reviewed";
  return pr.reviewAssignment === "group" ? "group" : "direct";
}
function compactGroupName(name) {
  return name.slice(name.lastIndexOf("\\") + 1).trim() || name;
}
function reviewRequestGroups(prs) {
  const groups = new Map();
  for (const pr of prs) {
    const names = [...new Set((pr.requestedGroups || []).filter((name) => name && name.trim()))];
    for (const name of names.length ? names : [null]) {
      const id = `team:${JSON.stringify([pr.provider, pr.account, name])}`;
      if (!groups.has(id)) {
        const title = name ? compactGroupName(name) : "Team & group requests";
        const context = `${PROVIDER[pr.provider]} · ${pr.account}`;
        groups.set(id, { id, title, context, fullTitle: `${name || title}\n${context}`, collapsed: true, items: [] });
      }
      groups.get(id).items.push(pr);
    }
  }
  return [...groups.values()].sort((a, b) => a.title.localeCompare(b.title) || a.context.localeCompare(b.context));
}
function unreviewedCount(prs) {
  return (prs || []).filter((pr) => pr.role === "reviewer" && !pr.draft && !pr.myVote && !pr.groupApproved).length;
}
function normalizeHiddenRule(rule) {
  if (!rule || !rule.type) return null;
  const type = String(rule.type).trim().toLowerCase();
  if (type !== "author" && type !== "repository") return null;
  const match = String(rule.match || "").trim().toLowerCase() === "contains" ? "contains" : "exact";
  if (type === "repository" && match === "contains") return null;
  const scope = match === "contains" || String(rule.scope || "").trim().toLowerCase() === "review" ? "review" : "all";
  const provider = String(rule.provider || "").trim().toLowerCase();
  const value = String(rule.value || "").trim().replace(type === "repository" ? /\/+$/ : /^$/, "");
  if (!value) return null;
  const account = type === "author" && rule.account ? String(rule.account).trim() : "";
  const out = {
    type,
    match,
    scope,
    provider,
    value,
    label: String(rule.label || value).trim(),
  };
  if (account) out.account = account;
  if (type === "author" && match === "exact" && rule.authorId) out.authorId = String(rule.authorId).trim();
  if (type === "author" && match === "exact" && rule.authorUniqueName) out.authorUniqueName = String(rule.authorUniqueName).trim();
  return out;
}
function hiddenRuleFor(pr, type) {
  return type === "author"
    ? {
        type,
        match: "exact",
        scope: "all",
        provider: pr.provider,
        account: pr.account,
        value: pr.author,
        label: pr.author,
        ...(pr.authorId ? { authorId: pr.authorId } : {}),
        ...(pr.authorUniqueName ? { authorUniqueName: pr.authorUniqueName } : {}),
      }
    : { type, match: "exact", scope: "all", provider: pr.provider, value: pr.repoUrl, label: `${pr.org}/${pr.repo}` };
}
function hiddenRuleKey(rule) {
  const type = String(rule?.type || "").trim().toLowerCase();
  const match = String(rule?.match || "").trim().toLowerCase() === "contains" ? "contains" : "exact";
  const scope = match === "contains" || String(rule?.scope || "").trim().toLowerCase() === "review" ? "review" : "all";
  const provider = String(rule?.provider || "").trim().toLowerCase();
  const account = type === "author" ? String(rule?.account || "").trim().toLowerCase() : "";
  const value = String(rule?.value || "").trim().replace(type === "repository" ? /\/+$/ : /^$/, "").toLowerCase();
  return JSON.stringify([type, match, scope, provider, account, value]);
}
function isPrHidden(pr, rules) {
  return (rules || []).some((raw) => {
    const rule = normalizeHiddenRule(raw);
    if (!rule) return false;
    if (rule.scope === "review" && pr.role !== "reviewer") return false;
    if (rule.provider && rule.provider !== String(pr.provider || "").toLowerCase()) return false;
    if (rule.type === "repository") {
      return !!rule.provider && String(pr.repoUrl || "").trim().replace(/\/+$/, "").toLowerCase() === rule.value.toLowerCase();
    }
    if (rule.account && rule.account.toLowerCase() !== String(pr.account || "").toLowerCase()) return false;
    if (rule.match === "contains") {
      const needle = rule.value.toLowerCase();
      return String(pr.author || "").toLowerCase().includes(needle)
        || String(pr.authorUniqueName || "").toLowerCase().includes(needle);
    }
    if (!rule.provider || !rule.account) return false;
    if (rule.authorId && pr.authorId && rule.authorId.toLowerCase() === String(pr.authorId).toLowerCase()) return true;
    if (rule.authorUniqueName && pr.authorUniqueName && rule.authorUniqueName.toLowerCase() === String(pr.authorUniqueName).toLowerCase()) return true;
    return String(pr.author || "").toLowerCase() === rule.value.toLowerCase();
  });
}
function badgeCount(prs) {
  return prs.filter((pr) => pr.role === "author" ? !pr.draft && needsAction(pr)
    : pr.role === "reviewer" && !pr.draft && !pr.myVote && pr.reviewAssignment !== "group").length;
}

const n = (count, word, plural) => `${count} ${count === 1 ? word : plural || word + "s"}`;
function status(pr) {
  const parts = [], entries = [];
  const add = (text, items = []) => {
    const details = items.map((item) => item.name).filter(Boolean);
    parts.push(text + (details.length ? `: ${details.join(", ")}` : ""));
    entries.push({ text, details });
  };
  const c = pr.checks || { state: "unknown", total: 0, failed: 0, passed: 0, items: [] };
  if (pr.role === "reviewer") {
    const myVoteLabels = {
      approved: "You approved",
      suggestions: "You approved with suggestions",
      waiting: "Waiting on author",
      changes: "You requested changes",
      commented: "You commented",
    };
    if (pr.myVote && myVoteLabels[pr.myVote]) add(myVoteLabels[pr.myVote]);
    if (pr.reviewAssignment === "group") {
      const groups = (pr.requestedGroups || []).filter(Boolean);
      add(groups.length ? "Requested via group" : "Requested via team or group", groups.map((name) => ({ name })));
      if (pr.groupApproved && !pr.myVote) add("Already approved by a teammate");
    } else if (!pr.myVote) {
      add(pr.draft ? "Draft — requested directly" : "Waiting on your review");
    }
    if (pr.conflicts) add("Merge conflicts");
    if (c.state === "failure") add(c.total > 0 ? `${c.failed} of ${n(c.total, "check")} failed` : "Checks failed", (c.items || []).filter((i) => i.state === "failure"));
    if (c.state === "pending") add(c.total > 0 ? `${n(c.total - c.passed, "check")} running` : "Checks running");
    const failedPolicies = pr.policies?.filter((p) => p.state === "failure") || [];
    const pendingPolicies = pr.policies?.filter((p) => p.state === "pending") || [];
    if (failedPolicies.length) add(`${n(failedPolicies.length, "policy", "policies")} failed`, failedPolicies);
    if (pendingPolicies.length) add(`${n(pendingPolicies.length, "policy", "policies")} pending`, pendingPolicies);
    if (pr.draft && pr.myVote) add("Draft");
    const bad = pr.myVote === "changes" || pr.conflicts;
    const good = !bad && (pr.myVote === "approved" || pr.myVote === "suggestions" || pr.groupApproved);
    return { sev: bad ? "bad" : good ? "good" : "warn", icon: bad ? "x" : good ? "check" : "pending", parts, entries };
  }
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

function repositoryOptions(prs, role = "author") {
  const repos = new Map();
  for (const pr of prs) {
    if (pr.role !== role || !pr.repoUrl) continue;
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
const initialTab = queryParams.get("tab") === "review" ? "review" : "mine";
const state = {
  data: null, loadedAt: 0, loading: false, query: "", expanded: null, cursor: -1,
  view: initialView, prevView: "list", setupStep: initialStep, searchOpen: false, panelIndex: -1,
  tab: initialTab,
  settingsPage: null,
  collapsedBuckets: { "review:reviewed": true, "review:draft": true },
  nudgeDismissed: localStorage.getItem("prc.adoGroupNudgeDismissed") === "1",
  recheckAuth: false,
  pendingRefresh: null,
  rulesRevision: 0,
  pendingRuleEdits: 0,
  hiddenRuleScope: "all",
};
const prDetailsCache = new Map();
const prDetailsInFlight = new Map();
const prDetailsErrors = new Map();
const prDetailKey = (pr) => `${pr.key}|${pr.updated}`;

function applyCachedDetails(prs) {
  for (const pr of prs || []) {
    if (pr.detailsLoaded !== false) continue;
    const cached = prDetailsCache.get(prDetailKey(pr));
    if (!cached) continue;
    pr.checks = cached.checks;
    pr.policies = cached.policies ?? pr.policies;
    pr.detailsLoaded = true;
  }
}
const isHostApp = () => typeof demo !== "undefined" && !demo && typeof request === "function";
const saveSettings = () => {
  const payload = isHostApp() ? { ...settings, hiddenRules: undefined } : settings;
  localStorage.setItem("prc.settings", JSON.stringify(payload));
};
const activeRole = () => (state.tab === "review" ? "reviewer" : "author");

function setTab(tab) {
  if (state.tab === tab) return;
  state.tab = tab;
  state.expanded = null;
  state.cursor = -1;
  closeSearchPanel();
  if (settings.repo) {
    const role = activeRole();
    const stillExists = (state.data?.prs || []).some((pr) => pr.role === role && pr.repoUrl === settings.repo);
    if (!stillExists) { settings.repo = ""; saveSettings(); }
  }
  render();
}

function openView(view, step) {
  if (view === "accounts") state.settingsPage = null;
  if (state.view !== view && (view === "help" || view === "accounts" || view === "setup" || view === "welcome")) state.prevView = state.view;
  if (step) state.setupStep = step;
  else if (view === "setup") state.setupStep = "github";
  state.view = view;
  render();
}

function closeSubView() {
  if (state.view === "accounts" && state.settingsPage) {
    state.settingsPage = null;
    renderAccounts();
    return;
  }
  state.view = state.prevView && state.prevView !== state.view ? state.prevView : "list";
  render();
}

function completeWelcome(target) {
  localStorage.setItem("prc.welcomed", "1");
  state.setupStep = "github";
  state.view = target || "setup";
  render();
}

let ruleRefreshTimer = null;
function scheduleRuleRefresh(provider) {
  if (!isHostApp() || typeof refresh !== "function") return;
  clearTimeout(ruleRefreshTimer);
  ruleRefreshTimer = setTimeout(() => {
    ruleRefreshTimer = null;
    refresh(false, { provider: provider || "all" });
  }, 2200);
}

function availablePrs() {
  return (state.data?.prs || []).filter((pr) => !isPrHidden(pr, settings.hiddenRules));
}
function addHiddenRule(rule) {
  const normalized = normalizeHiddenRule(rule);
  if (!normalized) return;
  const key = hiddenRuleKey(normalized);
  const previous = settings.hiddenRules || [];
  const exists = previous.some((item) => hiddenRuleKey(item) === key);
  if (!exists) {
    settings.hiddenRules = [...previous, normalized];
    if (!isHostApp()) saveSettings();
  }
  state.expanded = null;
  state.cursor = -1;
  render();
  toast(
    exists ? `${normalized.label} is already hidden.` : `Hid ${normalized.label}`,
    exists ? 2600 : 5000,
    exists ? null : { label: "Undo", run: () => removeHiddenRule(normalized) },
  );

  if (!exists && isHostApp()) {
    state.pendingRuleEdits = (state.pendingRuleEdits || 0) + 1;
    request("addHiddenRule", { rule: normalized })
      .then((res) => {
        if (typeof res?.rulesRevision === "number" && res.rulesRevision >= (state.rulesRevision || 0)) {
          state.rulesRevision = res.rulesRevision;
          if (state.pendingRuleEdits === 1 && Array.isArray(res.hiddenRules)) {
            settings.hiddenRules = res.hiddenRules;
            render();
          }
        }
        const providers = state.data?.providers;
        const truncated = providers?.github?.truncated || providers?.ado?.truncated;
        if (truncated || normalized.scope === "review") scheduleRuleRefresh(normalized.provider || "all");
      })
      .catch((err) => {
        settings.hiddenRules = (settings.hiddenRules || []).filter((item) => hiddenRuleKey(item) !== key);
        render();
        toast(`Could not save hidden rule: ${err.message}`, 4000);
      })
      .finally(() => {
        state.pendingRuleEdits = Math.max(0, (state.pendingRuleEdits || 1) - 1);
      });
  }
}
function removeHiddenRule(rule) {
  const key = hiddenRuleKey(rule);
  const previous = settings.hiddenRules || [];
  const removed = previous.find((item) => hiddenRuleKey(item) === key);
  settings.hiddenRules = previous.filter((item) => hiddenRuleKey(item) !== key);
  if (!isHostApp()) saveSettings();
  state.cursor = -1;
  render();

  if (removed && isHostApp()) {
    state.pendingRuleEdits = (state.pendingRuleEdits || 0) + 1;
    request("removeHiddenRule", { rule: removed })
      .then((res) => {
        if (typeof res?.rulesRevision === "number" && res.rulesRevision >= (state.rulesRevision || 0)) {
          state.rulesRevision = res.rulesRevision;
          if (state.pendingRuleEdits === 1 && Array.isArray(res.hiddenRules)) {
            settings.hiddenRules = res.hiddenRules;
            render();
          }
        }
        scheduleRuleRefresh(removed.provider || "all");
      })
      .catch((err) => {
        if (!(settings.hiddenRules || []).some((item) => hiddenRuleKey(item) === key)) {
          settings.hiddenRules = [...(settings.hiddenRules || []), removed];
        }
        render();
        toast(`Could not remove hidden rule: ${err.message}`, 4000);
      })
      .finally(() => {
        state.pendingRuleEdits = Math.max(0, (state.pendingRuleEdits || 1) - 1);
      });
  }
}
function visiblePrs(includeHidden = false) {
  const q = state.query.trim().toLowerCase();
  const role = activeRole();
  return (includeHidden ? state.data?.prs || [] : availablePrs()).filter(
    (pr) =>
      pr.role === role &&
      (settings.provider === "all" || settings.provider === pr.provider) &&
      (!settings.repo || settings.repo === pr.repoUrl) &&
      (!q || [pr.title, pr.repo, pr.org, pr.author, pr.head, `#${pr.number}`, `!${pr.number}`, ...(pr.requestedGroups || [])].some((f) => f && f.toLowerCase().includes(q))),
  );
}

// ---------- rendering ----------
const TITLES = { list: "Pull requests", setup: "PR Companion", welcome: "PR Companion", accounts: "PR Companion", help: "PR Companion" };

function activeView() {
  if (state.view === "list" && needsSetup(state.data)) {
    return typeof demo !== "undefined" && !demo && !localStorage.getItem("prc.welcomed") ? "welcome" : "setup";
  }
  return state.view;
}

function renderTabs(view) {
  const tabsEl = $("tabs");
  if (!tabsEl) return;
  tabsEl.hidden = view !== "list";
  if (view !== "list") return;
  const prs = availablePrs().filter((pr) => settings.provider === "all" || settings.provider === pr.provider);
  const mineCount = prs.filter((pr) => pr.role === "author").length;
  const reviewCount = unreviewedCount(prs);
  const mineBtn = $("tab-mine");
  const reviewBtn = $("tab-review");
  mineBtn.classList.toggle("active", state.tab === "mine");
  mineBtn.setAttribute("aria-selected", String(state.tab === "mine"));
  reviewBtn.classList.toggle("active", state.tab === "review");
  reviewBtn.setAttribute("aria-selected", String(state.tab === "review"));
  const mineBadge = $("tab-mine-count");
  mineBadge.textContent = String(mineCount);
  mineBadge.hidden = mineCount === 0;
  const reviewBadge = $("tab-review-count");
  reviewBadge.textContent = String(reviewCount);
  reviewBadge.hidden = reviewCount === 0;
  reviewBadge.classList.toggle("accent", reviewCount > 0);
}

function render() {
  const view = activeView();
  const inWizard = view === "welcome" || view === "setup";
  $("page-title").textContent = TITLES[view] || "PR Companion";
  document.querySelector(".top").hidden = view === "accounts";
  $("help-btn").setAttribute("aria-pressed", String(view === "help"));
  $("refresh").hidden = inWizard;
  $("list").hidden = view !== "list";
  $("welcome").hidden = view !== "welcome";
  $("setup").hidden = view !== "setup";
  $("accounts").hidden = view !== "accounts";
  $("help").hidden = view !== "help";
  document.querySelector(".foot").hidden = inWizard || view === "accounts";
  for (const el of document.querySelectorAll(".filters")) el.hidden = view !== "list";
  renderTabs(view);
  if (view !== "list") closeSearchPanel();
  renderSearchControls();
  if (view === "welcome") renderWelcome();
  else if (view === "setup") renderSetup();
  else if (view === "accounts") renderAccounts();
  else if (view === "help") renderHelp();
  else renderList();
  renderBanner(view);
  renderFooter(view);
  if (state.data) send({ type: "badge", count: badgeCount(availablePrs()) });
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
    const role = activeRole();
    const match = (state.data?.prs || []).find((pr) => pr.role === role && pr.repoUrl === settings.repo);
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
    const allRepos = repositoryOptions(state.data?.prs || [], activeRole());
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

  const role = activeRole();
  const rolePrs = availablePrs().filter((pr) => pr.role === role);
  const ghCount = rolePrs.filter((pr) => pr.provider === "github").length;
  const adoCount = rolePrs.filter((pr) => pr.provider === "ado").length;
  const scopedPrs = rolePrs.filter((pr) => settings.provider === "all" || pr.provider === settings.provider);
  const allOptions = repositoryOptions(scopedPrs, role);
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
      { id: "all", label: "All", count: rolePrs.length },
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

function adoOrgsWithoutGroups() {
  return (state.data?.accounts || []).filter(
    (a) => a.provider === "ado" && a.enabled && (!a.reviewerGroups || a.reviewerGroups.length === 0),
  );
}

function openAdoGroupPicker(orgName) {
  const picker = getGroupPicker(orgName);
  picker.focused = true;
  openView("accounts");
  state.settingsPage = "groups";
  renderAccounts();
  loadGroupSuggestions(orgName);
  document.querySelector(`.group-search-input[data-org="${CSS.escape(orgName)}"]`)?.focus();
}

function renderList() {
  hideStatusTooltip();
  const list = $("list");
  if (!state.data) { list.replaceChildren(); return; }
  const isReview = state.tab === "review";
  const prs = visiblePrs().sort((a, b) => new Date(b.updated) - new Date(a.updated));
  const hiddenCount = visiblePrs(true).length - prs.length;
  const hiddenNotice = hiddenCount
    ? h("div", { class: "list-note" }, `${n(hiddenCount, "pull request")} hidden. `,
        h("button", { class: "link", type: "button", onclick: () => { openView("accounts"); state.settingsPage = "hidden"; renderAccounts(); } }, "Manage in Settings"))
    : null;
  const ghTrunc = (settings.provider === "all" || settings.provider === "github") && !!state.data?.providers?.github?.truncated;
  const adoTrunc = (settings.provider === "all" || settings.provider === "ado") && !!state.data?.providers?.ado?.truncated;
  const truncationNotice = isReview && (ghTrunc || adoTrunc)
    ? h("div", { class: "list-note" },
        hiddenCount > 0 || (settings.hiddenRules || []).length > 0
          ? "Scanned up to 500 review requests per source; more may exist."
          : "Showing the 100 newest review requests per source.")
    : null;
  const buckets = isReview ? REVIEW_BUCKETS : MINE_BUCKETS;
  const classifier = isReview ? reviewBucketOf : bucketOf;
  const groups = settings.groupBy === "repository"
    ? repositoryOptions(prs, activeRole()).map((repo) => ({
        id: `repo:${repo.value}`,
        title: repo.label,
        items: prs.filter((pr) => pr.repoUrl === repo.value),
      }))
    : buckets.flatMap((b) => {
        const items = prs.filter((p) => classifier(p) === b.id);
        if (isReview && b.id === "group") return reviewRequestGroups(items);
        return items.length ? [{ ...b, items }] : [];
      });
  const unconfiguredAdoOrgs = isReview && settings.provider !== "github" ? adoOrgsWithoutGroups() : [];
  const reviewNudge = !state.nudgeDismissed && unconfiguredAdoOrgs.length > 0
    ? h("div", { class: "review-nudge" },
        h("span", { class: "review-nudge-text" }, "Only direct Azure DevOps requests are shown."),
        h("button", {
          class: "review-nudge-action",
          type: "button",
          onclick: () => openAdoGroupPicker(unconfiguredAdoOrgs[0].label),
        }, "Watch groups"),
        h("button", {
          class: "review-nudge-close",
          type: "button",
          title: "Dismiss",
          "aria-label": "Dismiss tip",
          onclick: () => { state.nudgeDismissed = true; localStorage.setItem("prc.adoGroupNudgeDismissed", "1"); renderList(); },
        }, icon("close")),
      )
    : null;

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
    const [big, sub] = hiddenCount
      ? ["No visible pull requests", "Your hidden authors or repositories match the remaining pull requests."]
      : state.query
      ? ["No matching pull requests", `Nothing matches "${state.query}".`]
      : settings.repo
        ? ["No matching pull requests", "No open pull requests in this repository."]
        : settings.provider !== "all"
          ? ["No matching pull requests", `No open ${PROVIDER[settings.provider] || settings.provider} pull requests.`]
          : isReview
            ? ["No reviews waiting", "Pull requests requesting your review will show up here."]
            : ["You're all caught up", "Open pull requests you create will show up here."];
    const extraActions = [];
    if (state.query || settings.repo || settings.provider !== "all") {
      extraActions.push(h("button", { class: "btn", onclick: clearAllFilters }, "Clear filters"));
    } else if (isReview && unconfiguredAdoOrgs.length > 0) {
      extraActions.push(h("button", { class: "btn", onclick: () => openAdoGroupPicker(unconfiguredAdoOrgs[0].label) }, "Watch Azure DevOps groups"));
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
      ...(hiddenNotice ? [hiddenNotice] : []),
      ...(truncationNotice ? [truncationNotice] : []),
    );
    return;
  }

  const children = [];
  for (const g of groups) {
    const bucketKey = `${state.tab}:${g.id}`;
    const collapsed = state.collapsedBuckets[bucketKey] ?? !!g.collapsed;
    children.push(
      h("button", {
        type: "button",
        class: "group group-toggle",
        title: g.fullTitle || g.title,
        "aria-expanded": String(!collapsed),
        onclick: () => {
          state.collapsedBuckets[bucketKey] = !collapsed;
          state.cursor = -1;
          renderList();
        },
      }, icon("chevron", "group-chevron"),
      h("span", { class: "group-label" },
        h("span", { class: "group-name" }, g.title),
        g.context && groups.some((other) => other.id !== g.id && other.title === g.title)
          ? h("span", { class: "group-context" }, g.context) : null,
      ), h("span", { class: "gc" }, String(g.items.length))),
    );
    if (!collapsed) children.push(...g.items.map(prRow));
  }
  if (reviewNudge) children.push(reviewNudge);
  if (hiddenNotice) children.push(hiddenNotice);
  if (truncationNotice) children.push(truncationNotice);
  list.replaceChildren(...children);
  applyCursor();
}

const numberOf = (pr) => `${pr.provider === "github" ? "#" : "!"}${pr.number}`;

function personAvatar(name, imageUrl) {
  const trimmed = (name || "").trim();
  const initials = trimmed.split(/[\s._-]+/u).filter(Boolean).map((part) => Array.from(part)[0]);
  const fallback = h("span", { class: "author-initials" },
    (initials.length > 1 ? initials[0] + initials[initials.length - 1] : Array.from(trimmed).slice(0, 2).join("")).toUpperCase());
  let image = null;
  if (/^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(imageUrl || "")) {
    image = h("img", {
      src: imageUrl, alt: "",
      onerror: (e) => { e.currentTarget.remove(); },
    });
  }
  return h("span", { class: "author-avatar", title: name, "aria-hidden": "true" }, fallback, image);
}

const authorAvatar = (pr) => personAvatar(pr.author, pr.authorAvatarUrl);

function prRow(pr) {
  const open = state.expanded === pr.key;
  const st = status(pr);
  const glyphName = st.icon || (st.sev === "bad" ? "x" : st.sev === "good" ? "check" : "warn");
  const isReview = pr.role === "reviewer";
  return h(
    "div",
    {
      class: `pr${open ? " open" : ""}`,
      role: "listitem",
      "aria-label": `${pr.title}. ${pr.author || ""}. ${pr.org}/${pr.repo}. ${numberOf(pr)}.`,
      tabindex: "0",
      "aria-expanded": String(open),
      "data-key": pr.key,
      title: `${pr.title}\n${pr.author || ""} · ${pr.org}/${pr.repo}\n${PROVIDER[pr.provider]} · ${pr.account}\n${pr.dateLabel || "Updated"} ${new Date(pr.updated).toLocaleString()}`,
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
        onmouseenter: (e) => showStatusTooltip(e.currentTarget, pr),
        onmouseleave: (e) => { if (document.activeElement !== e.currentTarget && !e.relatedTarget?.closest?.("#status-tooltip")) hideStatusTooltip(); },
        onfocus: (e) => showStatusTooltip(e.currentTarget, pr),
        onblur: (e) => { if (!e.currentTarget.matches(":hover") && !$("status-tooltip").matches(":hover")) hideStatusTooltip(); },
        onclick: (e) => showStatusTooltip(e.currentTarget, pr),
      },
      icon(glyphName, `glyph ${st.sev}`),
    ),
    h(
      "div",
      { class: "main" },
      h("div", { class: "t" }, pr.title),
      h(
        "div",
        { class: "sub" },
        isReview && pr.author ? authorAvatar(pr) : null,
        h("img", { class: `provider-icon ${pr.provider}`, src: PROVIDER_ICON[pr.provider], alt: PROVIDER[pr.provider], title: PROVIDER[pr.provider] }),
        h("span", { class: "sub-text", title: `${pr.org}/${pr.repo}` }, pr.provider === "github" ? `${pr.org}/${pr.repo}` : pr.repo),
        h(
          "button",
          {
            type: "button",
            class: "pr-number",
            title: "Open in browser (Enter)",
            "aria-label": `Open ${pr.title} in browser`,
            onclick: (e) => { e.stopPropagation(); openUrl(pr.url); },
          },
          h("span", { class: "pr-id" }, numberOf(pr)),
        ),
        h("span", { class: "age", title: `${pr.dateLabel || "Updated"} ${new Date(pr.updated).toLocaleString()}` }, shortAgo(pr.updated)),
      ),
    ),
    open ? detail(pr) : null,
  );
}

const tooltipState = { key: null, anchor: null };

function ensurePrDetails(pr, forceRetry = false) {
  if (!pr || pr.detailsLoaded !== false) return;
  const dk = prDetailKey(pr);
  if (forceRetry) prDetailsErrors.delete(dk);
  const cached = prDetailsCache.get(dk);
  if (cached) {
    pr.checks = cached.checks;
    pr.policies = cached.policies ?? pr.policies;
    pr.detailsLoaded = true;
    refreshPrDetailSurface(pr.key);
    return;
  }
  if (prDetailsInFlight.has(dk) || (!forceRetry && prDetailsErrors.has(dk))) return;
  const targetKey = pr.key;
  const targetUpdated = pr.updated;
  const promise = loadPrDetails(pr)
    .then((res) => {
      if (prDetailsCache.size > 500) prDetailsCache.clear();
      prDetailsCache.set(dk, { checks: res.checks, policies: res.policies ?? null });
      prDetailsErrors.delete(dk);
      const live = (state.data?.prs || []).find((p) => p.key === targetKey && p.updated === targetUpdated);
      if (live) {
        live.checks = res.checks;
        live.policies = res.policies ?? live.policies;
        live.detailsLoaded = true;
      }
      refreshPrDetailSurface(targetKey);
    })
    .catch((err) => {
      prDetailsErrors.set(dk, err?.message || "Couldn't load details.");
      refreshPrDetailSurface(targetKey);
    })
    .finally(() => {
      prDetailsInFlight.delete(dk);
    });
  prDetailsInFlight.set(dk, promise);
  if (forceRetry) refreshPrDetailSurface(targetKey);
}

function refreshPrDetailSurface(key) {
  const pr = (state.data?.prs || []).find((p) => p.key === key);
  if (!pr) return;
  for (const row of document.querySelectorAll(`.pr[data-key="${CSS.escape(key)}"]`)) {
    const btn = row.querySelector(":scope > .status-icon");
    if (btn) {
      const st = status(pr);
      const glyphName = st.icon || (st.sev === "bad" ? "x" : st.sev === "good" ? "check" : "warn");
      btn.setAttribute("aria-label", `Status: ${st.parts.join(". ")}`);
      btn.replaceChildren(icon(glyphName, `glyph ${st.sev}`));
    }
    if (state.expanded === key) {
      const existing = row.querySelector(":scope > .detail");
      if (existing) existing.replaceWith(detail(pr));
    }
  }
  if (!$("status-tooltip").hidden && tooltipState.key === key && tooltipState.anchor?.isConnected) {
    renderStatusTooltip(tooltipState.anchor, pr);
  }
}

function showStatusTooltip(target, pr) {
  tooltipState.key = pr.key;
  tooltipState.anchor = target;
  if (pr.detailsLoaded === false) ensurePrDetails(pr);
  renderStatusTooltip(target, pr);
}

function renderStatusTooltip(target, pr) {
  const tip = $("status-tooltip");
  const st = status(pr);
  const glyph = st.icon || (st.sev === "bad" ? "x" : st.sev === "good" ? "check" : "warn");
  let detailNote = null;
  if (pr.detailsLoaded === false) {
    const err = prDetailsErrors.get(prDetailKey(pr));
    detailNote = err
      ? h("div", { class: "status-tooltip-note bad" }, "Couldn't load details.")
      : h("div", { class: "status-tooltip-note" }, pr.provider === "github" ? "Loading check details…" : "Loading policies & builds…");
  }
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
    ...(detailNote ? [detailNote] : []),
  );
  tip.hidden = false;
  const app = $("app").getBoundingClientRect(), anchor = target.getBoundingClientRect(), b = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(4, Math.min(anchor.right - app.left, app.width - b.width - 4))}px`;
  tip.style.top = `${Math.max(4, Math.min(anchor.top - app.top, app.height - b.height - 4))}px`;
}

const hideStatusTooltip = () => { $("status-tooltip").hidden = true; tooltipState.key = null; tooltipState.anchor = null; };
$("status-tooltip").addEventListener("mouseleave", (e) => {
  if (!e.relatedTarget?.closest?.(".status-icon") && !document.activeElement?.matches?.(".status-icon")) hideStatusTooltip();
});
$("list").addEventListener("scroll", hideStatusTooltip);

function detail(pr) {
  const voteMeta = {
    approved: ["check", "good", "Approved"],
    changes: ["x", "bad", "Requested changes"],
    suggestions: ["check", "good", "Approved with suggestions"],
    waiting: ["pending", "warn", "Waiting for author"],
    commented: ["comment", "muted", "Commented"],
  };
  const stateIcon = { success: ["check", "good"], failure: ["x", "bad"], pending: ["pending", "warn"], unknown: ["unknown", "warn"] };
  const line = (ic, cls, name, val) =>
    h("div", { class: "line" }, ic ? icon(ic, `glyph ${cls}`) : null, h("span", { class: "name", title: name }, name), val ? h("span", { class: "val" }, val) : null);
  const resultLines = (items) => {
    if (!items.length) return line("unknown", "warn", "No status reported");
    const passed = items.filter((i) => i.state === "success").length;
    return [
      ...items.filter((i) => i.state !== "success").map((i) => line(...stateIcon[i.state], i.name, i.duration)),
      passed ? line("check", "good", `${passed} passed`) : null,
    ];
  };
  const metaRow = (leading, content) => h("div", { class: "detail-row" }, leading, content);
  const section = (title, ...body) => h("div", { class: "detail-section" }, h("div", { class: "detail-heading" }, title), ...body);
  const reviewerRow = (r) => {
    const [ic, cls, label] = (r.vote && voteMeta[r.vote]) || ["pending", "muted", "Pending"];
    return h(
      "div",
      { class: "line reviewer-line" },
      personAvatar(r.name),
      h("span", { class: "name", title: r.name }, r.name),
      r.required ? h("span", { class: "reviewer-req" }, "Required") : null,
      h("span", { class: "vote-icon", title: label, "aria-label": label }, icon(ic, `glyph ${cls}`)),
    );
  };
  const isReview = pr.role === "reviewer";
  const requestedText = pr.reviewAssignment === "group" && pr.requestedGroups?.length
    ? pr.requestedGroups.join(", ") + (pr.groupApproved && !pr.myVote ? " (approved by teammate)" : "")
    : "Direct request";
  const detailsPending = pr.detailsLoaded === false;
  const detailErr = detailsPending ? prDetailsErrors.get(prDetailKey(pr)) : null;
  const detailPlaceholder = detailsPending
    ? section(
        pr.provider === "github" ? "Checks" : "Policies",
        detailErr
          ? h("div", { class: "line detail-loading" },
              icon("warn", "glyph warn"),
              h("span", { class: "name", title: detailErr }, "Couldn't load details"),
              h("button", { type: "button", class: "link detail-retry", onclick: () => ensurePrDetails(pr, true) }, "Retry"),
            )
          : h("div", { class: "line detail-loading" },
              icon("pending", "glyph warn"),
              h("span", { class: "name" }, pr.provider === "github" ? "Loading checks…" : "Loading policies & builds…"),
            ),
      )
    : null;
  const showChecks = !detailsPending && !(isReview && pr.provider === "ado" && !(pr.checks?.items?.length));
  return h(
    "div",
    { class: "detail" },
    h(
      "div",
      { class: "detail-meta" },
      isReview && pr.author ? metaRow(authorAvatar(pr), h("span", { class: "name", title: pr.author }, pr.author)) : null,
      isReview ? metaRow(icon("people", "detail-icon"), h("span", { class: "name", title: requestedText }, requestedText)) : null,
      metaRow(icon("branch", "detail-icon"), h("code", { class: "detail-branch", title: `${pr.head} → ${pr.base}` }, `${pr.head} → ${pr.base}`)),
    ),
    section(
      "Reviewers",
      ...(pr.reviewers.length ? pr.reviewers.map(reviewerRow) : [h("div", { class: "line detail-empty" }, h("span", { class: "name" }, "None"))]),
    ),
    detailPlaceholder,
    !detailsPending && pr.policies ? section("Policies", ...[resultLines(pr.policies)].flat()) : null,
    showChecks ? section(pr.provider === "github" ? "Checks" : "Builds", ...[resultLines(pr.checks.items || [])].flat()) : null,
  );
}

function toggle(key) {
  const rowIndex = rows().indexOf(document.activeElement?.closest?.(".pr"));
  state.expanded = state.expanded === key ? null : key;
  if (state.expanded) {
    const pr = (state.data?.prs || []).find((p) => p.key === state.expanded);
    if (pr && pr.detailsLoaded === false) ensurePrDetails(pr);
  }
  renderList();
  const el = rows()[rowIndex]?.dataset.key === key ? rows()[rowIndex] : document.querySelector(`.pr[data-key="${CSS.escape(key)}"]`);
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
      h("button", { class: "btn", onclick: () => refresh(true, { refreshAuth: true }) }, "Retry"),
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
            await refresh(false, { provider: "ado" });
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
        h("button", { class: "btn accent", disabled: state.loading, onclick: () => refresh(true, { refreshAuth: true }) }, state.loading ? "Checking…" : "Check sign-in"),
        h("button", { class: "link", onclick: () => openUrl(INSTALL_URL.github) }, "Download installer"),
      ),
    ];
  } else {
    body = [
      h("p", { class: "setup-copy" }, "Run this command in Terminal and finish signing in through your browser:"),
      h("div", { class: "cmds" }, cmd(null, "gh auth login")),
      h("div", { class: "wizard-check" },
        h("button", { class: "btn accent", disabled: state.loading, onclick: () => refresh(true, { refreshAuth: true }) }, state.loading ? "Checking…" : "Check sign-in"),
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
        h("button", { class: anyConnected ? "btn" : "btn accent", disabled: state.loading, onclick: () => refresh(true, { refreshAuth: true }) }, state.loading ? "Checking…" : "Check sign-in"),
        h("button", { class: "link", onclick: () => openUrl(INSTALL_URL.ado) }, "Install guide"),
      ),
    ];
  } else {
    body = [
      h("p", { class: "setup-copy" }, "Run this command in Terminal, then check sign-in to add your organization:"),
      h("div", { class: "cmds" }, cmd(null, "az login --allow-no-subscriptions")),
      h("p", { class: "setup-note" }, "Works even if your work account does not have an Azure subscription."),
      h("div", { class: "wizard-check" },
        h("button", { class: anyConnected ? "btn" : "btn accent", disabled: state.loading, onclick: () => refresh(true, { refreshAuth: true }) }, state.loading ? "Checking…" : "Check sign-in"),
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
        h("li", {}, h("strong", {}, "Switch views: "), "Use Mine for pull requests you opened and To review for pull requests waiting on your review."),
        h("li", {}, h("strong", {}, "Azure DevOps groups: "), "Watch your teams or Entra/AAD reviewer groups per organization in Settings to include group review requests."),
        h("li", {}, h("strong", {}, "See details: "), "Click any row to inspect branch, reviewers, policies, and checks."),
        h("li", {}, h("strong", {}, "Open in browser: "), "Hover a row and click the open button, or press Enter."),
        h("li", {}, h("strong", {}, "Quick actions: "), "Right-click any row to open checks, visit the repo, or copy the link, branch, or Markdown."),
        h("li", {}, h("strong", {}, "Filter your list: "), "Search by title, author, repo, group, branch, or PR number, or pick a repo."),
        h("li", {}, h("strong", {}, "Hide noise: "), "Use Hidden pull requests in Settings to hide authors or repositories from both tabs and badge counts."),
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
        shortcut("Switch between Mine and To review", "1", "2"),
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

const groupPickers = new Map();
const groupSearchTimers = new Map();
const DEMO_ADO_SUGGESTIONS = [
  { id: "11111111-1111-1111-1111-111111111111", name: "Platform Reviewers", email: "platform-reviewers@contoso.com", source: "pr" },
  { id: "22222222-2222-2222-2222-222222222222", name: "Deploy Config Approvers", email: "deploy-approvers@contoso.com", source: "pr" },
  { id: "33333333-3333-3333-3333-333333333333", name: "Platform Team", email: "Platform", source: "team" },
  { id: "44444444-4444-4444-4444-444444444444", name: "Security Review Board", email: "sec-review@contoso.com", source: "search" },
];

function getGroupPicker(orgName) {
  let picker = groupPickers.get(orgName);
  if (!picker) {
    picker = { focused: false, query: "", loading: false, error: null, suggestions: null, results: null, busyIds: new Set(), seq: 0 };
    groupPickers.set(orgName, picker);
  }
  return picker;
}

function groupScopeLabel(name) {
  const idx = (name || "").lastIndexOf("\\");
  if (idx <= 0) return "";
  return name.slice(0, idx).replace(/^\[|\]$/g, "").trim();
}

function groupMatchesQuery(group, queryLower) {
  return (group.name || "").toLowerCase().includes(queryLower)
    || compactGroupName(group.name || "").toLowerCase().includes(queryLower)
    || (group.email || "").toLowerCase().includes(queryLower);
}

async function loadGroupSuggestions(orgName) {
  const picker = getGroupPicker(orgName);
  const seq = ++picker.seq;
  picker.loading = true;
  picker.error = null;
  updateOrgPickerResults(orgName);
  try {
    const groups = demo
      ? await new Promise((resolve) => setTimeout(() => resolve(DEMO_ADO_SUGGESTIONS.slice(0, 3)), 180))
      : (await request("suggestReviewerGroups", { organization: orgName })).groups || [];
    if (picker.seq !== seq) return;
    picker.suggestions = groups;
    picker.loading = false;
  } catch (err) {
    if (picker.seq !== seq) return;
    picker.loading = false;
    picker.error = err.message;
  }
  updateOrgPickerResults(orgName);
}

async function runGroupSearch(orgName, query) {
  const picker = getGroupPicker(orgName);
  const trimmed = query.trim();
  const seq = ++picker.seq;
  if (trimmed.length < 2) {
    picker.results = null;
    picker.error = null;
    picker.loading = false;
    if (!picker.suggestions) loadGroupSuggestions(orgName);
    else updateOrgPickerResults(orgName);
    return;
  }
  picker.loading = true;
  picker.error = null;
  updateOrgPickerResults(orgName);
  try {
    const groups = demo
      ? await new Promise((resolve) =>
          setTimeout(() => resolve(DEMO_ADO_SUGGESTIONS.filter((g) => groupMatchesQuery(g, trimmed.toLowerCase()))), 180),
        )
      : (await request("searchReviewerGroups", { organization: orgName, query: trimmed })).groups || [];
    if (picker.seq !== seq) return;
    picker.results = groups;
    picker.loading = false;
  } catch (err) {
    if (picker.seq !== seq) return;
    picker.loading = false;
    picker.error = err.message;
  }
  updateOrgPickerResults(orgName);
}

async function toggleWatchedGroup(account, group, watching) {
  const orgName = account.label;
  const picker = getGroupPicker(orgName);
  picker.busyIds.add(group.id.toLowerCase());
  updateOrgGroupShelf(account);
  try {
    if (demo) {
      account.reviewerGroups = account.reviewerGroups || [];
      if (watching) {
        account.reviewerGroups = account.reviewerGroups.filter((g) => g.id.toLowerCase() !== group.id.toLowerCase());
      } else if (!account.reviewerGroups.some((g) => g.id.toLowerCase() === group.id.toLowerCase())) {
        account.reviewerGroups.push({ id: group.id, name: group.name, email: group.email || null });
      }
      updateOrgGroupShelf(account);
      return;
    }
    if (watching) {
      await request("removeReviewerGroup", { organization: orgName, groupId: group.id });
      account.reviewerGroups = (account.reviewerGroups || []).filter((g) => g.id.toLowerCase() !== group.id.toLowerCase());
    } else {
      await request("addReviewerGroup", { organization: orgName, groupId: group.id, name: group.name, email: group.email || "" });
      account.reviewerGroups = [...(account.reviewerGroups || []), { id: group.id, name: group.name, email: group.email || null }];
    }
    updateOrgGroupShelf(account);
    refresh(false, { provider: "ado" });
  } catch (err) {
    toast(err.message);
  } finally {
    picker.busyIds.delete(group.id.toLowerCase());
    updateOrgGroupShelf(account);
  }
}

function shouldShowGroupPanel(account, picker) {
  const query = (picker.query || "").trim();
  if (query.length > 0 || picker.focused) return true;
  if ((account.reviewerGroups || []).length > 0) return false;
  return picker.loading || !!picker.error || (picker.suggestions || []).length > 0;
}

function buildGroupResultsNodes(account) {
  const picker = getGroupPicker(account.label);
  const query = (picker.query || "").trim();
  const q = query.toLowerCase();
  const watchedIds = new Set((account.reviewerGroups || []).map((g) => g.id.toLowerCase()));
  const sourceLabel = { pr: "From your PRs", team: "Your team", search: "Directory" };

  let list = [];
  let heading = "";
  let footerNote = "";

  if (query.length >= 2) {
    const merged = new Map();
    for (const g of picker.results || []) merged.set(g.id.toLowerCase(), g);
    for (const g of picker.suggestions || []) {
      if (groupMatchesQuery(g, q) && !merged.has(g.id.toLowerCase())) merged.set(g.id.toLowerCase(), g);
    }
    list = [...merged.values()];
    if (picker.loading && !list.length) {
      return [h("div", { class: "group-picker-status" }, "Searching Azure DevOps groups…")];
    }
    if (picker.loading) footerNote = "Searching directory…";
  } else if (query.length === 1) {
    list = (picker.suggestions || []).filter((g) => groupMatchesQuery(g, q));
    footerNote = "Type 1 more character to search all Azure DevOps groups.";
  } else {
    if (picker.loading) return [h("div", { class: "group-picker-status" }, "Loading suggested groups…")];
    if (picker.error) return [h("div", { class: "group-picker-status bad" }, picker.error)];
    list = (picker.suggestions || []).filter((g) => !watchedIds.has(g.id.toLowerCase()));
    if (list.length) heading = "Suggested from your PRs and teams";
  }

  if (picker.error && !list.length) {
    return [h("div", { class: "group-picker-status bad" }, picker.error)];
  }
  if (!list.length) {
    return [
      h("div", { class: "group-picker-status" },
        query.length >= 2
          ? `No groups match "${query}".`
          : query.length === 1
            ? footerNote
            : "Type at least 2 characters to search ADO teams or Entra/AAD groups."),
    ];
  }

  return [
    heading ? h("div", { class: "group-results-head" }, heading) : null,
    h("div", { class: "group-results" },
      ...list.map((g) => {
        const isWatching = watchedIds.has(g.id.toLowerCase());
        const busy = picker.busyIds.has(g.id.toLowerCase());
        const displayName = compactGroupName(g.name);
        const scope = groupScopeLabel(g.name);
        const subParts = [sourceLabel[g.source], scope, g.email].filter(Boolean);
        return h("div", { class: "group-option" },
          h("div", { class: "group-option-info" },
            h("div", { class: "group-option-name", title: g.name }, displayName),
            subParts.length ? h("div", { class: "group-option-sub", title: subParts.join(" · ") }, subParts.join(" · ")) : null,
          ),
          h("button", {
            type: "button",
            class: `group-option-btn${isWatching ? " watching" : ""}`,
            disabled: busy,
            onmousedown: (e) => e.preventDefault(),
            onclick: () => toggleWatchedGroup(account, g, isWatching),
          }, isWatching ? "Watching ✓" : "Watch"),
        );
      }),
    ),
    footerNote ? h("div", { class: "group-picker-status" }, footerNote) : null,
  ].filter(Boolean);
}

function updateOrgPickerResults(orgName) {
  const wrap = document.querySelector(`.group-results-wrap[data-org="${CSS.escape(orgName)}"]`);
  if (!wrap) return;
  const account = (state.data?.accounts || []).find((a) => a.provider === "ado" && a.label === orgName);
  if (!account) return;
  const picker = getGroupPicker(orgName);
  const visible = shouldShowGroupPanel(account, picker);
  wrap.hidden = !visible;
  if (!visible) { wrap.replaceChildren(); return; }
  wrap.replaceChildren(...buildGroupResultsNodes(account));
}

function updateOrgGroupShelf(account) {
  const watchedWrap = document.querySelector(`.org-watched-wrap[data-org="${CSS.escape(account.label)}"]`);
  if (!watchedWrap) { renderAccounts(); return; }
  watchedWrap.replaceChildren(...buildWatchedGroupNodes(account));
  updateOrgPickerResults(account.label);
}

function buildWatchedGroupNodes(account) {
  const watched = account.reviewerGroups || [];
  const picker = getGroupPicker(account.label);
  if (!watched.length) {
    return [h("div", { class: "hidden-empty" }, "No groups watched yet. Direct review requests still show on To review.")];
  }
  return [
    h("div", { class: "setup-head group-watched-head" }, h("h3", {}, `Watching (${watched.length})`)),
    ...watched.map((g) => {
      const displayName = compactGroupName(g.name);
      const sub = [groupScopeLabel(g.name), g.email].filter(Boolean).join(" · ");
      const busy = picker.busyIds?.has(g.id.toLowerCase());
      return h("div", { class: "card group-watched-row" },
        icon("people", "hidden-rule-icon"),
        h("div", { class: "text" },
          h("div", { class: "group-watched-name", title: g.name }, displayName),
          sub ? h("div", { class: "desc", title: g.email ? `${g.name} (${g.email})` : g.name }, sub) : null,
        ),
        h("button", {
          type: "button",
          class: "link",
          disabled: busy,
          title: `Stop watching ${displayName}`,
          "aria-label": `Stop watching ${displayName}`,
          onclick: () => toggleWatchedGroup(account, g, true),
        }, "Remove"),
      );
    }),
  ];
}

const about = { loaded: false, loading: false, version: "", channel: "stable", isDev: false, status: "idle", update: null, error: "" };
let confirmingUpdate = false;

function receiveUpdate(update) {
  about.update = update || null;
  if (about.status !== "installing") about.status = update?.available ? "available" : "idle";
  renderUpdateBanner();
  if (state.view === "accounts") renderAccounts();
}

function renderUpdateBanner() {
  const banner = $("update-banner");
  banner.hidden = !about.update?.available;
  if (banner.hidden) { banner.replaceChildren(); return; }
  banner.replaceChildren(
    h("span", {}, about.update.latest ? `PR Companion ${about.update.latest} is available.` : "A PR Companion update is available."),
    h("button", {
      class: "btn", type: "button", disabled: confirmingUpdate || about.status === "checking" || about.status === "installing",
      onclick: confirmUpdate,
    }, "Update"),
  );
}

async function confirmUpdate() {
  if (confirmingUpdate) return;
  confirmingUpdate = true;
  renderUpdateBanner();
  try {
    if (!demo) await request("confirmUpdate");
  } catch (err) {
    toast(`Could not open the update dialog: ${err.message}`);
  } finally {
    confirmingUpdate = false;
    renderUpdateBanner();
  }
}

async function loadAbout() {
  if (about.loaded || about.loading) return;
  about.loading = true;
  try {
    const m = demo ? { version: "0.1.1", channel: "stable", isDev: false } : await request("about");
    Object.assign(about, { version: m.version, channel: m.channel, isDev: !!m.isDev, loaded: true });
    if (m.update) receiveUpdate(m.update);
  } catch (err) {
    about.error = err.message;
  } finally {
    about.loading = false;
    if (state.view === "accounts") renderAccounts();
  }
}

async function checkForUpdates() {
  Object.assign(about, { status: "checking", update: null, error: "" });
  renderUpdateBanner();
  renderAccounts();
  try {
    const m = demo
      ? await new Promise((r) => setTimeout(() => r({ update: { available: false } }), 400))
      : await request("checkForUpdates");
    about.update = m.update;
    about.status = m.update?.available ? "available" : "current";
  } catch (err) {
    Object.assign(about, { status: "error", error: err.message });
  }
  renderAccounts();
  renderUpdateBanner();
}

async function installUpdate() {
  about.status = "installing";
  renderUpdateBanner();
  renderAccounts();
  try {
    if (!demo) await request("installUpdate");
  } catch (err) {
    Object.assign(about, { status: "error", error: err.message });
    renderAccounts();
    renderUpdateBanner();
  }
}

async function setUpdateChannel(beta) {
  const channel = beta ? "beta" : "stable";
  try {
    if (!demo) await request("setUpdateChannel", { channel });
    Object.assign(about, { channel, status: "idle", update: null, error: "" });
  } catch (err) { toast(err.message); }
  renderAccounts();
  renderUpdateBanner();
}

function aboutSection() {
  if (!about.loaded) loadAbout();
  const versionText = about.loaded ? `Version ${about.version}${about.isDev ? " (dev build)" : ""}` : about.error || "Loading version…";
  const statusText = {
    idle: "",
    checking: "Checking for updates…",
    current: "You're on the latest version.",
    available: `Version ${about.update?.latest || ""} is available.`,
    installing: "Downloading update. PR Companion will restart when it's ready…",
    error: `Couldn't check for updates: ${about.error}`,
  }[about.status];
  const busy = about.status === "checking" || about.status === "installing";
  return [
    h(
      "div",
      { class: "card about-card" },
      h(
        "div",
        { class: "text" },
        h("div", { class: "about-version" }, versionText),
        statusText ? h("div", { class: `desc${about.status === "error" ? " bad" : ""}`, role: "status" }, statusText) : null,
      ),
      about.status === "available"
        ? h("button", { class: "btn accent", type: "button", onclick: installUpdate }, "Update and restart")
        : h("button", { class: "btn", type: "button", disabled: busy || !about.loaded, onclick: checkForUpdates }, "Check for updates"),
    ),
    h(
      "div",
      { class: "card" },
      h("div", { class: "text" }, h("div", {}, "Get beta updates"), h("div", { class: "desc" }, "Get new versions early, before everyone else.")),
      toggleSwitch(about.channel === "beta", "Get beta updates", (e) => setUpdateChannel(e.target.checked)),
    ),
  ];
}

function hiddenRulesSection() {
  const type = state.hiddenRuleType || "author";
  const rules = (settings.hiddenRules || []).map(normalizeHiddenRule).filter(Boolean);
  const existingKeys = new Set(rules.map(hiddenRuleKey));
  const options = new Map();
  for (const pr of state.data?.prs || []) {
    if (!(type === "author" ? pr.author : pr.repoUrl)) continue;
    const rule = hiddenRuleFor(pr, type);
    const key = hiddenRuleKey(rule);
    if (!existingKeys.has(key)) options.set(key, rule);
  }
  const choices = [...options.values()].sort((a, b) => a.label.localeCompare(b.label));
  const shortHost = (value) => {
    try {
      const url = new URL(value);
      const parts = url.pathname.split("/").filter(Boolean);
      return url.hostname === "dev.azure.com" && parts[0] ? `${url.hostname}/${parts[0]}` : url.hostname;
    } catch { return value; }
  };

  const accounts = (state.data?.accounts || []).filter((a) => a.enabled);
  const scopeOptions = [{ value: "all", label: "All accounts", provider: "", account: "" }];
  const providersPresent = [...new Set(accounts.map((a) => a.provider))];
  if (providersPresent.length > 1) {
    for (const p of providersPresent) {
      scopeOptions.push({ value: `provider:${p}`, label: `All ${PROVIDER[p] || p}`, provider: p, account: "" });
    }
  }
  for (const a of accounts) {
    const provName = PROVIDER[a.provider] || a.provider;
    scopeOptions.push({
      value: `account:${a.provider}:${a.label}`,
      label: `${provName} · ${a.label}`,
      provider: a.provider,
      account: a.label,
    });
  }
  const selectedScopeValue = scopeOptions.some((o) => o.value === state.hiddenRuleScope)
    ? state.hiddenRuleScope
    : "all";
  state.hiddenRuleScope = selectedScopeValue;
  const activeScope = () => scopeOptions.find((o) => o.value === state.hiddenRuleScope) || scopeOptions[0];

  const ruleDetail = (rule) => {
    if (rule.type === "repository") return `Repository · ${shortHost(rule.value)}`;
    const scopeText = rule.scope === "review" ? "To review" : "Author";
    if (!rule.provider) return `${scopeText} · All accounts`;
    const prov = PROVIDER[rule.provider] || rule.provider;
    return rule.account ? `${scopeText} · ${prov} · ${rule.account}` : `${scopeText} · All ${prov}`;
  };
  const ruleFullTitle = (rule) => {
    if (rule.type === "repository") return `${rule.label} (${PROVIDER[rule.provider] || rule.provider} · ${rule.value})`;
    const parts = [rule.label];
    if (rule.authorUniqueName && rule.authorUniqueName.toLowerCase() !== rule.label.toLowerCase()) parts.push(rule.authorUniqueName);
    parts.push(ruleDetail(rule));
    return parts.join(" · ");
  };

  const buildTypedRule = (rawText) => {
    const trimmed = rawText.trim();
    if (!trimmed) return null;
    const sc = activeScope();
    return normalizeHiddenRule({
      type: "author",
      match: "contains",
      scope: "review",
      provider: sc.provider,
      account: sc.account || undefined,
      value: trimmed,
      label: trimmed,
    });
  };

  let query = "";
  let open = false;
  let activeIndex = -1;
  let entries = [];

  const panel = h("div", {
    class: "search-panel hidden-picker-panel",
    role: "listbox",
    "aria-label": `Available ${type === "author" ? "authors" : "repositories"}`,
    hidden: true,
  });
  const clearBtn = h("button", {
    class: "search-clear",
    type: "button",
    title: "Clear",
    "aria-label": "Clear",
    hidden: true,
    onmousedown: (e) => e.preventDefault(),
    onclick: () => {
      query = "";
      input.value = "";
      updatePicker();
      input.focus?.();
    },
  }, icon("close"));
  const addBtn = type === "author"
    ? h("button", {
        type: "button",
        class: "btn accent hidden-add-btn",
        disabled: true,
        onmousedown: (e) => e.preventDefault(),
        onclick: () => {
          const typed = buildTypedRule(query);
          if (typed) addHiddenRule(typed);
        },
      }, "Add")
    : null;

  const input = h("input", {
    type: "search",
    placeholder: type === "author"
      ? "Name, bot, or email (e.g. GitTrain)"
      : choices.length ? "Search repositories to hide" : "No open repositories to pick",
    "aria-label": `Choose ${type === "author" ? "an author" : "a repository"} to hide`,
    autocomplete: "off",
    disabled: type === "repository" && !choices.length,
    onfocus: () => {
      if (type === "author" ? (choices.length || query.trim()) : choices.length) {
        open = true;
        updatePicker();
      }
    },
    onblur: () => { open = false; activeIndex = -1; panel.hidden = true; },
    oninput: (e) => { query = e.target.value; open = true; activeIndex = -1; updatePicker(); },
    onkeydown: (e) => {
      if (e.key === "Escape") {
        if (open || query) { e.preventDefault(); e.stopPropagation(); open = false; activeIndex = -1; panel.hidden = true; }
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!open || !entries.length) return;
        e.preventDefault();
        activeIndex = (activeIndex + (e.key === "ArrowUp" ? -1 : 1) + entries.length) % entries.length;
        updatePicker();
      } else if (e.key === "Enter") {
        if (entries.length) {
          e.preventDefault();
          const picked = entries[activeIndex >= 0 ? activeIndex : 0];
          if (picked) addHiddenRule(picked.rule);
        } else if (type === "author" && query.trim()) {
          e.preventDefault();
          const typed = buildTypedRule(query);
          if (typed) addHiddenRule(typed);
        }
      }
    },
  });
  const searchBox = h("div", { class: "search" }, input, clearBtn, icon("search", "search-icon"));

  function updatePicker() {
    const trimmed = query.trim();
    const q = trimmed.toLowerCase();
    searchBox.classList?.toggle("has-query", !!query);
    clearBtn.hidden = !query;
    if (addBtn) addBtn.disabled = !trimmed;

    const matchingChoices = q
      ? choices.filter((r) =>
          r.label.toLowerCase().includes(q)
          || (r.account || "").toLowerCase().includes(q)
          || (r.authorUniqueName || "").toLowerCase().includes(q)
          || shortHost(r.value).toLowerCase().includes(q))
      : choices;

    entries = [];
    if (type === "author" && trimmed) {
      const typed = buildTypedRule(trimmed);
      if (typed && !existingKeys.has(hiddenRuleKey(typed))) {
        entries.push({ kind: "typed", rule: typed });
      }
    }
    for (const r of matchingChoices) entries.push({ kind: "choice", rule: r });

    if (activeIndex >= entries.length) activeIndex = entries.length - 1;
    panel.hidden = !open || (!entries.length && !q);
    if (panel.hidden) return;

    if (!entries.length) {
      panel.replaceChildren(h("div", { class: "group-picker-status" },
        type === "author"
          ? `"${trimmed}" is already hidden.`
          : "No matching repositories."));
      return;
    }

    const sc = activeScope();
    panel.replaceChildren(
      h("div", { class: "repo-list" }, ...entries.map((entry, index) => {
        if (entry.kind === "typed") {
          return h("button", {
            type: "button",
            role: "option",
            class: `repo-option hidden-custom-option${index === activeIndex ? " active" : ""}`,
            title: `Hide review requests where author name or email contains "${entry.rule.value}"`,
            onmousedown: (e) => e.preventDefault(),
            onclick: () => addHiddenRule(entry.rule),
          },
            icon("people", "hidden-option-icon"),
            h("span", { class: "repo-option-text" },
              h("span", { class: "repo-option-name" }, `Hide authors matching "${entry.rule.value}"`),
              h("span", { class: "repo-option-org" }, `To review only · Name or email · ${sc.label}`),
            ),
          );
        }
        const rule = entry.rule;
        const sub = rule.type === "author"
          ? [rule.authorUniqueName && rule.authorUniqueName.toLowerCase() !== rule.label.toLowerCase() ? rule.authorUniqueName : null, rule.account].filter(Boolean).join(" · ")
          : shortHost(rule.value);
        return h("button", {
          type: "button",
          role: "option",
          class: `repo-option${index === activeIndex ? " active" : ""}`,
          title: ruleFullTitle(rule),
          onmousedown: (e) => e.preventDefault(),
          onclick: () => addHiddenRule(rule),
        },
          h("img", { class: `provider-icon ${rule.provider}`, src: PROVIDER_ICON[rule.provider], alt: "", "aria-hidden": "true" }),
          h("span", { class: "repo-option-text" },
            h("span", { class: "repo-option-name" }, rule.label),
            h("span", { class: "repo-option-org" }, sub),
          ),
        );
      })),
    );
  }

  const scopeSelect = type === "author" && scopeOptions.length > 2
    ? h("select", {
        class: "hidden-scope-select",
        "aria-label": "Applies to",
        title: "Choose which accounts a typed author rule applies to",
        onchange: (e) => {
          state.hiddenRuleScope = e.target.value;
          if (open) updatePicker();
        },
      }, ...scopeOptions.map((opt) => h("option", { value: opt.value, selected: opt.value === state.hiddenRuleScope }, opt.label)))
    : null;

  return [
    h("p", { class: "hint" }, "Hide noisy bots, authors, or repositories from your lists and badge counts."),
    h("div", { class: "hidden-composer" },
      h("div", { class: "hidden-composer-bar" },
        h("div", { class: "provider-pills hidden-type-pills", role: "group", "aria-label": "Hide by" },
          ...[["author", "Author"], ["repository", "Repository"]].map(([value, label]) =>
            h("button", {
              type: "button",
              class: `provider-pill${type === value ? " active" : ""}`,
              "aria-pressed": String(type === value),
              onclick: () => { if (type !== value) { state.hiddenRuleType = value; renderAccounts(); } },
            }, label),
          ),
        ),
        scopeSelect,
      ),
      h("div", { class: "hidden-picker" },
        h("div", { class: "hidden-input-row" }, searchBox, addBtn),
        panel,
      ),
      h("div", { class: "hidden-composer-note" },
        type === "author"
          ? "Typed names match author name or email on To review only. Pick an active author to hide on both tabs."
          : "Pick an open repository above, or right-click any pull request to hide its repository.",
      ),
    ),
    h("div", { class: "setup-head" }, h("h3", {}, rules.length ? `Active rules (${rules.length})` : "Active rules")),
    ...rules.map((rule) => h("div", { class: "card hidden-rule" },
      rule.provider && PROVIDER_ICON[rule.provider]
        ? h("img", { class: `provider-icon ${rule.provider}`, src: PROVIDER_ICON[rule.provider], alt: "", "aria-hidden": "true" })
        : icon("people", "hidden-rule-icon"),
      h("div", { class: "text" },
        h("div", { class: "hidden-rule-title" },
          h("span", { class: "hidden-rule-name", title: rule.label }, rule.label),
          rule.match === "contains" ? h("span", { class: "hidden-rule-tag" }, "Contains") : null,
        ),
        h("div", { class: "desc", title: ruleFullTitle(rule) }, ruleDetail(rule)),
      ),
      h("button", { class: "link", type: "button", "aria-label": `Show pull requests from ${rule.label}`, onclick: () => removeHiddenRule(rule) }, "Show"),
    )),
    !rules.length
      ? h("div", { class: "hidden-empty" }, "No hidden rules yet. Right-click any pull request to hide its author or repository, or add one above.")
      : null,
  ].filter(Boolean);
}

function renderAccounts() {
  const accts = state.data?.accounts || [];
  const pages = { connections: "Accounts", groups: "Review groups", hidden: "Hidden pull requests", about: "About and updates" };
  const page = state.settingsPage;
  const header = [
    h("div", { class: "settings-heading" },
      h("button", { class: "icon-btn", title: "Back", "aria-label": "Back", onclick: closeSubView }, icon("back")),
      h("h2", {}, pages[page] || "Settings")),
  ];
  if (!page) {
    const connected = accts.filter((a) => a.ok).length;
    const watched = accts.reduce((count, a) => count + (a.reviewerGroups?.length || 0), 0);
    const hidden = settings.hiddenRules?.length || 0;
    const summaries = {
      connections: `${connected} connected${accts.some((a) => !a.ok) ? " · Sign-in needs attention" : ""}`,
      groups: `${watched} watched`,
      hidden: hidden ? `${hidden} ${hidden === 1 ? "rule" : "rules"}` : "No rules",
      about: about.loaded ? `Version ${about.version}` : "Version and update preferences",
    };
    $("accounts").replaceChildren(...header,
      h("div", { class: "settings-index" }, Object.entries(pages).map(([key, title]) =>
        h("button", { class: "settings-entry", type: "button", onclick: () => {
          state.settingsPage = key;
          renderAccounts();
          $("accounts").scrollTop = 0;
        } },
          h("span", { class: "settings-entry-text" }, h("span", { class: "settings-entry-name" }, title),
            h("span", { class: "settings-entry-summary" }, summaries[key])),
          icon("chevron", "settings-next")))));
    return;
  }
  if (page === "hidden" || page === "about") {
    $("accounts").replaceChildren(...header, ...(page === "hidden" ? hiddenRulesSection() : aboutSection()));
    return;
  }
  const ghAccounts = accts.filter((a) => a.provider === "github");
  const adoAccounts = accts.filter((a) => a.provider === "ado");
  const ghStatus = providerStatus(state.data, "github");
  const adoStatus = providerStatus(state.data, "ado");

  const ghCards = ghAccounts.map((a) =>
    h(
      "div",
      { class: "card" },
      h("div", { class: "text" }, h("div", {}, a.label), h("div", { class: `desc${a.ok ? "" : " bad"}` }, a.scope)),
      toggleSwitch(a.enabled, `Show pull requests from ${a.label}`, async (e) => {
        const enabled = e.target.checked;
        try {
          if (demo) { a.enabled = enabled; render(); }
          else { await request("toggleAccount", { accountId: a.id, enabled }); await refresh(false, { provider: "github" }); }
        } catch (err) { e.target.checked = !enabled; toast(err.message); }
      }),
    ),
  );

  const adoCards = adoAccounts.map((a) =>
    h(
      "div",
      { class: "card ado-org-card" },
      h(
        "div",
        { class: "card-head" },
        h("div", { class: "text" }, h("div", {}, a.label), h("div", { class: `desc${a.ok ? "" : " bad"}` }, a.scope)),
        toggleSwitch(a.enabled, `Show pull requests from ${a.label}`, async (e) => {
          const enabled = e.target.checked;
          try {
            if (demo) { a.enabled = enabled; render(); }
            else { await request("toggleAccount", { accountId: a.id, enabled }); await refresh(false, { provider: "ado" }); }
          } catch (err) { e.target.checked = !enabled; toast(err.message); }
        }),
        h("button", {
          class: "link",
          type: "button",
          onclick: async () => {
            try {
              if (demo) { state.data.accounts = state.data.accounts.filter((i) => i.id !== a.id); render(); }
              else { await request("removeOrganization", { name: a.label }); await refresh(false, { provider: "ado" }); }
            } catch (err) { toast(err.message); }
          },
        }, "Remove"),
      ),
    ),
  );

  const enabledAdoAccounts = adoAccounts.filter((a) => a.enabled);
  const adoGroupSections = page === "groups"
    ? enabledAdoAccounts.map((a) => {
        const picker = getGroupPicker(a.label);
        if (picker.suggestions === null && !picker.loading) loadGroupSuggestions(a.label);
        const showPanel = shouldShowGroupPanel(a, picker);
        const searchInput = h("div", { class: `search${picker.query ? " has-query" : ""}` },
          h("input", {
            type: "search",
            class: "group-search-input",
            "data-org": a.label,
            value: picker.query,
            placeholder: "Search ADO teams or Entra/AAD groups…",
            "aria-label": `Search reviewer groups in ${a.label}`,
            autocomplete: "off",
            onfocus: () => {
              picker.focused = true;
              if (picker.suggestions === null && !picker.loading) loadGroupSuggestions(a.label);
              else updateOrgPickerResults(a.label);
            },
            onblur: () => {
              picker.focused = false;
              updateOrgPickerResults(a.label);
            },
            oninput: (e) => {
              picker.query = e.target.value;
              picker.focused = true;
              const box = e.target.parentElement;
              box?.classList.toggle("has-query", !!picker.query);
              const clear = box?.querySelector(".search-clear");
              if (clear) clear.hidden = !picker.query;
              clearTimeout(groupSearchTimers.get(a.label));
              if (picker.query.trim().length < 2) {
                runGroupSearch(a.label, picker.query);
              } else {
                updateOrgPickerResults(a.label);
                const timer = setTimeout(() => runGroupSearch(a.label, picker.query), 250);
                groupSearchTimers.set(a.label, timer);
              }
            },
            onkeydown: (e) => {
              if (e.key === "Escape") {
                if (picker.query) {
                  e.preventDefault();
                  e.stopPropagation();
                  picker.query = "";
                  e.target.value = "";
                  const box = e.target.parentElement;
                  box?.classList.toggle("has-query", false);
                  const clear = box?.querySelector(".search-clear");
                  if (clear) clear.hidden = true;
                  clearTimeout(groupSearchTimers.get(a.label));
                  runGroupSearch(a.label, "");
                } else if (picker.focused) {
                  e.preventDefault();
                  e.stopPropagation();
                  picker.focused = false;
                  e.target.blur();
                  updateOrgPickerResults(a.label);
                }
              } else if (e.key === "Enter") {
                e.preventDefault();
                clearTimeout(groupSearchTimers.get(a.label));
                runGroupSearch(a.label, picker.query);
              }
            },
          }),
          h("button", {
            class: "search-clear",
            type: "button",
            title: "Clear search",
            "aria-label": "Clear search",
            hidden: !picker.query,
            onmousedown: (e) => e.preventDefault(),
            onclick: (e) => {
              picker.query = "";
              const box = e.currentTarget.parentElement;
              const inputEl = box?.querySelector("input");
              if (inputEl) { inputEl.value = ""; inputEl.focus(); }
              box?.classList.toggle("has-query", false);
              e.currentTarget.hidden = true;
              clearTimeout(groupSearchTimers.get(a.label));
              runGroupSearch(a.label, "");
            },
          }, icon("close")),
          icon("search", "search-icon"),
        );

        return h("div", { class: "org-groups" },
          h("div", { class: "org-groups-title" },
            h("span", { class: "org-groups-name" }, a.label),
            h("span", { class: `org-groups-scope${a.ok ? "" : " bad"}` }, a.scope),
          ),
          h("div", { class: "group-composer" },
            searchInput,
            h("div", { class: "group-results-wrap", "data-org": a.label, hidden: !showPanel },
              ...(showPanel ? buildGroupResultsNodes(a) : []),
            ),
          ),
          h("div", { class: "org-watched-wrap", "data-org": a.label }, ...buildWatchedGroupNodes(a)),
        );
      })
    : [];

  const ghEmptyHelper = !ghAccounts.length
    ? h("div", { class: "inline-setup" },
        h("p", { class: "setup-copy" }, ghStatus === "not_installed" ? "Install GitHub CLI to sign in and show your GitHub pull requests." : "Sign in with GitHub CLI to show your GitHub pull requests here."),
        ghStatus === "not_installed" ? cmd("Install", "winget install GitHub.cli") : null,
        cmd("Sign in", "gh auth login"),
        h("div", { class: "setup-links" },
          h("button", { class: "link", onclick: () => refresh(true, { refreshAuth: true }) }, "Check sign-in"),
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
          h("button", { class: "link", onclick: () => refresh(true, { refreshAuth: true }) }, "Check sign-in"),
          adoStatus === "not_installed" ? h("button", { class: "link", onclick: () => openUrl(INSTALL_URL.ado) }, "Install guide") : null,
        ),
      )
    : null;

  $("accounts").replaceChildren(
    ...[
      ...header,
      ...(page === "connections" ? [
      h("div", { class: "setup-head", style: { "margin-top": "18px" } }, h("h3", {}, "GitHub accounts")),
      h("p", { class: "hint" }, "Turn accounts on or off to choose which GitHub pull requests show up in your list."),
      ...ghCards,
      ghEmptyHelper,
      ghAccounts.length
        ? h("button", { class: "link add", onclick: () => { state.recheckAuth = true; copyText("gh auth login", "sign-in command", "Copied gh auth login — run it in Terminal, then click Refresh."); } }, "Connect another GitHub account")
        : null,
      h("div", { class: "setup-head", style: { "margin-top": "20px" } }, h("h3", {}, "Azure DevOps organizations")),
      h("p", { class: "hint" }, "Add organizations to include their pull requests."),
      ...adoCards,
      adoEmptyHelper,
      state.addingOrganization ? orgForm(() => { state.addingOrganization = false; render(); }) : h("button", { class: "link add", onclick: () => { state.addingOrganization = true; render(); } }, "Add organization"),
      ] : [
        h("p", { class: "hint" }, "Watch teams or Entra/AAD groups to include their Azure DevOps review requests."),
        ...adoGroupSections,
        !enabledAdoAccounts.length ? h("p", { class: "hint" }, "Enable an Azure DevOps organization in Accounts to watch its groups.") : null,
      ]),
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
  else if (e.key === "1") { e.preventDefault(); setTab("mine"); }
  else if (e.key === "2") { e.preventDefault(); setTab("review"); }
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
    "-",
    { label: "Hide this author", disabled: !pr.author, run: () => addHiddenRule(hiddenRuleFor(pr, "author")) },
    { label: "Hide this repository", disabled: !pr.repoUrl, run: () => addHiddenRule(hiddenRuleFor(pr, "repository")) },
  ];
}

$("more").addEventListener("click", (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const pick = (p) => () => selectProviderFilter(p);
  const groupBy = (value) => () => {
    settings.groupBy = value;
    saveSettings();
    state.cursor = -1;
    closeSearchPanel();
    render();
  };
  const items = [
    { header: "Show" },
    { label: "All", checked: settings.provider === "all", run: pick("all") },
    { label: "GitHub", checked: settings.provider === "github", run: pick("github") },
    { label: "Azure DevOps", checked: settings.provider === "ado", run: pick("ado") },
    "-",
    { header: "Group by" },
    { label: "Status", checked: settings.groupBy !== "repository", run: groupBy("status") },
    { label: "Repository", checked: settings.groupBy === "repository", run: groupBy("repository") },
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
$("tab-mine")?.addEventListener("click", () => setTab("mine"));
$("tab-review")?.addEventListener("click", () => setTab("review"));

// ---------- loading ----------
function showStatus(text) { const s = $("status"); s.textContent = text; s.hidden = !text; }
let toastTimer;
function toast(text, ms = 1800, action = null) {
  const t = $("toast");
  if (!t) return;
  clearTimeout(toastTimer);
  if (action && action.label && typeof action.run === "function") {
    t.replaceChildren(
      h("span", { class: "toast-text" }, text),
      h("button", {
        type: "button",
        class: "toast-action",
        onclick: () => {
          clearTimeout(toastTimer);
          t.hidden = true;
          action.run();
        },
      }, action.label),
    );
  } else {
    t.textContent = text;
  }
  t.hidden = false;
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

async function migrateLegacyHiddenRules() {
  if (!isHostApp() || localStorage.getItem("prc.hiddenRulesMigrated") === "1") return;
  const legacy = (settings.hiddenRules || []).map(normalizeHiddenRule).filter(Boolean);
  if (!legacy.length) {
    localStorage.setItem("prc.hiddenRulesMigrated", "1");
    return;
  }
  try {
    const res = await request("importHiddenRules", { rules: legacy });
    if (Array.isArray(res?.hiddenRules)) settings.hiddenRules = res.hiddenRules;
    if (typeof res?.rulesRevision === "number") state.rulesRevision = res.rulesRevision;
    saveSettings();
    localStorage.setItem("prc.hiddenRulesMigrated", "1");
  } catch {
    // Retry on the next launch if settings.json could not be updated.
  }
}

async function refresh(force, options = {}) {
  const provider = options.provider || "all";
  const refreshAuth = !!options.refreshAuth || state.recheckAuth || needsSetup(state.data) || bannerFailures(state.data).length > 0;
  if (state.loading) {
    const prev = state.pendingRefresh;
    state.pendingRefresh = {
      force: (prev?.force ?? false) || !!force,
      refreshAuth: (prev?.refreshAuth ?? false) || refreshAuth,
      provider: !prev || prev.provider === provider ? provider : "all",
    };
    return;
  }
  if (refreshAuth) state.recheckAuth = false;
  state.loading = true;
  $("refresh").classList.add("spinning");
  renderFooter();
  if (activeView() === "setup") renderSetup();
  try {
    const data = await load(!!force, { refreshAuth, provider });
    applyCachedDetails(data?.prs);
    if (!demo && Array.isArray(data?.hiddenRules)
      && (state.pendingRuleEdits || 0) === 0
      && (typeof data.rulesRevision !== "number" || data.rulesRevision >= (state.rulesRevision || 0))) {
      settings.hiddenRules = data.hiddenRules;
      if (typeof data.rulesRevision === "number") state.rulesRevision = data.rulesRevision;
    }
    state.data = data;
    state.loadedAt = Date.now();
    showStatus("");
  } catch (err) {
    showStatus(`Couldn't load pull requests. ${err.message}`);
  } finally {
    state.loading = false;
    $("refresh").classList.remove("spinning");
    render();
    if (state.pendingRefresh) {
      const next = state.pendingRefresh;
      state.pendingRefresh = null;
      refresh(next.force, { refreshAuth: next.refreshAuth, provider: next.provider });
    }
  }
}

function onBackgroundRefresh() {
  if (state.loading || activeView() !== "list") return;
  refresh(true);
}

const cmd = (who, text) =>
  h("div", { class: "cmd" }, who ? h("span", { class: "who" }, who) : null, h("code", { title: text }, text),
    h("button", { class: "icon-btn", title: "Copy", "aria-label": `Copy ${text}`, onclick: () => copyText(text, "command") }, icon("copy")));

let lastShown = 0;
function onShown() {
  closeSearchPanel();
  if (Date.now() - state.loadedAt > 3 * 60000) refresh(false);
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
if (demo) setInterval(() => { if (!document.hidden) refresh(false); }, 5 * 60000);
if (new URLSearchParams(location.search).has("dev") && $("dev-badge")) $("dev-badge").hidden = false;
if (demo) document.body.classList.toggle("demo-frame", !new URLSearchParams(location.search).has("fill"));
send({ type: "clientReady", demo });
render();
loadAbout();
migrateLegacyHiddenRules().finally(() => refresh(false));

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
    pr("github", "contoso", "web-portal", 4835, "Migrate OAuth callback handler to PKCE", "priya/pkce-callback", t(18), {
      role: "reviewer", author: "priya-shah", reviewAssignment: "direct", review: "pending", detailsLoaded: false,
      checks: { state: "success", total: 0, failed: 0, passed: 0, items: [] },
      reviewers: [{ name: "alex-dev", vote: null }],
    }),
    pr("ado", "Platform", "deploy-config", 30560, "Add retry jitter to regional queue consumers", "users/sam/queue-jitter", t(52), {
      role: "reviewer", author: "Sam Rivera", reviewAssignment: "direct", conflicts: true, review: "pending", detailsLoaded: false,
      checks: ck([]),
      reviewers: [{ name: "Alex Doe", vote: null, required: true }],
    }),
    pr("github", "contoso", "cli", 2214, "Cache credential probe result for 60s", "jordan/cache-probe", t(95), {
      role: "reviewer", author: "jordan-kim", reviewAssignment: "group", requestedGroups: ["cli-maintainers"], review: "pending", detailsLoaded: false,
      checks: { state: "pending", total: 0, failed: 0, passed: 0, items: [] },
      reviewers: [{ name: "cli-maintainers", vote: null }],
    }),
    pr("ado", "Platform", "telemetry-agent", 11842, "Emit histogram buckets for cold-start latency", "users/morgan/cold-start", t(140), {
      role: "reviewer", author: "Morgan Lee", authorUniqueName: "morgan@contoso.com", reviewAssignment: "group", requestedGroups: ["Platform Reviewers"], groupApproved: false, review: "pending", detailsLoaded: false,
      checks: ck([]),
      reviewers: [{ name: "Platform Reviewers", vote: null, required: true }],
    }),
    pr("ado", "Platform", "deploy-config", 30571, "GitTrain automated merge from main into release/26.4", "gittrain/merge-26.4", t(75), {
      role: "reviewer", author: "GitTrain Service", authorUniqueName: "gittrain@contoso.com", authorId: "00000000-0000-0000-0000-000000009999",
      reviewAssignment: "group", requestedGroups: ["Platform Reviewers"], groupApproved: false, review: "pending", detailsLoaded: false,
      checks: ck([]),
      reviewers: [{ name: "Platform Reviewers", vote: null, required: true }],
    }),
    pr("ado", "Platform", "deploy-config", 30519, "Bump Redis client pool size for West US", "users/casey/redis-pool", t(240), {
      role: "reviewer", author: "Casey Park", reviewAssignment: "group", requestedGroups: ["Platform Reviewers"], groupApproved: true, review: "approved", detailsLoaded: false,
      checks: ck([]),
      reviewers: [{ name: "Platform Reviewers", vote: "approved" }, { name: "Priya Shah", vote: "approved" }],
    }),
    pr("ado", "Platform", "telemetry-agent", 11801, "Switch heartbeat exporter to gzip framing", "users/taylor/gzip-heartbeat", t(310), {
      role: "reviewer", author: "Taylor Lin", reviewAssignment: "direct", myVote: "approved", review: "approved", detailsLoaded: false,
      checks: ck([]),
      reviewers: [{ name: "Alex Doe", vote: "approved" }],
    }),
    pr("github", "contoso", "web-portal", 4840, "WIP: Redesign notification preferences panel", "jordan/notif-prefs", t(420), {
      role: "reviewer", author: "jordan-kim", reviewAssignment: "direct", draft: true, review: "pending", detailsLoaded: false,
      checks: { state: "success", total: 0, failed: 0, passed: 0, items: [] },
      reviewers: [{ name: "alex-dev", vote: null }],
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
      {
        id: "ado1", provider: "ado", label: "contoso", ok: adoState.ok, enabled: true, scope: "dev.azure.com/contoso", fix: adoState.fix,
        reviewerGroups: [{ id: "11111111-1111-1111-1111-111111111111", name: "Platform Reviewers", email: "platform-reviewers@contoso.com" }],
      },
    ],
  };
}

function demoPrDetails(pr) {
  const ck = (items) => {
    const failed = items.filter((i) => i.state === "failure").length, passed = items.filter((i) => i.state === "success").length;
    return { state: !items.length ? "unknown" : failed ? "failure" : passed === items.length ? "success" : "pending", total: items.length, failed, passed, items };
  };
  if (pr.provider === "github") {
    if (pr.number === 2214) {
      return { checks: ck([{ name: "build (windows)", state: "success", duration: "3m" }, { name: "test", state: "pending", duration: "running" }]) };
    }
    if (pr.number === 4840) {
      return { checks: ck([{ name: "lint", state: "success", duration: "35s" }]) };
    }
    return { checks: ck([{ name: "build (windows)", state: "success", duration: "4m" }, { name: "unit", state: "success", duration: "2m" }]) };
  }
  if (pr.number === 30560) {
    return {
      checks: ck([{ name: "Deploy-Config-CI", state: "failure", duration: "5m" }]),
      policies: [
        { name: "Minimum reviewers", state: "pending", note: "0 of 2" },
        { name: "Build: Deploy-Config-CI", state: "failure", note: "Failed" },
      ],
    };
  }
  return {
    checks: ck([{ name: `${pr.repo}-CI`, state: "success", duration: "4m" }]),
    policies: [
      { name: "Minimum reviewers", state: pr.myVote || pr.groupApproved ? "success" : "pending", note: pr.myVote || pr.groupApproved ? "Approved" : "Waiting" },
      { name: `Build: ${pr.repo}-CI`, state: "success", note: "Passed" },
    ],
  };
}
