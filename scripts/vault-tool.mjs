#!/usr/bin/env node
/**
 * waa-neat-freak v5.1.0 — Rule Evolution Vault Engine
 * Node.js >= 18 ESM, stdlib + ./lib/core-guard.mjs only.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  NEAT_FREAK_VERSION,
  assertSafeVaultLayout,
  atomicWriteFileSync,
  checkRedaction,
  codePointSort,
  countLines,
  expandHome,
  isCredentialFilePath,
  isProtectedRulePath,
  isValidIsoDate,
  matchFenceBoundary,
  normText,
  parseStrictCli,
  readSafeJsonInput,
  resolveDeepPath,
  sha256Hex,
  sliceCodePoints,
  stripBom,
  toPosix,
  withFileLockSync,
} from './lib/core-guard.mjs';

export const VAULT_TOOL_VERSION = NEAT_FREAK_VERSION;
export { checkRedaction };

const DIRS = {
  pending: '01-待聚合素材',
  archived: '02-已吸收归档',
  evolution: '03-规则演进记录',
  templates: '模板',
};

const VAULT_SUBDIRS = Object.values(DIRS);
const POINTER_FILE = 'rule_vault_root';
const LOCK_NAME = '.vault.lock';
const POINTER_LOCK_NAME = '.pointer.lock';

const TARGET_LAYERS = new Set([
  'doc-vibe-map',
  '项目规则',
  '四端全局规则',
  '跨技能协同',
  'waa-neat-freak',
]);

const TARGET_LAYER_ALIASES = new Map([['本技能自身', 'waa-neat-freak']]);

const CARD_CATEGORIES = new Set([
  '死引用',
  '规则冲突',
  '缺乏可执行标准',
  '多处重复',
  '历史淹没过长',
  '复发需转脚本或测试',
  '有效正向经验',
]);

const DECISIONS = {
  adopted: '已采纳落地',
  rejected: '正式否决',
  deferred: '暂缓观察',
  followup_archived: '随案后补归档',
};

const TERMINAL_DECISIONS = new Set(['adopted', 'rejected', 'followup_archived']);

const CARD_BODY_SPEC = [
  ['现场触发事实', 'trigger_fact', '<匿名化具体情境、涉及文档或实证锚点与导致的问题>'],
  ['当前规则缺口或冲突', 'rule_gap', '<现有条款哪里没覆盖、过死板或互相打架>'],
  ['最小改动草案', 'minimal_draft', '<1-3 句拟增/删/改措辞，遵循删并优先于硬增>'],
  ['可证伪检验样例', 'falsifiable_case', '<改完后拿什么具体正/反例能证明问题根治且不误伤旧场景>'],
  ['复用边界与未知', 'scope_and_unknowns', '<仅限哪类文档或场景生效；尚缺哪些证据>'],
];

const EVO_BODY_SPEC = [
  ['决策摘要与理由', 'summary', '<说明为何采纳、正式否决或暂缓观察>'],
  ['改动落点或暂缓说明', 'diff_or_note', '<外部实际落地 Diff 摘要或暂缓观察边界>'],
  ['正反例验证记录', 'verification', '<外部改完后的正例与防误伤反例实测结果；非 adopted 写不适用>'],
  ['重审触发条件', 'revisit_trigger', '<明确什么新的可证伪信号出现时才允许重启重审>'],
];

const RULE_DOC_EXT_RE = /\.mdc?$/i;
const CLAUDE_AT_IMPORT_RE =
  /(?:^|[\s(])@((?:\.\.?\/|~\/|\/)?[A-Za-z0-9_./-]+\.mdc?)(?=$|[\s),.;:!?])/gm;
const INSTRUCTION_HIDDEN_PARENTS = new Set(['.claude', '.codex', '.gemini', '.agents']);

const STANDARD_RULE_FILES = [
  'AGENTS.md',
  'AGENTS.override.md',
  'CLAUDE.md',
  'CLAUDE.local.md',
  '.claude/CLAUDE.md',
  'GEMINI.md',
  'copilot-instructions.md',
  '.github/copilot-instructions.md',
];

const STANDARD_RULE_DIRS = [
  '.claude/rules',
  '.agents/rules',
  '.agent/rules',
  '_agents/rules',
  '_agent/rules',
  '.gemini/rules',
  '.cursor/rules',
  '.github/instructions',
  '.codex/rules',
  '.opencode/rules',
  '.windsurf/rules',
];

const CLI_SCHEMA = {
  commands: {
    template: {
      boolFlags: ['--json'],
      minPositional: 1,
      maxPositional: 1,
    },
    init: {
      boolFlags: ['--bind', '--force-bind', '--json'],
      minPositional: 1,
      maxPositional: 1,
    },
    status: {
      boolFlags: ['--json', '--include-card', '--audit-rules'],
      valueFlags: ['--vault', '--rule-file', '--rule-root'],
      repeatableFlags: ['--rule-file'],
      maxPositional: 0,
    },
    capture: {
      boolFlags: ['--dry-run', '--json'],
      valueFlags: ['--input', '--vault'],
      allowDashFlags: ['--input'],
      maxPositional: 0,
    },
    close: {
      boolFlags: ['--dry-run', '--json'],
      valueFlags: ['--input', '--vault'],
      allowDashFlags: ['--input'],
      maxPositional: 0,
    },
  },
};

// ---- Basic Helpers ----

function yq(val) {
  return JSON.stringify(String(val));
}

function isStr(val) {
  return typeof val === 'string' && val.trim().length > 0;
}

function pathExists(targetPath) {
  try {
    fs.lstatSync(targetPath);
    return true;
  } catch {
    return false;
  }
}

function hashHex(ref) {
  const s = String(ref ?? '').trim();
  return s.startsWith('sha256:') ? s.slice(7).toLowerCase() : '';
}

function isValidHashRef(ref) {
  return /^sha256:[0-9a-f]{12,64}$/i.test(String(ref ?? '').trim());
}

function normalizeTargetLayer(raw) {
  const trimmed = String(raw ?? '').trim();
  if (TARGET_LAYER_ALIASES.has(trimmed)) {
    return TARGET_LAYER_ALIASES.get(trimmed);
  }
  return trimmed;
}

function getConfigDir(ov, env = process.env) {
  const raw = String(ov ?? env?.WAA_NEAT_FREAK_CONFIG_DIR ?? '').trim();
  if (raw) {
    const expanded = expandHome(raw, env);
    return expanded ? path.resolve(expanded) : '';
  }
  const home = expandHome('~', env);
  return home ? path.join(home, '.config', 'waa-neat-freak') : '';
}

function isDirWritable(dirPath) {
  if (!dirPath) {
    return false;
  }
  try {
    if (!fs.statSync(dirPath).isDirectory()) {
      return false;
    }
    const mode = fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK;
    fs.accessSync(dirPath, mode);
    return true;
  } catch {
    return false;
  }
}

function isVaultDirWritable(root, sub) {
  if (!isDirWritable(root)) {
    return false;
  }
  if (!sub || !pathExists(sub)) {
    return true;
  }
  return isDirWritable(sub);
}

function buildCardSlug(title) {
  const cleaned = String(title)
    .normalize('NFKC')
    .replace(/[\/\\:*?"<>|\r\n\t]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
  return sliceCodePoints(cleaned, 40) || 'card';
}

function redactOutputPath(rawPath, env = process.env) {
  let text = toPosix(String(rawPath ?? ''));
  const home = expandHome('~', env);
  if (home) {
    const roots = [toPosix(path.resolve(home)), toPosix(resolveDeepPath(home))];
    for (const root of roots) {
      const clean = root.replace(/\/+$/, '');
      if (clean && (text === clean || text.startsWith(`${clean}/`))) {
        text = `~${text.slice(clean.length)}`;
      }
    }
  }
  text = text.replace(
    /(?:\/System\/Volumes\/Data)?\/(?:Users|home)\/[^/\s]+/gi,
    '~',
  );
  text = text.replace(/[A-Za-z]:\/Users\/[^/\s]+/gi, '~');
  return text;
}

// ---- Vault Config Resolution ----

function verifyExistingVaultDir(target, okState, okReason, pointerPath, env) {
  const layout = assertSafeVaultLayout(target, {
    subdirs: VAULT_SUBDIRS,
    pointerPath,
    env,
  });
  if (!layout.ok) {
    return {
      state: 'invalid',
      vault_root: target,
      pointer_path: pointerPath,
      reason: layout.reason,
    };
  }
  try {
    if (!fs.statSync(target).isDirectory()) {
      return {
        state: 'invalid',
        vault_root: target,
        pointer_path: pointerPath,
        reason: 'vault path is not a directory',
      };
    }
    const real = fs.realpathSync(target);
    if (isProtectedRulePath(real, { includeGit: true, env })) {
      return {
        state: 'invalid',
        vault_root: real,
        pointer_path: pointerPath,
        reason: 'refused protected or .git path',
      };
    }
    return { state: okState, vault_root: real, pointer_path: pointerPath, reason: okReason };
  } catch (err) {
    return {
      state: 'invalid',
      vault_root: target,
      pointer_path: pointerPath,
      reason: `vault directory unavailable (${err.code || err.message})`,
    };
  }
}

function checkPointerPathProtected(pointerPath, env) {
  const absPtr = path.resolve(pointerPath);
  const ptrDir = path.dirname(absPtr);
  if (isProtectedRulePath(absPtr, { includeGit: true, env })) {
    return 'refused protected or .git pointer path';
  }
  if (isProtectedRulePath(ptrDir, { includeGit: true, env })) {
    return 'refused protected or .git pointer directory';
  }
  for (const item of [ptrDir, absPtr]) {
    try {
      if (fs.lstatSync(item).isSymbolicLink()) {
        return 'pointer or pointer directory cannot be a symlink';
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        return `pointer stat error (${err.code || err.message})`;
      }
    }
  }
  return '';
}

function readBoundPointerLine(pointerPath, env) {
  let raw;
  try {
    raw = fs.readFileSync(pointerPath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      return {
        state: 'unbound',
        vault_root: null,
        pointer_path: pointerPath,
        reason: 'pointer file not found',
      };
    }
    return {
      state: 'invalid',
      vault_root: null,
      pointer_path: pointerPath,
      reason: `pointer unreadable (${err.code || err.message})`,
    };
  }
  const lines = stripBom(raw)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => line.trim() !== '');
  if (lines.length !== 1) {
    return {
      state: 'invalid',
      vault_root: null,
      pointer_path: pointerPath,
      reason: 'pointer must contain exactly one non-empty line',
    };
  }
  const exp = expandHome(lines[0], env);
  if (!exp || !path.isAbsolute(exp)) {
    return {
      state: 'invalid',
      vault_root: null,
      pointer_path: pointerPath,
      reason: 'pointer path must be absolute',
    };
  }
  return { ok: true, target: exp };
}

export function resolveVaultConfig(options = {}) {
  const opts = typeof options === 'string' ? { vault: options } : (options || {});
  const env = opts.env ?? process.env;
  const configDir = getConfigDir(opts.configDir, env);
  const pointerPath = configDir ? path.join(configDir, POINTER_FILE) : null;
  const overrideRaw = opts.vault ?? opts.vaultDir;
  if (overrideRaw !== undefined && overrideRaw !== null) {
    const exp = expandHome(overrideRaw, env);
    if (!exp) {
      return {
        state: 'invalid',
        vault_root: null,
        pointer_path: pointerPath,
        reason: 'empty --vault override',
      };
    }
    return verifyExistingVaultDir(
      path.resolve(exp),
      'override',
      'explicit --vault override',
      pointerPath,
      env,
    );
  }
  if (!pointerPath) {
    return {
      state: 'unbound',
      vault_root: null,
      pointer_path: null,
      reason: 'config directory unavailable',
    };
  }
  const ptrErr = checkPointerPathProtected(pointerPath, env);
  if (ptrErr) {
    return { state: 'invalid', vault_root: null, pointer_path: pointerPath, reason: ptrErr };
  }
  const ptr = readBoundPointerLine(pointerPath, env);
  if (!ptr.ok) {
    return ptr;
  }
  return verifyExistingVaultDir(ptr.target, 'valid', 'bound via rule_vault_root', pointerPath, env);
}

// ---- Template Rendering ----

function formatFrontmatter(rows) {
  const out = [];
  for (const [key, val] of rows) {
    if (Array.isArray(val)) {
      const items = val.map((item) => `  - ${yq(item)}`).join('\n');
      out.push(`${key}:\n${items}`);
    } else {
      out.push(`${key}: ${yq(val)}`);
    }
  }
  return out.join('\n');
}

function sanitizeInlineBody(val) {
  return String(val).replace(/\r\n?/g, '\n').replace(/\n+/g, ' ');
}

function renderCardTemplate(data) {
  const pick = (key, fallback) => (isStr(data[key]) ? data[key] : fallback);
  const head = formatFrontmatter([
    ['格式', '规则素材卡/1'],
    ['编号', pick('card_id', 'R-YYYYMMDD-<6hex>')],
    ['状态', pick('status', '待聚合')],
    ['提交幂等键', pick('idempotency_key', 'prop:<project>-<YYYYMMDD>-<id>#R1')],
    ['完整性指纹', pick('content_hash', 'sha256:<24hex>')],
    ['现场事实指纹', pick('fact_hash', 'sha256:<24hex>')],
    ['关联原事件编号', pick('related_root', '无')],
    ['来源引用', pick('source_ref', 'manual')],
    ['记录日期', pick('record_date', 'YYYY-MM-DD')],
    ['来源项目标识', pick('project', '<anon-project-slug-or-未知>')],
    ['目标对象', pick('target_layer', 'doc-vibe-map')],
    ['类型', pick('category', '缺乏可执行标准')],
  ]);
  const title = sanitizeInlineBody(pick('title', '<一句话说清规则哪里卡壳或值得升级>'));
  const body = CARD_BODY_SPEC.map(([lbl, key, fb]) => {
    return `- **${lbl}**：${sanitizeInlineBody(pick(key, fb))}`;
  }).join('\n');
  return `---\n${head}\n---\n# ${title}\n\n${body}\n`;
}

function renderEvolutionTemplate(data) {
  const pick = (key, fallback) => (isStr(data[key]) ? data[key] : fallback);
  const decision = Object.hasOwn(DECISIONS, data.decision) ? data.decision : 'adopted';
  const ids = Array.isArray(data.card_ids) && data.card_ids.length > 0
    ? data.card_ids
    : ['R-YYYYMMDD-<6hex>'];
  const defaultKey = `${decision}|${codePointSort(ids).join(',')}`;
  const head = formatFrontmatter([
    ['格式', '规则演进/1'],
    ['编号', pick('evolution_id', 'RE-YYYYMMDD-<6hex>')],
    ['决策幂等键', pick('decision_key', defaultKey)],
    ['完整性指纹', pick('content_hash', 'sha256:<24hex>')],
    ['处置结果', DECISIONS[decision]],
    ['处置结果代码', decision],
    ['归结卡片', ids],
    ['记录日期', pick('record_date', 'YYYY-MM-DD')],
    ['目标规则范围', pick('target_rules', '<目标规则对象与只读核对过的具体路径或无>')],
  ]);
  const title = sanitizeInlineBody(pick('title', '<一句话说明本轮规则演进决策结论>'));
  const body = EVO_BODY_SPEC.map(([heading, key, fb]) => {
    return `## ${heading}\n- ${sanitizeInlineBody(pick(key, fb))}`;
  }).join('\n\n');
  return `---\n${head}\n---\n# ${title}\n\n${body}\n`;
}

export function renderTemplate(kind, data = {}) {
  const safeData = data && typeof data === 'object' ? data : {};
  if (kind === 'card') {
    return renderCardTemplate(safeData);
  }
  if (kind === 'evolution') {
    return renderEvolutionTemplate(safeData);
  }
  throw new Error(`Unknown template kind: ${kind} (expected "card" or "evolution")`);
}

// ---- Frontmatter & Folder Scanning ----

function unquoteYaml(raw) {
  const s = String(raw ?? '').trim();
  if (s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

function parseCardBodyFields(afterText) {
  const fields = Object.create(null);
  const labelToKey = new Map(CARD_BODY_SPEC.map(([lbl, key]) => [lbl, key]));
  for (const line of afterText.split('\n')) {
    const m = line.match(/^\s*-\s+\*\*([^*]+)\*\*[：:]\s*(.*)$/);
    if (!m) {
      continue;
    }
    const key = labelToKey.get(m[1].trim());
    if (key) {
      fields[key] = m[2].trim();
    }
  }
  return fields;
}

function parseFrontmatter(text) {
  const clean = stripBom(text).replace(/\r\n?/g, '\n');
  const openMatch = clean.match(/^---[ \t]*\n/);
  if (!openMatch) {
    return null;
  }
  const rest = clean.slice(openMatch[0].length);
  const closeMatch = rest.match(/\n---[ \t]*(?:\n|$)/);
  if (!closeMatch) {
    return null;
  }
  const headText = rest.slice(0, closeMatch.index);
  const after = rest.slice(closeMatch.index + closeMatch[0].length);
  const meta = Object.create(null);
  let listKey = null;
  for (const line of headText.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    if (listKey && /^\s+-\s+/.test(line)) {
      meta[listKey].push(unquoteYaml(line.replace(/^\s+-\s+/, '')));
      continue;
    }
    listKey = null;
    const sep = line.indexOf(':');
    if (sep <= 0) {
      continue;
    }
    const key = line.slice(0, sep).trim();
    const val = line.slice(sep + 1).trim();
    if (!val) {
      meta[key] = [];
      listKey = key;
    } else if (val.startsWith('[') && val.endsWith(']')) {
      meta[key] = val.slice(1, -1).split(',').map(unquoteYaml).filter(Boolean);
    } else {
      meta[key] = unquoteYaml(val);
    }
  }
  const titleMatch = after.match(/^#\s+(.+)$/m);
  return {
    meta,
    title: titleMatch ? titleMatch[1].trim() : '',
    bodyFields: parseCardBodyFields(after),
  };
}

function extractProjectCorrection(meta) {
  const corr = isStr(meta['项目归属更正']) ? meta['项目归属更正'].trim() : '';
  if (!corr || corr === '无') {
    return { from: null, to: null };
  }
  const parts = corr.split(/\s*(?:→|->)\s*/);
  if (parts.length >= 2) {
    const from = parts[0].trim();
    const to = parts[parts.length - 1].trim();
    return {
      from: from && from !== '无' ? from : null,
      to: to && to !== '无' ? to : null,
    };
  }
  return { from: null, to: corr };
}

