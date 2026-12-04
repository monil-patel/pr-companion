const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync, existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

function workflowScript(file, step) {
  const yaml = readFileSync(path.join(__dirname, '..', '.github', 'workflows', file), 'utf8');
  const start = yaml.indexOf(`      - name: ${step}`);
  assert.notEqual(start, -1);
  const block = yaml.slice(start).match(/^        run: \|\r?\n((?:          .*(?:\r?\n|$)|\r?\n)+)/m);
  assert.ok(block, `Missing script for ${step}`);
  return block[1].replace(/^          /gm, '');
}

const versionScript = workflowScript('build.yml', 'Select release version');
const promoteScript = workflowScript('promote.yml', 'Promote release to stable');

function runScript(script, mock, env = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'pr-companion-release-test-'));
  const environmentFile = path.join(directory, 'env');
  try {
    const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', `${mock}\n${script}`], {
      encoding: 'utf8',
      timeout: 30000,
      env: {
        ...process.env,
        GITHUB_ENV: environmentFile,
        GITHUB_SHA: '0123456789abcdef0123456789abcdef01234567',
        GITHUB_REPOSITORY: 'example/pr-companion',
        ...env,
      },
    });
    assert.ifError(result.error);
    return {
      ...result,
      environment: existsSync(environmentFile) ? readFileSync(environmentFile, 'utf8') : '',
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const mockGit = `
function git {
  $global:LASTEXITCODE = 0
  switch ($args[0]) {
    'tag' {
      $global:LASTEXITCODE = [int]$env:TEST_TAG_EXIT
      $env:TEST_TAGS | ConvertFrom-Json
    }
    'merge-base' { $global:LASTEXITCODE = [int]$env:TEST_ANCESTOR_EXIT }
    default { throw "Unexpected git invocation: $args" }
  }
}
`;

test('release versions advance numerically above all existing version tags', () => {
  const result = runScript(versionScript, mockGit, {
    TEST_TAGS: JSON.stringify(['v0.1.2', 'v0.1.9', 'v0.1.10', 'v0.1.11-beta.1', 'v999.01.1', 'other']),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.environment, /^VERSION=0\.1\.11\r?$/m);
  assert.match(result.environment, /^ASSEMBLY_VERSION=0\.1\.11\.0\r?$/m);
  assert.match(result.environment, /^FULLVERSION=0\.1\.11\+0123456789abcdef0123456789abcdef01234567\r?$/m);
});

test('release versions preserve the highest major and minor numbers', () => {
  const result = runScript(versionScript, mockGit, {
    TEST_TAGS: JSON.stringify(['v0.99.99', 'v1.0.0', 'v1.2.3', 'v1.1.99']),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.environment, /^VERSION=1\.2\.4\r?$/m);
});

test('the first release starts at the application version', () => {
  const result = runScript(versionScript, mockGit, { TEST_TAGS: '[]' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.environment, /^VERSION=0\.1\.0\r?$/m);
});

for (const [name, env, error] of [
  ['tag lookup fails', { TEST_TAG_EXIT: '1' }, /Could not list release tags/],
  ['the commit predates a release', { TEST_ANCESTOR_EXIT: '1' }, /Release the latest main revision/],
]) {
  test(`version selection stops when ${name}`, () => {
    const result = runScript(versionScript, mockGit, { TEST_TAGS: '["v0.1.2"]', ...env });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, error);
    assert.equal(result.environment, '');
  });
}

function betaRelease() {
  return {
    isDraft: false,
    isPrerelease: true,
    assets: ['win-x64', 'win-arm64'].map(rid => ({
      name: `PrCompanion-v0.1.3-${rid}.zip`,
      state: 'uploaded',
      size: 100,
    })),
  };
}

const mockGh = `
function gh {
  $global:LASTEXITCODE = 0
  if ($args[0] -eq 'release' -and $args[1] -eq 'view') {
    $global:LASTEXITCODE = [int]$env:TEST_VIEW_EXIT
    $env:TEST_RELEASE
  } elseif ($args[0] -eq 'release' -and $args[1] -eq 'edit') {
    if (($args -join ' ') -ne 'release edit v0.1.3 --repo example/pr-companion --prerelease=false --latest') {
      throw "Unexpected promotion arguments: $args"
    }
    Write-Output 'PROMOTED'
    $global:LASTEXITCODE = [int]$env:TEST_EDIT_EXIT
  } else {
    throw "Unexpected gh invocation: $args"
  }
}
`;

test('promotion marks a complete beta stable and latest without a rebuild', () => {
  const result = runScript(promoteScript, mockGh, {
    TAG: 'v0.1.3',
    TEST_RELEASE: JSON.stringify(betaRelease()),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PROMOTED/);
});

for (const [name, mutate] of [
  ['missing x64 package', release => release.assets.shift()],
  ['missing ARM64 package', release => release.assets.pop()],
  ['empty package', release => { release.assets[0].size = 0; }],
  ['incomplete upload', release => { release.assets[1].state = 'new'; }],
  ['draft release', release => { release.isDraft = true; }],
  ['stable release', release => { release.isPrerelease = false; }],
]) {
  test(`promotion rejects a ${name}`, () => {
    const release = betaRelease();
    mutate(release);
    const result = runScript(promoteScript, mockGh, {
      TAG: 'v0.1.3',
      TEST_RELEASE: JSON.stringify(release),
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Missing or incomplete release package|Select a published beta release/);
    assert.doesNotMatch(result.stdout, /PROMOTED/);
  });
}

test('promotion rejects an invalid tag before it calls GitHub', () => {
  const result = runScript(promoteScript, mockGh, { TAG: 'v0.1.3; echo unexpected' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Tag must look like/);
  assert.doesNotMatch(result.stdout, /PROMOTED/);
});

for (const [name, env, error] of [
  ['lookup', { TEST_VIEW_EXIT: '1' }, /Could not read the selected release/],
  ['promotion', { TEST_EDIT_EXIT: '1' }, /Could not promote the selected release/],
]) {
  test(`a failed GitHub ${name} fails the workflow`, () => {
    const result = runScript(promoteScript, mockGh, {
      TAG: 'v0.1.3',
      TEST_RELEASE: JSON.stringify(betaRelease()),
      ...env,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, error);
  });
}
