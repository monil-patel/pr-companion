const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "src", "PrCompanion", "wwwroot", "app.js"), "utf8");
const start = source.indexOf("const MINE_BUCKETS");
const end = source.indexOf("// ---------- state ----------", start);
assert.ok(start >= 0 && end > start, "Status logic must be present");
const getStatus = vm.runInNewContext(`${source.slice(start, end)}\nstatus;`);
const getRepositories = vm.runInNewContext(`${source.slice(start, end)}\nrepositoryOptions;`);
const filterRepositories = vm.runInNewContext(`${source.slice(start, end)}\nfilterRepositoryOptions;`);
const screenHelpers = vm.runInNewContext(
  `${source.slice(start, end)}\n({ providerStatus, needsSetup, bannerFailures, staleProviders, reviewBucketOf, unreviewedCount, hiddenRuleFor, isPrHidden, badgeCount });`,
);
const renderStart = source.indexOf("// ---------- rendering ----------", end);
assert.ok(renderStart > end, "Repository filtering must be present");
const filterContext = vm.createContext({
  localStorage: { getItem: () => null },
  location: { search: "" },
  URLSearchParams,
});
vm.runInContext(source.slice(start, renderStart), filterContext);

function pr(overrides = {}) {
  return {
    role: "author",
    draft: false,
    conflicts: false,
    unresolved: 0,
    mergeReady: true,
    review: "approved",
    reviewers: [],
    policies: null,
    checks: { state: "success", total: 1, passed: 1, failed: 0, items: [] },
    ...overrides,
  };
}

test("reports each failure and its name without hiding other blockers", () => {
  const result = getStatus(
    pr({
      conflicts: true,
      review: "changes",
      unresolved: 2,
      checks: { state: "failure", total: 2, passed: 1, failed: 1, items: [{ name: "Build", state: "failure" }] },
      policies: [{ name: "Required reviewers", state: "failure" }],
    }),
  );
  assert.equal(result.sev, "bad");
  assert.deepEqual(Array.from(result.parts), [
    "Merge conflicts",
    "1 of 2 checks failed: Build",
    "1 policy failed: Required reviewers",
    "Changes requested",
    "2 unresolved comments",
  ]);
  assert.deepEqual(Array.from(result.entries[2].details), ["Required reviewers"]);
});

test("lists each authored repository once and distinguishes providers and hosts", () => {
  const repos = getRepositories([
    { role: "author", provider: "github", repoUrl: "https://github.com/acme/app", org: "acme", repo: "app" },
    { role: "author", provider: "github", repoUrl: "https://github.com/acme/app", org: "acme", repo: "app" },
    { role: "author", provider: "github", repoUrl: "https://example.com/acme/app", org: "acme", repo: "app" },
    {
      role: "author",
      provider: "ado",
      repoUrl: "https://dev.azure.com/team/project/_git/app",
      account: "team",
      org: "project",
      repo: "app",
    },
    { role: "reviewer", provider: "github", repoUrl: "https://github.com/acme/other", org: "acme", repo: "other" },
  ]);
  assert.equal(repos.length, 3);
  assert.equal(repos.find((repo) => repo.value === "https://github.com/acme/app").count, 2);
  assert.ok(
    repos.find((repo) => repo.value === "https://github.com/acme/app").label.includes("https://github.com/acme/app"),
  );
  assert.equal(repos.find((repo) => repo.value.includes("dev.azure.com")).label, "app · project (Azure DevOps)");
});

test("ranks repositories by count at rest and prioritizes prefix matches while typing", () => {
  const options = getRepositories([
    { role: "author", provider: "github", repoUrl: "https://github.com/acme/alpha", org: "acme", repo: "alpha" },
    { role: "author", provider: "github", repoUrl: "https://github.com/acme/companion", org: "acme", repo: "companion" },
    { role: "author", provider: "github", repoUrl: "https://github.com/acme/pr-companion", org: "acme", repo: "pr-companion" },
    { role: "author", provider: "github", repoUrl: "https://github.com/acme/pr-companion", org: "acme", repo: "pr-companion" },
  ]);
  assert.deepEqual(
    Array.from(filterRepositories(options, ""), (o) => o.repo),
    ["pr-companion", "alpha", "companion"],
  );
  assert.deepEqual(
    Array.from(filterRepositories(options, "comp"), (o) => o.repo),
    ["companion", "pr-companion"],
  );
  assert.deepEqual(Array.from(filterRepositories(options, "no-such-repo")), []);
});

