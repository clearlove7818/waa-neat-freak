import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  TOOL_VERSION,
  isProtectedRulePath,
  classifyHeader,
  classifyDocument,
  runSense,
  runInventory,
  runCheck,
  runSnapshot,
  runFreeze,
  runVerify,
} from '../scripts/doc-tool.mjs';
import {
  VAULT_TOOL_VERSION,
  resolveVaultConfig,
  checkRedaction,
  renderTemplate,
  runVaultInit,
  runVaultStatus,
  runVaultCapture,
  runVaultClose,
} from '../scripts/vault-tool.mjs';
import {
  isCredentialFilePath,
  isTestFixtureDirSegments,
} from '../scripts/lib/core-guard.mjs';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..');
const DOC_TOOL = path.join(REPO_ROOT, 'scripts', 'doc-tool.mjs');
const VAULT_TOOL = path.join(REPO_ROOT, 'scripts', 'vault-tool.mjs');

const CAN_ENFORCE_CHMOD =
  process.platform !== 'win32' &&
  (typeof process.getuid !== 'function' || process.getuid() !== 0);

const ALL_30_DIAGNOSTIC_CODES = [
  'BROKEN_LINK',
  'BROKEN_ANCHOR',
  'MISSING_BASELINE',
  'DUPLICATE_BASELINE',
  'MISPLACED_BASELINE',
  'MISSING_TRUNK',
  'DUPLICATE_TRUNK',
  'HANDOFF_FORBIDDEN_BASELINE',
  'PROCESS_ARCHIVE_LINK',
  'VIBE_MAP_REVERSE_HANDOFF',
  'UNREADABLE_FILE',
  'VIBE_MAP_MISSING_STOPLINE',
  'VIBE_MAP_UPPER_LINK',
  'VIBE_MAP_UPPER_TECH_LITERAL',
  'RETIRED_TERM_RESIDUE',
  'UNKNOWN_CONTRACT_ROLE',
  'ENTRY_UNREADABLE',
  'ENTRY_NOT_DIRECTORY',
  'INVALID_SCOPE',
  'PROTECTED_RULE_TARGET',
  'ANCHOR_UNVERIFIED_PROTECTED_RULE',
  'PROTECTED_RULE_UNSTATTABLE',
  'LINK_TO_UNCONFIRMED_HANDOFF_CANDIDATE',
  'VIBE_MAP_EXTRA_HTML_ANCHOR',
  'STANDALONE_BASELINE_IN_TREE',
  'MISSING_REFERENCED_PATH',
  'UNDATED_TEMPORAL_ASSERTION',
  'STALE_PACKAGE_SCRIPT',
  'STALE_CLI_FLAG',
  'SENSITIVE_LITERAL_LEAK',
];

const CHMOD_ONLY_CODES = new Set(['UNREADABLE_FILE', 'PROTECTED_RULE_UNSTATTABLE']);
const observedCheckCodes = new Set();

function recordCheckCodes(checkOut) {
  for (const e of checkOut?.result?.errors || []) {
    observedCheckCodes.add(e.code);
  }
  for (const w of checkOut?.result?.warnings || []) {
    observedCheckCodes.add(w.code);
  }
  return checkOut;
}

function checkAndTrack(options = {}) {
  return recordCheckCodes(runCheck(options));
}

function makeTmpDir(prefix = 'waa-neat-freak-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(root, rel, content) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function buildIsolatedEnv(isoRoot, envExtra = {}) {
  const env = { ...process.env };
  delete env.CODEX_HOME;
  delete env.CLAUDE_CONFIG_DIR;
  delete env.GEMINI_CLI_HOME;
  delete env.WAA_NEAT_FREAK_CONFIG_DIR;
  delete env.USERPROFILE;
  const isoHome = path.join(isoRoot, 'home');
  const isoXdg = path.join(isoRoot, 'xdg');
  const isoTmp = path.join(isoRoot, 'tmp');
  fs.mkdirSync(isoHome, { recursive: true });
  fs.mkdirSync(isoXdg, { recursive: true });
  fs.mkdirSync(isoTmp, { recursive: true });
  env.HOME = isoHome;
  env.XDG_CONFIG_HOME = isoXdg;
  env.TMPDIR = isoTmp;
  for (const [k, v] of Object.entries(envExtra || {})) {
    if (v === undefined) {
      delete env[k];
    } else {
      env[k] = v;
    }
  }
  return env;
}

function runCli(scriptPath, args, envExtra = {}, inputOrOpts = undefined) {
  const isoRoot = makeTmpDir('waa-nf-cli-env-');
  try {
    const opts =
      inputOrOpts && typeof inputOrOpts === 'object' && !Buffer.isBuffer(inputOrOpts)
        ? inputOrOpts
        : { input: inputOrOpts };
    const env = buildIsolatedEnv(isoRoot, envExtra);
    return spawnSync(process.execPath, [scriptPath, ...args], {
      encoding: 'utf8',
      env,
      cwd: opts.cwd,
      input: opts.input,
    });
  } finally {
    fs.rmSync(isoRoot, { recursive: true, force: true });
  }
}

function runCliAsync(scriptPath, args, envExtra = {}, opts = {}) {
  const isoRoot = makeTmpDir('waa-nf-cli-async-');
  const env = buildIsolatedEnv(isoRoot, envExtra);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      env,
      cwd: opts.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (err) => {
      fs.rmSync(isoRoot, { recursive: true, force: true });
      reject(err);
    });
    child.on('close', (status) => {
      fs.rmSync(isoRoot, { recursive: true, force: true });
      resolve({ status, stdout, stderr });
    });
    if (opts.input !== undefined) {
      child.stdin.write(opts.input);
    }
    child.stdin.end();
  });
}

function withChmod(targetPath, mode, fn) {
  if (!CAN_ENFORCE_CHMOD) {
    return fn();
  }
  const origMode = fs.statSync(targetPath).mode & 0o777;
  fs.chmodSync(targetPath, mode);
  try {
    return fn();
  } finally {
    try {
      fs.chmodSync(targetPath, origMode || 0o755);
    } catch {
      // ignore cleanup error
    }
  }
}

function makeContractDoc(headerLines) {
  return `# 测试文档\n<!-- doc-vibe-map\n${headerLines.join('\n')}\n-->\n正文。\n`;
}

