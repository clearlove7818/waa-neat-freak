#!/usr/bin/env node
/**
 * waa-neat-freak v3.0.0 — Unified Zero-Dependency Read-Only Document Engine
 *
 * Subcommands (all strictly read-only, 0 disk writes):
 *   inventory [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--max-display <n>] [--max-scan <n>] [--json]
 *   check     [targetDir] [--scope <rel>] [--archive-dir <dir>] [--max-scan <n>] [--json]
 *   snapshot  <file1> [file2 ...] [--json]
 *
 * Node.js >= 18, ESM, standard library only (fs, path, crypto, child_process, url).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const TOOL_VERSION = '3.0.0';

const DEFAULT_MAX_DISPLAY = 200;
const DEFAULT_MAX_SCAN = 5000;
const DEFAULT_ARCHIVE_DIR = '过程文件';
const MAX_CHANGED_DISPLAY = 50;

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '__pycache__',
  '.venv',
]);

const PROTECTED_RULE_FILES = new Set([
  'agents.md',
  'agents.override.md',
  'claude.md',
  'claude.local.md',
  'gemini.md',
  '.cursorrules',
  'copilot-instructions.md',
]);

const PROTECTED_RULE_DIRS = new Set([
  '.agents',
  '.agent',
  '.claude',
  '.codex',
  '.gemini',
  '.opencode',
  '.cursor',
  '.windsurf',
]);

// ============================================================================
// Path Normalization, Protected Rule Exclusion & Archive Matching
// ============================================================================

function toPosix(p) {
  return p.replace(/\\/g, '/');
}

function getHomeDir() {
  return process.env.HOME || process.env.USERPROFILE || '';
}

function getGlobalRuleRoots() {
  const home = getHomeDir();
  if (!home) return [];
  const rawRoots = [
    path.join(home, '.claude'),
    path.join(home, '.codex'),
    path.join(home, '.gemini'),
    path.join(home, '.config', 'opencode'),
  ];
  const resolved = [];
  for (const r of rawRoots) {
    const norm = toPosix(path.resolve(r)).replace(/\/+$/, '');
    resolved.push(norm.toLowerCase());
    try {
      const real = toPosix(fs.realpathSync(r)).replace(/\/+$/, '');
      if (real.toLowerCase() !== norm.toLowerCase()) {
        resolved.push(real.toLowerCase());
      }
    } catch {
      // global root may not exist
    }
  }
  return resolved;
}

function isUnderRoot(candidateLower, rootLower) {
  return candidateLower === rootLower || candidateLower.startsWith(`${rootLower}/`);
}

function segmentsMatchProtectedRule(segments) {
  if (segments.length === 0) return false;
  const lower = segments.map((s) => s.toLowerCase());
  const last = lower[lower.length - 1];
  if (PROTECTED_RULE_FILES.has(last)) return true;
  for (let i = 0; i < lower.length; i++) {
    const seg = lower[i];
    if (PROTECTED_RULE_DIRS.has(seg)) return true;
    if (seg === '.github' && i + 1 < lower.length && lower[i + 1] === 'instructions') {
      return true;
    }
  }
  return false;
}

function resolvePathWithExistingAncestor(absPath) {
  const normalized = path.resolve(absPath);
  try {
    return fs.realpathSync(normalized);
  } catch {
    const tail = [];
    let cur = normalized;
    while (true) {
      const parent = path.dirname(cur);
      if (parent === cur) return normalized;
      tail.unshift(path.basename(cur));
      cur = parent;
      try {
        const realParent = fs.realpathSync(cur);
        return path.join(realParent, ...tail);
      } catch {
        // continue climbing until an existing ancestor resolves
      }
    }
  }
}

/**
 * Determine whether targetPath is a protected rule file or inside a protected rule directory.
 * Checks BOTH full lexical path and full resolved realpath (including symlinked ancestor dirs)
 * without ever opening or reading file contents.
 */
export function isProtectedRulePath(targetPath, options = {}) {
  if (!targetPath || typeof targetPath !== 'string') return false;
  const baseDir = options.baseDir ? path.resolve(options.baseDir) : null;
  const globalRoots = options.globalRoots ?? getGlobalRuleRoots();

  const matchesFullPath = (fullAbs) => {
    const norm = toPosix(path.resolve(fullAbs)).replace(/\/+$/, '');
    const lower = norm.toLowerCase();
    for (const gr of globalRoots) {
      if (isUnderRoot(lower, gr)) return true;
    }
    const segs = norm.split('/').filter((s) => s.length > 0 && s !== '.');
    return segmentsMatchProtectedRule(segs);
  };

  const isRel = !path.isAbsolute(targetPath);
  if (isRel) {
    const relSegs = toPosix(targetPath)
      .split('/')
      .filter((s) => s.length > 0 && s !== '.');
    if (segmentsMatchProtectedRule(relSegs)) return true;
  }

  const absLex = baseDir && isRel ? path.resolve(baseDir, targetPath) : path.resolve(targetPath);
  if (matchesFullPath(absLex)) return true;

  const absReal = resolvePathWithExistingAncestor(absLex);
  if (absReal !== absLex && matchesFullPath(absReal)) return true;

  return false;
}

function normalizeArchiveSpecs(archiveDirs) {
  const list = [DEFAULT_ARCHIVE_DIR];
  if (Array.isArray(archiveDirs)) {
    for (const item of archiveDirs) {
      if (!item || typeof item !== 'string') continue;
      for (const piece of item.split(',')) {
        const cleaned = toPosix(piece.trim()).replace(/^\.\/+/, '').replace(/^\/+|\/+$/g, '');
        if (cleaned) list.push(cleaned);
      }
    }
  }
  const seen = new Set();
  const specs = [];
  for (const raw of list) {
    const segs = raw.split('/').filter((s) => s && s !== '.').map((s) => s.toLowerCase());
    if (segs.length === 0) continue;
    const key = segs.join('/');
    if (seen.has(key)) continue;
    seen.add(key);
    specs.push({ raw, segs });
  }
  return specs;
}

function segmentsContainArchiveSpec(dirSegmentsLower, archiveSpecs) {
  for (const spec of archiveSpecs) {
    const len = spec.segs.length;
    if (len === 1) {
      if (dirSegmentsLower.includes(spec.segs[0])) return spec.raw;
    } else if (dirSegmentsLower.length >= len) {
      for (let i = 0; i <= dirSegmentsLower.length - len; i++) {
        let ok = true;
        for (let j = 0; j < len; j++) {
          if (dirSegmentsLower[i + j] !== spec.segs[j]) {
            ok = false;
            break;
          }
        }
        if (ok) return spec.raw;
      }
    }
  }
  return null;
}

function matchArchiveDirectoryRel(relPosix, archiveSpecs) {
  const segs = toPosix(relPosix).split('/').filter(Boolean).map((s) => s.toLowerCase());
  return segmentsContainArchiveSpec(segs, archiveSpecs);
}

function matchArchiveLinkTarget(absTarget, docRoot, archiveSpecs, isDirectoryTarget) {
  const normDoc = toPosix(path.resolve(docRoot)).replace(/\/+$/, '');
  const normTgt = toPosix(path.resolve(absTarget)).replace(/\/+$/, '');

  let relevantRel;
  if (normTgt === normDoc) {
    relevantRel = '';
  } else if (normTgt.startsWith(`${normDoc}/`)) {
    relevantRel = normTgt.slice(normDoc.length + 1);
  } else {
    // Target escaped docRoot via ../ — inspect segments below common ancestor of docRoot and absTarget
    const docSegs = normDoc.split('/').filter(Boolean);
    const tgtSegs = normTgt.split('/').filter(Boolean);
    let common = 0;
    while (common < docSegs.length && common < tgtSegs.length && docSegs[common] === tgtSegs[common]) {
      common++;
    }
    relevantRel = tgtSegs.slice(common).join('/');
  }

  const allSegs = relevantRel.split('/').filter(Boolean).map((s) => s.toLowerCase());
  if (allSegs.length === 0) return null;

  // Only match directory segments (or full segments if target itself is a directory)
  const dirSegs = isDirectoryTarget ? allSegs : allSegs.slice(0, -1);
  return segmentsContainArchiveSpec(dirSegs, archiveSpecs);
}

function fileIdentityKey(st) {
  return `${st.dev}:${st.ino}`;
}

function isMarkdownFilename(name) {
  return /\.mdx?$/i.test(name);
}

// ============================================================================
// Markdown Stripping, Anchors, Links & Title Extraction
// ============================================================================

function stripFencedCodeAndInline(lines) {
  const out = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const m = raw.match(/^\s*(`{3,}|~{3,})/);
    if (m) {
      const ch = m[1][0];
      const len = m[1].length;
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = len;
      } else if (ch === fenceChar && len >= fenceLen && raw.trim().length === len) {
        inFence = false;
      }
      out.push({ lineNo: idx + 1, text: '', raw, inCode: true });
      continue;
    }
    if (inFence) {
      out.push({ lineNo: idx + 1, text: '', raw, inCode: true });
      continue;
    }
    const masked = raw.replace(/(`+)([\s\S]*?)\1/g, (full) => ' '.repeat(full.length));
    out.push({ lineNo: idx + 1, text: masked, raw, inCode: false });
  }
  return out;
}

function githubSlug(heading) {
  const cleaned = heading
    .replace(/<[^>]+>/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim()
    .toLowerCase();
  return cleaned
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');
}

function collectAnchors(processedLines) {
  const anchors = new Set();
  const slugCounts = new Map();
  for (const { raw, text, inCode } of processedLines) {
    if (inCode) continue;
    const h = raw.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
    if (h) {
      const base = githubSlug(h[1]);
      if (base) {
        const count = slugCounts.get(base) || 0;
        anchors.add(count === 0 ? base : `${base}-${count}`);
        slugCounts.set(base, count + 1);
      }
    }
    const idRe = /<a\s+[^>]*id=["']([^"']+)["'][^>]*>/gi;
    let m;
    while ((m = idRe.exec(text)) !== null) {
      anchors.add(m[1]);
      anchors.add(m[1].toLowerCase());
    }
  }
  return anchors;
}

function extractTitle(processedLines) {
  for (const { raw, inCode } of processedLines) {
    if (inCode) continue;
    const m = raw.match(/^#\s+(.+?)\s*#*\s*$/);
    if (m) return m[1].trim();
  }
  return '';
}

function countBaselineAnchors(processedLines) {
  let count = 0;
  for (const { text, inCode } of processedLines) {
    if (inCode) continue;
    const matches = text.match(/<a\s+[^>]*id=["']baseline["'][^>]*>/gi);
    if (matches) count += matches.length;
  }
  return count;
}

function extractLinks(processedLines) {
  const links = [];
  // Matches [label](<dest>) or [label](dest "optional title")
  const inlineRe = /(?<!!)\[([^\]]+)\]\((?:<([^>\n]+)>|([^)\s]+))(?:\s+"[^"]*")?\)/g;
  const refDefRe = /^\s*\[([^\]]+)\]:\s*(?:<([^>\n]+)>|(\S+))/;
  for (const { lineNo, text, inCode } of processedLines) {
    if (inCode) continue;
    inlineRe.lastIndex = 0;
    let m;
    while ((m = inlineRe.exec(text)) !== null) {
      links.push({ lineNo, label: m[1], target: m[2] ?? m[3], kind: 'inline' });
    }
    const r = text.match(refDefRe);
    if (r) {
      links.push({ lineNo, label: r[1], target: r[2] ?? r[3], kind: 'refdef' });
    }
  }
  return links;
}

// ============================================================================
// 3-Layer Deterministic Role Classifier (R9 §3.1 + GPT R9 Issue 1 Fix)
// ============================================================================

const ROLE_TERM_SRC =
  '演进台账|台账|交接看板|活交接|(?<![A-Za-z])(?:(?:live|living|active)[\\s_-]+)?handoffs?(?![A-Za-z])|树根|树干|分枝|单篇';

const ROLE_TERM_RE = new RegExp(ROLE_TERM_SRC, 'i');
const ROLE_TERM_GLOBAL_RE = new RegExp(ROLE_TERM_SRC, 'gi');

const ROLE_CHAIN_SRC = `(?:${ROLE_TERM_SRC})(?:\\s*(?:[/与和及、或&]|(?<![A-Za-z])(?:and|or)(?![A-Za-z]))\\s*(?:${ROLE_TERM_SRC}))*`;
const ROLE_CHAIN_EXACT_RE = new RegExp(`^\\s*${ROLE_CHAIN_SRC}\\s*$`, 'i');

const SPEC_SUFFIX_CORE_SRC =
  '(?:(?:维护规范|规范|标准|模板|指南|手册|说明|流程|协议|制度|规则)(?:文档|文件|页|书)?|(?<![A-Za-z])(?:specifications?|specs?|guidelines?|guides?|templates?|manuals?|polic(?:y|ies)|sops?|conventions?|standards?|rules?|checklists?|protocols?|workflows?|process(?:es)?)(?=$|[^A-Za-z]|[vV]\\d))';

const SPEC_SUFFIX_RE = new RegExp(SPEC_SUFFIX_CORE_SRC, 'i');
const SPEC_SUFFIX_END_RE = new RegExp(
  `${SPEC_SUFFIX_CORE_SRC}(?:[\\s_-]*[vV]?\\d+(?:\\.\\d+)?)?\\s*$`,
  'i',
);

const SPEC_PHRASE_TAIL_BOUNDARY_RE =
  /^(?:$|[\s/·|\-_、，,；;：:。！？!?)\]）】]|[vV]\d|\d|专题分枝|分枝|树干|演进台账|台账|单篇)/;