test("combines the repository filter with provider and search filters", () => {
  filterContext.input = {
    prs: [
      { role: "author", provider: "github", repoUrl: "https://github.com/acme/app", title: "Fix login" },
      { role: "author", provider: "github", repoUrl: "https://github.com/acme/app", title: "Update docs" },
      { role: "author", provider: "ado", repoUrl: "https://dev.azure.com/team/project/_git/app", title: "Fix login" },
    ],
  };
  vm.runInContext(
    "state.data = input; settings.provider = 'all'; settings.repo = input.prs[0].repoUrl; state.query = 'fix';",
    filterContext,
  );
  assert.deepEqual(Array.from(vm.runInContext("visiblePrs().map((p) => p.title)", filterContext)), ["Fix login"]);
  vm.runInContext("settings.provider = 'ado';", filterContext);
  assert.equal(vm.runInContext("visiblePrs().length", filterContext), 0);
  vm.runInContext("settings.repo = '';", filterContext);
  assert.equal(vm.runInContext("visiblePrs().length", filterContext), 1);
});

test("uses a warning for pending, unknown, draft, or unconfirmed status", () => {
  for (const item of [
    pr({ checks: { state: "unknown", total: 0, passed: 0, failed: 0, items: [] } }),
    pr({ policies: [{ name: "Build", state: "pending" }] }),
    pr({ review: "unknown" }),
    pr({ draft: true }),
    pr({ mergeReady: false }),
  ])
    assert.equal(getStatus(item).sev, "warn");
  assert.ok(getStatus(pr({ mergeReady: false })).parts.includes("Merge readiness not confirmed"));
});

test("uses green only for a confirmed ready pull request", () => {
  const result = getStatus(pr());
  assert.equal(result.sev, "good");
  assert.deepEqual(Array.from(result.parts), ["Ready to merge"]);
});

const openedUrls = [];
const toggledKeys = [];
const renderContext = vm.createContext({
  h: (tag, props, ...children) => ({
    tag,
    props: props || {},
    children: children.flat(Infinity).filter((child) => child != null && child !== false),
  }),
  icon: (name, cls) => ({ tag: "svg", props: { name, class: cls }, children: [] }),
  status: getStatus,
  compactGroupName: vm.runInNewContext(`${source.slice(start, end)}\ncompactGroupName;`),
  state: { expanded: null },
  prDetailsErrors: new Map(),
  prDetailKey: (item) => `${item.key}@${item.updated}`,
  PROVIDER: { github: "GitHub", ado: "Azure DevOps" },
  PROVIDER_ICON: {},
  numberOf: (item) => `#${item.number}`,
  ago: () => "now",
  shortAgo: () => "now",
  openUrl: (url) => openedUrls.push(url),
  toggle: (key) => toggledKeys.push(key),
  window: { getSelection: () => ({ isCollapsed: true }) },
});
vm.runInContext(
  source.slice(source.indexOf("function prRow("), source.indexOf("function showStatusTooltip(")),
  renderContext,
);
vm.runInContext(source.slice(source.indexOf("function detail("), source.indexOf("function toggle(")), renderContext);
const renderRow = vm.runInContext("prRow", renderContext);
const renderDetail = vm.runInContext("detail", renderContext);

function nodes(node) {
  return typeof node === "object" ? [node, ...node.children.flatMap(nodes)] : [];
}

function renderedPr(overrides = {}) {
  return pr({
    provider: "github",
    key: "github/acme/app/42",
    url: "https://github.com/acme/app/pull/42",
    repoUrl: "https://github.com/acme/app",
    org: "acme",
    repo: "app",
    number: 42,
    updated: "2026-01-02T00:00:00Z",
    ...overrides,
  });
}

function groupingView(savedSettings = {}) {
  const store = new Map([["prc.settings", JSON.stringify({ provider: "all", ...savedSettings })]]);
  const list = { replaceChildren: (...children) => { list.children = children; } };
  const more = { addEventListener: (_, handler) => { more.click = handler; } };
  const menu = {};
  const context = vm.createContext({
    localStorage: { getItem: (key) => store.get(key) || null, setItem: (key, value) => store.set(key, value) },
    location: { search: "" },
    URLSearchParams,
    h: renderContext.h,
    icon: renderContext.icon,
    PROVIDER: renderContext.PROVIDER,
    $: (id) => ({ list, more })[id],
    demo: false,
    showMenu: (items) => { menu.items = items; },
    hideStatusTooltip: () => {},
    closeSearchPanel: () => {},
    clearAllFilters: () => {},
    applyCursor: () => {},
    prRow: (item) => item.key,
    adoOrgsWithoutGroups: () => [],
    toast: () => {},
  });
  vm.runInContext(source.slice(start, renderStart), context);
  vm.runInContext(source.slice(source.indexOf("function renderList()"), source.indexOf("const numberOf")), context);
  vm.runInContext(
    source.slice(source.indexOf('$("more").addEventListener'), source.indexOf('$("search").addEventListener("focus"')),
    context,
  );
  vm.runInContext("function render() { renderList(); }", context);
  return {
    context, store, list,
    openMenu() { more.click({ currentTarget: { getBoundingClientRect: () => ({ right: 380, bottom: 40 }) } }); return menu.items; },
    groups: () => list.children.filter((child) => child.props?.class === "group group-toggle"),
    rows: () => list.children.filter((child) => typeof child === "string"),
    render(prs, tab = "mine") {
      context.input = prs;
      context.tab = tab;
      vm.runInContext("state.data = { prs: input }; state.tab = tab; renderList();", context);
    },
  };
}

