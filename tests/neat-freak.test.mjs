import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  TOOL_VERSION,
  isProtectedRulePath,
  classifyDocument,
  runInventory,
  runCheck,
  runSnapshot,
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

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..');
const DOC_TOOL = path.join(REPO_ROOT, 'scripts', 'doc-tool.mjs');
const VAULT_TOOL = path.join(REPO_ROOT, 'scripts', 'vault-tool.mjs');

function makeTmpDir(prefix = 'waa-neat-freak-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(root, rel, content) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function runCli(scriptPath, args, envExtra = {}, input = undefined) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...envExtra },
    input,
  });
}

function withChmod(targetPath, mode, fn) {
  fs.chmodSync(targetPath, mode);
  try {
    return fn();
  } finally {
    try {
      fs.chmodSync(targetPath, 0o755);
    } catch {
      // ignore cleanup error
    }
  }
}

// ============================================================================
// T1: Protected Rules (9 Paths + Env Roots) & Credentials Zero-Read Guard
// ============================================================================
test('T1: 9 project rule paths, symlinked rule parents, env global roots & credentials are zero-read', () => {
  assert.equal(TOOL_VERSION, '4.0.1');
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

    // Credentials blocked vs .env.example allowed
    const envPath = writeFile(tmp, '.env', 'OPENAI_API_KEY=sk-topsecret1234567890\n');
    const envLocal = writeFile(tmp, '.env.local', 'DB_PASS=secret\n');
    const envExample = writeFile(tmp, '.env.example', 'OPENAI_API_KEY=\n');
    const ocJson = writeFile(tmp, 'opencode.json', '{"token":"secret"}\n');
    const keyPath = writeFile(tmp, 'certs/tls.key', 'PRIVATE\n');
    const sshKey = writeFile(tmp, 'keys/id_rsa', 'PRIVATE\n');

    // Parent symlink to protected rule directory
    fs.symlinkSync(path.join(tmp, '.claude'), path.join(tmp, 'policy-link'));
    const viaLink = path.join(tmp, 'policy-link', 'rules', 'c.md');

    // chmod 000 on rule file & dir proves zero open/read during scan
    withChmod(path.join(tmp, 'AGENTS.md'), 0o000, () => {
      withChmod(path.join(tmp, '.claude'), 0o000, () => {
        const chk = runCheck({ targetDir: tmp });
        assert.equal(chk.exitCode, 0);
        assert.equal(chk.result.verdict, 'full_pass');
        assert.equal(chk.result.scanned_doc_count, 1);
        assert.ok(chk.result.excluded_rule_count >= 16);
      });
    });

    // Direct scan or --scope into protected rule dir -> BLOCKED
    const blockedRoot = runCheck({ targetDir: path.join(tmp, '.claude') });
    assert.equal(blockedRoot.exitCode, 1);
    assert.equal(blockedRoot.result.verdict, 'blocked');
    assert.equal(blockedRoot.result.warnings[0].code, 'PROTECTED_RULE_TARGET');
    assert.equal(blockedRoot.result.scanned_doc_count, 0);

    const blockedScope = runCheck({ targetDir: tmp, scope: 'policy-link' });
    assert.equal(blockedScope.exitCode, 1);
    assert.equal(blockedScope.result.warnings[0].code, 'PROTECTED_RULE_TARGET');

    // Snapshot refuses credentials & symlinked rules with 0 bytes read, allows .env.example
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

    // Env-var global roots ($CODEX_HOME, $CLAUDE_CONFIG_DIR, $XDG_CONFIG_HOME)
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
        const chk = runCheck({ targetDir: tmp });
        assert.equal(chk.exitCode, 0);
        assert.equal(chk.result.verdict, 'full_pass');
        const warnCodes = chk.result.warnings.map((w) => w.code);
        assert.ok(warnCodes.includes('ANCHOR_UNVERIFIED_PROTECTED_RULE'));
        assert.ok(warnCodes.includes('PROTECTED_RULE_UNSTATTABLE'));
      });
    });

    // Missing protected target still reports BROKEN_LINK
    writeFile(tmp, 'guide.md', '# Guide\nSee [missing](./CLAUDE.md).\n');
    const missChk = runCheck({ targetDir: tmp });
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

    const chk = runCheck({ targetDir: tmp });
    assert.equal(chk.exitCode, 1);
    assert.equal(chk.result.verdict, 'failed');
    const branchErrs = chk.result.errors.filter((e) => e.file === 'branch.md');
    const techLines = branchErrs.filter((e) => e.code === 'VIBE_MAP_UPPER_TECH_LITERAL').map((e) => e.line);
    assert.equal(techLines.length, 9, `Expected all 9 independent upper-zone literal lines caught, got: ${JSON.stringify(branchErrs)}`);
    assert.ok(branchErrs.some((e) => e.code === 'VIBE_MAP_UPPER_LINK'));
    assert.equal(chk.result.errors.filter((e) => e.file === 'trunk.md').length, 0);

    // Fix branch upper zone -> full_pass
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
    const clean = runCheck({ targetDir: tmp });
    assert.equal(clean.exitCode, 0);
    assert.equal(clean.result.verdict, 'full_pass');

    // Missing stopline on branch -> VIBE_MAP_MISSING_STOPLINE error
    writeFile(tmp, 'branch.md', '# 专题分枝\n<!-- doc-vibe-map\n角色与主权：专题分枝\n-->\n没有停视线。\n');
    const noStop = runCheck({ targetDir: tmp });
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
    const pass = runCheck({ targetDir: tmp });
    assert.equal(pass.exitCode, 0);
    assert.equal(pass.result.verdict, 'full_pass');

    writeFile(tmp, 'a.md', '# Doc\n## S0 · 检查项\n错误单横杠：[bad](#s0-检查项)。\n');
    const fail = runCheck({ targetDir: tmp });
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

    const chk = runCheck({ targetDir: tmp });
    assert.equal(chk.exitCode, 0);
    assert.equal(chk.result.verdict, 'full_pass');
    assert.equal(chk.result.scanned_doc_count, 1);
    assert.equal(chk.result.archive_file_count, 1);

    // --scope pointing directly into archive dir reads 0 bodies
    const scopedArchive = runCheck({ targetDir: tmp, scope: '过程文件' });
    assert.equal(scopedArchive.exitCode, 2);
    assert.equal(scopedArchive.result.verdict, 'partial_pass');
    assert.equal(scopedArchive.result.scanned_doc_count, 0);

    // Percent-encoded and ../ archive links are caught as PROCESS_ARCHIVE_LINK
    writeFile(
      tmp,
      'sub/doc2.md',
      [
        '# Sub',
        'See [enc](../%E8%BF%87%E7%A8%8B%E6%96%87%E4%BB%B6/draft.md).',
        'See [rel](../过程文件/draft.md).',
      ].join('\n'),
    );
    const badArchive = runCheck({ targetDir: tmp });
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

    const exact = runCheck({ targetDir: tmp, maxScan: 3 });
    assert.equal(exact.exitCode, 0);
    assert.equal(exact.result.verdict, 'full_pass');
    assert.equal(exact.result.coverage, 'complete');

    const inv = runInventory({ targetDir: tmp, maxScan: 3, maxDisplay: 1 });
    assert.equal(inv.result.scanned_doc_count, 3);
    assert.equal(inv.result.displayed_doc_count, 1);
    assert.equal(inv.result.display_truncated, true);

    writeFile(tmp, 'd4.md', '# 4\n');
    const overflow = runCheck({ targetDir: tmp, maxScan: 3 });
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

  // Layer 2: handoff filename with spec title vs real live handoff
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
    // Multi-single docs coexist without requiring a trunk
    writeFile(tmp, 's1.md', '# S1\n<!-- doc-vibe-map\n角色：单篇\n-->\n上区\n---\n<a id="baseline"></a>\n');
    writeFile(tmp, 's2.md', '# S2\n<!-- doc-vibe-map\n角色：单篇\n-->\n上区\n---\n<a id="baseline"></a>\n');
    const standalone = runCheck({ targetDir: tmp });
    assert.equal(standalone.exitCode, 0);
    assert.equal(standalone.result.baseline_summary.doc_topology, 'standalone_docs');

    // Add branch + handoff with forbidden baseline + reverse link
    writeFile(tmp, 'branch.md', '# B\n<!-- doc-vibe-map\n角色：分枝\n-->\n上区\n---\n[h](./handoff.md)\n<a id="baseline"></a>\n');
    writeFile(tmp, 'handoff.md', '# H\n<!-- doc-vibe-map\n角色：Handoff\n-->\n<a id="baseline"></a>\n- [ ] todo\n');
    const bad = runCheck({ targetDir: tmp });
    assert.equal(bad.exitCode, 1);
    const codes = new Set(bad.result.errors.map((e) => e.code));
    assert.ok(codes.has('MISSING_TRUNK'));
    assert.ok(codes.has('MISPLACED_BASELINE'));
    assert.ok(codes.has('HANDOFF_FORBIDDEN_BASELINE'));
    assert.ok(codes.has('VIBE_MAP_REVERSE_HANDOFF'));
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

    const chk = runCheck({ targetDir: tmp, retired: ['old_cmd_v1'] });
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

    // Mutate cfg2 -> C2 (固定历史快照) still executable, C3 skipped by HAS_ANNOTATION -> T2 blocked!
    writeFile(tmp, 'cfg2.txt', 'flag=off\n');
    const pre = runVerify({ targetDir: tmp, proposal: propPath });
    assert.equal(pre.exitCode, 0);
    assert.deepEqual(pre.result.executable_items.map((x) => x.id), ['C1', 'C2']);
    assert.equal(pre.result.skipped_items.length, 1);
    assert.equal(pre.result.skipped_items[0].id, 'C3');
    assert.ok(pre.result.skipped_items[0].reasons.includes('HAS_ANNOTATION'));
    assert.deepEqual(pre.result.eligible_handoff_todos, ['T1']);
    assert.equal(pre.result.approved_section4_items.length, 1);
    assert.equal(pre.result.approved_rule_cards.length, 1);

    // Perform write to a.md (shrinks by 1 line) and b.md, update handoff for T1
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

    // Drift cfg1 after writing a.md -> a.md evidence_valid=false while b.md remains evidence_valid=true (per-file attribution!)
    writeFile(tmp, 'cfg1.txt', 'mode=C\n');
    const afterDrift = runVerify({
      targetDir: tmp,
      proposal: propPath,
      after: true,
      expect: [
        `a.md@${hA.sha256_12}->${pA.sha256_12}`,
        `b.md@${hB.sha256_12}->${pB.sha256_12}`,
      ],
    });
    assert.equal(afterDrift.exitCode, 1);
    const v2 = Object.fromEntries(afterDrift.result.views.view2_files.map((f) => [f.path, f]));
    assert.equal(v2['a.md'].evidence_valid, false);
    assert.equal(v2['b.md'].evidence_valid, true);

    // Direct --expect mode without proposal
    const direct = runVerify({ targetDir: tmp, expect: [`b.md@${pB.sha256_12}`], after: true });
    assert.equal(direct.exitCode, 0);

    // Regression: --after + --proposal without --expect MUST fail (never false-green unwritten or ready_to_close)
    const afterNoExp = runVerify({ targetDir: tmp, proposal: propPath, after: true });
    assert.equal(afterNoExp.exitCode, 1);
    assert.equal(afterNoExp.result.verdict, 'failed');
    assert.ok(afterNoExp.result.views.view1_items.every((i) => i.status === 'skipped'));
    assert.ok(afterNoExp.result.views.view3_handoff_todos.every((t) => t.status === 'blocked'));

    // Regression: --after under maxScan truncation MUST return partial_pass (exitCode 2), never exitCode 0
    writeFile(tmp, 'cfg1.txt', 'mode=B\n');
    const afterTrunc = runVerify({
      targetDir: tmp,
      proposal: propPath,
      after: true,
      maxScan: 1,
      expect: [`a.md@${hA.sha256_12}->${pA.sha256_12}`, `b.md@${hB.sha256_12}->${pB.sha256_12}`],
    });
    assert.equal(afterTrunc.exitCode, 2);
    assert.equal(afterTrunc.result.verdict, 'partial_pass');

    // Regression: pre-write rejects S1/S2 path mismatch, missing S2 entry, missing target/evidence snapshots, multiline note; --after rejects half-written multi-target item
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
  assert.equal(VAULT_TOOL_VERSION, '4.0.1');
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

    // Unbound fallback -> draft_not_persisted (状态：暂未入库)
    const unbound = runVaultCapture(sampleCard, { configDir: cfgDir });
    assert.equal(unbound.exitCode, 0);
    assert.equal(unbound.status, 'draft_not_persisted');
    assert.ok(unbound.markdown.includes('状态: "暂未入库"'));

    // Hard redaction rejects local home paths (including Chinese-adjacent) & secret tokens/env assignments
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

    // Protected path refused for init
    const refusedInit = runVaultInit(path.join(tmp, '.claude', 'vault'), { configDir: cfgDir });
    assert.equal(refusedInit.exitCode, 1);
    assert.equal(refusedInit.error_code, 'PROTECTED_PATH');

    // Init + bind + pointer conflict protection
    const init1 = runVaultInit(vaultDir, { bind: true, configDir: cfgDir });
    assert.equal(init1.exitCode, 0);
    assert.equal(init1.status, 'initialized_and_bound');
    const conflict = runVaultInit(altVault, { bind: true, configDir: cfgDir });
    assert.equal(conflict.exitCode, 1);
    assert.equal(conflict.status, 'pointer_conflict');
    assert.equal(resolveVaultConfig({ configDir: cfgDir }).vault_root, fs.realpathSync(vaultDir));

    // Malformed manual sibling card does NOT lock valid captures
    writeFile(vaultDir, '01-待聚合素材/R-manual-broken.md', '# Hand edited note without frontmatter\n');

    // Persist + cross-session whitespace-normalized exact_retry + duplicate_fact_candidate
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

    // Linked followup card shares root -> root_event_count stays 1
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

    // Close deferred keeps cards in 01/; close adopted moves cards atomically to 02/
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
        summary: '已在 v4.0.0 脚本层闭合',
        diff_or_note: '跳过 YAML frontmatter 并拦截上区反引号',
        verification: 'T3 正反例通过',
        revisit_trigger: '出现合法文档误报时重审',
      },
      { configDir: cfgDir },
    );
    assert.equal(adoptClose.exitCode, 0);
    assert.equal(adoptClose.moved_cards.length, 2);

    // Regression: close rejects nonexistent card_ids without writing orphan RE-* & rejects conflicting decision_key payload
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

    // CLI template + version check via child process
    const cliTpl = runCli(VAULT_TOOL, ['template', 'card'], { WAA_NEAT_FREAK_CONFIG_DIR: cfgDir });
    assert.equal(cliTpl.status, 0);
    assert.ok(cliTpl.stdout.includes('格式: "规则素材卡/1"'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// T12: Repository Self-Consistency Gate (13 Files, 0 /Users/, 25 Codes Parity, Upstream Index)
// ============================================================================
test('T12: waa-neat-freak repo has exact 13 files, 0 /Users/ leaks, 25/25 code parity & neat-freak upstream index', () => {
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

  // Zero hardcoded local user paths across all 13 files (excluding this test's own synthetic string check)
  const localPathRe = /\/[U]sers\/[A-Za-z0-9._-]+\//;
  for (const rel of actualFiles) {
    if (rel === 'tests/neat-freak.test.mjs') continue;
    const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(localPathRe.test(text), false, `Found local user path in ${rel}`);
  }

  // SKILL.md manual three-lock & length discipline
  const skillMd = fs.readFileSync(path.join(REPO_ROOT, 'SKILL.md'), 'utf8');
  assert.ok(skillMd.split(/\r?\n/).length <= 105);
  assert.ok(skillMd.includes('disable-model-invocation: true'));
  assert.ok(skillMd.includes('MANUAL-ONLY.'));
  assert.ok(skillMd.includes('UPGRADE.md'));

  // Upstream dependency index for neat-freak present in both UPGRADE.md and UPSTREAM-BASELINE.md
  const upgradeMd = fs.readFileSync(path.join(REPO_ROOT, 'UPGRADE.md'), 'utf8');
  const baselineMd = fs.readFileSync(path.join(REPO_ROOT, 'UPSTREAM-BASELINE.md'), 'utf8');
  assert.ok(upgradeMd.includes('neat-freak') && upgradeMd.includes('KKKKhazix/khazix-skills'));
  assert.ok(baselineMd.includes('e9a59f44cf255b2397392a37433be78f524171bd') && baselineMd.includes('~/.cc-switch/skills/neat-freak'));

  // 25/25 diagnostic code parity between scripts/doc-tool.mjs and references/proposal-and-gate.md
  const expectedCodes = [
    'BROKEN_LINK', 'BROKEN_ANCHOR', 'MISSING_BASELINE', 'DUPLICATE_BASELINE', 'MISPLACED_BASELINE',
    'MISSING_TRUNK', 'HANDOFF_FORBIDDEN_BASELINE', 'PROCESS_ARCHIVE_LINK', 'VIBE_MAP_REVERSE_HANDOFF',
    'UNREADABLE_FILE', 'VIBE_MAP_MISSING_STOPLINE', 'VIBE_MAP_UPPER_LINK', 'VIBE_MAP_UPPER_TECH_LITERAL',
    'RETIRED_TERM_RESIDUE', 'UNKNOWN_CONTRACT_ROLE', 'ENTRY_UNREADABLE', 'ENTRY_NOT_DIRECTORY',
    'INVALID_SCOPE', 'PROTECTED_RULE_TARGET', 'ANCHOR_UNVERIFIED_PROTECTED_RULE',
    'PROTECTED_RULE_UNSTATTABLE', 'LINK_TO_UNCONFIRMED_HANDOFF_CANDIDATE', 'VIBE_MAP_EXTRA_HTML_ANCHOR',
    'STANDALONE_BASELINE_IN_TREE', 'MISSING_REFERENCED_PATH',
  ];
  const docToolSrc = fs.readFileSync(DOC_TOOL, 'utf8');
  const gateMd = fs.readFileSync(path.join(REPO_ROOT, 'references', 'proposal-and-gate.md'), 'utf8');
  for (const code of expectedCodes) {
    assert.ok(docToolSrc.includes(`'${code}'`), `Missing code ${code} in doc-tool.mjs`);
    assert.ok(gateMd.includes(`\`${code}\``), `Missing code ${code} in references/proposal-and-gate.md`);
  }

  // Self-check repo with doc-tool.mjs check -> full_pass (portable when installed under protected global roots like ~/.gemini)
  if (isProtectedRulePath(REPO_ROOT)) {
    const blockedSelf = runCheck({ targetDir: REPO_ROOT });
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
      const selfChk = runCheck({ targetDir: tmpCopy });
      assert.equal(selfChk.exitCode, 0);
      assert.equal(selfChk.result.verdict, 'full_pass');
      assert.equal(selfChk.result.errors.length, 0);
      assert.equal(selfChk.result.warnings.length, 0);
    } finally {
      fs.rmSync(tmpCopy, { recursive: true, force: true });
    }
  } else {
    const selfChk = runCheck({ targetDir: REPO_ROOT });
    assert.equal(selfChk.exitCode, 0);
    assert.equal(selfChk.result.verdict, 'full_pass');
    assert.equal(selfChk.result.errors.length, 0);
    assert.equal(selfChk.result.warnings.length, 0);
  }
});