// Identity predicate negation prefix (excludes 不含/不包含 and bare 禁止)
const PRED_NEG_PREFIX_SRC =
  '(?:(?:并非|不属于|不是|不作为|不当作|不再作为|不再是|禁止作为|非属|(?<![除无并])非作为)(?:\\s*(?:是|作为)\\s*)?|(?<![A-Za-z])(?:not|no\\s+longer)\\s+(?:(?:a|an|the)\\s+)?)';
const PRED_NEG_DETECT_RE =
  /(?:并非|不属于|不是|不作为|不当作|不再作为|不再是|禁止作为|非属|(?<![除无并])非作为|(?<![A-Za-z])(?:not|no\s+longer)(?![A-Za-z]))/i;

// Affix identity negation (strictly adjacent)
const AFFIX_NEG_CHAIN_RE = new RegExp(
  `(?:(?<![除无并])非(?:\\s*(?:作为\\s*)?)?|(?<![A-Za-z])non[\\s_-]+(?:\\s*(?:作为\\s*)?)?)(${ROLE_CHAIN_SRC})`,
  'gi',
);

// Content-inclusion exclusion (Step 3.1 positive masking only, never Step 3.3 identity negation)
const EXCLUDE_PREFIX_GLOBAL_RE = /(?:不包含|不含)\s*/g;

// Forbidden words inside short modifier bridges
const BRIDGE_NEG_RE = /非|不|无|(?<![A-Za-z])(?:not|non)(?![A-Za-z])/i;
const BRIDGE_POS_RE =
  /仍为|仍是|仍属|现为|现属|还是|改为|实为|而是|(?<![A-Za-z])(?:still|actually|remains?|is|are|see|e\.g\.|i\.e\.)(?![A-Za-z])/i;
const MOD_UNIT_POS_REF_RE =
  /仍为|仍是|仍属|现为|现属|还是|改为|实为|而是|详见|例如|比如|如下|(?<![A-Za-z])(?:still|actually|remains?|is|are|see|e\.g\.|i\.e\.)(?![A-Za-z])/i;
const MOD_UNIT_START_SINGLE_RE = /^\s*(?:为|是|属|见|如)/;
const MOD_UNIT_START_JI_RE = /^\s*即(?=\s*$|\s)/;
const ALWAYS_SEAL_AFTER_ALPHA_RE =
  /^\s*(?:[/&且]|(?<![A-Za-z])(?:and|or)(?![A-Za-z])|仍为|仍是|仍属|现为|现属|还是|改为|实为|而是)/i;
const ROLE_TERM_START_RE = new RegExp(`^(?:${ROLE_TERM_SRC})`, 'i');
const POS_REF_OR_NEG_START_RE =
  /^(?:仍为|仍是|仍属|现为|现属|还是|改为|实为|而是|详见|例如|比如|如下|非|不|无|(?<![A-Za-z])(?:still|actually|remains?|is|are|see|e\.g\.|i\.e\.|not|non)(?![A-Za-z]))/i;
const SPEC_SUFFIX_START_RE = new RegExp(`^${SPEC_SUFFIX_CORE_SRC}`, 'i');

// Layer 2 structural signals
const LAYER2_SPEC_QUALIFIER_RE =
  /(?:规范|标准|模板|指南|手册|说明|流程|协议|制度|规则|(?<![A-Za-z])(?:specifications?|specs?|guidelines?|guides?|templates?|manuals?|polic(?:y|ies)|sops?|conventions?|standards?|rules?|checklists?|protocols?|workflows?|process(?:es)?)(?=$|[^A-Za-z]|[vV]\d))/i;
const LAYER2_PLACEHOLDER_RE =
  /(?:<待填[^>]*>|\{\{[^}\n]+\}\}|\[待补充\]|\[待填[^\]]*\]|(?<![A-Za-z])(?:TBD|TBA)(?![A-Za-z]))/g;
const LAYER2_LIVE_HEADING_OR_BOLD_RE =
  /待办|下一步|当前状态|当前进度|未完成|阻塞|下轮|接手|待验证|(?<![A-Za-z])(?:TODO|Next Steps|Open Items|Blocker|Status)(?![A-Za-z])/i;

function mapRoleTermToCategory(term) {
  const lower = term.toLowerCase();
  if (term === '树干') return 'trunk';
  if (term === '分枝') return 'branch';
  if (term === '演进台账' || term === '台账') return 'ledger';
  if (term === '单篇') return 'single';
  if (term === '树根' || term === '活交接' || term === '交接看板' || lower.includes('handoff')) {
    return 'live_handoff';
  }
  return null;
}

function collectRoleCategories(text) {
  const roles = new Set();
  ROLE_TERM_GLOBAL_RE.lastIndex = 0;
  let m;
  while ((m = ROLE_TERM_GLOBAL_RE.exec(text)) !== null) {
    const cat = mapRoleTermToCategory(m[0]);
    if (cat) roles.add(cat);
  }
  return roles;
}

function isOpenParen(ch) {
  return ch === '(' || ch === '（';
}

function isCloseParen(ch) {
  return ch === ')' || ch === '）';
}

function findMatchingParen(str, openIdx) {
  if (!isOpenParen(str[openIdx])) return -1;
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i];
    if (isOpenParen(ch)) depth++;
    else if (isCloseParen(ch)) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function stripRedundantOuterParens(str) {
  let cur = str.trim();
  while (cur.length >= 2 && isOpenParen(cur[0]) && findMatchingParen(cur, 0) === cur.length - 1) {
    cur = cur.slice(1, -1).trim();
  }
  return cur;
}

function measureBridgeWeight(text, { allowLeadingEngArticle = false } = {}) {
  let s = text.trim();
  if (!s) return { cjk: 0, eng: 0, weight: 0, validChars: true, hadOnlyArticle: false };

  let strippedArticle = false;
  if (allowLeadingEngArticle) {
    const art = s.match(/^(?:a|an|the)(?=\s+|$)/i);
    if (art) {
      s = s.slice(art[0].length).trim();
      strippedArticle = true;
      if (!s) {
        return { cjk: 0, eng: 0, weight: 0, validChars: true, hadOnlyArticle: true };
      }
    }
  }

  // Only allow Han chars, ASCII letters/digits, whitespace, -, _, 、
  const leftover = s.replace(/[\p{Script=Han}A-Za-z0-9\s\-_、]/gu, '');
  if (leftover.length > 0) {
    return { cjk: 0, eng: 0, weight: Infinity, validChars: false, hadOnlyArticle: false };
  }

  const cjkMatches = s.match(/\p{Script=Han}/gu);
  const engMatches = s.match(/[A-Za-z0-9]+/g);
  const cjk = cjkMatches ? cjkMatches.length : 0;
  const eng = engMatches ? engMatches.length : 0;
  const weight = cjk + eng * 2;
  return { cjk, eng, weight, validChars: true, hadOnlyArticle: strippedArticle && cjk === 0 && eng === 0 };
}

function isValidShortBridge(text, { allowLeadingEngArticle = false } = {}) {
  const s = text.trim();
  if (!s) return true;
  if (ROLE_TERM_RE.test(s)) return false;
  if (BRIDGE_NEG_RE.test(s)) return false;
  if (BRIDGE_POS_RE.test(s)) return false;
  if (/[·|/;；:：,，。！？!?（）()—\n]/.test(s) || s.includes('--')) return false;

  const m = measureBridgeWeight(s, { allowLeadingEngArticle });
  if (!m.validChars) return false;
  if (m.eng > 2) return false;
  if (m.weight > 6) return false;
  return true;
}

function isValidModUnit(
  text,
  {
    allowLeadingCnConj = false,
    allowTrailingCnConj = false,
    allowLeadingEngArticle = false,
  } = {},
) {
  const s = text.trim();
  if (!s) return false;
  if (ROLE_TERM_RE.test(s)) return false;
  if (BRIDGE_NEG_RE.test(s)) return false;
  if (SPEC_SUFFIX_RE.test(s)) return false;
  if (MOD_UNIT_POS_REF_RE.test(s)) return false;
  if (MOD_UNIT_START_SINGLE_RE.test(s)) return false;
  if (MOD_UNIT_START_JI_RE.test(s)) return false;
  if (/[·|/&;；:：,，。！？!?（）()—\n]/.test(s) || s.includes('--')) return false;
  if (/(?<![A-Za-z])(?:and|or)(?![A-Za-z])/i.test(s)) return false;

  // Trailing Chinese conjunction rule:
  // Allowed ONLY in pure modifier Branch α when followed by another non-role modifier (never Branch β).
  if (/[与和及、或]\s*$/.test(s)) {
    if (!allowTrailingCnConj) return false;
    const beforeConj = s.replace(/\s*[与和及、或]\s*$/, '');
    if (!beforeConj || /[与和及、或]\s*$/.test(beforeConj)) return false;
  }

  // Leading Chinese conjunction rule (GPT R9 Issue 1 fix):
  // Allowed ONLY when outer bridge is non-empty (and does not already end in a conj) and followed by modifier content.
  if (/^\s*[与和及、或]/.test(s)) {
    if (!allowLeadingCnConj) return false;
    const afterConj = s.replace(/^\s*[与和及、或]\s*/, '');
    if (!afterConj || /^\s*[与和及、或]/.test(afterConj)) return false;
  }

  const m = measureBridgeWeight(s, { allowLeadingEngArticle });
  if (!m.validChars) return false;
  if (m.eng > 2) return false;
  if (m.weight > 6) return false;
  return true;
}

function afterParenStartsWithNonRoleModifier(afterText) {
  const rest = afterText.trimStart();
  if (!rest) return false;
  if (/^[；;：:，,。！？!?—|/&·\n)）且与和及、或]/.test(rest) || rest.startsWith('--')) {
    return false;
  }
  if (ROLE_TERM_START_RE.test(rest)) return false;
  if (POS_REF_OR_NEG_START_RE.test(rest)) return false;
  if (SPEC_SUFFIX_START_RE.test(rest)) return false;
  if (isOpenParen(rest[0])) {
    const closeIdx = findMatchingParen(rest, 0);
    if (closeIdx === -1) return false;
    const inner = rest.slice(1, closeIdx);
    if (!inner.trim() || TERMINAL_PUNCT_RE.test(inner) || ROLE_TERM_RE.test(inner)) {
      return false;
    }
    return true;
  }
  return true;
}

function shouldSealAfterBranchAlpha(afterText) {
  if (ALWAYS_SEAL_AFTER_ALPHA_RE.test(afterText)) return true;
  const cnConj = afterText.match(/^\s*[与和及、或]([\s\S]*)$/);
  if (cnConj) {
    // Seal with '；' whenever the conjunction leads directly to ROLE_TERM, a paren containing ROLE_TERM, or non-modifier
    return !afterParenStartsWithNonRoleModifier(cnConj[1]);
  }
  return false;
}