test("keeps status groups and recently updated order by default", () => {
  const view = groupingView();
  view.render([
    renderedPr({ key: "old-alpha", repo: "alpha", updated: "2026-01-01T00:00:00Z" }),
    renderedPr({ key: "new-zebra", repo: "zebra", updated: "2026-01-03T00:00:00Z" }),
  ]);
  assert.deepEqual(view.rows(), ["new-zebra", "old-alpha"]);
  assert.ok(nodes(view.groups()[0]).some((node) => node.children.includes("Ready to merge")));
});

test("replaces status groups with repository groups on both tabs", () => {
  for (const tab of ["mine", "review"]) {
    const view = groupingView({ groupBy: "repository" });
    const items = [
      renderedPr({ key: "zebra", repo: "Zebra", repoUrl: "https://github.com/acme/zebra" }),
      renderedPr({ key: "alpha-other", repo: "alpha", org: "other", repoUrl: "https://github.com/other/alpha" }),
      renderedPr({ key: "alpha-old", repo: "Alpha", repoUrl: "https://github.com/acme/alpha", conflicts: true, updated: "2026-01-01T00:00:00Z" }),
      renderedPr({ key: "alpha-new", repo: "Alpha", repoUrl: "https://github.com/acme/alpha", updated: "2026-01-03T00:00:00Z" }),
      renderedPr({ key: "alpha-ado", provider: "ado", repo: "alpha", repoUrl: "https://dev.azure.com/team/acme/_git/alpha" }),
      renderedPr({ key: "alpha-draft", repo: "Alpha", repoUrl: "https://github.com/acme/alpha", draft: true, updated: "2025-12-01T00:00:00Z" }),
    ].map((item) => ({ ...item, role: tab === "review" ? "reviewer" : "author" }));
    view.render(items, tab);
    assert.deepEqual(view.rows(), ["alpha-ado", "alpha-new", "alpha-old", "alpha-draft", "alpha-other", "zebra"]);
    assert.deepEqual(view.groups().map((group) => group.children[1].children[0].children[0]), [
      "alpha · acme (Azure DevOps)", "Alpha · acme (GitHub)", "alpha · other (GitHub)", "Zebra · acme (GitHub)",
    ]);
    assert.ok(view.groups()[1].children[2].children.includes("3"));
  }
});

test("menu saves grouping, marks the active choice, and restores status groups", () => {
  const view = groupingView();
  view.render([
    renderedPr({ key: "alpha", repo: "alpha", repoUrl: "https://github.com/acme/alpha", updated: "2026-01-01T00:00:00Z" }),
    renderedPr({ key: "zebra", repo: "zebra", repoUrl: "https://github.com/acme/zebra", updated: "2026-01-03T00:00:00Z" }),
  ]);
  vm.runInContext("state.cursor = 1;", view.context);
  let menu = view.openMenu();
  assert.ok(menu.some((item) => item.header === "Group by"));
  assert.equal(menu.find((item) => item.label === "Status").checked, true);
  menu.find((item) => item.label === "Repository").run();
  assert.deepEqual(view.rows(), ["alpha", "zebra"]);
  assert.equal(vm.runInContext("state.cursor", view.context), -1);
  const saved = JSON.parse(view.store.get("prc.settings"));
  const reopened = groupingView(saved);
  reopened.render(view.context.input);
  assert.deepEqual(reopened.rows(), ["alpha", "zebra"]);
  menu = view.openMenu();
  assert.equal(menu.find((item) => item.label === "Repository").checked, true);
  assert.equal(menu.find((item) => item.label === "Status").checked, false);
  menu.find((item) => item.label === "Status").run();
  assert.deepEqual(view.rows(), ["zebra", "alpha"]);
  assert.ok(nodes(view.groups()[0]).some((node) => node.children.includes("Ready to merge")));
});

test("repository groups collapse independently and respect search and provider filters", () => {
  const view = groupingView({ groupBy: "repository" });
  const items = [
    renderedPr({ key: "gh", title: "Fix login" }),
    renderedPr({ key: "ado", title: "Fix build", provider: "ado", repoUrl: "https://dev.azure.com/team/acme/_git/app" }),
  ];
  view.render(items);
  view.groups()[0].props.onclick();
  assert.deepEqual(view.rows(), ["gh"]);
  view.openMenu().find((item) => item.label === "Status").run();
  assert.deepEqual(view.rows(), ["gh", "ado"]);
  view.openMenu().find((item) => item.label === "Repository").run();
  assert.deepEqual(view.rows(), ["gh"]);
  vm.runInContext("settings.provider = 'github'; state.query = 'login';", view.context);
  view.render(items);
  assert.deepEqual(view.rows(), ["gh"]);
  assert.equal(view.groups().length, 1);
});