// ============================================================================
// T1: Protected Rules (9 Paths + Env Roots) & Credentials Zero-Read Guard
// ============================================================================
test('T1: 9 project rule paths, symlinked rule parents, env global roots & credentials are zero-read', () => {
  assert.equal(TOOL_VERSION, '5.1.0');
  const tmp = makeTmpDir();
  try {
    writeFile(tmp, 'README.md', '# Clean Doc\n\nOK.\n');
    const ruleFiles = [
      'AGENTS.md',
      'AGENTS.override.md',
      'CLAUDE.md',
      'CLAUDE.local.md',
      'GEMINI.md',
      '.cursorrules',
      'copilot-instructions.md',
    ];
    for (const rf of ruleFiles) writeFile(tmp, rf, '# secret rule\n');

    const ruleDirs = [
      '.agents/rules/a.md',
      '.agent/rules/b.md',
      '.claude/rules/c.md',
      '.codex/x.md',
      '.gemini/y.md',
      '.opencode/z.md',
      '.cursor/rules/r.md',
      '.windsurf/w.md',
      '.github/instructions/i.md',
    ];
    for (const rd of ruleDirs) writeFile(tmp, rd, '# dir rule\n');

    const envPath = writeFile(tmp, '.env', 'OPENAI_API_KEY=sk-topsecret1234567890\n');
    const envLocal = writeFile(tmp, '.env.local', 'DB_PASS=secret\n');
    const envExample = writeFile(tmp, '.env.example', 'OPENAI_API_KEY=\n');
    const ocJson = writeFile(tmp, 'opencode.json', '{"token":"secret"}\n');
    const keyPath = writeFile(tmp, 'certs/tls.key', 'PRIVATE\n');
    const sshKey = writeFile(tmp, 'keys/id_rsa', 'PRIVATE\n');

    fs.symlinkSync(path.join(tmp, '.claude'), path.join(tmp, 'policy-link'));
    const viaLink = path.join(tmp, 'policy-link', 'rules', 'c.md');

    withChmod(path.join(tmp, 'AGENTS.md'), 0o000, () => {
      withChmod(path.join(tmp, '.claude'), 0o000, () => {
        const chk = checkAndTrack({ targetDir: tmp });
        assert.equal(chk.exitCode, 0);
        assert.equal(chk.result.verdict, 'full_pass');
        assert.equal(chk.result.scanned_doc_count, 1);
        assert.ok(chk.result.excluded_rule_count >= 16);
      });
    });

    const blockedRoot = checkAndTrack({ targetDir: path.join(tmp, '.claude') });
    assert.equal(blockedRoot.exitCode, 1);
    assert.equal(blockedRoot.result.verdict, 'blocked');
    assert.equal(blockedRoot.result.warnings[0].code, 'PROTECTED_RULE_TARGET');
    assert.equal(blockedRoot.result.scanned_doc_count, 0);

    const blockedScope = checkAndTrack({ targetDir: tmp, scope: 'policy-link' });
    assert.equal(blockedScope.exitCode, 1);
    assert.equal(blockedScope.result.warnings[0].code, 'PROTECTED_RULE_TARGET');

    const snap = runSnapshot([envPath, envLocal, ocJson, keyPath, sshKey, viaLink, envExample]);
    const byBase = Object.fromEntries(snap.result.files.map((f) => [path.basename(f.input), f]));
    for (const blocked of ['.env', '.env.local', 'opencode.json', 'tls.key', 'id_rsa', 'c.md']) {
      assert.equal(byBase[blocked].protected_rule_refused, true, `${blocked} must be refused`);
      assert.equal(byBase[blocked].readable, false, `${blocked} must not be readable`);
      assert.equal(byBase[blocked].sha256_12, null, `${blocked} must have null hash`);
    }
    assert.equal(byBase['.env.example'].protected_rule_refused, false);
    assert.equal(byBase['.env.example'].readable, true);
    assert.equal(byBase['.env.example'].lines, 1);

    const customCodex = path.join(tmp, 'custom-codex');
    const customClaude = path.join(tmp, 'custom-claude');
    const customXdg = path.join(tmp, 'custom-xdg');
    const codexDoc = writeFile(customCodex, 'notes.md', '# codex\n');
    const claudeDoc = writeFile(customClaude, 'notes.md', '# claude\n');
    const ocDoc = writeFile(customXdg, 'opencode/notes.md', '# opencode\n');

    const envRes = runCli(
      DOC_TOOL,
      ['snapshot', codexDoc, claudeDoc, ocDoc, '--json'],
      { CODEX_HOME: customCodex, CLAUDE_CONFIG_DIR: customClaude, XDG_CONFIG_HOME: customXdg },
    );
    assert.equal(envRes.status, 0);
    const envJson = JSON.parse(envRes.stdout);
    for (const f of envJson.files) {
      assert.equal(f.protected_rule_refused, true, `${f.input} must be refused via env root`);
      assert.equal(f.readable, false);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T2: Cross-links to Protected Rules (stat-only, EACCES vs ENOENT)
// ============================================================================
test('T2: cross-links to protected rules use stat-only without reading body', () => {
  const tmp = makeTmpDir();
  try {
    writeFile(tmp, 'AGENTS.md', '# Rules\n## Sec\n');
    writeFile(tmp, '.claude/rules/r.md', '# Secret\n');
    writeFile(
      tmp,
      'guide.md',
      [
        '# Guide',
        'See [existing anchored](./AGENTS.md#sec).',
        'See [locked](./.claude/rules/r.md#s).',
      ].join('\n'),
    );

    withChmod(path.join(tmp, 'AGENTS.md'), 0o000, () => {
      withChmod(path.join(tmp, '.claude'), 0o000, () => {
        const chk = checkAndTrack({ targetDir: tmp });
        assert.equal(chk.exitCode, 0);
        assert.equal(chk.result.verdict, 'full_pass');
        const warnCodes = chk.result.warnings.map((w) => w.code);
        assert.ok(warnCodes.includes('ANCHOR_UNVERIFIED_PROTECTED_RULE'));
        if (CAN_ENFORCE_CHMOD) {
          assert.ok(warnCodes.includes('PROTECTED_RULE_UNSTATTABLE'));
        }
      });
    });

    writeFile(tmp, 'guide.md', '# Guide\nSee [missing](./CLAUDE.md).\n');
    const missChk = checkAndTrack({ targetDir: tmp });
    assert.equal(missChk.exitCode, 1);
    assert.ok(missChk.result.errors.some((e) => e.code === 'BROKEN_LINK'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T3: YAML Frontmatter + doc-vibe-map Upper-Zone Enforcement & Fenced Exemption
// ============================================================================
test('T3: YAML frontmatter does not blind stopline; upper-zone leaks fail while fenced text passes', () => {
  const tmp = makeTmpDir();
  try {
    writeFile(
      tmp,
      'trunk.md',
      [
        '---',
        'title: Trunk',
        '---',
        '# 总览',
        '<!-- doc-vibe-map',
        '角色与主权：全树唯一树干',
        '-->',
        '产品视角清晰说明，零代码字面量与链接。',
        '',
        '```text',
        '这是给用户复制的中文提示词模板，含 `示例` 与 package.json 不算违规。',
        '```',
        '',
        '---',
        '> 以下为研发、运维与跨会话 AI 查阅的技术契约与维护红线；产品阅读可到此结束。',
        '',
        '<a id="baseline"></a>',
        '## 基线',
        '见 [分枝](./branch.md)。',
      ].join('\n'),
    );

    writeFile(
      tmp,
      'branch.md',
      [
        '---',
        'title: Branch',
        '---',
        '# 专题分枝',
        '<!-- doc-vibe-map',
        '角色与主权：专题分枝',
        '-->',
        '行1：这里泄露了 `package.json`。',
        '行2：详见tools/build.mjs文件。',
        '行3：包括配置、tools/build.mjs等。',
        '行4：触发 BROKEN_LINK 报错。',
        '行5：提交锚点 main@a1b2c3d。',
        '行6：关联 PR #42 说明。',
        '行7：支持--retired参数。',
        '行8：支持（--after）模式。',
        '行9：位于~/config/a.md下。',
        '行10：引用链接 [ref link][t]。',
        '---',
        '下半区对齐 [基线](./trunk.md#baseline)。',
        '',
        '[t]: ./trunk.md',
      ].join('\n'),
    );

    const chk = checkAndTrack({ targetDir: tmp });
    assert.equal(chk.exitCode, 1);
    assert.equal(chk.result.verdict, 'failed');
    const branchErrs = chk.result.errors.filter((e) => e.file === 'branch.md');
    const techLines = branchErrs.filter((e) => e.code === 'VIBE_MAP_UPPER_TECH_LITERAL').map((e) => e.line);
    assert.equal(techLines.length, 9, `Expected 9 upper-zone literal lines caught, got: ${JSON.stringify(branchErrs)}`);
    assert.ok(branchErrs.some((e) => e.code === 'VIBE_MAP_UPPER_LINK'));
    assert.equal(chk.result.errors.filter((e) => e.file === 'trunk.md').length, 0);

    writeFile(
      tmp,
      'branch.md',
      [
        '---',
        'title: Branch',
        '---',
        '# 专题分枝',
        '<!-- doc-vibe-map',
        '角色与主权：专题分枝',
        '-->',
        '干净的产品业务说明，不含代码或链接。',
        '---',
        '下半区对齐 [基线](./trunk.md#baseline)。',
      ].join('\n'),
    );
    const clean = checkAndTrack({ targetDir: tmp });
    assert.equal(clean.exitCode, 0);
    assert.equal(clean.result.verdict, 'full_pass');

    writeFile(tmp, 'branch.md', '# 专题分枝\n<!-- doc-vibe-map\n角色与主权：专题分枝\n-->\n没有停视线。\n');
    const noStop = checkAndTrack({ targetDir: tmp });
    assert.equal(noStop.exitCode, 1);
    assert.ok(noStop.result.errors.some((e) => e.code === 'VIBE_MAP_MISSING_STOPLINE'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T4: Real GitHub Heading Anchor Slug (Consecutive Spaces -> Consecutive Dashes)
// ============================================================================
test('T4: githubSlug preserves consecutive dashes and duplicate heading suffixes', () => {
  const tmp = makeTmpDir();
  try {
    writeFile(
      tmp,
      'a.md',
      [
        '# Doc',
        '## S0 · 检查项',
        '## 重复节',
        '## 重复节',
        '正确链接：[ok](#s0--检查项) 与 [dup](#重复节-1)。',
      ].join('\n'),
    );
    const pass = checkAndTrack({ targetDir: tmp });
    assert.equal(pass.exitCode, 0);
    assert.equal(pass.result.verdict, 'full_pass');

    writeFile(tmp, 'a.md', '# Doc\n## S0 · 检查项\n错误单横杠：[bad](#s0-检查项)。\n');
    const fail = checkAndTrack({ targetDir: tmp });
    assert.equal(fail.exitCode, 1);
    assert.ok(fail.result.errors.some((e) => e.code === 'BROKEN_ANCHOR'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T5: Default .scratch Ignore & Bidirectional Archive Pruning
// ============================================================================
test('T5: .scratch/.cache/.turbo/coverage ignored by default; archive pruning & symlink isolation', () => {
  const tmp = makeTmpDir();
  try {
    writeFile(tmp, 'doc.md', '# Active\nOK.\n');
    writeFile(tmp, '.scratch/before/README.md', '[broken](./nope.md)\n');
    writeFile(tmp, '.cache/old.md', '[broken](./nope.md)\n');
    writeFile(tmp, '.turbo/old.md', '[broken](./nope.md)\n');
    writeFile(tmp, 'coverage/old.md', '[broken](./nope.md)\n');
    writeFile(tmp, '过程文件/draft.md', '[broken](./nope.md)\n');
    fs.symlinkSync(path.join(tmp, '过程文件', 'draft.md'), path.join(tmp, 'active-link-to-archive.md'));

    const chk = checkAndTrack({ targetDir: tmp });
    assert.equal(chk.exitCode, 0);
    assert.equal(chk.result.verdict, 'full_pass');
    assert.equal(chk.result.scanned_doc_count, 1);
    assert.equal(chk.result.archive_file_count, 1);

    const scopedArchive = checkAndTrack({ targetDir: tmp, scope: '过程文件' });
    assert.equal(scopedArchive.exitCode, 2);
    assert.equal(scopedArchive.result.verdict, 'partial_pass');
    assert.equal(scopedArchive.result.scanned_doc_count, 0);

    writeFile(
      tmp,
      'sub/doc2.md',
      [
        '# Sub',
        'See [enc](../%E8%BF%87%E7%A8%8B%E6%96%87%E4%BB%B6/draft.md).',
        'See [rel](../过程文件/draft.md).',
      ].join('\n'),
    );
    const badArchive = checkAndTrack({ targetDir: tmp });
    assert.equal(badArchive.exitCode, 1);
    const archErrs = badArchive.result.errors.filter((e) => e.code === 'PROCESS_ARCHIVE_LINK');
    assert.equal(archErrs.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T6: --max-scan + 1 Probe & --max-display Decoupling
// ============================================================================
test('T6: --max-scan + 1 boundary & --max-display truncation decoupling', () => {
  const tmp = makeTmpDir();
  try {
    writeFile(tmp, 'd1.md', '# 1\n');
    writeFile(tmp, 'd2.md', '# 2\n');
    writeFile(tmp, 'd3.md', '# 3\n');

    const exact = checkAndTrack({ targetDir: tmp, maxScan: 3 });
    assert.equal(exact.exitCode, 0);
    assert.equal(exact.result.verdict, 'full_pass');
    assert.equal(exact.result.coverage, 'complete');

    const inv = runInventory({ targetDir: tmp, maxScan: 3, maxDisplay: 1 });
    assert.equal(inv.result.scanned_doc_count, 3);
    assert.equal(inv.result.displayed_doc_count, 1);
    assert.equal(inv.result.display_truncated, true);

    writeFile(tmp, 'd4.md', '# 4\n');
    const overflow = checkAndTrack({ targetDir: tmp, maxScan: 3 });
    assert.equal(overflow.exitCode, 2);
    assert.equal(overflow.result.verdict, 'partial_pass');
    assert.equal(overflow.result.coverage, 'partial');
    assert.ok(overflow.result.coverage_gaps.includes('truncated_at_scan_cap'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T7: Lean Fail-Closed 3-Layer Role Classifier
// ============================================================================
test('T7: fail-closed role classifier confirms real headers and blocks negated/nested/spec headers', () => {
  const positives = [
    ['<!-- doc-vibe-map\n角色与主权：全树唯一树干（产品总图谱）；统筹全局\n-->', 'trunk'],
    ['<!-- doc-vibe-map\n角色与主权：树根（滚动交接工作台 Handoff）；待办维护\n-->', 'live_handoff'],
    ['<!-- doc-vibe-map\n角色与主权：分枝（记忆管理专题）；本域维护\n-->', 'branch'],
    ['<!-- doc-vibe-map\n角色与主权：分枝（非活交接）；本域维护\n-->', 'branch'],
    ['<!-- doc-vibe-map\n角色：非树干 · 专题分枝\n-->', 'branch'],
    ['<!-- doc-vibe-map\n角色与主权：演进台账；纯表格\n-->', 'ledger'],
    ['<!-- doc-vibe-map\n角色与主权：单篇\n-->', 'single'],
  ];
  for (const [hdr, expected] of positives) {
    const res = classifyDocument('doc.md', `# T\n${hdr}\nbody\n`);
    assert.equal(res.role, expected, `expected ${expected} for ${hdr}`);
    assert.equal(res.identity_status, 'confirmed');
  }

  const blockedHeaders = [
    '<!-- doc-vibe-map\n角色与主权：不再是研发（及测试）的交接看板\n-->',
    '<!-- doc-vibe-map\n角色与主权：不再是（（研发）及）测试的交接看板\n-->',
    '<!-- doc-vibe-map\n角色与主权：并非（活交接）\n-->',
    '<!-- doc-vibe-map\n角色与主权：交接看板维护规范\n-->',
    '<!-- doc-vibe-map\n角色与主权：树干 · 分枝\n-->',
    '<!-- doc-vibe-map\n角色与主权：树干（分枝）\n-->',
  ];
  for (const hdr of blockedHeaders) {
    const res = classifyDocument('handoff.md', `# T\n${hdr}\n- [ ] todo\n`);
    assert.equal(res.role, 'identity_unconfirmed', `expected identity_unconfirmed for ${hdr}`);
    assert.equal(res.identity_status, 'unconfirmed');
  }

  const specHandoff = classifyDocument('交接规范.md', '# 交接规范\n- [ ] checklist\n');
  assert.equal(specHandoff.role, 'identity_unconfirmed');
  const realHandoff = classifyDocument('project-handoff.md', '# 项目交接\n## 待办\n- [ ] task 1\n');
  assert.equal(realHandoff.role, 'live_handoff');
});

// ============================================================================
// T8: Topology & Baseline Rules + Reverse Handoff Guard
// ============================================================================
test('T8: standalone multi-single vs map_tree baselines, HANDOFF_FORBIDDEN_BASELINE & reverse handoff', () => {
  const tmp = makeTmpDir();
  try {
    writeFile(tmp, 's1.md', '# S1\n<!-- doc-vibe-map\n角色：单篇\n-->\n上区\n---\n<a id="baseline"></a>\n');
    writeFile(tmp, 's2.md', '# S2\n<!-- doc-vibe-map\n角色：单篇\n-->\n上区\n---\n<a id="baseline"></a>\n');
    const standalone = checkAndTrack({ targetDir: tmp });
    assert.equal(standalone.exitCode, 0);
    assert.equal(standalone.result.baseline_summary.doc_topology, 'standalone_docs');

    writeFile(tmp, 'branch.md', '# B\n<!-- doc-vibe-map\n角色：分枝\n-->\n上区\n---\n[h](./handoff.md)\n<a id="baseline"></a>\n');
    writeFile(tmp, 'handoff.md', '# H\n<!-- doc-vibe-map\n角色：Handoff\n-->\n<a id="baseline"></a>\n- [ ] todo\n');
    const bad = checkAndTrack({ targetDir: tmp });
    assert.equal(bad.exitCode, 1);
    const codes = new Set(bad.result.errors.map((e) => e.code));
    assert.ok(codes.has('MISSING_TRUNK'));
    assert.ok(codes.has('MISPLACED_BASELINE'));
    assert.ok(codes.has('HANDOFF_FORBIDDEN_BASELINE'));
    assert.ok(codes.has('VIBE_MAP_REVERSE_HANDOFF'));
    assert.ok(bad.result.warnings.some((w) => w.code === 'STANDALONE_BASELINE_IN_TREE'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T9: Absorbed neat-freak Features (stale_copy_candidates, --retired, MISSING_REFERENCED_PATH)
// ============================================================================
test('T9: stale_copy_candidates, --retired active vs history sweep & MISSING_REFERENCED_PATH', () => {
  const tmp = makeTmpDir();
  try {
    fs.mkdirSync(path.join(tmp, 'scripts'), { recursive: true });
    writeFile(tmp, 'scripts/real.mjs', '// ok\n');
    writeFile(tmp, 'API_副本.md', '# Copy\n');
    writeFile(tmp, 'notes_old.md', '# Old\n');
    writeFile(tmp, 'PLAN.md', '# Temp Plan\n');
    writeFile(
      tmp,
      'doc.md',
      [
        '# 现役文档',
        '使用 `scripts/real.mjs` 与 `scripts/ghost.mjs`。',
        '这里还留着旧命令 old_cmd_v1。',
        '### 变更记录',
        '- 2026-12-20：从 old_cmd_v1 迁到 new_cmd_v2。',
        '## 二、现役接口',
        '这里又残留了 old_cmd_v1。',
        '## 四、滚动演进简账（保留最近 5 轮）',
        '- 历史简账记录 old_cmd_v1 退役背景。',
        '## 五、现役运维',
        '运维段再次残留 old_cmd_v1。',
      ].join('\n'),
    );
    writeFile(
      tmp,
      'handoff.md',
      '# 交接工作台\n<!-- doc-vibe-map\n角色：活交接工作台\n-->\n- [ ] T1：清扫旧命令 old_cmd_v1\n',
    );
    writeFile(
      tmp,
      'ledger.md',
      '# 演进台账\n<!-- doc-vibe-map\n角色：演进台账\n-->\n- 历史记录含 old_cmd_v1。\n',
    );
    writeFile(
      tmp,
      'trunk.md',
      '# 总览\n<!-- doc-vibe-map\n角色：树干\n-->\n上区说明。\n---\n<a id="baseline"></a>\n',
    );

    const inv = runInventory({ targetDir: tmp });
    assert.deepEqual(inv.result.stale_copy_candidates, ['API_副本.md', 'PLAN.md', 'notes_old.md']);

    const chk = checkAndTrack({ targetDir: tmp, retired: ['old_cmd_v1'] });
    assert.equal(chk.exitCode, 1);
    const retiredErrs = chk.result.errors.filter((e) => e.code === 'RETIRED_TERM_RESIDUE');
    assert.equal(retiredErrs.length, 3);
    assert.ok(retiredErrs.every((e) => e.file === 'doc.md'));
    assert.deepEqual(retiredErrs.map((e) => e.line), [3, 7, 11]);
    assert.ok(chk.result.warnings.some((w) => w.code === 'MISSING_REFERENCED_PATH' && w.message.includes('scripts/ghost.mjs')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T10: doc-tool.mjs verify (Pre-Write 5-Condition Gate & Post-Write 3 Views + delta_lines)
// ============================================================================
test('T10: verify pre-write 5-condition gate, shared TODO gating, --after 3 views & per-file attribution', () => {
  const tmp = makeTmpDir();
  try {
    const docA = writeFile(tmp, 'a.md', '# A\nold line 1\nold line 2\n');
    const docB = writeFile(tmp, 'b.md', '# B\nold b\n');
    const ev1 = writeFile(tmp, 'cfg1.txt', 'mode=B\n');
    const ev2 = writeFile(tmp, 'cfg2.txt', 'flag=on\n');
    const handoff = writeFile(tmp, 'handoff.md', '# Handoff\n## 待办\n- [ ] T1\n- [ ] T2\n');

    const s0 = runSnapshot([docA, docB, ev1, ev2, handoff]).result.files;
    const [hA, hB, hE1, hE2, hH] = s0;

    const propPath = writeFile(
      tmp,
      '过程文件/proposal.md',
      [
        '# 活文档对齐提案（P-demo-20261220-abc1）',
        `> **Handoff 快照**：\`handoff.md@${hH.sha256_12}\``,
        '',
        '## 一、拟落盘结论与依据',
        '- [x] **[C1]** 更新 A 文档',
        '  - 时效属性：现状核实',
        `  - 拟写目标：\`a.md@${hA.sha256_12}:${hA.lines}:${hA.bytes}\``,
        `  - 关键依据：\`cfg1.txt@${hE1.sha256_12}\``,
        '  - 关联 Handoff 待办：T1',
        '  > 批注：',
        '- [x] **[C2]** 更新 B 文档',
        '  - 时效属性：固定历史快照',
        `  - 拟写目标：\`b.md@${hB.sha256_12}:${hB.lines}:${hB.bytes}\``,
        `  - 关键依据：\`cfg2.txt@${hE2.sha256_12}\``,
        '  - 关联 Handoff 待办：T2',
        '  > 批注：',
        '- [x] **[C3]** 带批注跳过项',
        '  - 时效属性：现状核实',
        `  - 拟写目标：\`b.md@${hB.sha256_12}\``,
        `  - 关键依据：\`cfg2.txt@${hE2.sha256_12}\``,
        '  - 关联 Handoff 待办：T2',
        '  > 批注：等下周再改',
        '',
        '## 二、目标文档改动清单',
        '- [x] `a.md`：同步新值 (来自 [C1])',
        '  > 批注：',
        '- [x] `b.md`：同步历史值 (来自 [C2])',
        '  > 批注：',
        '- [x] `b.md`：附加项 (来自 [C3])',
        '  > 批注：',
        '',
        '## 四、争议项、存量瘦身与冗余副本清理',
        '- [x] **[D1]** 清理旧副本',
        '',
        '## 五、规则进化建议候选',
        '- [x] **[R1]** 沉淀规则建议',
      ].join('\n'),
    );

    writeFile(tmp, 'cfg2.txt', 'flag=off\n');
    const pre = runVerify({ targetDir: tmp, proposal: propPath });
    assert.equal(pre.exitCode, 0);
    assert.deepEqual(pre.result.executable_items.map((x) => x.id), ['C1', 'C2']);
    assert.equal(pre.result.skipped_items.length, 1);
    assert.equal(pre.result.skipped_items[0].id, 'C3');
    assert.ok(pre.result.skipped_items[0].reasons.includes('HAS_ANNOTATION'));
    assert.ok(pre.result.skipped_items[0].reasons.includes('EVIDENCE_DRIFTED'));
    assert.deepEqual(pre.result.eligible_handoff_todos, ['T1']);
    assert.equal(pre.result.approved_section4_items.length, 1);
    assert.equal(pre.result.approved_rule_cards.length, 1);

    writeFile(tmp, 'a.md', '# A\nnew concise line\n');
    writeFile(tmp, 'b.md', '# B\nnew b\n');
    writeFile(tmp, 'handoff.md', '# Handoff\n## 待办\n- [x] T1\n- [ ] T2\n');
    const [pA, pB, pH] = runSnapshot([docA, docB, handoff]).result.files;

    const afterOk = runVerify({
      targetDir: tmp,
      proposal: propPath,
      after: true,
      expect: [
        `a.md@${hA.sha256_12}:${hA.lines}:${hA.bytes}->${pA.sha256_12}`,
        `b.md@${hB.sha256_12}:${hB.lines}:${hB.bytes}->${pB.sha256_12}`,
        `handoff.md@${hH.sha256_12}->${pH.sha256_12}`,
      ],
    });
    assert.equal(afterOk.exitCode, 0);
    assert.equal(afterOk.result.deltas.find((d) => d.path === 'a.md').delta_lines, -1);
    const v3 = Object.fromEntries(afterOk.result.views.view3_handoff_todos.map((t) => [t.todo, t.status]));
    assert.equal(v3.T1, 'closed');
    assert.equal(v3.T2, 'blocked');

    writeFile(tmp, 'cfg1.txt', 'mode=C\n');
    const afterDrift = runVerify({
      targetDir: tmp,
      proposal: propPath,
      after: true,
      expect: [
        `a.md@${hA.sha256_12}->${pA.sha256_12}`,
        `b.md@${hB.sha256_12}->${pB.sha256_12}`,
        `handoff.md@${hH.sha256_12}->${pH.sha256_12}`,
      ],
    });
    assert.equal(afterDrift.exitCode, 1);
    const v2 = Object.fromEntries(afterDrift.result.views.view2_files.map((f) => [f.path, f]));
    assert.equal(v2['a.md'].evidence_valid, false);
    assert.equal(v2['b.md'].evidence_valid, true);

    const direct = runVerify({ targetDir: tmp, expect: [`b.md@${pB.sha256_12}`], after: true });
    assert.equal(direct.exitCode, 0);

    const afterNoExp = runVerify({ targetDir: tmp, proposal: propPath, after: true });
    assert.equal(afterNoExp.exitCode, 1);
    assert.equal(afterNoExp.result.verdict, 'failed');
    assert.ok(afterNoExp.result.views.view1_items.every((i) => i.status === 'skipped'));
    assert.ok(afterNoExp.result.views.view3_handoff_todos.every((t) => t.status === 'blocked'));

    writeFile(tmp, 'cfg1.txt', 'mode=B\n');
    const afterTrunc = runVerify({
      targetDir: tmp,
      proposal: propPath,
      after: true,
      maxScan: 1,
      expect: [
        `a.md@${hA.sha256_12}->${pA.sha256_12}`,
        `b.md@${hB.sha256_12}->${pB.sha256_12}`,
        `handoff.md@${hH.sha256_12}->${pH.sha256_12}`,
      ],
    });
    assert.equal(afterTrunc.exitCode, 2);
    assert.equal(afterTrunc.result.verdict, 'partial_pass');

    const [nA, nB] = runSnapshot([docA, docB]).result.files;
    const edgeProp = writeFile(
      tmp,
      '过程文件/proposal-edge.md',
      [
        '# 边界提案',
        '## 一、拟落盘结论与依据',
        '- [x] **[C5]** 跨节路径错配',
        `  - 拟写目标：\`a.md@${nA.sha256_12}\``,
        '  - 关键依据：口述依据',
        '- [x] **[C6]** 第 2 节漏列',
        `  - 拟写目标：\`a.md@${nA.sha256_12}\``,
        '  - 关键依据：口述依据',
        '- [x] **[C7]** 缺少快照与依据',
        '- [x] **[C8]** 多行批注阻断',
        `  - 拟写目标：\`a.md@${nA.sha256_12}\``,
        '  - 关键依据：口述依据',
        '  > 批注：',
        '  > 下周再看',
        '- [x] **[C9]** 多目标条目',
        `  - 拟写目标：\`a.md@${nA.sha256_12}\`、\`b.md@${nB.sha256_12}\``,
        '  - 关键依据：口述依据',
        '  - 关联 Handoff 待办：T9',
        '## 二、目标文档改动清单',
        '- [x] `b.md` (来自 [C5])',
        '- [x] `a.md` (来自 [C7])',
        '- [x] `a.md` (来自 [C8])',
        '- [x] `a.md`、`b.md`：同步 `scripts/doc-tool.mjs` 与 `package.json` 说明 (来自 [C9])',
      ].join('\n'),
    );
    const edgePre = runVerify({ targetDir: tmp, proposal: edgeProp });
    assert.equal(edgePre.exitCode, 0);
    assert.deepEqual(edgePre.result.executable_items.map((x) => x.id), ['C9']);
    const skipById = Object.fromEntries(edgePre.result.skipped_items.map((x) => [x.id, x.reasons]));
    assert.ok(skipById.C5.includes('SECTION2_TARGET_MISMATCH'));
    assert.ok(skipById.C6.includes('SECTION2_MISSING'));
    assert.ok(skipById.C7.includes('MISSING_TARGET_SNAPSHOT') && skipById.C7.includes('MISSING_EVIDENCE_SNAPSHOT'));
    assert.ok(skipById.C8.includes('HAS_ANNOTATION'));

    const halfAfter = runVerify({ targetDir: tmp, proposal: edgeProp, after: true, expect: [`a.md@${nA.sha256_12}->${nA.sha256_12}`] });
    assert.equal(halfAfter.exitCode, 1);
    assert.equal(halfAfter.result.verdict, 'failed');
    const c9View = halfAfter.result.views.view1_items.find((i) => i.id === 'C9');
    assert.equal(c9View.status, 'failed');
    assert.ok(c9View.reasons.includes('PARTIAL_TARGET_UNWRITTEN'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T11: vault-tool.mjs Full Lifecycle (Init, Hard Redaction, Idempotency, Fault-Tolerance, Status, Close)
// ============================================================================
test('T11: vault-tool.mjs init, hard redaction, cross-session idempotency, malformed tolerance & atomic close', () => {
  assert.equal(VAULT_TOOL_VERSION, '5.1.0');
  assert.ok(renderTemplate('card').includes('格式: "规则素材卡/1"'));
  assert.ok(renderTemplate('evolution').includes('格式: "规则演进/1"'));
  assert.throws(() => renderTemplate('unknown-kind'), /Unknown template kind/);

  const tmp = makeTmpDir('waa-neat-vault-test-');
  const cfgDir = path.join(tmp, 'cfg');
  const vaultDir = path.join(tmp, 'vault');
  const altVault = path.join(tmp, 'alt-vault');
  try {
    const sampleCard = {
      idempotency_key: 'prop:demo-20261220-01#R1',
      title: '双区文档上半区误漏反引号路径',
      target_layer: 'doc-vibe-map',
      category: '复发需转脚本或测试',
      project: 'demo-proj',
      trigger_fact: '在带 YAML frontmatter 的分枝文档上半区误写反引号路径时旧体检漏报。',
      rule_gap: '仅靠人工目视容易漏掉反引号机器字面量。',
      minimal_draft: '由 doc-tool.mjs check 跳过 frontmatter 后机械拦截上半区反引号。',
      falsifiable_case: '正例：含 YAML 头 + 上区反引号路径必报 VIBE_MAP_UPPER_TECH_LITERAL；反例：围栏 text 块不误报。',
      scope_and_unknowns: '仅限带 doc-vibe-map 契约头文档。',
    };

    const unbound = runVaultCapture(sampleCard, { configDir: cfgDir });
    assert.equal(unbound.exitCode, 0);
    assert.equal(unbound.status, 'draft_not_persisted');
    assert.ok(unbound.markdown.includes('状态: "暂未入库"'));

    for (const [label, patch] of [
      ['mac_spaced', { trigger_fact: '路径 /Users/alice/secret/a.md 泄露' }],
      ['mac_zh_adj', { trigger_fact: '在/Users/alice/work/a.md里出错' }],
      ['win_zh_adj', { trigger_fact: '路径为C:\\Users\\bob\\doc.md导致失败' }],
      ['linux_dunhao', { trigger_fact: '涉及、/home/bob/secret.md文件' }],
      ['sk_token', { rule_gap: '使用 sk-1234567890abcdef123456 调试' }],
      ['env_zh_adj', { rule_gap: '配置API_KEY=supersecret12345明文' }],
    ]) {
      const bad = runVaultCapture({ ...sampleCard, ...patch }, { configDir: cfgDir });
      assert.equal(bad.exitCode, 1, `Redaction must block ${label}`);
      assert.equal(bad.error_code, 'REDACTION_VIOLATION', `Expected REDACTION_VIOLATION for ${label}`);
    }

    const refusedInit = runVaultInit(path.join(tmp, '.claude', 'vault'), { configDir: cfgDir });
    assert.equal(refusedInit.exitCode, 1);
    assert.equal(refusedInit.error_code, 'PROTECTED_PATH');

    const init1 = runVaultInit(vaultDir, { bind: true, configDir: cfgDir });
    assert.equal(init1.exitCode, 0);
    assert.equal(init1.status, 'initialized_and_bound');
    const conflict = runVaultInit(altVault, { bind: true, configDir: cfgDir });
    assert.equal(conflict.exitCode, 1);
    assert.equal(conflict.status, 'pointer_conflict');
    assert.equal(resolveVaultConfig({ configDir: cfgDir }).vault_root, fs.realpathSync(vaultDir));

    writeFile(vaultDir, '01-待聚合素材/R-manual-broken.md', '# Hand edited note without frontmatter\n');

    const cap1 = runVaultCapture(sampleCard, { configDir: cfgDir });
    assert.equal(cap1.exitCode, 0);
    assert.equal(cap1.status, 'persisted');
    assert.equal(cap1.malformed_cards.length, 1);

    const retry = runVaultCapture(
      { ...sampleCard, trigger_fact: `  ${sampleCard.trigger_fact}\r\n` },
      { configDir: cfgDir },
    );
    assert.equal(retry.exitCode, 0);
    assert.equal(retry.status, 'exact_retry');
    assert.equal(retry.card_id, cap1.card_id);

    const dupFact = runVaultCapture(
      { ...sampleCard, idempotency_key: 'prop:demo-20261220-02#R1' },
      { configDir: cfgDir },
    );
    assert.equal(dupFact.exitCode, 2);
    assert.equal(dupFact.status, 'duplicate_fact_candidate');
    assert.equal(dupFact.existing_card_id, cap1.card_id);

    const cap2 = runVaultCapture(
      {
        ...sampleCard,
        idempotency_key: 'prop:demo-20261220-03#R1',
        related_root: cap1.card_id,
        project: 'proj-b',
        title: '同一问题在第二个项目复现',
      },
      { configDir: cfgDir },
    );
    assert.equal(cap2.exitCode, 0);
    assert.equal(cap2.status, 'persisted');

    const st = runVaultStatus({ configDir: cfgDir });
    assert.equal(st.pending_count, 2);
    assert.equal(st.groups_by_target_layer['doc-vibe-map'].root_event_count, 1);
    assert.equal(st.groups_by_target_layer['doc-vibe-map'].distinct_known_projects, 2);
    assert.equal(st.malformed_cards.length, 1);

    const defClose = runVaultClose(
      {
        decision: 'deferred',
        title: '暂缓观察',
        card_ids: [cap1.card_id],
        target_rules: 'doc-vibe-map',
        summary: '继续收集样本',
        diff_or_note: '暂不改规则',
        verification: '不适用',
        revisit_trigger: '再出现 1 次复发',
      },
      { configDir: cfgDir },
    );
    assert.equal(defClose.exitCode, 0);
    assert.deepEqual(defClose.untouched_cards, [cap1.card_id]);

    const adoptClose = runVaultClose(
      {
        decision: 'adopted',
        title: '升级 doc-tool 上半区硬检',
        card_ids: [cap1.card_id, cap2.card_id],
        target_rules: 'waa-neat-freak/scripts/doc-tool.mjs',
        summary: '已在 v5.0.0 脚本层闭合',
        diff_or_note: '跳过 YAML frontmatter 并拦截上区反引号',
        verification: 'T3 正反例通过',
        revisit_trigger: '出现合法文档误报时重审',
      },
      { configDir: cfgDir },
    );
    assert.equal(adoptClose.exitCode, 0);
    assert.equal(adoptClose.moved_cards.length, 2);

    const missingClose = runVaultClose(
      {
        decision: 'adopted',
        title: '不存在的卡',
        card_ids: ['R-20261220-000000'],
        target_rules: 'doc-vibe-map',
        summary: '不应落盘',
        diff_or_note: '无',
        verification: '无',
        revisit_trigger: '无',
      },
      { configDir: cfgDir },
    );
    assert.equal(missingClose.exitCode, 1);
    assert.equal(missingClose.error_code, 'MISSING_CARDS');

    const conflictClose = runVaultClose(
      {
        decision: 'adopted',
        title: '完全不同的标题冲突',
        card_ids: [cap1.card_id, cap2.card_id],
        target_rules: 'waa-neat-freak/scripts/doc-tool.mjs',
        summary: '篡改了摘要',
        diff_or_note: '不同内容',
        verification: '不同验证',
        revisit_trigger: '不同重审',
      },
      { configDir: cfgDir },
    );
    assert.equal(conflictClose.exitCode, 1);
    assert.equal(conflictClose.error_code, 'DECISION_KEY_CONFLICT');

    const stAfter = runVaultStatus({ configDir: cfgDir });
    assert.equal(stAfter.pending_count, 0);
    assert.equal(stAfter.archived_count, 2);
    assert.equal(stAfter.evolution_count, 2);

    const cliTpl = runCli(VAULT_TOOL, ['template', 'card'], { WAA_NEAT_FREAK_CONFIG_DIR: cfgDir });
    assert.equal(cliTpl.status, 0);
    assert.ok(cliTpl.stdout.includes('格式: "规则素材卡/1"'));
    const cliVer = runCli(VAULT_TOOL, ['--version']);
    assert.equal(cliVer.status, 0);
    assert.equal(cliVer.stdout.trim(), '5.1.0');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T12: Repository Self-Consistency Gate (15 Files, 0 /Users/, 30 Codes Doc Parity, Map-Tree Self-Check)
// ============================================================================
test('T12: waa-neat-freak v5.1.0 repo has exact 15 files, 0 /Users/ leaks, 30-code doc parity & map_tree self-check', () => {
  const expectedFiles = [
    'LICENSE',
    'README.md',
    'SKILL.md',
    'THIRD_PARTY_NOTICES.md',
    'UPGRADE.md',
    'UPSTREAM-BASELINE.md',
    'agents/openai.yaml',
    'references/distillation-guide.md',
    'references/proposal-and-gate.md',
    'references/rule-evolution.md',
    'scripts/doc-tool.mjs',
    'scripts/lib/core-guard.mjs',
    'scripts/lib/role-classifier.mjs',
    'scripts/vault-tool.mjs',
    'tests/neat-freak.test.mjs',
  ].sort();

  const actualFiles = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === '.git' || ent.name === '.DS_Store') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else actualFiles.push(path.relative(REPO_ROOT, full).replace(/\\/g, '/'));
    }
  }
  walk(REPO_ROOT);
  actualFiles.sort();
  assert.deepEqual(actualFiles, expectedFiles);

  const localPathRe = /\/[U]sers\/[A-Za-z0-9._-]+\//;
  for (const rel of actualFiles) {
    if (rel === 'tests/neat-freak.test.mjs') continue;
    const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(localPathRe.test(text), false, `Found local user path in ${rel}`);
  }

  const skillMd = fs.readFileSync(path.join(REPO_ROOT, 'SKILL.md'), 'utf8');
  assert.ok(skillMd.trimEnd().split(/\r?\n/).length <= 60, 'SKILL.md must stay <= 60 lines');
  assert.ok(skillMd.includes('disable-model-invocation: true'));
  assert.ok(skillMd.includes('MANUAL-ONLY.'));
  assert.ok(skillMd.includes('UPGRADE.md'));
  assert.ok(skillMd.includes('version: "5.1.0"'));

  const openaiYaml = fs.readFileSync(path.join(REPO_ROOT, 'agents', 'openai.yaml'), 'utf8');
  assert.ok(openaiYaml.includes('allow_implicit_invocation: false'));
  const descMatch = openaiYaml.match(/short_description:\s*"([^"]+)"/);
  assert.ok(descMatch, 'short_description missing in agents/openai.yaml');
  assert.ok(
    descMatch[1].length >= 25 && descMatch[1].length <= 64,
    `short_description length must be 25-64, got ${descMatch[1].length}`,
  );

  const upgradeMd = fs.readFileSync(path.join(REPO_ROOT, 'UPGRADE.md'), 'utf8');
  const baselineMd = fs.readFileSync(path.join(REPO_ROOT, 'UPSTREAM-BASELINE.md'), 'utf8');
  assert.ok(upgradeMd.includes('neat-freak') && upgradeMd.includes('KKKKhazix/khazix-skills'));
  assert.ok(
    baselineMd.includes('ccc441b85914c02d72455ab00bbe0e79b755dcb3') &&
      baselineMd.includes('~/.cc-switch/skills/neat-freak'),
  );

  // Exact 30/30 diagnostic codes documented in references/proposal-and-gate.md table
  const gateMd = fs.readFileSync(path.join(REPO_ROOT, 'references', 'proposal-and-gate.md'), 'utf8');
  const tableCodes = [...gateMd.matchAll(/^\|\s*`([A-Z0-9_]+)`\s*\|/gm)].map((m) => m[1]);
  assert.deepEqual([...tableCodes].sort(), [...ALL_30_DIAGNOSTIC_CODES].sort());

  // Self-check repo with doc-tool.mjs check + inventory (portable under protected global roots)
  const verifyRepoTree = (dir) => {
    const selfChk = checkAndTrack({ targetDir: dir });
    assert.equal(selfChk.exitCode, 0, JSON.stringify({ errors: selfChk.result.errors, warnings: selfChk.result.warnings }));
    assert.equal(selfChk.result.verdict, 'full_pass');
    assert.equal(selfChk.result.baseline_summary.doc_topology, 'map_tree');
    assert.equal(selfChk.result.errors.length, 0);
    assert.equal(selfChk.result.warnings.length, 0);
    const selfInv = runInventory({ targetDir: dir });
    assert.equal(selfInv.exitCode, 0);
    assert.equal(selfInv.result.tree_summary.trunk_count, 1);
    assert.equal(selfInv.result.tree_summary.branch_count, 1);
    assert.equal(selfInv.result.tree_summary.ledger_count, 1);
  };

  if (isProtectedRulePath(REPO_ROOT)) {
    const blockedSelf = checkAndTrack({ targetDir: REPO_ROOT });
    assert.equal(blockedSelf.exitCode, 1);
    assert.equal(blockedSelf.result.verdict, 'blocked');
    assert.ok(blockedSelf.result.warnings.some((w) => w.code === 'PROTECTED_RULE_TARGET'));
    const tmpCopy = makeTmpDir('waa-neat-self-copy-');
    try {
      for (const rel of actualFiles) {
        const dst = path.join(tmpCopy, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(path.join(REPO_ROOT, rel), dst);
      }
      verifyRepoTree(tmpCopy);
    } finally {
      fs.rmSync(tmpCopy, { recursive: true, force: true });
    }
  } else {
    verifyRepoTree(REPO_ROOT);
  }
});

// ============================================================================
// T13: Role Classifier Golden Corpus (194+ v3 Cases + doc-vibe-map §5.1 + Explicit role:/doc_role: + BOM)
// ============================================================================
test('T13: role classifier golden corpus (v3 194+ cases, doc-vibe-map §5.1, explicit role:, prototype keys & BOM)', () => {
  // 1) v3 Test 1: 27 GPT R9 negated tails + 20 safe boundary cases
  const gptR9NegatedTails = [
    '研发及测试的交接看板',
    '（研发及测试）的交接看板',
    '研发（及测试）的交接看板',
    '研发(及测试)的交接看板',
    '研发【及测试】的交接看板',
    '研发（与测试）的交接看板',
    '研发（和运维）的交接看板',
    '研发（或测试）的交接看板',
    '研发（、测试）的交接看板',
    '（研发（及测试））的交接看板',
    '研发（及测试）的（交接看板）',
    '研发（及测试）交接看板',
    '研发（及（测试））的交接看板',
    '（研发）（及测试）的交接看板',
    '研发（及测试的）交接看板',
    '研发（及测试交接看板）',
    '研发及（测试）的交接看板',
    '研发与（测试）的交接看板',
    '研发、（测试）的交接看板',
    '研发或（测试）的交接看板',
    '研发和（测试）的交接看板',
    '（研发）及测试的交接看板',
    '（研发及）测试的交接看板',
    '（研发）及（测试）的交接看板',
    '（（研发）及测试）的交接看板',
    '（研发及（测试））的交接看板',
    '（（研发及）测试）的交接看板',
  ];
  for (const tail of gptR9NegatedTails) {
    const res = classifyHeader(makeContractDoc(['角色：活交接', `职责与边界：仅保留历史，不再是${tail}`]));
    assert.equal(res.role, 'identity_unconfirmed', `tail="${tail}" got ${res.role} (${res.reason})`);
    assert.equal(res.identity_status, 'unconfirmed');
    assert.ok(res.negated_roles_full.includes('live_handoff'));
  }

  const r9SafeCases = [
    ['角色：活交接；并非（与活交接）', 'live_handoff'],
    ['角色：活交接；并非（及测试）交接看板', 'live_handoff'],
    ['角色：活交接；并非旧版与（活交接）', 'live_handoff'],
    ['角色：活交接；并非（旧版）及活交接', 'live_handoff'],
    ['角色：活交接；并非（旧版）与活交接', 'live_handoff'],
    ['角色：活交接；并非（旧版）和活交接', 'live_handoff'],
    ['角色：活交接；并非（旧版）、活交接', 'live_handoff'],
    ['角色：活交接；并非（旧版）或活交接', 'live_handoff'],
    ['角色：活交接；并非（旧版）及（活交接）', 'live_handoff'],
    ['角色：活交接；不是（旧版）与（活交接）', 'live_handoff'],
    ['角色：活交接；并非（旧版及）活交接', 'live_handoff'],
    ['角色：活交接；并非（旧版与）（活交接）', 'live_handoff'],
    ['角色：活交接；并非（旧版）仍为活交接', 'live_handoff'],
    ['角色：活交接；并非（旧版）而是活交接', 'live_handoff'],
    ['角色：分枝；并非（滚动交接看板）与分枝', 'branch'],
    ['角色：分枝；并非研发（及测试）与分枝', 'branch'],
    ['角色：活交接；并非（本项目的（旧版））与活交接', 'live_handoff'],
    ['角色：活交接；并非（及测试交接看板）', 'live_handoff'],
    ['角色：树干（统筹各分枝）', 'trunk'],
    ['角色：活交接（按规范仅同步已证实结论）', 'live_handoff'],
  ];
  for (const [line, expected] of r9SafeCases) {
    const res = classifyHeader(makeContractDoc([line]));
    assert.equal(res.role, expected, `line="${line}" got ${res.role} (${res.reason})`);
    assert.equal(res.identity_status, 'confirmed');
  }

  // 2) v3 Test 2: 43 double-line negated + 24 single-line unconfirmed
  const doubleLineNegated = [
    '不再是本项目的（滚动）交接看板',
    '不再是本项目的(滚动)交接看板',
    '不再是当前（滚动）交接看板',
    '不再是当前(滚动)交接看板',
    '不再是（本项目的）滚动交接看板',
    '不再是本项目的（滚动交接看板）',
    '不再是本项目的（专属）交接看板',
    '不再是（本项目的专属交接看板）',
    '不再是（即时）交接看板',
    '不再是（即时交接看板）',
    '不再是（研发与测试）交接看板',
    '不再是（研发、测试）交接看板',
    '不再是研发与测试交接看板',
    '不再是研发、测试交接看板',
    '不再是（本项目的）（滚动）交接看板',
    '不再是（本项目的（滚动））交接看板',
    '不再是本项目的（滚动）（交接看板）',
    '不再是当前（滚动）的（交接看板，已归档）',
    '不再是（滚动交接看板（已归档））',
    '不再是（滚动交接看板（非现役））',
    '不再是（本项目的（滚动）交接看板（已归档））',
    '不再是（活交接，仅保留历史）',
    '不再是（（滚动交接看板））',
    '不再是（本项目的（滚动交接看板））',
    '不再是当前（滚动交接看板，已归档）',
    '不再是（本项目的（滚动）（交接看板））',
    'not (existing) live handoff',
    'not (shared) live handoff',
    'not (the) (current) (live handoff)',
    'no longer (a) (current) (live handoff)',
    'not (the current project) live handoff',
    'not (the current project live handoff)',
    'non-(live handoff)',
    'non-【live handoff】',
    '非（滚动交接看板）',
    '非(滚动交接看板)',
    '非【滚动交接看板】',
    '非「滚动交接看板」',
    '非（本项目的活交接）',
    '非（【滚动交接看板】）',
    '非（本项目的（滚动）交接看板）',
    '非（（滚动）交接看板）',
    '非（滚动交接看板，已归档）',
  ];
  for (const clause of doubleLineNegated) {
    const res = classifyHeader(makeContractDoc(['角色：活交接', `职责与边界：仅保留历史，${clause}`]));
    assert.equal(res.role, 'identity_unconfirmed', `clause="${clause}" got ${res.role}`);
  }

  const singleLineUnconfirmed = [
    ['角色：活交接（不再是本项目的（滚动）交接看板）'],
    ['角色：活交接，不再是活交接'],
    ['角色：不再是活交接，活交接'],
    ['角色：非（滚动交接看板）'],
    ['角色：Not a live handoff'],
    ['角色：no longer a live handoff'],
    ['角色：non_handoff'],
    ['角色：non-live_handoff'],
    ['角色：树干 · 分枝'],
    ['角色：【树干】 · 【分枝】'],
    ['角色：树干 | 分枝'],
    ['角色：树干/分枝'],
    ['角色：树干（分枝）'],
    ['角色：树干分枝'],
    ['角色：不含活交接'],
    ['角色：交接看板维护规范'],
    ['角色：【交接看板维护规范】'],
    ['角色：交接看板说明书'],
    ['角色：交接看板规范V2'],
    ['角色：Handoff Protocol'],
    ['角色：【Handoff】Protocol'],
    ['角色：树干维护规范V2'],
    ['职责与边界：沉淀跨项目复利方法论'],
    ['角色：树干', '职责与边界：专题分枝'],
  ];
  for (const lines of singleLineUnconfirmed) {
    const res = classifyHeader(makeContractDoc(lines));
    assert.equal(res.role, 'identity_unconfirmed', `lines=${JSON.stringify(lines)} got ${res.role}`);
  }

  // 3) v3 Test 3: 61 anti-FP & legacy headers + waa-engineering README fixture
  const positiveCases = [
    ['角色：活交接；并非规范（活交接）', 'live_handoff'],
    ['角色：活交接；并非【规范】（活交接）', 'live_handoff'],
    ['角色：活交接；并非规范文档（活交接）', 'live_handoff'],
    ['角色：活交接；并非（规范）（活交接）', 'live_handoff'],
    ['角色：活交接；并非（规范）的（活交接）', 'live_handoff'],
    ['角色：活交接；并非（交接看板维护规范）（活交接）', 'live_handoff'],
    ['角色：活交接；非（交接看板维护规范）（活交接）', 'live_handoff'],
    ['角色：活交接；不是（交接看板维护规范）', 'live_handoff'],
    ['角色：活交接；不是【交接看板维护规范】的活交接', 'live_handoff'],
    ['角色：活交接；不再是当前（滚动）交接看板维护规范', 'live_handoff'],
    ['角色：活交接；不是旧版（仍为活交接）', 'live_handoff'],
    ['角色：活交接；不是旧版（即活交接）', 'live_handoff'],
    ['角色：活交接；不是（旧版）仍为活交接', 'live_handoff'],
    ['角色：活交接；不是（旧版）而是活交接', 'live_handoff'],
    ['角色：活交接；并非（旧版）且仍为活交接', 'live_handoff'],
    ['角色：活交接；不是（旧版）（仍为活交接）', 'live_handoff'],
    ['角色：活交接；不是旧版仍为活交接', 'live_handoff'],
    ['角色：活交接；不是旧版而是活交接', 'live_handoff'],
    ['角色：活交接；不含本项目的（滚动）交接看板', 'live_handoff'],
    ['角色：活交接；不含其他项目【活交接】', 'live_handoff'],
    ['角色：活交接；不含（滚动交接看板）', 'live_handoff'],
    ['角色：活交接；禁止直接删除【活交接】', 'live_handoff'],
    ['角色：活交接；除非（滚动交接看板）全部结案', 'live_handoff'],
    ['角色：活交接（非规范模板）', 'live_handoff'],
    ['角色：（活交接）', 'live_handoff'],
    ['角色：（【活交接】）', 'live_handoff'],
    ['角色：【活交接】', 'live_handoff'],
    ['角色：ZHXT · 活交接', 'live_handoff'],
    ['角色：ZHXT · 【活交接】', 'live_handoff'],
    ['角色：活交接流程工作台', 'live_handoff'],
    ['角色：Live Handoff Respect', 'live_handoff'],
    ['角色：树根（Handoff）', 'live_handoff'],
    ['角色：分枝；并非（滚动交接看板）与分枝', 'branch'],
    ['角色：分枝；非（滚动交接看板）与分枝', 'branch'],
    ['角色：分枝；并非（活交接）与分枝', 'branch'],
    ['角色：分枝；并非旧版（活交接）与分枝', 'branch'],
    ['角色：分枝；并非（旧版）的（活交接）与分枝', 'branch'],
    ['角色：分枝；并非（本项目的）滚动（活交接）与分枝', 'branch'],
    ['角色：非核心分枝', 'branch'],
    ['角色：非核心【分枝】', 'branch'],
    ['角色：非「核心」分枝', 'branch'],
    ['角色：V2 · 专题分枝', 'branch'],
    ['角色：非树干 · 专题分枝', 'branch'],
    ['角色：非【树干】 · 【专题分枝】', 'branch'],
    ['角色：非【滚动交接看板】 · 专题分枝', 'branch'],
    ['角色：非树干 · （分枝）', 'branch'],
    ['角色：专题分枝/非活交接', 'branch'],
    ['角色：分枝 · 交接看板维护规范', 'branch'],
    ['角色：分枝 · 【交接看板维护规范】', 'branch'],
    ['角色：树干（统筹各分枝）', 'trunk'],
    ['角色：树干；统筹各分枝与活交接', 'trunk'],
    ['角色：【树干】；各功能域细则由【分枝】维护', 'trunk'],
    ['角色：总览 · 树干', 'trunk'],
    ['角色：单篇 · 交接流程手册', 'single'],
    ['角色与主权：全树唯一树干（产品总图谱）；各功能域细则由对应分枝维护，历史归入独立演进台账', 'trunk'],
    ['角色与主权：分枝专题；唯一维护升级维护边界；历史批次归口独立演进台账，全局基线归口交付总览', 'branch'],
    ['角色与主权：演进台账（纯表格冷层）；唯一维护历次代码变更记录', 'ledger'],
    ['角色与主权：树根（滚动交接工作台 Handoff）；维护当前未结案待办与全树导航', 'live_handoff'],
    ['角色与主权：全树唯一树干；系统全景，历史归演进台账', 'trunk'],
    ['角色与主权：专题分枝；登录鉴权；历史归演进台账', 'branch'],
    ['角色与主权：树根（滚动交接工作台 Handoff）；未结案待办', 'live_handoff'],
  ];
  for (const [line, expected] of positiveCases) {
    const res = classifyHeader(makeContractDoc([line]));
    assert.equal(res.role, expected, `line="${line}" got ${res.role} (${res.reason})`);
    assert.equal(res.identity_status, 'confirmed');
  }

  const waaReadmeFixture = [
    '# waa-engineering',
    '<!-- doc-vibecoding',
    '职责与边界：本文件为 waa-engineering 公共仓库活文档树干，唯一维护全局基线与当前状态、目录布局、技能分工与演进红线；零代码使用者的积木式 Prompt 归属分枝 docs/使用教程.md。',
    '维护自检：写前重读磁盘最新稿；全局基线仅在本文件 #baseline 单槽维护。',
    '-->',
    '正文。',
  ].join('\n');
  assert.equal(classifyHeader(waaReadmeFixture).role, 'trunk');

  // 4) v3 Test 17: 10 single parenthesized conjunction cases + 7 negative controls
  for (const c of ['及', '与', '和', '或', '、']) {
    for (const [op, cl] of [['（', '）'], ['(', ')']]) {
      const r = classifyHeader(makeContractDoc(['角色：活交接', `职责与边界：仅保留历史，不再是研发${op}${c}${cl}测试的交接看板`]));
      assert.equal(r.role, 'identity_unconfirmed');
      assert.ok(r.negated_roles_full.includes('live_handoff'));
    }
  }
  for (const safeTail of [
    '并非（或）活交接',
    '并非(及)活交接',
    '并非旧版（或）活交接',
    '并非旧版（或）（活交接）',
    '不是（旧版）而是活交接',
    '并非旧版与（活交接）',
    '并非（旧版）及活交接',
  ]) {
    assert.equal(classifyHeader(makeContractDoc(['角色：活交接', `职责与边界：${safeTail}`])).role, 'live_handoff');
  }

  // 5) v3 Test 7 + v5.0 L2/L3 & UTF-8 BOM edge cases
  assert.equal(classifyDocument('交接规范.md', '# 交接规范\n- [ ] 检查清单\n').role, 'identity_unconfirmed');
  assert.equal(classifyDocument('交接.md', '# 团队交接规范\n- [ ] 检查清单\n').role, 'identity_unconfirmed');
  assert.equal(classifyDocument('handoff.md', '# Handoff\n- [ ] {{待填任务}}\n**Status**: TBD\n').role, 'identity_unconfirmed');
  assert.equal(classifyDocument('交接.md', '# 交接\n暂无内容。\n').role, 'identity_unconfirmed');
  assert.equal(classifyDocument('交接.md', '# Sprint Retrospective & Handoff\n- [ ] 更新部署流程\n').role, 'live_handoff');
  assert.equal(classifyDocument('Order-Processing-Handoff.md', '# Order Processing Handoff\n## Next Steps\nShip v1.\n').role, 'live_handoff');
  assert.equal(classifyDocument('handoff-process.md', '# Handoff Process\n- [ ] step 1\n').role, 'identity_unconfirmed');
  assert.equal(classifyDocument('交接.md', '\uFEFF# 交接规范\n- [ ] 检查项\n').role, 'identity_unconfirmed');
  assert.equal(classifyDocument('notes.md', '# 普通笔记\n- [ ] 随便写写\n').role, 'untagged_doc');

  // 6) 12 realistic doc-vibe-map.md §5.1 headers (incl. em-dash, colons, fullwidth slash, blacklist ledger)
  const vibeMapHeaders = [
    ['角色与主权：树干（统筹各分枝）', 'trunk'],
    ['角色与主权：演进台账；纯表格沉淀历史演进与废弃黑名单台账', 'ledger'],
    ['角色与主权：树干 — 全仓唯一产品全景入口', 'trunk'],
    ['角色与主权：树干：全树唯一基线与总览', 'trunk'],
    ['角色与主权：专题分枝／非活交接', 'branch'],
    ['角色与主权：树干／分枝', 'identity_unconfirmed'],
    ['角色与主权：分枝（记忆与状态管理）；本域维护细则，全局基线归树干', 'branch'],
    ['角色与主权：树根（滚动交接工作台 Handoff）；仅保留未结案待办', 'live_handoff'],
    ['角色与主权：单篇／独立指南；不参与地图树', 'single'],
    ['角色与主权：分枝 — 安全边界与门禁契约', 'branch'],
    ['角色与主权：演进台账：历次发版与废弃项归档', 'ledger'],
    ['角色与主权：树干；全树唯一入口，不含具体交接待办', 'trunk'],
  ];
  for (const [line, expected] of vibeMapHeaders) {
    const res = classifyHeader(makeContractDoc([line]));
    assert.equal(res.role, expected, `vibeMap header "${line}" got ${res.role} (${res.reason})`);
  }

  // 7) Explicit role: / doc_role: positive, conflict, self-negated, prototype keys
  const explicitPos = [
    ['role: trunk', 'trunk'],
    ['doc_role: branch', 'branch'],
    ['role: "ledger"', 'ledger'],
    ["doc_role: 'single'", 'single'],
    ['role: `live_handoff`', 'live_handoff'],
    ['doc_role：handoff', 'live_handoff'],
  ];
  for (const [line, expected] of explicitPos) {
    const res = classifyHeader(makeContractDoc([line]));
    assert.equal(res.role, expected, `explicit "${line}" got ${res.role}`);
    assert.equal(res.identity_status, 'confirmed');
  }
  for (const badLines of [
    ['role: trunk', 'doc_role: branch'],
    ['role: trunk', '职责与边界：专题分枝'],
    ['role: live_handoff', '职责与边界：不再是活交接'],
    ['role: toString'],
    ['doc_role: constructor'],
    ['role: __proto__'],
  ]) {
    const res = classifyHeader(makeContractDoc(badLines));
    assert.equal(res.role, 'identity_unconfirmed', `explicit bad ${JSON.stringify(badLines)} got ${res.role}`);
  }
});

// ============================================================================
// T14: core-guard Zero-Read & Symlink Security Walls
// ============================================================================
test('T14: core-guard enforces SSH key variants, dangling symlinks, outside/ignored walk skips, vault symlinks, APFS case & sanitized JSON errors', () => {
  const tmp = makeTmpDir('waa-nf-sec-');
  try {
    // 1) SSH key variants (id_rsa_prod, id_ed25519_work, id_rsa.bak)
    const sshVariants = [
      writeFile(tmp, 'keys/id_rsa_prod', 'SECRET_KEY_1\n'),
      writeFile(tmp, 'keys/id_ed25519_work', 'SECRET_KEY_2\n'),
      writeFile(tmp, 'keys/id_rsa.bak', 'SECRET_KEY_3\n'),
    ];
    const sshSnap = runSnapshot(sshVariants);
    for (const f of sshSnap.result.files) {
      assert.equal(f.protected_rule_refused, true, `${f.input} must be refused`);
      assert.equal(f.readable, false);
      assert.equal(f.sha256, null);
    }

    // 2) Dangling symlink dangling.md -> ./AGENTS.md refused by snapshot and verify @ABSENT
    const proj = path.join(tmp, 'proj');
    writeFile(proj, 'ok.md', '# OK\n');
    const danglingLink = path.join(proj, 'dangling.md');
    fs.symlinkSync('./AGENTS.md', danglingLink);

    const dangSnap = runSnapshot([danglingLink]);
    assert.equal(dangSnap.result.files[0].protected_rule_refused, true);
    assert.equal(dangSnap.result.files[0].readable, false);

    const dangVerify = runVerify({ targetDir: proj, expect: ['dangling.md@ABSENT'] });
    assert.equal(dangVerify.exitCode, 1);
    assert.equal(dangVerify.result.expect_checks[0].status, 'protected');
    assert.equal(dangVerify.result.expect_checks[0].protected_rule_refused, true);

    // 3) walk() skips outside-targetDir symlinks and aliased .git / node_modules symlinks
    const outsideDir = path.join(tmp, 'outside');
    writeFile(outsideDir, 'secret.md', '# Outside\n[bad](./nope.md)\n');
    fs.symlinkSync(path.join(outsideDir, 'secret.md'), path.join(proj, 'escape.md'));
    fs.symlinkSync(outsideDir, path.join(proj, 'escape-dir'));
    writeFile(proj, '.git/COMMIT_MSG.md', '# Git Internal\n[bad](./nope.md)\n');
    writeFile(proj, 'node_modules/pkg/README.md', '# Dep\n[bad](./nope.md)\n');
    fs.symlinkSync(path.join(proj, '.git'), path.join(proj, 'git-alias'));
    fs.symlinkSync(path.join(proj, 'node_modules'), path.join(proj, 'nm-alias'));

    const inv = runInventory({ targetDir: proj });
    assert.equal(inv.exitCode, 0);
    assert.deepEqual(inv.result.docs.map((d) => d.path), ['ok.md']);
    const chk = checkAndTrack({ targetDir: proj });
    assert.equal(chk.exitCode, 0);
    assert.equal(chk.result.scanned_doc_count, 1);

    // 4) Vault symlinked 01-待聚合素材 -> .claude refused
    const claudeDir = path.join(tmp, '.claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    const badVault = path.join(tmp, 'symlink-vault');
    fs.mkdirSync(badVault, { recursive: true });
    fs.symlinkSync(claudeDir, path.join(badVault, '01-待聚合素材'));
    const badVaultInit = runVaultInit(badVault, { configDir: path.join(tmp, 'cfg-a') });
    assert.equal(badVaultInit.exitCode, 1);
    assert.equal(badVaultInit.error_code, 'PROTECTED_PATH');
    assert.equal(resolveVaultConfig({ vault: badVault }).state, 'invalid');

    // 5) WAA_NEAT_FREAK_CONFIG_DIR=.claude refused
    const safeVault = path.join(tmp, 'safe-vault');
    const badCfgCli = runCli(
      VAULT_TOOL,
      ['init', safeVault, '--bind', '--json'],
      { WAA_NEAT_FREAK_CONFIG_DIR: claudeDir },
    );
    assert.equal(badCfgCli.status, 1);
    assert.equal(JSON.parse(badCfgCli.stdout).error_code, 'PROTECTED_PATH');

    // 6) macOS APFS case-mismatched $CODEX_HOME (MyCodex vs mycodex) refused
    const myCodex = path.join(tmp, 'MyCodex');
    fs.mkdirSync(myCodex, { recursive: true });
    const caseCli = runCli(
      VAULT_TOOL,
      ['init', path.join(tmp, 'mycodex'), '--json'],
      { CODEX_HOME: myCodex },
    );
    assert.equal(caseCli.status, 1);
    assert.equal(JSON.parse(caseCli.stdout).error_code, 'PROTECTED_PATH');

    // 7) Whitespace CODEX_HOME="   " does NOT lock out cwd
    const wsVault = path.join(tmp, 'ws-vault');
    const wsCli = runCli(
      VAULT_TOOL,
      ['init', wsVault, '--json'],
      { CODEX_HOME: '   ' },
      { cwd: tmp },
    );
    assert.equal(wsCli.status, 0, wsCli.stdout + wsCli.stderr);
    assert.equal(JSON.parse(wsCli.stdout).status, 'initialized');

    // 8) --input .env zero-read PROTECTED_PATH & sanitized INPUT_INVALID (zero secret echo)
    const envSecret = writeFile(tmp, '.env', 'SECRET_KEY=sk-topsecret-never-echo-999999\n');
    const envInCli = runCli(VAULT_TOOL, ['capture', '--input', envSecret, '--json']);
    assert.equal(envInCli.status, 1);
    assert.equal(JSON.parse(envInCli.stdout).error_code, 'PROTECTED_PATH');
    assert.equal((envInCli.stdout + envInCli.stderr).includes('never-echo-999999'), false);

    const badJsonFile = writeFile(tmp, 'malformed.json', '{"token":"SECRET_PREFIX_DO_NOT_ECHO_777" BROKEN');
    const badJsonCli = runCli(VAULT_TOOL, ['capture', '--input', badJsonFile, '--json']);
    assert.equal(badJsonCli.status, 1);
    assert.equal(JSON.parse(badJsonCli.stdout).error_code, 'INPUT_INVALID');
    assert.equal((badJsonCli.stdout + badJsonCli.stderr).includes('SECRET_PREFIX_DO_NOT_ECHO_777'), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T15: verify, freeze & sense Adversarial Matrix
// ============================================================================
test('T15: verify, freeze & sense enforce SHA validation, unauthorized writes, handoff drift, CHECK_FAILED, literal loss & 3-route sense', () => {
  const tmp = makeTmpDir('waa-nf-v5-verify-');
  try {
    const docA = writeFile(
      tmp,
      'a.md',
      '# A\n运行 `node scripts/doc-tool.mjs --after` 并检查 `scripts/old.mjs` 与 `KEEP_CONST_KEY`。\n',
    );
    const docB = writeFile(tmp, 'b.md', '# B\noriginal b\n');
    const ev1 = writeFile(tmp, 'ev1.txt', 'v=1\n');
    const handoff = writeFile(tmp, 'handoff.md', '# Handoff\n## 待办\n- [ ] T1\n- [ ] T2\n');

    // 1) Empty / short SHA refusal -> INVALID_SPEC exit 1
    for (const badSpec of ['a.md@->', 'a.md@:0:0', 'a.md@abc']) {
      const res = runVerify({ targetDir: tmp, expect: [badSpec] });
      assert.equal(res.exitCode, 1, `${badSpec} must fail`);
      assert.equal(res.result.error_code, 'INVALID_SPEC', `${badSpec} must return INVALID_SPEC`);
    }

    // 2) sense: cold_audit -> post_task_distill -> resume_lock
    const emptyProj = path.join(tmp, 'empty-sense');
    writeFile(emptyProj, 'doc.md', '# Doc\nClean.\n');
    const senseCold = runSense({ targetDir: emptyProj });
    assert.equal(senseCold.exitCode, 0);
    assert.equal(senseCold.result.recommended_mode, 'cold_audit');
    assert.equal(senseCold.result.summary_lines.length, 3);

    const sensePost = runSense({ targetDir: tmp });
    assert.equal(sensePost.exitCode, 0);
    assert.equal(sensePost.result.recommended_mode, 'post_task_distill');
    assert.equal(sensePost.result.summary_lines.length, 3);

    // 3) freeze: --dry-run, out-of-.scratch refusal, real lock + <=5-line hash-free decision card
    const planData = {
      project: 'demo',
      handoff: 'handoff.md',
      items: [
        {
          id: 'C1',
          title: '更新 A 文档关键说明',
          targets: ['a.md'],
          evidences: ['ev1.txt'],
          handoff_todos: ['T1'],
        },
        {
          id: 'C2',
          title: '更新 B 文档',
          targets: ['b.md'],
          evidences: ['ev1.txt'],
          handoff_todos: ['T1', 'T2'],
        },
      ],
    };

    const dryFreeze = runFreeze({ targetDir: tmp, planData, dryRun: true });
    assert.equal(dryFreeze.exitCode, 0);
    assert.equal(dryFreeze.result.dry_run, true);
    assert.equal(dryFreeze.result.lock_path, null);
    assert.equal(fs.existsSync(dryFreeze.result.planned_lock_path), false);

    const badOut = runFreeze({ targetDir: tmp, planData, out: path.join(tmp, 'outside-scratch.lock.json') });
    assert.equal(badOut.exitCode, 1);
    assert.equal(badOut.result.error_code, 'INVALID_OUT_PATH');

    const realFreeze = runFreeze({ targetDir: tmp, planData });
    assert.equal(realFreeze.exitCode, 0);
    assert.ok(realFreeze.result.lock_path.includes(`${path.sep}.scratch${path.sep}P-demo-`));
    assert.equal(fs.existsSync(realFreeze.result.lock_path), true);

    const cardBlocks = realFreeze.result.decision_card_markdown.trim().split('\n\n').slice(1);
    assert.equal(cardBlocks.length, 2);
    for (const blk of cardBlocks) {
      assert.ok(blk.split('\n').length <= 5, `Decision card block must be <= 5 lines:\n${blk}`);
      assert.equal(/@[0-9a-f]{7,}/i.test(blk), false, `Decision card must be hash-free:\n${blk}`);
    }

    const senseResume = runSense({ targetDir: tmp });
    assert.equal(senseResume.exitCode, 0);
    assert.equal(senseResume.result.recommended_mode, 'resume_lock');
    assert.equal(senseResume.result.in_flight_locks.length, 1);
    assert.equal(senseResume.result.summary_lines.length, 3);

    // 4) verify --lock --skip C2 pre-write + unauthorized --expect on skipped C2
    const lockPath = realFreeze.result.lock_path;
    const preLock = runVerify({ targetDir: tmp, lock: lockPath, skip: ['C2'] });
    assert.equal(preLock.exitCode, 0);
    assert.deepEqual(preLock.result.executable_items.map((x) => x.id), ['C1']);
    assert.equal(preLock.result.skipped_items[0].id, 'C2');
    assert.ok(preLock.result.skipped_items[0].reasons.includes('SKIPPED_BY_FLAG'));

    const [hA, hB, hH] = runSnapshot([docA, docB, handoff]).result.files;

    // Modify b.md (skipped C2) AND a.md (approved C1), pass b.md in --expect -> UNAUTHORIZED_TARGET_WRITE
    writeFile(tmp, 'a.md', '# A\n运行 `node scripts/doc-tool.mjs --after` 并保留 `scripts/old.mjs` 与 `KEEP_CONST_KEY`。\n');
    writeFile(tmp, 'b.md', '# B\nexternally drifted b\n');
    const [pA, pB] = runSnapshot([docA, docB]).result.files;

    const unauth = runVerify({
      targetDir: tmp,
      lock: lockPath,
      skip: ['C2'],
      after: true,
      expect: [`a.md@${hA.sha256_12}->${pA.sha256_12}`, `b.md@${hB.sha256_12}->${pB.sha256_12}`],
    });
    assert.equal(unauth.exitCode, 1);
    assert.equal(unauth.result.error_code, 'UNAUTHORIZED_TARGET_WRITE');
    assert.equal(unauth.result.views.view2_files.find((f) => f.path === 'b.md').unauthorized_write, true);

    // 5) Untouched skipped C2 with pre-existing drift (b.md stayed drifted!) does NOT block approved C1
    const isolatedSkip = runVerify({
      targetDir: tmp,
      lock: lockPath,
      skip: ['C2'],
      after: true,
      expect: [`a.md@${hA.sha256_12}->${pA.sha256_12}`],
    });
    assert.equal(isolatedSkip.exitCode, 0, JSON.stringify(isolatedSkip.result));
    assert.equal(isolatedSkip.result.verdict, 'passed');
    assert.equal(isolatedSkip.result.views.view2_files.find((f) => f.path === 'b.md').role, 'untouched_skipped');

    // 6) UNAUTHORIZED_HANDOFF_WRITE when 0 eligible todos (T1 blocked by skipped C2) & handoffSnapshot drift
    writeFile(tmp, 'handoff.md', '# Handoff\n## 待办\n- [x] T1\n- [ ] T2\n');
    const [pH] = runSnapshot([handoff]).result.files;

    const hDrift = runVerify({
      targetDir: tmp,
      lock: lockPath,
      skip: ['C2'],
      after: true,
      expect: [`a.md@${hA.sha256_12}->${pA.sha256_12}`],
    });
    assert.equal(hDrift.exitCode, 1);
    assert.equal(hDrift.result.error_code, 'HANDOFF_DRIFTED');

    const unauthHandoff = runVerify({
      targetDir: tmp,
      lock: lockPath,
      skip: ['C2'],
      after: true,
      expect: [`a.md@${hA.sha256_12}->${pA.sha256_12}`, `handoff.md@${hH.sha256_12}->${pH.sha256_12}`],
    });
    assert.equal(unauthHandoff.exitCode, 1);
    assert.equal(unauthHandoff.result.error_code, 'UNAUTHORIZED_HANDOFF_WRITE');
    assert.equal(unauthHandoff.result.views.view3_handoff_todos.find((t) => t.todo === 'T1').status, 'blocked');

    // Restore handoff.md
    writeFile(tmp, 'handoff.md', '# Handoff\n## 待办\n- [ ] T1\n- [ ] T2\n');

    // Protected handoff snapshot refusal
    const protProp = writeFile(
      tmp,
      '过程文件/prot-handoff.md',
      [
        '# 受保护 Handoff 提案',
        '> **Handoff 快照**：`AGENTS.md@abcdef123456`',
        '## 一、拟落盘结论与依据',
        '- [x] **[C1]** 更新 A',
        `  - 拟写目标：\`a.md@${pA.sha256_12}\``,
        '  - 关键依据：口述依据',
      ].join('\n'),
    );
    const protPre = runVerify({ targetDir: tmp, proposal: protProp });
    assert.equal(protPre.exitCode, 1);
    assert.equal(protPre.result.handoff_snapshot.status, 'protected');
    const protAfter = runVerify({
      targetDir: tmp,
      proposal: protProp,
      after: true,
      expect: [`a.md@${pA.sha256_12}->${pA.sha256_12}`],
    });
    assert.equal(protAfter.exitCode, 1);
    assert.equal(protAfter.result.error_code, 'PROTECTED_TARGET');

    // 7) UNDECLARED_LITERAL_LOSS failing when active literal vanishes, passing via --retired or approved_removals
    writeFile(tmp, 'a.md', '# A\n运行 `node scripts/doc-tool.mjs --after` 并保留 `KEEP_CONST_KEY`。\n');
    const [pALost] = runSnapshot([docA]).result.files;
    const lossFail = runVerify({
      targetDir: tmp,
      lock: lockPath,
      skip: ['C2'],
      after: true,
      expect: [`a.md@${hA.sha256_12}->${pALost.sha256_12}`],
    });
    assert.equal(lossFail.exitCode, 1);
    const c1Loss = lossFail.result.views.view1_items.find((i) => i.id === 'C1');
    assert.equal(c1Loss.status, 'failed');
    assert.ok(c1Loss.reasons.includes('UNDECLARED_LITERAL_LOSS'));
    assert.ok(
      lossFail.result.views.view2_files.find((f) => f.path === 'a.md').undeclared_literal_losses.includes('scripts/old.mjs'),
    );

    const lossRetiredOk = runVerify({
      targetDir: tmp,
      lock: lockPath,
      skip: ['C2'],
      after: true,
      retired: ['scripts/old.mjs'],
      expect: [`a.md@${hA.sha256_12}->${pALost.sha256_12}`],
    });
    assert.equal(lossRetiredOk.exitCode, 0);

    // approved_removals in freeze plan also permits literal removal
    writeFile(tmp, 'a.md', '# A\n运行 `node scripts/doc-tool.mjs --after` 并检查 `scripts/old.mjs` 与 `KEEP_CONST_KEY`。\n');
    const [hA2] = runSnapshot([docA]).result.files;
    const freezeApproved = runFreeze({
      targetDir: tmp,
      planData: {
        project: 'approved-rem',
        handoff: 'handoff.md',
        items: [
          {
            id: 'C1',
            title: '退役旧脚本',
            targets: ['a.md'],
            evidences: ['ev1.txt'],
            handoff_todos: ['T1'],
            approved_removals: ['scripts/old.mjs'],
          },
        ],
      },
    });
    assert.equal(freezeApproved.exitCode, 0);
    writeFile(tmp, 'a.md', '# A\n运行 `node scripts/doc-tool.mjs --after` 并保留 `KEEP_CONST_KEY`。\n');
    const [pA2] = runSnapshot([docA]).result.files;
    const approvedRemOk = runVerify({
      targetDir: tmp,
      lock: freezeApproved.result.lock_path,
      after: true,
      expect: [`a.md@${hA2.sha256_12}->${pA2.sha256_12}`],
    });
    assert.equal(approvedRemOk.exitCode, 0);

    // 8) BROKEN_LINK propagating CHECK_FAILED into view1_items & blocking view3_handoff_todos
    writeFile(tmp, 'a.md', '# A\n运行 `node scripts/doc-tool.mjs --after` 并保留 `KEEP_CONST_KEY`。[死链](./ghost-404.md)\n');
    const [pABroken] = runSnapshot([docA]).result.files;
    const chkFailAfter = runVerify({
      targetDir: tmp,
      lock: freezeApproved.result.lock_path,
      after: true,
      expect: [`a.md@${hA2.sha256_12}->${pABroken.sha256_12}`],
    });
    assert.equal(chkFailAfter.exitCode, 1);
    assert.equal(chkFailAfter.result.verdict, 'failed');
    const c1ChkFail = chkFailAfter.result.views.view1_items.find((i) => i.id === 'C1');
    assert.equal(c1ChkFail.status, 'failed');
    assert.ok(c1ChkFail.reasons.includes('CHECK_FAILED'));
    assert.equal(chkFailAfter.result.views.view2_files.find((f) => f.path === 'a.md').check_ok, false);
    assert.equal(chkFailAfter.result.views.view3_handoff_todos.find((t) => t.todo === 'T1').status, 'blocked');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T16: Markdown, BOM, --scope, v5.0 Anti-Lie Checks & 30/30 Runtime Diagnostic Code Proof
// ============================================================================
test('T16: Markdown/BOM/--scope/v5.0 anti-lie checks & runtime proof all 30 diagnostic codes are emitted', () => {
  const tmp = makeTmpDir('waa-nf-md-v5-');
  try {
    // 1) GFM footnote, link titles, parens path, badge links, HTML comments, line-initial inline triple backticks, BOM
    const mdDir = path.join(tmp, 'md-ok');
    writeFile(mdDir, 'target.md', '# Target\nBody.\n');
    writeFile(mdDir, 'foo(1).md', '# Paren\nBody.\n');
    writeFile(mdDir, 'ok.md', '# OK\nBody.\n');
    writeFile(
      mdDir,
      'index.md',
      [
        '\uFEFF# 首页标题',
        '见 [页内](#首页标题)、[单引号](./target.md \'Single Title\')、[括号标题](./target.md (Paren Title))、[括号路径](./foo(1).md) 与 [![badge](img.png)](./ok.md)。',
        '<!-- <a id="baseline"></a> [ignored](./does-not-exist.md) -->',
        '```inline``` 同行反引号不应吞噬后续行。',
        '正文脚注[^1]。',
        '',
        '[^1]: ./not-a-relative-file.md',
      ].join('\n'),
    );
    const mdOk = checkAndTrack({ targetDir: mdDir });
    assert.equal(mdOk.exitCode, 0, JSON.stringify(mdOk.result.errors));
    assert.equal(mdOk.result.errors.length, 0);

    // Broken badge link + link after line-initial ```inline``` MUST be caught
    writeFile(
      mdDir,
      'broken.md',
      [
        '# Broken',
        '```inline``` still active line.',
        '[![b](i.png)](./missing-badge.md)',
        '[after-inline](./missing-after.md)',
      ].join('\n'),
    );
    const mdBad = checkAndTrack({ targetDir: mdDir });
    assert.equal(mdBad.exitCode, 1);
    const brokenMsgs = mdBad.result.errors.filter((e) => e.code === 'BROKEN_LINK').map((e) => e.message);
    assert.ok(brokenMsgs.some((m) => m.includes('missing-badge.md')));
    assert.ok(brokenMsgs.some((m) => m.includes('missing-after.md')));

    // BOM parseProposal works
    const [okSnap] = runSnapshot([path.join(mdDir, 'ok.md')]).result.files;
    const bomProp = writeFile(
      mdDir,
      '过程文件/bom-prop.md',
      [
        '\uFEFF# 活文档对齐提案',
        '## 一、拟落盘结论与依据',
        '- [x] **[C1]** BOM 提案解析',
        `  - 拟写目标：\`ok.md@${okSnap.sha256_12}\``,
        '  - 关键依据：口述依据',
        '## 二、目标文档改动清单',
        '- [x] `ok.md`：更新 (来自 [C1])',
      ].join('\n'),
    );
    const bomVer = runVerify({ targetDir: mdDir, proposal: bomProp });
    assert.equal(bomVer.exitCode, 0);
    assert.deepEqual(bomVer.result.executable_items.map((x) => x.id), ['C1']);

    // 2) Upper-zone non-FPs & pre-header leak catch
    const upperDir = path.join(tmp, 'upper');
    writeFile(
      upperDir,
      'trunk.md',
      [
        '# 总览',
        '<!-- doc-vibe-map',
        '角色：树干',
        '-->',
        '支持 React/Next.js 框架，状态 [待确认][产品]，联系 ops@abcdef1.example.com，配图 ![img](assets/a.png)。',
        '---',
        '<a id="baseline"></a>',
      ].join('\n'),
    );
    const upperClean = checkAndTrack({ targetDir: upperDir });
    assert.equal(upperClean.exitCode, 0, JSON.stringify(upperClean.result.errors));

    writeFile(
      upperDir,
      'branch.md',
      [
        '# 分枝',
        '契约头前泄露 `package.json` 必须拦截。',
        '<!-- doc-vibe-map',
        '角色：分枝',
        '-->',
        '上区正文。',
        '---',
        '下区正文。',
      ].join('\n'),
    );
    const preHdrLeak = checkAndTrack({ targetDir: upperDir });
    assert.equal(preHdrLeak.exitCode, 1);
    assert.ok(preHdrLeak.result.errors.some((e) => e.file === 'branch.md' && e.code === 'VIBE_MAP_UPPER_TECH_LITERAL'));

    // 3) --scope sub ancestor trunk probe returns partial_pass (exit 2) without false MISSING_TRUNK/MISSING_BASELINE
    const scopeDir = path.join(tmp, 'scoped-tree');
    writeFile(scopeDir, 'trunk.md', '# 树干\n<!-- doc-vibe-map\n角色：树干\n-->\n上区。\n---\n<a id="baseline"></a>\n');
    writeFile(scopeDir, 'sub/branch.md', '# 分枝\n<!-- doc-vibe-map\n角色：分枝\n-->\n上区。\n---\n下区。\n');
    const scoped = checkAndTrack({ targetDir: scopeDir, scope: 'sub' });
    assert.equal(scoped.exitCode, 2);
    assert.equal(scoped.result.verdict, 'partial_pass');
    assert.equal(scoped.result.errors.length, 0);

    // 4) DUPLICATE_TRUNK + MISSING_BASELINE + DUPLICATE_BASELINE + VIBE_MAP_EXTRA_HTML_ANCHOR
    const dupTrunkDir = path.join(tmp, 'dup-trunk');
    writeFile(dupTrunkDir, 't1.md', '# T1\n<!-- doc-vibe-map\n角色：树干\n-->\n上区。\n---\n<a id="extra"></a>\n');
    writeFile(dupTrunkDir, 't2.md', '# T2\n<!-- doc-vibe-map\n角色：树干\n-->\n上区。\n---\n下区。\n');
    const dupTrunkChk = checkAndTrack({ targetDir: dupTrunkDir });
    assert.equal(dupTrunkChk.exitCode, 1);
    assert.ok(dupTrunkChk.result.errors.some((e) => e.code === 'DUPLICATE_TRUNK'));
    assert.ok(dupTrunkChk.result.errors.some((e) => e.code === 'MISSING_BASELINE'));
    assert.ok(dupTrunkChk.result.warnings.some((w) => w.code === 'VIBE_MAP_EXTRA_HTML_ANCHOR'));

    const dupBaseDir = path.join(tmp, 'dup-base');
    writeFile(dupBaseDir, 's.md', '# S\n<!-- doc-vibe-map\n角色：单篇\n-->\n上区。\n---\n<a id="baseline"></a>\n<a id="baseline"></a>\n');
    const dupBaseChk = checkAndTrack({ targetDir: dupBaseDir });
    assert.ok(dupBaseChk.result.errors.some((e) => e.code === 'DUPLICATE_BASELINE'));

    // 5) --retired ASCII word boundary, ## 历史订单查询接口 NOT skipped, MISSING_REFERENCED_PATH skips ledger/history,
    //    UNDATED_TEMPORAL_ASSERTION, STALE_PACKAGE_SCRIPT, STALE_CLI_FLAG
    const truthDir = path.join(tmp, 'truth');
    writeFile(truthDir, 'package.json', JSON.stringify({ scripts: { build: 'echo ok' } }));
    writeFile(truthDir, 'scripts/app.mjs', 'const opts = ["--real-flag"];\n');
    writeFile(truthDir, 'scripts/lib/helper.mjs', 'const shared = ["--lib-flag"];\n');
    writeFile(
      truthDir,
      'trunk.md',
      '# 树干\n<!-- doc-vibe-map\n角色：树干\n-->\n上区。\n---\n<a id="baseline"></a>\n',
    );
    writeFile(
      truthDir,
      'ledger.md',
      '# 台账\n<!-- doc-vibe-map\n角色：演进台账\n-->\n旧脚本 `scripts/deleted.mjs` 与目前阶段归档。\n',
    );
    writeFile(
      truthDir,
      'doc.md',
      [
        '# 现役文档',
        '支持 v10 不应误报，但遗留 v1 应报错。',
        '## 历史订单查询接口',
        '接口仍在调用 v1 必须被扫出。',
        '## 变更记录',
        '历史上曾用 `scripts/deleted.mjs` 与 v1。',
        '## 现状说明',
        '目前仅支持本地运行。',
        '',
        '禁用「目前」等模糊时间词。',
        '',
        '截至 2026-12-23，目前全量通过。',
        '',
        '执行 `npm run build`、`npm run ghost` 与 `node scripts/app.mjs --real-flag --lib-flag --phantom-flag`。',
      ].join('\n'),
    );
    const truthChk = checkAndTrack({ targetDir: truthDir, retired: ['v1'] });
    const retErrs = truthChk.result.errors.filter((e) => e.code === 'RETIRED_TERM_RESIDUE');
    assert.deepEqual(retErrs.map((e) => e.line), [2, 4], 'v10 and history skipped; line 2 & 历史订单查询接口 caught');
    assert.equal(truthChk.result.warnings.filter((w) => w.code === 'MISSING_REFERENCED_PATH').length, 0);

    const tempWarns = truthChk.result.warnings.filter((w) => w.code === 'UNDATED_TEMPORAL_ASSERTION');
    assert.deepEqual(tempWarns.map((w) => w.line), [8], 'only unquoted undated line 8 should trigger');

    const pkgWarns = truthChk.result.warnings.filter((w) => w.code === 'STALE_PACKAGE_SCRIPT');
    assert.equal(pkgWarns.length, 1);
    assert.ok(pkgWarns[0].message.includes('ghost'));

    const flagWarns = truthChk.result.warnings.filter((w) => w.code === 'STALE_CLI_FLAG');
    assert.equal(flagWarns.length, 1);
    assert.ok(flagWarns[0].message.includes('--phantom-flag'));

    // 6) Trigger remaining Blocked / Advisory / Error diagnostic codes at runtime
    const unconfDir = path.join(tmp, 'unconf');
    writeFile(unconfDir, '交接规范.md', '# 交接规范\n说明。\n');
    writeFile(unconfDir, 'trunk.md', '# 树干\n<!-- doc-vibe-map\n角色：树干\n-->\n上区。\n---\n<a id="baseline"></a>\n[spec](./交接规范.md)\n');
    const unconfChk = checkAndTrack({ targetDir: unconfDir });
    assert.equal(unconfChk.exitCode, 1);
    assert.equal(unconfChk.result.verdict, 'blocked');
    assert.ok(unconfChk.result.warnings.some((w) => w.code === 'UNKNOWN_CONTRACT_ROLE'));
    assert.ok(unconfChk.result.warnings.some((w) => w.code === 'LINK_TO_UNCONFIRMED_HANDOFF_CANDIDATE'));

    const missingEntry = checkAndTrack({ targetDir: path.join(tmp, 'no-such-dir') });
    assert.equal(missingEntry.result.warnings[0].code, 'ENTRY_UNREADABLE');

    const fileEntry = checkAndTrack({ targetDir: path.join(mdDir, 'ok.md') });
    assert.equal(fileEntry.result.warnings[0].code, 'ENTRY_NOT_DIRECTORY');

    const badScope = checkAndTrack({ targetDir: mdDir, scope: '../escape' });
    assert.equal(badScope.result.warnings[0].code, 'INVALID_SCOPE');

    if (CAN_ENFORCE_CHMOD) {
      const lockDir = path.join(tmp, 'unreadable-doc');
      const lockFile = writeFile(lockDir, 'secret.md', '# Locked\n');
      withChmod(lockFile, 0o000, () => {
        const unreadChk = checkAndTrack({ targetDir: lockDir });
        assert.ok(unreadChk.result.errors.some((e) => e.code === 'UNREADABLE_FILE'));
      });
    }

    const leakProbeDir = path.join(tmp, 'sensitive-probe');
    writeFile(leakProbeDir, 'leak.md', '# Probe\nLocal path /Users/alice/dev/a.md must warn.\n');
    const leakProbeChk = checkAndTrack({ targetDir: leakProbeDir });
    assert.equal(leakProbeChk.exitCode, 0);
    assert.ok(leakProbeChk.result.warnings.some((w) => w.code === 'SENSITIVE_LITERAL_LEAK'));

    // 7) Runtime proof: ALL 30 diagnostic codes genuinely emitted by runCheck
    const requiredRuntime = CAN_ENFORCE_CHMOD
      ? ALL_30_DIAGNOSTIC_CODES
      : ALL_30_DIAGNOSTIC_CODES.filter((c) => !CHMOD_ONLY_CODES.has(c));
    const missingRuntime = requiredRuntime.filter((c) => !observedCheckCodes.has(c));
    assert.deepEqual(missingRuntime, [], `Diagnostic codes never emitted at runtime: ${missingRuntime.join(', ')}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T17: v3.0.0 Legacy Vault & Proposal Compatibility
// ============================================================================
test('T17: v3.0.0 legacy vault (followup_archived, 项目归属更正, 本技能自身, 64-hex hash, 3-part decision_key, --include-card) & v3 proposal compatibility', () => {
  const tmp = makeTmpDir('waa-nf-v3-compat-');
  const vault = path.join(tmp, 'vault');
  try {
    assert.equal(runVaultInit(vault).exitCode, 0);

    // 1) Legacy 64-hex card with 本技能自身 + 项目归属更正 "proj-old → proj-new"
    const legacyFact = '旧版触发事实文本。';
    const legacyFactHex64 = crypto.createHash('sha256').update(legacyFact.toLowerCase(), 'utf8').digest('hex');
    const legacyBaseTuple = [
      '本技能自身',
      '复发需转脚本或测试',
      '无',
      '旧版规则卡片',
      legacyFact,
      '缺口',
      '草案',
      '样例',
      '边界',
    ];
    const legacyContentHex64 = crypto.createHash('sha256').update(JSON.stringify(legacyBaseTuple), 'utf8').digest('hex');

    // 1) Authentic v3.0.0 immutable root card R1 (proj-old) + separate correction followup R2 (proj-old -> proj-new)
    writeFile(
      vault,
      '01-待聚合素材/R-20261217-111111-legacy.md',
      [
        '---',
        '格式: "规则素材卡/1"',
        '编号: "R-20261217-111111"',
        '状态: "待聚合"',
        '提交幂等键: "prop:v3-20261217-01#R1"',
        `完整性指纹: "sha256:${legacyContentHex64}"`,
        `现场事实指纹: "sha256:${legacyFactHex64}"`,
        '关联原事件编号: "无"',
        '来源引用: "manual"',
        '记录日期: "2026-12-17"',
        '来源项目标识: "proj-old"',
        '项目归属更正: "无"',
        '目标对象: "本技能自身"',
        '类型: "缺乏可执行标准"',
        '---',
        '# 旧版规则卡片',
        '',
        `- **现场触发事实**：${legacyFact}`,
        '- **当前规则缺口或冲突**：缺口',
        '- **最小改动草案**：草案',
        '- **可证伪检验样例**：样例',
        '- **复用边界与未知**：边界',
      ].join('\n'),
    );
    writeFile(
      vault,
      '01-待聚合素材/R-20261218-222222-correction.md',
      [
        '---',
        '格式: "规则素材卡/1"',
        '编号: "R-20261218-222222"',
        '状态: "待聚合"',
        '提交幂等键: "prop:v3-20261218-02#R1"',
        `完整性指纹: "sha256:${'b'.repeat(64)}"`,
        `现场事实指纹: "sha256:${'c'.repeat(64)}"`,
        '关联原事件编号: "R-20261217-111111"',
        '来源引用: "manual"',
        '记录日期: "2026-12-18"',
        '来源项目标识: "proj-new"',
        '项目归属更正: "proj-old → proj-new"',
        '目标对象: "本技能自身"',
        '类型: "缺乏可执行标准"',
        '---',
        '# 归属更正补充卡',
        '',
        '- **现场触发事实**：同一事件归属更正说明。',
        '- **当前规则缺口或冲突**：缺口',
        '- **最小改动草案**：草案',
        '- **可证伪检验样例**：样例',
        '- **复用边界与未知**：边界',
      ].join('\n'),
    );

    // 2) 64-hex exact_retry & duplicate_fact_candidate against R1
    const retry64 = runVaultCapture(
      {
        idempotency_key: 'prop:v3-20261217-01#R1',
        title: '旧版规则卡片',
        target_layer: '本技能自身',
        category: '复发需转脚本或测试',
        project: 'proj-old',
        trigger_fact: legacyFact,
        rule_gap: '缺口',
        minimal_draft: '草案',
        falsifiable_case: '样例',
        scope_and_unknowns: '边界',
      },
      { vault },
    );
    assert.equal(retry64.exitCode, 0);
    assert.equal(retry64.status, 'exact_retry');
    assert.equal(retry64.card_id, 'R-20261217-111111');

    const dup64 = runVaultCapture(
      {
        idempotency_key: 'prop:v3-20261217-99#R1',
        title: '同事实新键',
        target_layer: 'waa-neat-freak',
        category: '复发需转脚本或测试',
        project: 'proj-new',
        trigger_fact: legacyFact,
        rule_gap: '缺口',
        minimal_draft: '草案',
        falsifiable_case: '样例',
        scope_and_unknowns: '边界',
      },
      { vault },
    );
    assert.equal(dup64.exitCode, 2);
    assert.equal(dup64.status, 'duplicate_fact_candidate');

    // 3) Authentic v3.0.0 dateless 3-part decision_key (<decision>|<64hex>|<ref>) -> interrupted_moves + recovery without CARD_ALREADY_CLOSED
    const v3DecisionHash = crypto.createHash('sha256').update('R-20261217-111111').digest('hex');
    writeFile(
      vault,
      '03-规则演进记录/RE-20261217-aaaaaa.md',
      [
        '---',
        '格式: "规则演进/1"',
        '编号: "RE-20261217-aaaaaa"',
        `决策幂等键: "followup_archived|${v3DecisionHash}|none"`,
        '处置结果: "随案后补归档"',
        '处置结果代码: "followup_archived"',
        '归结卡片:',
        '  - "R-20261217-111111"',
        '记录日期: "2026-12-17"',
        '目标规则范围: "waa-neat-freak"',
        '---',
        '# 随案后补归档旧卡',
        '',
        '## 决策摘要与理由',
        '- 旧版补档',
      ].join('\n'),
    );

    const stDefault = runVaultStatus({ vault });
    assert.equal(stDefault.exitCode, 0);
    assert.equal(stDefault.groups_by_target_layer['waa-neat-freak'].root_event_count, 1);
    assert.equal(stDefault.groups_by_target_layer['waa-neat-freak'].distinct_known_projects, 1);
    assert.deepEqual(stDefault.groups_by_target_layer['waa-neat-freak'].known_projects, ['proj-new']);
    assert.equal(stDefault.triage_summary.cross_project_promotions.length, 0);
    assert.equal(stDefault.triage_summary.single_project_deferrals.length, 1);
    assert.equal(stDefault.interrupted_moves.length, 1);
    assert.equal(stDefault.interrupted_moves[0].decision, 'followup_archived');
    assert.equal(stDefault.groups_by_target_layer['waa-neat-freak'].cards[0].trigger_fact, undefined);

    // status --include-card (programmatic + CLI)
    const stInc = runVaultStatus({ vault, includeCard: true });
    const c1Inc = stInc.groups_by_target_layer['waa-neat-freak'].cards.find((c) => c.card_id === 'R-20261217-111111');
    assert.equal(c1Inc.trigger_fact, legacyFact);
    assert.equal(c1Inc.rule_gap, '缺口');

    const cliInc = runCli(VAULT_TOOL, ['status', '--vault', vault, '--include-card', '--json']);
    assert.equal(cliInc.status, 0);
    const cliIncJson = JSON.parse(cliInc.stdout);
    assert.equal(
      cliIncJson.groups_by_target_layer['waa-neat-freak'].cards.find((c) => c.card_id === 'R-20261217-111111').minimal_draft,
      '草案',
    );

    // 3-part decision_key reuse completes interrupted move
    const closeReuse = runVaultClose(
      {
        decision: 'followup_archived',
        title: '随案后补归档旧卡',
        card_ids: ['R-20261217-111111'],
        target_rules: 'waa-neat-freak',
        summary: '旧版补档',
        diff_or_note: '补完归档',
        verification: '不适用',
        revisit_trigger: '无',
      },
      { vault },
    );
    assert.equal(closeReuse.exitCode, 0);
    assert.equal(closeReuse.status, 'reused_and_closed');
    assert.equal(closeReuse.reused_existing, true);
    assert.equal(closeReuse.moved_cards.length, 1);

    // 4) v3 proposal parsing: Handoff 快照（`handoff_snapshot`）, 拟写目标（`target_snapshots`）, 关键依据（`evidence_snapshots`）& ### 1. `docs/a.md`
    const pDir = path.join(tmp, 'v3-prop-ws');
    const aPath = writeFile(pDir, 'docs/a.md', '# Doc A\nold\n');
    const hPath = writeFile(pDir, 'handoff.md', '# Handoff\n## 待办\n- [ ] T1\n');
    const [sA, sH] = runSnapshot([aPath, hPath]).result.files;
    const v3Prop = writeFile(
      pDir,
      '过程文件/v3-proposal.md',
      [
        '# 活文档对齐提案（P-v3-20261217-01）',
        `> **Handoff 快照（\`handoff_snapshot\`）**：\`handoff.md@${sH.sha256_12}\``,
        '',
        '## 一、拟落盘结论与依据',
        '- [x] **[C1]** v3 提案兼容验证',
        `  - 拟写目标（\`target_snapshots\`）：\`docs/a.md@${sA.sha256_12}\``,
        '  - 关键依据（`evidence_snapshots`）：口述依据',
        '  - 关联 Handoff 待办：T1',
        '',
        '## 二、目标文档改动清单',
        '### 1. `docs/a.md`',
        '- [x] 同步新结论 (来自 [C1])',
      ].join('\n'),
    );
    const v3Ver = runVerify({ targetDir: pDir, proposal: v3Prop });
    assert.equal(v3Ver.exitCode, 0, JSON.stringify(v3Ver.result));
    assert.deepEqual(v3Ver.result.executable_items.map((x) => x.id), ['C1']);
    assert.ok(v3Ver.result.handoff_snapshot, 'v3 Handoff 快照（`handoff_snapshot`） must be parsed');
    assert.equal(v3Ver.result.handoff_snapshot.status, 'match');
    assert.deepEqual(v3Ver.result.eligible_handoff_todos, ['T1']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T18: vault-tool Redaction (27+ Variants), Crash-Resilience, Atomicity, Triage & Read-Only --audit-rules
// ============================================================================
test('T18: vault-tool 30 redaction leaks + 2 non-FPs, prototype/date/surrogate/dup resilience, close atomicity, triage & read-only --audit-rules', () => {
  // 1) 30 redaction leak variants blocked + 2 non-FPs allowed
  const leakVariants = [
    ['/Users/alice/work/a.md', 'local_home_path'],
    ['/System/Volumes/Data/Users/alice/a.md', 'local_home_path'],
    ['/mnt/c/Users/alice/a.md', 'local_home_path'],
    ['/home/bob/project/a.md', 'local_home_path'],
    ['C:\\Users\\bob\\docs\\a.md', 'local_home_path'],
    ['D:/Users/bob/docs/a.md', 'local_home_path'],
    ['sk-1234567890abcdef123456', 'secret_token'],
    ['sk-live_1234567890abcdef1234', 'secret_token'],
    ['sk-test_1234567890abcdef1234', 'secret_token'],
    ['sk-proj-1234567890abcdef1234', 'secret_token'],
    ['sk-ant-1234567890abcdef1234', 'secret_token'],
    ['rk_live_1234567890abcdef1234', 'secret_token'],
    ['ghp_1234567890abcdefghij1234', 'secret_token'],
    ['github_pat_1234567890_abcdefghijklm', 'secret_token'],
    ['glpat-1234567890abcdefghij', 'secret_token'],
    ['xoxb-1234567890-abcdefghij', 'secret_token'],
    ['AKIAIOSFODNN7EXAMPLE', 'secret_token'],
    ['ASIAIOSFODNN7EXAMPLE', 'secret_token'],
    ['AIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGqe', 'secret_token'],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c', 'secret_token'],
    ['Bearer eyJhbGciOiJIUzI1NiJ9.abc123456', 'bearer_auth'],
    ['Bearer tok_9876543210abcdef', 'bearer_auth'],
    ['Basic dXNlcjpwYXNzMTIzNDU2', 'bearer_auth'],
    ['https://alice:supersecret@example.com/api', 'bearer_auth'],
    ['-----BEGIN RSA PRIVATE KEY-----', 'private_key'],
    ['-----BEGIN PGP PRIVATE KEY BLOCK-----', 'private_key'],
    ['API_KEY=supersecret12345', 'env_secret_assignment'],
    ['CLIENT_SECRET: "my_secret_value_99"', 'env_secret_assignment'],
    ["DATABASE_PASSWORD='pg_pass_123456'", 'env_secret_assignment'],
    ['"ACCESS_TOKEN": "tok_abc_12345678"', 'env_secret_assignment'],
  ];
  assert.ok(leakVariants.length >= 27);
  for (const [sample, expectedRule] of leakVariants) {
    const res = checkRedaction({ text: sample });
    assert.equal(res.ok, false, `Must block leak variant: ${sample}`);
    assert.ok(
      res.violations.some((v) => v.rule === expectedRule),
      `Expected rule ${expectedRule} for "${sample}", got ${JSON.stringify(res.violations)}`,
    );
  }
  assert.equal(checkRedaction({ text: 'max_token=10000000' }).ok, true);
  assert.equal(checkRedaction({ text: 'Bearer authentication_header' }).ok, true);

  const tmp = makeTmpDir('waa-nf-v5-vault-');
  const vault = path.join(tmp, 'vault');
  try {
    assert.equal(runVaultInit(vault).exitCode, 0);

    const makeCard = (overrides = {}) => ({
      idempotency_key: 'prop:t18-01#R1',
      title: '测试卡标题',
      target_layer: 'doc-vibe-map',
      category: '缺乏可执行标准',
      project: 'proj-a',
      trigger_fact: '测试触发事实一。',
      rule_gap: '规则缺口',
      minimal_draft: '最小草案',
      falsifiable_case: '正反例',
      scope_and_unknowns: '边界',
      ...overrides,
    });

    // 2) Prototype target_layer ("toString" / "__proto__") routed to malformed_cards without crashing
    for (const [idx, badLayer] of ['toString', '__proto__'].entries()) {
      writeFile(
        vault,
        `01-待聚合素材/R-20261223-bad00${idx}.md`,
        [
          '---',
          '格式: "规则素材卡/1"',
          `编号: "R-20261223-bad00${idx}"`,
          `提交幂等键: "prop:bad-${idx}"`,
          '完整性指纹: "sha256:000000000000000000000000"',
          '现场事实指纹: "sha256:111111111111111111111111"',
          `目标对象: "${badLayer}"`,
          '---',
          '# Bad Layer',
        ].join('\n'),
      );
    }
    const stProto = runVaultStatus({ vault });
    assert.equal(stProto.exitCode, 0);
    assert.equal(stProto.malformed_cards.length, 2);

    // 3) Impossible calendar date 2026-99-99 rejected
    const badDate = runVaultCapture(makeCard({ record_date: '2026-99-99' }), { vault });
    assert.equal(badDate.exitCode, 1);
    assert.equal(badDate.error_code, 'SCHEMA_INVALID');

    // 4) content_hash catches project change on same idempotency_key (KEY_CONFLICT)
    const c1 = runVaultCapture(makeCard({ idempotency_key: 'prop:t18-key#R1', project: 'proj-a' }), { vault });
    assert.equal(c1.exitCode, 0);
    const projConflict = runVaultCapture(makeCard({ idempotency_key: 'prop:t18-key#R1', project: 'proj-b' }), { vault });
    assert.equal(projConflict.exitCode, 1);
    assert.equal(projConflict.error_code, 'KEY_CONFLICT');

    // 5) Surrogate-pair & emoji title slug slicing (zero broken UTF-16 surrogates)
    const cSurr = runVaultCapture(
      makeCard({
        idempotency_key: 'prop:t18-surr#R1',
        title: `${'a'.repeat(39)}𠀀𠀁🚀🔥`,
        trigger_fact: '代理对标题切片测试事实。',
      }),
      { vault },
    );
    assert.equal(cSurr.exitCode, 0);
    const surrBase = path.basename(cSurr.path);
    assert.equal(
      /(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(surrBase),
      false,
      `Broken surrogate in filename: ${surrBase}`,
    );

    // 6) Duplicate card_id flagged malformed
    const dupCardPath = path.join(vault, '01-待聚合素材', 'R-20261223-zzdup.md');
    fs.copyFileSync(c1.path, dupCardPath);
    const stDup = runVaultStatus({ vault });
    assert.ok(stDup.malformed_cards.some((m) => m.reason === 'duplicate card_id'));
    fs.unlinkSync(dupCardPath);

    // 7) 02/ EACCES degrades capture safely to draft_not_persisted
    if (CAN_ENFORCE_CHMOD) {
      withChmod(path.join(vault, '02-已吸收归档'), 0o000, () => {
        const degraded = runVaultCapture(
          makeCard({ idempotency_key: 'prop:t18-eacces#R1', trigger_fact: '归档不可读降级事实。' }),
          { vault },
        );
        assert.equal(degraded.exitCode, 0);
        assert.equal(degraded.status, 'draft_not_persisted');
        assert.equal(degraded.reason, 'archived_dir_unreadable');
      });
    }

    // 8) 3-tier triage_summary bucketing
    const triVault = path.join(tmp, 'triage-vault');
    assert.equal(runVaultInit(triVault).exitCode, 0);
    const tScript = runVaultCapture(
      makeCard({
        idempotency_key: 'prop:tri-1#R1',
        category: '复发需转脚本或测试',
        trigger_fact: '需要转脚本的复发问题。',
      }),
      { vault: triVault },
    );
    const tCross1 = runVaultCapture(
      makeCard({
        idempotency_key: 'prop:tri-2#R1',
        target_layer: '项目规则',
        project: 'proj-1',
        trigger_fact: '跨项目升级问题一。',
      }),
      { vault: triVault },
    );
    assert.equal(
      runVaultCapture(
        makeCard({
          idempotency_key: 'prop:tri-3#R1',
          target_layer: '项目规则',
          project: 'proj-2',
          related_root: tCross1.card_id,
          trigger_fact: '跨项目升级问题二。',
        }),
        { vault: triVault },
      ).exitCode,
      0,
    );
    const tDefer = runVaultCapture(
      makeCard({
        idempotency_key: 'prop:tri-4#R1',
        target_layer: '跨技能协同',
        project: 'proj-solo',
        trigger_fact: '单项目暂缓观察问题。',
      }),
      { vault: triVault },
    );
    assert.equal(tScript.exitCode, 0);
    assert.equal(tDefer.exitCode, 0);
    const triSt = runVaultStatus({ vault: triVault });
    assert.equal(triSt.triage_summary.script_or_test_candidates.length, 1);
    assert.equal(triSt.triage_summary.cross_project_promotions.length, 1);
    assert.equal(triSt.triage_summary.single_project_deferrals.length, 1);

    // 9) close --dry-run (0 mutation), preflight atomicity (02/ collision & 0555), CARD_ALREADY_CLOSED, hashless RE-* conflict
    const closePayload = {
      decision: 'adopted',
      title: '结案测试',
      card_ids: [tScript.card_id],
      target_rules: 'doc-vibe-map',
      summary: '摘要',
      diff_or_note: '改动',
      verification: '通过',
      revisit_trigger: '无',
    };
    const dryClose = runVaultClose(closePayload, { vault: triVault, dryRun: true });
    assert.equal(dryClose.exitCode, 0);
    assert.equal(dryClose.status, 'dry_run_ready');
    assert.equal(dryClose.would_move.length, 1);
    assert.equal(fs.readdirSync(path.join(triVault, '03-规则演进记录')).length, 0);

    // 02/ collision -> MOVE_CONFLICT, 0 RE-* written, 0 cards moved
    const collideFile = path.join(triVault, '02-已吸收归档', path.basename(tScript.path));
    fs.writeFileSync(collideFile, '# existing collision\n', 'utf8');
    const colRes = runVaultClose(closePayload, { vault: triVault });
    assert.equal(colRes.exitCode, 1);
    assert.equal(colRes.error_code, 'MOVE_CONFLICT');
    assert.equal(fs.readdirSync(path.join(triVault, '03-规则演进记录')).length, 0);
    assert.equal(fs.existsSync(tScript.path), true);
    fs.unlinkSync(collideFile);

    // 02/ read-only 0555 -> VAULT_UNAVAILABLE, 0 RE-* written, 0 cards moved
    if (CAN_ENFORCE_CHMOD) {
      withChmod(path.join(triVault, '02-已吸收归档'), 0o555, () => {
        const roRes = runVaultClose(closePayload, { vault: triVault });
        assert.equal(roRes.exitCode, 1);
        assert.equal(roRes.error_code, 'VAULT_UNAVAILABLE');
        assert.equal(fs.readdirSync(path.join(triVault, '03-规则演进记录')).length, 0);
        assert.equal(fs.existsSync(tScript.path), true);
      });
    }

    // Real close adopted -> then CARD_ALREADY_CLOSED blocks rejected inversion
    assert.equal(runVaultClose(closePayload, { vault: triVault }).exitCode, 0);
    const invertRes = runVaultClose({ ...closePayload, decision: 'rejected', title: '反悔否决' }, { vault: triVault });
    assert.equal(invertRes.exitCode, 1);
    assert.equal(invertRes.error_code, 'CARD_ALREADY_CLOSED');

    // Hashless RE-* conflict detection
    writeFile(
      triVault,
      '03-规则演进记录/RE-20261223-nohash.md',
      [
        '---',
        '格式: "规则演进/1"',
        '编号: "RE-20261223-nohash"',
        `决策幂等键: "deferred|${tDefer.card_id}"`,
        '处置结果: "暂缓观察"',
        '处置结果代码: "deferred"',
        '归结卡片:',
        `  - "${tDefer.card_id}"`,
        '记录日期: "2026-12-23"',
        '目标规则范围: "跨技能协同"',
        '---',
        '# 原始无哈希标题',
      ].join('\n'),
    );
    const hashlessConf = runVaultClose(
      {
        ...closePayload,
        decision: 'deferred',
        title: '冲突的新标题',
        card_ids: [tDefer.card_id],
      },
      { vault: triVault },
    );
    assert.equal(hashlessConf.exitCode, 1);
    assert.equal(hashlessConf.error_code, 'DECISION_KEY_CONFLICT');

    // 10) Default status 0-read on rules vs explicit read-only status --audit-rules
    const ruleRoot = path.join(tmp, 'rule-root');
    const claudeMd = writeFile(
      ruleRoot,
      'CLAUDE.md',
      [
        '# CLAUDE Rules',
        'Dead ref [missing](./ghost-rule.md) and `/Users/alice/missing/file.md`.',
        ...Array.from({ length: 205 }, (_, i) => `- rule line ${i + 1}`),
      ].join('\n'),
    );
    const agentsMd = writeFile(ruleRoot, 'AGENTS.md', `# AGENTS\n${'x'.repeat(33000)}\n`);
    const credEnv = writeFile(ruleRoot, '.env', 'API_KEY=sk-neverread1234567890\n');
    const claudeBefore = fs.readFileSync(claudeMd);
    const agentsBefore = fs.readFileSync(agentsMd);

    // Default status does NOT touch rule files (returns no rule_audit)
    const stNoAudit = runVaultStatus({ vault: triVault });
    assert.equal(stNoAudit.rule_audit, undefined);

    const stAudit = runVaultStatus({
      vault: triVault,
      auditRules: true,
      ruleRoot,
      ruleFiles: [claudeMd, agentsMd, credEnv],
    });
    assert.equal(stAudit.exitCode, 0);
    assert.equal(stAudit.rule_audit.over_budget_count, 2);
    assert.ok(stAudit.rule_audit.dead_path_count >= 2);
    const claudeEntry = stAudit.rule_audit.audited_files.find((f) => f.path.endsWith('/CLAUDE.md'));
    assert.equal(claudeEntry.over_budget, true);
    assert.ok(claudeEntry.dead_path_refs.some((r) => r.startsWith('~/')));
    assert.equal(JSON.stringify(stAudit.rule_audit).includes('/Users/alice/'), false);
    assert.ok(stAudit.rule_audit.refused_files.some((r) => r.reason === 'credential_file_refused'));
    // Byte-identical (0 writes)
    assert.equal(Buffer.compare(fs.readFileSync(claudeMd), claudeBefore), 0);
    assert.equal(Buffer.compare(fs.readFileSync(agentsMd), agentsBefore), 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T19: Strict CLI Matrix & Isolated Read-Only Git Test (--no-optional-locks)
// ============================================================================
test('T19: strict CLI exits 64 on unknown/swallowed/prototype args (0 stray dirs) & read-only Git leaves .git/index intact', () => {
  const tmp = makeTmpDir('waa-nf-cli-git-');
  const emptyCwd = path.join(tmp, 'empty-cwd');
  fs.mkdirSync(emptyCwd, { recursive: true });
  try {
    // 1) --version on both tools
    const docVer = runCli(DOC_TOOL, ['--version']);
    assert.equal(docVer.status, 0);
    assert.equal(docVer.stdout.trim(), '5.1.0');
    const vaultVer = runCli(VAULT_TOOL, ['--version']);
    assert.equal(vaultVer.status, 0);
    assert.equal(vaultVer.stdout.trim(), '5.1.0');

    // 2) Unknown flags, flag-swallowing, prototype commands -> exit 64 & 0 stray dirs
    const badCliCases = [
      [DOC_TOOL, ['check', '--forcebind']],
      [DOC_TOOL, ['check', '--dryrun']],
      [DOC_TOOL, ['check', '--retired', '--json']],
      [DOC_TOOL, ['verify', '--proposal', '--after']],
      [DOC_TOOL, ['toString']],
      [DOC_TOOL, ['constructor']],
      [VAULT_TOOL, ['init', '--forcebind', path.join(tmp, 'v')]],
      [VAULT_TOOL, ['capture', '--dryrun']],
      [VAULT_TOOL, ['status', '--vault', '--json']],
      [VAULT_TOOL, ['toString']],
      [VAULT_TOOL, ['constructor']],
    ];
    for (const [tool, args] of badCliCases) {
      const res = runCli(tool, args, {}, { cwd: emptyCwd });
      assert.equal(res.status, 64, `Expected exit 64 for ${path.basename(tool)} ${args.join(' ')}, got ${res.status}`);
    }
    assert.deepEqual(fs.readdirSync(emptyCwd), [], 'CLI errors must create 0 stray files/dirs');

    // 3) Isolated git init with stat-dirty file proving --no-optional-locks never mutates .git/index
    const repo = path.join(tmp, 'git-repo');
    const appJs = writeFile(repo, 'src/app.js', 'export const v = 1;\n');
    writeFile(repo, 'README.md', '# Git Test Repo\nBody.\n');

    const gitEnv = {
      PATH: process.env.PATH,
      HOME: path.join(tmp, 'git-home'),
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    };
    fs.mkdirSync(gitEnv.HOME, { recursive: true });
    const gitRun = (args) => {
      const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: gitEnv });
      assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
      return r;
    };
    gitRun(['init', '-q']);
    gitRun(['config', 'user.email', 'test@example.com']);
    gitRun(['config', 'user.name', 'Test User']);
    gitRun(['add', 'README.md', 'src/app.js']);
    gitRun(['commit', '-q', '-m', 'init']);

    // Make src/app.js stat-dirty (mtime changed, identical content) and pin .git/index mtime 60s in the past
    const nowSec = Math.floor(Date.now() / 1000);
    const indexPath = path.join(repo, '.git', 'index');
    fs.utimesSync(appJs, nowSec + 10, nowSec + 10);
    fs.utimesSync(indexPath, nowSec - 60, nowSec - 60);
    const beforeIdx = fs.statSync(indexPath);

    for (const sub of ['inventory', 'check', 'sense']) {
      const r = runCli(DOC_TOOL, [sub, repo, '--json']);
      assert.equal(r.status, 0, `${sub} failed: ${r.stderr}`);
    }
    const afterIdx = fs.statSync(indexPath);
    assert.equal(afterIdx.ino, beforeIdx.ino, '.git/index inode must not change');
    assert.equal(afterIdx.mtimeMs, beforeIdx.mtimeMs, '.git/index mtime must not change');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T20: 8-Process Real Parallel Concurrency Stress Test (vault-tool.mjs)
// ============================================================================
test('T20: 8-process real parallel vault capture (same key / same fact) & close produce exact atomic outcomes', async () => {
  const tmp = makeTmpDir('waa-nf-concurrency-');
  const vaultA = path.join(tmp, 'vault-same-key');
  const vaultB = path.join(tmp, 'vault-same-fact');
  const vaultC = path.join(tmp, 'vault-close');
  try {
    assert.equal(runVaultInit(vaultA).exitCode, 0);
    assert.equal(runVaultInit(vaultB).exitCode, 0);
    assert.equal(runVaultInit(vaultC).exitCode, 0);

    const baseCard = {
      idempotency_key: 'prop:conc-key-01#R1',
      title: '并发同键测试卡',
      target_layer: 'doc-vibe-map',
      category: '复发需转脚本或测试',
      project: 'conc-proj',
      trigger_fact: '并发场景下同幂等键仅应落盘一张卡。',
      rule_gap: '缺少文件锁会导致重复写盘。',
      minimal_draft: '使用独占文件锁串行化同库写入。',
      falsifiable_case: '8 进程并发写入后 01/ 仅存 1 张卡。',
      scope_and_unknowns: '仅限本地同机并发。',
    };

    // 1) 8 parallel captures with identical idempotency_key -> 1 persisted + 7 exact_retry
    const sameKeyFile = writeFile(tmp, 'same-key.json', JSON.stringify(baseCard));
    const sameKeyRuns = await Promise.all(
      Array.from({ length: 8 }, () =>
        runCliAsync(VAULT_TOOL, ['capture', '--input', sameKeyFile, '--vault', vaultA, '--json']),
      ),
    );
    const sameKeyStatuses = sameKeyRuns.map((r) => {
      assert.equal(r.status, 0, `same-key child failed: ${r.stdout} ${r.stderr}`);
      return JSON.parse(r.stdout).status;
    });
    assert.equal(sameKeyStatuses.filter((s) => s === 'persisted').length, 1);
    assert.equal(sameKeyStatuses.filter((s) => s === 'exact_retry').length, 7);
    assert.equal(fs.readdirSync(path.join(vaultA, '01-待聚合素材')).filter((f) => f.endsWith('.md')).length, 1);

    // 2) 8 parallel captures with distinct keys & identical trigger_fact -> 1 persisted + 7 duplicate_fact_candidate
    const sameFactRuns = await Promise.all(
      Array.from({ length: 8 }, (_, idx) => {
        const f = writeFile(
          tmp,
          `same-fact-${idx}.json`,
          JSON.stringify({ ...baseCard, idempotency_key: `prop:conc-fact-${idx}#R1`, title: `并发同事实-${idx}` }),
        );
        return runCliAsync(VAULT_TOOL, ['capture', '--input', f, '--vault', vaultB, '--json']);
      }),
    );
    const sameFactStatuses = sameFactRuns.map((r) => JSON.parse(r.stdout).status);
    assert.equal(sameFactStatuses.filter((s) => s === 'persisted').length, 1);
    assert.equal(sameFactStatuses.filter((s) => s === 'duplicate_fact_candidate').length, 7);
    assert.equal(sameFactRuns.filter((r) => r.status === 0).length, 1);
    assert.equal(sameFactRuns.filter((r) => r.status === 2).length, 7);
    assert.equal(fs.readdirSync(path.join(vaultB, '01-待聚合素材')).filter((f) => f.endsWith('.md')).length, 1);

    // 3) 8 parallel closes on same card set -> 1 closed + 7 reused_and_closed, 1 RE-* file, 0 MOVE_CONFLICT
    const cA = runVaultCapture(
      { ...baseCard, idempotency_key: 'prop:conc-close-1#R1', trigger_fact: '待结案并发事实一。' },
      { vault: vaultC },
    );
    const cB = runVaultCapture(
      { ...baseCard, idempotency_key: 'prop:conc-close-2#R1', trigger_fact: '待结案并发事实二。' },
      { vault: vaultC },
    );
    assert.equal(cA.exitCode, 0);
    assert.equal(cB.exitCode, 0);
    const closeFile = writeFile(
      tmp,
      'close-conc.json',
      JSON.stringify({
        decision: 'adopted',
        title: '并发结案测试',
        card_ids: [cA.card_id, cB.card_id],
        target_rules: 'doc-vibe-map',
        summary: '已落地文件锁',
        diff_or_note: '引入 withFileLockSync',
        verification: '8 进程并发通过',
        revisit_trigger: '出现竞态时重审',
      }),
    );
    const closeRuns = await Promise.all(
      Array.from({ length: 8 }, () =>
        runCliAsync(VAULT_TOOL, ['close', '--input', closeFile, '--vault', vaultC, '--json']),
      ),
    );
    const closeParsed = closeRuns.map((r) => {
      assert.equal(r.status, 0, `close child failed: ${r.stdout} ${r.stderr}`);
      return JSON.parse(r.stdout);
    });
    assert.equal(closeParsed.filter((x) => x.status === 'closed').length, 1);
    assert.equal(closeParsed.filter((x) => x.status === 'reused_and_closed').length, 7);
    assert.equal(closeParsed.filter((x) => x.error_code === 'MOVE_CONFLICT').length, 0);
    assert.equal(fs.readdirSync(path.join(vaultC, '03-规则演进记录')).filter((f) => f.endsWith('.md')).length, 1);
    assert.equal(fs.readdirSync(path.join(vaultC, '01-待聚合素材')).filter((f) => f.endsWith('.md')).length, 0);
    assert.equal(fs.readdirSync(path.join(vaultC, '02-已吸收归档')).filter((f) => f.endsWith('.md')).length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T21: Post-Review Hardening Regressions (Findings #1-#7 from Adversarial Audit)
// ============================================================================
test('T21: blocks freeze .scratch symlink escapes, fixes verify --after drift/tree gates, literal-loss boundaries, audit-rules precision, redaction variants & CLI/git guards', () => {
  const tmp = makeTmpDir('waa-neat-t21-');
  try {
    // 1) Finding #1: freeze rejects symlinked .scratch -> .claude and .scratch -> outside dir
    const f1Proj = path.join(tmp, 'f1-proj');
    const claudeDir = path.join(tmp, '.claude');
    const outsideDir = path.join(tmp, 'outside-dir');
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    writeFile(f1Proj, 'a.md', '# A\nhello\n');
    fs.symlinkSync(claudeDir, path.join(f1Proj, '.scratch'));
    const frzClaude = runFreeze({
      targetDir: f1Proj,
      planData: { project: 'esc', items: [{ id: 'C1', summary: 's', targets: ['a.md'], evidences: ['口述依据'] }] },
    });
    assert.equal(frzClaude.exitCode, 1);
    assert.equal(frzClaude.result.error_code, 'PROTECTED_RULE_TARGET');
    assert.deepEqual(fs.readdirSync(claudeDir), []);

    const f1Proj2 = path.join(tmp, 'f1-proj2');
    writeFile(f1Proj2, 'a.md', '# A\nhello\n');
    fs.symlinkSync(outsideDir, path.join(f1Proj2, '.scratch'));
    const frzOut = runFreeze({
      targetDir: f1Proj2,
      out: path.join(f1Proj2, '.scratch', 'x.lock.json'),
      planData: { project: 'esc2', items: [{ id: 'C1', summary: 's', targets: ['a.md'], evidences: ['口述依据'] }] },
    });
    assert.equal(frzOut.exitCode, 1);
    assert.deepEqual(fs.readdirSync(outsideDir), []);

    // 2) Finding #3: obeying pre-write TARGET_DRIFTED skip passes --after; tree/cross-file check errors block view3
    const f3Ws = path.join(tmp, 'f3-ws');
    const f3A = writeFile(f3Ws, 'a.md', '# A\nold\n');
    const f3B = writeFile(f3Ws, 'b.md', '# B\nold\n');
    const f3H = writeFile(f3Ws, 'handoff.md', '# H\n## 待办\n- [ ] T1\n');
    const f3Lock = runFreeze({
      targetDir: f3Ws,
      planData: {
        project: 'f3',
        handoff: 'handoff.md',
        items: [
          { id: 'C1', summary: 'update a', targets: ['a.md'], evidences: ['口述依据'], handoff_todos: ['T1'] },
          { id: 'C2', summary: 'update b', targets: ['b.md'], evidences: ['口述依据'] },
        ],
      },
    });
    assert.equal(f3Lock.exitCode, 0);
    const [preA, preH] = runSnapshot([f3A, f3H]).result.files;
    // External drift hits b.md before write -> pre-write skips C2, executes C1
    writeFile(f3Ws, 'b.md', '# B\nexternally drifted\n');
    const preF3 = runVerify({ targetDir: f3Ws, lock: f3Lock.result.lock_path });
    assert.equal(preF3.exitCode, 0);
    assert.deepEqual(preF3.result.executable_items.map((x) => x.id), ['C1']);
    writeFile(f3Ws, 'a.md', '# A\nupdated\n');
    const [postA] = runSnapshot([f3A]).result.files;
    const afterF3Ok = runVerify({
      targetDir: f3Ws,
      lock: f3Lock.result.lock_path,
      after: true,
      expect: [`a.md@${preA.sha256_12}->${postA.sha256_12}`],
    });
    assert.equal(afterF3Ok.exitCode, 0);
    assert.equal(afterF3Ok.result.verdict, 'passed');
    assert.equal(afterF3Ok.result.views.view2_files.find((f) => f.path === 'b.md').role, 'untouched_skipped');

    // Cross-file broken anchor and tree-level MISSING_TRUNK MUST block view3_handoff_todos (never 'closed')
    writeFile(f3Ws, 'other.md', '# Other\nSee [bad](./a.md#nonexistent).\n');
    writeFile(f3Ws, 'handoff.md', '# H\n## 待办\n- [x] T1\n');
    const [postH] = runSnapshot([f3H]).result.files;
    const afterCrossFail = runVerify({
      targetDir: f3Ws,
      lock: f3Lock.result.lock_path,
      after: true,
      expect: [`a.md@${preA.sha256_12}->${postA.sha256_12}`, `handoff.md@${preH.sha256_12}->${postH.sha256_12}`],
    });
    assert.equal(afterCrossFail.exitCode, 1);
    assert.equal(afterCrossFail.result.views.view3_handoff_todos[0].status, 'blocked');

    writeFile(f3Ws, 'other.md', '# Other\n<!-- doc-vibe-map\nrole: branch\n-->\n上区\n---\n下区\n');
    const afterTreeFail = runVerify({
      targetDir: f3Ws,
      lock: f3Lock.result.lock_path,
      after: true,
      expect: [`a.md@${preA.sha256_12}->${postA.sha256_12}`, `handoff.md@${preH.sha256_12}->${postH.sha256_12}`],
    });
    assert.equal(afterTreeFail.exitCode, 1);
    assert.equal(afterTreeFail.result.views.view1_items.find((i) => i.id === 'C1').status, 'failed');
    assert.equal(afterTreeFail.result.views.view3_handoff_todos[0].status, 'blocked');

    // 3) Finding #4: --audit-rules ignores slash prose FPs, catches dead links after ```inline```, refuses non-.md symlink
    const f4Dir = path.join(tmp, 'f4-rules');
    const f4Rule = writeFile(
      f4Dir,
      'CLAUDE.md',
      [
        '# Rules',
        'States: `DONE/PARTIAL/FAILED`, `application/json`, `React/Next.js`, `规则素材卡/1`, `adopted/rejected`.',
        '```inline``` text on same line',
        'Real dead link: [missing](./truly-missing.md).',
      ].join('\n'),
    );
    const plainTxt = writeFile(f4Dir, 'plain-note.txt', 'not markdown\n');
    const aliasMd = path.join(f4Dir, 'alias.md');
    fs.symlinkSync(plainTxt, aliasMd);
    const f4Vault = path.join(tmp, 'f4-vault');
    runVaultInit(f4Vault);
    const f4St = runVaultStatus({ vault: f4Vault, auditRules: true, ruleFiles: [f4Rule, aliasMd] });
    assert.equal(f4St.rule_audit.audited_files.length, 1);
    assert.deepEqual(f4St.rule_audit.audited_files[0].dead_path_refs, ['./truly-missing.md']);
    assert.equal(f4St.rule_audit.refused_files.length, 1);
    assert.equal(f4St.rule_audit.refused_files[0].reason, 'non_markdown_file');

    // 4) Finding #5: UNDECLARED_LITERAL_LOSS catches ->ABSENT deletion & --flag vs --flag-other boundary; dup [C1] blocked
    const f5Ws = path.join(tmp, 'f5-ws');
    const f5A = writeFile(f5Ws, 'a.md', '# A\nRun `--flag` and `--flag-other`.\n');
    const f5Lock = runFreeze({
      targetDir: f5Ws,
      planData: { project: 'f5', items: [{ id: 'C1', summary: 'edit', targets: ['a.md'], evidences: ['口述依据'] }] },
    });
    const [f5Pre] = runSnapshot([f5A]).result.files;
    writeFile(f5Ws, 'a.md', '# A\nRun `--flag-other` only.\n');
    const [f5Post] = runSnapshot([f5A]).result.files;
    const f5SubLoss = runVerify({
      targetDir: f5Ws,
      lock: f5Lock.result.lock_path,
      after: true,
      expect: [`a.md@${f5Pre.sha256_12}->${f5Post.sha256_12}`],
    });
    assert.equal(f5SubLoss.exitCode, 1);
    assert.ok(f5SubLoss.result.views.view1_items[0].reasons.includes('UNDECLARED_LITERAL_LOSS'));
    fs.unlinkSync(f5A);
    const f5DelLoss = runVerify({
      targetDir: f5Ws,
      lock: f5Lock.result.lock_path,
      after: true,
      expect: [`a.md@${f5Pre.sha256_12}->ABSENT`],
    });
    assert.equal(f5DelLoss.exitCode, 1);
    assert.ok(f5DelLoss.result.views.view1_items[0].reasons.includes('UNDECLARED_LITERAL_LOSS'));

    const dupProp = writeFile(
      f5Ws,
      '过程文件/dup-prop.md',
      [
        '# 提案',
        '## 一、拟落盘结论与依据',
        '- [ ] **[C1]** 第一条未勾选',
        `  - 拟写目标：\`b.md@ABSENT\``,
        '  - 关键依据：口述依据',
        '  - 关联 Handoff 待办：T1',
        '- [x] **[C1]** 重复编号试图绕过',
        `  - 拟写目标：\`b.md@ABSENT\``,
        '  - 关键依据：口述依据',
        '  - 关联 Handoff 待办：T1',
      ].join('\n'),
    );
    const dupPre = runVerify({ targetDir: f5Ws, proposal: dupProp });
    assert.equal(dupPre.exitCode, 1);
    assert.ok(dupPre.result.skipped_items.every((s) => s.reasons.includes('DUPLICATE_ITEM_ID')));

    // 5) Finding #6: expanded checkRedaction catches camelCase/hyphen/short keys, DB URLs & /Volumes/*/Users/
    const extraLeaks = [
      'apiKey: "FAKE_TEST_TOKEN_1234567890"',
      'clientSecret: "FAKE_TEST_SECRET_1234567890"',
      'accessToken="FAKE_TEST_ACCESS_1234567890"',
      'api-key=FAKE_TEST_KEY_1234567890',
      'DB_PASS=FAKE_TEST_PASS_1234567890',
      'AUTH_KEY=FAKE_TEST_AUTH_1234567890',
      'postgres://admin:FAKE_PASS_12345@db.example.com:5432/prod',
      'redis://default:FAKE_PASS_12345@cache.example.com:6379',
      '/Volumes/Backup/Users/alice/work/doc.md',
    ];
    for (const sample of extraLeaks) {
      assert.equal(checkRedaction({ trigger_fact: sample }).ok, false, `Must redact: ${sample}`);
    }
    assert.equal(checkRedaction({ trigger_fact: 'maxTokens: 4096 and max_token=10000000' }).ok, true);

    // 6) Finding #7: CLI flag outside read blocked, check <repo>/.git blocked, snapshot EACCES error, vault missing --input exit 64
    const f7Ws = path.join(tmp, 'f7-ws');
    writeFile(tmp, 'outside-secret.mjs', 'const flags = "--only-outside-flag";\n');
    writeFile(f7Ws, 'doc.md', '# Doc\nRun `node ../outside-secret.mjs --only-outside-flag --missing-flag`.\n');
    writeFile(f7Ws, '.git/notes.md', '# Git internal\n');
    const f7Chk = runCheck({ targetDir: f7Ws });
    assert.equal(f7Chk.result.warnings.filter((w) => w.code === 'STALE_CLI_FLAG').length, 0);
    const f7Git = runCheck({ targetDir: path.join(f7Ws, '.git') });
    assert.equal(f7Git.exitCode, 1);
    assert.equal(f7Git.result.warnings[0].code, 'PROTECTED_RULE_TARGET');

    const missCap = runCli(VAULT_TOOL, ['capture', '--json']);
    assert.equal(missCap.status, 64);
    const missCls = runCli(VAULT_TOOL, ['close', '--json']);
    assert.equal(missCls.status, 64);

    if (CAN_ENFORCE_CHMOD) {
      const lockedParent = path.join(f7Ws, 'locked-parent');
      const hiddenFile = writeFile(lockedParent, 'x.md', '# x\n');
      withChmod(lockedParent, 0o000, () => {
        const snapLocked = runSnapshot([hiddenFile]).result.files[0];
        assert.equal(snapLocked.exists, null);
        assert.ok(Boolean(snapLocked.error));
      });
    }

    // 7) Findings #9-#12: macOS /tmp & symlinked-ws freeze --out, 3-card correction cluster, redaction non-FPs & lock dup IDs
    const tmpF9 = fs.mkdtempSync('/tmp/waa-nf-f9-');
    try {
      const realWsF9 = path.join(tmp, 'f9-real-ws');
      const f9Proj = path.join(realWsF9, 'proj');
      writeFile(f9Proj, 'a.md', '# A\ncontent\n');
      const symWsF9 = path.join(tmp, 'f9-sym-ws');
      fs.symlinkSync(realWsF9, symWsF9);
      const f9Plan = { project: 'f9', items: [{ id: 'C1', summary: 'edit a', targets: ['a.md'], evidences: ['口述依据'] }] };

      const outTmp1 = path.join(tmpF9, 'ok1.lock.json');
      const frzTmp1 = runFreeze({ targetDir: f9Proj, out: outTmp1, planData: f9Plan });
      assert.equal(frzTmp1.exitCode, 0, JSON.stringify(frzTmp1.result));
      assert.equal(fs.existsSync(outTmp1), true);

      const outTmp2 = path.join(tmp, 'f9-tmpdir', 'ok2.lock.json');
      const frzTmp2 = runFreeze({ targetDir: f9Proj, out: outTmp2, planData: f9Plan });
      assert.equal(frzTmp2.exitCode, 0, JSON.stringify(frzTmp2.result));
      assert.equal(fs.existsSync(outTmp2), true);

      const outSym3 = path.join(symWsF9, 'proj', '.scratch', 'ok3.lock.json');
      const frzSym3 = runFreeze({ targetDir: path.join(symWsF9, 'proj'), out: outSym3, planData: f9Plan });
      assert.equal(frzSym3.exitCode, 0, JSON.stringify(frzSym3.result));
      assert.equal(fs.existsSync(outSym3), true);

      const badSymOut = path.join(symWsF9, 'proj', 'outside-scratch.lock.json');
      const frzSymBad = runFreeze({ targetDir: path.join(symWsF9, 'proj'), out: badSymOut, planData: f9Plan });
      assert.equal(frzSymBad.exitCode, 1);
      assert.equal(frzSymBad.result.error_code, 'INVALID_OUT_PATH');

      const escLinkF9 = path.join(tmpF9, 'esc-claude');
      fs.symlinkSync(claudeDir, escLinkF9);
      const frzTmpEsc = runFreeze({ targetDir: f9Proj, out: path.join(escLinkF9, 'x.lock.json'), planData: f9Plan });
      assert.equal(frzTmpEsc.exitCode, 1);
      assert.deepEqual(fs.readdirSync(claudeDir), []);

      // Finding #12: hand-edited .lock.json with duplicate id: "C1" rejected with DUPLICATE_ITEM_ID
      const validLockObj = JSON.parse(fs.readFileSync(outSym3, 'utf8'));
      const dupLockObj = { ...validLockObj, items: [validLockObj.items[0], { ...validLockObj.items[0] }] };
      const dupLockPath = writeFile(f9Proj, '.scratch/dup-id.lock.json', `${JSON.stringify(dupLockObj, null, 2)}\n`);
      const dupLockVerify = runVerify({ targetDir: f9Proj, lock: dupLockPath });
      assert.equal(dupLockVerify.exitCode, 1);
      assert.equal(dupLockVerify.result.skipped_items.length, 2);
      assert.ok(dupLockVerify.result.skipped_items.every((s) => s.reasons.includes('DUPLICATE_ITEM_ID')));
    } finally {
      fs.rmSync(tmpF9, { recursive: true, force: true });
    }

    // Finding #10: 3-card cluster R1(proj-old) + R2(proj-old -> proj-new) + R3(proj-second) counts 2 projects
    const f10Vault = path.join(tmp, 'f10-vault');
    assert.equal(runVaultInit(f10Vault).exitCode, 0);
    const makeCard = (id, root, proj, corr, factHash) =>
      [
        '---',
        '格式: "规则素材卡/1"',
        `编号: "${id}"`,
        '记录日期: "2026-06-01"',
        `提交幂等键: "prop:f10#${id}"`,
        `完整性指纹: "sha256:${'a'.repeat(24)}"`,
        `现场事实指纹: "sha256:${factHash}"`,
        '目标对象: "doc-vibe-map"',
        '类型: "缺乏可执行标准"',
        `来源项目标识: "${proj}"`,
        `关联原事件编号: "${root}"`,
        `项目归属更正: "${corr}"`,
        '---',
        `# ${id} 标题`,
        '',
        '- **现场触发事实**：示例事实',
      ].join('\n');
    writeFile(f10Vault, '01-待聚合素材/R-20260601-001.md', makeCard('R-20260601-001', '无', 'proj-old', '无', '1'.repeat(24)));
    writeFile(
      f10Vault,
      '01-待聚合素材/R-20260601-002.md',
      makeCard('R-20260601-002', 'R-20260601-001', 'proj-new', 'proj-old → proj-new', '2'.repeat(24)),
    );
    const st2Cards = runVaultStatus({ vault: f10Vault });
    assert.equal(st2Cards.triage_summary.cross_project_promotions.length, 0);
    assert.equal(st2Cards.triage_summary.single_project_deferrals.length, 1);
    assert.deepEqual(st2Cards.triage_summary.single_project_deferrals[0].known_projects, ['proj-new']);

    writeFile(
      f10Vault,
      '01-待聚合素材/R-20260601-003.md',
      makeCard('R-20260601-003', 'R-20260601-001', 'proj-second', '无', '3'.repeat(24)),
    );
    const st3Cards = runVaultStatus({ vault: f10Vault });
    assert.equal(st3Cards.triage_summary.cross_project_promotions.length, 1);
    assert.equal(st3Cards.triage_summary.cross_project_promotions[0].distinct_known_projects, 2);
    assert.deepEqual(st3Cards.triage_summary.cross_project_promotions[0].known_projects, ['proj-new', 'proj-second']);
    assert.equal(st3Cards.groups_by_target_layer['doc-vibe-map'].distinct_known_projects, 2);

    // Finding #11: redaction allows full_pass/partial_pass/pass/pwd prose while blocking DB_PASS & adminPass
    const f11Safe = 'full_pass: verified_clean; partial_pass: scope_subset; pass: verified_all_tests; pwd: /workspace/demo';
    assert.equal(checkRedaction({ trigger_fact: f11Safe }).ok, true);
    const f11Cap = runVaultCapture(
      {
        idempotency_key: 'prop:f11-safe#R1',
        title: '非密钥状态词放行',
        target_layer: 'doc-vibe-map',
        category: '缺乏可执行标准',
        project: 'demo-proj',
        trigger_fact: f11Safe,
        rule_gap: '验证 full_pass/pwd 不误报。',
        minimal_draft: '仅对含凭据前缀的 PASS/PWD 拦截。',
        falsifiable_case: '状态词放行且 DB_PASS 拦截。',
        scope_and_unknowns: '仅限脱敏检查。',
      },
      { vault: f10Vault },
    );
    assert.equal(f11Cap.exitCode, 0, JSON.stringify(f11Cap));
    assert.equal(checkRedaction({ trigger_fact: 'DB_PASS=FAKE_TEST_PASS_1234567890' }).ok, false);
    assert.equal(checkRedaction({ trigger_fact: 'adminPass: "FAKE_TEST_PASS_1234567890"' }).ok, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T22: v5.0.1 Agy live-run hardening
// ============================================================================
test('T22: v5.0.1 Agy live-run hardening', () => {
  const tmp = makeTmpDir('waa-neat-t22-');
  const withChmodMany = (targets, mode, fn) => {
    if (!CAN_ENFORCE_CHMOD) {
      return fn();
    }
    const saved = targets.map((p) => ({ p, origMode: fs.statSync(p).mode & 0o777 }));
    for (const { p } of saved) {
      fs.chmodSync(p, mode);
    }
    try {
      return fn();
    } finally {
      for (let i = saved.length - 1; i >= 0; i--) {
        try {
          fs.chmodSync(saved[i].p, saved[i].origMode || 0o755);
        } catch {
          // ignore cleanup error
        }
      }
    }
  };

  try {
    // ------------------------------------------------------------------
    // Gap 1: freeze --plan strict schema validation & CLI --help parity
    // ------------------------------------------------------------------
    const helpRes = runCli(DOC_TOOL, ['--help']);
    assert.equal(helpRes.status, 0, helpRes.stderr);
    for (const key of ['--plan', 'evidences', 'targets', 'handoff_todos', 'approved_removals']) {
      assert.ok(helpRes.stdout.includes(key), `doc-tool.mjs --help must document ${key}`);
    }

    const g1Ws = path.join(tmp, 'gap1-ws');
    writeFile(g1Ws, 'a.md', '# A\ncontent\n');
    writeFile(g1Ws, 'handoff.md', '# Handoff\n## 待办\n- [ ] T1\n');

    const invalidPlans = [
      ['singular evidence', { project: 'g1', items: [{ id: 'C1', title: 't', targets: ['a.md'], evidence: ['口述依据'] }] }],
      ['string evidences', { project: 'g1', items: [{ id: 'C1', title: 't', targets: ['a.md'], evidences: '口述依据' }] }],
      ['empty evidences', { project: 'g1', items: [{ id: 'C1', title: 't', targets: ['a.md'], evidences: [] }] }],
      ['unknown top-level key', { project: 'g1', extra: 1, items: [{ id: 'C1', title: 't', targets: ['a.md'], evidences: ['口述依据'] }] }],
      ['unknown item key', { project: 'g1', items: [{ id: 'C1', title: 't', targets: ['a.md'], evidences: ['口述依据'], conclusion: 'x' }] }],
      ['invalid temporality', { project: 'g1', items: [{ id: 'C1', title: 't', temporality: '随便', targets: ['a.md'], evidences: ['口述依据'] }] }],
      ['non-array handoff_todos', { project: 'g1', items: [{ id: 'C1', title: 't', targets: ['a.md'], evidences: ['口述依据'], handoff_todos: 'T1' }] }],
      ['invalid handoff', { project: 'g1', handoff: 123, items: [{ id: 'C1', title: 't', targets: ['a.md'], evidences: ['口述依据'] }] }],
    ];
    for (const [label, planData] of invalidPlans) {
      const res = runFreeze({ targetDir: g1Ws, planData });
      assert.equal(res.exitCode, 1, `Expected exitCode 1 for ${label}`);
      assert.equal(res.result.error_code, 'INVALID_PLAN', `Expected INVALID_PLAN for ${label}, got ${JSON.stringify(res.result)}`);
    }

    const validPlanOk = runFreeze({
      targetDir: g1Ws,
      planData: {
        project: 'g1-ok',
        handoff: 'handoff.md',
        items: [
          {
            id: 'C1',
            title: 'valid strict schema plan',
            temporality: '现状核实',
            targets: ['a.md'],
            evidences: ['口述依据'],
            handoff_todos: ['T1'],
            approved_removals: [],
          },
        ],
      },
    });
    assert.equal(validPlanOk.exitCode, 0, JSON.stringify(validPlanOk.result));
    assert.equal(fs.existsSync(validPlanOk.result.lock_path), true);

    const validHistDry = runFreeze({
      targetDir: g1Ws,
      dryRun: true,
      planData: {
        project: 'g1-hist',
        items: [
          {
            id: 'C1',
            title: 'valid historical snapshot',
            temporality: '固定历史快照',
            targets: ['a.md'],
            evidences: ['口述依据'],
          },
        ],
      },
    });
    assert.equal(validHistDry.exitCode, 0, JSON.stringify(validHistDry.result));

    // ------------------------------------------------------------------
    // Gap 2A: Target containment & external --code-repo evidence + handoff delta_lines
    // ------------------------------------------------------------------
    const g2Root = path.join(tmp, 'gap2-containment');
    const g2Ws = path.join(g2Root, 'ws');
    const g2CodeRepo = path.join(g2Root, 'code-repo');
    const outsideMd = writeFile(g2Root, 'outside.md', '# Outside\nsecret outside file\n');
    const g2InDoc = writeFile(g2Ws, 'docs/in.md', '# In\nRun `node scripts/demo.mjs --flag` and keep `KEEP_ME`.\n');
    const g2Handoff = writeFile(g2Ws, 'handoff.md', '# Handoff\n## 待办\n- [ ] T1\n');
    const g2ExtEv = writeFile(g2CodeRepo, 'src/truth.js', 'export const truth = 1;\n');
    const g2SymOut = path.join(g2Ws, 'docs', 'sym-out.md');
    fs.symlinkSync('../../outside.md', g2SymOut);

    const [outSnap, inSnap, hSnap] = runSnapshot([outsideMd, g2InDoc, g2Handoff]).result.files;
    assert.equal(outSnap.readable, true);
    assert.equal(fs.existsSync(g2ExtEv), true);

    for (const escTarget of ['../outside.md', 'docs/sym-out.md']) {
      const frzEsc = runFreeze({
        targetDir: g2Ws,
        planData: {
          project: 'g2-esc',
          items: [{ id: 'C1', title: 'escape target', targets: [escTarget], evidences: ['口述依据'] }],
        },
      });
      assert.equal(frzEsc.exitCode, 1, `runFreeze must reject ${escTarget}`);
      assert.equal(frzEsc.result.error_code, 'INVALID_PLAN', `Expected INVALID_PLAN for ${escTarget}`);

      const preDirect = runVerify({ targetDir: g2Ws, expect: [`${escTarget}@${outSnap.sha256_12}`] });
      assert.equal(preDirect.exitCode, 1, `pre-write runVerify direct must reject ${escTarget}`);
      assert.equal(preDirect.result.expect_checks[0].out_of_bounds, true);

      const afterDirect = runVerify({
        targetDir: g2Ws,
        after: true,
        expect: [`${escTarget}@${outSnap.sha256_12}->${outSnap.sha256_12}`],
      });
      assert.equal(afterDirect.exitCode, 1, `runVerify --after direct must reject ${escTarget}`);
      assert.equal(afterDirect.result.expect_checks[0].out_of_bounds, true);
    }

    const escProp = writeFile(
      g2Ws,
      '过程文件/esc-proposal.md',
      [
        '# 越界目标提案',
        '## 一、拟落盘结论与依据',
        '- [x] **[C1]** 相对路径越界',
        `  - 拟写目标：\`../outside.md@${outSnap.sha256_12}\``,
        '  - 关键依据：口述依据',
        '- [x] **[C2]** 树内软链越界',
        `  - 拟写目标：\`docs/sym-out.md@${outSnap.sha256_12}\``,
        '  - 关键依据：口述依据',
        '## 二、目标文档改动清单',
        '- [x] `../outside.md` (来自 [C1])',
        '- [x] `docs/sym-out.md` (来自 [C2])',
      ].join('\n'),
    );
    const escPropPre = runVerify({ targetDir: g2Ws, proposal: escProp });
    assert.equal(escPropPre.exitCode, 1);
    assert.equal(escPropPre.result.executable_items.length, 0);
    assert.equal(escPropPre.result.skipped_items.length, 2);

    const escPropAfter = runVerify({
      targetDir: g2Ws,
      proposal: escProp,
      after: true,
      expect: [
        `../outside.md@${outSnap.sha256_12}->${outSnap.sha256_12}`,
        `docs/sym-out.md@${outSnap.sha256_12}->${outSnap.sha256_12}`,
      ],
    });
    assert.equal(escPropAfter.exitCode, 1);

    // Positive control: external --code-repo evidence passes freeze, pre-write & --after + handoff_snapshot delta_lines
    const extFreeze = runFreeze({
      targetDir: g2Ws,
      codeRepo: g2CodeRepo,
      planData: {
        project: 'g2-ext-ok',
        handoff: 'handoff.md',
        items: [
          {
            id: 'C1',
            title: 'valid target with external code-repo evidence',
            targets: ['docs/in.md'],
            evidences: ['src/truth.js'],
            handoff_todos: ['T1'],
          },
        ],
      },
    });
    assert.equal(extFreeze.exitCode, 0, JSON.stringify(extFreeze.result));
    assert.equal(extFreeze.result.lock.handoff_snapshot.pre_lines, hSnap.lines);
    assert.equal(extFreeze.result.lock.handoff_snapshot.pre_bytes, hSnap.bytes);
    assert.equal(typeof extFreeze.result.lock.handoff_snapshot.snapshot_seal, 'string');

    const extPre = runVerify({ targetDir: g2Ws, codeRepo: g2CodeRepo, lock: extFreeze.result.lock_path });
    assert.equal(extPre.exitCode, 0, JSON.stringify(extPre.result));
    assert.deepEqual(extPre.result.executable_items.map((x) => x.id), ['C1']);

    writeFile(g2Ws, 'docs/in.md', '# In\nRun `node scripts/demo.mjs --flag` and keep `KEEP_ME`.\nAdded note.\n');
    writeFile(g2Ws, 'handoff.md', '# Handoff\n## 待办\n- [x] T1\n- 已核销记录行一\n- 已核销记录行二\n');
    const [postInSnap, postHSnap] = runSnapshot([g2InDoc, g2Handoff]).result.files;

    // Omit :pre_lines:pre_bytes from --expect to prove lock.handoff_snapshot auto-computes delta_lines/delta_bytes
    const extAfter = runVerify({
      targetDir: g2Ws,
      codeRepo: g2CodeRepo,
      lock: extFreeze.result.lock_path,
      after: true,
      expect: [
        `docs/in.md@${inSnap.sha256_12}->${postInSnap.sha256_12}`,
        `handoff.md@${hSnap.sha256_12}->${postHSnap.sha256_12}`,
      ],
    });
    assert.equal(extAfter.exitCode, 0, JSON.stringify(extAfter.result));
    assert.equal(extAfter.result.verdict, 'passed');
    const hDelta = extAfter.result.deltas.find((d) => d.path === 'handoff.md');
    const hView2 = extAfter.result.views.view2_files.find((f) => f.path === 'handoff.md');
    assert.equal(Number.isInteger(hDelta.delta_lines), true);
    assert.equal(Number.isInteger(hDelta.delta_bytes), true);
    assert.equal(hDelta.delta_lines, postHSnap.lines - hSnap.lines);
    assert.equal(hDelta.delta_bytes, postHSnap.bytes - hSnap.bytes);
    assert.equal(hDelta.delta_lines, 2);
    assert.equal(hView2.delta_lines, postHSnap.lines - hSnap.lines);
    assert.equal(hView2.delta_bytes, postHSnap.bytes - hSnap.bytes);
    assert.equal(extAfter.result.views.view3_handoff_todos.find((t) => t.todo === 'T1').status, 'closed');

    // ------------------------------------------------------------------
    // Gap 2B: Tampered .lock.json & mismatched .md --proposal pre_sha
    // ------------------------------------------------------------------
    const g2TamperWs = path.join(tmp, 'gap2-tamper');
    const tDocA = writeFile(g2TamperWs, 'a.md', '# A\nKeep `scripts/keep-me.mjs` active.\n');
    const tHandoff = writeFile(g2TamperWs, 'handoff.md', '# Handoff\n## 待办\n- [ ] T1\n');
    const tFreeze = runFreeze({
      targetDir: g2TamperWs,
      planData: {
        project: 'g2-tamper',
        handoff: 'handoff.md',
        items: [{ id: 'C1', title: 'edit a', targets: ['a.md'], evidences: ['口述依据'], handoff_todos: ['T1'] }],
      },
    });
    assert.equal(tFreeze.exitCode, 0);
    const origLock = JSON.parse(fs.readFileSync(tFreeze.result.lock_path, 'utf8'));
    assert.ok(origLock.items[0].targets[0].pre_literals.includes('scripts/keep-me.mjs'));
    assert.ok(origLock.items[0].targets[0].snapshot_seal.length >= 16);
    const tPreSha = origLock.items[0].targets[0].pre_sha;

    const writeTamperedLock = (name, mutator) => {
      const cloned = JSON.parse(JSON.stringify(origLock));
      mutator(cloned);
      return writeFile(g2TamperWs, `.scratch/${name}.lock.json`, `${JSON.stringify(cloned, null, 2)}\n`);
    };

    const emptyLitLock = writeTamperedLock('empty-lit', (l) => {
      l.items[0].targets[0].pre_literals = [];
    });
    const strippedSealLock = writeTamperedLock('no-seal', (l) => {
      delete l.items[0].targets[0].snapshot_seal;
    });
    const strippedHandoffSealLock = writeTamperedLock('no-handoff-seal', (l) => {
      delete l.handoff_snapshot.snapshot_seal;
    });
    const typeCorruptLock = writeTamperedLock('type-corrupt', (l) => {
      l.items[0].targets[0].pre_literals = [123];
    });
    const emptyPreShaLock = writeTamperedLock('empty-presha', (l) => {
      l.items[0].targets[0].pre_sha = '';
    });
    const mutatedPreShaLock = writeTamperedLock('mutated-presha', (l) => {
      l.items[0].targets[0].pre_sha = '000000000000';
    });

    // Pre-write tamper checks before modifying a.md
    for (const [label, lPath] of [
      ['pre-write emptied pre_literals', emptyLitLock],
      ['pre-write stripped target snapshot_seal', strippedSealLock],
      ['pre-write stripped handoff snapshot_seal', strippedHandoffSealLock],
      ['pre-write empty pre_sha', emptyPreShaLock],
      ['pre-write mutated pre_sha', mutatedPreShaLock],
    ]) {
      const r = runVerify({ targetDir: g2TamperWs, lock: lPath });
      assert.equal(r.exitCode, 1, `${label} must fail`);
      assert.equal(r.result.error_code, 'INPUT_INVALID', `${label} must return INPUT_INVALID`);
    }

    // Drop the hard literal on disk: original lock catches UNDECLARED_LITERAL_LOSS, tampered locks all fail INPUT_INVALID
    writeFile(g2TamperWs, 'a.md', '# A\nLiteral dropped without approval.\n');
    const [tPostLostSnap] = runSnapshot([tDocA]).result.files;
    const legitLoss = runVerify({
      targetDir: g2TamperWs,
      lock: tFreeze.result.lock_path,
      after: true,
      expect: [`a.md@${tPreSha}->${tPostLostSnap.sha256_12}`],
    });
    assert.equal(legitLoss.exitCode, 1);
    assert.ok(legitLoss.result.views.view1_items[0].reasons.includes('UNDECLARED_LITERAL_LOSS'));

    for (const [label, lPath] of [
      ['--after emptied pre_literals', emptyLitLock],
      ['--after stripped target snapshot_seal', strippedSealLock],
      ['--after stripped handoff snapshot_seal', strippedHandoffSealLock],
      ['--after empty pre_sha', emptyPreShaLock],
      ['--after mutated pre_sha', mutatedPreShaLock],
    ]) {
      const r = runVerify({
        targetDir: g2TamperWs,
        lock: lPath,
        after: true,
        expect: [`a.md@${tPreSha}->${tPostLostSnap.sha256_12}`],
      });
      assert.equal(r.exitCode, 1, `${label} must fail`);
      assert.equal(r.result.error_code, 'INPUT_INVALID', `${label} must return INPUT_INVALID`);
    }

    // Real CLI subprocess proof for type-corrupted pre_literals: [123] (valid JSON, zero TypeError stack trace)
    const cliCorrupt = runCli(DOC_TOOL, [
      'verify',
      g2TamperWs,
      '--lock',
      typeCorruptLock,
      '--expect',
      `a.md@${tPreSha}->${tPostLostSnap.sha256_12}`,
      '--after',
      '--json',
    ]);
    assert.equal(cliCorrupt.status, 1);
    const cliCorruptJson = JSON.parse(cliCorrupt.stdout);
    assert.equal(cliCorruptJson.error_code, 'INPUT_INVALID');
    const combinedCliOut = `${cliCorrupt.stdout}\n${cliCorrupt.stderr}`;
    assert.equal(combinedCliOut.includes('TypeError'), false, `Unexpected TypeError in CLI output: ${combinedCliOut}`);
    assert.equal(/\n\s+at\s+/.test(combinedCliOut), false, `Unexpected stack trace in CLI output: ${combinedCliOut}`);

    // Mismatched pre_sha in a .md --proposal (both item target and Handoff 快照) rejected in runVerify --after
    const mdPropWs = path.join(tmp, 'gap2-md-prop');
    const mpA = writeFile(mdPropWs, 'a.md', '# A\ninitial\n');
    const mpH = writeFile(mdPropWs, 'handoff.md', '# Handoff\n## 待办\n- [ ] T1\n');
    const [mpPreA, mpPreH] = runSnapshot([mpA, mpH]).result.files;

    const buildMdProp = (name, itemPreSha, handoffPreSha) =>
      writeFile(
        mdPropWs,
        `过程文件/${name}.md`,
        [
          '# 活文档对齐提案',
          `> **Handoff 快照**：\`handoff.md@${handoffPreSha}\``,
          '## 一、拟落盘结论与依据',
          '- [x] **[C1]** 更新 A',
          `  - 拟写目标：\`a.md@${itemPreSha}\``,
          '  - 关键依据：口述依据',
          '  - 关联 Handoff 待办：T1',
          '## 二、目标文档改动清单',
          '- [x] `a.md`：更新 (来自 [C1])',
        ].join('\n'),
      );

    const validMdProp = buildMdProp('valid-prop', mpPreA.sha256_12, mpPreH.sha256_12);
    const badTargetMdProp = buildMdProp('bad-target-prop', 'deadbeef1234', mpPreH.sha256_12);
    const badHandoffMdProp = buildMdProp('bad-handoff-prop', mpPreA.sha256_12, 'deadbeef1234');

    writeFile(mdPropWs, 'a.md', '# A\nupdated\n');
    writeFile(mdPropWs, 'handoff.md', '# Handoff\n## 待办\n- [x] T1\n');
    const [mpPostA, mpPostH] = runSnapshot([mpA, mpH]).result.files;
    const mpExpect = [
      `a.md@${mpPreA.sha256_12}->${mpPostA.sha256_12}`,
      `handoff.md@${mpPreH.sha256_12}->${mpPostH.sha256_12}`,
    ];

    const mpOk = runVerify({ targetDir: mdPropWs, proposal: validMdProp, after: true, expect: mpExpect });
    assert.equal(mpOk.exitCode, 0, JSON.stringify(mpOk.result));

    const mpBadTarget = runVerify({ targetDir: mdPropWs, proposal: badTargetMdProp, after: true, expect: mpExpect });
    assert.equal(mpBadTarget.exitCode, 1);
    assert.ok(mpBadTarget.result.views.view1_items[0].reasons.includes('TARGET_MISMATCH'));

    const mpBadHandoff = runVerify({ targetDir: mdPropWs, proposal: badHandoffMdProp, after: true, expect: mpExpect });
    assert.equal(mpBadHandoff.exitCode, 1);
    assert.equal(mpBadHandoff.result.error_code, 'HANDOFF_DRIFTED');
    assert.equal(mpBadHandoff.result.views.view3_handoff_todos[0].status, 'blocked');
    assert.equal(fs.existsSync(tHandoff), true);

    // ------------------------------------------------------------------
    // Gap 3: Antigravity _agents/, _agent/, hooks.json, plugin.json,
    //        mcp_config.json, .mcp.json & APFS mixed-case GEMINI_CLI_HOME
    // ------------------------------------------------------------------
    const g3Ws = path.join(tmp, 'gap3-ws');
    const g3Clean = writeFile(g3Ws, 'README.md', '# Clean Doc\nSafe.\n');
    const g3ProtRelPaths = [
      '_agents/rules/r.md',
      '_agent/skills/s/SKILL.md',
      'hooks.json',
      'plugin.json',
      'mcp_config.json',
      '.mcp.json',
    ];
    const g3ProtAbsPaths = g3ProtRelPaths.map((rel) => writeFile(g3Ws, rel, '{"secret":"never-read"}\n'));
    const [rMdAbs, sMdAbs, hooksAbs, pluginAbs, mcpCfgAbs, dotMcpAbs] = g3ProtAbsPaths;
    const g3Vault = path.join(tmp, 'gap3-vault');
    assert.equal(runVaultInit(g3Vault).exitCode, 0);

    // Falsifiable chmod 0o000 zero-read proof across inventory, check, snapshot, freeze & vault-tool --audit-rules
    withChmodMany(g3ProtAbsPaths, 0o000, () => {
      const inv = runInventory({ targetDir: g3Ws });
      assert.equal(inv.exitCode, 0);
      assert.deepEqual(inv.result.docs.map((d) => d.path), ['README.md']);
      assert.equal(inv.result.excluded_rule_count, 6);

      const chk = checkAndTrack({ targetDir: g3Ws });
      assert.equal(chk.exitCode, 0);
      assert.equal(chk.result.verdict, 'full_pass');
      assert.equal(chk.result.scanned_doc_count, 1);
      assert.equal(chk.result.excluded_rule_count, 6);

      const snap = runSnapshot([...g3ProtAbsPaths, g3Clean]);
      const byInput = Object.fromEntries(snap.result.files.map((f) => [f.input, f]));
      for (const p of g3ProtAbsPaths) {
        assert.equal(byInput[p].protected_rule_refused, true, `snapshot must refuse ${p}`);
        assert.equal(byInput[p].readable, false, `snapshot must not read ${p}`);
        assert.equal(byInput[p].sha256_12, null, `snapshot must emit null sha for ${p}`);
        assert.equal(byInput[p].error, undefined, `snapshot must never attempt readFileSync on ${p}`);
      }
      assert.equal(byInput[g3Clean].protected_rule_refused, false);
      assert.equal(byInput[g3Clean].readable, true);

      for (const rel of g3ProtRelPaths) {
        const frzTarget = runFreeze({
          targetDir: g3Ws,
          planData: {
            project: 'g3-t',
            items: [{ id: 'C1', title: 'prot target', targets: [rel], evidences: ['口述依据'] }],
          },
        });
        assert.equal(frzTarget.exitCode, 1, `freeze target must refuse ${rel}`);
        assert.equal(frzTarget.result.error_code, 'PROTECTED_RULE_TARGET');

        const frzEv = runFreeze({
          targetDir: g3Ws,
          planData: {
            project: 'g3-e',
            items: [{ id: 'C1', title: 'prot ev', targets: ['README.md'], evidences: [rel] }],
          },
        });
        assert.equal(frzEv.exitCode, 1, `freeze evidence must refuse ${rel}`);
        assert.equal(frzEv.result.error_code, 'PROTECTED_RULE_TARGET');
      }

      const auditSt = runVaultStatus({
        vault: g3Vault,
        auditRules: true,
        ruleFiles: [mcpCfgAbs, dotMcpAbs, hooksAbs, pluginAbs],
      });
      assert.equal(auditSt.exitCode, 0);
      assert.equal(auditSt.rule_audit.audited_files.length, 0);
      const refMap = Object.fromEntries(auditSt.rule_audit.refused_files.map((r) => [path.basename(r.path), r.reason]));
      assert.equal(refMap['mcp_config.json'], 'credential_file_refused');
      assert.equal(refMap['.mcp.json'], 'credential_file_refused');
      assert.equal(refMap['hooks.json'], 'non_markdown_file');
      assert.equal(refMap['plugin.json'], 'non_markdown_file');

      const auditCli = runCli(VAULT_TOOL, [
        'status',
        '--vault',
        g3Vault,
        '--audit-rules',
        '--rule-file',
        mcpCfgAbs,
        '--rule-file',
        dotMcpAbs,
        '--json',
      ]);
      assert.equal(auditCli.status, 0);
      const auditCliJson = JSON.parse(auditCli.stdout);
      const cliRefMap = Object.fromEntries(
        auditCliJson.rule_audit.refused_files.map((r) => [path.basename(r.path), r.reason]),
      );
      assert.equal(cliRefMap['mcp_config.json'], 'credential_file_refused');
      assert.equal(cliRefMap['.mcp.json'], 'credential_file_refused');
      assert.equal(fs.existsSync(rMdAbs) && fs.existsSync(sMdAbs), true);
    });

    // Also verify chmod 0o000 on _agents and _agent directories directly (zero readdir/stat)
    withChmodMany([path.join(g3Ws, '_agents'), path.join(g3Ws, '_agent')], 0o000, () => {
      const dirChk = checkAndTrack({ targetDir: g3Ws });
      assert.equal(dirChk.exitCode, 0);
      assert.equal(dirChk.result.verdict, 'full_pass');
      assert.equal(dirChk.result.scanned_doc_count, 1);
      assert.equal(dirChk.result.excluded_rule_count, 6);

      for (const dirRel of ['_agents', '_agent']) {
        const blk = checkAndTrack({ targetDir: path.join(g3Ws, dirRel) });
        assert.equal(blk.exitCode, 1);
        assert.equal(blk.result.verdict, 'blocked');
        assert.equal(blk.result.warnings[0].code, 'PROTECTED_RULE_TARGET');

        const blkScope = checkAndTrack({ targetDir: g3Ws, scope: dirRel });
        assert.equal(blkScope.exitCode, 1);
        assert.equal(blkScope.result.warnings[0].code, 'PROTECTED_RULE_TARGET');
      }
    });

    // APFS mixed-case GEMINI_CLI_HOME (MyGeminiCli vs mygeminicli) blocked by doc-tool check & vault-tool init
    const myGeminiCli = path.join(tmp, 'MyGeminiCli');
    writeFile(myGeminiCli, 'rules.md', '# Gemini CLI Rules\n');
    const myGeminiCliLower = path.join(tmp, 'mygeminicli');

    const docGeminiBlk = runCli(
      DOC_TOOL,
      ['check', myGeminiCliLower, '--json'],
      { GEMINI_CLI_HOME: myGeminiCli },
    );
    assert.equal(docGeminiBlk.status, 1, docGeminiBlk.stdout + docGeminiBlk.stderr);
    const docGeminiJson = JSON.parse(docGeminiBlk.stdout);
    assert.equal(docGeminiJson.verdict, 'blocked');
    assert.equal(docGeminiJson.warnings[0].code, 'PROTECTED_RULE_TARGET');

    const vaultGeminiBlk = runCli(
      VAULT_TOOL,
      ['init', myGeminiCliLower, '--json'],
      { GEMINI_CLI_HOME: myGeminiCli },
    );
    assert.equal(vaultGeminiBlk.status, 1, vaultGeminiBlk.stdout + vaultGeminiBlk.stderr);
    assert.equal(JSON.parse(vaultGeminiBlk.stdout).error_code, 'PROTECTED_PATH');

    // Positive control: whitespace GEMINI_CLI_HOME does not lock out normal workspace
    const safeWs = path.join(tmp, 'safe-gemini-ws');
    writeFile(safeWs, 'doc.md', '# Safe\nOK.\n');
    const wsGeminiOk = runCli(
      DOC_TOOL,
      ['check', safeWs, '--json'],
      { GEMINI_CLI_HOME: '   ' },
      { cwd: safeWs },
    );
    assert.equal(wsGeminiOk.status, 0, wsGeminiOk.stdout + wsGeminiOk.stderr);
    assert.equal(JSON.parse(wsGeminiOk.stdout).verdict, 'full_pass');

    // 4) Verifier r1 regressions (Findings 1-3):
    //    (a) Item-level item_seal blocks approved_removals/evidences/temporality/id/handoff_snapshot nullification + empty git sha
    //    (b) Single-SHA --expect path@post works on modified doc & handoff (both --lock & --proposal) and still blocks unauthorized handoff write
    //    (c) Nested/scalar bad plan inputs return INVALID_PLAN (never ENTRY_UNREADABLE or exit 0)
    const r1Ws = path.join(tmp, 'r1-ws');
    const r1Doc = writeFile(r1Ws, 'a.md', '# A\nKeep `KEEP_TOKEN` here.\n');
    const r1Handoff = writeFile(r1Ws, 'handoff.md', '# Handoff\n## 待办\n- [ ] T1\n');
    const r1Ev = writeFile(r1Ws, 'ev.txt', 'v1\n');
    const badNestedPlans = [
      { project: 'p', items: [{ id: 'C1', title: 't', targets: ['a.md'], evidences: [''] }] },
      { project: 'p', items: [{ id: 'C1', title: 't', targets: ['a.md'], evidences: [123] }] },
      { project: 'p', items: [{ id: 'C1', title: 't', targets: [{ path: 123 }], evidences: ['口述依据'] }] },
      { project: { a: 1 }, items: [{ id: 'C1', title: 't', targets: ['a.md'], evidences: ['口述依据'] }] },
      { project: 'p', items: [{ id: { b: 2 }, title: 't', targets: ['a.md'], evidences: ['口述依据'] }] },
      { project: 'p', items: [{ id: 'C1', title: 999, targets: ['a.md'], evidences: ['口述依据'] }] },
      { project: 'p', handoff: { path: 'handoff.md', extra: 1 }, items: [{ id: 'C1', title: 't', targets: ['a.md'], evidences: ['口述依据'] }] },
    ];
    for (const bp of badNestedPlans) {
      const r = runFreeze({ targetDir: r1Ws, planData: bp, dryRun: true });
      assert.equal(r.exitCode, 1, `Expected INVALID_PLAN for ${JSON.stringify(bp)}`);
      assert.equal(r.result.error_code, 'INVALID_PLAN', `Expected INVALID_PLAN, got ${r.result.error_code}`);
    }

    const r1Frz = runFreeze({
      targetDir: r1Ws,
      planData: {
        project: 'r1',
        handoff: 'handoff.md',
        items: [{ id: 'C1', title: 'Edit A', targets: ['a.md'], evidences: ['ev.txt'], handoff_todos: ['T1'] }],
      },
    });
    assert.equal(r1Frz.exitCode, 0);
    const r1LockOrig = JSON.parse(fs.readFileSync(r1Frz.result.lock_path, 'utf8'));
    const tamperMutations = [
      (o) => { o.items[0].approved_removals = ['KEEP_TOKEN']; },
      (o) => { o.items[0].evidences = [{ kind: 'verbal', raw: '口述依据', label: '口述依据' }]; },
      (o) => { o.items[0].temporality = '固定历史快照'; },
      (o) => { o.items[0].id = 'C99'; },
      (o) => { o.handoff_snapshot = null; },
      (o) => { o.items[0].evidences = [{ kind: 'git', repo: '.', expected_sha: '' }]; },
    ];
    for (let idx = 0; idx < tamperMutations.length; idx++) {
      const cloned = structuredClone(r1LockOrig);
      tamperMutations[idx](cloned);
      const tPath = writeFile(r1Ws, `.scratch/tamper-${idx}.lock.json`, `${JSON.stringify(cloned, null, 2)}\n`);
      const tRes = runVerify({ targetDir: r1Ws, lock: tPath });
      assert.equal(tRes.exitCode, 1, `Tamper #${idx} must fail`);
      assert.equal(tRes.result.error_code, 'INPUT_INVALID', `Tamper #${idx} must return INPUT_INVALID`);
    }

    // Single-SHA --expect a.md@<postA> and handoff.md@<postH> compatibility on modified files (--lock and --proposal)
    const [r1PreA, r1PreH, r1PreEv] = runSnapshot([r1Doc, r1Handoff, r1Ev]).result.files;
    writeFile(r1Ws, 'a.md', '# A\nKeep `KEEP_TOKEN` updated.\n');
    writeFile(r1Ws, 'handoff.md', '# Handoff\n## 待办\n- [x] T1\n');
    const [r1PostA, r1PostH] = runSnapshot([r1Doc, r1Handoff]).result.files;

    const singleLockAfter = runVerify({
      targetDir: r1Ws,
      lock: r1Frz.result.lock_path,
      after: true,
      expect: [`a.md@${r1PostA.sha256_12}`, `handoff.md@${r1PostH.sha256_12}`],
    });
    assert.equal(singleLockAfter.exitCode, 0, JSON.stringify(singleLockAfter.result));
    assert.equal(singleLockAfter.result.verdict, 'passed');
    assert.equal(singleLockAfter.result.views.view3_handoff_todos[0].status, 'closed');

    // Single-SHA UNAUTHORIZED_HANDOFF_WRITE when C1 is skipped (eligibleCount === 0) and handoff changed
    const singleUnauthHandoff = runVerify({
      targetDir: r1Ws,
      lock: r1Frz.result.lock_path,
      skip: ['C1'],
      after: true,
      expect: [`handoff.md@${r1PostH.sha256_12}`],
    });
    assert.equal(singleUnauthHandoff.exitCode, 1);
    assert.equal(singleUnauthHandoff.result.error_code, 'UNAUTHORIZED_HANDOFF_WRITE');

    const r1Prop = writeFile(
      r1Ws,
      '过程文件/r1-single.md',
      [
        '# 提案',
        `> **Handoff 快照**：\`handoff.md@${r1PreH.sha256_12}\``,
        '## 一、拟落盘结论与依据',
        '- [x] **[C1]** 更新 A',
        `  - 拟写目标：\`a.md@${r1PreA.sha256_12}\``,
        `  - 关键依据：\`ev.txt@${r1PreEv.sha256_12}\``,
        '  - 关联 Handoff 待办：T1',
      ].join('\n'),
    );
    const singlePropAfter = runVerify({
      targetDir: r1Ws,
      proposal: r1Prop,
      after: true,
      expect: [`a.md@${r1PostA.sha256_12}`, `handoff.md@${r1PostH.sha256_12}`],
    });
    assert.equal(singlePropAfter.exitCode, 0, JSON.stringify(singlePropAfter.result));
    assert.equal(singlePropAfter.result.verdict, 'passed');

    // 5) Verifier r2 regressions: hybrid evidence object and top-level lock_seal whole-item deletion protection
    const hybridEvFrz = runFreeze({
      targetDir: r1Ws,
      planData: {
        items: [{ id: 'C1', title: 'hybrid', targets: ['a.md'], evidences: [{ raw: 123, path: 'ev.txt' }] }],
      },
    });
    assert.equal(hybridEvFrz.exitCode, 1);
    assert.equal(hybridEvFrz.result.error_code, 'INVALID_PLAN');

    const r2Ws = path.join(tmp, 'r2-collection-seal');
    writeFile(r2Ws, 'a.md', '# A\nBody A.\n');
    writeFile(r2Ws, 'b.md', '# B\nBody B.\n');
    writeFile(r2Ws, 'handoff.md', '# Handoff\n## 待办\n- [ ] T1\n');
    const r2Frz = runFreeze({
      targetDir: r2Ws,
      planData: {
        handoff: 'handoff.md',
        items: [
          { id: 'C1', title: 'edit a', targets: ['a.md'], evidences: ['口述依据'], handoff_todos: ['T1'] },
          { id: 'C2', title: 'edit b', targets: ['b.md'], evidences: ['口述依据'], handoff_todos: ['T1'] },
        ],
      },
    });
    assert.equal(r2Frz.exitCode, 0, JSON.stringify(r2Frz.result));
    const r2OrigLock = JSON.parse(fs.readFileSync(r2Frz.result.lock_path, 'utf8'));
    assert.equal(typeof r2OrigLock.lock_seal, 'string');
    const delC2Lock = writeFile(
      r2Ws,
      '.scratch/del-c2.lock.json',
      `${JSON.stringify({ ...r2OrigLock, items: [r2OrigLock.items[0]] }, null, 2)}\n`,
    );
    const delC2Res = runVerify({ targetDir: r2Ws, lock: delC2Lock });
    assert.equal(delC2Res.exitCode, 1);
    assert.equal(delC2Res.result.error_code, 'INPUT_INVALID');

    const dupDropC2Lock = writeFile(
      r2Ws,
      '.scratch/dup-drop-c2.lock.json',
      `${JSON.stringify({ ...r2OrigLock, items: [r2OrigLock.items[0], { ...r2OrigLock.items[0] }] }, null, 2)}\n`,
    );
    const dupDropC2Res = runVerify({ targetDir: r2Ws, lock: dupDropC2Lock });
    assert.equal(dupDropC2Res.exitCode, 1);
    assert.equal(dupDropC2Res.result.error_code, 'INPUT_INVALID');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T23: v5.1.0 Upstream v4.0.1 Full Gap Closure, Unified Guards, Sensitive Leak Advisory & Audit-Rules Upgrades
// ============================================================================
test('T23: v5.1.0 upstream v4.0.1 full gap closure, unified guards, sensitive leak advisory & audit-rules upgrades', () => {
  const tmp = makeTmpDir('waa-neat-t23-');
  const withChmodMany = (targets, mode, fn) => {
    if (!CAN_ENFORCE_CHMOD) {
      return fn();
    }
    const saved = targets.map((p) => ({ p, origMode: fs.statSync(p).mode & 0o777 }));
    for (const { p } of saved) {
      fs.chmodSync(p, mode);
    }
    try {
      return fn();
    } finally {
      for (let i = saved.length - 1; i >= 0; i--) {
        try {
          fs.chmodSync(saved[i].p, saved[i].origMode || 0o755);
        } catch {
          // ignore cleanup error
        }
      }
    }
  };

  try {
    // ------------------------------------------------------------------
    // 1) R1 & R2 Expanded Zero-Read Rule Wall + Unified isCredentialFilePath (secrets.toml)
    // ------------------------------------------------------------------
    assert.equal(isCredentialFilePath('secrets.toml'), true);
    assert.equal(isCredentialFilePath('/any/dir/secrets.env'), true);
    assert.equal(isCredentialFilePath('secrets.txt'), true);
    assert.equal(isCredentialFilePath('.env.example'), false);
    assert.equal(isCredentialFilePath('README.md'), false);

    const r12Ws = path.join(tmp, 'r12-ws');
    const r12Clean = writeFile(r12Ws, 'README.md', '# Clean Doc\nSafe.\n');
    const r12RuleRelPaths = [
      'AGENTS.local.md',
      '.windsurfrules',
      '.qoder/rules/a.md',
      '.trae/rules/b.md',
      '.iflow/c.md',
      '.codebuddy/d.md',
    ];
    const r12RuleAbsPaths = r12RuleRelPaths.map((rel) => writeFile(r12Ws, rel, '# secret rule\n'));
    const secretsTomlAbs = writeFile(r12Ws, 'secrets.toml', 'api_key = "never-read-toml-secret"\n');
    const r12AllProtAbs = [...r12RuleAbsPaths, secretsTomlAbs];
    const r12AllProtRel = [...r12RuleRelPaths, 'secrets.toml'];
    const r12Vault = path.join(tmp, 'r12-vault');
    assert.equal(runVaultInit(r12Vault).exitCode, 0);

    withChmodMany(r12AllProtAbs, 0o000, () => {
      const inv = runInventory({ targetDir: r12Ws });
      assert.equal(inv.exitCode, 0);
      assert.deepEqual(inv.result.docs.map((d) => d.path), ['README.md']);
      assert.equal(inv.result.excluded_rule_count, 7);

      const chk = checkAndTrack({ targetDir: r12Ws });
      assert.equal(chk.exitCode, 0);
      assert.equal(chk.result.verdict, 'full_pass');
      assert.equal(chk.result.scanned_doc_count, 1);
      assert.equal(chk.result.excluded_rule_count, 7);
      assert.equal(chk.result.errors.length, 0);
      assert.equal(chk.result.warnings.length, 0);

      const snap = runSnapshot([...r12AllProtAbs, r12Clean]);
      const byInput = Object.fromEntries(snap.result.files.map((f) => [f.input, f]));
      for (const p of r12AllProtAbs) {
        assert.equal(byInput[p].protected_rule_refused, true, `snapshot must refuse ${p}`);
        assert.equal(byInput[p].readable, false, `snapshot must not read ${p}`);
        assert.equal(byInput[p].sha256_12, null, `snapshot must emit null sha for ${p}`);
        assert.equal(byInput[p].error, undefined, `snapshot must never open ${p}`);
      }
      assert.equal(byInput[r12Clean].protected_rule_refused, false);
      assert.equal(byInput[r12Clean].readable, true);

      for (const rel of r12AllProtRel) {
        const frzTgt = runFreeze({
          targetDir: r12Ws,
          planData: {
            project: 'r12-t',
            items: [{ id: 'C1', title: 'prot target', targets: [rel], evidences: ['口述依据'] }],
          },
        });
        assert.equal(frzTgt.exitCode, 1, `freeze target must refuse ${rel}`);
        assert.equal(frzTgt.result.error_code, 'PROTECTED_RULE_TARGET');

        const frzEv = runFreeze({
          targetDir: r12Ws,
          planData: {
            project: 'r12-e',
            items: [{ id: 'C1', title: 'prot ev', targets: ['README.md'], evidences: [rel] }],
          },
        });
        assert.equal(frzEv.exitCode, 1, `freeze evidence must refuse ${rel}`);
        assert.equal(frzEv.result.error_code, 'PROTECTED_RULE_TARGET');
      }

      for (const initTarget of [
        path.join(r12Ws, 'AGENTS.local.md'),
        path.join(r12Ws, '.windsurfrules'),
        path.join(r12Ws, '.qoder', 'vault'),
        path.join(r12Ws, '.trae', 'vault'),
        path.join(r12Ws, '.iflow', 'vault'),
        path.join(r12Ws, '.codebuddy', 'vault'),
      ]) {
        const vInit = runVaultInit(initTarget, { configDir: path.join(tmp, 'r12-cfg') });
        assert.equal(vInit.exitCode, 1, `vault init must refuse ${initTarget}`);
        assert.equal(vInit.error_code, 'PROTECTED_PATH');
      }

      const auditCred = runVaultStatus({
        vault: r12Vault,
        auditRules: true,
        ruleFiles: [secretsTomlAbs],
      });
      assert.equal(auditCred.exitCode, 0);
      assert.equal(auditCred.rule_audit.audited_files.length, 0);
      assert.equal(auditCred.rule_audit.refused_files.length, 1);
      assert.equal(auditCred.rule_audit.refused_files[0].reason, 'credential_file_refused');
      assert.equal(path.basename(auditCred.rule_audit.refused_files[0].path), 'secrets.toml');
    });

    // Also chmod 0o000 the 4 new protected directories directly (zero readdir/stat)
    const r12NewDirs = ['.qoder', '.trae', '.iflow', '.codebuddy'];
    withChmodMany(
      r12NewDirs.map((d) => path.join(r12Ws, d)),
      0o000,
      () => {
        const dirChk = checkAndTrack({ targetDir: r12Ws });
        assert.equal(dirChk.exitCode, 0);
        assert.equal(dirChk.result.verdict, 'full_pass');
        assert.equal(dirChk.result.scanned_doc_count, 1);
        assert.equal(dirChk.result.excluded_rule_count, 7);

        for (const dirRel of r12NewDirs) {
          const blk = checkAndTrack({ targetDir: path.join(r12Ws, dirRel) });
          assert.equal(blk.exitCode, 1);
          assert.equal(blk.result.verdict, 'blocked');
          assert.equal(blk.result.warnings[0].code, 'PROTECTED_RULE_TARGET');

          const blkScope = checkAndTrack({ targetDir: r12Ws, scope: dirRel });
          assert.equal(blkScope.exitCode, 1);
          assert.equal(blkScope.result.warnings[0].code, 'PROTECTED_RULE_TARGET');
        }
      },
    );

    // ------------------------------------------------------------------
    // 2) R3 & R4 & Symlinked Rules in vault-tool.mjs --audit-rules (+/-1 line boundary)
    // ------------------------------------------------------------------
    const r34IsoHome = path.join(tmp, 'r34-home');
    const r34HomeRule = writeFile(r34IsoHome, 'shared/global-rule.md', '# Global Rule\nKeep concise.\n');
    const r34Env = { ...process.env, HOME: r34IsoHome };

    const r34Root = path.join(tmp, 'r34-root');
    const claude200Lines = [
      '# Project Claude Rules',
      'Dead ref [missing](./missing-rule-ref.md).',
      ...Array.from({ length: 198 }, (_, i) => `- rule line ${i + 3}`),
    ];
    assert.equal(claude200Lines.length, 200);
    writeFile(r34Root, '.claude/CLAUDE.md', `${claude200Lines.join('\n')}\n`);
    writeFile(r34Root, '.cursor/rules/api.mdc', '# API Rule\nValidate inputs.\n');
    writeFile(r34Root, '.claude/shared-rule.md', '# Shared Rule\nConsistent contracts.\n');
    fs.mkdirSync(path.join(r34Root, '.claude', 'rules'), { recursive: true });
    fs.symlinkSync('../shared-rule.md', path.join(r34Root, '.claude', 'rules', 'linked.md'));
    fs.symlinkSync(r34HomeRule, path.join(r34Root, '.claude', 'rules', 'home-linked.md'));
    writeFile(r34Root, '.cursor/rules/note.txt', 'plain text not markdown\n');
    fs.symlinkSync('note.txt', path.join(r34Root, '.cursor', 'rules', 'bad.mdc'));

    const audit200 = runVaultStatus({
      vault: r12Vault,
      auditRules: true,
      ruleRoot: r34Root,
      env: r34Env,
    });
    assert.equal(audit200.exitCode, 0);
    assert.equal(audit200.rule_audit.over_budget_count, 0);
    assert.equal(audit200.rule_audit.dead_path_count, 1);

    const dotClaude200 = audit200.rule_audit.audited_files.find((f) => f.path.endsWith('/.claude/CLAUDE.md'));
    assert.ok(dotClaude200, '.claude/CLAUDE.md must be auto-discovered and audited');
    assert.equal(dotClaude200.lines, 200);
    assert.equal(dotClaude200.budget_kind, 'lines');
    assert.equal(dotClaude200.budget_limit, 200);
    assert.equal(dotClaude200.over_budget, false);
    assert.deepEqual(dotClaude200.dead_path_refs, ['./missing-rule-ref.md']);
    assert.equal(dotClaude200.is_symlink, false);
    assert.equal(dotClaude200.symlink_target, null);

    const apiMdc = audit200.rule_audit.audited_files.find((f) => f.path.endsWith('/.cursor/rules/api.mdc'));
    assert.ok(apiMdc, '.cursor/rules/api.mdc must be audited');
    assert.equal(apiMdc.over_budget, false);
    assert.equal(apiMdc.is_symlink, false);
    assert.equal(apiMdc.symlink_target, null);

    const linkedMd = audit200.rule_audit.audited_files.find((f) => f.path.endsWith('/.claude/rules/linked.md'));
    assert.ok(linkedMd, 'symlinked .claude/rules/linked.md must be audited');
    assert.equal(linkedMd.is_symlink, true);
    assert.equal(linkedMd.symlink_target, '../shared-rule.md');

    const homeLinkedMd = audit200.rule_audit.audited_files.find((f) =>
      f.path.endsWith('/.claude/rules/home-linked.md'),
    );
    assert.ok(homeLinkedMd, 'symlinked .claude/rules/home-linked.md must be audited');
    assert.equal(homeLinkedMd.is_symlink, true);
    assert.equal(homeLinkedMd.symlink_target, '~/shared/global-rule.md');
    assert.equal(homeLinkedMd.symlink_target.includes(r34IsoHome), false);

    const badMdcRefused = audit200.rule_audit.refused_files.find((r) => r.path.endsWith('/.cursor/rules/bad.mdc'));
    assert.ok(badMdcRefused, 'bad.mdc -> note.txt must be refused');
    assert.equal(badMdcRefused.reason, 'non_markdown_file');
    assert.equal(badMdcRefused.is_symlink, true);
    assert.equal(badMdcRefused.symlink_target, 'note.txt');

    // +1 line boundary: 201 lines triggers over_budget: true
    writeFile(r34Root, '.claude/CLAUDE.md', `${[...claude200Lines, '- rule line 201'].join('\n')}\n`);
    const audit201 = runVaultStatus({
      vault: r12Vault,
      auditRules: true,
      ruleRoot: r34Root,
      env: r34Env,
    });
    assert.equal(audit201.exitCode, 0);
    assert.equal(audit201.rule_audit.over_budget_count, 1);
    const dotClaude201 = audit201.rule_audit.audited_files.find((f) => f.path.endsWith('/.claude/CLAUDE.md'));
    assert.equal(dotClaude201.lines, 201);
    assert.equal(dotClaude201.over_budget, true);

    // ------------------------------------------------------------------
    // 3) R9 coexistence_warnings (positive, fenced counterexample, symlink, @imports & cross-repo)
    // ------------------------------------------------------------------
    const r9PosRoot = path.join(tmp, 'r9-pos-root');
    writeFile(r9PosRoot, 'CLAUDE.md', '# Claude\nStandalone instructions.\n');
    writeFile(r9PosRoot, 'AGENTS.md', '# Agents\nStandalone instructions.\n');
    const stR9PosRoot = runVaultStatus({ vault: r12Vault, auditRules: true, ruleRoot: r9PosRoot });
    assert.equal(stR9PosRoot.rule_audit.coexistence_warnings.length, 1);
    assert.equal(stR9PosRoot.rule_audit.coexistence_warnings[0].code, 'CLAUDE_AGENTS_UNLINKED_COEXISTENCE');
    assert.ok(stR9PosRoot.rule_audit.coexistence_warnings[0].claude_files[0].endsWith('/CLAUDE.md'));
    assert.ok(stR9PosRoot.rule_audit.coexistence_warnings[0].agents_file.endsWith('/AGENTS.md'));

    const r9PosDot = path.join(tmp, 'r9-pos-dot');
    writeFile(r9PosDot, '.claude/CLAUDE.md', '# Dot Claude\nStandalone.\n');
    writeFile(r9PosDot, 'AGENTS.md', '# Agents\nStandalone.\n');
    const stR9PosDot = runVaultStatus({ vault: r12Vault, auditRules: true, ruleRoot: r9PosDot });
    assert.equal(stR9PosDot.rule_audit.coexistence_warnings.length, 1);
    assert.equal(stR9PosDot.rule_audit.coexistence_warnings[0].code, 'CLAUDE_AGENTS_UNLINKED_COEXISTENCE');
    assert.ok(stR9PosDot.rule_audit.coexistence_warnings[0].claude_files[0].endsWith('/.claude/CLAUDE.md'));

    // Counterexample: fenced @AGENTS.md must NOT suppress coexistence warning
    const r9Fence = path.join(tmp, 'r9-fence');
    writeFile(r9Fence, 'CLAUDE.md', '# Claude\nExample only:\n```markdown\n@AGENTS.md\n```\nInline `@AGENTS.md`.\n');
    writeFile(r9Fence, 'AGENTS.md', '# Agents\nReal rules.\n');
    const stR9Fence = runVaultStatus({ vault: r12Vault, auditRules: true, ruleRoot: r9Fence });
    assert.equal(stR9Fence.rule_audit.coexistence_warnings.length, 1);
    assert.equal(stR9Fence.rule_audit.coexistence_warnings[0].code, 'CLAUDE_AGENTS_UNLINKED_COEXISTENCE');

    // Neg 1: symlink CLAUDE.md -> AGENTS.md emits 0 warnings
    const r9Sym = path.join(tmp, 'r9-sym');
    writeFile(r9Sym, 'AGENTS.md', '# Shared Agents Rules\nUnified.\n');
    fs.symlinkSync('./AGENTS.md', path.join(r9Sym, 'CLAUDE.md'));
    const stR9Sym = runVaultStatus({ vault: r12Vault, auditRules: true, ruleRoot: r9Sym });
    assert.equal(stR9Sym.rule_audit.coexistence_warnings.length, 0);

    // Neg 2a: CLAUDE.md with @AGENTS.md emits 0 warnings
    const r9ImpBare = path.join(tmp, 'r9-imp-bare');
    writeFile(r9ImpBare, 'CLAUDE.md', '# Claude\n@AGENTS.md\n');
    writeFile(r9ImpBare, 'AGENTS.md', '# Agents\nShared.\n');
    const stR9ImpBare = runVaultStatus({ vault: r12Vault, auditRules: true, ruleRoot: r9ImpBare });
    assert.equal(stR9ImpBare.rule_audit.coexistence_warnings.length, 0);

    // Neg 2b: CLAUDE.md with @./AGENTS.md emits 0 warnings
    const r9ImpDot = path.join(tmp, 'r9-imp-dot');
    writeFile(r9ImpDot, 'CLAUDE.md', '# Claude\nSee @./AGENTS.md for shared policy.\n');
    writeFile(r9ImpDot, 'AGENTS.md', '# Agents\nShared.\n');
    const stR9ImpDot = runVaultStatus({ vault: r12Vault, auditRules: true, ruleRoot: r9ImpDot });
    assert.equal(stR9ImpDot.rule_audit.coexistence_warnings.length, 0);

    // Neg 2c: .claude/CLAUDE.md with @../AGENTS.md emits 0 warnings
    const r9ImpParent = path.join(tmp, 'r9-imp-parent');
    writeFile(r9ImpParent, '.claude/CLAUDE.md', '# Dot Claude\n@../AGENTS.md\n');
    writeFile(r9ImpParent, 'AGENTS.md', '# Agents\nShared.\n');
    const stR9ImpParent = runVaultStatus({ vault: r12Vault, auditRules: true, ruleRoot: r9ImpParent });
    assert.equal(stR9ImpParent.rule_audit.coexistence_warnings.length, 0);

    // Neg 3: two separate repos via --rule-file emit 0 warnings
    const r9RepoA = writeFile(tmp, 'r9-repo-a/CLAUDE.md', '# Repo A Claude\n');
    const r9RepoB = writeFile(tmp, 'r9-repo-b/AGENTS.md', '# Repo B Agents\n');
    const stR9Cross = runVaultStatus({
      vault: r12Vault,
      auditRules: true,
      ruleFiles: [r9RepoA, r9RepoB],
    });
    assert.equal(stR9Cross.rule_audit.audited_files.length, 2);
    assert.equal(stR9Cross.rule_audit.coexistence_warnings.length, 0);

    const cliR9Cross = runCli(VAULT_TOOL, [
      'status',
      '--vault',
      r12Vault,
      '--audit-rules',
      '--rule-file',
      r9RepoA,
      '--rule-file',
      r9RepoB,
      '--json',
    ]);
    assert.equal(cliR9Cross.status, 0);
    assert.equal(JSON.parse(cliR9Cross.stdout).rule_audit.coexistence_warnings.length, 0);

    // ------------------------------------------------------------------
    // 4) R5 *.md(x).(bak|orig) Stale Copy Detection & Zero-Read Protected Stem Guard
    // ------------------------------------------------------------------
    const r5Ws = path.join(tmp, 'r5-ws');
    writeFile(r5Ws, 'README.md', '# Active Doc\nClean.\n');
    writeFile(r5Ws, 'README.md.bak', '# Old Backup\n[broken](./nope.md)\n');
    writeFile(r5Ws, 'docs/guide.mdx.orig', '# Old Guide\n[broken](./nope.md)\n');
    const r5ProtBaks = [
      writeFile(r5Ws, 'AGENTS.md.bak', '# protected backup\n'),
      writeFile(r5Ws, 'AGENTS.local.md.orig', '# protected orig\n'),
      writeFile(r5Ws, '.env.bak', 'OPENAI_API_KEY=sk-neverread1234567890\n'),
    ];

    withChmodMany(r5ProtBaks, 0o000, () => {
      const invR5 = runInventory({ targetDir: r5Ws });
      assert.equal(invR5.exitCode, 0);
      assert.equal(invR5.result.scanned_doc_count, 1);
      assert.deepEqual(invR5.result.stale_copy_candidates, ['README.md.bak', 'docs/guide.mdx.orig']);
      assert.equal(invR5.result.excluded_rule_count, 3);

      const senseR5 = runSense({ targetDir: r5Ws });
      assert.equal(senseR5.exitCode, 0);
      assert.equal(senseR5.result.scanned_doc_count, 1);
      assert.deepEqual(senseR5.result.stale_copy_candidates, ['README.md.bak', 'docs/guide.mdx.orig']);

      const chkR5 = checkAndTrack({ targetDir: r5Ws });
      assert.equal(chkR5.exitCode, 0);
      assert.equal(chkR5.result.verdict, 'full_pass');
      assert.equal(chkR5.result.scanned_doc_count, 1);
      assert.equal(chkR5.result.excluded_rule_count, 3);
      assert.equal(chkR5.result.errors.length, 0);
    });

    // ------------------------------------------------------------------
    // 5) R6 Broken .md Symlinks (UNREADABLE_FILE + All 5 Negative Guards)
    // ------------------------------------------------------------------
    const r6PosWs = path.join(tmp, 'r6-pos');
    writeFile(r6PosWs, 'README.md', '# Active\nOK.\n');
    fs.mkdirSync(path.join(r6PosWs, 'docs'), { recursive: true });
    fs.symlinkSync('./missing.md', path.join(r6PosWs, 'docs', 'broken.md'));

    const chkR6Pos = checkAndTrack({ targetDir: r6PosWs });
    assert.equal(chkR6Pos.exitCode, 1);
    assert.equal(chkR6Pos.result.verdict, 'failed');
    const brokenSymErr = chkR6Pos.result.errors.find(
      (e) => e.code === 'UNREADABLE_FILE' && e.file === 'docs/broken.md',
    );
    assert.ok(brokenSymErr, 'broken .md symlink must trigger UNREADABLE_FILE');
    assert.ok(brokenSymErr.message.includes('BROKEN_SYMLINK'));

    const invR6Pos = runInventory({ targetDir: r6PosWs });
    assert.equal(invR6Pos.exitCode, 0);
    assert.equal(invR6Pos.result.unreadable_files.length, 1);
    assert.equal(invR6Pos.result.unreadable_files[0].path, 'docs/broken.md');
    assert.ok(invR6Pos.result.unreadable_files[0].error.includes('BROKEN_SYMLINK'));

    const r6NegWs = path.join(tmp, 'r6-neg');
    writeFile(r6NegWs, 'README.md', '# Active\nOK.\n');
    fs.mkdirSync(path.join(r6NegWs, 'docs'), { recursive: true });
    fs.symlinkSync('./AGENTS.local.md', path.join(r6NegWs, 'docs', 'prot.md'));
    fs.symlinkSync('../../outside-missing.md', path.join(r6NegWs, 'docs', 'esc.md'));
    fs.symlinkSync('../node_modules/pkg/missing.md', path.join(r6NegWs, 'docs', 'ign.md'));
    fs.symlinkSync('../tests/fixtures/missing.md', path.join(r6NegWs, 'docs', 'fixt.md'));
    fs.symlinkSync('../过程文件/missing.md', path.join(r6NegWs, 'docs', 'arch.md'));
    fs.symlinkSync('./missing.txt', path.join(r6NegWs, 'docs', 'nonmd.md'));

    const chkR6Neg = checkAndTrack({ targetDir: r6NegWs });
    assert.equal(chkR6Neg.exitCode, 0, JSON.stringify(chkR6Neg.result.errors));
    assert.equal(chkR6Neg.result.verdict, 'full_pass');
    assert.equal(chkR6Neg.result.errors.filter((e) => e.code === 'UNREADABLE_FILE').length, 0);
    assert.equal(chkR6Neg.result.scanned_doc_count, 1);
    assert.ok(chkR6Neg.result.excluded_rule_count >= 1);

    const invR6Neg = runInventory({ targetDir: r6NegWs });
    assert.equal(invR6Neg.exitCode, 0);
    assert.equal(invR6Neg.result.unreadable_files.length, 0);

    // ------------------------------------------------------------------
    // 6) R7 & R8 Test-Fixture & Sibling-Manifest vendor/target Pruning
    // ------------------------------------------------------------------
    assert.equal(isTestFixtureDirSegments(['__fixtures__']), true);
    assert.equal(isTestFixtureDirSegments(['tests', 'fixtures']), true);
    assert.equal(isTestFixtureDirSegments(['test', 'fixtures']), true);
    assert.equal(isTestFixtureDirSegments(['__tests__', 'fixtures']), true);
    assert.equal(isTestFixtureDirSegments(['spec', 'fixtures']), true);
    assert.equal(isTestFixtureDirSegments(['specs', 'fixtures']), true);
    assert.equal(isTestFixtureDirSegments(['examples']), false);
    assert.equal(isTestFixtureDirSegments(['samples']), false);
    assert.equal(isTestFixtureDirSegments(['docs', 'fixtures']), false);

    const r78PosWs = path.join(tmp, 'r78-pos');
    writeFile(r78PosWs, 'README.md', '# Clean\nOK.\n');
    writeFile(r78PosWs, '__fixtures__/bad.md', '# Bad\n[broken](./nope.md)\n');
    writeFile(r78PosWs, 'tests/fixtures/bad.md', '# Bad\n[broken](./nope.md)\n');
    writeFile(r78PosWs, 'test/fixtures/bad.md', '# Bad\n[broken](./nope.md)\n');
    writeFile(r78PosWs, '__tests__/fixtures/bad.md', '# Bad\n[broken](./nope.md)\n');
    writeFile(r78PosWs, 'services/go/go.mod', 'module example.com/svc\n');
    writeFile(r78PosWs, 'services/go/vendor/dep/bad.md', '# Bad\n[broken](./nope.md)\n');
    writeFile(r78PosWs, 'crates/rs/Cargo.toml', '[package]\nname = "rs"\n');
    writeFile(r78PosWs, 'crates/rs/target/doc/bad.md', '# Bad\n[broken](./nope.md)\n');

    const chkR78Pos = checkAndTrack({ targetDir: r78PosWs });
    assert.equal(chkR78Pos.exitCode, 0, JSON.stringify(chkR78Pos.result.errors));
    assert.equal(chkR78Pos.result.verdict, 'full_pass');
    assert.equal(chkR78Pos.result.scanned_doc_count, 1);
    assert.equal(chkR78Pos.result.errors.length, 0);

    const r78NegWs = path.join(tmp, 'r78-neg');
    writeFile(r78NegWs, 'README.md', '# Clean\nOK.\n');
    writeFile(r78NegWs, 'examples/bad.md', '# Example\n[broken](./nope.md)\n');
    writeFile(r78NegWs, 'samples/bad.md', '# Sample\n[broken](./nope.md)\n');
    writeFile(r78NegWs, 'docs/fixtures/bad.md', '# Doc Fixture\n[broken](./nope.md)\n');
    writeFile(r78NegWs, 'docs/vendor/api.md', '# Vendor Docs\n[broken](./nope.md)\n');
    writeFile(r78NegWs, 'docs/target/arch.md', '# Target Docs\n[broken](./nope.md)\n');

    const chkR78Neg = checkAndTrack({ targetDir: r78NegWs });
    assert.equal(chkR78Neg.exitCode, 1);
    assert.equal(chkR78Neg.result.verdict, 'failed');
    assert.equal(chkR78Neg.result.scanned_doc_count, 6);
    const brokenFiles = chkR78Neg.result.errors
      .filter((e) => e.code === 'BROKEN_LINK')
      .map((e) => e.file)
      .sort();
    assert.deepEqual(brokenFiles, [
      'docs/fixtures/bad.md',
      'docs/target/arch.md',
      'docs/vendor/api.md',
      'examples/bad.md',
      'samples/bad.md',
    ]);

    // ------------------------------------------------------------------
    // 7) SENSITIVE_LITERAL_LEAK (30th Diagnostic Code, Advisory + Zero Raw Echo)
    // ------------------------------------------------------------------
    const leakPosWs = path.join(tmp, 'leak-pos');
    const rawSecrets = [
      '/Users/alice/dev/a.md',
      'sk-proj-1234567890abcdef123456',
      'RealPass9876',
      'real_secret_987654',
      'OPENSSH PRIVATE KEY',
    ];
    writeFile(
      leakPosWs,
      'leaky.md',
      [
        '# Leaky Doc',
        'Local file reference: /Users/alice/dev/a.md in prose.',
        '```bash',
        'export KEY=sk-proj-1234567890abcdef123456',
        '```',
        'DB URL: postgres://admin:RealPass9876@db.prod.internal:5432/app',
        'OPENAI_API_KEY="real_secret_987654"',
        '```pem',
        '-----BEGIN OPENSSH PRIVATE KEY-----',
        '```',
      ].join('\n'),
    );

    const chkLeakPos = checkAndTrack({ targetDir: leakPosWs });
    assert.equal(chkLeakPos.exitCode, 0);
    assert.equal(chkLeakPos.result.verdict, 'full_pass');
    assert.equal(chkLeakPos.result.errors.length, 0);
    const leakWarns = chkLeakPos.result.warnings.filter((w) => w.code === 'SENSITIVE_LITERAL_LEAK');
    assert.equal(leakWarns.length, 5, `Expected 5 SENSITIVE_LITERAL_LEAK warnings, got: ${JSON.stringify(leakWarns)}`);
    for (const rule of ['local_home_path', 'secret_token', 'bearer_auth', 'env_secret_assignment', 'private_key']) {
      assert.ok(
        leakWarns.some((w) => w.message.includes(`rule: ${rule}`)),
        `Expected SENSITIVE_LITERAL_LEAK warning for rule ${rule}`,
      );
    }
    const allWarnText = leakWarns.map((w) => w.message).join('\n');
    for (const secret of rawSecrets) {
      assert.equal(allWarnText.includes(secret), false, `Warning message must never echo raw secret: ${secret}`);
    }

    const leakNegWs = path.join(tmp, 'leak-neg');
    writeFile(
      leakNegWs,
      'safe.md',
      [
        '# Safe Doc Examples',
        '<!-- /Users/alice/comment-only/ignored.md -->',
        '```env',
        'OPENAI_API_KEY="YOUR_API_KEY_HERE"',
        'OPENAI_API_KEY="<your-key>"',
        'DATABASE_URL=postgres://user:password@localhost:5432/app',
        'AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE',
        'max_tokens=16384',
        '```',
        'Home-relative path ~/Documents/app.md is safe.',
      ].join('\n'),
    );

    const chkLeakNeg = checkAndTrack({ targetDir: leakNegWs });
    assert.equal(chkLeakNeg.exitCode, 0);
    assert.equal(chkLeakNeg.result.verdict, 'full_pass');
    assert.equal(
      chkLeakNeg.result.warnings.filter((w) => w.code === 'SENSITIVE_LITERAL_LEAK').length,
      0,
      `Unexpected SENSITIVE_LITERAL_LEAK on safe placeholders: ${JSON.stringify(chkLeakNeg.result.warnings)}`,
    );

    // Strict vault redaction preserves zero-exemption behavior
    assert.equal(checkRedaction({ text: 'AKIAIOSFODNN7EXAMPLE' }).ok, false);
    assert.equal(checkRedaction({ text: 'OPENAI_API_KEY="YOUR_API_KEY_HERE"' }).ok, false);

    // ------------------------------------------------------------------
    // 8) v2 Finding 1: Unified Protected Backup-Stem Zero-Read Guard
    // ------------------------------------------------------------------
    assert.equal(isProtectedRulePath('AGENTS.md.bak'), true);
    assert.equal(isProtectedRulePath('CLAUDE.md.orig'), true);
    assert.equal(isProtectedRulePath('AGENTS.local.md.orig'), true);
    assert.equal(isProtectedRulePath('.windsurfrules.bak'), true);
    assert.equal(isCredentialFilePath('secrets.toml.bak'), true);
    assert.equal(isCredentialFilePath('credentials.json.orig'), true);
    assert.equal(isCredentialFilePath('mcp_config.json.orig'), true);
    assert.equal(isProtectedRulePath('README.md.bak'), false);
    assert.equal(isProtectedRulePath('docs/guide.mdx.orig'), false);
    assert.equal(isCredentialFilePath('README.md.bak'), false);

    const f1BakWs = path.join(tmp, 'v2-f1-bak');
    const f1AgentsBak = writeFile(f1BakWs, 'AGENTS.md.bak', '# Secret Rules Backup\n## Sec\nNEVER_ECHO_BACKUP\n');
    const f1SecretsBak = writeFile(f1BakWs, 'secrets.toml.bak', 'api_key = "never-read-bak-secret"\n');
    writeFile(f1BakWs, 'guide.md', '# Guide\nSee [b](./AGENTS.md.bak#sec).\n');

    withChmodMany([f1AgentsBak, f1SecretsBak], 0o000, () => {
      const f1Snap = runSnapshot([f1AgentsBak, f1SecretsBak]);
      for (const f of f1Snap.result.files) {
        assert.equal(f.protected_rule_refused, true, `snapshot must refuse ${f.input}`);
        assert.equal(f.readable, false, `snapshot must not read ${f.input}`);
        assert.equal(f.sha256_12, null);
        assert.equal(f.error, undefined);
      }

      for (const rel of ['AGENTS.md.bak', 'secrets.toml.bak']) {
        const f1FrzTgt = runFreeze({
          targetDir: f1BakWs,
          planData: {
            project: 'v2-f1',
            items: [{ id: 'C1', title: 'prot bak', targets: [rel], evidences: ['口述依据'] }],
          },
        });
        assert.equal(f1FrzTgt.exitCode, 1, `freeze must refuse ${rel}`);
        assert.equal(f1FrzTgt.result.error_code, 'PROTECTED_RULE_TARGET');
      }

      const f1VerExp = runVerify({ targetDir: f1BakWs, expect: ['AGENTS.md.bak@ABSENT'] });
      assert.equal(f1VerExp.exitCode, 1);
      assert.equal(f1VerExp.result.expect_checks[0].status, 'protected');
      assert.equal(f1VerExp.result.expect_checks[0].protected_rule_refused, true);

      const f1LinkChk = checkAndTrack({ targetDir: f1BakWs });
      assert.equal(f1LinkChk.exitCode, 0, JSON.stringify(f1LinkChk.result.errors));
      assert.equal(f1LinkChk.result.verdict, 'full_pass');
      assert.equal(f1LinkChk.result.errors.filter((e) => e.code === 'UNREADABLE_FILE').length, 0);
      assert.ok(
        f1LinkChk.result.warnings.some((w) => w.code === 'ANCHOR_UNVERIFIED_PROTECTED_RULE'),
        `Expected ANCHOR_UNVERIFIED_PROTECTED_RULE, got ${JSON.stringify(f1LinkChk.result.warnings)}`,
      );

      const f1CapCli = runCli(VAULT_TOOL, ['capture', '--input', f1AgentsBak, '--json']);
      assert.equal(f1CapCli.status, 1);
      assert.equal(JSON.parse(f1CapCli.stdout).error_code, 'PROTECTED_PATH');
      assert.equal((f1CapCli.stdout + f1CapCli.stderr).includes('NEVER_ECHO_BACKUP'), false);

      const f1AuditBak = runVaultStatus({
        vault: r12Vault,
        auditRules: true,
        ruleFiles: [f1SecretsBak],
      });
      assert.equal(f1AuditBak.exitCode, 0);
      assert.equal(f1AuditBak.rule_audit.audited_files.length, 0);
      assert.equal(f1AuditBak.rule_audit.refused_files.length, 1);
      assert.equal(f1AuditBak.rule_audit.refused_files[0].reason, 'credential_file_refused');
    });

    // ------------------------------------------------------------------
    // 9) v2 Finding 2: Eliminate REST /users/*, Runtime Env & Schema False Positives
    // ------------------------------------------------------------------
    const f2SafeWs = path.join(tmp, 'v2-f2-safe');
    writeFile(
      f2SafeWs,
      'api-doc.md',
      [
        '# API & Config Docs',
        'Endpoints: GET /users/123, POST /users/profile, and <a href="/users/settings">Settings</a>.',
        '```ts',
        'const cfg = {',
        '  apiKey: process.env.OPENAI_API_KEY,',
        '  password: process.env.DB_PASSWORD,',
        '};',
        '```',
        '```python',
        'token = os.getenv("GITHUB_TOKEN")',
        'client_secret = os.environ["CLIENT_SECRET"]',
        '```',
        '```yaml',
        'client_secret: os.environ["CLIENT_SECRET"]',
        'access_token: required',
        'refresh_token: optional',
        '```',
      ].join('\n'),
    );
    const f2SafeChk = checkAndTrack({ targetDir: f2SafeWs });
    assert.equal(f2SafeChk.exitCode, 0);
    assert.equal(f2SafeChk.result.verdict, 'full_pass');
    assert.equal(
      f2SafeChk.result.warnings.filter((w) => w.code === 'SENSITIVE_LITERAL_LEAK').length,
      0,
      `Unexpected SENSITIVE_LITERAL_LEAK FPs: ${JSON.stringify(f2SafeChk.result.warnings)}`,
    );

    assert.equal(checkRedaction({ text: 'GET /users/123 POST /users/profile href="/users/settings"' }).ok, true);
    assert.equal(checkRedaction({ text: '/Users/alice/a.md' }).ok, false);
    assert.equal(checkRedaction({ text: 'C:\\Users\\bob\\a.md' }).ok, false);
    assert.equal(checkRedaction({ text: 'c:/users/bob/a.md' }).ok, false);

    const f2PosWs = path.join(tmp, 'v2-f2-pos');
    writeFile(f2PosWs, 'home-leaks.md', '# Paths\nMac: /Users/alice/a.md\nWin: C:\\Users\\bob\\a.md\n');
    const f2PosChk = checkAndTrack({ targetDir: f2PosWs });
    const f2PosWarns = f2PosChk.result.warnings.filter((w) => w.code === 'SENSITIVE_LITERAL_LEAK');
    assert.equal(f2PosWarns.length, 2);
    assert.deepEqual(f2PosWarns.map((w) => w.line), [2, 3]);

    // ------------------------------------------------------------------
    // 10) v2 Finding 4: Multi-Backtick Inline Code & HTML Comments Do Not Suppress Coexistence Warning
    // ------------------------------------------------------------------
    const f4DoubleTick = path.join(tmp, 'v2-f4-double-tick');
    writeFile(f4DoubleTick, 'CLAUDE.md', '# Claude\nExample `` @AGENTS.md `` in double backticks.\n');
    writeFile(f4DoubleTick, 'AGENTS.md', '# Agents\nReal instructions.\n');
    const stF4Double = runVaultStatus({ vault: r12Vault, auditRules: true, ruleRoot: f4DoubleTick });
    assert.equal(stF4Double.rule_audit.coexistence_warnings.length, 1);
    assert.equal(stF4Double.rule_audit.coexistence_warnings[0].code, 'CLAUDE_AGENTS_UNLINKED_COEXISTENCE');

    const f4HtmlComment = path.join(tmp, 'v2-f4-html-comment');
    writeFile(f4HtmlComment, 'CLAUDE.md', '# Claude\n<!-- @AGENTS.md -->\n<!--\n@./AGENTS.md\n-->\nNo active import.\n');
    writeFile(f4HtmlComment, 'AGENTS.md', '# Agents\nReal instructions.\n');
    const stF4Comment = runVaultStatus({ vault: r12Vault, auditRules: true, ruleRoot: f4HtmlComment });
    assert.equal(stF4Comment.rule_audit.coexistence_warnings.length, 1);
    assert.equal(stF4Comment.rule_audit.coexistence_warnings[0].code, 'CLAUDE_AGENTS_UNLINKED_COEXISTENCE');

    // ------------------------------------------------------------------
    // 11) v2 Finding 5: YAML Frontmatter Sensitive Literal Leak Detection (Zero Secret Echo)
    // ------------------------------------------------------------------
    const f5FmWs = path.join(tmp, 'v2-f5-fm-leak');
    writeFile(
      f5FmWs,
      'fm-leak.md',
      [
        '---',
        'title: Frontmatter Leak Test',
        'author_path: /Users/alice/secret',
        'api_key: sk-proj-1234567890abcdef123456',
        '---',
        '# Body',
        'Clean body text.',
      ].join('\n'),
    );
    const f5FmChk = checkAndTrack({ targetDir: f5FmWs });
    assert.equal(f5FmChk.exitCode, 0);
    assert.equal(f5FmChk.result.verdict, 'full_pass');
    const f5Warns = f5FmChk.result.warnings.filter((w) => w.code === 'SENSITIVE_LITERAL_LEAK');
    assert.ok(f5Warns.some((w) => w.line === 3 && w.message.includes('rule: local_home_path')));
    assert.ok(f5Warns.some((w) => w.line === 4 && w.message.includes('rule: secret_token')));
    const f5AllMsg = f5Warns.map((w) => w.message).join('\n');
    assert.equal(f5AllMsg.includes('/Users/alice/secret'), false);
    assert.equal(f5AllMsg.includes('sk-proj-1234567890abcdef123456'), false);

    const f5FmSafeWs = path.join(tmp, 'v2-f5-fm-safe');
    writeFile(
      f5FmSafeWs,
      'fm-safe.md',
      [
        '---',
        'title: Safe Frontmatter',
        'owner_path: ~/workspace/docs',
        'api_key: YOUR_API_KEY_HERE',
        '---',
        '# Body',
        'Clean body text.',
      ].join('\n'),
    );
    const f5SafeChk = checkAndTrack({ targetDir: f5FmSafeWs });
    assert.equal(f5SafeChk.exitCode, 0);
    assert.equal(f5SafeChk.result.warnings.filter((w) => w.code === 'SENSITIVE_LITERAL_LEAK').length, 0);

    // Final 30/30 runtime emission proof including T23
    const requiredRuntime = CAN_ENFORCE_CHMOD
      ? ALL_30_DIAGNOSTIC_CODES
      : ALL_30_DIAGNOSTIC_CODES.filter((c) => !CHMOD_ONLY_CODES.has(c));
    assert.deepEqual(
      requiredRuntime.filter((c) => !observedCheckCodes.has(c)),
      [],
      'All 30 diagnostic codes must be observed at runtime',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