function isValidSpecBridge(bridgeText) {
  const s = bridgeText.trim();
  if (!s) return true;
  if (ROLE_TERM_RE.test(s)) return false;
  if (BRIDGE_NEG_RE.test(s)) return false;
  if (/[·|;；:：,，。！？!?（）()—\n]/.test(s) || s.includes('--')) return false;

  const hasCjk = /\p{Script=Han}/u.test(s);
  if (hasCjk) {
    if (/[\/&]/.test(s)) return false;
    const leftover = s.replace(/[\p{Script=Han}A-Za-z0-9.\s\-_]/gu, '');
    if (leftover.length > 0) return false;
    const cjk = (s.match(/\p{Script=Han}/gu) || []).length;
    const versionOrEng = s.match(/[vV]?\d+(?:\.\d+)*|[A-Za-z]+/g) || [];
    let weight = cjk;
    for (const tok of versionOrEng) {
      weight += /^[vV]?\d+(?:\.\d+)*$/.test(tok) ? 1 : 2;
    }
    return weight <= 6;
  }
  const leftover = s.replace(/[A-Za-z0-9.\s\-_&/]/g, '');
  if (leftover.length > 0) return false;
  const words = s.match(/[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*/g) || [];
  return words.length <= 3;
}

// Step 3.2: Mask spec-object modifier phrases into non-bridgeable ' ； '
function maskSpecObjects(text) {
  let result = '';
  let cursor = 0;
  const chainRe = new RegExp(ROLE_CHAIN_SRC, 'gi');
  const suffixGlobalRe = new RegExp(
    `(${SPEC_SUFFIX_CORE_SRC})(?:[\\s_-]*[vV]?\\d+(?:\\.\\d+)?)?`,
    'gi',
  );

  while (cursor < text.length) {
    chainRe.lastIndex = cursor;
    const cm = chainRe.exec(text);
    if (!cm) {
      result += text.slice(cursor);
      break;
    }
    const chainStart = cm.index;
    const chainEnd = chainStart + cm[0].length;

    // Look ahead up to 48 chars for a valid spec suffix with a valid bridge & tail boundary
    const lookWindow = text.slice(chainEnd, chainEnd + 48);
    suffixGlobalRe.lastIndex = 0;
    let matchedEnd = -1;
    let sm;
    while ((sm = suffixGlobalRe.exec(lookWindow)) !== null) {
      const bridge = lookWindow.slice(0, sm.index);
      const afterSuffix = text.slice(chainEnd + sm.index + sm[0].length);
      if (isValidSpecBridge(bridge) && SPEC_PHRASE_TAIL_BOUNDARY_RE.test(afterSuffix)) {
        matchedEnd = chainEnd + sm.index + sm[0].length;
        break;
      }
    }

    if (matchedEnd !== -1) {
      result += text.slice(cursor, chainStart) + ' ； ';
      cursor = matchedEnd;
    } else {
      result += text.slice(cursor, chainEnd);
      cursor = chainEnd;
    }
  }
  return result;
}

// Step 1.5a: Preserve affix-negation scope when adjacent to 11 inline wrappers or balanced parens
const INLINE_WRAPPER_STARTERS = [
  ['【', '】'],
  ['[', ']'],
  ['「', '」'],
  ['『', '』'],
  ['“', '”'],
  ['"', '"'],
  ['‘', '’'],
  ["'", "'"],
  ['`', '`'],
  ['《', '》'],
  ['**', '**'],
];

const CLAUSE_SEP_RE = /[；;：:，,。！？!?—|\n]|--/;
const TERMINAL_PUNCT_RE = /[；;。！？!?\n]/;

function step15aPreserveAffixWrappers(input) {
  let text = input;
  const affixRe = /(?:(?<![除无并])非(?:\s*(?:作为\s*)?)?|(?<![A-Za-z])non[\s_-]*(?:作为\s*)?)/gi;

  for (let round = 0; round < 4; round++) {
    let changed = false;
    let out = '';
    let cursor = 0;

    while (cursor < text.length) {
      affixRe.lastIndex = cursor;
      const m = affixRe.exec(text);
      if (!m) {
        out += text.slice(cursor);
        break;
      }
      const start = m.index;
      const rawAffix = m[0];
      const afterAffix = start + rawAffix.length;
      const isEng = /^non/i.test(rawAffix);

      // Skip optional spaces between affix and wrapper
      let wPos = afterAffix;
      while (wPos < text.length && /\s/.test(text[wPos])) wPos++;

      let replaced = false;

      // Check 11 inline wrappers first
      for (const [open, close] of INLINE_WRAPPER_STARTERS) {
        if (text.startsWith(open, wPos)) {
          if (open === "'" && wPos > 0 && /[A-Za-z]/.test(text[wPos - 1])) continue;
          const closeIdx = text.indexOf(close, wPos + open.length);
          if (closeIdx !== -1) {
            if (close === "'" && closeIdx + 1 < text.length && /[A-Za-z]/.test(text[closeIdx + 1])) {
              continue;
            }
            const inner = text.slice(wPos + open.length, closeIdx);
            if (!inner.includes('\n') && !CLAUSE_SEP_RE.test(inner) && ROLE_TERM_RE.test(inner)) {
              const normPrefix = isEng ? 'not ' : '非作为 ';
              out += text.slice(cursor, start) + normPrefix + inner + ' ';
              cursor = closeIdx + close.length;
              changed = true;
              replaced = true;
              break;
            }
          }
        }
      }

      if (replaced) continue;

      // Check balanced parentheses ( ... ) / （ ... ）
      if (wPos < text.length && isOpenParen(text[wPos])) {
        const alreadyNormalized = !isEng && /^非作为\s+$/.test(text.slice(start, wPos));
        if (!alreadyNormalized) {
          const closeIdx = findMatchingParen(text, wPos);
          if (closeIdx !== -1) {
            const inner = text.slice(wPos + 1, closeIdx);
            if (!TERMINAL_PUNCT_RE.test(inner)) {
              const firstSep = inner.search(CLAUSE_SEP_RE);
              const beforeFirstSep = firstSep === -1 ? inner : inner.slice(0, firstSep);
              if (ROLE_TERM_RE.test(beforeFirstSep)) {
                const normPrefix = isEng ? 'not ' : '非作为 ';
                out += text.slice(cursor, start) + normPrefix + text.slice(wPos, closeIdx + 1);
                cursor = closeIdx + 1;
                changed = true;
                replaced = true;
              }
            }
          }
        }
      }

      if (!replaced) {
        out += text.slice(cursor, afterAffix);
        cursor = afterAffix;
      }
    }

    text = out;
    if (!changed) break;
  }
  return text;
}

// Step 1.5b: Strip 11 inline emphasis wrappers + guarded bare (ROLE_CHAIN)
const INLINE_STRIP_REGEXES = [
  /【([^】\n]+?)】/g,
  /\[([^\]\n]+?)\]/g,
  /「([^」\n]+?)」/g,
  /『([^』\n]+?)』/g,
  /“([^”\n]+?)”/g,
  /"([^"\n]+?)"/g,
  /‘([^’\n]+?)’/g,
  /(?<![A-Za-z])'([^'\n]+?)'(?![A-Za-z])/g,
  /`([^`\n]+?)`/g,
  /《([^》\n]+?)》/g,
  /\*\*([^\*\n]+?)\*\*/g,
];

function stripGuardedBareRoleParens(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (isOpenParen(text[i])) {
      const closeIdx = findMatchingParen(text, i);
      if (closeIdx !== -1) {
        const inner = text.slice(i + 1, closeIdx);
        const isBareRoleChain =
          !CLAUSE_SEP_RE.test(inner) &&
          !/[()（）]/.test(inner) &&
          ROLE_CHAIN_EXACT_RE.test(inner);

        if (isBareRoleChain) {
          const prefixBefore = text.slice(0, i);
          // Guard 1: preceded by Step 3.2 spec center suffix
          const guard1 = SPEC_SUFFIX_END_RE.test(prefixBefore);
          // Guard 2: preceded by closing paren with optional 的
          const guard2 = /[）)]\s*(?:的\s*)?$/.test(prefixBefore);
          // Guard 3: same-clause prefix (since last non-paren clause sep) contains predicate identity negation
          let lastSepEnd = 0;
          const sepRe = /[；;：:，,。！？!?—|\n]|--/g;
          let sm;
          while ((sm = sepRe.exec(prefixBefore)) !== null) {
            lastSepEnd = sm.index + sm[0].length;
          }
          const sameClausePrefix = prefixBefore.slice(lastSepEnd);
          const guard3 = PRED_NEG_DETECT_RE.test(sameClausePrefix);

          if (!guard1 && !guard2 && !guard3) {
            out += ` ${inner.trim()} `;
            i = closeIdx + 1;
            continue;
          }
        }
      }
    }
    out += text[i];
    i++;
  }
  return out;
}

function step15bStripInlineWrappers(input) {
  let text = input;
  for (let round = 0; round < 8; round++) {
    const prev = text;
    for (const re of INLINE_STRIP_REGEXES) {
      text = text.replace(re, ' $1 ');
    }
    text = stripGuardedBareRoleParens(text);
    if (text === prev) break;
  }
  return text;
}

function normalizeStep15(line) {
  return step15bStripInlineWrappers(step15aPreserveAffixWrappers(line));
}

// Step 2: Truncate normalized role_line at first true punctuation / explanation delimiter
function step2TruncateRoleSlot(normalizedLine) {
  const idx = normalizedLine.search(/[；;：:，,。（(—]|-->/);
  const head = idx === -1 ? normalizedLine : normalizedLine.slice(0, idx);
  return head.trim();
}

// Helper: Match predicate or exclusion prefix + valid short bridge + ROLE_CHAIN
function scanNegationOrExclusionMatches(text, prefixRe, onMatch) {
  let result = '';
  let cursor = 0;
  const chainRe = new RegExp(ROLE_CHAIN_SRC, 'gi');

  while (cursor < text.length) {
    prefixRe.lastIndex = cursor;
    const pm = prefixRe.exec(text);
    if (!pm) {
      result += text.slice(cursor);
      break;
    }
    const negStart = pm.index;
    const negEnd = negStart + pm[0].length;

    // Scan forward for nearest ROLE_CHAIN reachable via valid short bridge
    const lookWindow = text.slice(negEnd, negEnd + 64);
    chainRe.lastIndex = 0;
    let matchedChainEnd = -1;
    let matchedChainText = '';
    let cm;
    while ((cm = chainRe.exec(lookWindow)) !== null) {
      const bridge = lookWindow.slice(0, cm.index);
      if (isValidShortBridge(bridge)) {
        matchedChainEnd = negEnd + cm.index + cm[0].length;
        matchedChainText = cm[0];
        break;
      }
    }

    if (matchedChainEnd !== -1) {
      if (onMatch) onMatch(matchedChainText);
      result += text.slice(cursor, negStart) + ' ； ';
      cursor = matchedChainEnd;
    } else {
      result += text.slice(cursor, negEnd);
      cursor = negEnd;
    }
  }
  return result;
}

// Step 3.1 + 3.2: Clean positive role slot
function cleanPositiveRoleSlot(roleSlot) {
  let s = roleSlot;
  // 3.1a Affix identity negation (strictly adjacent)
  s = s.replace(AFFIX_NEG_CHAIN_RE, ' ； ');
  // 3.1b Predicate identity negation (with short modifier bridge)
  s = scanNegationOrExclusionMatches(s, new RegExp(PRED_NEG_PREFIX_SRC, 'gi'), null);
  // 3.1c Content-inclusion exclusion (不含/不包含, positive slot only)
  s = scanNegationOrExclusionMatches(s, new RegExp(EXCLUDE_PREFIX_GLOBAL_RE.source, 'g'), null);
  // 3.2 Spec-object modifier guard
  s = maskSpecObjects(s);
  return s;
}

// Step 3.3 Helpers: Fold innermost pure MOD_UNIT parens inside a paren body
function foldInnerModUnitParens(content, outerBridgeNonEmpty, isEngNegWithoutArticle) {
  let cur = content;
  for (let round = 0; round < 6; round++) {
    let changed = false;
    let out = '';
    let i = 0;
    while (i < cur.length) {
      if (isOpenParen(cur[i])) {
        const closeIdx = findMatchingParen(cur, i);
        if (closeIdx !== -1) {
          const inner = cur.slice(i + 1, closeIdx);
          // Only fold innermost (no nested parens inside inner)
          if (!/[()（）]/.test(inner)) {
            const localPrefix = cur.slice(0, i).trim();
            const hasLocalNonConjPrefix =
              localPrefix.length > 0 && !/[与和及、或·|/;；:：,，。！？!?—]$/.test(localPrefix);
            const allowLeadingCnConj =
              hasLocalNonConjPrefix || (localPrefix.length === 0 && outerBridgeNonEmpty);
            const allowLeadingEngArticle =
              isEngNegWithoutArticle && localPrefix.length === 0 && !outerBridgeNonEmpty;
            const afterClose = cur.slice(closeIdx + 1);
            const allowTrailingCnConj = afterParenStartsWithNonRoleModifier(afterClose);

            if (
              isValidModUnit(inner, {
                allowLeadingCnConj,
                allowTrailingCnConj,
                allowLeadingEngArticle,
              }) &&
              !shouldSealAfterBranchAlpha(afterClose)
            ) {
              out += ` ${inner.trim()} `;
              i = closeIdx + 1;
              changed = true;
              continue;
            }
          }
        }
      }
      out += cur[i];
      i++;
    }
    cur = out;
    if (!changed) break;
  }
  return cur;
}

// Step 3.3 Branch β helper: split at earlier of top-level comma or top-level '(' after ROLE_TERM
function splitBranchBetaHeadTail(content) {
  let depth = 0;
  let firstComma = -1;
  let firstOpenAfterRole = -1;

  // Locate top-level (depth 0) segments and find earliest ROLE_TERM at depth 0
  let topLevelRoleEnd = -1;
  let segStart = 0;
  for (let i = 0; i <= content.length; i++) {
    const ch = i < content.length ? content[i] : '';
    const isBoundary = i === content.length || isOpenParen(ch) || isCloseParen(ch);
    if (depth === 0 && isBoundary && i > segStart && topLevelRoleEnd === -1) {
      const seg = content.slice(segStart, i);
      ROLE_TERM_GLOBAL_RE.lastIndex = 0;
      const rm = ROLE_TERM_GLOBAL_RE.exec(seg);
      if (rm) {
        topLevelRoleEnd = segStart + rm.index + rm[0].length;
      }
    }
    if (i === content.length) break;

    if (depth === 0 && (ch === '，' || ch === ',') && firstComma === -1) {
      firstComma = i;
    }
    if (isOpenParen(ch)) {
      if (depth === 0 && topLevelRoleEnd !== -1 && i >= topLevelRoleEnd && firstOpenAfterRole === -1) {
        firstOpenAfterRole = i;
      }
      depth++;
    } else if (isCloseParen(ch)) {
      depth = Math.max(0, depth - 1);
      if (depth === 0) segStart = i + 1;
    }
  }

  let cut = -1;
  if (firstComma !== -1 && firstOpenAfterRole !== -1) {
    cut = Math.min(firstComma, firstOpenAfterRole);
  } else if (firstComma !== -1) {
    cut = firstComma;
  } else if (firstOpenAfterRole !== -1) {
    cut = firstOpenAfterRole;
  }

  if (cut === -1) {
    return { head: content, tail: '' };
  }
  return { head: content.slice(0, cut), tail: content.slice(cut) };
}

function isHarmlessNestedParenContent(inner) {
  if (!inner.trim()) return false;
  if (/[：:—|；;。！？!?\n]/.test(inner) || inner.includes('--')) return false;
  if (BRIDGE_NEG_RE.test(inner)) return false;
  if (SPEC_SUFFIX_RE.test(inner)) return false;
  if (MOD_UNIT_POS_REF_RE.test(inner)) return false;
  if (MOD_UNIT_START_SINGLE_RE.test(inner)) return false;
  if (MOD_UNIT_START_JI_RE.test(inner)) return false;
  return true;
}

function stripTrailingHarmlessParens(head) {
  let cur = head.trim();
  for (let r = 0; r < 4; r++) {
    const prev = cur;
    cur = stripRedundantOuterParens(cur);
    if (cur.length >= 2 && isCloseParen(cur[cur.length - 1])) {
      // Find matching opening paren for the final char
      let depth = 0;
      let openIdx = -1;
      for (let i = cur.length - 1; i >= 0; i--) {
        if (isCloseParen(cur[i])) depth++;
        else if (isOpenParen(cur[i])) {
          depth--;
          if (depth === 0) {
            openIdx = i;
            break;
          }
        }
      }
      if (openIdx > 0) {
        const inner = cur.slice(openIdx + 1, cur.length - 1);
        if (isHarmlessNestedParenContent(inner)) {
          cur = `${cur.slice(0, openIdx)} ${inner.trim()} `.trim();
        }
      }
    }
    if (cur === prev) break;
  }
  return cur;
}

function tryNormalizeNegationParen(content, outerBridge, isEngNegWithoutArticle, afterOuterParen) {
  if (TERMINAL_PUNCT_RE.test(content)) return null;
  const outerTrim = outerBridge.trim();
  const outerNonEmpty = outerTrim.length > 0;
  const outerEndsWithCnConj = /[与和及、或]\s*$/.test(outerTrim);
  const allowInnerLeadingCnConj = outerNonEmpty && !outerEndsWithCnConj;

  // ---- Branch α: Pure short modifier parenthetical (no ROLE_TERM, no punctuation) ----
  if (!ROLE_TERM_RE.test(content)) {
    const allowInnerTrailingCnConj = afterParenStartsWithNonRoleModifier(afterOuterParen);
    const bareUnwrapped = stripRedundantOuterParens(content).trim();
    // Single parenthesized Chinese modifier conjunction inside a continuous modifier bridge
    // (e.g., 研发（或）测试的交接看板 / 研发(及)测试的交接看板), strictly requiring both a non-empty
    // non-conjunction outer modifier and a following non-role modifier (protects 并非（或）活交接 & 并非旧版（或）活交接)
    if (
      /^[与和及、或]$/.test(bareUnwrapped) &&
      allowInnerLeadingCnConj &&
      allowInnerTrailingCnConj
    ) {
      const merged = `${outerTrim} ${bareUnwrapped}`;
      const mergedCheck = measureBridgeWeight(merged, {
        allowLeadingEngArticle: false,
      });
      if (mergedCheck.validChars && mergedCheck.eng <= 2 && mergedCheck.weight <= 6) {
        return ` ${bareUnwrapped} `;
      }
      return null;
    }

    const folded = foldInnerModUnitParens(content, allowInnerLeadingCnConj, isEngNegWithoutArticle).trim();
    if (
      folded &&
      !/[()（）]/.test(folded) &&
      isValidModUnit(folded, {
        allowLeadingCnConj: allowInnerLeadingCnConj,
        allowTrailingCnConj: allowInnerTrailingCnConj,
        allowLeadingEngArticle: isEngNegWithoutArticle && !outerNonEmpty,
      })
    ) {
      const merged = outerNonEmpty ? `${outerTrim} ${folded}` : folded;
      const mergedCheck = measureBridgeWeight(merged, {
        allowLeadingEngArticle: isEngNegWithoutArticle && !outerNonEmpty,
      });
      if (mergedCheck.validChars && mergedCheck.eng <= 2 && mergedCheck.weight <= 6) {
        if (shouldSealAfterBranchAlpha(afterOuterParen)) {
          return ` ${folded} ；`;
        }
        return ` ${folded} `;
      }
    }
    return null;
  }

  // ---- Branch β: Negation target parenthetical containing ROLE_TERM ----
  // Branch β strictly forbids outerBridge ending in a Chinese conjunction (protects 并非旧版与（活交接）)
  if (outerEndsWithCnConj) return null;

  const unwrapped = stripRedundantOuterParens(content);
  const { head: rawHead, tail } = splitBranchBetaHeadTail(unwrapped);
  let head = foldInnerModUnitParens(rawHead, allowInnerLeadingCnConj, isEngNegWithoutArticle);
  head = stripTrailingHarmlessParens(head);
  head = foldInnerModUnitParens(head, allowInnerLeadingCnConj, isEngNegWithoutArticle).trim();

  if (!head || /[()（）]/.test(head)) return null;
  if (/[：:—|；;。！？!?\n]/.test(head) || head.includes('--')) return null;

  // Head must match <optional pure MOD_UNIT> + <ROLE_CHAIN>
  const betaMatchRe = new RegExp(`^([\\s\\S]*?)(${ROLE_CHAIN_SRC})\\s*$`, 'i');
  const bm = head.match(betaMatchRe);
  if (!bm) return null;

  const innerMod = bm[1].trim();
  const roleChain = bm[2].trim();

  if (innerMod) {
    if (
      !isValidModUnit(innerMod, {
        allowLeadingCnConj: outerNonEmpty,
        allowLeadingEngArticle: isEngNegWithoutArticle && !outerNonEmpty,
      })
    ) {
      return null;
    }
  }

  const mergedMod = outerNonEmpty
    ? innerMod
      ? `${outerTrim} ${innerMod}`
      : outerTrim
    : innerMod;

  if (mergedMod) {
    const mergedCheck = measureBridgeWeight(mergedMod, {
      allowLeadingEngArticle: isEngNegWithoutArticle && !outerNonEmpty,
    });
    if (!mergedCheck.validChars || mergedCheck.eng > 2 || mergedCheck.weight > 6) {
      return null;
    }
  }

  // Seal outer right paren with '；' so negation never overflows rightward
  const normalizedHead = innerMod ? `${innerMod} ${roleChain}` : roleChain;
  if (tail.trim()) {
    return ` ${normalizedHead} ； ${tail} ；`;
  }
  return ` ${normalizedHead} ；`;
}

// Step 3.3: Normalize parentheses inside predicate negation dominance spans (max 8 rounds)
function normalizeNegationSpans(input) {
  // Preprocessing 0: Mask spec objects into ' ； ' before scanning parens
  let text = maskSpecObjects(input);

  for (let round = 0; round < 8; round++) {
    let changed = false;
    let searchFrom = 0;
    const negRe = new RegExp(PRED_NEG_PREFIX_SRC, 'gi');

    while (searchFrom < text.length) {
      negRe.lastIndex = searchFrom;
      const nm = negRe.exec(text);
      if (!nm) break;

      const negRaw = nm[0];
      const negEnd = nm.index + negRaw.length;
      const isEngNeg = /^(?:not|no\s+longer)\b/i.test(negRaw);
      const hasEngArticle = isEngNeg && /\b(?:a|an|the)\s+$/i.test(negRaw);
      const isEngNegWithoutArticle = isEngNeg && !hasEngArticle;

      // Scan rightward from negEnd to the next '(' or '（' across a valid plain MOD_UNIT outer bridge
      let frontier = negEnd;
      let stopped = false;
      while (frontier < text.length) {
        const ch = text[frontier];
        if (isOpenParen(ch)) break;
        if (
          isCloseParen(ch) ||
          /[；;：:，,。！？!?—|·/&]/.test(ch) ||
          ch === '\n' ||
          text.startsWith('--', frontier)
        ) {
          stopped = true;
          break;
        }
        frontier++;
      }

      if (stopped || frontier >= text.length || !isOpenParen(text[frontier])) {
        searchFrom = negEnd;
        continue;
      }

      const outerBridge = text.slice(negEnd, frontier);
      const closeIdx = findMatchingParen(text, frontier);
      if (closeIdx === -1) {
        searchFrom = negEnd;
        continue;
      }

      const content = text.slice(frontier + 1, closeIdx);
      const isBranchAlphaCandidate = !ROLE_TERM_RE.test(content);
      if (
        outerBridge.trim() &&
        !isValidModUnit(outerBridge, {
          allowLeadingCnConj: false,
          allowTrailingCnConj: isBranchAlphaCandidate,
          allowLeadingEngArticle: false,
        })
      ) {
        searchFrom = negEnd;
        continue;
      }

      const afterOuter = text.slice(closeIdx + 1);
      const replacement = tryNormalizeNegationParen(
        content,
        outerBridge,
        isEngNegWithoutArticle,
        afterOuter,
      );

      if (replacement !== null) {
        text = text.slice(0, frontier) + replacement + text.slice(closeIdx + 1);
        changed = true;
        searchFrom = frontier + replacement.length;
      } else {
        searchFrom = negEnd;
      }
    }

    if (!changed) break;
  }
  return text;
}

function scanNegatedRolesFull(normalizedFullLines) {
  const negated = new Set();
  for (const line of normalizedFullLines) {
    const prepped = normalizeNegationSpans(line);
    // Split ONLY on true punctuation / sentence delimiters
    const clauses = prepped.split(/[；;：:，,。！？!?（）()—|\n]+|-->?|--+/);
    for (const rawClause of clauses) {
      if (!rawClause.trim()) continue;
      // Step 3.2 fallback inside each clause, then re-split on masked '；'
      const masked = maskSpecObjects(rawClause);
      for (const sub of masked.split('；')) {
        if (!sub.trim()) continue;
        // 1) Affix identity negation (strictly adjacent)
        AFFIX_NEG_CHAIN_RE.lastIndex = 0;
        let am;
        while ((am = AFFIX_NEG_CHAIN_RE.exec(sub)) !== null) {
          for (const cat of collectRoleCategories(am[1])) negated.add(cat);
        }
        // 2) Predicate identity negation (with short modifier bridge; excludes 不含/不包含 and bare 禁止)
        scanNegationOrExclusionMatches(sub, new RegExp(PRED_NEG_PREFIX_SRC, 'gi'), (chainText) => {
          for (const cat of collectRoleCategories(chainText)) negated.add(cat);
        });
      }
    }
  }
  return negated;
}

function extractPositiveRolesFromLine(rawLine) {
  const norm = normalizeStep15(rawLine);
  const slot = step2TruncateRoleSlot(norm);
  const cleaned = cleanPositiveRoleSlot(slot);
  return {
    normalized: norm,
    roleSlot: slot,
    cleanedSlot: cleaned,
    roles: collectRoleCategories(cleaned),
  };
}

function extractContractHeaderBlock(rawLines) {
  const limit = Math.min(rawLines.length, 20);
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let startIdx = -1;

  for (let i = 0; i < limit; i++) {
    const raw = rawLines[i];
    const fm = raw.match(/^\s*(`{3,}|~{3,})/);
    if (fm) {
      const ch = fm[1][0];
      const len = fm[1].length;
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = len;
      } else if (ch === fenceChar && len >= fenceLen && raw.trim().length === len) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;
    if (/^\s*<!--\s*(?:doc-vibe-map|doc-vibecoding)(?=[\s：:|·\-]|$|-->)/i.test(raw)) {
      startIdx = i;
      break;
    }
  }

  if (startIdx === -1) return null;

  const firstRaw = rawLines[startIdx];
  const afterTag = firstRaw.replace(/^\s*<!--\s*(?:doc-vibe-map|doc-vibecoding)/i, '');
  const endOnFirst = afterTag.indexOf('-->');
  if (endOnFirst !== -1) {
    return afterTag.slice(0, endOnFirst);
  }

  const collected = [afterTag];
  const maxEnd = Math.min(rawLines.length, startIdx + 60);
  for (let i = startIdx + 1; i < maxEnd; i++) {
    const line = rawLines[i];
    const closePos = line.indexOf('-->');
    if (closePos !== -1) {
      collected.push(line.slice(0, closePos));
      break;
    }
    collected.push(line);
  }
  return collected.join('\n');
}