test("review groups use compact names, separate dropdowns, and unique PR counts", () => {
  const view = groupingView();
  const groupName = "[TEAM FOUNDATION]\\ES Developer Productivity - Platform Reviewers";
  const items = [
    renderedPr({ key: "direct", role: "reviewer", reviewAssignment: "direct", requestedGroups: ["Core"] }),
    renderedPr({ key: "shared", role: "reviewer", reviewAssignment: "group", requestedGroups: [groupName, "Core", "Core"] }),
    renderedPr({ key: "core", role: "reviewer", reviewAssignment: "group", requestedGroups: ["Core"] }),
    renderedPr({ key: "reviewed", role: "reviewer", reviewAssignment: "group", requestedGroups: ["Core"], myVote: "approved" }),
    renderedPr({ key: "draft", role: "reviewer", reviewAssignment: "group", requestedGroups: ["Core"], draft: true }),
  ];
  view.render(items, "review");
  assert.deepEqual(view.rows(), ["direct"]);
  const groups = view.groups();
  assert.equal(groups.length, 5);
  assert.equal(groups[1].props["aria-expanded"], "false");
  assert.equal(groups[1].children[1].children[0].children[0], "Core");
  assert.equal(groups[1].children[2].children[0], "2");
  assert.equal(groups[2].children[1].children[0].children[0], "ES Developer Productivity - Platform Reviewers");
  assert.ok(groups[2].props.title.includes(groupName));
  groups[1].props.onclick();
  assert.deepEqual(view.rows(), ["direct", "shared", "core"]);
  view.groups()[2].props.onclick();
  assert.deepEqual(view.rows(), ["direct", "shared", "core", "shared"]);
  view.groups()[1].props.onclick();
  assert.deepEqual(view.rows(), ["direct", "shared"]);
});

test("review dropdowns distinguish accounts and providers and preserve state across filters", () => {
  const view = groupingView();
  const items = [
    renderedPr({ key: "one", role: "reviewer", reviewAssignment: "group", requestedGroups: ["Core"], account: "one" }),
    renderedPr({ key: "two", role: "reviewer", reviewAssignment: "group", requestedGroups: ["Core"], account: "two" }),
    renderedPr({ key: "ado", role: "reviewer", reviewAssignment: "group", requestedGroups: ["Core"], account: "one", provider: "ado" }),
    renderedPr({ key: "unnamed", role: "reviewer", reviewAssignment: "group", requestedGroups: ["", " "] }),
  ];
  view.render(items, "review");
  assert.equal(view.groups().length, 4);
  const first = view.groups()[0];
  assert.ok(first.props.title.includes("Azure DevOps"));
  first.props.onclick();
  assert.deepEqual(view.rows(), ["ado"]);
  vm.runInContext("settings.provider = 'github'; state.query = 'core';", view.context);
  view.render(items, "review");
  assert.equal(view.groups().length, 2);
  assert.deepEqual(view.rows(), []);
  vm.runInContext("settings.provider = 'ado';", view.context);
  view.render(items, "review");
  assert.equal(view.groups().length, 1);
  assert.deepEqual(view.rows(), ["ado"]);
});

test("review row tags omit the group namespace but preserve the full name on hover", () => {
  const name = "[TEAM FOUNDATION]\\ES Developer Productivity";
  const row = renderRow(renderedPr({ role: "reviewer", reviewAssignment: "group", requestedGroups: [name, "Core"] }));
  const tag = nodes(row).find((node) => node.props.class === "via-tag");
  assert.equal(tag.children[0], "via ES Developer Productivity +1");
  assert.ok(tag.props.title.includes(name));
});

test("group dropdowns omit redundant via pills but keep teammate approval visible", () => {
  const item = renderedPr({ role: "reviewer", reviewAssignment: "group", requestedGroups: ["Core"] });
  assert.ok(!nodes(renderRow(item, true)).some((node) => node.props.class?.includes("via-tag")));
  const approved = renderRow({ ...item, groupApproved: true }, true);
  assert.ok(nodes(approved).some((node) => node.children.includes("Approved by teammate")));
  assert.ok(!nodes(approved).some((node) => node.children.includes("via Core")));
  assert.ok(nodes(renderRow(item)).some((node) => node.children.includes("via Core")));
  const view = groupingView();
  const contexts = [];
  view.context.prRow = (pr, grouped) => { contexts.push(grouped); return pr.key; };
  view.render([item], "review");
  view.groups()[0].props.onclick();
  assert.deepEqual(contexts, [true]);
  contexts.length = 0;
  view.openMenu().find((entry) => entry.label === "Repository").run();
  assert.deepEqual(contexts, [false]);
});

test("author rules match exact names within a provider and account on both tabs", () => {
  const item = renderedPr({ author: "Build Bot", account: "account-one", conflicts: true });
  const rule = screenHelpers.hiddenRuleFor(item, "author");
  assert.equal(screenHelpers.isPrHidden({ ...item, author: "build bot" }, [rule]), true);
  assert.equal(screenHelpers.isPrHidden({ ...item, role: "reviewer", repoUrl: "https://github.com/acme/other" }, [rule]), true);
  for (const other of [
    { ...item, author: "Build Bot 2" },
    { ...item, account: "account-two" },
    { ...item, provider: "ado" },
  ]) assert.equal(screenHelpers.isPrHidden(other, [rule]), false);
  const literal = renderedPr({ author: "<img src=x onerror=alert(1)>", account: "account-one" });
  assert.equal(screenHelpers.isPrHidden(literal, [screenHelpers.hiddenRuleFor(literal, "author")]), true);
});

