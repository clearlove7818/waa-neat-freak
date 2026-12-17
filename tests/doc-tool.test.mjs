import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  TOOL_VERSION,
  classifyHeader,
  classifyDocument,
  isProtectedRulePath,
  runInventory,
  runCheck,
  runSnapshot,
} from '../scripts/doc-tool.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.resolve(__dirname, '../scripts/doc-tool.mjs');

const WAA_ENGINEERING_README_HEADER_FIXTURE = [
  '# waa-engineering',
  '<!-- doc-vibecoding',
  '职责与边界：本文件为 waa-engineering 公共仓库活文档树干，唯一维护全局基线与当前状态、23 文件目录布局、四项技能分工与门禁契约、六维人机协同与子代理调度、核心工程防呆、可选物理私人经验库契约及演进红线；零代码使用者的积木式 Prompt、日常话术与操作指南归属分枝 docs/使用教程.md，上游归属与许可原文归属 THIRD_PARTY_NOT_ICES.md。',
  '现行真相与历史：§1–§3 为 4A 现行态（随版本交付原地刷新）；§4 为 4B 演进与防重踩记录（严格时间倒序顶置追加）；§5 为许可、致谢与外部参考定义。',
  '维护自检：写前重读磁盘最新稿；全局基线仅在本文件 #baseline 单槽维护。',
  '-->',
  '',
  '正文。',
].join('\n');

function makeTempDir(prefix = 'waa-neat-freak-v3-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(filePath, content = '') {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function runCli(args, envOverrides = {}) {
  return spawnSync(process.execPath, [TOOL, ...args], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: envOverrides.HOME ?? os.tmpdir(),
      ...envOverrides,
    },
  });
}

function makeContractDoc(headerLines) {
  return `# 测试文档\n<!-- doc-vibe-map\n${headerLines.join('\n')}\n-->\n正文。\n`;
}

// ============================================================================
// 1. GPT R9 Issue 1 (Condition 2): Leading Conjunction Inside Paren With Non-Empty Outer Bridge
// ============================================================================

test('1. Closes GPT R9 Issue 1: all 5 table rows + conj variants resolve to identity_unconfirmed, without breaking outer-boundary guards', () => {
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
    // Symmetric conj placement before paren / after paren / inner-tail / double paren (dev-clean-reviewer #2)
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
    const doc = makeContractDoc([
      '角色：活交接',
      `职责与边界：仅保留历史，不再是${tail}`,
    ]);
    const res = classifyHeader(doc);
    assert.equal(
      res.role,
      'identity_unconfirmed',
      `Expected identity_unconfirmed for tail "${tail}", got ${res.role} (${res.reason})`,
    );
    assert.equal(res.identity_status, 'unconfirmed');
    assert.ok(res.negated_roles_full.includes('live_handoff'), `Expected live_handoff negated for "${tail}"`);
  }

  // Safety boundaries: empty outer bridge + leading conj must NOT over-expand;
  // Branch β forbids trailing conj on outerBridge; outer right paren followed by conj->ROLE must seal with '；'
  const safeCases = [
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

  for (const [line, expectedRole] of safeCases) {
    const res = classifyHeader(makeContractDoc([line]));
    assert.equal(
      res.role,
      expectedRole,
      `Expected ${expectedRole} for "${line}", got ${res.role} (${res.reason}, negated=${res.negated_roles_full})`,
    );
    assert.equal(res.identity_status, 'confirmed');
  }
});

// ============================================================================
// 2. R6/R7/R8/R9 Comprehensive Self-Negation, Parentheses, English, Conflicts & Anti-False-Positive Matrix
// ============================================================================

test('2. Handles R6/R7/R8/R9 full self-negation matrix (brackets, nesting, 专属/即时, English articles/boundaries, trailing notes, single/double-line)', () => {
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
    const doc = makeContractDoc([
      '角色：活交接',
      `职责与边界：仅保留历史，${clause}`,
    ]);
    const res = classifyHeader(doc);
    assert.equal(
      res.role,
      'identity_unconfirmed',
      `Expected identity_unconfirmed for double-line "${clause}", got ${res.role} (${res.reason})`,
    );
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
    assert.equal(
      res.role,
      'identity_unconfirmed',
      `Expected identity_unconfirmed for ${JSON.stringify(lines)}, got ${res.role} (${res.reason})`,
    );
  }
});

test('3. Protects all anti-false-positive examples, 7 legacy test headers, and real waa-engineering/README.md', () => {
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
    // 7 original legacy test headers (4 from audit-inventory.test.mjs + 3 from check-doc-health.test.mjs)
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
    assert.equal(
      res.role,
      expected,
      `Expected ${expected} for "${line}", got ${res.role} (${res.reason}, negated=${res.negated_roles_full})`,
    );
    assert.equal(res.identity_status, 'confirmed');
  }

  // Self-contained fixture of waa-engineering/README.md real contract header (zero machine-local paths)
  const realRes = classifyHeader(WAA_ENGINEERING_README_HEADER_FIXTURE);
  assert.equal(realRes.role, 'trunk');
  assert.equal(realRes.identity_status, 'confirmed');
});

// ============================================================================
// 3. 9 Protected Rule Paths (Original / Nested / Uppercase) + Real chmod 000 Zero-Read Proof
// ============================================================================