/**
 * Layer 1 contract header classifier.
 * Accepts either raw markdown text (string), an array of lines, or a raw comment block.
 */
export function classifyHeader(input) {
  const rawLines = Array.isArray(input) ? input : String(input ?? '').split(/\r?\n/);
  const body = extractContractHeaderBlock(rawLines);
  if (body === null) {
    return {
      hasHeader: false,
      role: null,
      identity_status: null,
      role_source: null,
      reason: 'no_contract_header',
      negated_roles_full: [],
    };
  }

  const commentLines = body.split(/\r?\n/);
  const priorityALines = [];
  const priorityBLines = [];
  const nonEmptyLines = [];

  for (const rawLine of commentLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    nonEmptyLines.push(trimmed);
    const ma = rawLine.match(/^\s*(?:角色与主权|角色)\s*[：:]\s*(.+)$/);
    if (ma) {
      priorityALines.push(ma[1].trim());
      continue;
    }
    const mb = rawLine.match(/^\s*职责与边界\s*[：:]\s*(.+)$/);
    if (mb) {
      priorityBLines.push(mb[1].trim());
    }
  }

  let candidateRole = null;
  let failureReason = null;
  let fullScanNormalized = [];

  if (priorityALines.length > 0) {
    const aResults = priorityALines.map(extractPositiveRolesFromLine);
    const bResults = priorityBLines.map(extractPositiveRolesFromLine);
    fullScanNormalized = [
      ...aResults.map((r) => r.normalized),
      ...bResults.map((r) => r.normalized),
    ];

    const aUnique = new Set();
    for (const r of aResults) {
      if (r.roles.size === 0) {
        failureReason = 'contract_header_no_role_match';
        break;
      }
      if (r.roles.size > 1) {
        failureReason = 'contract_header_conflicting_roles';
        break;
      }
      aUnique.add([...r.roles][0]);
    }
    if (!failureReason) {
      if (aUnique.size !== 1) {
        failureReason = 'contract_header_conflicting_roles';
      } else {
        candidateRole = [...aUnique][0];
        // Priority B may not conflict with R or contain >= 2 roles; 0 matches does not override R
        for (const br of bResults) {
          if (br.roles.size > 1) {
            failureReason = 'contract_header_priority_b_conflict';
            break;
          }
          if (br.roles.size === 1 && [...br.roles][0] !== candidateRole) {
            failureReason = 'contract_header_priority_b_conflict';
            break;
          }
        }
      }
    }
  } else if (priorityBLines.length > 0) {
    const bResults = priorityBLines.map(extractPositiveRolesFromLine);
    fullScanNormalized = bResults.map((r) => r.normalized);
    const bUnique = new Set();
    for (const r of bResults) {
      if (r.roles.size === 0) {
        failureReason = 'contract_header_no_role_match';
        break;
      }
      if (r.roles.size > 1) {
        failureReason = 'contract_header_conflicting_roles';
        break;
      }
      bUnique.add([...r.roles][0]);
    }
    if (!failureReason) {
      if (bUnique.size !== 1) {
        failureReason = 'contract_header_conflicting_roles';
      } else {
        candidateRole = [...bUnique][0];
      }
    }
  } else if (nonEmptyLines.length > 0) {
    const firstFallback = nonEmptyLines[0].replace(/^[\s：:|·]+/, '');
    const res = extractPositiveRolesFromLine(firstFallback);
    fullScanNormalized = nonEmptyLines.map((l, idx) =>
      idx === 0 ? res.normalized : normalizeStep15(l),
    );
    if (res.roles.size === 0) {
      failureReason = 'contract_header_no_role_match';
    } else if (res.roles.size > 1) {
      failureReason = 'contract_header_conflicting_roles';
    } else {
      candidateRole = [...res.roles][0];
    }
  } else {
    failureReason = 'contract_header_empty';
  }

  const negatedSet = scanNegatedRolesFull(fullScanNormalized);
  const negatedArr = [...negatedSet].sort();

  if (failureReason || !candidateRole) {
    return {
      hasHeader: true,
      role: 'identity_unconfirmed',
      identity_status: 'unconfirmed',
      role_source: 'contract_header',
      reason: failureReason || 'contract_header_no_role_match',
      negated_roles_full: negatedArr,
    };
  }

  if (negatedSet.has(candidateRole)) {
    return {
      hasHeader: true,
      role: 'identity_unconfirmed',
      identity_status: 'unconfirmed',
      role_source: 'contract_header',
      reason: 'contract_header_self_negated',
      negated_roles_full: negatedArr,
    };
  }

  return {
    hasHeader: true,
    role: candidateRole,
    identity_status: 'confirmed',
    role_source: 'contract_header',
    reason: 'contract_header_unique_match',
    negated_roles_full: negatedArr,
  };
}