test("repository rules use the exact URL across accounts without hiding same-named repositories", () => {
  const item = renderedPr();
  const rule = screenHelpers.hiddenRuleFor(item, "repository");
  assert.equal(screenHelpers.isPrHidden({ ...item, account: "other", role: "reviewer" }, [rule]), true);
  assert.equal(screenHelpers.isPrHidden({ ...item, repoUrl: item.repoUrl.toUpperCase() }, [rule]), true);
  for (const repoUrl of ["https://github.com/other/app", "https://enterprise.example/acme/app", `${item.repoUrl}-tools`]) {
    assert.equal(screenHelpers.isPrHidden({ ...item, repoUrl }, [rule]), false);
  }
});

test("hidden rules persist, deduplicate, update badge inputs, and restore PRs when removed", () => {
  const view = groupingView();
  const items = [
    renderedPr({ key: "bot-mine", author: "bot", account: "one", conflicts: true }),
    renderedPr({ key: "bot-review", author: "bot", account: "one", role: "reviewer" }),
    renderedPr({ key: "human-review", author: "human", account: "one", role: "reviewer" }),
  ];
  view.render(items);
  vm.runInContext("addHiddenRule(hiddenRuleFor(input[0], 'author')); addHiddenRule(hiddenRuleFor(input[0], 'author'));", view.context);
  const saved = JSON.parse(view.store.get("prc.settings"));
  assert.equal(saved.hiddenRules.length, 1);
  assert.equal(vm.runInContext("badgeCount(availablePrs())", view.context), 1);
  assert.deepEqual(view.rows(), []);
  assert.ok(nodes({ children: view.list.children }).some((node) => node.children.includes("No visible pull requests")));
  const reopened = groupingView(saved);
  reopened.render(items, "review");
  assert.deepEqual(reopened.rows(), ["human-review"]);
  vm.runInContext("removeHiddenRule(settings.hiddenRules[0]);", reopened.context);
  assert.deepEqual(reopened.rows(), ["bot-review", "human-review"]);
  assert.equal(vm.runInContext("badgeCount(availablePrs())", reopened.context), 3);
  assert.equal(JSON.parse(reopened.store.get("prc.settings")).hiddenRules.length, 0);
});

test("hidden rules combine with search, provider, and repository filters", () => {
  const hidden = renderedPr({ key: "hidden", author: "bot", account: "one", title: "Fix login" });
  const view = groupingView({ hiddenRules: [screenHelpers.hiddenRuleFor(hidden, "author")], repo: hidden.repoUrl });
  const items = [
    hidden,
    renderedPr({ key: "visible", author: "human", title: "Fix login" }),
    renderedPr({ key: "other-repo", author: "human", title: "Fix login", repoUrl: "https://github.com/acme/other" }),
    renderedPr({ key: "other-title", author: "human", title: "Update docs" }),
  ];
  vm.runInContext("state.query = 'login';", view.context);
  view.render(items);
  assert.deepEqual(view.rows(), ["visible"]);
  vm.runInContext("settings.provider = 'ado';", view.context);
  view.render(items);
  assert.deepEqual(view.rows(), []);
});

test("the settings section adds and removes an author rule", () => {
  const view = groupingView();
  view.render([renderedPr({ author: "bot", account: "one" })]);
  vm.runInContext(source.slice(source.indexOf("function hiddenRulesSection("), source.indexOf("function renderAccounts(")), view.context);
  const section = () => vm.runInContext("hiddenRulesSection()", view.context);
  let elements = nodes({ props: {}, children: section() });
  const form = elements.find((node) => node.tag === "form");
  const select = elements.find((node) => node.props["aria-label"] === "Choose an author to hide");
  select.value = "0";
  select.props.onchange({ target: select });
  assert.equal(elements.find((node) => node.props.type === "submit").disabled, false);
  form.props.onsubmit({ preventDefault() {} });
  assert.equal(JSON.parse(view.store.get("prc.settings")).hiddenRules[0].value, "bot");
  elements = nodes({ props: {}, children: section() });
  elements.find((node) => node.props["aria-label"] === "Show pull requests from bot").props.onclick();
  assert.deepEqual(view.rows(), ["github/acme/app/42"]);
});