function resolveCardProject(meta) {
  const { to } = extractProjectCorrection(meta);
  if (to) {
    return to;
  }
  return isStr(meta['来源项目标识']) ? meta['来源项目标识'].trim() : '未知';
}

function parseCardEntry(parsed, folder, fileName, fullPath, seenIds) {
  const m = parsed.meta;
  const reqKeys = ['格式', '编号', '提交幂等键', '完整性指纹', '现场事实指纹', '目标对象'];
  const missing = reqKeys.filter((key) => !isStr(m[key]));
  if (missing.length > 0) {
    return { error: `missing keys: ${missing.join(', ')}` };
  }
  if (m['格式'] !== '规则素材卡/1') {
    return { error: 'invalid card format' };
  }
  if (!isValidHashRef(m['完整性指纹']) || !isValidHashRef(m['现场事实指纹'])) {
    return { error: 'invalid card hash' };
  }
  const layer = normalizeTargetLayer(m['目标对象']);
  if (!TARGET_LAYERS.has(layer)) {
    return { error: 'invalid target_layer' };
  }
  const cardId = m['编号'].trim();
  if (seenIds.has(cardId)) {
    return { error: 'duplicate card_id' };
  }
  seenIds.add(cardId);
  const rawProject = isStr(m['来源项目标识']) ? m['来源项目标识'].trim() : '未知';
  const correction = extractProjectCorrection(m);
  return {
    item: {
      card_id: cardId,
      idempotency_key: m['提交幂等键'].trim(),
      content_hash: m['完整性指纹'].trim(),
      fact_hash: m['现场事实指纹'].trim(),
      related_root: isStr(m['关联原事件编号']) ? m['关联原事件编号'].trim() : '无',
      target_layer: layer,
      category: isStr(m['类型']) ? m['类型'].trim() : '',
      record_date: isStr(m['记录日期']) ? m['记录日期'].trim() : '',
      project: resolveCardProject(m),
      raw_project: rawProject,
      correction_from: correction.from,
      corrected_project: correction.to,
      title: parsed.title,
      body_fields: parsed.bodyFields,
      folder,
      file: fileName,
      path: fullPath,
    },
  };
}

