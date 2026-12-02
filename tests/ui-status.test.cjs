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
  assert.ok(
    repos.find((repo) => repo.value === "https://github.com/acme/app").label.includes("https://github.com/acme/app"),
  );
  assert.equal(repos.find((repo) => repo.value.includes("dev.azure.com")).label, "app · project (Azure DevOps)");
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