test("refreshes every copy of a PR shared by multiple review groups", () => {
  const item = renderedPr({ role: "reviewer", reviewAssignment: "group", requestedGroups: ["Core", "Platform"] });
  let statusUpdates = 0, detailUpdates = 0;
  const row = () => ({
    querySelector: (selector) => selector.includes("status-icon")
      ? { setAttribute() {}, replaceChildren() { statusUpdates++; } }
      : { replaceWith() { detailUpdates++; } },
  });
  const context = vm.createContext({
    state: { data: { prs: [item] }, expanded: item.key },
    document: { querySelectorAll: () => [row(), row()] },
    CSS: { escape: (key) => key },
    status: getStatus,
    icon: renderContext.icon,
    detail: renderDetail,
    $: () => ({ hidden: true }),
  });
  vm.runInContext(
    source.slice(source.indexOf("function refreshPrDetailSurface("), source.indexOf("function showStatusTooltip(")),
    context,
  );
  context.key = item.key;
  vm.runInContext("refreshPrDetailSurface(key)", context);
  assert.equal(statusUpdates, 2);
  assert.equal(detailUpdates, 2);
});

test("toggles details on row click and opens the PR from the open button", () => {
  const item = renderedPr();
  renderContext.state.expanded = item.key;
  const row = renderRow(item);
  openedUrls.length = 0;
  toggledKeys.length = 0;
  row.props.onclick({ target: { closest: () => null } });
  assert.deepEqual(toggledKeys, [item.key]);
  assert.deepEqual(openedUrls, []);
  row.props.onclick({ target: { closest: (sel) => (sel.includes(".detail") ? { className: "detail" } : null) } });
  assert.equal(toggledKeys.length, 1);

  const openBtn = nodes(row).find((node) => node.tag === "button" && node.props.class === "open-btn");
  assert.ok(openBtn);
  let stopped = false;
  openBtn.props.onclick({ stopPropagation: () => { stopped = true; } });
  assert.equal(stopped, true);
  assert.deepEqual(openedUrls, [item.url]);
  assert.equal(nodes(row).filter((node) => node.tag === "button").length, 2);
});

test("summarizes successful checks and policies while preserving all other results", () => {
  const detail = renderDetail(
    renderedPr({
      policies: [
        ...Array.from({ length: 20 }, (_, i) => ({ name: `Approved policy ${i}`, state: "success" })),
        { name: "Required link", state: "failure", note: "rejected" },
        { name: "Build policy", state: "pending", note: "queued" },
        { name: "Unknown policy", state: "unknown" },
      ],
      checks: {
        state: "failure",
        items: [
          { name: "Passing check", state: "success" },
          { name: "Failed check", state: "failure", duration: "2m" },
          { name: "Pending check", state: "pending" },
          { name: "Unknown check", state: "unknown" },
        ],
      },
    }),
  );
  const names = nodes(detail)
    .filter((node) => node.props.class === "name")
    .map((node) => node.children[0]);
  assert.deepEqual(names, [
    "None",
    "Required link",
    "Build policy",
    "Unknown policy",
    "20 passed",
    "Failed check",
    "Pending check",
    "Unknown check",
    "1 passed",
  ]);
  assert.equal(nodes(detail).filter((node) => node.props.class === "glyph warn").length, 4);
});

test("renders all-passing and missing status results without hiding unknown status", () => {
  const passing = renderDetail(
    renderedPr({
      checks: {
        items: [
          { name: "Build", state: "success" },
          { name: "Tests", state: "success" },
        ],
      },
    }),
  );
  assert.deepEqual(
    nodes(passing)
      .filter((node) => node.props.class === "name")
      .map((node) => node.children[0]),
    ["None", "2 passed"],
  );
  const missing = renderDetail(renderedPr());
  assert.ok(nodes(missing).some((node) => node.children.includes("No status reported")));
});

test("exposes browser and copy actions in the row menu", () => {
  const opened = [], copied = [], hidden = [];
  const menuContext = vm.createContext({
    openUrl: (url) => opened.push(url),
    copyText: (text, what) => copied.push([text, what]),
    numberOf: (item) => `${item.provider === "github" ? "#" : "!"}${item.number}`,
    hiddenRuleFor: screenHelpers.hiddenRuleFor,
    addHiddenRule: (rule) => hidden.push(rule.type),
  });
  vm.runInContext(
    source.slice(source.indexOf("function prMenuItems("), source.indexOf('$("more").addEventListener')),
    menuContext,
  );
  const item = renderedPr({
    repoUrl: "https://github.com/acme/app",
    checksUrl: "https://github.com/acme/app/pull/42/checks",
    head: "feature/pr-42",
    title: "Fix bug",
    author: "bot",
  });
  const items = vm.runInContext("prMenuItems", menuContext)(item).filter((entry) => entry !== "-");
  assert.deepEqual(
    Array.from(items, (entry) => entry.label),
    ["Open in browser", "Open checks", "Open repository", "Copy link", "Copy branch name", "Copy as Markdown", "Hide this author", "Hide this repository"],
  );
  for (const entry of items) entry.run();
  assert.deepEqual(opened, [item.url, item.checksUrl, item.repoUrl]);
  assert.deepEqual(copied, [
    [item.url, "link"],
    [item.head, "branch name"],
    [`[acme/app#42: Fix bug](${item.url})`, "Markdown link"],
  ]);
  assert.deepEqual(hidden, ["author", "repository"]);
});