/**
 * Full 3-layer deterministic document classifier.
 */
export function classifyDocument(filePath, content) {
  const rawLines = String(content ?? '').split(/\r?\n/);
  const processedLines = stripFencedCodeAndInline(rawLines);
  const title = extractTitle(processedLines);

  // Layer 1: Contract header
  const headerResult = classifyHeader(rawLines);
  if (headerResult.hasHeader) {
    return {
      role: headerResult.role,
      identity_status: headerResult.identity_status,
      role_source: headerResult.role_source,
      reason: headerResult.reason,
      title,
      hasHeader: true,
      negated_roles_full: headerResult.negated_roles_full,
    };
  }

  // Layer 3: No header and non-handoff filename -> untagged_doc
  const base = path.basename(String(filePath || ''));
  if (!/handoff|交接/i.test(base)) {
    return {
      role: 'untagged_doc',
      identity_status: 'confirmed',
      role_source: 'untagged_default',
      reason: 'untagged_non_handoff',
      title,
      hasHeader: false,
      negated_roles_full: [],
    };
  }

  // Layer 2: No header, handoff-like filename -> purely mechanical spec vs live signals
  const specByFilename = LAYER2_SPEC_QUALIFIER_RE.test(base);
  const specByTitle = title ? LAYER2_SPEC_QUALIFIER_RE.test(title) : false;

  let placeholderCount = 0;
  let hasLiveSignals = false;
  for (const { raw, text, inCode } of processedLines) {
    if (inCode) continue;
    LAYER2_PLACEHOLDER_RE.lastIndex = 0;
    const pm = text.match(LAYER2_PLACEHOLDER_RE);
    if (pm) placeholderCount += pm.length;

    if (!hasLiveSignals) {
      if (/^\s*[-*+]\s+\[[ xX]\]\s+/.test(raw)) {
        hasLiveSignals = true;
      } else {
        const h23 = raw.match(/^#{2,3}\s+(.+)$/);
        if (h23 && LAYER2_LIVE_HEADING_OR_BOLD_RE.test(h23[1])) {
          hasLiveSignals = true;
        } else {
          const boldRe = /\*\*([^*\n]{1,40})\*\*\s*[：:]?/g;
          let bm;
          while ((bm = boldRe.exec(raw)) !== null) {
            if (LAYER2_LIVE_HEADING_OR_BOLD_RE.test(bm[1])) {
              hasLiveSignals = true;
              break;
            }
          }
        }
      }
    }
  }

  const hasSpecSignals = specByFilename || specByTitle || placeholderCount >= 2;
  if (hasLiveSignals && !hasSpecSignals) {
    return {
      role: 'live_handoff',
      identity_status: 'confirmed',
      role_source: 'structure_signals',
      reason: 'handoff_filename_with_live_signals',
      title,
      hasHeader: false,
      negated_roles_full: [],
    };
  }

  return {
    role: 'identity_unconfirmed',
    identity_status: 'unconfirmed',
    role_source: 'structure_signals',
    reason: hasSpecSignals
      ? 'handoff_filename_with_spec_signals'
      : 'handoff_filename_without_live_signals',
    title,
    hasHeader: false,
    negated_roles_full: [],
  };
}

// ============================================================================
// Unified Read-Only Workspace Scanner (shared 100% by inventory & check)
// ============================================================================

function countArchiveMarkdownFiles(
  archiveDirAbs,
  docRoot,
  globalRoots,
  statsOut,
  archiveVisitedDirs = new Set(),
) {
  let entries;
  try {
    entries = fs.readdirSync(archiveDirAbs, { withFileTypes: true });
  } catch {
    // Pruned archive subdir unreadable: skip silently without polluting active unreadableDirs
    return;
  }

  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const ent of entries) {
    if (ent.name === '.DS_Store') continue;
    // Never follow symlinks inside pruned archive directories (prevents jumping back into active docs)
    if (ent.isSymbolicLink()) continue;

    const full = path.join(archiveDirAbs, ent.name);

    // Never open or read protected rule paths inside archive dirs; do not pollute active excludedRuleCount
    if (isProtectedRulePath(full, { baseDir: docRoot, globalRoots })) {
      continue;
    }

    let lst;
    try {
      lst = fs.lstatSync(full);
    } catch {
      continue;
    }
    if (lst.isSymbolicLink()) continue;

    if (lst.isDirectory()) {
      if (IGNORED_DIRS.has(ent.name)) continue;
      const dKey = fileIdentityKey(lst);
      if (archiveVisitedDirs.has(dKey)) continue;
      archiveVisitedDirs.add(dKey);
      countArchiveMarkdownFiles(full, docRoot, globalRoots, statsOut, archiveVisitedDirs);
    } else if (lst.isFile() && isMarkdownFilename(ent.name)) {
      const fKey = fileIdentityKey(lst);
      if (!statsOut.seenArchiveFiles.has(fKey)) {
        statsOut.seenArchiveFiles.add(fKey);
        statsOut.archiveFileCount++;
      }
    }
  }
}

function scanWorkspace({ targetDir = '.', scope = '', archiveDirs = [], maxScan = DEFAULT_MAX_SCAN }) {
  const globalRoots = getGlobalRuleRoots();
  const archiveSpecs = normalizeArchiveSpecs(archiveDirs);

  const absTargetInput = path.resolve(targetDir);
  // Refuse scanning a protected rule directory (lexical or symlinked realpath) BEFORE stat/readdir
  if (isProtectedRulePath(absTargetInput, { globalRoots })) {
    return {
      entryError: `Protected rule path cannot be scanned: ${targetDir}`,
      entryErrorCode: 'PROTECTED_RULE_TARGET',
      docRoot: absTargetInput,
      scanRoot: absTargetInput,
      scope: scope || null,
      excludedRuleCount: 1,
    };
  }

  let targetStat;
  try {
    targetStat = fs.statSync(absTargetInput);
  } catch (err) {
    return {
      entryError: `Target directory does not exist or is inaccessible: ${targetDir} (${err.code || err.message})`,
      entryErrorCode: 'ENTRY_UNREADABLE',
      docRoot: absTargetInput,
      scanRoot: absTargetInput,
      scope: scope || null,
    };
  }
  if (!targetStat.isDirectory()) {
    return {
      entryError: `Target path is not a directory: ${targetDir}`,
      entryErrorCode: 'ENTRY_NOT_DIRECTORY',
      docRoot: absTargetInput,
      scanRoot: absTargetInput,
      scope: scope || null,
    };
  }

  let docRoot;
  try {
    docRoot = fs.realpathSync(absTargetInput);
  } catch {
    docRoot = absTargetInput;
  }

  if (isProtectedRulePath(docRoot, { globalRoots })) {
    return {
      entryError: `Protected rule path cannot be scanned: ${targetDir}`,
      entryErrorCode: 'PROTECTED_RULE_TARGET',
      docRoot,
      scanRoot: docRoot,
      scope: scope || null,
      excludedRuleCount: 1,
    };
  }

  let scanRoot = docRoot;
  let normalizedScope = '';
  if (scope) {
    if (path.isAbsolute(scope)) {
      return {
        entryError: `--scope must be a relative path inside targetDir: ${scope}`,
        entryErrorCode: 'INVALID_SCOPE',
        docRoot,
        scanRoot: docRoot,
        scope,
      };
    }
    const candidate = path.resolve(docRoot, scope);
    // Refuse protected rule --scope (lexical or symlinked realpath) BEFORE stat/readdir
    if (isProtectedRulePath(candidate, { baseDir: docRoot, globalRoots })) {
      return {
        entryError: `Protected rule path cannot be scanned via --scope: ${scope}`,
        entryErrorCode: 'PROTECTED_RULE_TARGET',
        docRoot,
        scanRoot: docRoot,
        scope,
        excludedRuleCount: 1,
      };
    }
    let scopeStat;
    try {
      scopeStat = fs.statSync(candidate);
    } catch {
      return {
        entryError: `--scope directory does not exist: ${scope}`,
        entryErrorCode: 'INVALID_SCOPE',
        docRoot,
        scanRoot: docRoot,
        scope,
      };
    }
    if (!scopeStat.isDirectory()) {
      return {
        entryError: `--scope path is not a directory: ${scope}`,
        entryErrorCode: 'INVALID_SCOPE',
        docRoot,
        scanRoot: docRoot,
        scope,
      };
    }
    try {
      scanRoot = fs.realpathSync(candidate);
    } catch {
      scanRoot = candidate;
    }
    if (isProtectedRulePath(scanRoot, { baseDir: docRoot, globalRoots })) {
      return {
        entryError: `Protected rule path cannot be scanned via --scope: ${scope}`,
        entryErrorCode: 'PROTECTED_RULE_TARGET',
        docRoot,
        scanRoot: docRoot,
        scope,
        excludedRuleCount: 1,
      };
    }
    const normDoc = toPosix(docRoot).replace(/\/+$/, '');
    const normScan = toPosix(scanRoot).replace(/\/+$/, '');
    if (normScan !== normDoc && !normScan.startsWith(`${normDoc}/`)) {
      return {
        entryError: `--scope escapes targetDir: ${scope}`,
        entryErrorCode: 'INVALID_SCOPE',
        docRoot,
        scanRoot: docRoot,
        scope,
      };
    }
    normalizedScope = toPosix(path.relative(docRoot, scanRoot)) || '';

    // Prune --scope pointing directly into an archive directory (or symlink alias to one): zero archive reads
    const scopeArchiveMatch =
      matchArchiveLinkTarget(candidate, docRoot, archiveSpecs, true) ||
      matchArchiveLinkTarget(scanRoot, docRoot, archiveSpecs, true);
    if (scopeArchiveMatch) {
      const archiveStats = {
        excludedRuleCount: 0,
        archiveFileCount: 0,
        unreadableDirs: 0,
        unreadableDirPaths: [],
        hasMoreBeyondCap: false,
        seenArchiveFiles: new Set(),
      };
      countArchiveMarkdownFiles(scanRoot, docRoot, globalRoots, archiveStats, new Set());
      return {
        entryError: null,
        docRoot,
        scanRoot,
        scope: normalizedScope || scope,
        archiveSpecs,
        archiveDirPaths: [normalizedScope || scope],
        globalRoots,
        coverage: 'partial',
        coverageGaps: ['scope_limited', 'archive_scope_pruned'],
        excludedRuleCount: 0,
        archiveFileCount: archiveStats.archiveFileCount,
        unreadableDirs: 0,
        unreadableDirPaths: [],
        parsedDocs: [],
        unreadableFiles: [],
      };
    }
  }

  // Verify entry scanRoot is readable before walking
  try {
    fs.readdirSync(scanRoot);
  } catch (err) {
    return {
      entryError: `Scan root is unreadable: ${scanRoot} (${err.code || err.message})`,
      entryErrorCode: 'ENTRY_UNREADABLE',
      docRoot,
      scanRoot,
      scope: normalizedScope || null,
    };
  }

  const visitedDirs = new Set();
  const seenFiles = new Set();
  const activeFiles = [];
  const archiveDirPaths = [];
  const stats = {
    excludedRuleCount: 0,
    archiveFileCount: 0,
    unreadableDirs: 0,
    unreadableDirPaths: [],
    hasMoreBeyondCap: false,
    seenArchiveFiles: new Set(),
  };

  try {
    const rootSt = fs.statSync(scanRoot);
    visitedDirs.add(fileIdentityKey(rootSt));
  } catch {
    // ignore
  }

  function walk(dir) {
    if (stats.hasMoreBeyondCap) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      stats.unreadableDirs++;
      stats.unreadableDirPaths.push(toPosix(path.relative(docRoot, dir)) || '.');
      return;
    }

    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const ent of entries) {
      if (stats.hasMoreBeyondCap) return;
      if (ent.name === '.DS_Store') continue;

      const full = path.join(dir, ent.name);
      const relPosix = toPosix(path.relative(docRoot, full));

      // 1) Ignore standard build/dependency dirs before stat/read
      if (ent.isDirectory() && IGNORED_DIRS.has(ent.name)) continue;

      // 2) Protected rule path exclusion BEFORE opening or reading
      if (isProtectedRulePath(full, { baseDir: docRoot, globalRoots })) {
        stats.excludedRuleCount++;
        continue;
      }

      // 3) Archive directory pruning BEFORE entering active scan
      if (ent.isDirectory() && matchArchiveDirectoryRel(relPosix, archiveSpecs)) {
        archiveDirPaths.push(relPosix);
        countArchiveMarkdownFiles(full, docRoot, globalRoots, stats, new Set());
        continue;
      }

      // Stat entry (follows symlinks safely without reading file contents)
      let st;
      try {
        st = fs.statSync(full);
      } catch {
        continue;
      }

      const realFull = resolvePathWithExistingAncestor(full);

      if (st.isDirectory()) {
        if (IGNORED_DIRS.has(ent.name)) continue;
        if (
          matchArchiveDirectoryRel(relPosix, archiveSpecs) ||
          matchArchiveLinkTarget(realFull, docRoot, archiveSpecs, true)
        ) {
          if (matchArchiveDirectoryRel(relPosix, archiveSpecs)) {
            archiveDirPaths.push(relPosix);
          }
          countArchiveMarkdownFiles(realFull, docRoot, globalRoots, stats, new Set());
          continue;
        }
        const dKey = fileIdentityKey(st);
        if (visitedDirs.has(dKey)) continue;
        visitedDirs.add(dKey);
        walk(full);
      } else if (st.isFile() && isMarkdownFilename(ent.name)) {
        // Active-zone symlink pointing into an archive directory: keep archive isolated and off active quota
        if (matchArchiveLinkTarget(realFull, docRoot, archiveSpecs, false)) {
          const fKey = fileIdentityKey(st);
          if (!stats.seenArchiveFiles.has(fKey)) {
            stats.seenArchiveFiles.add(fKey);
            stats.archiveFileCount++;
          }
          continue;
        }
        const fKey = fileIdentityKey(st);
        if (seenFiles.has(fKey)) continue;
        seenFiles.add(fKey);

        // max_scan + 1 probe: (maxScan + 1)-th active markdown proves overflow and stops without reading
        if (activeFiles.length >= maxScan) {
          stats.hasMoreBeyondCap = true;
          return;
        }
        activeFiles.push({
          absPath: full,
          relPath: relPosix,
          identityKey: fKey,
        });
      }
    }
  }

  walk(scanRoot);

  // Read and classify each discovered active markdown file
  const parsedDocs = [];
  const unreadableFiles = [];

  for (const item of activeFiles) {
    let buf;
    try {
      buf = fs.readFileSync(item.absPath);
    } catch (err) {
      unreadableFiles.push({
        path: item.relPath,
        error: err.code || err.message,
      });
      continue;
    }
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const content = buf.toString('utf8');
    const rawLines = content.split(/\r?\n/);
    const processedLines = stripFencedCodeAndInline(rawLines);
    const classification = classifyDocument(item.absPath, content);
    const baselineCount = countBaselineAnchors(processedLines);

    parsedDocs.push({
      absPath: item.absPath,
      identityKey: item.identityKey,
      path: item.relPath,
      role: classification.role,
      role_source: classification.role_source,
      sha256_12: sha256.slice(0, 12),
      sha256,
      has_baseline: baselineCount > 0,
      baseline_count: baselineCount,
      title: classification.title,
      identity_status: classification.identity_status,
      reason: classification.reason,
      hasHeader: classification.hasHeader,
      rawLines,
      processedLines,
    });
  }

  const coverageGaps = [];
  if (stats.hasMoreBeyondCap) coverageGaps.push('truncated_at_scan_cap');
  if (stats.unreadableDirs > 0) coverageGaps.push('unreadable_dirs');
  if (unreadableFiles.length > 0) coverageGaps.push('unreadable_files');
  if (normalizedScope) coverageGaps.push('scoped_subset');

  const coverage = coverageGaps.length === 0 ? 'complete' : 'partial';

  return {
    entryError: null,
    docRoot,
    scanRoot,
    scope: normalizedScope || null,
    globalRoots,
    archiveSpecs,
    archiveDirs: archiveDirPaths.sort(),
    coverage,
    coverageGaps,
    hasMoreBeyondCap: stats.hasMoreBeyondCap,
    excludedRuleCount: stats.excludedRuleCount,
    archiveFileCount: stats.archiveFileCount,
    unreadableDirs: stats.unreadableDirs,
    unreadableDirPaths: stats.unreadableDirPaths,
    unreadableFiles,
    parsedDocs,
  };
}