function parseEvolutionEntry(parsed, folder, fileName, fullPath, seenIds) {
  const m = parsed.meta;
  const ids = Array.isArray(m['归结卡片'])
    ? m['归结卡片'].filter(isStr).map((id) => id.trim())
    : [];
  const code = isStr(m['处置结果代码']) ? m['处置结果代码'].trim() : '';
  const validFormat = m['格式'] === '规则演进/1';
  const validDecision = Object.hasOwn(DECISIONS, code);
  if (!validFormat || !isStr(m['编号']) || !isStr(m['决策幂等键']) || !validDecision || !ids.length) {
    return { error: 'invalid evolution frontmatter' };
  }
  const evoId = m['编号'].trim();
  if (seenIds.has(evoId)) {
    return { error: 'duplicate evolution_id' };
  }
  seenIds.add(evoId);
  const contentHash = isValidHashRef(m['完整性指纹']) ? m['完整性指纹'].trim() : '';
  return {
    item: {
      evolution_id: evoId,
      decision_key: m['决策幂等键'].trim(),
      content_hash: contentHash,
      decision: code,
      card_ids: ids,
      record_date: isStr(m['记录日期']) ? m['记录日期'].trim() : '',
      title: parsed.title,
      folder,
      file: fileName,
      path: fullPath,
    },
  };
}

function readAndParseMarkdownEntry(dirPath, ent, folder, kind, seenIds) {
  const fullPath = path.join(dirPath, ent.name);
  let parsed;
  try {
    parsed = parseFrontmatter(fs.readFileSync(fullPath, 'utf8'));
  } catch (err) {
    return { bad: { folder, file: ent.name, path: fullPath, reason: err.code || err.message } };
  }
  if (!parsed) {
    return {
      bad: {
        folder,
        file: ent.name,
        path: fullPath,
        reason: 'missing or malformed YAML frontmatter',
      },
    };
  }
  const res = kind === 'card'
    ? parseCardEntry(parsed, folder, ent.name, fullPath, seenIds)
    : parseEvolutionEntry(parsed, folder, ent.name, fullPath, seenIds);
  if (res.error) {
    return { bad: { folder, file: ent.name, path: fullPath, reason: res.error } };
  }
  return { item: res.item };
}

function scanFolder(vaultRoot, folder, kind) {
  const dirPath = path.join(vaultRoot, folder);
  const items = [];
  const malformed = [];
  const orphan_temps = [];
  const allFiles = new Set();
  const seenIds = new Set();
  if (!pathExists(dirPath)) {
    return { items, malformed, orphan_temps, allFiles, unreadable: false };
  }
  let entries;
  try {
    entries = codePointSort(
      fs.readdirSync(dirPath, { withFileTypes: true }),
      (ent) => ent.name,
    );
  } catch (err) {
    malformed.push({ folder, file: '', path: dirPath, reason: err.code || err.message });
    return { items, malformed, orphan_temps, allFiles, unreadable: true };
  }
  for (const ent of entries) {
    if (ent.name === '.DS_Store') {
      continue;
    }
    if (ent.name.startsWith('.tmp-')) {
      orphan_temps.push(`${folder}/${ent.name}`);
      continue;
    }
    if (!ent.isFile() || !ent.name.endsWith('.md')) {
      continue;
    }
    allFiles.add(ent.name);
    const parsed = readAndParseMarkdownEntry(dirPath, ent, folder, kind, seenIds);
    if (parsed.bad) {
      malformed.push(parsed.bad);
    } else {
      items.push(parsed.item);
    }
  }
  return { items, malformed, orphan_temps, allFiles, unreadable: false };
}

// ---- Atomic Allocator & Input Validator ----

function allocateUniqueId(prefix, ymd, usedIds, usedFiles, slug) {
  for (let i = 0; i < 32; i++) {
    const candidate = `${prefix}-${ymd}-${crypto.randomBytes(3).toString('hex')}`;
    const fileName = slug ? `${candidate}-${slug}.md` : `${candidate}.md`;
    if (!usedIds.has(candidate) && !usedFiles.has(fileName)) {
      return { id: candidate, fileName };
    }
  }
  return null;
}

function allocAndWrite(dirPath, prefix, ymd, usedIds, usedFiles, slug, buildMd, verifyFn) {
  const alloc = allocateUniqueId(prefix, ymd, usedIds, usedFiles, slug);
  if (!alloc) {
    return { ok: false, error: 'ID_ALLOCATION_FAILED' };
  }
  const finalPath = path.join(dirPath, alloc.fileName);
  const content = buildMd(alloc.id);
  const preParsed = parseFrontmatter(content);
  if (!preParsed || !verifyFn(preParsed.meta, alloc.id)) {
    return { ok: false, error: 'WRITE_VERIFY_FAILED' };
  }
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    atomicWriteFileSync(finalPath, content, { exclusive: true });
    const postParsed = parseFrontmatter(fs.readFileSync(finalPath, 'utf8'));
    if (!postParsed || !verifyFn(postParsed.meta, alloc.id)) {
      try {
        fs.unlinkSync(finalPath);
      } catch {
        // Best-effort rollback on read-back mismatch
      }
      return { ok: false, error: 'WRITE_VERIFY_FAILED' };
    }
    return { ok: true, id: alloc.id, path: finalPath };
  } catch (err) {
    return { ok: false, error: err.code || err.message };
  }
}

function validateRecordDate(rawDate, errors) {
  if (rawDate === undefined || rawDate === null) {
    return new Date().toISOString().slice(0, 10);
  }
  if (!isStr(rawDate) || !isValidIsoDate(rawDate.trim())) {
    errors.push('record_date must be a valid YYYY-MM-DD date');
    return '';
  }
  return rawDate.trim();
}

function validateInput(input, reqFields, extraErrors) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      err: {
        exitCode: 1,
        status: 'schema_invalid',
        error_code: 'SCHEMA_INVALID',
        errors: ['input must be a JSON object'],
      },
    };
  }
  const red = checkRedaction(input);
  if (!red.ok) {
    return {
      err: {
        exitCode: 1,
        status: 'redaction_violation',
        error_code: 'REDACTION_VIOLATION',
        violations: red.violations,
      },
    };
  }
  const errors = [];
  for (const field of reqFields) {
    if (!isStr(input[field])) {
      errors.push(`missing required field: ${field}`);
    }
  }
  errors.push(...extraErrors(input));
  const record_date = validateRecordDate(input.record_date, errors);
  if (errors.length > 0) {
    return {
      err: {
        exitCode: 1,
        status: 'schema_invalid',
        error_code: 'SCHEMA_INVALID',
        errors,
      },
    };
  }
  return { record_date };
}

// ---- runVaultInit ----

function bootstrapVaultStructure(realRoot) {
  const created = [];
  const preserved = [];
  for (const dir of VAULT_SUBDIRS) {
    const dirPath = path.join(realRoot, dir);
    if (pathExists(dirPath)) {
      preserved.push(`${dir}/`);
    } else {
      fs.mkdirSync(dirPath, { recursive: true });
      created.push(`${dir}/`);
    }
  }
  const readme = [
    '# 规则演进建议库（Rule Evolution Vault）',
    '',
    `- \`${DIRS.pending}/\`：待聚合规则素材卡`,
    `- \`${DIRS.archived}/\`：已采纳或否决并原子归档的素材卡`,
    `- \`${DIRS.evolution}/\`：规则演进决策记录（\`RE-*\`）`,
    `- \`${DIRS.templates}/\`：单源模板（与 \`vault-tool.mjs template\` 一致）`,
    '',
  ].join('\n');
  const starterFiles = [
    ['README.md', readme],
    [`${DIRS.templates}/rule-card-template.md`, renderTemplate('card')],
    [`${DIRS.templates}/rule-evolution-template.md`, renderTemplate('evolution')],
  ];
  for (const [rel, body] of starterFiles) {
    try {
      atomicWriteFileSync(path.join(realRoot, rel), body, { exclusive: true });
      created.push(rel);
    } catch (err) {
      if (err.code === 'EEXIST') {
        preserved.push(rel);
      } else {
        throw err;
      }
    }
  }
  return { created, preserved };
}

function executeVaultInitBody(lexical, doBind, forceBind, pointerPath, opts, env) {
  const candidateReal = resolveDeepPath(lexical);
  const curCfg = resolveVaultConfig({ configDir: opts.configDir, env });
  const sameVault = curCfg.state === 'valid' && curCfg.vault_root === candidateReal;
  if (doBind && !forceBind && curCfg.state !== 'unbound' && !sameVault) {
    return {
      exitCode: 1,
      status: 'pointer_conflict',
      error_code: 'POINTER_CONFLICT',
      vault_root: candidateReal,
      pointer_path: curCfg.pointer_path,
      existing_pointer_state: curCfg.state,
      existing_vault_root: curCfg.vault_root,
      reason: 'rule_vault_root points elsewhere or is malformed; pass --force-bind to overwrite',
    };
  }
  fs.mkdirSync(lexical, { recursive: true });
  const realRoot = fs.realpathSync(lexical);
  const layoutAfter = assertSafeVaultLayout(realRoot, {
    subdirs: VAULT_SUBDIRS,
    pointerPath: doBind ? pointerPath : null,
    env,
  });
  if (!layoutAfter.ok) {
    return {
      exitCode: 1,
      status: 'refused_protected_path',
      error_code: 'PROTECTED_PATH',
      vault_root: realRoot,
      reason: layoutAfter.reason,
    };
  }
  const { created, preserved } = withFileLockSync(realRoot, LOCK_NAME, () => {
    return bootstrapVaultStructure(realRoot);
  });
  if (doBind) {
    const exclusivePtr = curCfg.state === 'unbound' && !forceBind;
    atomicWriteFileSync(pointerPath, `${realRoot}\n`, { exclusive: exclusivePtr });
  }
  return {
    exitCode: 0,
    status: doBind ? 'initialized_and_bound' : 'initialized',
    vault_root: realRoot,
    created,
    preserved,
    bound: doBind,
    pointer_path: pointerPath,
    pointer_state: doBind ? 'valid' : curCfg.state,
  };
}