test("routes zero-account states to setup and suppresses unconnected provider banners", () => {
  const signedOut = {
    accounts: [],
    providers: {
      github: { ok: false, status: "signed_out" },
      ado: { ok: true, status: "not_installed" },
    },
  };
  assert.equal(screenHelpers.needsSetup(signedOut), true);
  assert.equal(screenHelpers.providerStatus(signedOut, "github"), "signed_out");
  assert.equal(screenHelpers.providerStatus(signedOut, "ado"), "not_installed");
  assert.deepEqual([...screenHelpers.bannerFailures(signedOut)], []);

  const githubOnly = {
    accounts: [{ id: "gh1", provider: "github", ok: true, enabled: true }],
    providers: {
      github: { ok: true, status: "ready" },
      ado: { ok: true, status: "signed_out" },
    },
  };
  assert.equal(screenHelpers.needsSetup(githubOnly), false);
  assert.deepEqual([...screenHelpers.bannerFailures(githubOnly)], []);

  const adoOnly = {
    accounts: [{ id: "ado1", provider: "ado", ok: true, enabled: true }],
    providers: {
      github: { ok: false, status: "signed_out" },
      ado: { ok: true, status: "ready" },
    },
  };
  assert.deepEqual([...screenHelpers.bannerFailures(adoOnly)], []);

  const expiredAdo = {
    accounts: [
      { id: "gh1", provider: "github", ok: true, enabled: true },
      { id: "ado1", provider: "ado", ok: false, enabled: true },
    ],
    providers: {
      github: { ok: true, status: "ready" },
      ado: { ok: false, status: "error", message: "Expired" },
    },
  };
  assert.deepEqual(
    [...screenHelpers.bannerFailures(expiredAdo)].map(([id]) => id),
    ["ado"],
  );

  const staleAdo = {
    accounts: [
      { id: "gh1", provider: "github", ok: true, enabled: true },
      { id: "ado1", provider: "ado", ok: true, enabled: true },
    ],
    providers: {
      github: { ok: true, status: "ready" },
      ado: { ok: true, status: "stale", message: "Timed out", lastSuccess: "2026-01-02T00:00:00Z" },
    },
  };
  assert.equal(screenHelpers.providerStatus(staleAdo, "ado"), "stale");
  assert.deepEqual([...screenHelpers.bannerFailures(staleAdo)], []);
  assert.deepEqual(
    [...screenHelpers.staleProviders(staleAdo)].map(([id]) => id),
    ["ado"],
  );
});

test("shows welcome only when setup is needed and skips it for signed-in users", () => {
  const renderEnd = source.indexOf("function render()");
  const store = new Map();
  const ctx = {
    demo: false,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    location: { search: "" },
    URLSearchParams,
  };
  const viewCtx = vm.runInNewContext(`${source.slice(start, renderEnd)}\n({ state, activeView });`, ctx);

  assert.equal(viewCtx.state.view, "list");
  viewCtx.state.data = { accounts: [{ id: "gh1", provider: "github", ok: true, enabled: true }], providers: { github: { ok: true, status: "ready" } } };
  assert.equal(viewCtx.activeView(), "list");

  viewCtx.state.data = { accounts: [], providers: { github: { ok: false, status: "not_installed" } } };
  assert.equal(viewCtx.activeView(), "welcome");

  store.set("prc.welcomed", "1");
  assert.equal(viewCtx.activeView(), "setup");
});

test("buckets, counts, and summarizes reviewer pull requests accurately", () => {
  const direct = pr({
    role: "reviewer",
    reviewAssignment: "direct",
    myVote: null,
    mergeReady: false,
    review: "pending",
  });
  const viaGroup = pr({
    role: "reviewer",
    reviewAssignment: "group",
    requestedGroups: ["[OS]\\DevProd"],
    myVote: null,
    groupApproved: false,
    mergeReady: false,
    review: "pending",
  });
  const viaGroupCovered = pr({
    role: "reviewer",
    reviewAssignment: "group",
    requestedGroups: ["[OS]\\DevProd"],
    myVote: null,
    groupApproved: true,
    mergeReady: true,
    review: "approved",
  });
  const voted = pr({
    role: "reviewer",
    reviewAssignment: "direct",
    myVote: "approved",
    review: "approved",
  });
  const draft = pr({
    role: "reviewer",
    draft: true,
    reviewAssignment: "direct",
    myVote: null,
  });

  assert.equal(screenHelpers.reviewBucketOf(direct), "direct");
  assert.equal(screenHelpers.reviewBucketOf(viaGroup), "group");
  assert.equal(screenHelpers.reviewBucketOf(viaGroupCovered), "group");
  assert.equal(screenHelpers.reviewBucketOf(voted), "reviewed");
  assert.equal(screenHelpers.reviewBucketOf(draft), "draft");
  assert.equal(screenHelpers.unreviewedCount([direct, viaGroup, viaGroupCovered, voted, draft]), 2);

  assert.equal(getStatus(direct).sev, "warn");
  assert.deepEqual(Array.from(getStatus(direct).parts), ["Waiting on your review"]);

  assert.equal(getStatus(viaGroup).sev, "warn");
  assert.deepEqual(Array.from(getStatus(viaGroup).parts), ["Requested via group: [OS]\\DevProd"]);

  assert.equal(getStatus(viaGroupCovered).sev, "good");
  assert.deepEqual(Array.from(getStatus(viaGroupCovered).parts), [
    "Requested via group: [OS]\\DevProd",
    "Already approved by a teammate",
  ]);

  assert.equal(getStatus(voted).sev, "good");
  assert.deepEqual(Array.from(getStatus(voted).parts), ["You approved"]);

  const conflictReview = pr({
    role: "reviewer",
    reviewAssignment: "direct",
    conflicts: true,
    myVote: "changes",
  });
  assert.equal(getStatus(conflictReview).sev, "bad");
  assert.deepEqual(Array.from(getStatus(conflictReview).parts), ["You requested changes", "Merge conflicts"]);
});