function serializeDocEntry(d) {
  return {
    path: d.path,
    role: d.role,
    role_source: d.role_source,
    sha256_12: d.sha256_12,
    has_baseline: d.has_baseline,
    baseline_count: d.baseline_count,
    title: d.title,
    identity_status: d.identity_status,
    reason: d.reason,
  };
}

// ============================================================================
// Optional Git / Code-Repo Inspector (Read-Only)
// ============================================================================

function runGit(repoDir, args) {
  const res = spawnSync('git', ['-C', repoDir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    ok: res.status === 0 && !res.error,
    stdout: (res.stdout || '').trim(),
    rawStdout: res.stdout || '',
  };
}

function inspectGitRepo(repoDir, modeLabel) {
  const top = runGit(repoDir, ['rev-parse', '--show-toplevel']);
  if (!top.ok) return null;

  const branchRes = runGit(repoDir, ['branch', '--show-current']);
  const branch = branchRes.ok && branchRes.stdout ? branchRes.stdout : 'detached';

  // Use git rev-parse --verify -q HEAD so 0-commit unborn repos never crash
  const headRes = runGit(repoDir, ['rev-parse', '--verify', '-q', 'HEAD']);
  const headSha = headRes.ok && headRes.stdout ? headRes.stdout : 'unborn';

  const wtRes = runGit(repoDir, ['worktree', 'list', '--porcelain']);
  const worktrees = wtRes.ok
    ? wtRes.rawStdout.split(/\r?\n/).filter((l) => l.startsWith('worktree ')).length
    : 0;

  const statusRes = runGit(repoDir, ['-c', 'core.quotepath=false', 'status', '--porcelain=v1']);
  const dirtyLines = statusRes.ok
    ? statusRes.rawStdout
        .split(/\r?\n/)
        .filter((l) => l.length > 0 && !/(?:^|[\/\s])\.DS_Store$/.test(l.trim()))
    : [];

  let changesSource = 'unborn_clean';
  let changedFiles = [];
  let totalChanges = 0;

  if (dirtyLines.length > 0) {
    changesSource = 'working_tree';
    totalChanges = dirtyLines.length;
    changedFiles = dirtyLines.slice(0, MAX_CHANGED_DISPLAY);
  } else if (headSha !== 'unborn') {
    const diffRes = runGit(repoDir, [
      '-c',
      'core.quotepath=false',
      'diff-tree',
      '--no-commit-id',
      '--name-status',
      '-r',
      '--root',
      'HEAD',
    ]);
    const commitLines = diffRes.ok
      ? diffRes.rawStdout
          .split(/\r?\n/)
          .filter((l) => l.length > 0 && !/(?:^|[\/\s])\.DS_Store$/.test(l.trim()))
      : [];
    if (commitLines.length > 0) {
      changesSource = 'head_commit';
      totalChanges = commitLines.length;
      changedFiles = commitLines.slice(0, MAX_CHANGED_DISPLAY);
    } else {
      changesSource = 'clean_empty';
    }
  }

  return {
    mode: modeLabel,
    path: repoDir,
    git_root: top.stdout,
    branch,
    head_sha: headSha,
    status_entries: dirtyLines.length,
    worktrees,
    changes_source: changesSource,
    total_changes: totalChanges,
    changed_files: changedFiles,
  };
}

function resolveCodeRepoInfo(docRoot, codeRepoOption) {
  if (codeRepoOption) {
    const absCode = path.resolve(codeRepoOption);
    let realCode = absCode;
    try {
      const st = fs.statSync(absCode);
      if (!st.isDirectory()) {
        return { error: `--code-repo is not a directory: ${codeRepoOption}` };
      }
      realCode = fs.realpathSync(absCode);
    } catch {
      return { error: `--code-repo does not exist: ${codeRepoOption}` };
    }
    const gitInfo = inspectGitRepo(realCode, 'external_code_repo');
    if (gitInfo) return { value: gitInfo };
    return { value: null };
  }

  const sameRepo = inspectGitRepo(docRoot, 'same_repo_git');
  return { value: sameRepo || null };
}

// ============================================================================
// Public Subcommands: runInventory, runCheck, runSnapshot
// ============================================================================

export function runInventory(options = {}) {
  const targetDir = options.targetDir ?? '.';
  const scope = options.scope ?? '';
  const archiveDirs = options.archiveDirs ?? [];
  const codeRepo = options.codeRepo ?? '';
  const maxDisplay = options.maxDisplay ?? DEFAULT_MAX_DISPLAY;
  const maxScan = options.maxScan ?? DEFAULT_MAX_SCAN;

  const scan = scanWorkspace({ targetDir, scope, archiveDirs, maxScan });
  if (scan.entryError) {
    return {
      ok: false,
      exitCode: 1,
      error: scan.entryError,
      result: {
        tool_version: TOOL_VERSION,
        command: 'inventory',
        target_dir: scan.docRoot,
        coverage: 'partial',
        coverage_gaps: [scan.entryErrorCode.toLowerCase()],
        excluded_rule_count: scan.excludedRuleCount ?? 0,
        archive_file_count: 0,
        scanned_doc_count: 0,
        displayed_doc_count: 0,
        display_truncated: false,
        unreadable_dirs: scan.entryErrorCode === 'ENTRY_UNREADABLE' ? 1 : 0,
        docs: [],
        handoffs: [],
        tree_summary: null,
        code_repo: null,
        error: scan.entryError,
      },
    };
  }

  const codeRepoResolved = resolveCodeRepoInfo(scan.docRoot, codeRepo);
  if (codeRepoResolved.error) {
    return {
      ok: false,
      exitCode: 1,
      error: codeRepoResolved.error,
      result: {
        tool_version: TOOL_VERSION,
        command: 'inventory',
        target_dir: scan.docRoot,
        error: codeRepoResolved.error,
      },
    };
  }

  const docs = scan.parsedDocs.map(serializeDocEntry);
  const handoffs = docs.filter((d) => d.role === 'live_handoff').map((d) => d.path);
  const unconfirmed = docs.filter((d) => d.role === 'identity_unconfirmed').map((d) => d.path);

  const counts = {
    trunk: 0,
    branch: 0,
    ledger: 0,
    single: 0,
    live_handoff: 0,
    untagged_doc: 0,
    identity_unconfirmed: 0,
  };
  let baselineTotal = 0;
  for (const d of docs) {
    if (d.role in counts) counts[d.role]++;
    baselineTotal += d.baseline_count;
  }

  const treeRoleCount = counts.trunk + counts.branch + counts.ledger;
  const scannedDocCount = docs.length;
  const displayedDocCount = Math.min(scannedDocCount, maxDisplay);
  const displayTruncated = scannedDocCount > maxDisplay;

  const result = {
    tool_version: TOOL_VERSION,
    command: 'inventory',
    target_dir: scan.docRoot,
    scan_root: scan.scanRoot,
    scope: scan.scope,
    coverage: scan.coverage,
    coverage_gaps: scan.coverageGaps,
    excluded_rule_count: scan.excludedRuleCount,
    archive_file_count: scan.archiveFileCount,
    scanned_doc_count: scannedDocCount,
    displayed_doc_count: displayedDocCount,
    display_truncated: displayTruncated,
    unreadable_dirs: scan.unreadableDirs,
    docs,
    handoffs,
    unconfirmed_identity_files: unconfirmed,
    tree_summary: {
      doc_topology: treeRoleCount > 0 ? 'map_tree' : 'standalone_docs',
      trunk_count: counts.trunk,
      branch_count: counts.branch,
      ledger_count: counts.ledger,
      single_count: counts.single,
      live_handoff_count: counts.live_handoff,
      untagged_doc_count: counts.untagged_doc,
      identity_unconfirmed_count: counts.identity_unconfirmed,
      baseline_total_count: baselineTotal,
      archive_dirs: scan.archiveDirs,
    },
    code_repo: codeRepoResolved.value,
  };

  return { ok: true, exitCode: 0, result };
}

export function runCheck(options = {}) {
  const targetDir = options.targetDir ?? '.';
  const scope = options.scope ?? '';
  const archiveDirs = options.archiveDirs ?? [];
  const maxScan = options.maxScan ?? DEFAULT_MAX_SCAN;

  const scan = scanWorkspace({ targetDir, scope, archiveDirs, maxScan });
  if (scan.entryError) {
    return {
      ok: false,
      exitCode: 1,
      result: {
        tool_version: TOOL_VERSION,
        command: 'check',
        target_dir: scan.docRoot,
        scan_root: scan.scanRoot,
        scope: scan.scope,
        coverage: 'partial',
        coverage_gaps: [scan.entryErrorCode.toLowerCase()],
        verdict: 'blocked',
        excluded_rule_count: scan.excludedRuleCount ?? 0,
        archive_file_count: 0,
        scanned_doc_count: 0,
        unreadable_dirs: scan.entryErrorCode === 'ENTRY_UNREADABLE' ? 1 : 0,
        identity_unconfirmed_count: 0,
        unconfirmed_identity_files: [],
        handoff_files: [],
        errors: [],
        warnings: [
          {
            code: scan.entryErrorCode,
            file: '.',
            line: 1,
            message: scan.entryError,
          },
        ],
        baseline_summary: {
          doc_topology: 'standalone_docs',
          total_occurrences: 0,
          tree_occurrences: 0,
          holders: [],
        },
        docs: [],
      },
    };
  }

  const errors = [];
  const warnings = [];
  const anchorCache = new Map();
  const handoffKeys = new Set();
  const unconfirmedKeys = new Set();

  for (const uf of scan.unreadableFiles) {
    errors.push({
      code: 'UNREADABLE_FILE',
      file: uf.path,
      line: 1,
      message: `Unable to read markdown file: ${uf.error}`,
    });
  }

  // Pass 1: index anchors and roles by file identity key (dev:ino)
  for (const doc of scan.parsedDocs) {
    anchorCache.set(doc.identityKey, collectAnchors(doc.processedLines));
    if (doc.role === 'live_handoff') {
      handoffKeys.add(doc.identityKey);
    } else if (doc.role === 'identity_unconfirmed') {
      unconfirmedKeys.add(doc.identityKey);
      warnings.push({
        code: 'UNKNOWN_CONTRACT_ROLE',
        file: doc.path,
        line: 1,
        message: `Unconfirmed document role (${doc.reason}); explicit confirmation or contract header required`,
      });
    }
  }

  function getAnchorsForFile(absPath, st) {
    const key = fileIdentityKey(st);
    if (anchorCache.has(key)) return anchorCache.get(key);
    try {
      const content = fs.readFileSync(absPath, 'utf8');
      const proc = stripFencedCodeAndInline(content.split(/\r?\n/));
      const set = collectAnchors(proc);
      anchorCache.set(key, set);
      return set;
    } catch {
      return new Set();
    }
  }

  const relFromRoot = (p) => toPosix(path.relative(scan.docRoot, p)) || '.';

  // Pass 2: validate links, anchors, protected rule cross-links, archive links, reverse handoffs, structural guardrails
  for (const doc of scan.parsedDocs) {
    const links = extractLinks(doc.processedLines);

    for (const lk of links) {
      const rawTarget = lk.target.replace(/^<|>$/g, '');
      if (/^(?:https?:|mailto:|tel:|data:|javascript:|file:)/i.test(rawTarget)) continue;
      if (rawTarget.startsWith('`') || rawTarget.includes('${')) continue;

      const hashIdx = rawTarget.indexOf('#');
      const pathPart = hashIdx >= 0 ? rawTarget.slice(0, hashIdx) : rawTarget;
      const fragPart = hashIdx >= 0 ? rawTarget.slice(hashIdx + 1) : '';

      let targetLexAbs = doc.absPath;
      let targetRealAbs = doc.absPath;
      let targetStat = null;

      if (pathPart) {
        let decoded = pathPart;
        try {
          decoded = decodeURIComponent(pathPart);
        } catch {
          // keep raw on malformed percent sequence
        }
        targetLexAbs = pathPart.startsWith('/')
          ? path.resolve(scan.docRoot, `.${decoded}`)
          : path.resolve(path.dirname(doc.absPath), decoded);

        // Stat existence first (never reads file contents)
        let targetStatErr = null;
        try {
          targetStat = fs.statSync(targetLexAbs);
          try {
            targetRealAbs = fs.realpathSync(targetLexAbs);
          } catch {
            targetRealAbs = targetLexAbs;
          }
        } catch (err) {
          targetStat = null;
          targetStatErr = err;
          targetRealAbs = resolvePathWithExistingAncestor(targetLexAbs);
        }

        // Check archive link on both lexical and resolved paths (even if missing)
        const isDirTarget = Boolean(targetStat && targetStat.isDirectory()) || decoded.endsWith('/');
        const matchedArchive =
          matchArchiveLinkTarget(targetLexAbs, scan.docRoot, scan.archiveSpecs, isDirTarget) ||
          matchArchiveLinkTarget(targetRealAbs, scan.docRoot, scan.archiveSpecs, isDirTarget);

        if (matchedArchive) {
          errors.push({
            code: 'PROCESS_ARCHIVE_LINK',
            file: doc.path,
            line: lk.lineNo,
            message: `Business document must not link into archive directory "${matchedArchive}": ${rawTarget}`,
          });
        }

        const isProtectedTarget =
          isProtectedRulePath(targetLexAbs, { baseDir: scan.docRoot, globalRoots: scan.globalRoots }) ||
          isProtectedRulePath(targetRealAbs, { baseDir: scan.docRoot, globalRoots: scan.globalRoots });

        if (!targetStat) {
          if (
            isProtectedTarget &&
            targetStatErr &&
            (targetStatErr.code === 'EACCES' || targetStatErr.code === 'EPERM')
          ) {
            warnings.push({
              code: 'PROTECTED_RULE_UNSTATTABLE',
              file: doc.path,
              line: lk.lineNo,
              message: `Protected rule target ${relFromRoot(targetLexAbs)} cannot be stat'd due to permissions (${targetStatErr.code}); existence and anchor unverified`,
            });
            continue;
          }
          errors.push({
            code: 'BROKEN_LINK',
            file: doc.path,
            line: lk.lineNo,
            message: `Broken relative link target: ${rawTarget}`,
          });
          continue;
        }

        // Protected rule cross-link guard: NEVER read target rule content!
        if (isProtectedTarget) {
          if (fragPart) {
            warnings.push({
              code: 'ANCHOR_UNVERIFIED_PROTECTED_RULE',
              file: doc.path,
              line: lk.lineNo,
              message: `Anchor #${fragPart} in protected rule target ${relFromRoot(targetLexAbs)} skipped (zero-read boundary)`,
            });
          }
          continue;
        }

        // Skip reading archive files for anchors (already flagged PROCESS_ARCHIVE_LINK)
        if (matchedArchive) continue;
      } else {
        try {
          targetStat = fs.statSync(doc.absPath);
        } catch {
          targetStat = null;
        }
      }

      // Anchor check on non-protected, non-archive regular files
      if (fragPart && targetStat && targetStat.isFile()) {
        let decodedFrag = fragPart;
        try {
          decodedFrag = decodeURIComponent(fragPart);
        } catch {
          // keep raw
        }
        const anchors = getAnchorsForFile(targetRealAbs, targetStat);
        if (!anchors.has(decodedFrag) && !anchors.has(decodedFrag.toLowerCase())) {
          errors.push({
            code: 'BROKEN_ANCHOR',
            file: doc.path,
            line: lk.lineNo,
            message: `Missing anchor #${decodedFrag} in ${relFromRoot(targetRealAbs)}`,
          });
        }
      }

      // Reverse link check: long-term business doc -> confirmed live_handoff (never false-alarm on identity_unconfirmed)
      if (
        pathPart &&
        targetStat &&
        (doc.role === 'trunk' || doc.role === 'branch' || doc.role === 'ledger' || doc.role === 'single')
      ) {
        const tgtKey = fileIdentityKey(targetStat);
        if (handoffKeys.has(tgtKey)) {
          errors.push({
            code: 'VIBE_MAP_REVERSE_HANDOFF',
            file: doc.path,
            line: lk.lineNo,
            message: `Long-term business doc (${doc.role}) must not reverse-link to live handoff: ${rawTarget}`,
          });
        } else if (unconfirmedKeys.has(tgtKey)) {
          warnings.push({
            code: 'LINK_TO_UNCONFIRMED_HANDOFF_CANDIDATE',
            file: doc.path,
            line: lk.lineNo,
            message: `Link points to unconfirmed handoff-like document ${relFromRoot(targetRealAbs)}; verify its role`,
          });
        }
      }
    }

    // Structural guardrails for contract-header docs
    if (doc.hasHeader) {
      // Stray manual HTML <a id="..."> anchors other than baseline
      for (const item of doc.processedLines) {
        if (item.inCode) continue;
        const idRe = /<a\s+[^>]*id=["']([^"']+)["'][^>]*>/gi;
        let m;
        while ((m = idRe.exec(item.text)) !== null) {
          if (m[1].toLowerCase() !== 'baseline') {
            warnings.push({
              code: 'VIBE_MAP_EXTRA_HTML_ANCHOR',
              file: doc.path,
              line: item.lineNo,
              message: `Non-baseline manual HTML anchor <a id="${m[1]}"> in doc-vibe-map`,
            });
          }
        }
      }

      const stopLineObj = doc.processedLines.find((l) => !l.inCode && l.raw.trim() === '---');
      if (stopLineObj) {
        let pastHeader = false;
        for (const item of doc.processedLines) {
          if (item.lineNo >= stopLineObj.lineNo) break;
          if (!pastHeader) {
            if (item.raw.includes('-->')) pastHeader = true;
            continue;
          }
          if (item.inCode) continue;
          if (doc.role === 'trunk' || doc.role === 'branch' || doc.role === 'single') {
            if (/(?<!!)\[[^\]]+\]\([^)]+\)/.test(item.text)) {
              warnings.push({
                code: 'VIBE_MAP_UPPER_LINK',
                file: doc.path,
                line: item.lineNo,
                message: 'Clickable link detected above doc-vibe-map stop-line',
              });
            }
            if (
              /\b(?:src|lib|scripts|app|packages|config)\/[A-Za-z0-9._/-]+\.(?:ts|tsx|js|mjs|py|sh|go|rs|json|yaml|yml)\b/.test(
                item.raw,
              )
            ) {
              warnings.push({
                code: 'VIBE_MAP_UPPER_CODE_PATH',
                file: doc.path,
                line: item.lineNo,
                message: 'Source/config file path detected above doc-vibe-map stop-line',
              });
            }
          }
        }
      } else if (doc.role === 'trunk' || doc.role === 'branch') {
        warnings.push({
          code: 'VIBE_MAP_MISSING_STOPLINE',
          file: doc.path,
          line: 1,
          message: `doc-vibe-map (${doc.role}) has no standalone --- stop-line`,
        });
      }
    }
  }

  // Pass 3: Baseline & Topology checks (tree roles decoupled from standalone single docs)
  const treeDocs = scan.parsedDocs.filter(
    (d) => d.role === 'trunk' || d.role === 'branch' || d.role === 'ledger',
  );
  const trunkDocs = scan.parsedDocs.filter((d) => d.role === 'trunk');
  const docTopology = treeDocs.length > 0 ? 'map_tree' : 'standalone_docs';

  const baselineHolders = [];
  let totalBaselineOccurrences = 0;
  let treeBaselineOccurrences = 0;

  for (const doc of scan.parsedDocs) {
    if (doc.baseline_count > 0) {
      baselineHolders.push({ path: doc.path, role: doc.role, count: doc.baseline_count });
      totalBaselineOccurrences += doc.baseline_count;
    }

    // Rule 1: live_handoff is strictly forbidden from holding #baseline in ANY topology
    if (doc.role === 'live_handoff' && doc.baseline_count >= 1) {
      errors.push({
        code: 'HANDOFF_FORBIDDEN_BASELINE',
        file: doc.path,
        line: 1,
        message: `Live handoff must not contain <a id="baseline"> (found ${doc.baseline_count})`,
      });
    }

    // Rule 2: Any single file containing >= 2 #baseline anchors -> DUPLICATE_BASELINE
    if (doc.baseline_count >= 2) {
      errors.push({
        code: 'DUPLICATE_BASELINE',
        file: doc.path,
        line: 1,
        message: `File contains ${doc.baseline_count} <a id="baseline"> anchors; at most 1 allowed per file`,
      });
    }
  }

  if (docTopology === 'map_tree') {
    for (const doc of treeDocs) {
      treeBaselineOccurrences += doc.baseline_count;
      if ((doc.role === 'branch' || doc.role === 'ledger') && doc.baseline_count > 0) {
        errors.push({
          code: 'MISPLACED_BASELINE',
          file: doc.path,
          line: 1,
          message: `Only trunk may hold <a id="baseline"> in a map_tree (found in ${doc.role})`,
        });
      }
    }

    if (trunkDocs.length === 0) {
      errors.push({
        code: 'MISSING_TRUNK',
        file: '.',
        line: 1,
        message: 'map_tree contains branch/ledger documents but no trunk document',
      });
    }

    const trunkBaselineTotal = trunkDocs.reduce((sum, d) => sum + d.baseline_count, 0);
    if (treeBaselineOccurrences === 0 || (trunkDocs.length > 0 && trunkBaselineTotal === 0)) {
      errors.push({
        code: 'MISSING_BASELINE',
        file: trunkDocs.length > 0 ? trunkDocs[0].path : '.',
        line: 1,
        message: 'map_tree trunk is missing required unique <a id="baseline"> anchor',
      });
    }

    // Multiple files across the tree holding #baseline -> DUPLICATE_BASELINE
    const treeHolders = treeDocs.filter((d) => d.baseline_count > 0);
    if (treeHolders.length > 1) {
      errors.push({
        code: 'DUPLICATE_BASELINE',
        file: treeHolders.map((d) => d.path).join(', '),
        line: 1,
        message: `Multiple tree documents hold <a id="baseline"> (${treeHolders.length} files, ${treeBaselineOccurrences} total occurrences)`,
      });
    }

    // Coexisting standalone single doc holding #baseline in a map_tree -> non-blocking warning
    for (const doc of scan.parsedDocs) {
      if (doc.role === 'single' && doc.baseline_count === 1) {
        warnings.push({
          code: 'STANDALONE_BASELINE_IN_TREE',
          file: doc.path,
          line: 1,
          message: 'Standalone single doc defines <a id="baseline"> alongside a map_tree',
        });
      }
    }
  }

  const docs = scan.parsedDocs.map(serializeDocEntry);
  const unconfirmedFiles = docs.filter((d) => d.role === 'identity_unconfirmed').map((d) => d.path);
  const handoffFiles = docs.filter((d) => d.role === 'live_handoff').map((d) => d.path);
  const identityUnconfirmedCount = unconfirmedFiles.length;

  // Strict 4-state verdict & exit code:
  //   full_pass    (0): coverage === "complete" && errors.length === 0 && identity_unconfirmed_count === 0
  //   partial_pass (2): coverage === "partial"  && errors.length === 0 && identity_unconfirmed_count === 0
  //   failed       (1): errors.length > 0
  //   blocked      (1): errors.length === 0 && identity_unconfirmed_count > 0 (or unreadable entry handled above)
  let verdict;
  let exitCode;
  if (errors.length > 0) {
    verdict = 'failed';
    exitCode = 1;
  } else if (identityUnconfirmedCount > 0) {
    verdict = 'blocked';
    exitCode = 1;
  } else if (scan.coverage === 'complete') {
    verdict = 'full_pass';
    exitCode = 0;
  } else {
    verdict = 'partial_pass';
    exitCode = 2;
  }

  const result = {
    tool_version: TOOL_VERSION,
    command: 'check',
    target_dir: scan.docRoot,
    scan_root: scan.scanRoot,
    scope: scan.scope,
    coverage: scan.coverage,
    coverage_gaps: scan.coverageGaps,
    verdict,
    excluded_rule_count: scan.excludedRuleCount,
    archive_file_count: scan.archiveFileCount,
    scanned_doc_count: docs.length,
    unreadable_dirs: scan.unreadableDirs,
    identity_unconfirmed_count: identityUnconfirmedCount,
    unconfirmed_identity_files: unconfirmedFiles,
    handoff_files: handoffFiles,
    errors,
    warnings,
    baseline_summary: {
      doc_topology: docTopology,
      total_occurrences: totalBaselineOccurrences,
      tree_occurrences: treeBaselineOccurrences,
      holders: baselineHolders,
    },
    docs,
  };

  return { ok: exitCode === 0, exitCode, result };
}