function validateInitRequest(opts, env) {
  if (!isStr(opts.vaultDir)) {
    return {
      err: {
        exitCode: 1,
        status: 'schema_invalid',
        error_code: 'SCHEMA_INVALID',
        reason: 'vaultDir is required',
      },
    };
  }
  const expanded = expandHome(opts.vaultDir, env);
  if (!expanded) {
    return {
      err: {
        exitCode: 1,
        status: 'schema_invalid',
        error_code: 'SCHEMA_INVALID',
        reason: 'unable to resolve vaultDir (HOME unavailable)',
      },
    };
  }
  const lexical = path.resolve(expanded);
  if (isProtectedRulePath(lexical, { includeGit: true, env })) {
    return {
      err: {
        exitCode: 1,
        status: 'refused_protected_path',
        error_code: 'PROTECTED_PATH',
        vault_root: lexical,
        reason: 'refused protected or .git path',
      },
    };
  }
  const forceBind = Boolean(opts.forceBind ?? opts.force_bind);
  const doBind = Boolean(opts.bind || forceBind);
  const configDir = getConfigDir(opts.configDir, env);
  const pointerPath = configDir ? path.join(configDir, POINTER_FILE) : null;
  if (doBind && !pointerPath) {
    return {
      err: {
        exitCode: 1,
        status: 'pointer_unavailable',
        error_code: 'POINTER_UNAVAILABLE',
        reason: 'config directory unavailable',
      },
    };
  }
  return { lexical, forceBind, doBind, configDir, pointerPath };
}

export function runVaultInit(vaultDir, options = {}) {
  const opts = vaultDir && typeof vaultDir === 'object' ? vaultDir : { ...options, vaultDir };
  const env = opts.env ?? process.env;
  const req = validateInitRequest(opts, env);
  if (req.err) {
    return req.err;
  }
  const layout = assertSafeVaultLayout(req.lexical, {
    subdirs: VAULT_SUBDIRS,
    pointerPath: req.doBind ? req.pointerPath : null,
    env,
  });
  if (!layout.ok) {
    const isSchema = layout.reason.includes('not a directory') || layout.reason.includes('unavailable');
    return {
      exitCode: 1,
      status: isSchema ? 'schema_invalid' : 'refused_protected_path',
      error_code: isSchema ? 'SCHEMA_INVALID' : 'PROTECTED_PATH',
      vault_root: req.lexical,
      reason: layout.reason,
    };
  }
  if (req.doBind && pathExists(req.pointerPath) && fs.lstatSync(req.pointerPath).isDirectory()) {
    return {
      exitCode: 1,
      status: 'pointer_unavailable',
      error_code: 'POINTER_UNAVAILABLE',
      pointer_path: req.pointerPath,
      reason: 'rule_vault_root exists and is a directory',
    };
  }
  if (req.doBind) {
    return withFileLockSync(req.configDir, POINTER_LOCK_NAME, () => {
      return executeVaultInitBody(
        req.lexical,
        req.doBind,
        req.forceBind,
        req.pointerPath,
        opts,
        env,
      );
    });
  }
  return executeVaultInitBody(req.lexical, req.doBind, req.forceBind, req.pointerPath, opts, env);
}

// ---- Triage & Read-Only Rule Audit ----

function resolveRootEventId(card, allCardsById) {
  let root = card.related_root !== '无' ? card.related_root : card.card_id;
  const seen = new Set([card.card_id]);
  while (allCardsById.has(root) && !seen.has(root)) {
    seen.add(root);
    const parent = allCardsById.get(root);
    if (!parent.related_root || parent.related_root === '无') {
      break;
    }
    root = parent.related_root;
  }
  return root;
}

function resolveEffectiveProjectsForCluster(clusterCards, rootId, allCardsById) {
  const replacements = new Map();
  const rootCard = clusterCards.find((c) => c.card_id === rootId) || allCardsById?.get(rootId);
  const corrections = codePointSort(
    clusterCards.filter((c) => Boolean(c.corrected_project)),
    (c) => `${c.record_date}\0${c.card_id}`,
  );
  for (const c of corrections) {
    const src = c.correction_from || rootCard?.raw_project || null;
    if (src && src !== '未知') {
      replacements.set(src, c.corrected_project);
    }
  }
  const projects = new Set();
  for (const c of clusterCards) {
    let proj = c.corrected_project || c.project;
    for (let hop = 0; hop < 4 && replacements.has(proj) && replacements.get(proj) !== proj; hop++) {
      proj = replacements.get(proj);
    }
    if (proj && proj !== '未知') {
      projects.add(proj);
    }
  }
  return codePointSort([...projects]);
}

function buildTriageSummary(pendingItems, allCardsById) {
  const clusters = new Map();
  for (const card of pendingItems) {
    const rootId = resolveRootEventId(card, allCardsById);
    const clusterKey = `${card.target_layer}\0${rootId}`;
    if (!clusters.has(clusterKey)) {
      clusters.set(clusterKey, { rootId, targetLayer: card.target_layer, cards: [] });
    }
    clusters.get(clusterKey).cards.push(card);
  }
  const scriptOrTest = [];
  const crossProject = [];
  const singleDefer = [];
  for (const cluster of clusters.values()) {
    const knownProjects = resolveEffectiveProjectsForCluster(
      cluster.cards,
      cluster.rootId,
      allCardsById,
    );
    const cats = new Set();
    for (const c of cluster.cards) {
      if (c.category) {
        cats.add(c.category);
      }
    }
    const entry = {
      root_id: cluster.rootId,
      target_layer: cluster.targetLayer,
      card_ids: codePointSort(cluster.cards.map((c) => c.card_id)),
      card_count: cluster.cards.length,
      categories: codePointSort([...cats]),
      distinct_known_projects: knownProjects.length,
      known_projects: knownProjects,
      titles: cluster.cards.map((c) => c.title),
    };
    if (cats.has('复发需转脚本或测试')) {
      scriptOrTest.push(entry);
    } else if (knownProjects.length >= 2 || cats.has('死引用') || cats.has('规则冲突')) {
      crossProject.push(entry);
    } else {
      singleDefer.push(entry);
    }
  }
  return {
    script_or_test_candidates: scriptOrTest,
    cross_project_promotions: crossProject,
    single_project_deferrals: singleDefer,
  };
}

function collectMarkdownFiles(dirPath, depth, out) {
  if (depth > 3 || !pathExists(dirPath)) {
    return;
  }
  let entries;
  try {
    entries = codePointSort(
      fs.readdirSync(dirPath, { withFileTypes: true }),
      (ent) => ent.name,
    );
  } catch {
    return;
  }
  for (const ent of entries) {
    if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === '.DS_Store') {
      continue;
    }
    const full = path.join(dirPath, ent.name);
    if (ent.isDirectory()) {
      collectMarkdownFiles(full, depth + 1, out);
    } else if ((ent.isFile() || ent.isSymbolicLink()) && RULE_DOC_EXT_RE.test(ent.name)) {
      out.push(full);
    }
  }
}

function discoverRuleCandidates(opts, env) {
  const explicit = Array.isArray(opts.ruleFiles) ? opts.ruleFiles.filter(isStr) : [];
  if (explicit.length > 0) {
    return explicit.map((item) => path.resolve(expandHome(item, env)));
  }
  const rootRaw = isStr(opts.ruleRoot) ? expandHome(opts.ruleRoot, env) : process.cwd();
  const rootAbs = path.resolve(rootRaw);
  const found = [];
  for (const rel of STANDARD_RULE_FILES) {
    const full = path.join(rootAbs, rel);
    if (pathExists(full)) {
      found.push(full);
    }
  }
  for (const relDir of STANDARD_RULE_DIRS) {
    collectMarkdownFiles(path.join(rootAbs, relDir), 0, found);
  }
  return codePointSort([...new Set(found)]);
}

function stripMarkdownFences(text) {
  const out = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  for (const line of stripBom(text).replace(/\r\n?/g, '\n').split('\n')) {
    const fence = matchFenceBoundary(line, inFence, fenceChar, fenceLen);
    if (fence.matched) {
      inFence = fence.nextInFence;
      fenceChar = fence.nextChar;
      fenceLen = fence.nextLen;
      continue;
    }
    if (!inFence) {
      out.push(line);
    }
  }
  return out.join('\n');
}

const AUDIT_FILE_EXT_RE = new RegExp(
  '\\.(?:md|mdx|mjs|cjs|js|ts|tsx|jsx|py|sh|zsh|bash|json|jsonc' +
    '|ya?ml|toml|txt|ini|cfg|conf|lock|go|rs|css|html|sql|env)$',
  'i',
);
const AUDIT_FRAMEWORK_JS_RE =
  /(?:^|\/)(?:Next|Node|Nuxt|Vue|React|Angular|Svelte|Three|Chart|Express|Nest)\.js$/i;
const AUDIT_MIME_PREFIX_RE = /^(?:application|text|image|audio|video|font|multipart)\//i;