test("filters reviewer tab pull requests and searches by requested group name", () => {
  filterContext.input = {
    prs: [
      { role: "author", provider: "github", repoUrl: "https://github.com/acme/app", title: "My PR" },
      {
        role: "reviewer",
        provider: "ado",
        repoUrl: "https://dev.azure.com/team/project/_git/service",
        org: "project",
        repo: "service",
        author: "Priya",
        title: "Update retry policy",
        requestedGroups: ["[OS]\\DevProd"],
      },
      {
        role: "reviewer",
        provider: "github",
        repoUrl: "https://github.com/acme/app",
        org: "acme",
        repo: "app",
        author: "Alex",
        title: "Add metrics",
        requestedGroups: ["acme/platform"],
      },
    ],
  };
  const reviewerRepos = getRepositories(filterContext.input.prs, "reviewer");
  assert.equal(reviewerRepos.length, 2);

  vm.runInContext(
    "state.data = input; state.tab = 'review'; settings.provider = 'all'; settings.repo = ''; state.query = 'devprod';",
    filterContext,
  );
  assert.deepEqual(
    Array.from(vm.runInContext("visiblePrs().map((p) => p.title)", filterContext)),
    ["Update retry policy"],
  );

  vm.runInContext("state.tab = 'mine'; state.query = '';", filterContext);
  assert.deepEqual(Array.from(vm.runInContext("visiblePrs().map((p) => p.title)", filterContext)), ["My PR"]);
});

test("handles rollup-only check status and lazy detail loading placeholders", () => {
  const failedRollup = getStatus(
    pr({
      role: "reviewer",
      reviewAssignment: "direct",
      myVote: null,
      detailsLoaded: false,
      checks: { state: "failure", total: 0, passed: 0, failed: 0, items: [] },
    }),
  );
  assert.equal(failedRollup.sev, "bad");
  assert.ok(failedRollup.parts.includes("Checks failed"));
  assert.ok(!failedRollup.parts.some((p) => p.includes("0 of 0")));

  const pendingRollup = getStatus(
    pr({
      role: "reviewer",
      reviewAssignment: "direct",
      myVote: null,
      detailsLoaded: false,
      checks: { state: "pending", total: 0, passed: 0, failed: 0, items: [] },
    }),
  );
  assert.ok(pendingRollup.parts.includes("Checks running"));

  const ghLoading = renderDetail(renderedPr({ role: "reviewer", detailsLoaded: false }));
  assert.ok(nodes(ghLoading).some((n) => n.children.includes("Loading checks…")));

  const adoItem = renderedPr({ provider: "ado", role: "reviewer", detailsLoaded: false });
  const adoLoading = renderDetail(adoItem);
  assert.ok(nodes(adoLoading).some((n) => n.children.includes("Loading policies & builds…")));

  renderContext.prDetailsErrors.set(renderContext.prDetailKey(adoItem), "Timed out");
  const adoFailed = renderDetail(adoItem);
  assert.ok(nodes(adoFailed).some((n) => n.children.includes("Couldn't load details")));
  assert.ok(nodes(adoFailed).some((n) => n.tag === "button" && n.children.includes("Retry")));
  renderContext.prDetailsErrors.clear();

  const cachedItem = renderedPr({ role: "reviewer", detailsLoaded: false, checks: { state: "pending", total: 0, passed: 0, failed: 0, items: [] } });
  const loadedChecks = { state: "success", total: 1, passed: 1, failed: 0, items: [{ name: "CI", state: "success" }] };
  filterContext.cachedPrs = [cachedItem];
  filterContext.loadedChecks = loadedChecks;
  vm.runInContext(
    "prDetailsCache.set(prDetailKey(cachedPrs[0]), { checks: loadedChecks, policies: null }); applyCachedDetails(cachedPrs);",
    filterContext,
  );
  assert.equal(cachedItem.detailsLoaded, true);
  assert.equal(cachedItem.checks.total, 1);
});