export function runSnapshot(filePaths = []) {
  const globalRoots = getGlobalRuleRoots();
  const files = [];

  for (const inputPath of filePaths) {
    const absPath = path.resolve(inputPath);
    const isProtected = isProtectedRulePath(absPath, { globalRoots });

    let st = null;
    try {
      st = fs.statSync(absPath);
    } catch {
      st = null;
    }

    if (isProtected) {
      // Strictly refuse reading protected rule file contents; report exists only
      files.push({
        input: inputPath,
        path: absPath,
        exists: Boolean(st),
        readable: false,
        protected_rule_refused: true,
        sha256_12: null,
        sha256: null,
        bytes: null,
      });
      continue;
    }

    if (!st) {
      files.push({
        input: inputPath,
        path: absPath,
        exists: false,
        readable: false,
        protected_rule_refused: false,
        sha256_12: null,
        sha256: null,
        bytes: null,
      });
      continue;
    }

    if (!st.isFile()) {
      files.push({
        input: inputPath,
        path: absPath,
        exists: true,
        readable: false,
        protected_rule_refused: false,
        sha256_12: null,
        sha256: null,
        bytes: null,
      });
      continue;
    }

    try {
      const buf = fs.readFileSync(absPath);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      files.push({
        input: inputPath,
        path: absPath,
        exists: true,
        readable: true,
        protected_rule_refused: false,
        sha256_12: sha256.slice(0, 12),
        sha256,
        bytes: buf.length,
      });
    } catch (err) {
      files.push({
        input: inputPath,
        path: absPath,
        exists: true,
        readable: false,
        protected_rule_refused: false,
        sha256_12: null,
        sha256: null,
        bytes: null,
        error: err.code || err.message,
      });
    }
  }

  return {
    ok: true,
    exitCode: 0,
    result: {
      tool_version: TOOL_VERSION,
      command: 'snapshot',
      files,
    },
  };
}