function isPlausibleLocalPathRef(raw, allowBareFile = false) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed.startsWith('#') || /^[a-z]+:\/\//i.test(trimmed)) {
    return false;
  }
  if (/^(?:mailto|data|javascript):/i.test(trimmed) || AUDIT_MIME_PREFIX_RE.test(trimmed)) {
    return false;
  }
  if (/[<>*?{}\s$`]/.test(trimmed) || trimmed.includes('..*') || AUDIT_FRAMEWORK_JS_RE.test(trimmed)) {
    return false;
  }
  if (/^(?:\.\.?\/|~\/|\/|[A-Za-z]:[\\/])/.test(trimmed)) {
    return true;
  }
  if (trimmed.includes('/')) {
    return AUDIT_FILE_EXT_RE.test(trimmed);
  }
  return allowBareFile && AUDIT_FILE_EXT_RE.test(trimmed);
}

function extractLocalPathRefs(text) {
  const cleaned = stripMarkdownFences(text);
  const refs = new Set();
  const linkRe = /\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
  let m;
  while ((m = linkRe.exec(cleaned)) !== null) {
    const target = m[1].split('#')[0].split('?')[0];
    if (isPlausibleLocalPathRef(target, true)) {
      refs.add(target);
    }
  }
  const codeRe = /`([^`\n]+)`/g;
  while ((m = codeRe.exec(cleaned)) !== null) {
    const candidate = m[1].trim().split('#')[0];
    if (isPlausibleLocalPathRef(candidate, false)) {
      refs.add(candidate);
    }
  }
  return codePointSort([...refs]);
}

function isLocalPathMissing(ref, baseDir, ruleRoot, env) {
  let decoded = ref;
  try {
    decoded = decodeURIComponent(ref);
  } catch {
    decoded = ref;
  }
  const expanded = expandHome(decoded, env);
  if (!expanded) {
    return false;
  }
  const candidates = path.isAbsolute(expanded)
    ? [path.resolve(expanded)]
    : [path.resolve(baseDir, expanded)];
  if (!path.isAbsolute(expanded) && ruleRoot) {
    candidates.push(path.resolve(ruleRoot, expanded));
  }
  for (const absPath of candidates) {
    try {
      fs.statSync(absPath);
      return false;
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') {
        return false;
      }
    }
  }
  return true;
}

function getRuleBudget(filePath) {
  const base = path.basename(filePath).toLowerCase();
  if (base === 'claude.md' || base === 'claude.local.md') {
    return { budget_kind: 'lines', budget_limit: 200 };
  }
  if (base === 'agents.md' || base === 'agents.override.md') {
    return { budget_kind: 'bytes', budget_limit: 32768 };
  }
  return { budget_kind: 'bytes', budget_limit: 24576 };
}

function extractClaudeAtImports(text, baseDir, env) {
  const cleaned = stripMarkdownFences(text)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/(`+)([\s\S]*?)\1/g, ' ');
  const imports = new Set();
  CLAUDE_AT_IMPORT_RE.lastIndex = 0;
  let m;
  while ((m = CLAUDE_AT_IMPORT_RE.exec(cleaned)) !== null) {
    const expanded = expandHome(m[1], env);
    if (!expanded) {
      continue;
    }
    const resolved = path.isAbsolute(expanded)
      ? path.resolve(expanded)
      : path.resolve(baseDir, expanded);
    imports.add(resolveDeepPath(resolved));
  }
  return imports;
}

function resolveInstructionProjectDir(absPath, env) {
  const base = path.basename(absPath).toLowerCase();
  const parent = path.dirname(absPath);
  const parentBase = path.basename(parent).toLowerCase();
  const globalRoots = [];
  const homeClaude = expandHome('~/.claude', env);
  if (homeClaude) {
    globalRoots.push(resolveDeepPath(homeClaude));
  }
  const claudeConfigDir = String(env?.CLAUDE_CONFIG_DIR ?? '').trim();
  if (claudeConfigDir) {
    const expandedCfg = expandHome(claudeConfigDir, env);
    if (expandedCfg) {
      globalRoots.push(resolveDeepPath(expandedCfg));
    }
  }
  const parentDeep = resolveDeepPath(parent);
  if (globalRoots.includes(parentDeep)) {
    return null;
  }
  if ((base === 'claude.md' || base === 'claude.local.md') && parentBase === '.claude') {
    return path.dirname(parent);
  }
  if (base === 'claude.md' || base === 'claude.local.md' || base === 'agents.md') {
    if (INSTRUCTION_HIDDEN_PARENTS.has(parentBase)) {
      return null;
    }
    return parent;
  }
  return null;
}

function auditSingleRuleFile(absPath, ruleRoot, env) {
  let lst = null;
  try {
    lst = fs.lstatSync(absPath);
  } catch {
    lst = null;
  }
  const isSymlink = Boolean(lst?.isSymbolicLink());
  let symlinkTarget = null;
  if (isSymlink) {
    try {
      symlinkTarget = redactOutputPath(fs.readlinkSync(absPath), env);
    } catch {
      symlinkTarget = null;
    }
  }
  const symlinkMeta = isSymlink ? { is_symlink: true, symlink_target: symlinkTarget } : {};
  const deep = resolveDeepPath(absPath);
  if (isCredentialFilePath(absPath) || isCredentialFilePath(deep)) {
    return {
      refused: {
        path: redactOutputPath(absPath, env),
        reason: 'credential_file_refused',
        ...symlinkMeta,
      },
    };
  }
  if (!RULE_DOC_EXT_RE.test(absPath) || !RULE_DOC_EXT_RE.test(deep)) {
    return {
      refused: {
        path: redactOutputPath(absPath, env),
        reason: 'non_markdown_file',
        ...symlinkMeta,
      },
    };
  }
  let st;
  let buf;
  try {
    st = fs.statSync(absPath);
    if (!st.isFile()) {
      return {
        refused: {
          path: redactOutputPath(absPath, env),
          reason: 'not_a_regular_file',
          ...symlinkMeta,
        },
      };
    }
    buf = fs.readFileSync(absPath);
  } catch (err) {
    return {
      refused: {
        path: redactOutputPath(absPath, env),
        reason: err.code || err.message,
        ...symlinkMeta,
      },
    };
  }
  const text = buf.toString('utf8');
  const bytes = buf.length;
  const lines = countLines(text);
  const { budget_kind, budget_limit } = getRuleBudget(absPath);
  const metric = budget_kind === 'lines' ? lines : bytes;
  const budget_usage_pct = Number(((metric / budget_limit) * 100).toFixed(1));
  const refs = extractLocalPathRefs(text);
  const baseDir = path.dirname(absPath);
  const dead = [];
  for (const ref of refs) {
    if (isLocalPathMissing(ref, baseDir, ruleRoot, env)) {
      dead.push(redactOutputPath(ref, env));
    }
  }
  return {
    audited: {
      path: redactOutputPath(absPath, env),
      bytes,
      lines,
      budget_kind,
      budget_limit,
      budget_usage_pct,
      over_budget: metric > budget_limit,
      dead_path_refs: dead,
      is_symlink: isSymlink,
      symlink_target: symlinkTarget,
    },
    _realKey: `${st.dev}:${st.ino}`,
    _realPath: deep,
    _absPath: absPath,
    _atImports: extractClaudeAtImports(text, baseDir, env),
  };
}

function collectCoexistenceWarnings(auditedEntries, env) {
  const groups = new Map();
  for (const entry of auditedEntries) {
    const projectDirRaw = resolveInstructionProjectDir(entry._absPath, env);
    if (!projectDirRaw) {
      continue;
    }
    const groupKey = resolveDeepPath(projectDirRaw);
    if (!groups.has(groupKey)) {
      groups.set(groupKey, { projectDirRaw, claudeEntries: [], agentsEntry: null });
    }
    const group = groups.get(groupKey);
    const base = path.basename(entry._absPath).toLowerCase();
    if (base === 'claude.md' || base === 'claude.local.md') {
      group.claudeEntries.push(entry);
    } else if (base === 'agents.md' && !group.agentsEntry) {
      group.agentsEntry = entry;
    }
  }
  const warnings = [];
  for (const group of groups.values()) {
    if (group.claudeEntries.length === 0 || !group.agentsEntry) {
      continue;
    }
    const agentsEntry = group.agentsEntry;
    const isLinked = group.claudeEntries.some(
      (ce) => ce._realKey === agentsEntry._realKey || ce._atImports.has(agentsEntry._realPath),
    );
    if (!isLinked) {
      warnings.push({
        code: 'CLAUDE_AGENTS_UNLINKED_COEXISTENCE',
        project_dir: redactOutputPath(group.projectDirRaw, env),
        claude_files: codePointSort([...new Set(group.claudeEntries.map((e) => e.audited.path))]),
        agents_file: agentsEntry.audited.path,
        message:
          'CLAUDE.md family and AGENTS.md coexist without symlink or @AGENTS.md import; clients that skip AGENTS.md when CLAUDE.md exists may diverge.',
      });
    }
  }
  return codePointSort(warnings, (w) => w.project_dir);
}

function runRuleAudit(opts, env) {
  const candidates = discoverRuleCandidates(opts, env);
  const ruleRoot = isStr(opts.ruleRoot) ? path.resolve(expandHome(opts.ruleRoot, env)) : null;
  const audited_files = [];
  const auditedEntries = [];
  const refused_files = [];
  let over_budget_count = 0;
  let dead_path_count = 0;
  for (const absPath of candidates) {
    const res = auditSingleRuleFile(absPath, ruleRoot, env);
    if (res.refused) {
      refused_files.push(res.refused);
    } else if (res.audited) {
      audited_files.push(res.audited);
      auditedEntries.push(res);
      if (res.audited.over_budget) {
        over_budget_count += 1;
      }
      dead_path_count += res.audited.dead_path_refs.length;
    }
  }
  const coexistence_warnings = collectCoexistenceWarnings(auditedEntries, env);
  return { audited_files, over_budget_count, dead_path_count, coexistence_warnings, refused_files };
}

// ---- runVaultStatus ----

function formatPendingCardSummary(card, includeCard) {
  const base = {
    card_id: card.card_id,
    title: card.title,
    category: card.category,
    project: card.project,
    related_root: card.related_root,
    record_date: card.record_date,
    file: card.file,
    path: card.path,
  };
  if (!includeCard) {
    return base;
  }
  return {
    ...base,
    idempotency_key: card.idempotency_key,
    content_hash: card.content_hash,
    fact_hash: card.fact_hash,
    trigger_fact: card.body_fields.trigger_fact || '',
    rule_gap: card.body_fields.rule_gap || '',
    minimal_draft: card.body_fields.minimal_draft || '',
    falsifiable_case: card.body_fields.falsifiable_case || '',
    scope_and_unknowns: card.body_fields.scope_and_unknowns || '',
  };
}

function buildStatusLayerGroups(pendingItems, allCardsById, includeCard) {
  const groups = Object.create(null);
  for (const card of pendingItems) {
    if (!groups[card.target_layer]) {
      groups[card.target_layer] = { cards: [], _byRoot: new Map() };
    }
    const g = groups[card.target_layer];
    g.cards.push(formatPendingCardSummary(card, includeCard));
    const rootId = resolveRootEventId(card, allCardsById);
    if (!g._byRoot.has(rootId)) {
      g._byRoot.set(rootId, []);
    }
    g._byRoot.get(rootId).push(card);
  }
  const finalized = Object.create(null);
  for (const layer of codePointSort(Object.keys(groups))) {
    const g = groups[layer];
    const projects = new Set();
    for (const [rootId, rootCards] of g._byRoot.entries()) {
      for (const proj of resolveEffectiveProjectsForCluster(rootCards, rootId, allCardsById)) {
        projects.add(proj);
      }
    }
    finalized[layer] = {
      cards: g.cards,
      root_event_count: g._byRoot.size,
      distinct_known_projects: projects.size,
      known_projects: codePointSort([...projects]),
    };
  }
  return finalized;
}

function buildInterruptedMoves(pendingItems, evolutionItems) {
  const closedByCard = new Map();
  for (const re of evolutionItems) {
    if (!TERMINAL_DECISIONS.has(re.decision)) {
      continue;
    }
    for (const cid of re.card_ids) {
      if (!closedByCard.has(cid)) {
        closedByCard.set(cid, re);
      }
    }
  }
  const interrupted = [];
  for (const card of pendingItems) {
    if (!closedByCard.has(card.card_id)) {
      continue;
    }
    const re = closedByCard.get(card.card_id);
    interrupted.push({
      card_id: card.card_id,
      card_path: card.path,
      evolution_id: re.evolution_id,
      decision: re.decision,
      evolution_path: re.path,
    });
  }
  return interrupted;
}

function buildEmptyStatus(base, ruleAudit) {
  const res = {
    ...base,
    pending_count: 0,
    archived_count: 0,
    evolution_count: 0,
    groups_by_target_layer: Object.create(null),
    triage_summary: {
      script_or_test_candidates: [],
      cross_project_promotions: [],
      single_project_deferrals: [],
    },
    interrupted_moves: [],
    malformed_cards: [],
    orphan_temps: [],
  };
  if (ruleAudit) {
    res.rule_audit = ruleAudit;
  }
  return res;
}

export function runVaultStatus(options = {}) {
  const opts = typeof options === 'string' ? { vault: options } : (options || {});
  const env = opts.env ?? process.env;
  const cfg = resolveVaultConfig(opts);
  const includeCard = Boolean(opts.includeCard ?? opts.include_card);
  const auditRules = Boolean(opts.auditRules ?? opts.audit_rules);
  const ruleAudit = auditRules ? runRuleAudit(opts, env) : null;
  const base = {
    exitCode: cfg.state === 'invalid' ? 1 : 0,
    pointer_state: cfg.state,
    vault_root: cfg.vault_root,
    pointer_path: cfg.pointer_path,
    reason: cfg.reason,
  };
  if (cfg.state !== 'valid' && cfg.state !== 'override') {
    return buildEmptyStatus(base, ruleAudit);
  }
  const pending = scanFolder(cfg.vault_root, DIRS.pending, 'card');
  const archived = scanFolder(cfg.vault_root, DIRS.archived, 'card');
  const evolutions = scanFolder(cfg.vault_root, DIRS.evolution, 'evolution');
  const allCardsById = new Map();
  for (const card of [...archived.items, ...pending.items]) {
    allCardsById.set(card.card_id, card);
  }
  const result = {
    ...base,
    pending_count: pending.items.length,
    archived_count: archived.items.length,
    evolution_count: evolutions.items.length,
    groups_by_target_layer: buildStatusLayerGroups(pending.items, allCardsById, includeCard),
    triage_summary: buildTriageSummary(pending.items, allCardsById),
    interrupted_moves: buildInterruptedMoves(pending.items, evolutions.items),
    malformed_cards: [...pending.malformed, ...archived.malformed, ...evolutions.malformed],
    orphan_temps: [...pending.orphan_temps, ...archived.orphan_temps, ...evolutions.orphan_temps],
  };
  if (ruleAudit) {
    result.rule_audit = ruleAudit;
  }
  return result;
}

// ---- runVaultCapture ----

function computeCaptureHashes(payload, rawTargetLayer) {
  const factHex24 = sha256Hex(normText(payload.trigger_fact).toLowerCase()).slice(0, 24);
  const baseTuple = [
    payload.target_layer,
    payload.category,
    payload.related_root,
    payload.title,
    payload.trigger_fact,
    payload.rule_gap,
    payload.minimal_draft,
    payload.falsifiable_case,
    payload.scope_and_unknowns,
  ];
  const legacyHex24 = sha256Hex(JSON.stringify(baseTuple.map(normText))).slice(0, 24);
  const newHex24 = sha256Hex(JSON.stringify([...baseTuple, payload.project].map(normText))).slice(0, 24);
  const rawBaseTuple = [rawTargetLayer, ...baseTuple.slice(1)];
  const legacyAliasHex24 = rawTargetLayer !== payload.target_layer
    ? sha256Hex(JSON.stringify(rawBaseTuple.map(normText))).slice(0, 24)
    : '';
  return {
    factHex24,
    fact_hash: `sha256:${factHex24}`,
    newHex24,
    legacyHex24,
    legacyAliasHex24,
    content_hash: `sha256:${newHex24}`,
  };
}

function isMatchingCardRetry(existing, project, hashes) {
  if (normText(existing.project) !== normText(project)) {
    return false;
  }
  if (existing.content_hash === hashes.content_hash) {
    return true;
  }
  const existingHex = hashHex(existing.content_hash);
  if (existingHex.startsWith(hashes.newHex24) || existingHex.startsWith(hashes.legacyHex24)) {
    return true;
  }
  return Boolean(hashes.legacyAliasHex24 && existingHex.startsWith(hashes.legacyAliasHex24));
}

function makeDraftFallback(payload, hashes, pointerState, reason) {
  return {
    exitCode: 0,
    status: 'draft_not_persisted',
    pointer_state: pointerState,
    reason,
    fact_hash: hashes.fact_hash,
    content_hash: hashes.content_hash,
    markdown: renderTemplate('card', {
      ...payload,
      card_id: '暂未分配',
      status: '暂未入库',
      fact_hash: hashes.fact_hash,
      content_hash: hashes.content_hash,
    }),
    hint: 'Run `node scripts/vault-tool.mjs init <vaultDir> --bind` (or pass `--vault <vaultDir>`) to persist cards.',
  };
}

function checkCaptureDuplicates(allCards, payload, hashes, malformed_cards, orphan_temps) {
  const byKey = allCards.find((card) => card.idempotency_key === payload.idempotency_key);
  if (byKey) {
    if (isMatchingCardRetry(byKey, payload.project, hashes)) {
      return {
        exitCode: 0,
        status: 'exact_retry',
        card_id: byKey.card_id,
        folder: byKey.folder,
        path: byKey.path,
        fact_hash: hashes.fact_hash,
        content_hash: hashes.content_hash,
        malformed_cards,
        orphan_temps,
      };
    }
    return {
      exitCode: 1,
      status: 'key_conflict',
      error_code: 'KEY_CONFLICT',
      existing_card_id: byKey.card_id,
      existing_folder: byKey.folder,
      existing_path: byKey.path,
      malformed_cards,
      orphan_temps,
    };
  }
  if (payload.related_root === '无') {
    const dup = allCards.find((card) => hashHex(card.fact_hash).startsWith(hashes.factHex24));
    if (dup) {
      return {
        exitCode: 2,
        status: 'duplicate_fact_candidate',
        existing_card_id: dup.card_id,
        existing_folder: dup.folder,
        existing_path: dup.path,
        fact_hash: hashes.fact_hash,
        content_hash: hashes.content_hash,
        malformed_cards,
        orphan_temps,
      };
    }
  }
  return null;
}

function writePersistedCard(vaultRoot, pending, archived, allCards, payload, hashes) {
  const usedFiles = new Set([...pending.allFiles, ...archived.allFiles]);
  const usedIds = new Set([
    ...allCards.map((card) => card.card_id),
    ...[...usedFiles]
      .map((name) => name.match(/^(R-\d{8}-[0-9a-f]{6})/)?.[1])
      .filter(Boolean),
  ]);
  const pendingDir = path.join(vaultRoot, DIRS.pending);
  const slug = buildCardSlug(payload.title);
  const ymd = payload.record_date.replace(/-/g, '');
  return allocAndWrite(
    pendingDir,
    'R',
    ymd,
    usedIds,
    usedFiles,
    slug,
    (id) => renderTemplate('card', {
      ...payload,
      card_id: id,
      status: '待聚合',
      fact_hash: hashes.fact_hash,
      content_hash: hashes.content_hash,
    }),
    (m, id) => {
      return (
        m['格式'] === '规则素材卡/1' &&
        m['编号'] === id &&
        m['完整性指纹'] === hashes.content_hash &&
        m['现场事实指纹'] === hashes.fact_hash &&
        m['提交幂等键'] === payload.idempotency_key
      );
    },
  );
}

function persistCapturedCard(cfg, payload, hashes, env) {
  const layout = assertSafeVaultLayout(cfg.vault_root, { subdirs: VAULT_SUBDIRS, env });
  if (!layout.ok) {
    return makeDraftFallback(payload, hashes, 'invalid', layout.reason);
  }
  const pending = scanFolder(cfg.vault_root, DIRS.pending, 'card');
  const archived = scanFolder(cfg.vault_root, DIRS.archived, 'card');
  if (pending.unreadable) {
    return makeDraftFallback(payload, hashes, cfg.state, 'pending_dir_unreadable');
  }
  if (archived.unreadable) {
    return makeDraftFallback(payload, hashes, cfg.state, 'archived_dir_unreadable');
  }
  const allCards = [...pending.items, ...archived.items];
  const malformed_cards = [...pending.malformed, ...archived.malformed];
  const orphan_temps = [...pending.orphan_temps, ...archived.orphan_temps];
  const dupRes = checkCaptureDuplicates(allCards, payload, hashes, malformed_cards, orphan_temps);
  if (dupRes) {
    return dupRes;
  }
  const wr = writePersistedCard(cfg.vault_root, pending, archived, allCards, payload, hashes);
  if (!wr.ok) {
    return {
      exitCode: 1,
      status: 'write_failed',
      error_code: wr.error,
      malformed_cards,
      orphan_temps,
    };
  }
  return {
    exitCode: 0,
    status: 'persisted',
    card_id: wr.id,
    folder: DIRS.pending,
    path: wr.path,
    fact_hash: hashes.fact_hash,
    content_hash: hashes.content_hash,
    malformed_cards,
    orphan_temps,
  };
}

function validateCaptureExtra(item) {
  const errs = [];
  if (isStr(item.target_layer)) {
    const normalized = normalizeTargetLayer(item.target_layer);
    if (!TARGET_LAYERS.has(normalized)) {
      errs.push(`invalid target_layer: ${item.target_layer}`);
    }
  }
  if (isStr(item.category) && !CARD_CATEGORIES.has(item.category.trim())) {
    errs.push(`invalid category: ${item.category}`);
  }
  if (item.related_root !== undefined && item.related_root !== null && !isStr(item.related_root)) {
    errs.push('related_root must be a non-empty string');
  }
  if (item.source_ref !== undefined && item.source_ref !== null && !isStr(item.source_ref)) {
    errs.push('source_ref must be a non-empty string');
  }
  return errs;
}

export function runVaultCapture(input, options = {}) {
  const opts = options || {};
  const env = opts.env ?? process.env;
  const req = [
    'idempotency_key',
    'title',
    'target_layer',
    'category',
    'project',
    'trigger_fact',
    'rule_gap',
    'minimal_draft',
    'falsifiable_case',
    'scope_and_unknowns',
  ];
  const valid = validateInput(input, req, validateCaptureExtra);
  if (valid.err) {
    return valid.err;
  }
  const rawTargetLayer = input.target_layer.trim();
  const payload = {
    ...Object.fromEntries(req.map((k) => [k, input[k].trim()])),
    target_layer: normalizeTargetLayer(rawTargetLayer),
    related_root: isStr(input.related_root) ? input.related_root.trim() : '无',
    source_ref: isStr(input.source_ref) ? input.source_ref.trim() : 'manual',
    record_date: valid.record_date,
  };
  const hashes = computeCaptureHashes(payload, rawTargetLayer);
  const cfg = resolveVaultConfig(opts);
  const dryRun = Boolean(opts.dryRun ?? opts.dry_run);
  const pendingDir = cfg.vault_root ? path.join(cfg.vault_root, DIRS.pending) : null;
  const canPersist = !dryRun &&
    (cfg.state === 'valid' || cfg.state === 'override') &&
    isVaultDirWritable(cfg.vault_root, pendingDir);
  if (!canPersist) {
    const reason = dryRun ? 'dry_run' : (cfg.reason || 'vault_not_writable');
    return makeDraftFallback(payload, hashes, cfg.state, reason);
  }
  return withFileLockSync(cfg.vault_root, LOCK_NAME, () => {
    return persistCapturedCard(cfg, payload, hashes, env);
  });
}

// ---- runVaultClose ----

function findMatchingEvolution(evolutions, decisionKey, decision, sortedIds) {
  const expectedIdsCsv = Array.isArray(sortedIds) ? sortedIds.join(',') : '';
  return evolutions.find((re) => {
    if (re.decision_key === decisionKey || re.decision_key.endsWith(`|${decisionKey}`)) {
      return true;
    }
    if (!decision || !expectedIdsCsv) {
      return false;
    }
    const isV3ThreePart =
      re.decision === decision &&
      re.decision_key.startsWith(`${decision}|`) &&
      re.decision_key.split('|').length === 3;
    return isV3ThreePart && codePointSort(re.card_ids).join(',') === expectedIdsCsv;
  });
}

function isEvolutionConflict(existing, decision, closeFields, contentHash, newHex24) {
  if (!existing) {
    return false;
  }
  if (existing.content_hash) {
    if (existing.content_hash === contentHash) {
      return false;
    }
    return !hashHex(existing.content_hash).startsWith(newHex24);
  }
  return (
    normText(existing.title) !== normText(closeFields.title) ||
    existing.decision !== decision
  );
}

function findTerminalViolations(sortedIds, archivedById, evolutions, existing, decision) {
  const terminalByCard = new Map();
  for (const re of evolutions) {
    if (!TERMINAL_DECISIONS.has(re.decision)) {
      continue;
    }
    for (const cid of re.card_ids) {
      if (!terminalByCard.has(cid)) {
        terminalByCard.set(cid, re);
      }
    }
  }
  const closedCards = [];
  for (const cid of sortedIds) {
    const prior = terminalByCard.get(cid);
    if (prior && prior !== existing && prior.decision !== decision) {
      closedCards.push({
        card_id: cid,
        existing_decision: prior.decision,
        existing_evolution_id: prior.evolution_id,
      });
      continue;
    }
    if (!existing && (archivedById.has(cid) || prior)) {
      closedCards.push({
        card_id: cid,
        existing_decision: prior ? prior.decision : 'archived',
        existing_evolution_id: prior ? prior.evolution_id : null,
      });
    }
  }
  return closedCards;
}

function moveCardNonOverwriting(fromPath, toPath) {
  if (pathExists(toPath)) {
    return { ok: false, reason: 'destination_exists' };
  }
  try {
    fs.linkSync(fromPath, toPath);
    fs.unlinkSync(fromPath);
    return { ok: true };
  } catch (err) {
    if (err.code === 'EEXIST') {
      return { ok: false, reason: 'destination_exists' };
    }
    if (err.code !== 'EXDEV' && err.code !== 'EPERM') {
      return { ok: false, reason: err.code || err.message };
    }
    try {
      fs.renameSync(fromPath, toPath);
      return { ok: true };
    } catch (renameErr) {
      return { ok: false, reason: renameErr.code || renameErr.message };
    }
  }
}

function checkCloseMovePreflight(cfg, state, decision, sortedIds) {
  if (decision === 'deferred') {
    return null;
  }
  const pendingDir = path.join(cfg.vault_root, DIRS.pending);
  const archivedDir = path.join(cfg.vault_root, DIRS.archived);
  const writable = isVaultDirWritable(cfg.vault_root, pendingDir) &&
    isVaultDirWritable(cfg.vault_root, archivedDir);
  if (!writable) {
    return {
      exitCode: 1,
      status: 'vault_unavailable',
      error_code: 'VAULT_UNAVAILABLE',
      pointer_state: cfg.state,
      reason: 'pending_or_archived_dir_not_writable',
    };
  }
  const conflicts = [];
  for (const cid of sortedIds) {
    const card = state.pendingById.get(cid);
    if (!card) {
      continue;
    }
    const dest = path.join(archivedDir, card.file);
    if (pathExists(dest)) {
      conflicts.push({ card_id: cid, from: card.path, to: dest, reason: 'destination_exists' });
    }
  }
  if (conflicts.length > 0) {
    return {
      exitCode: 1,
      status: 'move_conflict',
      error_code: 'MOVE_CONFLICT',
      decision,
      decision_key: state.decision_key,
      moved_cards: [],
      move_conflicts: conflicts,
    };
  }
  return null;
}

function checkCloseVaultAndMissing(cfg, state, decision, sortedIds, env) {
  const layout = assertSafeVaultLayout(cfg.vault_root, { subdirs: VAULT_SUBDIRS, env });
  if (!layout.ok) {
    return {
      exitCode: 1,
      status: 'vault_unavailable',
      error_code: 'VAULT_UNAVAILABLE',
      pointer_state: 'invalid',
      reason: layout.reason,
    };
  }
  if (state.pending.unreadable || state.archived.unreadable || state.evolutions.unreadable) {
    return {
      exitCode: 1,
      status: 'vault_unavailable',
      error_code: 'VAULT_UNAVAILABLE',
      pointer_state: cfg.state,
      reason: 'vault_subdir_unreadable',
    };
  }
  const missing = sortedIds.filter((cid) => {
    return !state.pendingById.has(cid) && !state.archivedById.has(cid);
  });
  if (missing.length > 0) {
    return {
      exitCode: 1,
      status: 'missing_cards',
      error_code: 'MISSING_CARDS',
      decision,
      decision_key: state.decision_key,
      missing_cards: missing,
    };
  }
  return null;
}

function runClosePreflight(cfg, state, decision, sortedIds, env) {
  const vaultErr = checkCloseVaultAndMissing(cfg, state, decision, sortedIds, env);
  if (vaultErr) {
    return vaultErr;
  }
  if (isEvolutionConflict(state.existing, decision, state.closeFields, state.content_hash, state.newHex24)) {
    return {
      exitCode: 1,
      status: 'decision_key_conflict',
      error_code: 'DECISION_KEY_CONFLICT',
      existing_evolution_id: state.existing.evolution_id,
      existing_evolution_path: state.existing.path,
      decision,
      decision_key: state.decision_key,
    };
  }
  const alreadyClosed = findTerminalViolations(
    sortedIds,
    state.archivedById,
    state.evolutions.items,
    state.existing,
    decision,
  );
  if (alreadyClosed.length > 0) {
    return {
      exitCode: 1,
      status: 'card_already_closed',
      error_code: 'CARD_ALREADY_CLOSED',
      decision,
      decision_key: state.decision_key,
      closed_cards: alreadyClosed,
    };
  }
  return checkCloseMovePreflight(cfg, state, decision, sortedIds);
}

function buildCloseDryRunResult(cfg, state, decision, sortedIds) {
  const archivedDir = path.join(cfg.vault_root, DIRS.archived);
  const would_move = [];
  const already_archived = [];
  const untouched_cards = [];
  for (const cid of sortedIds) {
    const card = state.pendingById.get(cid);
    if (decision === 'deferred') {
      if (card) {
        untouched_cards.push(cid);
      } else {
        already_archived.push(cid);
      }
    } else if (card) {
      would_move.push({ card_id: cid, from: card.path, to: path.join(archivedDir, card.file) });
    } else {
      already_archived.push(cid);
    }
  }
  return {
    exitCode: 0,
    status: 'dry_run_ready',
    dry_run: true,
    decision,
    decision_key: state.decision_key,
    content_hash: state.content_hash,
    reused_existing: Boolean(state.existing),
    existing_evolution_id: state.existing ? state.existing.evolution_id : null,
    would_move,
    already_archived,
    untouched_cards,
    missing_cards: [],
    move_conflicts: [],
  };
}

function writeNewEvolutionRecord(vaultRoot, evolutions, params) {
  const evoDir = path.join(vaultRoot, DIRS.evolution);
  const usedIds = new Set([
    ...evolutions.items.map((re) => re.evolution_id),
    ...[...evolutions.allFiles]
      .map((name) => name.match(/^(RE-\d{8}-[0-9a-f]{6})/)?.[1])
      .filter(Boolean),
  ]);
  const ymd = params.record_date.replace(/-/g, '');
  return allocAndWrite(
    evoDir,
    'RE',
    ymd,
    usedIds,
    evolutions.allFiles,
    '',
    (id) => renderTemplate('evolution', {
      ...params.closeFields,
      evolution_id: id,
      decision_key: params.decision_key,
      content_hash: params.content_hash,
      decision: params.decision,
      card_ids: params.sortedIds,
      record_date: params.record_date,
    }),
    (m, id) => {
      return (
        m['格式'] === '规则演进/1' &&
        m['编号'] === id &&
        m['决策幂等键'] === params.decision_key &&
        m['完整性指纹'] === params.content_hash &&
        m['处置结果代码'] === params.decision &&
        Array.isArray(m['归结卡片']) &&
        m['归结卡片'].join(',') === params.sortedIds.join(',')
      );
    },
  );
}

function applyCloseCardMoves(vaultRoot, params, pendingById, archivedById) {
  const moved_cards = [];
  const already_archived = [];
  const untouched_cards = [];
  const missing_cards = [];
  const move_conflicts = [];
  if (params.decision === 'deferred') {
    for (const cid of params.sortedIds) {
      if (pendingById.has(cid)) {
        untouched_cards.push(cid);
      } else if (archivedById.has(cid)) {
        already_archived.push(cid);
      } else {
        missing_cards.push(cid);
      }
    }
    return { moved_cards, already_archived, untouched_cards, missing_cards, move_conflicts };
  }
  const archivedDir = path.join(vaultRoot, DIRS.archived);
  fs.mkdirSync(archivedDir, { recursive: true });
  for (const cid of params.sortedIds) {
    const card = pendingById.get(cid);
    if (!card) {
      if (archivedById.has(cid)) {
        already_archived.push(cid);
      } else {
        missing_cards.push(cid);
      }
      continue;
    }
    const dest = path.join(archivedDir, card.file);
    const moved = moveCardNonOverwriting(card.path, dest);
    if (!moved.ok) {
      move_conflicts.push({ card_id: cid, from: card.path, to: dest, reason: moved.reason });
    } else {
      moved_cards.push({ card_id: cid, from: card.path, to: dest });
    }
  }
  return { moved_cards, already_archived, untouched_cards, missing_cards, move_conflicts };
}

function executeVaultClose(cfg, params, dryRun, env) {
  const pending = scanFolder(cfg.vault_root, DIRS.pending, 'card');
  const archived = scanFolder(cfg.vault_root, DIRS.archived, 'card');
  const evolutions = scanFolder(cfg.vault_root, DIRS.evolution, 'evolution');
  const pendingById = new Map(pending.items.map((c) => [c.card_id, c]));
  const archivedById = new Map(archived.items.map((c) => [c.card_id, c]));
  const existing = findMatchingEvolution(
    evolutions.items,
    params.decision_key,
    params.decision,
    params.sortedIds,
  );
  const state = {
    pending,
    archived,
    evolutions,
    pendingById,
    archivedById,
    existing,
    ...params,
  };
  const preflightErr = runClosePreflight(cfg, state, params.decision, params.sortedIds, env);
  if (preflightErr) {
    return preflightErr;
  }
  if (dryRun) {
    return buildCloseDryRunResult(cfg, state, params.decision, params.sortedIds);
  }
  let evolution_id = existing ? existing.evolution_id : '';
  let evolution_path = existing ? existing.path : '';
  const reused_existing = Boolean(existing);
  if (!existing) {
    const wr = writeNewEvolutionRecord(cfg.vault_root, evolutions, params);
    if (!wr.ok) {
      return { exitCode: 1, status: 'write_failed', error_code: wr.error };
    }
    evolution_id = wr.id;
    evolution_path = wr.path;
  }
  const moves = applyCloseCardMoves(cfg.vault_root, params, pendingById, archivedById);
  const hasConflict = moves.move_conflicts.length > 0;
  return {
    exitCode: hasConflict ? 1 : 0,
    status: hasConflict ? 'move_conflict' : (reused_existing ? 'reused_and_closed' : 'closed'),
    ...(hasConflict ? { error_code: 'MOVE_CONFLICT' } : {}),
    evolution_id,
    evolution_path,
    decision: params.decision,
    decision_key: params.decision_key,
    reused_existing,
    ...moves,
  };
}

export function runVaultClose(input, options = {}) {
  const opts = options || {};
  const env = opts.env ?? process.env;
  const req = ['title', 'target_rules', 'summary', 'diff_or_note', 'verification', 'revisit_trigger'];
  const valid = validateInput(input, req, (item) => {
    const errs = [];
    const dec = isStr(item.decision) ? item.decision.trim() : '';
    if (!dec || !Object.hasOwn(DECISIONS, dec)) {
      errs.push('decision must be adopted | rejected | deferred | followup_archived');
    }
    if (!Array.isArray(item.card_ids) || item.card_ids.length === 0 || !item.card_ids.every(isStr)) {
      errs.push('card_ids must be a non-empty string array');
    }
    return errs;
  });
  if (valid.err) {
    return valid.err;
  }
  const cfg = resolveVaultConfig(opts);
  const evoDir = cfg.vault_root ? path.join(cfg.vault_root, DIRS.evolution) : null;
  if ((cfg.state !== 'valid' && cfg.state !== 'override') || !isVaultDirWritable(cfg.vault_root, evoDir)) {
    return {
      exitCode: 1,
      status: 'vault_unavailable',
      error_code: 'VAULT_UNAVAILABLE',
      pointer_state: cfg.state,
      reason: cfg.reason || 'vault_not_writable',
    };
  }
  const decision = input.decision.trim();
  const sortedIds = codePointSort([...new Set(input.card_ids.map((id) => id.trim()))]);
  const decision_key = `${decision}|${sortedIds.join(',')}`;
  const closeFields = Object.fromEntries(req.map((k) => [k, input[k].trim()]));
  const hashInput = [decision, ...sortedIds, ...req.map((k) => closeFields[k])].map(normText);
  const newHex24 = sha256Hex(JSON.stringify(hashInput)).slice(0, 24);
  const content_hash = `sha256:${newHex24}`;
  const params = {
    decision,
    sortedIds,
    decision_key,
    closeFields,
    newHex24,
    content_hash,
    record_date: valid.record_date,
  };
  const dryRun = Boolean(opts.dryRun ?? opts.dry_run);
  if (dryRun) {
    return executeVaultClose(cfg, params, true, env);
  }
  return withFileLockSync(cfg.vault_root, LOCK_NAME, () => {
    return executeVaultClose(cfg, params, false, env);
  });
}

// ---- Strict CLI ----

function printUsage(stream = process.stdout) {
  const text = [
    `waa-neat-freak vault-tool v${VAULT_TOOL_VERSION}`,
    'Usage: vault-tool.mjs <template|init|status|capture|close> [options]',
    '  template <card|evolution> [--json]',
    '  init <vaultDir> [--bind] [--force-bind] [--json]',
    '  status [--vault <dir>] [--include-card] [--audit-rules] [--rule-file <f>] [--rule-root <d>] [--json]',
    '  capture --input <json|-> [--vault <dir>] [--dry-run] [--json]',
    '  close --input <json|-> [--vault <dir>] [--dry-run] [--json]',
    '',
  ].join('\n');
  stream.write(text);
}

function handleJsonInputCommand(src, runFn) {
  if (!isStr(src)) {
    return {
      exitCode: 64,
      status: 'cli_error',
      error_code: 'CLI_ERROR',
      reason: 'Missing required option: --input <jsonFileOrDash>',
    };
  }
  const loaded = readSafeJsonInput(src);
  if (!loaded.ok) {
    return {
      exitCode: 1,
      status: loaded.error_code.toLowerCase(),
      error_code: loaded.error_code,
      reason: loaded.reason,
    };
  }
  return runFn(loaded.data);
}

function dispatchCliCommand(parsed) {
  const { command, flags, positionals } = parsed;
  if (command === 'template') {
    try {
      const md = renderTemplate(positionals[0]);
      return { isTemplate: true, exitCode: 0, kind: positionals[0], template: md };
    } catch (err) {
      return {
        exitCode: 1,
        status: 'schema_invalid',
        error_code: 'SCHEMA_INVALID',
        reason: err.message,
      };
    }
  }
  if (command === 'init') {
    return runVaultInit(positionals[0], {
      bind: Boolean(flags.bind),
      forceBind: Boolean(flags['force-bind']),
    });
  }
  if (command === 'status') {
    return runVaultStatus({
      vault: flags.vault,
      includeCard: Boolean(flags['include-card']),
      auditRules: Boolean(flags['audit-rules']),
      ruleFiles: flags['rule-file'],
      ruleRoot: flags['rule-root'],
    });
  }
  if (command === 'capture') {
    return handleJsonInputCommand(flags.input, (data) => {
      return runVaultCapture(data, {
        vault: flags.vault,
        dryRun: Boolean(flags['dry-run']),
      });
    });
  }
  return handleJsonInputCommand(flags.input, (data) => {
    return runVaultClose(data, {
      vault: flags.vault,
      dryRun: Boolean(flags['dry-run']),
    });
  });
}

function writeCliResult(res, asJson) {
  if (res.isTemplate) {
    if (asJson) {
      process.stdout.write(`${JSON.stringify({ kind: res.kind, template: res.template }, null, 2)}\n`);
    } else {
      process.stdout.write(res.template);
    }
    return;
  }
  if (asJson) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }
  const head = res.status || res.pointer_state || 'ok';
  const idPart = res.card_id ? ` ${res.card_id}` : (res.evolution_id ? ` ${res.evolution_id}` : '');
  const pathPart = res.path ? ` ${res.path}` : '';
  const reasonPart = res.reason ? ` (${res.reason})` : '';
  process.stdout.write(`${head}${idPart}${pathPart}${reasonPart}\n`);
  if (res.markdown) {
    process.stdout.write(`\n${res.markdown}`);
  }
}

function runCli(argv) {
  const parsed = parseStrictCli(argv, CLI_SCHEMA);
  if (parsed.version) {
    process.stdout.write(`${VAULT_TOOL_VERSION}\n`);
    process.exitCode = 0;
    return;
  }
  if (parsed.help || parsed.empty) {
    printUsage(process.stdout);
    process.exitCode = parsed.help ? 0 : 1;
    return;
  }
  if (!parsed.ok) {
    process.stderr.write(`${parsed.error}\n`);
    if (argv.includes('--json')) {
      const errObj = {
        exitCode: 64,
        status: 'cli_error',
        error_code: 'CLI_ERROR',
        reason: parsed.error,
      };
      process.stdout.write(`${JSON.stringify(errObj, null, 2)}\n`);
    }
    process.exitCode = 64;
    return;
  }
  let res;
  try {
    res = dispatchCliCommand(parsed);
  } catch (err) {
    res = {
      exitCode: 1,
      status: 'runtime_error',
      error_code: 'RUNTIME_ERROR',
      reason: err.code || err.message,
    };
  }
  writeCliResult(res, Boolean(parsed.flags.json));
  process.exitCode = res.exitCode ?? 0;
}

function isMainModule() {
  if (!process.argv[1]) {
    return false;
  }
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(selfPath);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(selfPath);
  }
}

if (isMainModule()) {
  runCli(process.argv.slice(2));
}
