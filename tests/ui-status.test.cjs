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
  `${source.slice(start, end)}\n({ providerStatus, needsSetup, bannerFailures, staleProviders, reviewBucketOf, unreviewedCount });`,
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
    org: "acme",
    repo: "app",
    number: 42,
    updated: "2026-01-02T00:00:00Z",
    ...overrides,
  });
}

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
  const opened = [], copied = [];
  const menuContext = vm.createContext({
    openUrl: (url) => opened.push(url),
    copyText: (text, what) => copied.push([text, what]),
    numberOf: (item) => `${item.provider === "github" ? "#" : "!"}${item.number}`,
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
  });
  const items = vm.runInContext("prMenuItems", menuContext)(item).filter((entry) => entry !== "-");
  assert.deepEqual(
    Array.from(items, (entry) => entry.label),
    ["Open in browser", "Open checks", "Open repository", "Copy link", "Copy branch name", "Copy as Markdown"],
  );
  for (const entry of items) entry.run();
  assert.deepEqual(opened, [item.url, item.checksUrl, item.repoUrl]);
  assert.deepEqual(copied, [
    [item.url, "link"],
    [item.head, "branch name"],
    [`[acme/app#42: Fix bug](${item.url})`, "Markdown link"],
  ]);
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