// ============================================================================
// Human-Readable Formatters
// ============================================================================

function formatInventoryText(r) {
  const lines = [
    `# waa-neat-freak doc-tool v${r.tool_version} — inventory`,
    `target_dir=${r.target_dir}`,
    `coverage=${r.coverage}${r.coverage_gaps.length ? ` (${r.coverage_gaps.join(', ')})` : ''}`,
    `scanned_doc_count=${r.scanned_doc_count} displayed_doc_count=${r.displayed_doc_count} display_truncated=${r.display_truncated}`,
    `excluded_rule_count=${r.excluded_rule_count} archive_file_count=${r.archive_file_count} unreadable_dirs=${r.unreadable_dirs}`,
  ];

  if (r.tree_summary) {
    const t = r.tree_summary;
    lines.push(
      `topology=${t.doc_topology} trunk=${t.trunk_count} branch=${t.branch_count} ledger=${t.ledger_count} single=${t.single_count} live_handoff=${t.live_handoff_count} untagged=${t.untagged_doc_count} unconfirmed=${t.identity_unconfirmed_count}`,
    );
  }

  lines.push('', '## code-repo');
  if (r.code_repo) {
    lines.push(
      `mode=${r.code_repo.mode} branch=${r.code_repo.branch} head_sha=${r.code_repo.head_sha} status_entries=${r.code_repo.status_entries} changes_source=${r.code_repo.changes_source}`,
    );
  } else {
    lines.push('none');
  }

  lines.push('', '## handoffs');
  if (r.handoffs.length === 0) {
    lines.push('(none)');
  } else {
    for (const h of r.handoffs) lines.push(h);
  }

  lines.push('', '## docs');
  const shown = r.docs.slice(0, r.displayed_doc_count);
  for (const d of shown) {
    lines.push(
      `${d.path}\trole=${d.role}\tsource=${d.role_source}\tbaseline=${d.has_baseline}\tsha256_12=${d.sha256_12}`,
    );
  }
  if (r.display_truncated) {
    lines.push(
      `... display truncated (${r.displayed_doc_count}/${r.scanned_doc_count} shown; all ${r.scanned_doc_count} scanned for role & handoff discovery)`,
    );
  }

  return `${lines.join('\n')}\n`;
}

function formatCheckText(r) {
  const lines = [
    `# waa-neat-freak doc-tool v${r.tool_version} — check`,
    `target_dir=${r.target_dir}`,
    `verdict=${r.verdict} coverage=${r.coverage}${r.coverage_gaps.length ? ` (${r.coverage_gaps.join(', ')})` : ''}`,
    `scanned_doc_count=${r.scanned_doc_count} excluded_rule_count=${r.excluded_rule_count} archive_file_count=${r.archive_file_count} identity_unconfirmed_count=${r.identity_unconfirmed_count}`,
    `errors=${r.errors.length} warnings=${r.warnings.length}`,
  ];
  for (const e of r.errors) {
    lines.push(`[ERROR] ${e.code} ${e.file}:${e.line} - ${e.message}`);
  }
  for (const w of r.warnings) {
    lines.push(`[WARN]  ${w.code} ${w.file}:${w.line} - ${w.message}`);
  }
  return `${lines.join('\n')}\n`;
}

function formatSnapshotText(r) {
  const lines = [`# waa-neat-freak doc-tool v${r.tool_version} — snapshot`];
  for (const f of r.files) {
    if (f.protected_rule_refused) {
      lines.push(`${f.input}\texists=${f.exists}\tprotected_rule_refused=true`);
    } else if (!f.exists) {
      lines.push(`${f.input}\texists=false`);
    } else if (!f.readable) {
      lines.push(`${f.input}\texists=true\treadable=false`);
    } else {
      lines.push(`${f.input}\texists=true\treadable=true\tsha256_12=${f.sha256_12}\tbytes=${f.bytes}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

// ============================================================================
// CLI Entrypoint
// ============================================================================

function printUsage(stream = process.stderr) {
  stream.write(
    [
      `waa-neat-freak doc-tool v${TOOL_VERSION} (read-only)`,
      'Usage:',
      '  doc-tool.mjs inventory [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--max-display <n>] [--max-scan <n>] [--json]',
      '  doc-tool.mjs check     [targetDir] [--scope <rel>] [--archive-dir <dir>] [--max-scan <n>] [--json]',
      '  doc-tool.mjs snapshot  <file1> [file2 ...] [--json]',
      '',
    ].join('\n'),
  );
}

function parseNonNegInt(raw, flagName) {
  if (!/^\d+$/.test(String(raw))) {
    throw new Error(`${flagName} must be a non-negative integer: ${raw}`);
  }
  return Number.parseInt(raw, 10);
}

function parsePosInt(raw, flagName) {
  const n = parseNonNegInt(raw, flagName);
  if (n < 1) {
    throw new Error(`${flagName} must be a positive integer (>= 1): ${raw}`);
  }
  return n;
}

function parseCliArgs(argv) {
  if (argv.length === 0 || argv[0] === '-h' || argv[0] === '--help') {
    return { help: true };
  }
  const command = argv[0];
  if (command !== 'inventory' && command !== 'check' && command !== 'snapshot') {
    throw new Error(`Unknown subcommand: ${command}`);
  }

  const rest = argv.slice(1);
  if (command === 'snapshot') {
    let json = false;
    const files = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === '--json') json = true;
      else if (a === '-h' || a === '--help') return { help: true };
      else if (a === '--') {
        files.push(...rest.slice(i + 1));
        break;
      } else if (a.startsWith('-')) {
        throw new Error(`Unknown option for snapshot: ${a}`);
      } else {
        files.push(a);
      }
    }
    if (files.length === 0) {
      throw new Error('snapshot requires at least one file path');
    }
    return { command, json, files };
  }

  const opts = {
    command,
    targetDir: '.',
    hasTargetDir: false,
    scope: '',
    archiveDirs: [],
    codeRepo: '',
    maxDisplay: DEFAULT_MAX_DISPLAY,
    maxScan: DEFAULT_MAX_SCAN,
    json: false,
  };

  for (let i = 0; i < rest.length; i++) {
    const raw = rest[i];
    if (raw === '-h' || raw === '--help') return { help: true };
    if (raw === '--json') {
      opts.json = true;
      continue;
    }
    if (raw === '--') {
      const remaining = rest.slice(i + 1);
      if (remaining.length > 1 || (remaining.length === 1 && opts.hasTargetDir)) {
        throw new Error('Too many positional arguments');
      }
      if (remaining.length === 1) {
        opts.targetDir = remaining[0];
        opts.hasTargetDir = true;
      }
      break;
    }

    let flag = raw;
    let inlineVal = null;
    if (raw.startsWith('--') && raw.includes('=')) {
      const eq = raw.indexOf('=');
      flag = raw.slice(0, eq);
      inlineVal = raw.slice(eq + 1);
    }

    const nextVal = () => {
      if (inlineVal !== null) return inlineVal;
      if (i + 1 >= rest.length) throw new Error(`Missing value for ${flag}`);
      i++;
      return rest[i];
    };

    if (flag === '--scope') {
      opts.scope = nextVal();
    } else if (flag === '--archive-dir') {
      opts.archiveDirs.push(nextVal());
    } else if (flag === '--max-scan') {
      opts.maxScan = parsePosInt(nextVal(), '--max-scan');
    } else if (flag === '--code-repo' && command === 'inventory') {
      opts.codeRepo = nextVal();
    } else if (flag === '--max-display' && command === 'inventory') {
      opts.maxDisplay = parseNonNegInt(nextVal(), '--max-display');
    } else if (raw.startsWith('-')) {
      throw new Error(`Unknown option for ${command}: ${raw}`);
    } else {
      if (opts.hasTargetDir) throw new Error(`Unexpected positional argument: ${raw}`);
      opts.targetDir = raw;
      opts.hasTargetDir = true;
    }
  }

  return opts;
}

function main() {
  let parsed;
  try {
    parsed = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`[ERR] ${err.message}\n`);
    printUsage(process.stderr);
    process.exit(64);
  }

  if (parsed.help) {
    printUsage(process.stdout);
    process.exit(0);
  }

  if (parsed.command === 'inventory') {
    const out = runInventory(parsed);
    if (parsed.json) {
      process.stdout.write(`${JSON.stringify(out.result, null, 2)}\n`);
    } else if (!out.ok) {
      process.stderr.write(`[ERR] ${out.error}\n`);
    } else {
      process.stdout.write(formatInventoryText(out.result));
    }
    process.exit(out.exitCode);
  }

  if (parsed.command === 'check') {
    const out = runCheck(parsed);
    if (parsed.json) {
      process.stdout.write(`${JSON.stringify(out.result, null, 2)}\n`);
    } else {
      process.stdout.write(formatCheckText(out.result));
    }
    process.exit(out.exitCode);
  }

  if (parsed.command === 'snapshot') {
    const out = runSnapshot(parsed.files);
    if (parsed.json) {
      process.stdout.write(`${JSON.stringify(out.result, null, 2)}\n`);
    } else {
      process.stdout.write(formatSnapshotText(out.result));
    }
    process.exit(out.exitCode);
  }
}

function isDirectMainExecution() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isDirectMainExecution()) {
  main();
}