test('4. Hard-excludes all 9 protected rule paths (original/nested/uppercase) and proves zero-read via chmod 000 in inventory & check', () => {
  const nineProtected = [
    'AGENTS.md',
    'AGENTS.override.md',
    'CLAUDE.md',
    'CLAUDE.local.md',
    '.claude/CLAUDE.md',
    'GEMINI.md',
    '.agents/rules/style.md',
    '.agent/rules/style.md',
    '.claude/rules/style.md',
  ];

  for (const p of nineProtected) {
    assert.equal(isProtectedRulePath(p), true, `Original must match: ${p}`);
    assert.equal(isProtectedRulePath(`sub/deep/${p}`), true, `Nested must match: sub/deep/${p}`);
    assert.equal(
      isProtectedRulePath(`SUB/DEEP/${p.toUpperCase()}`),
      true,
      `Nested uppercase must match: SUB/DEEP/${p.toUpperCase()}`,
    );
  }
  assert.equal(isProtectedRulePath('guide.md'), false);
  assert.equal(isProtectedRulePath('docs/rules/guide.md'), false);
  assert.equal(isProtectedRulePath('docs/CLAUDE_notes.md'), false);

  // Real filesystem isolation + chmod 000 zero-read proof
  const root = makeTempDir();
  const fakeHome = path.join(root, 'fake-home');
  const proj = path.join(root, 'proj');
  const chmodTargets = [];
  try {
    // 4-client global roots inside fakeHome (must never be read or leaked)
    writeFile(path.join(fakeHome, '.gemini', 'AGENTS.md'), 'GLOBAL_GEMINI_SECRET\n');
    writeFile(path.join(fakeHome, '.claude', 'CLAUDE.md'), 'GLOBAL_CLAUDE_SECRET\n');
    writeFile(path.join(fakeHome, '.codex', 'AGENTS.md'), 'GLOBAL_CODEX_SECRET\n');
    writeFile(path.join(fakeHome, '.config', 'opencode', 'opencode.json'), '{"secret":"OC_SECRET"}\n');

    // All 9 protected rule paths inside proj (some nested, some uppercase)
    const claudeFile = path.join(proj, 'CLAUDE.md');
    const agentRuleFile = path.join(proj, '.agent', 'rules', 'style.md');
    writeFile(path.join(proj, 'AGENTS.md'), 'SECRET_AGENTS\n# Rule\n');
    writeFile(path.join(proj, 'sub', 'AGENTS.OVERRIDE.MD'), 'SECRET_OVERRIDE\n');
    writeFile(claudeFile, 'SECRET_CLAUDE_UNREADABLE\n## section-1\n');
    writeFile(path.join(proj, 'CLAUDE.local.md'), 'SECRET_CLAUDE_LOCAL\n');
    writeFile(path.join(proj, '.claude', 'CLAUDE.md'), 'SECRET_DOT_CLAUDE\n');
    writeFile(path.join(proj, 'nested', 'GEMINI.md'), 'SECRET_GEMINI\n');
    writeFile(path.join(proj, '.agents', 'rules', 'r1.md'), 'SECRET_AGENTS_RULES\n');
    writeFile(agentRuleFile, 'SECRET_AGENT_RULES\n## 规则一\n');
    writeFile(path.join(proj, '.claude', 'rules', 'r3.md'), 'SECRET_CLAUDE_RULES\n');

    // Symlink pointing to chmod-000 CLAUDE.md
    fs.symlinkSync(claudeFile, path.join(proj, 'alias-claude.md'));

    // Make CLAUDE.md and .agent/rules/style.md strictly unreadable (chmod 000)
    fs.chmodSync(claudeFile, 0o000);
    chmodTargets.push(claudeFile);
    fs.chmodSync(agentRuleFile, 0o000);
    chmodTargets.push(agentRuleFile);

    // Ordinary business doc linking to chmod-000 protected rules (with & without anchors) + missing rule + valid doc
    writeFile(
      path.join(proj, 'guide.md'),
      [
        '# 业务指南',
        '见 [规则带锚点](./CLAUDE.md#section-1)。',
        '见 [规则无锚点](./CLAUDE.md)。',
        '见 [嵌套规则带锚点](./.agent/rules/style.md#规则一)。',
        '见 [软链规则带锚点](./alias-claude.md#section-1)。',
        '见 [不存在规则](./AGENTS.override.md#missing)。',
        '见 [正常文档](./ok.md#章节)。',
      ].join('\n'),
    );
    writeFile(path.join(proj, 'ok.md'), '# 正常\n## 章节\n内容。\n');

    // Run inventory via CLI with fake HOME
    const invRes = runCli(['inventory', proj, '--json'], { HOME: fakeHome });
    assert.equal(invRes.status, 0, invRes.stderr);
    const inv = JSON.parse(invRes.stdout);
    assert.equal(inv.tool_version, TOOL_VERSION);
    assert.equal(inv.command, 'inventory');
    assert.equal(inv.coverage, 'complete');
    assert.equal(inv.scanned_doc_count, 2, 'only guide.md and ok.md should be scanned');
    assert.ok(inv.excluded_rule_count >= 8, `expected >= 8 excluded rules, got ${inv.excluded_rule_count}`);
    assert.deepEqual(inv.docs.map((d) => d.path).sort(), ['guide.md', 'ok.md']);
    assert.ok(!invRes.stdout.includes('SECRET_'));

    // Run check via CLI: MUST NOT attempt readFile on chmod-000 CLAUDE.md / style.md!
    const chkRes = runCli(['check', proj, '--json'], { HOME: fakeHome });
    assert.equal(chkRes.status, 1); // because AGENTS.override.md at root does not exist -> BROKEN_LINK
    const chk = JSON.parse(chkRes.stdout);
    assert.equal(chk.verdict, 'failed');
    assert.equal(chk.scanned_doc_count, 2);

    const brokenLinks = chk.errors.filter((e) => e.code === 'BROKEN_LINK');
    assert.equal(brokenLinks.length, 1);
    assert.ok(brokenLinks[0].message.includes('AGENTS.override.md'));
    assert.equal(chk.errors.filter((e) => e.code === 'BROKEN_ANCHOR').length, 0);

    const unverifiedWarns = chk.warnings.filter((w) => w.code === 'ANCHOR_UNVERIFIED_PROTECTED_RULE');
    assert.equal(
      unverifiedWarns.length,
      3,
      `Expected 3 ANCHOR_UNVERIFIED_PROTECTED_RULE warnings (CLAUDE.md, .agent/rules/style.md, alias-claude.md), got ${JSON.stringify(unverifiedWarns)}`,
    );
  } finally {
    for (const f of chmodTargets) {
      try {
        fs.chmodSync(f, 0o644);
      } catch {}
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ============================================================================
// 4. --archive-dir Pruning + Encoded & Relative Archive Links (No False Positive on 过程文件说明.md)
// ============================================================================

test('5. Prunes --archive-dir without reading, blocks Chinese/percent-encoded/parent archive links, and spares 过程文件说明.md', () => {
  const root = makeTempDir();
  const ws = path.join(root, 'ws');
  const docs = path.join(ws, 'docs');
  const chmodTargets = [];
  try {
    // Archive files inside docs/过程文件 and sibling ws/过程文件 and custom archive
    const unreadableArchive = path.join(docs, '过程文件', 'draft.md');
    writeFile(unreadableArchive, '# 草稿\nNEVER_READ\n');
    fs.chmodSync(unreadableArchive, 0o000);
    chmodTargets.push(unreadableArchive);

    writeFile(path.join(docs, '过程文件', '.DS_Store'), 'junk');
    writeFile(path.join(docs, '过程文件', 'AGENTS.md'), 'RULE_IN_ARCHIVE');
    writeFile(path.join(docs, 'custom-arch', 'old.md'), '# old\n');
    writeFile(path.join(ws, '过程文件', 'sibling.md'), '# sibling\n');

    // Ordinary file whose basename starts with 过程文件 must NOT be flagged
    writeFile(path.join(docs, '过程文件说明.md'), '# 过程文件说明\n## 约定\n正常业务文档。\n');
    writeFile(
      path.join(docs, 'sub', 'guide.md'),
      [
        '# 子目录指南',
        '<!-- doc-vibe-map',
        '角色：单篇；子目录说明',
        '-->',
        '合法链接：[说明](../过程文件说明.md#约定)',
        '非法中文：[草稿1](../过程文件/draft.md)',
        '非法编码：[草稿2](../%E8%BF%87%E7%A8%8B%E6%96%87%E4%BB%B6/draft.md)',
        '非法自定义归档：[旧档](../custom-arch/old.md)',
      ].join('\n'),
    );
    writeFile(
      path.join(docs, 'root-doc.md'),
      [
        '# 根文档',
        '非法上级归档：[兄弟归档](../过程文件/sibling.md)',
      ].join('\n'),
    );

    const inv = runInventory({ targetDir: docs, archiveDirs: ['custom-arch'] });
    assert.equal(inv.ok, true);
    assert.equal(inv.result.scanned_doc_count, 3, 'docs scanned: 过程文件说明.md, root-doc.md, sub/guide.md');
    assert.equal(inv.result.archive_file_count, 2, 'draft.md + custom-arch/old.md (excluding .DS_Store & AGENTS.md)');
    assert.equal(inv.result.excluded_rule_count, 0, 'archive-internal AGENTS.md must stay zero-read without polluting active excluded_rule_count');

    const chk = runCheck({ targetDir: docs, archiveDirs: ['custom-arch'] });
    assert.equal(chk.result.verdict, 'failed');
    assert.equal(chk.exitCode, 1);
    const archiveErrs = chk.result.errors.filter((e) => e.code === 'PROCESS_ARCHIVE_LINK');
    assert.equal(archiveErrs.length, 4, `Expected 4 archive link errors, got ${JSON.stringify(archiveErrs)}`);
    assert.ok(!archiveErrs.some((e) => e.message.includes('过程文件说明.md')));
    assert.equal(chk.result.errors.filter((e) => e.code === 'BROKEN_LINK').length, 0);
    assert.equal(chk.result.errors.filter((e) => e.code === 'BROKEN_ANCHOR').length, 0);
  } finally {
    for (const f of chmodTargets) {
      try {
        fs.chmodSync(f, 0o644);
      } catch {}
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ============================================================================
// 5. max_scan + 1 Probe (2/3/4 docs with --max-scan 3) & --max-display 2 Decoupling
// ============================================================================

test('6. max_scan + 1 probe distinguishes 2/3 (complete) vs 4 (partial) and decouples --max-display from role discovery', () => {
  const root = makeTempDir();
  try {
    // Protected rules & archive files must NOT consume --max-scan budget
    writeFile(path.join(root, 'CLAUDE.md'), '# rule\n');
    writeFile(path.join(root, '过程文件', 'd1.md'), '# archive 1\n');
    writeFile(path.join(root, '过程文件', 'd2.md'), '# archive 2\n');

    writeFile(path.join(root, 'a-doc.md'), '# A\n');
    writeFile(path.join(root, 'b-doc.md'), '# B\n');

    // 2 docs with max-scan 3 -> complete
    const inv2 = runInventory({ targetDir: root, maxScan: 3 });
    assert.equal(inv2.result.coverage, 'complete');
    assert.deepEqual(inv2.result.coverage_gaps, []);
    assert.equal(inv2.result.scanned_doc_count, 2);

    // Add 3rd doc (a live handoff sorted last!) -> still complete at exact cap 3!
    writeFile(
      path.join(root, 'z-handoff.md'),
      '# 交接\n<!-- doc-vibe-map\n角色：活交接\n-->\n- [ ] 待办\n',
    );
    const inv3 = runInventory({ targetDir: root, maxScan: 3, maxDisplay: 2 });
    assert.equal(inv3.result.coverage, 'complete');
    assert.deepEqual(inv3.result.coverage_gaps, []);
    assert.equal(inv3.result.scanned_doc_count, 3);
    assert.equal(inv3.result.displayed_doc_count, 2);
    assert.equal(inv3.result.display_truncated, true);
    assert.equal(inv3.result.docs.length, 3);
    assert.deepEqual(inv3.result.handoffs, ['z-handoff.md'], '3rd doc beyond --max-display 2 must still be classified');

    // Also verify CLI human text output truncates doc rows to 2 while still showing z-handoff.md in ## handoffs
    const cliText = runCli(['inventory', root, '--max-scan', '3', '--max-display', '2']);
    assert.equal(cliText.status, 0);
    assert.ok(cliText.stdout.includes('display_truncated=true'));
    assert.ok(cliText.stdout.includes('z-handoff.md'));

    // Check with 3 docs at max-scan 3 -> full_pass (exit 0)
    const chk3 = runCli(['check', root, '--max-scan', '3', '--json']);
    assert.equal(chk3.status, 0);
    assert.equal(JSON.parse(chk3.stdout).verdict, 'full_pass');

    // Add 4th doc -> max_scan + 1 probe triggers overflow -> partial / partial_pass (exit 2)
    writeFile(path.join(root, 'c-doc.md'), '# C\n');
    const inv4 = runInventory({ targetDir: root, maxScan: 3 });
    assert.equal(inv4.result.coverage, 'partial');
    assert.ok(inv4.result.coverage_gaps.includes('truncated_at_scan_cap'));
    assert.equal(inv4.result.scanned_doc_count, 3);

    const chk4 = runCli(['check', root, '--max-scan', '3', '--json']);
    assert.equal(chk4.status, 2);
    const chk4Json = JSON.parse(chk4.stdout);
    assert.equal(chk4Json.verdict, 'partial_pass');
    assert.equal(chk4Json.coverage, 'partial');
    assert.ok(chk4Json.coverage_gaps.includes('truncated_at_scan_cap'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ============================================================================
// 6. Layer 2 Unheadered Handoff Spec vs Live Handoff & Reverse-Link Protection
// ============================================================================

test('7. Distinguishes unheadered 交接规范.md vs live 交接.md mechanically and avoids false reverse-handoff errors', () => {
  // Direct unit checks of Layer 2 & Layer 3
  assert.equal(
    classifyDocument('交接规范.md', '# 交接规范\n- [ ] 检查清单\n').role,
    'identity_unconfirmed',
  );
  assert.equal(
    classifyDocument('交接.md', '# 团队交接规范\n- [ ] 检查清单\n').role,
    'identity_unconfirmed',
  );
  assert.equal(
    classifyDocument('handoff.md', '# Handoff\n- [ ] {{待填任务}}\n**Status**: TBD\n').role,
    'identity_unconfirmed',
  );
  assert.equal(
    classifyDocument('交接.md', '# 交接\n暂无内容。\n').role,
    'identity_unconfirmed',
  );
  assert.equal(
    classifyDocument('交接.md', '# Sprint Retrospective & Handoff\n- [ ] 更新部署流程与规则说明\n').role,
    'live_handoff',
  );
  assert.equal(
    classifyDocument('Order-Processing-Handoff.md', '# Order Processing Handoff\n## Next Steps\nShip v1.\n').role,
    'live_handoff',
  );
  assert.equal(
    classifyDocument('notes.md', '# 普通笔记\n- [ ] 随便写写\n').role,
    'untagged_doc',
  );

  // Full check test: trunk linking to unheadered 交接规范.md must NOT trigger VIBE_MAP_REVERSE_HANDOFF,
  // while linking to confirmed live 交接.md MUST trigger VIBE_MAP_REVERSE_HANDOFF!
  const root = makeTempDir();
  try {
    writeFile(path.join(root, '交接规范.md'), '# 团队交接规范\n说明如何填写交接单。\n');
    writeFile(
      path.join(root, 'trunk.md'),
      '# 总览\n<!-- doc-vibe-map\n角色：树干\n-->\n概览。\n\n---\n<a id="baseline"></a>\n见 [规范](./交接规范.md)。\n',
    );

    const chk1 = runCheck({ targetDir: root });
    assert.equal(chk1.result.errors.filter((e) => e.code === 'VIBE_MAP_REVERSE_HANDOFF').length, 0);
    assert.ok(chk1.result.warnings.some((w) => w.code === 'UNKNOWN_CONTRACT_ROLE'));
    assert.ok(chk1.result.warnings.some((w) => w.code === 'LINK_TO_UNCONFIRMED_HANDOFF_CANDIDATE'));
    assert.equal(chk1.result.verdict, 'blocked');
    assert.equal(chk1.exitCode, 1);

    // Now add a real confirmed live handoff and link to it from trunk
    writeFile(path.join(root, '当前交接.md'), '# 当前交接\n## 待办\n- [ ] 完成上线\n');
    writeFile(
      path.join(root, 'trunk.md'),
      '# 总览\n<!-- doc-vibe-map\n角色：树干\n-->\n概览。\n\n---\n<a id="baseline"></a>\n见 [活交接](./当前交接.md)。\n',
    );
    const chk2 = runCheck({ targetDir: root });
    assert.ok(chk2.result.errors.some((e) => e.code === 'VIBE_MAP_REVERSE_HANDOFF'));
    assert.equal(chk2.result.verdict, 'failed');
    assert.equal(chk2.exitCode, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ============================================================================
// 7. Multi-Single Coexistence, live_handoff Forbidden Baseline, 0/1/2 Baselines, Links/Anchors/Code Strip
// ============================================================================

test('8. Enforces baseline & topology rules (multi-single coexistence, live_handoff forbidden baseline, 0/1/2 baselines, links/anchors/code strip)', () => {
  // 8a: Multiple standalone `single` docs coexist without trunk and each may hold 0 or 1 #baseline
  const rootSingle = makeTempDir();
  try {
    writeFile(
      path.join(rootSingle, 'doc-a.md'),
      '# 单篇A\n<!-- doc-vibe-map\n角色：单篇；模块A\n-->\n摘要。\n\n---\n<a id="baseline"></a>\n## 细节\n见 [单篇B](./doc-b.md#核心流程)。\n',
    );
    writeFile(
      path.join(rootSingle, 'doc-b.md'),
      '# 单篇B\n<!-- doc-vibe-map\n角色：单篇；模块B\n-->\n摘要。\n\n---\n<a id="baseline"></a>\n## 核心流程\n内容。\n```md\n[fake](./missing.md) <a id="baseline"></a>\n```\n行内 `<a id="baseline">` 与 `[fake](./nope.md)`。\n',
    );
    const res = runCheck({ targetDir: rootSingle });
    assert.equal(res.result.verdict, 'full_pass', JSON.stringify(res.result.errors));
    assert.equal(res.exitCode, 0);
    assert.equal(res.result.baseline_summary.doc_topology, 'standalone_docs');
  } finally {
    fs.rmSync(rootSingle, { recursive: true, force: true });
  }

  // 8b: map_tree with 0 baselines -> MISSING_BASELINE
  const root0 = makeTempDir();
  try {
    writeFile(path.join(root0, 'trunk.md'), '# 树干\n<!-- doc-vibe-map\n角色：树干\n-->\n开篇。\n\n---\n无基线。\n');
    const res0 = runCheck({ targetDir: root0 });
    assert.equal(res0.result.verdict, 'failed');
    assert.ok(res0.result.errors.some((e) => e.code === 'MISSING_BASELINE'));
  } finally {
    fs.rmSync(root0, { recursive: true, force: true });
  }

  // 8c: map_tree with 1 baseline on trunk -> full_pass; plus live_handoff with #baseline -> HANDOFF_FORBIDDEN_BASELINE
  const root1 = makeTempDir();
  try {
    writeFile(
      path.join(root1, 'trunk.md'),
      '# 树干\n<!-- doc-vibe-map\n角色：树干\n-->\n开篇。\n\n---\n<a id="baseline"></a>\n见 [分枝](./branch.md#%E6%A0%B8%E5%BF%83)。\n',
    );
    writeFile(
      path.join(root1, 'branch.md'),
      '# 分枝\n<!-- doc-vibe-map\n角色：分枝\n-->\n开篇。\n\n---\n## 核心\n见 [树干](./trunk.md#baseline)。\n',
    );
    const res1 = runCheck({ targetDir: root1 });
    assert.equal(res1.result.verdict, 'full_pass', JSON.stringify(res1.result.errors));
    assert.equal(res1.exitCode, 0);

    // Add live_handoff holding #baseline -> HANDOFF_FORBIDDEN_BASELINE
    writeFile(
      path.join(root1, 'handoff.md'),
      '# 交接\n<!-- doc-vibe-map\n角色：活交接\n-->\n<a id="baseline"></a>\n- [ ] 待办\n',
    );
    const resH = runCheck({ targetDir: root1 });
    assert.equal(resH.result.verdict, 'failed');
    assert.ok(resH.result.errors.some((e) => e.code === 'HANDOFF_FORBIDDEN_BASELINE'));
  } finally {
    fs.rmSync(root1, { recursive: true, force: true });
  }

  // 8d: map_tree with 2 baselines + broken link + broken anchor
  const root2 = makeTempDir();
  try {
    writeFile(
      path.join(root2, 'trunk.md'),
      '# 树干\n<!-- doc-vibe-map\n角色：树干\n-->\n开篇。\n\n---\n<a id="baseline"></a>\n见 [断链](./missing.md) 与 [断锚](./branch.md#nope)。\n',
    );
    writeFile(
      path.join(root2, 'branch.md'),
      '# 分枝\n<!-- doc-vibe-map\n角色：分枝\n-->\n开篇。\n\n---\n<a id="baseline"></a>\n',
    );
    const res2 = runCheck({ targetDir: root2 });
    assert.equal(res2.result.verdict, 'failed');
    const codes = res2.result.errors.map((e) => e.code);
    assert.ok(codes.includes('DUPLICATE_BASELINE'));
    assert.ok(codes.includes('BROKEN_LINK'));
    assert.ok(codes.includes('BROKEN_ANCHOR'));
  } finally {
    fs.rmSync(root2, { recursive: true, force: true });
  }
});

// ============================================================================
// 8. --code-repo (No-Git, 0-Commit Unborn Git, External Git), dev:ino Dedup, .DS_Store, Read-Only
// ============================================================================

test('9. Handles no-Git pure docs, 0-commit unborn Git repo, external --code-repo, dev:ino dedup, .DS_Store exclusion, and stays read-only', () => {
  const root = makeTempDir();
  const pureDocs = path.join(root, 'pure-docs');
  const unbornRepo = path.join(root, 'unborn-repo');
  const extCode = path.join(root, 'ext-code');
  try {
    // Pure docs (no Git) + hardlink dedup + .DS_Store
    writeFile(path.join(pureDocs, 'guide.md'), '# 指南\n正文。\n');
    fs.linkSync(path.join(pureDocs, 'guide.md'), path.join(pureDocs, 'guide-hardlink.md'));
    writeFile(path.join(pureDocs, '.DS_Store'), 'junk');
    writeFile(path.join(pureDocs, 'node_modules', 'pkg', 'README.md'), '# ignore\n');

    const before = fs.readdirSync(pureDocs).sort();
    const invPure = runInventory({ targetDir: pureDocs });
    const after = fs.readdirSync(pureDocs).sort();
    assert.deepEqual(after, before, 'inventory must be strictly read-only');
    assert.equal(invPure.result.code_repo, null);
    assert.equal(invPure.result.scanned_doc_count, 1, 'hardlink duplicate must deduplicate via dev:ino');
    assert.ok(!JSON.stringify(invPure.result).includes('.DS_Store'));

    // 0-commit unborn Git repo (git rev-parse --verify -q HEAD must not crash)
    writeFile(path.join(unbornRepo, 'doc.md'), '# Unborn\n');
    execFileSync('git', ['-C', unbornRepo, 'init', '-q']);
    const invUnborn = runInventory({ targetDir: unbornRepo });
    assert.equal(invUnborn.ok, true);
    assert.equal(invUnborn.result.code_repo.mode, 'same_repo_git');
    assert.equal(invUnborn.result.code_repo.head_sha, 'unborn');

    // External --code-repo with commit + dirty file + .DS_Store
    writeFile(path.join(extCode, 'src', 'app.js'), 'export const x = 1;\n');
    execFileSync('git', ['-C', extCode, 'init', '-q']);
    execFileSync('git', ['-C', extCode, 'config', 'user.email', 'test@example.com']);
    execFileSync('git', ['-C', extCode, 'config', 'user.name', 'Test']);
    execFileSync('git', ['-C', extCode, 'add', 'src/app.js']);
    execFileSync('git', ['-C', extCode, 'commit', '-q', '-m', 'init']);
    writeFile(path.join(extCode, 'src', 'new.js'), 'export const y = 2;\n');
    writeFile(path.join(extCode, '.DS_Store'), 'junk');

    const invExt = runInventory({ targetDir: pureDocs, codeRepo: extCode });
    assert.equal(invExt.ok, true);
    assert.equal(invExt.result.code_repo.mode, 'external_code_repo');
    assert.notEqual(invExt.result.code_repo.head_sha, 'unborn');
    assert.equal(invExt.result.code_repo.changes_source, 'working_tree');
    assert.ok(invExt.result.code_repo.changed_files.some((l) => l.includes('src/new.js')));
    assert.ok(!invExt.result.code_repo.changed_files.some((l) => l.includes('.DS_Store')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ============================================================================
// 9. snapshot Subcommand + 4-State Verdicts & Exit Codes (0/1/2) + CLI Validation
// ============================================================================

test('10. snapshot hashes business docs cleanly and refuses reading protected rule paths (verified with chmod 000)', () => {
  const root = makeTempDir();
  const claudeFile = path.join(root, 'CLAUDE.md');
  try {
    const bizFile = path.join(root, 'biz.md');
    const content = '甲=B';
    writeFile(bizFile, content);
    const expectedSha = crypto.createHash('sha256').update(content, 'utf8').digest('hex');

    writeFile(claudeFile, 'TOP_SECRET_RULE');
    fs.chmodSync(claudeFile, 0o000);

    const missingFile = path.join(root, 'does-not-exist.md');
    const missingRule = path.join(root, 'GEMINI.md');

    const cli = runCli(['snapshot', bizFile, claudeFile, missingFile, missingRule, '--json']);
    assert.equal(cli.status, 0, cli.stderr);
    const out = JSON.parse(cli.stdout);
    assert.equal(out.tool_version, TOOL_VERSION);
    assert.equal(out.command, 'snapshot');
    assert.equal(out.files.length, 4);

    assert.equal(out.files[0].exists, true);
    assert.equal(out.files[0].readable, true);
    assert.equal(out.files[0].protected_rule_refused, false);
    assert.equal(out.files[0].sha256, expectedSha);
    assert.equal(out.files[0].sha256_12, expectedSha.slice(0, 12));
    assert.equal(out.files[0].bytes, Buffer.byteLength(content, 'utf8'));

    assert.equal(out.files[1].exists, true);
    assert.equal(out.files[1].readable, false);
    assert.equal(out.files[1].protected_rule_refused, true);
    assert.equal(out.files[1].sha256, null);
    assert.equal(out.files[1].sha256_12, null);

    assert.equal(out.files[2].exists, false);
    assert.equal(out.files[2].readable, false);
    assert.equal(out.files[2].protected_rule_refused, false);

    assert.equal(out.files[3].exists, false);
    assert.equal(out.files[3].protected_rule_refused, true);

    // Also verify exported runSnapshot directly
    const direct = runSnapshot([bizFile, claudeFile]);
    assert.equal(direct.result.files[0].sha256_12, expectedSha.slice(0, 12));
    assert.equal(direct.result.files[1].protected_rule_refused, true);
  } finally {
    try {
      fs.chmodSync(claudeFile, 0o644);
    } catch {}
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('11. Verifies all 4 check verdicts & exit codes (full_pass=0, partial_pass=2, failed=1, blocked=1) and rejects bad CLI args', () => {
  const root = makeTempDir();
  const lockedSubdir = path.join(root, 'locked-sub');
  try {
    writeFile(path.join(root, 'sub', 'a.md'), '# A\n正文。\n');
    writeFile(path.join(root, 'b.md'), '# B\n正文。\n');

    // 1) full_pass -> 0
    const rFull = runCli(['check', root, '--json']);
    assert.equal(rFull.status, 0);
    assert.equal(JSON.parse(rFull.stdout).verdict, 'full_pass');

    // 2a) partial_pass via --scope -> 2
    const rScoped = runCli(['check', root, '--scope', 'sub', '--json']);
    assert.equal(rScoped.status, 2);
    const scopedJson = JSON.parse(rScoped.stdout);
    assert.equal(scopedJson.verdict, 'partial_pass');
    assert.equal(scopedJson.coverage, 'partial');
    assert.ok(scopedJson.coverage_gaps.includes('scoped_subset'));

    // 2b) partial_pass via unreadable subdir -> 2
    fs.mkdirSync(lockedSubdir, { recursive: true });
    fs.chmodSync(lockedSubdir, 0o000);
    const rUnreadableSub = runCli(['check', root, '--json']);
    assert.equal(rUnreadableSub.status, 2);
    const subJson = JSON.parse(rUnreadableSub.stdout);
    assert.equal(subJson.verdict, 'partial_pass');
    assert.equal(subJson.unreadable_dirs, 1);
    assert.ok(subJson.coverage_gaps.includes('unreadable_dirs'));
    fs.chmodSync(lockedSubdir, 0o755);

    // 3) blocked via missing entry directory -> 1
    const rBlockedEntry = runCli(['check', path.join(root, 'does-not-exist'), '--json']);
    assert.equal(rBlockedEntry.status, 1);
    assert.equal(JSON.parse(rBlockedEntry.stdout).verdict, 'blocked');

    // 4) blocked via identity_unconfirmed -> 1
    writeFile(
      path.join(root, 'retired-handoff.md'),
      '# 历史交接\n<!-- doc-vibe-map\n角色：活交接\n职责与边界：仅保留历史，不再是研发（及测试）的交接看板\n-->\n历史。\n',
    );
    const rBlockedId = runCli(['check', root, '--json']);
    assert.equal(rBlockedId.status, 1);
    const idJson = JSON.parse(rBlockedId.stdout);
    assert.equal(idJson.verdict, 'blocked');
    assert.equal(idJson.identity_unconfirmed_count, 1);
    assert.ok(idJson.warnings.some((w) => w.code === 'UNKNOWN_CONTRACT_ROLE'));

    // 5) failed via broken link -> 1
    writeFile(path.join(root, 'broken.md'), '# 断链\n见 [失踪](./ghost.md)。\n');
    const rFailed = runCli(['check', root, '--json']);
    assert.equal(rFailed.status, 1);
    assert.equal(JSON.parse(rFailed.stdout).verdict, 'failed');

    // 6) Rejects scope path traversal and invalid numeric flags cleanly
    const rEscape = runCli(['inventory', root, '--scope', '..']);
    assert.notEqual(rEscape.status, 0);
    const rBadScan = runCli(['inventory', root, '--max-scan', '0']);
    assert.equal(rBadScan.status, 64);
    const rBadDisplay = runCli(['inventory', root, '--max-display', '-1']);
    assert.equal(rBadDisplay.status, 64);
  } finally {
    try {
      fs.chmodSync(lockedSubdir, 0o755);
    } catch {}
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('12. Default targetDir=".", repeatable/multi-segment --archive-dir, single-file double #baseline, and structural warnings', () => {
  const root = makeTempDir();
  try {
    writeFile(path.join(root, 'docs', 'legacy', 'old.md'), '# legacy\n');
    writeFile(path.join(root, 'extra-arch', 'a.mdx'), '# arch mdx\n');
    writeFile(
      path.join(root, 'single-dup.md'),
      '# 单篇\n<!-- doc-vibe-map\n角色：单篇\n-->\n<a id="baseline"></a>\n<a id="baseline"></a>\n<a id="stray"></a>\n',
    );
    writeFile(
      path.join(root, 'guide.MDX'),
      '# MDX Guide\n正文。\n',
    );

    // Default targetDir="." using cwd
    const invCwd = spawnSync(
      process.execPath,
      [TOOL, 'inventory', '--archive-dir', 'docs/legacy', '--archive-dir', 'extra-arch', '--json'],
      { encoding: 'utf8', cwd: root, env: { PATH: process.env.PATH, HOME: os.tmpdir() } },
    );
    assert.equal(invCwd.status, 0, invCwd.stderr);
    const invData = JSON.parse(invCwd.stdout);
    assert.equal(invData.scanned_doc_count, 2, 'single-dup.md and guide.MDX');
    assert.equal(invData.archive_file_count, 2, 'docs/legacy/old.md and extra-arch/a.mdx');

    // Check catches single-file double #baseline + stray HTML anchor even in standalone_docs mode
    const chkCwd = spawnSync(
      process.execPath,
      [TOOL, 'check', '--archive-dir', 'docs/legacy', '--archive-dir', 'extra-arch', '--json'],
      { encoding: 'utf8', cwd: root, env: { PATH: process.env.PATH, HOME: os.tmpdir() } },
    );
    assert.equal(chkCwd.status, 1);
    const chkData = JSON.parse(chkCwd.stdout);
    assert.equal(chkData.verdict, 'failed');
    assert.ok(chkData.errors.some((e) => e.code === 'DUPLICATE_BASELINE'));
    assert.ok(chkData.warnings.some((w) => w.code === 'VIBE_MAP_EXTRA_HTML_ANCHOR'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ============================================================================
// 10. Archive Isolation & Unstattable Protected Rule Directory Regressions (#1, #5, #6)
// ============================================================================

test('13. Isolates pruned archive traversal: unreadable archive subdir, archive symlink to active docs, and archive rules do not pollute active scan', () => {
  // 13a: Unreadable subdir inside 过程文件/ must NOT degrade active coverage or unreadable_dirs
  const rootA = makeTempDir();
  const lockedArchSub = path.join(rootA, '过程文件', 'locked-sub');
  try {
    writeFile(path.join(rootA, 'a.md'), '# Active Doc\n正文。\n');
    writeFile(path.join(rootA, '过程文件', 'old-draft.md'), '# Draft\n');
    writeFile(path.join(rootA, '过程文件', 'AGENTS.md'), 'ARCHIVE_RULE_SECRET\n');
    fs.mkdirSync(lockedArchSub, { recursive: true });
    writeFile(path.join(lockedArchSub, 'nested.md'), '# Hidden\n');
    fs.chmodSync(lockedArchSub, 0o000);

    const chkA = runCheck({ targetDir: rootA });
    assert.equal(chkA.exitCode, 0);
    assert.equal(chkA.result.verdict, 'full_pass');
    assert.equal(chkA.result.coverage, 'complete');
    assert.deepEqual(chkA.result.coverage_gaps, []);
    assert.equal(chkA.result.unreadable_dirs, 0);
    assert.equal(chkA.result.excluded_rule_count, 0);
    assert.equal(chkA.result.scanned_doc_count, 1);
    assert.equal(chkA.result.archive_file_count, 1);
  } finally {
    try {
      fs.chmodSync(lockedArchSub, 0o755);
    } catch {}
    fs.rmSync(rootA, { recursive: true, force: true });
  }

  // 13b: Symlink inside archive pointing back to active docs/ must NOT cause active walk to skip docs/
  const rootB = makeTempDir();
  try {
    fs.mkdirSync(path.join(rootB, 'archive'), { recursive: true });
    writeFile(path.join(rootB, 'docs', 'active-doc.md'), '# Active\n见 [断链](./nope.md)。\n');
    fs.symlinkSync(path.join(rootB, 'docs'), path.join(rootB, 'archive', 'link-to-docs'));

    const chkB = runCheck({ targetDir: rootB, archiveDirs: ['archive'] });
    assert.equal(chkB.exitCode, 1);
    assert.equal(chkB.result.verdict, 'failed');
    assert.equal(chkB.result.scanned_doc_count, 1, 'active docs/ must still be scanned despite archive symlink');
    assert.equal(chkB.result.archive_file_count, 0, 'archive symlink must not be followed');
    assert.ok(chkB.result.errors.some((e) => e.code === 'BROKEN_LINK'));
  } finally {
    fs.rmSync(rootB, { recursive: true, force: true });
  }
});

test('14. Protected rule directory with chmod 000 emits PROTECTED_RULE_UNSTATTABLE instead of false BROKEN_LINK, while ENOENT still reports BROKEN_LINK', () => {
  const root = makeTempDir();
  const claudeDir = path.join(root, '.claude');
  try {
    writeFile(path.join(claudeDir, 'rules', 'r.md'), '# Rule\n## sec\nSECRET\n');
    fs.chmodSync(claudeDir, 0o000);

    writeFile(
      path.join(root, 'guide.md'),
      '# 指南\n见 [锁定规则目录](./.claude/rules/r.md#sec)。\n',
    );

    // Locked .claude/ -> EACCES on statSync -> non-blocking PROTECTED_RULE_UNSTATTABLE, full_pass (0)
    const chkLocked = runCheck({ targetDir: root });
    assert.equal(chkLocked.exitCode, 0, JSON.stringify(chkLocked.result.errors));
    assert.equal(chkLocked.result.verdict, 'full_pass');
    assert.equal(chkLocked.result.errors.length, 0);
    assert.ok(
      chkLocked.result.warnings.some((w) => w.code === 'PROTECTED_RULE_UNSTATTABLE'),
      `Expected PROTECTED_RULE_UNSTATTABLE, got ${JSON.stringify(chkLocked.result.warnings)}`,
    );

    // Genuinely missing protected rule (ENOENT) still reports BROKEN_LINK -> failed (1)
    writeFile(
      path.join(root, 'guide.md'),
      '# 指南\n见 [锁定规则目录](./.claude/rules/r.md#sec) 与 [缺失规则](./AGENTS.override.md#sec)。\n',
    );
    const chkMissing = runCheck({ targetDir: root });
    assert.equal(chkMissing.exitCode, 1);
    assert.equal(chkMissing.result.verdict, 'failed');
    assert.ok(chkMissing.result.warnings.some((w) => w.code === 'PROTECTED_RULE_UNSTATTABLE'));
    assert.ok(chkMissing.result.errors.some((e) => e.code === 'BROKEN_LINK' && e.message.includes('AGENTS.override.md')));
  } finally {
    try {
      fs.chmodSync(claudeDir, 0o755);
    } catch {}
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('15. Zero-read protected rules across symlinked parent dirs, direct rule roots, --scope, and full 9-rule chmod 000 with fs call instrumentation', () => {
  const root = makeTempDir();
  const realRoot = fs.realpathSync(root);
  const nineRuleRelPaths = [
    'AGENTS.md',
    'AGENTS.override.md',
    'CLAUDE.md',
    'CLAUDE.local.md',
    '.claude/CLAUDE.md',
    'GEMINI.md',
    '.agents/rules/a.md',
    '.agent/rules/b.md',
    '.claude/rules/c.md',
  ];
  const lockedFiles = [];
  const controlFile = path.join(root, 'control.md');
  const normalDir = path.join(root, 'normal');

  try {
    // Build full 9 rules (original + nested + uppercase) + file/dir symlinks + normal controls
    writeFile(path.join(root, 'guide.md'), [
      '# Guide',
      ...nineRuleRelPaths.map((rel, i) => `- [r${i}](./${rel}#sec)`),
      '- [policy-b](./policy/b.md#sec)',
      '- [ok](./normal/ok.md#valid-sec)',
      '- [bad-anchor](./normal/ok.md#missing-sec)',
      '- [missing-rule](./missing/AGENTS.md#sec)',
    ].join('\n') + '\n');
    writeFile(path.join(normalDir, 'ok.md'), '# OK\n## valid-sec\nBody.\n');
    writeFile(controlFile, '# Control\nOrdinary doc.\n');

    for (const rel of nineRuleRelPaths) {
      writeFile(path.join(root, rel), `# Rule ${rel}\n## sec\nSECRET_RULE_CONTENT\n`);
      writeFile(path.join(root, 'deep', 'nested', rel), `# Nested ${rel}\nSECRET\n`);
      writeFile(path.join(root, 'DEEP', 'UPPER', rel.toUpperCase()), `# Upper ${rel}\nSECRET\n`);
    }
    fs.symlinkSync(path.join(root, '.agent', 'rules'), path.join(root, 'policy'));
    fs.symlinkSync(path.join(root, '.agent', 'rules', 'b.md'), path.join(root, 'rule-file-link.md'));

    // Instrument fs.readFileSync and fs.readdirSync to prove zero attempted reads/listings on protected paths
    const origReadFileSync = fs.readFileSync;
    const origReaddirSync = fs.readdirSync;
    const readAttempts = [];
    const readdirAttempts = [];

    fs.readFileSync = function wrappedReadFileSync(p, ...rest) {
      readAttempts.push(String(p));
      return origReadFileSync.call(this, p, ...rest);
    };
    fs.readdirSync = function wrappedReaddirSync(p, ...rest) {
      readdirAttempts.push(String(p));
      return origReaddirSync.call(this, p, ...rest);
    };

    try {
      // 15a: snapshot on direct rule AND parent-symlinked policy/b.md + ordinary control
      const snap = runSnapshot([
        path.join(root, '.agent', 'rules', 'b.md'),
        path.join(root, 'policy', 'b.md'),
        path.join(root, 'rule-file-link.md'),
        controlFile,
      ]);
      assert.equal(snap.exitCode, 0);
      assert.equal(snap.result.files[0].protected_rule_refused, true);
      assert.equal(snap.result.files[0].readable, false);
      assert.equal(snap.result.files[0].sha256, null);
      assert.equal(snap.result.files[1].protected_rule_refused, true, 'policy/b.md via parent symlink must be refused');
      assert.equal(snap.result.files[1].readable, false);
      assert.equal(snap.result.files[1].sha256, null);
      assert.equal(snap.result.files[1].bytes, null);
      assert.equal(snap.result.files[2].protected_rule_refused, true, 'rule-file-link.md must be refused');
      assert.equal(snap.result.files[3].protected_rule_refused, false);
      assert.equal(snap.result.files[3].readable, true);

      // 15b: direct rule dir & symlink alias as targetDir AND --scope must block BEFORE readdirSync
      for (const badRun of [
        runInventory({ targetDir: path.join(root, '.agent', 'rules') }),
        runCheck({ targetDir: path.join(root, '.agent', 'rules') }),
        runInventory({ targetDir: path.join(root, 'policy') }),
        runCheck({ targetDir: path.join(root, 'policy') }),
        runInventory({ targetDir: root, scope: '.agent/rules' }),
        runCheck({ targetDir: root, scope: '.agent/rules' }),
        runInventory({ targetDir: root, scope: 'policy' }),
        runCheck({ targetDir: root, scope: 'policy' }),
      ]) {
        assert.equal(badRun.exitCode, 1);
        assert.equal(badRun.result.scanned_doc_count, 0);
        if (badRun.result.command === 'check') {
          assert.equal(badRun.result.verdict, 'blocked');
          assert.ok(badRun.result.warnings.some((w) => w.code === 'PROTECTED_RULE_TARGET'));
        }
      }

      // 15c: full workspace inventory & check
      const inv = runInventory({ targetDir: root });
      assert.equal(inv.exitCode, 0);
      assert.equal(inv.result.scanned_doc_count, 3, 'only guide.md, control.md, normal/ok.md');
      const chk = runCheck({ targetDir: root });
      assert.equal(chk.exitCode, 1);
      assert.equal(chk.result.verdict, 'failed');
      const anchorWarns = chk.result.warnings.filter((w) => w.code === 'ANCHOR_UNVERIFIED_PROTECTED_RULE');
      assert.equal(anchorWarns.length, 10, '9 direct rules + policy/b.md');
      assert.ok(chk.result.errors.some((e) => e.code === 'BROKEN_ANCHOR'));
      assert.ok(chk.result.errors.some((e) => e.code === 'BROKEN_LINK' && e.message.includes('AGENTS.md')));

      // Verify spy actually observed ordinary controls AND recorded zero attempts on any protected rule path/dir
      assert.ok(readAttempts.some((p) => p.endsWith('control.md')), 'spy must fire on ordinary control file');
      assert.ok(readdirAttempts.some((p) => p.endsWith('/normal') || p.endsWith('\\normal')), 'spy must fire on normal dir');
      for (const p of readAttempts) {
        assert.equal(
          isProtectedRulePath(p, { baseDir: realRoot }),
          false,
          `Protected rule must NEVER be passed to readFileSync: ${p}`,
        );
      }
      for (const p of readdirAttempts) {
        assert.equal(
          isProtectedRulePath(p, { baseDir: realRoot }),
          false,
          `Protected rule dir must NEVER be passed to readdirSync: ${p}`,
        );
      }

      // 15d: chmod 000 all 9 rules + control.md simultaneously — proves "never attempted" vs "attempted & failed"
      readAttempts.length = 0;
      for (const rel of nineRuleRelPaths) {
        const fp = path.join(root, rel);
        fs.chmodSync(fp, 0o000);
        lockedFiles.push(fp);
      }
      fs.chmodSync(controlFile, 0o000);
      lockedFiles.push(controlFile);

      const chkLocked = runCheck({ targetDir: root });
      assert.ok(chkLocked.result.errors.some((e) => e.code === 'UNREADABLE_FILE' && e.file === 'control.md'));
      assert.ok(readAttempts.some((p) => p.endsWith('control.md')), 'control.md read attempt must be observed');
      for (const p of readAttempts) {
        assert.equal(isProtectedRulePath(p, { baseDir: realRoot }), false, `Zero read attempt on locked rule: ${p}`);
      }

      const snapLocked = runSnapshot([
        ...nineRuleRelPaths.map((rel) => path.join(root, rel)),
        path.join(root, 'policy', 'b.md'),
        controlFile,
      ]);
      for (let i = 0; i < nineRuleRelPaths.length + 1; i++) {
        assert.equal(snapLocked.result.files[i].protected_rule_refused, true);
        assert.equal(snapLocked.result.files[i].readable, false);
      }
      const ctrlSnap = snapLocked.result.files[snapLocked.result.files.length - 1];
      assert.equal(ctrlSnap.protected_rule_refused, false);
      assert.equal(ctrlSnap.readable, false);
    } finally {
      fs.readFileSync = origReadFileSync;
      fs.readdirSync = origReaddirSync;
    }
  } finally {
    for (const fp of lockedFiles) {
      try {
        fs.chmodSync(fp, 0o644);
      } catch {}
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('16. Active-zone symlinks to archive and --scope into archive stay isolated off active quota while explicit links still report PROCESS_ARCHIVE_LINK', () => {
  const root = makeTempDir();
  try {
    writeFile(path.join(root, 'a.md'), '# A\nBody A.\n');
    writeFile(path.join(root, 'b.md'), '# B\nBody B.\n');
    writeFile(
      path.join(root, '过程文件', '草稿.md'),
      '<!-- doc-vibe-map\n角色：活交接\n-->\n# Old Draft\n- [ ] stale todo\n',
    );
    writeFile(path.join(root, 'docs', 'older', 'f.md'), '# Older Archive\n');

    // Baseline without active symlinks
    const baseInv = runInventory({ targetDir: root, archiveDirs: ['docs/older'], maxScan: 2 });
    assert.equal(baseInv.exitCode, 0);
    assert.equal(baseInv.result.scanned_doc_count, 2);
    assert.equal(baseInv.result.archive_file_count, 2);
    assert.deepEqual(baseInv.result.handoffs, []);
    assert.equal(baseInv.result.coverage, 'complete');

    // Add active-zone symlinks pointing into default archive and custom archive
    fs.symlinkSync(path.join(root, '过程文件', '草稿.md'), path.join(root, 'draft.md'));
    fs.symlinkSync(path.join(root, 'docs', 'older'), path.join(root, 'legacy'));

    const withSymInv = runInventory({ targetDir: root, archiveDirs: ['docs/older'], maxScan: 2 });
    assert.equal(withSymInv.exitCode, 0);
    assert.equal(withSymInv.result.scanned_doc_count, 2, 'active count must stay 2');
    assert.equal(withSymInv.result.archive_file_count, 2, 'archive count must stay 2 (deduped)');
    assert.deepEqual(withSymInv.result.handoffs, [], 'archive draft must not enter active handoffs');
    assert.equal(withSymInv.result.coverage, 'complete', 'max-scan 2 must stay complete');

    const withSymChk = runCheck({ targetDir: root, archiveDirs: ['docs/older'], maxScan: 2 });
    assert.equal(withSymChk.exitCode, 0);
    assert.equal(withSymChk.result.verdict, 'full_pass');
    assert.equal(withSymChk.result.scanned_doc_count, 2);
    assert.deepEqual(withSymChk.result.handoff_files, []);

    // --scope into default archive, custom archive, and symlink alias must NOT read drafts
    for (const sc of ['过程文件', 'docs/older', 'legacy']) {
      const scInv = runInventory({ targetDir: root, archiveDirs: ['docs/older'], scope: sc });
      assert.equal(scInv.exitCode, 0);
      assert.equal(scInv.result.scanned_doc_count, 0, `--scope ${sc} must read 0 active docs`);
      assert.deepEqual(scInv.result.handoffs, [], `--scope ${sc} must return empty handoffs`);
      assert.equal(scInv.result.coverage, 'partial');
      assert.ok(scInv.result.coverage_gaps.includes('archive_scope_pruned'));

      const scChk = runCheck({ targetDir: root, archiveDirs: ['docs/older'], scope: sc });
      assert.equal(scChk.exitCode, 2);
      assert.equal(scChk.result.verdict, 'partial_pass');
      assert.equal(scChk.result.scanned_doc_count, 0);
    }

    // Add 4 explicit archive links + controls (过程文件说明.md + normal symlink to non-archive)
    writeFile(path.join(root, '过程文件说明.md'), '# Archive Guide\nNormal doc.\n');
    writeFile(path.join(root, 'sub', 'real.md'), '# Real Sub Doc\n');
    fs.symlinkSync(path.join(root, 'sub', 'real.md'), path.join(root, 'normal-link.md'));
    writeFile(
      path.join(root, 'a.md'),
      [
        '# A',
        '[l1](./过程文件/草稿.md)',
        '[l2](./draft.md)',
        '[l3](./docs/older/f.md)',
        '[l4](./legacy/f.md)',
        '[ok1](./过程文件说明.md)',
        '[ok2](./normal-link.md)',
      ].join('\n') + '\n',
    );
    const linkChk = runCheck({ targetDir: root, archiveDirs: ['docs/older'] });
    assert.equal(linkChk.exitCode, 1);
    assert.equal(linkChk.result.verdict, 'failed');
    const archErrs = linkChk.result.errors.filter((e) => e.code === 'PROCESS_ARCHIVE_LINK');
    assert.equal(archErrs.length, 4, `Expected 4 PROCESS_ARCHIVE_LINK, got ${JSON.stringify(archErrs)}`);
    assert.equal(linkChk.result.scanned_doc_count, 4, 'a.md, b.md, 过程文件说明.md, sub/real.md (normal-link deduped)');
    assert.deepEqual(linkChk.result.handoff_files, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('17. Single parenthesized conjunction inside modifier (all 10 full/half-width cases) blocks retired handoff while preserving outer guards and current doc-vibe-map header', () => {
  const conjs = ['及', '与', '和', '或', '、'];
  const parenPairs = [
    ['（', '）'],
    ['(', ')'],
  ];

  const root = makeTempDir();
  try {
    // All 10 cases via both pure classifyHeader and real check CLI
    for (const c of conjs) {
      for (const [op, cl] of parenPairs) {
        const tail = `研发${op}${c}${cl}测试的交接看板`;
        const header = `<!-- doc-vibe-map\n角色：活交接\n职责与边界：仅保留历史，不再是${tail}\n-->`;
        const r = classifyHeader(header);
        assert.equal(r.role, 'identity_unconfirmed', `Must be identity_unconfirmed for ${tail}`);
        assert.ok(r.negated_roles_full.includes('live_handoff'), `Must negate live_handoff for ${tail}`);

        const dir = path.join(root, `case-${conjs.indexOf(c)}-${op === '(' ? 'half' : 'full'}`);
        writeFile(path.join(dir, '旧记录.md'), `${header}\n# 旧记录\n- [ ] 旧待办\n`);
        const chk = runCheck({ targetDir: dir });
        assert.equal(chk.exitCode, 1, `check must exit 1 for ${tail}`);
        assert.equal(chk.result.verdict, 'blocked', `check must be blocked for ${tail}`);
        assert.deepEqual(chk.result.handoff_files, [], `handoffs must be empty for ${tail}`);
        assert.deepEqual(chk.result.unconfirmed_identity_files, ['旧记录.md']);
      }
    }

    // Negative controls: empty outer bridge, conj directly before ROLE_TERM, positive pivot, norm object, parallel roles
    for (const safeTail of [
      '并非（或）活交接',
      '并非(及)活交接',
      '并非旧版（或）活交接',
      '并非旧版（或）（活交接）',
      '不是（旧版）而是活交接',
      '并非旧版与（活交接）',
      '并非（旧版）及活交接',
    ]) {
      const h = `<!-- doc-vibe-map\n角色：活交接\n职责与边界：${safeTail}\n-->`;
      const r = classifyHeader(h);
      assert.equal(r.role, 'live_handoff', `Anti-false-positive must keep live_handoff: ${safeTail}`);
    }

    // Parallel conflicting roles stay identity_unconfirmed; norm object stays trunk; current doc-vibe-map header stays trunk
    assert.equal(classifyHeader('<!-- doc-vibe-map\n角色：树干 · 分枝\n-->').role, 'identity_unconfirmed');
    assert.equal(classifyHeader('<!-- doc-vibe-map\n角色：树干（统筹各分枝）\n职责与边界：统筹全项目入口并遵循交接看板维护规范\n-->').role, 'trunk');
    assert.equal(
      classifyHeader('<!-- doc-vibe-map\n角色：树干（唯一项目入口）\n职责与边界：统筹全项目与最新基线，不含具体交接待办\n-->').role,
      'trunk',
    );
    // Current live doc-vibe-map contract header shape (self-contained inline fixture matching current README)
    assert.equal(
      classifyHeader(
        '# waa-engineering\n<!-- doc-vibe-map\n角色与主权：树干；本文唯一维护全局基线与当前状态、仓库目录布局、四项技能分工与门禁契约；零代码日常话术归属分枝 docs/使用教程.md。\n结构与冷热：双区止步线。\n-->',
      ).role,
      'trunk',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
