#!/usr/bin/env node
/**
 * waa-neat-freak v5.1.0 — Zero-Dependency Document Engine
 * Subcommands: sense | inventory | check | snapshot | freeze | verify
 * Node.js >= 18 ESM, stdlib + ./lib/core-guard.mjs + ./lib/role-classifier.mjs.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  NEAT_FREAK_VERSION,
  IGNORED_DIRS,
  isTestFixtureDirSegments,
  scanSensitiveLineRules,
  toPosix,
  stripBom,
  decodeUtf8,
  countLines,
  sha256Hex,
  codePointSort,
  resolveDeepPath,
  getGlobalRuleRoots,
  isProtectedRulePath,
  isContainedInRoot,
  atomicWriteFileSync,
  matchFenceBoundary,
  runGitReadOnly,
  readSafeJsonInput,
  parseStrictCli,
} from './lib/core-guard.mjs';
import {
  findFrontmatterEnd,
  classifyHeader,
  classifyDocument,
} from './lib/role-classifier.mjs';

export const TOOL_VERSION = NEAT_FREAK_VERSION;
export { isProtectedRulePath, classifyHeader, classifyDocument };

const DEFAULT_MAX_DISPLAY = 200;
const DEFAULT_MAX_SCAN = 5000;
const DEFAULT_ARCHIVE_DIR = '过程文件';
const MAX_CHANGED_DISPLAY = 50;

const STALE_COPY_RE = /(?:[_ -]副本|_old|_backup|_bak|-old|-backup|\.bak|\.orig)(?:\.mdx?)?$/i;
const MD_BAK_ORIG_RE = /^(.+\.mdx?)\.(?:bak|orig)$/i;
const ROOT_SCRATCH_RE = /^(?:PLAN|TODO|SCRATCH)\.mdx?$/i;
const VALID_SHA_RE = /^(?:[0-9a-f]{7,64}|ABSENT)$/i;

const VENDOR_SIBLING_MANIFESTS = ['go.mod', 'composer.json', 'Gemfile'];
const TARGET_SIBLING_MANIFESTS = [
  'Cargo.toml',
  'pom.xml',
  'build.sbt',
  'build.gradle',
  'build.gradle.kts',
];

const UPPER_INLINE_LINK_RE = /(?<!!)\[[^\]]+\]\([^)]+\)|<https?:\/\/[^>]+>/i;
const UPPER_REF_LINK_RE = /(?<!!)\[([^\]]+)\]\[([^\]]*)\]/g;
const IMAGE_MD_RE = /!\[[^\]]*\]\([^)]*\)/g;
const FRAMEWORK_JS_RE =
  /\b(?:Next|Node|Nuxt|Vue|React|Angular|Svelte|Three|Chart|Express|Nest)\.js\b/gi;

const UPPER_TECH_PATTERNS = [
  ['inline code', /`[^`\n]+`/],
  ['file path', /(?<![A-Za-z0-9_./:-])(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z][A-Za-z0-9]*/],
  [
    'root config file',
    new RegExp(
      '\\bsources\\.lock\\b|\\b(?:package|tsconfig|plugin|hooks|mcp_config|Cargo|pyproject|go)' +
        '\\.(?:json|toml|mod|yaml|yml|lock)\\b',
    ),
  ],
  ['home path', /(?<![A-Za-z0-9_./:-])(?:\/[U]sers\/|~\/)[^\s"'`）)，、。；;：:<>]+/],
  ['PR ref', /\bPR\s*#\d+\b/],
  ['commit ref', /\b[A-Za-z0-9_./-]+@[0-9a-f]{7,40}(?![.A-Za-z0-9_-])/],
  ['machine identifier', /\b[A-Z][A-Z0-9]{1,}(?:_[A-Z0-9]{2,})+\b/],
  ['CLI flag', /(?<![A-Za-z0-9_-])--[a-z0-9][a-z0-9-]+\b/],
];

const HISTORY_HEADING_RE = new RegExp(
  '^#{2,6}\\s*(?:(?:\\d+(?:\\.\\d+)*|[一二三四五六七八九十]+)[.、．\\s]+)?' +
    '(?:(?:滚动|版本|迭代|历史|架构|项目|修订)?' +
    '(?:演进(?:台账|简账|记录|历史|日志)?|变更记录|变更日志|变更历史|更新日志|修订历史|修订记录)' +
    '|历史(?:回顾|演进|变更|版本)(?:$|[^\\p{Script=Han}])' +
    '|历史(?:$|\\s|[（(【\\[:：])' +
    '|(?:release\\s+|version\\s+|revision\\s+|change\\s*)?(?:changelog|change\\s*log|history)\\b)',
  'iu',
);

const CLEAN_REL_PATH_RE = new RegExp(
  '^(?:\\.\\/)?([A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\\/[A-Za-z0-9_.-]+)+' +
    '\\.(?:mjs|js|ts|tsx|py|sh|json|yaml|yml|md|go|rs))$',
);

const TEMPORAL_WORD_RE = /目前|近期|最近|刚上线|刚刚上线|现阶段/;
const DATE_ANCHOR_RE = /\b\d{4}-\d{2}-\d{2}\b|\d{4}\s*年\s*\d{1,2}\s*月/;
const QUOTED_SEG_RE = /「[^」\n]*」|『[^』\n]*』|“[^”\n]*”|"[^"\n]*"/g;
const HTML_BASELINE_RE = /<a\s+[^>]*id=["']baseline["'][^>]*>/gi;
const HTML_ANCHOR_RE = /<a\s+[^>]*id=["']([^"']+)["'][^>]*>/gi;

const HARD_CMD_RE =
  /^(?:node|npm|npx|pnpm|yarn|python3?|git|bash|sh|zsh|trash|docker|make|cargo|go|pytest|curl)\s+\S/;
const HARD_PATH_RE =
  /^(?:\.\/)?(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z][A-Za-z0-9]{0,7}$/;
const HARD_ROOT_FILE_RE = new RegExp(
  '^(?:SKILL|README|UPGRADE|UPSTREAM-BASELINE|AGENTS|CLAUDE|GEMINI)\\.md$' +
    '|^(?:package|tsconfig|pyproject|Cargo)\\.(?:json|toml)$',
);
const HARD_FLAG_RE = /^--[a-z][a-z0-9-]+$/;
const HARD_UPPER_RE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;

// ---- Path & Archive Matching Helpers ----

function fileKey(st) {
  return `${st.dev}:${st.ino}`;
}

function isMd(name) {
  return /\.mdx?$/i.test(name);
}

function sortEntries(arr) {
  return codePointSort(arr, (entry) => entry.name);
}

function normalizeTerms(terms) {
  const list = Array.isArray(terms) ? terms : terms ? [terms] : [];
  const seen = new Set();
  for (const item of list) {
    for (const piece of String(item).split(',')) {
      const trimmed = piece.trim();
      if (trimmed) {
        seen.add(trimmed);
      }
    }
  }
  return [...seen];
}

function normalizeArchiveSpecs(archiveDirs) {
  const extras = Array.isArray(archiveDirs) ? archiveDirs : [];
  const pieces = [DEFAULT_ARCHIVE_DIR];
  for (const item of extras) {
    if (typeof item === 'string') {
      pieces.push(...item.split(','));
    }
  }
  const seen = new Set();
  const specs = [];
  for (const piece of pieces) {
    const raw = toPosix(piece.trim()).replace(/^\.\/+/, '').replace(/^\/+|\/+$/g, '');
    const segs = raw
      .split('/')
      .filter((s) => s.length > 0 && s !== '.')
      .map((s) => s.toLowerCase());
    const key = segs.join('/');
    if (segs.length > 0 && !seen.has(key)) {
      seen.add(key);
      specs.push({ raw, segs });
    }
  }
  return specs;
}

function matchArchiveSegs(segsLower, specs) {
  for (const { raw, segs } of specs) {
    if (segs.length === 1) {
      if (segsLower.includes(segs[0])) {
        return raw;
      }
      continue;
    }
    for (let i = 0; i <= segsLower.length - segs.length; i++) {
      const matched = segs.every((seg, idx) => segsLower[i + idx] === seg);
      if (matched) {
        return raw;
      }
    }
  }
  return null;
}

function matchArchiveTarget(absTarget, docRoot, specs, isDir) {
  const nd = toPosix(path.resolve(docRoot)).replace(/\/+$/, '');
  const nt = toPosix(path.resolve(absTarget)).replace(/\/+$/, '');
  let rel = nt.startsWith(`${nd}/`) ? nt.slice(nd.length + 1) : '';
  if (!rel && nt !== nd) {
    const ds = nd.split('/').filter(Boolean);
    const ts = nt.split('/').filter(Boolean);
    let idx = 0;
    while (idx < ds.length && idx < ts.length && ds[idx] === ts[idx]) {
      idx++;
    }
    rel = ts.slice(idx).join('/');
  }
  const segs = rel
    .split('/')
    .filter(Boolean)
    .map((s) => s.toLowerCase());
  if (segs.length === 0) {
    return null;
  }
  return matchArchiveSegs(isDir ? segs : segs.slice(0, -1), specs);
}

// ---- Markdown Lexer: Fences, Inline Code, HTML Comments, Anchors & Links ----

function maskInlineCode(raw) {
  return raw.replace(/(`+)([\s\S]*?)\1/g, (full) => ' '.repeat(full.length));
}

function maskHtmlCommentsLine(str, inComment) {
  let out = '';
  let pos = 0;
  let active = inComment;
  while (pos < str.length) {
    if (active) {
      const endIdx = str.indexOf('-->', pos);
      if (endIdx === -1) {
        out += ' '.repeat(str.length - pos);
        return { text: out, inComment: true };
      }
      out += ' '.repeat(endIdx + 3 - pos);
      pos = endIdx + 3;
      active = false;
      continue;
    }
    const openIdx = str.indexOf('<!--', pos);
    if (openIdx === -1) {
      out += str.slice(pos);
      return { text: out, inComment: false };
    }
    out += str.slice(pos, openIdx);
    pos = openIdx;
    active = true;
  }
  return { text: out, inComment: active };
}

function maskRawCommentsPreservingCode(raw, inComment) {
  let out = '';
  let pos = 0;
  let active = inComment;
  while (pos < raw.length) {
    if (active) {
      const endIdx = raw.indexOf('-->', pos);
      if (endIdx === -1) {
        out += ' '.repeat(raw.length - pos);
        return { text: out, inComment: true };
      }
      out += ' '.repeat(endIdx + 3 - pos);
      pos = endIdx + 3;
      active = false;
      continue;
    }
    const tickIdx = raw.indexOf('`', pos);
    const openIdx = raw.indexOf('<!--', pos);
    if (tickIdx !== -1 && (openIdx === -1 || tickIdx < openIdx)) {
      const m = raw.slice(tickIdx).match(/^(`+)([\s\S]*?)\1/);
      if (m) {
        out += raw.slice(pos, tickIdx + m[0].length);
        pos = tickIdx + m[0].length;
        continue;
      }
      out += raw.slice(pos, tickIdx + 1);
      pos = tickIdx + 1;
      continue;
    }
    if (openIdx === -1) {
      out += raw.slice(pos);
      return { text: out, inComment: false };
    }
    out += raw.slice(pos, openIdx);
    pos = openIdx;
    active = true;
  }
  return { text: out, inComment: active };
}

function stripFencesAndInline(lines) {
  const out = [];
  let inFence = false;
  let fCh = '';
  let fLen = 0;
  let inTextComment = false;
  let inRawComment = false;
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const fence = matchFenceBoundary(raw, inFence, fCh, fLen);
    if (fence.matched) {
      inFence = fence.nextInFence;
      fCh = fence.nextChar;
      fLen = fence.nextLen;
      out.push({ lineNo: idx + 1, text: '', raw, rawNoComment: '', inCode: true });
      continue;
    }
    if (inFence) {
      out.push({ lineNo: idx + 1, text: '', raw, rawNoComment: '', inCode: true });
      continue;
    }
    const noCode = maskInlineCode(raw);
    const maskedText = maskHtmlCommentsLine(noCode, inTextComment);
    inTextComment = maskedText.inComment;
    const maskedRaw = maskRawCommentsPreservingCode(raw, inRawComment);
    inRawComment = maskedRaw.inComment;
    out.push({
      lineNo: idx + 1,
      text: maskedText.text,
      raw,
      rawNoComment: maskedRaw.text,
      inCode: false,
    });
  }
  return out;
}

function githubSlug(heading) {
  return heading
    .replace(/<[^>]+>/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/[ \t]/g, '-');
}

function collectAnchors(processed, fmEnd = 0) {
  const anchors = new Set();
  const counts = new Map();
  for (const { lineNo, raw, text, inCode } of processed) {
    if (inCode || lineNo <= fmEnd) {
      continue;
    }
    const h = raw.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
    if (h) {
      const base = githubSlug(h[1]);
      if (base) {
        const count = counts.get(base) || 0;
        anchors.add(count > 0 ? `${base}-${count}` : base);
        counts.set(base, count + 1);
      }
    }
    HTML_ANCHOR_RE.lastIndex = 0;
    let m;
    while ((m = HTML_ANCHOR_RE.exec(text)) !== null) {
      anchors.add(m[1]);
      anchors.add(m[1].toLowerCase());
    }
  }
  return anchors;
}

function findMatchingBracket(str, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function parseLinkTitleAndClose(str, idx) {
  let pos = idx;
  while (pos < str.length && (str[pos] === ' ' || str[pos] === '\t')) {
    pos++;
  }
  if (pos >= str.length) {
    return -1;
  }
  if (str[pos] === ')') {
    return pos;
  }
  const quote = str[pos];
  if (quote !== '"' && quote !== "'" && quote !== '(') {
    return -1;
  }
  const closeQuote = quote === '(' ? ')' : quote;
  pos++;
  while (pos < str.length && str[pos] !== closeQuote) {
    if (str[pos] === '\\') {
      pos++;
    }
    pos++;
  }
  if (pos >= str.length || str[pos] !== closeQuote) {
    return -1;
  }
  pos++;
  while (pos < str.length && (str[pos] === ' ' || str[pos] === '\t')) {
    pos++;
  }
  return str[pos] === ')' ? pos : -1;
}

function parseInlineDest(str, openParenIdx) {
  let pos = openParenIdx + 1;
  while (pos < str.length && (str[pos] === ' ' || str[pos] === '\t')) {
    pos++;
  }
  if (pos >= str.length || str[pos] === ')') {
    return null;
  }
  if (str[pos] === '<') {
    const endAngle = str.indexOf('>', pos + 1);
    if (endAngle === -1) {
      return null;
    }
    const closeParen = parseLinkTitleAndClose(str, endAngle + 1);
    if (closeParen === -1) {
      return null;
    }
    return { target: str.slice(pos + 1, endAngle), endIdx: closeParen };
  }
  let depth = 0;
  const start = pos;
  while (pos < str.length) {
    const ch = str[pos];
    if (ch === ' ' || ch === '\t' || ch === '\n') {
      break;
    }
    if (ch === '(') {
      depth++;
      if (depth > 1) {
        return null;
      }
    } else if (ch === ')') {
      if (depth === 0) {
        break;
      }
      depth--;
    }
    pos++;
  }
  if (depth !== 0 || pos === start) {
    return null;
  }
  const closeParen = parseLinkTitleAndClose(str, pos);
  if (closeParen === -1) {
    return null;
  }
  return { target: str.slice(start, pos), endIdx: closeParen };
}

function extractInlineLinksFromLine(text, lineNo, links) {
  let idx = 0;
  while (idx < text.length) {
    const open = text.indexOf('[', idx);
    if (open === -1) {
      break;
    }
    if (open > 0 && text[open - 1] === '!') {
      idx = open + 1;
      continue;
    }
    const close = findMatchingBracket(text, open);
    if (close === -1 || text[close + 1] !== '(') {
      idx = open + 1;
      continue;
    }
    const parsed = parseInlineDest(text, close + 1);
    if (!parsed) {
      idx = open + 1;
      continue;
    }
    const label = text.slice(open + 1, close);
    links.push({ lineNo, label, target: parsed.target, kind: 'inline' });
    idx = parsed.endIdx + 1;
  }
}

function extractLinks(processed, fmEnd = 0) {
  const links = [];
  for (const { lineNo, text, inCode } of processed) {
    if (inCode || lineNo <= fmEnd) {
      continue;
    }
    extractInlineLinksFromLine(text, lineNo, links);
    if (!/^\s*\[\^[^\]]+\]:/.test(text)) {
      const ref = text.match(/^\s*\[(?!\^)([^\]]+)\]:\s*(?:<([^>\n]+)>|(\S+))/);
      if (ref) {
        links.push({ lineNo, label: ref[1], target: ref[2] ?? ref[3], kind: 'refdef' });
      }
    }
  }
  return links;
}

function computeHistoryMask(processedLines, fmEnd) {
  const mask = new Array(processedLines.length).fill(false);
  let skipLevel = 0;
  for (let i = 0; i < processedLines.length; i++) {
    const item = processedLines[i];
    if (item.lineNo <= fmEnd) {
      continue;
    }
    if (!item.inCode) {
      const hm = item.raw.match(/^(#{1,6})\s+/);
      if (hm) {
        const lvl = hm[1].length;
        if (HISTORY_HEADING_RE.test(item.raw)) {
          if (!skipLevel || lvl <= skipLevel) {
            skipLevel = lvl;
          }
          mask[i] = true;
          continue;
        }
        if (skipLevel > 0 && lvl <= skipLevel) {
          skipLevel = 0;
        }
      }
    }
    if (skipLevel > 0) {
      mask[i] = true;
    }
  }
  return mask;
}

// ---- Unified Read-Only Workspace Scanner & Git Inspector ----

function resolveTargetDir(targetDir, globalRoots) {
  const absIn = path.resolve(targetDir);
  if (isProtectedRulePath(absIn, { globalRoots, includeGit: true })) {
    return {
      code: 'PROTECTED_RULE_TARGET',
      error: `Protected rule path cannot be scanned: ${targetDir}`,
      docRoot: absIn,
      excl: 1,
    };
  }
  let st;
  try {
    st = fs.statSync(absIn);
  } catch (err) {
    return {
      code: 'ENTRY_UNREADABLE',
      error: `Target directory is inaccessible: ${targetDir} (${err.code || err.message})`,
      docRoot: absIn,
      excl: 0,
    };
  }
  if (!st.isDirectory()) {
    return {
      code: 'ENTRY_NOT_DIRECTORY',
      error: `Target path is not a directory: ${targetDir}`,
      docRoot: absIn,
      excl: 0,
    };
  }
  const docRoot = resolveDeepPath(absIn);
  if (isProtectedRulePath(docRoot, { globalRoots, includeGit: true })) {
    return {
      code: 'PROTECTED_RULE_TARGET',
      error: `Protected rule path cannot be scanned: ${targetDir}`,
      docRoot,
      excl: 1,
    };
  }
  return { docRoot };
}

function countArchiveMd(dirAbs, docRoot, globalRoots, stats, visited = new Set()) {
  let entries;
  try {
    entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of sortEntries(entries)) {
    if (ent.name === '.DS_Store' || ent.isSymbolicLink()) {
      continue;
    }
    const full = path.join(dirAbs, ent.name);
    if (isProtectedRulePath(full, { baseDir: docRoot, globalRoots })) {
      continue;
    }
    let lst;
    try {
      lst = fs.lstatSync(full);
    } catch {
      continue;
    }
    if (lst.isSymbolicLink()) {
      continue;
    }
    if (lst.isDirectory()) {
      const dk = fileKey(lst);
      if (!IGNORED_DIRS.has(ent.name) && !visited.has(dk)) {
        visited.add(dk);
        countArchiveMd(full, docRoot, globalRoots, stats, visited);
      }
      continue;
    }
    if (lst.isFile() && isMd(ent.name)) {
      const fk = fileKey(lst);
      if (!stats.seenArchiveFiles.has(fk)) {
        stats.seenArchiveFiles.add(fk);
        stats.archiveFileCount++;
      }
    }
  }
}

function buildArchiveScopeResult(docRoot, scanRoot, normScope, scope, archiveSpecs, globalRoots) {
  const aStats = { archiveFileCount: 0, seenArchiveFiles: new Set() };
  countArchiveMd(scanRoot, docRoot, globalRoots, aStats, new Set());
  return {
    entryError: null,
    docRoot,
    scanRoot,
    scope: normScope || scope,
    archiveSpecs,
    globalRoots,
    archiveDirs: [normScope || scope],
    coverage: 'partial',
    coverageGaps: ['scoped_subset', 'archive_scope_pruned'],
    excludedRuleCount: 0,
    archiveFileCount: aStats.archiveFileCount,
    unreadableDirs: 0,
    parsedDocs: [],
    unreadableFiles: [],
    extraStaleCopies: [],
  };
}

function resolveScanScope(docRoot, scope, archiveSpecs, globalRoots, fail) {
  if (!scope) {
    return { scanRoot: docRoot, normScope: '', archiveResult: null };
  }
  if (path.isAbsolute(scope)) {
    return { error: fail('INVALID_SCOPE', `--scope must be relative: ${scope}`) };
  }
  const cand = path.resolve(docRoot, scope);
  if (isProtectedRulePath(cand, { baseDir: docRoot, globalRoots })) {
    return {
      error: fail('PROTECTED_RULE_TARGET', `Protected rule path cannot be scanned via --scope: ${scope}`, docRoot, 1),
    };
  }
  let sStat;
  try {
    sStat = fs.statSync(cand);
  } catch {
    return { error: fail('INVALID_SCOPE', `--scope does not exist: ${scope}`) };
  }
  if (!sStat.isDirectory()) {
    return { error: fail('INVALID_SCOPE', `--scope is not a directory: ${scope}`) };
  }
  const scanRoot = resolveDeepPath(cand);
  if (isProtectedRulePath(scanRoot, { baseDir: docRoot, globalRoots })) {
    return {
      error: fail('PROTECTED_RULE_TARGET', `Protected rule path cannot be scanned via --scope: ${scope}`, docRoot, 1),
    };
  }
  if (!isContainedInRoot(scanRoot, docRoot)) {
    return { error: fail('INVALID_SCOPE', `--scope escapes targetDir: ${scope}`) };
  }
  const normScope = toPosix(path.relative(docRoot, scanRoot)) || '';
  const inArchive =
    matchArchiveTarget(cand, docRoot, archiveSpecs, true) ||
    matchArchiveTarget(scanRoot, docRoot, archiveSpecs, true);
  if (!inArchive) {
    return { scanRoot, normScope, archiveResult: null };
  }
  return {
    scanRoot,
    normScope,
    archiveResult: buildArchiveScopeResult(docRoot, scanRoot, normScope, scope, archiveSpecs, globalRoots),
  };
}

function hasAnySiblingFile(parentDirAbs, names) {
  for (const name of names) {
    try {
      if (fs.statSync(path.join(parentDirAbs, name)).isFile()) {
        return true;
      }
    } catch {
      // Absent or unreadable
    }
  }
  return false;
}

function isManifestGatedDir(parentDirAbs, dirName, cache) {
  const low = String(dirName ?? '').toLowerCase();
  if (low !== 'vendor' && low !== 'target') {
    return false;
  }
  const absParent = path.resolve(parentDirAbs);
  let entry = cache?.get(absParent);
  if (!entry) {
    entry = {};
    if (cache) {
      cache.set(absParent, entry);
    }
  }
  if (entry[low] === undefined) {
    const manifests = low === 'vendor' ? VENDOR_SIBLING_MANIFESTS : TARGET_SIBLING_MANIFESTS;
    entry[low] = hasAnySiblingFile(absParent, manifests);
  }
  return entry[low];
}

function hasIgnoredRealSegment(realFull, docRoot, manifestCache = new Map()) {
  if (IGNORED_DIRS.has(path.basename(realFull))) {
    return true;
  }
  const relReal = toPosix(path.relative(docRoot, realFull));
  if (!relReal || relReal.startsWith('..')) {
    return false;
  }
  const segs = relReal.split('/').filter(Boolean);
  if (segs.some((seg) => IGNORED_DIRS.has(seg)) || isTestFixtureDirSegments(segs)) {
    return true;
  }
  let prefixParentAbs = docRoot;
  for (const seg of segs) {
    if (isManifestGatedDir(prefixParentAbs, seg, manifestCache)) {
      return true;
    }
    prefixParentAbs = path.join(prefixParentAbs, seg);
  }
  return false;
}

function walkScanDir(dir, ctx) {
  if (ctx.stats.hasMoreBeyondCap) {
    return;
  }
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    ctx.stats.unreadableDirs++;
    return;
  }
  for (const ent of sortEntries(entries)) {
    if (ctx.stats.hasMoreBeyondCap) {
      return;
    }
    if (ent.name === '.DS_Store' || (ent.isDirectory() && IGNORED_DIRS.has(ent.name))) {
      continue;
    }
    const full = path.join(dir, ent.name);
    const rel = toPosix(path.relative(ctx.docRoot, full));
    if (isProtectedRulePath(full, { baseDir: ctx.docRoot, globalRoots: ctx.globalRoots })) {
      ctx.stats.excludedRuleCount++;
      continue;
    }
    const relSegs = rel.split('/').filter(Boolean).map((s) => s.toLowerCase());
    if (
      ent.isDirectory() &&
      (isTestFixtureDirSegments(relSegs) || isManifestGatedDir(dir, ent.name, ctx.manifestDirCache))
    ) {
      continue;
    }
    const relArch = matchArchiveSegs(relSegs, ctx.archiveSpecs);
    if (ent.isDirectory() && relArch) {
      ctx.archiveDirPaths.push(rel);
      countArchiveMd(full, ctx.docRoot, ctx.globalRoots, ctx.stats, new Set());
      continue;
    }
    handleWalkEntry(ent, dir, full, rel, relSegs, relArch, ctx);
  }
}

function handleBrokenMdSymlink(full, rel, relArch, err, ctx) {
  const realFull = resolveDeepPath(full);
  if (isProtectedRulePath(realFull, { baseDir: ctx.docRoot, globalRoots: ctx.globalRoots })) {
    ctx.stats.excludedRuleCount++;
    return;
  }
  if (!isContainedInRoot(full, ctx.docRoot)) {
    return;
  }
  if (!isMd(path.basename(realFull))) {
    return;
  }
  if (hasIgnoredRealSegment(realFull, ctx.docRoot, ctx.manifestDirCache)) {
    return;
  }
  if (relArch || matchArchiveTarget(realFull, ctx.docRoot, ctx.archiveSpecs, false)) {
    return;
  }
  ctx.unreadableFiles.push({ path: rel, error: `BROKEN_SYMLINK (${err.code || 'ENOENT'})` });
}

function handleWalkEntry(ent, dir, full, rel, relSegs, relArch, ctx) {
  const isMdBakOrig = MD_BAK_ORIG_RE.test(ent.name);
  let st;
  try {
    st = fs.statSync(full);
  } catch (err) {
    if (ent.isSymbolicLink() && isMd(ent.name)) {
      handleBrokenMdSymlink(full, rel, relArch, err, ctx);
    }
    return;
  }
  const realFull = resolveDeepPath(full);
  if (!isContainedInRoot(full, ctx.docRoot)) {
    return;
  }
  if (IGNORED_DIRS.has(ent.name) || hasIgnoredRealSegment(realFull, ctx.docRoot, ctx.manifestDirCache)) {
    return;
  }
  if (st.isDirectory()) {
    if (isTestFixtureDirSegments(relSegs) || isManifestGatedDir(dir, ent.name, ctx.manifestDirCache)) {
      return;
    }
    const realArch = matchArchiveTarget(realFull, ctx.docRoot, ctx.archiveSpecs, true);
    if (relArch || realArch) {
      if (relArch) {
        ctx.archiveDirPaths.push(rel);
      }
      countArchiveMd(realFull, ctx.docRoot, ctx.globalRoots, ctx.stats, new Set());
      return;
    }
    const dk = fileKey(st);
    if (!ctx.visitedDirs.has(dk)) {
      ctx.visitedDirs.add(dk);
      walkScanDir(full, ctx);
    }
    return;
  }
  if (isMdBakOrig) {
    if (st.isFile() && !relArch && !matchArchiveTarget(realFull, ctx.docRoot, ctx.archiveSpecs, false)) {
      const fk = fileKey(st);
      if (!ctx.seenBackupFiles.has(fk)) {
        ctx.seenBackupFiles.add(fk);
        ctx.extraStaleCopies.push(rel);
      }
    }
    return;
  }
  if (!st.isFile() || !isMd(ent.name)) {
    return;
  }
  if (ent.isSymbolicLink() && !isMd(path.basename(realFull))) {
    return;
  }
  const fk = fileKey(st);
  if (matchArchiveTarget(realFull, ctx.docRoot, ctx.archiveSpecs, false)) {
    if (!ctx.stats.seenArchiveFiles.has(fk)) {
      ctx.stats.seenArchiveFiles.add(fk);
      ctx.stats.archiveFileCount++;
    }
    return;
  }
  if (ctx.seenFiles.has(fk)) {
    return;
  }
  ctx.seenFiles.add(fk);
  if (ctx.activeFiles.length >= ctx.maxScan) {
    ctx.stats.hasMoreBeyondCap = true;
    return;
  }
  ctx.activeFiles.push({ absPath: full, relPath: rel, identityKey: fk });
}

function parseActiveDoc(item) {
  const buf = fs.readFileSync(item.absPath);
  const sha256 = sha256Hex(buf);
  const content = decodeUtf8(buf);
  const rawLines = content.split(/\r?\n/);
  const processedLines = stripFencesAndInline(rawLines);
  const cls = classifyDocument(item.absPath, content);
  let baselineCount = 0;
  for (const line of processedLines) {
    if (line.inCode || line.lineNo <= cls.frontmatterEndLine) {
      continue;
    }
    const matches = line.text.match(HTML_BASELINE_RE);
    if (matches) {
      baselineCount += matches.length;
    }
  }
  return {
    ...cls,
    absPath: item.absPath,
    identityKey: item.identityKey,
    path: item.relPath,
    sha256_12: sha256.slice(0, 12),
    sha256,
    has_baseline: baselineCount > 0,
    baseline_count: baselineCount,
    rawLines,
    processedLines,
  };
}

function scanWorkspace({ targetDir = '.', scope = '', archiveDirs = [], maxScan = DEFAULT_MAX_SCAN }) {
  const globalRoots = getGlobalRuleRoots();
  const archiveSpecs = normalizeArchiveSpecs(archiveDirs);
  const res = resolveTargetDir(targetDir, globalRoots);
  const fail = (code, msg, root = res.docRoot, excl = 0) => ({
    entryError: msg,
    entryErrorCode: code,
    docRoot: root,
    scanRoot: root,
    scope: scope || null,
    excludedRuleCount: excl,
  });
  if (res.error) {
    return fail(res.code, res.error, res.docRoot, res.excl);
  }
  const { docRoot } = res;
  const scoped = resolveScanScope(docRoot, scope, archiveSpecs, globalRoots, fail);
  if (scoped.error) {
    return scoped.error;
  }
  if (scoped.archiveResult) {
    return scoped.archiveResult;
  }
  const { scanRoot, normScope } = scoped;
  try {
    fs.readdirSync(scanRoot);
  } catch (err) {
    return fail('ENTRY_UNREADABLE', `Scan root is unreadable: ${scanRoot} (${err.code || err.message})`);
  }
  const ctx = {
    docRoot,
    globalRoots,
    archiveSpecs,
    maxScan,
    manifestDirCache: new Map(),
    visitedDirs: new Set(),
    seenFiles: new Set(),
    seenBackupFiles: new Set(),
    activeFiles: [],
    extraStaleCopies: [],
    unreadableFiles: [],
    archiveDirPaths: [],
    stats: {
      excludedRuleCount: 0,
      archiveFileCount: 0,
      unreadableDirs: 0,
      hasMoreBeyondCap: false,
      seenArchiveFiles: new Set(),
    },
  };
  try {
    ctx.visitedDirs.add(fileKey(fs.statSync(scanRoot)));
  } catch {
    // Ignore stat error on scanRoot
  }
  walkScanDir(scanRoot, ctx);
  return finalizeScan(ctx, docRoot, scanRoot, normScope);
}

function finalizeScan(ctx, docRoot, scanRoot, normScope) {
  const parsedDocs = [];
  const unreadableFiles = [...ctx.unreadableFiles];
  for (const item of ctx.activeFiles) {
    try {
      parsedDocs.push(parseActiveDoc(item));
    } catch (err) {
      unreadableFiles.push({ path: item.relPath, error: err.code || err.message });
    }
  }
  const sortedUnreadable = codePointSort(unreadableFiles, (item) => item.path);
  const coverageGaps = [];
  if (ctx.stats.hasMoreBeyondCap) {
    coverageGaps.push('truncated_at_scan_cap');
  }
  if (ctx.stats.unreadableDirs > 0) {
    coverageGaps.push('unreadable_dirs');
  }
  if (sortedUnreadable.length > 0) {
    coverageGaps.push('unreadable_files');
  }
  if (normScope) {
    coverageGaps.push('scoped_subset');
  }
  return {
    entryError: null,
    docRoot,
    scanRoot,
    scope: normScope || null,
    globalRoots: ctx.globalRoots,
    archiveSpecs: ctx.archiveSpecs,
    archiveDirs: codePointSort(ctx.archiveDirPaths),
    coverage: coverageGaps.length > 0 ? 'partial' : 'complete',
    coverageGaps,
    excludedRuleCount: ctx.stats.excludedRuleCount,
    archiveFileCount: ctx.stats.archiveFileCount,
    unreadableDirs: ctx.stats.unreadableDirs,
    unreadableFiles: sortedUnreadable,
    extraStaleCopies: codePointSort(ctx.extraStaleCopies),
    parsedDocs,
  };
}

function serializeDoc(doc) {
  return {
    path: doc.path,
    role: doc.role,
    role_source: doc.role_source,
    sha256_12: doc.sha256_12,
    has_baseline: doc.has_baseline,
    baseline_count: doc.baseline_count,
    title: doc.title,
    identity_status: doc.identity_status,
    reason: doc.reason,
  };
}

function filterDsStoreLines(raw) {
  const lines = raw.split(/\r?\n/);
  return lines.filter((line) => line && !/(?:^|[\/\s])\.DS_Store$/.test(line.trim()));
}

function inspectGitRepo(repoDir, mode) {
  const top = runGitReadOnly(repoDir, ['rev-parse', '--show-toplevel']);
  if (!top.ok) {
    return null;
  }
  const br = runGitReadOnly(repoDir, ['branch', '--show-current']);
  const hd = runGitReadOnly(repoDir, ['rev-parse', '--verify', '-q', 'HEAD']);
  const headSha = hd.ok && hd.stdout ? hd.stdout : 'unborn';
  const wt = runGitReadOnly(repoDir, ['worktree', 'list', '--porcelain']);
  const st = runGitReadOnly(repoDir, ['-c', 'core.quotepath=false', 'status', '--porcelain=v1']);
  const dirty = st.ok ? filterDsStoreLines(st.raw) : [];
  let src = 'unborn_clean';
  let files = [];
  let total = 0;
  if (dirty.length > 0) {
    src = 'working_tree';
    total = dirty.length;
    files = dirty.slice(0, MAX_CHANGED_DISPLAY);
  } else if (headSha !== 'unborn') {
    const df = runGitReadOnly(repoDir, [
      '-c',
      'core.quotepath=false',
      'diff-tree',
      '--no-commit-id',
      '--name-status',
      '-r',
      '--root',
      'HEAD',
    ]);
    const committed = df.ok ? filterDsStoreLines(df.raw) : [];
    src = committed.length > 0 ? 'head_commit' : 'clean_empty';
    total = committed.length;
    files = committed.slice(0, MAX_CHANGED_DISPLAY);
  }
  const worktrees = wt.ok ? wt.raw.split(/\r?\n/).filter((l) => l.startsWith('worktree ')).length : 0;
  return {
    mode,
    path: repoDir,
    git_root: top.stdout,
    branch: br.ok && br.stdout ? br.stdout : 'detached',
    head_sha: headSha,
    status_entries: dirty.length,
    worktrees,
    changes_source: src,
    total_changes: total,
    changed_files: files,
  };
}

function resolveCodeRepo(docRoot, codeRepo, globalRoots) {
  if (codeRepo) {
    const res = resolveTargetDir(codeRepo, globalRoots);
    if (res.error) {
      return {
        code: res.code,
        error: res.error.replace(/Target (?:directory|path)/, '--code-repo'),
      };
    }
    return {
      root: res.docRoot,
      git: inspectGitRepo(res.docRoot, 'external_code_repo') || null,
    };
  }
  const same = inspectGitRepo(docRoot, 'same_repo_git');
  return {
    root: same ? resolveDeepPath(same.git_root) : null,
    git: same || null,
  };
}

// ---- Subcommand 1: runInventory ----

function buildBaseInventory(scan) {
  const errCode = scan.entryErrorCode ? scan.entryErrorCode.toLowerCase() : null;
  return {
    tool_version: TOOL_VERSION,
    command: 'inventory',
    target_dir: scan.docRoot,
    scan_root: scan.scanRoot,
    scope: scan.scope,
    coverage: scan.coverage ?? 'partial',
    coverage_gaps: scan.coverageGaps ?? (errCode ? [errCode] : []),
    excluded_rule_count: scan.excludedRuleCount ?? 0,
    archive_file_count: scan.archiveFileCount ?? 0,
    scanned_doc_count: 0,
    displayed_doc_count: 0,
    display_truncated: false,
    unreadable_dirs: scan.unreadableDirs ?? (scan.entryErrorCode === 'ENTRY_UNREADABLE' ? 1 : 0),
    unreadable_files: scan.unreadableFiles ?? [],
    docs: [],
    handoffs: [],
    unconfirmed_identity_files: [],
    stale_copy_candidates: [],
    tree_summary: null,
    code_repo: null,
  };
}

function summarizeTree(docs, archiveDirs) {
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
    if (d.role in counts) {
      counts[d.role]++;
    }
    baselineTotal += d.baseline_count;
  }
  return {
    doc_topology: counts.trunk + counts.branch + counts.ledger > 0 ? 'map_tree' : 'standalone_docs',
    trunk_count: counts.trunk,
    branch_count: counts.branch,
    ledger_count: counts.ledger,
    single_count: counts.single,
    live_handoff_count: counts.live_handoff,
    untagged_doc_count: counts.untagged_doc,
    identity_unconfirmed_count: counts.identity_unconfirmed,
    baseline_total_count: baselineTotal,
    archive_dirs: archiveDirs,
  };
}

export function runInventory(options = {}) {
  const {
    targetDir = '.',
    scope = '',
    archiveDirs = [],
    codeRepo = '',
    maxDisplay = DEFAULT_MAX_DISPLAY,
    maxScan = DEFAULT_MAX_SCAN,
  } = options;
  const scan = scanWorkspace({ targetDir, scope, archiveDirs, maxScan });
  const baseRes = buildBaseInventory(scan);
  if (scan.entryError) {
    return { ok: false, exitCode: 1, error: scan.entryError, result: { ...baseRes, error: scan.entryError } };
  }
  const cr = resolveCodeRepo(scan.docRoot, codeRepo, scan.globalRoots);
  if (cr.error) {
    return { ok: false, exitCode: 1, error: cr.error, result: { ...baseRes, error: cr.error } };
  }
  const docs = scan.parsedDocs.map(serializeDoc);
  const parsedStaleCopies = scan.parsedDocs
    .filter(
      (d) =>
        !d.hasHeader &&
        (STALE_COPY_RE.test(path.basename(d.path)) ||
          (!d.path.includes('/') && ROOT_SCRATCH_RE.test(path.basename(d.path)))),
    )
    .map((d) => d.path);
  const staleCopies = codePointSort([
    ...new Set([...parsedStaleCopies, ...(scan.extraStaleCopies || [])]),
  ]);
  return {
    ok: true,
    exitCode: 0,
    result: {
      ...baseRes,
      scanned_doc_count: docs.length,
      displayed_doc_count: Math.min(docs.length, maxDisplay),
      display_truncated: docs.length > maxDisplay,
      docs,
      handoffs: docs.filter((d) => d.role === 'live_handoff').map((d) => d.path),
      unconfirmed_identity_files: docs.filter((d) => d.role === 'identity_unconfirmed').map((d) => d.path),
      stale_copy_candidates: staleCopies,
      code_repo: cr.git,
      tree_summary: summarizeTree(docs, scan.archiveDirs),
    },
  };
}

// ---- Subcommand 0: runSense (100% Read-Only Scene Sensing) ----

function scanScratchInFlight(docRoot, globalRoots) {
  const scratchDir = path.join(docRoot, '.scratch');
  const locks = [];
  const proposals = [];
  if (isProtectedRulePath(scratchDir, { baseDir: docRoot, globalRoots })) {
    return { locks, proposals };
  }
  let entries;
  try {
    entries = fs.readdirSync(scratchDir, { withFileTypes: true });
  } catch {
    return { locks, proposals };
  }
  for (const ent of sortEntries(entries)) {
    if (ent.isSymbolicLink() || !ent.isFile()) {
      continue;
    }
    const full = path.join(scratchDir, ent.name);
    if (!isContainedInRoot(full, docRoot)) {
      continue;
    }
    const rel = `.scratch/${ent.name}`;
    if (ent.name.endsWith('.lock.json')) {
      locks.push(rel);
    } else if (/^P-.*\.md$/i.test(ent.name)) {
      proposals.push(rel);
    }
  }
  return { locks: codePointSort(locks), proposals: codePointSort(proposals) };
}

function buildSenseSummary(mode, invRes, locks, proposals) {
  const gitCount = invRes.code_repo ? invRes.code_repo.status_entries : 0;
  const inFlight = locks.length + proposals.length;
  const line1 =
    `现场盘点：活跃文档 ${invRes.scanned_doc_count} 篇、活交接 ${invRes.handoffs.length} 篇、` +
    `未提交改动 ${gitCount} 项、冗余副本候选 ${invRes.stale_copy_candidates.length} 项、在途锁或提案 ${inFlight} 份。`;
  if (mode === 'resume_lock') {
    const first = locks[0] || proposals[0];
    return [
      line1,
      `推荐模式：resume_lock（检测到未收尾的在途任务文件 ${first}）。`,
      '下一步：请确认是继续执行该在途任务、跳过部分条目，还是放弃后重新盘点。',
    ];
  }
  if (mode === 'post_task_distill') {
    return [
      line1,
      '推荐模式：post_task_distill（检测到活交接或未提交改动，适合做任务后蒸馏与核销）。',
      '下一步：提取当轮关键定论并冻结修改计划，确认后再落盘母本与交接。',
    ];
  }
  return [
    line1,
    '推荐模式：cold_audit（当前无在途提案与活跃交接，适合全量冷审计对齐现状）。',
    '下一步：运行体检排查断链、过期路径与失时效表述，再按需生成精简修改计划。',
  ];
}

function buildSenseFail(targetDir, error, errorCode = null) {
  return {
    ok: false,
    exitCode: 1,
    error,
    result: {
      tool_version: TOOL_VERSION,
      command: 'sense',
      target_dir: targetDir,
      ...(errorCode ? { error_code: errorCode } : {}),
      error,
    },
  };
}

export function runSense(options = {}) {
  const { targetDir = '.', codeRepo = '' } = options;
  const globalRoots = getGlobalRuleRoots();
  const tRes = resolveTargetDir(targetDir, globalRoots);
  if (tRes.error) {
    return buildSenseFail(tRes.docRoot, tRes.error, tRes.code);
  }
  const inv = runInventory({ targetDir: tRes.docRoot, codeRepo });
  if (!inv.ok) {
    return buildSenseFail(tRes.docRoot, inv.error);
  }
  const { locks, proposals } = scanScratchInFlight(tRes.docRoot, globalRoots);
  const invRes = inv.result;
  const hasDirtyGit = Boolean(invRes.code_repo && invRes.code_repo.status_entries > 0);
  let mode = 'cold_audit';
  if (locks.length > 0 || proposals.length > 0) {
    mode = 'resume_lock';
  } else if (invRes.handoffs.length > 0 || hasDirtyGit) {
    mode = 'post_task_distill';
  }
  return {
    ok: true,
    exitCode: 0,
    result: {
      tool_version: TOOL_VERSION,
      command: 'sense',
      target_dir: tRes.docRoot,
      recommended_mode: mode,
      in_flight_locks: locks,
      in_flight_proposals: proposals,
      handoffs: invRes.handoffs,
      stale_copy_candidates: invRes.stale_copy_candidates,
      unconfirmed_identity_files: invRes.unconfirmed_identity_files,
      code_repo: invRes.code_repo,
      scanned_doc_count: invRes.scanned_doc_count,
      tree_summary: invRes.tree_summary,
      summary_lines: buildSenseSummary(mode, invRes, locks, proposals),
    },
  };
}

// ---- Subcommand 2: runCheck (Exact 30 Diagnostic Codes) ----

function makeCheckEnvelope(scan, exitCode, fields) {
  return {
    ok: exitCode === 0,
    exitCode,
    result: {
      tool_version: TOOL_VERSION,
      command: 'check',
      target_dir: scan.docRoot,
      scan_root: scan.scanRoot,
      scope: scan.scope,
      coverage: 'partial',
      coverage_gaps: [],
      verdict: 'blocked',
      excluded_rule_count: scan.excludedRuleCount ?? 0,
      archive_file_count: 0,
      scanned_doc_count: 0,
      unreadable_dirs: 0,
      identity_unconfirmed_count: 0,
      unconfirmed_identity_files: [],
      handoff_files: [],
      errors: [],
      warnings: [],
      baseline_summary: {
        doc_topology: 'standalone_docs',
        total_occurrences: 0,
        tree_occurrences: 0,
        holders: [],
      },
      docs: [],
      ...fields,
    },
  };
}

function createCheckContext(scan, codeRepoRoot, retiredTerms) {
  const errors = [];
  const warnings = [];
  const anchorCache = new Map();
  const topDirCache = new Map();
  const scriptCorpusCache = new Map();
  const pkgScripts = loadPackageScripts(docOrCodeRoots(scan.docRoot, codeRepoRoot), scan.globalRoots);
  return {
    scan,
    codeRepoRoot,
    retiredMatchers: buildRetiredMatchers(retiredTerms),
    errors,
    warnings,
    err: (code, file, line, message) => errors.push({ code, file, line, message }),
    warn: (code, file, line, message) => warnings.push({ code, file, line, message }),
    relFromRoot: (p) => toPosix(path.relative(scan.docRoot, p)) || '.',
    anchorCache,
    handoffKeys: new Set(),
    unconfirmedKeys: new Set(),
    topDirCache,
    scriptCorpusCache,
    pkgScripts,
  };
}

function docOrCodeRoots(docRoot, codeRepoRoot) {
  const list = [];
  if (codeRepoRoot) {
    list.push(codeRepoRoot);
  }
  if (docRoot && !list.includes(docRoot)) {
    list.push(docRoot);
  }
  return list;
}

function loadPackageScripts(roots, globalRoots) {
  for (const root of roots) {
    const pkgPath = path.join(root, 'package.json');
    if (isProtectedRulePath(pkgPath, { baseDir: root, globalRoots })) {
      continue;
    }
    try {
      const raw = decodeUtf8(fs.readFileSync(pkgPath));
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const scripts = parsed.scripts && typeof parsed.scripts === 'object' ? parsed.scripts : {};
        return { found: true, scripts };
      }
    } catch {
      // Missing or invalid package.json
    }
  }
  return { found: false, scripts: {} };
}

function buildRetiredMatchers(terms) {
  return terms.map((term) => {
    if (/^[A-Za-z0-9_-]+$/.test(term)) {
      const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?<![A-Za-z0-9_-])${esc}(?![A-Za-z0-9_-])`);
      return { term, test: (line) => re.test(line) };
    }
    return { term, test: (line) => line.includes(term) };
  });
}

function getFileAnchors(ctx, absPath, st) {
  const k = fileKey(st);
  if (ctx.anchorCache.has(k)) {
    return ctx.anchorCache.get(k);
  }
  try {
    const raw = decodeUtf8(fs.readFileSync(absPath)).split(/\r?\n/);
    const set = collectAnchors(stripFencesAndInline(raw), findFrontmatterEnd(raw));
    const entry = { ok: true, anchors: set };
    ctx.anchorCache.set(k, entry);
    return entry;
  } catch (err) {
    const entry = { ok: false, errorCode: err.code || err.message };
    ctx.anchorCache.set(k, entry);
    return entry;
  }
}

function hasTopDirInRoots(ctx, dir) {
  if (ctx.topDirCache.has(dir)) {
    return ctx.topDirCache.get(dir);
  }
  let found = false;
  for (const root of [ctx.scan.docRoot, ctx.codeRepoRoot]) {
    if (!root) {
      continue;
    }
    try {
      if (fs.statSync(path.join(root, dir)).isDirectory()) {
        found = true;
        break;
      }
    } catch {
      // Absent
    }
  }
  ctx.topDirCache.set(dir, found);
  return found;
}

function checkSingleLink(ctx, doc, lk) {
  const rawTgt = lk.target.replace(/^<|>$/g, '');
  if (/^(?:https?:|mailto:|tel:|data:|javascript:|file:)/i.test(rawTgt)) {
    return;
  }
  if (rawTgt.startsWith('`') || rawTgt.includes('${')) {
    return;
  }
  const hi = rawTgt.indexOf('#');
  const pathPart = hi >= 0 ? rawTgt.slice(0, hi) : rawTgt;
  const frag = hi >= 0 ? rawTgt.slice(hi + 1) : '';
  const resolved = resolveLinkTarget(ctx, doc, lk, rawTgt, pathPart, frag);
  if (!resolved) {
    return;
  }
  verifyLinkAnchorAndRole(ctx, doc, lk, rawTgt, pathPart, frag, resolved);
}

function reportMissingLinkTarget(ctx, doc, lk, rawTgt, lexAbs, isProt, sErr) {
  const denied = sErr && (sErr.code === 'EACCES' || sErr.code === 'EPERM');
  if (isProt && denied) {
    ctx.warn(
      'PROTECTED_RULE_UNSTATTABLE',
      doc.path,
      lk.lineNo,
      `Protected rule target ${ctx.relFromRoot(lexAbs)} cannot be stat'd (${sErr.code})`,
    );
    return;
  }
  if (!isProt && denied) {
    ctx.err('UNREADABLE_FILE', doc.path, lk.lineNo, `Link target is unreadable (${sErr.code}): ${rawTgt}`);
    return;
  }
  ctx.err('BROKEN_LINK', doc.path, lk.lineNo, `Broken relative link target: ${rawTgt}`);
}

function resolveLexLinkPath(doc, pathPart, docRoot) {
  let dec = pathPart;
  try {
    dec = decodeURIComponent(pathPart);
  } catch {
    // Use raw pathPart
  }
  const lexAbs = pathPart.startsWith('/')
    ? path.resolve(docRoot, `.${dec}`)
    : path.resolve(path.dirname(doc.absPath), dec);
  return { dec, lexAbs };
}

function resolveLinkTarget(ctx, doc, lk, rawTgt, pathPart, frag) {
  if (!pathPart) {
    try {
      return { realAbs: doc.absPath, st: fs.statSync(doc.absPath) };
    } catch {
      return null;
    }
  }
  const { dec, lexAbs } = resolveLexLinkPath(doc, pathPart, ctx.scan.docRoot);
  let st = null;
  let sErr = null;
  const realAbs = resolveDeepPath(lexAbs);
  try {
    st = fs.statSync(lexAbs);
  } catch (err) {
    sErr = err;
  }
  const isDir = Boolean(st?.isDirectory()) || dec.endsWith('/');
  const arch =
    matchArchiveTarget(lexAbs, ctx.scan.docRoot, ctx.scan.archiveSpecs, isDir) ||
    matchArchiveTarget(realAbs, ctx.scan.docRoot, ctx.scan.archiveSpecs, isDir);
  if (arch) {
    ctx.err(
      'PROCESS_ARCHIVE_LINK',
      doc.path,
      lk.lineNo,
      `Business document must not link into archive directory "${arch}": ${rawTgt}`,
    );
  }
  const guardOpts = { baseDir: ctx.scan.docRoot, globalRoots: ctx.scan.globalRoots };
  const isProt = isProtectedRulePath(lexAbs, guardOpts) || isProtectedRulePath(realAbs, guardOpts);
  if (!st) {
    reportMissingLinkTarget(ctx, doc, lk, rawTgt, lexAbs, isProt, sErr);
    return null;
  }
  if (isProt) {
    if (frag) {
      ctx.warn(
        'ANCHOR_UNVERIFIED_PROTECTED_RULE',
        doc.path,
        lk.lineNo,
        `Anchor #${frag} in protected rule target ${ctx.relFromRoot(lexAbs)} skipped (zero-read boundary)`,
      );
    }
    return null;
  }
  return arch ? null : { realAbs, st };
}

function verifyLinkAnchorAndRole(ctx, doc, lk, rawTgt, pathPart, frag, { realAbs, st }) {
  if (frag && st.isFile()) {
    let df = frag;
    try {
      df = decodeURIComponent(frag);
    } catch {
      // Use raw fragment
    }
    const anchorRes = getFileAnchors(ctx, realAbs, st);
    if (!anchorRes.ok) {
      ctx.err(
        'UNREADABLE_FILE',
        doc.path,
        lk.lineNo,
        `Unable to read link target ${ctx.relFromRoot(realAbs)} (${anchorRes.errorCode})`,
      );
    } else if (!anchorRes.anchors.has(df) && !anchorRes.anchors.has(df.toLowerCase())) {
      ctx.err('BROKEN_ANCHOR', doc.path, lk.lineNo, `Missing anchor #${df} in ${ctx.relFromRoot(realAbs)}`);
    }
  }
  const isLongTerm =
    doc.role === 'trunk' || doc.role === 'branch' || doc.role === 'ledger' || doc.role === 'single';
  if (pathPart && st && isLongTerm) {
    const k = fileKey(st);
    if (ctx.handoffKeys.has(k)) {
      ctx.err(
        'VIBE_MAP_REVERSE_HANDOFF',
        doc.path,
        lk.lineNo,
        `Long-term business doc (${doc.role}) must not reverse-link to live handoff: ${rawTgt}`,
      );
    } else if (ctx.unconfirmedKeys.has(k)) {
      ctx.warn(
        'LINK_TO_UNCONFIRMED_HANDOFF_CANDIDATE',
        doc.path,
        lk.lineNo,
        `Link points to unconfirmed handoff-like document ${ctx.relFromRoot(realAbs)}`,
      );
    }
  }
}

function lineHasUpperLink(text, refDefLabels) {
  if (UPPER_INLINE_LINK_RE.test(text)) {
    return true;
  }
  UPPER_REF_LINK_RE.lastIndex = 0;
  let m;
  while ((m = UPPER_REF_LINK_RE.exec(text)) !== null) {
    const refKey = (m[2] || m[1]).trim().toLowerCase();
    if (refDefLabels.has(refKey)) {
      return true;
    }
  }
  return false;
}

function findUpperTechLiteral(rawNoComment) {
  const pathCandidate = rawNoComment.replace(IMAGE_MD_RE, ' ').replace(FRAMEWORK_JS_RE, ' ');
  for (const [label, re] of UPPER_TECH_PATTERNS) {
    const hay = label === 'file path' ? pathCandidate : rawNoComment;
    const m = hay.match(re);
    if (m) {
      return { label, literal: m[0].trim() };
    }
  }
  return null;
}

function checkVibeMapStructure(ctx, doc, refDefLabels) {
  if (!doc.hasHeader) {
    return 0;
  }
  for (const item of doc.processedLines) {
    if (item.inCode || item.lineNo <= doc.frontmatterEndLine) {
      continue;
    }
    HTML_ANCHOR_RE.lastIndex = 0;
    let m;
    while ((m = HTML_ANCHOR_RE.exec(item.text)) !== null) {
      if (m[1].toLowerCase() !== 'baseline') {
        ctx.warn(
          'VIBE_MAP_EXTRA_HTML_ANCHOR',
          doc.path,
          item.lineNo,
          `Non-baseline manual HTML anchor <a id="${m[1]}"> in doc-vibe-map`,
        );
      }
    }
  }
  const stopItem = doc.processedLines.find(
    (l) => !l.inCode && l.lineNo > doc.frontmatterEndLine && l.lineNo > doc.headerEndLine && l.raw.trim() === '---',
  );
  const stopLineNo = stopItem ? stopItem.lineNo : 0;
  const dualZoneRole = doc.role === 'trunk' || doc.role === 'branch' || doc.role === 'single';
  if (stopLineNo > 0 && dualZoneRole) {
    checkUpperZoneLines(ctx, doc, stopLineNo, refDefLabels);
  } else if (!stopLineNo && (doc.role === 'trunk' || doc.role === 'branch')) {
    ctx.err('VIBE_MAP_MISSING_STOPLINE', doc.path, 1, `doc-vibe-map (${doc.role}) has no standalone --- stop-line`);
  }
  return stopLineNo;
}

function checkUpperZoneLines(ctx, doc, stopLineNo, refDefLabels) {
  const firstH1 = doc.processedLines.find(
    (l) => !l.inCode && l.lineNo > doc.frontmatterEndLine && /^#\s+/.test(l.raw),
  );
  const firstH1LineNo = firstH1 ? firstH1.lineNo : 0;
  for (const item of doc.processedLines) {
    if (item.inCode || item.lineNo <= doc.frontmatterEndLine || item.lineNo >= stopLineNo) {
      continue;
    }
    if (item.lineNo === firstH1LineNo) {
      continue;
    }
    if (doc.headerStartLine > 0 && item.lineNo >= doc.headerStartLine && item.lineNo <= doc.headerEndLine) {
      continue;
    }
    if (lineHasUpperLink(item.text, refDefLabels)) {
      ctx.err(
        'VIBE_MAP_UPPER_LINK',
        doc.path,
        item.lineNo,
        'Clickable or reference link detected above doc-vibe-map stop-line',
      );
    }
    const tech = findUpperTechLiteral(item.rawNoComment);
    if (tech) {
      ctx.err(
        'VIBE_MAP_UPPER_TECH_LITERAL',
        doc.path,
        item.lineNo,
        `Technical literal (${tech.label}: ${tech.literal}) detected above doc-vibe-map stop-line`,
      );
    }
  }
}

function checkRetiredTerms(ctx, doc, histMask) {
  if (ctx.retiredMatchers.length === 0 || doc.role === 'ledger' || doc.role === 'live_handoff') {
    return;
  }
  for (let i = 0; i < doc.processedLines.length; i++) {
    const item = doc.processedLines[i];
    if (item.lineNo <= doc.frontmatterEndLine || histMask[i]) {
      continue;
    }
    for (const matcher of ctx.retiredMatchers) {
      if (matcher.test(item.raw)) {
        ctx.err(
          'RETIRED_TERM_RESIDUE',
          doc.path,
          item.lineNo,
          `Retired term "${matcher.term}" still appears in active section`,
        );
      }
    }
  }
}

function paragraphHasDate(processedLines, idx) {
  let start = idx;
  while (start > 0 && !processedLines[start - 1].inCode && processedLines[start - 1].raw.trim() !== '') {
    start--;
  }
  let end = idx;
  while (
    end + 1 < processedLines.length &&
    !processedLines[end + 1].inCode &&
    processedLines[end + 1].raw.trim() !== ''
  ) {
    end++;
  }
  for (let i = start; i <= end; i++) {
    if (DATE_ANCHOR_RE.test(processedLines[i].raw)) {
      return true;
    }
  }
  return false;
}

function checkUndatedTemporal(ctx, doc, histMask) {
  if (doc.role === 'ledger' || doc.role === 'live_handoff') {
    return;
  }
  for (let i = 0; i < doc.processedLines.length; i++) {
    const item = doc.processedLines[i];
    if (item.inCode || item.lineNo <= doc.frontmatterEndLine || histMask[i]) {
      continue;
    }
    if (doc.headerStartLine > 0 && item.lineNo >= doc.headerStartLine && item.lineNo <= doc.headerEndLine) {
      continue;
    }
    const cleaned = item.text.replace(QUOTED_SEG_RE, ' ');
    const hit = cleaned.match(TEMPORAL_WORD_RE);
    if (hit && !paragraphHasDate(doc.processedLines, i)) {
      ctx.warn(
        'UNDATED_TEMPORAL_ASSERTION',
        doc.path,
        item.lineNo,
        `Undated temporal term "${hit[0]}" in active prose; add an absolute date (YYYY-MM-DD)`,
      );
    }
  }
}

function getScriptCorpus(ctx, scriptAbs) {
  const realAbs = resolveDeepPath(scriptAbs);
  if (ctx.scriptCorpusCache.has(realAbs)) {
    return ctx.scriptCorpusCache.get(realAbs);
  }
  const guardOpts = { baseDir: ctx.scan.docRoot, globalRoots: ctx.scan.globalRoots };
  if (isProtectedRulePath(realAbs, guardOpts)) {
    ctx.scriptCorpusCache.set(realAbs, null);
    return null;
  }
  let corpus = '';
  try {
    corpus = decodeUtf8(fs.readFileSync(realAbs));
  } catch {
    ctx.scriptCorpusCache.set(realAbs, null);
    return null;
  }
  const libDir = path.join(path.dirname(realAbs), 'lib');
  try {
    const libEntries = fs.readdirSync(libDir, { withFileTypes: true });
    for (const ent of sortEntries(libEntries)) {
      if (!ent.isFile() || !/\.m?js$/i.test(ent.name)) {
        continue;
      }
      const libFile = path.join(libDir, ent.name);
      if (isProtectedRulePath(libFile, guardOpts)) {
        continue;
      }
      try {
        corpus += `\n${decodeUtf8(fs.readFileSync(libFile))}`;
      } catch {
        // Ignore unreadable sibling lib
      }
    }
  } catch {
    // No sibling lib directory
  }
  ctx.scriptCorpusCache.set(realAbs, corpus);
  return corpus;
}

function resolveScriptFile(ctx, doc, relScript) {
  const cleanRel = String(relScript || '').trim();
  if (!cleanRel || path.isAbsolute(cleanRel) || cleanRel.split(/[\\/]/).includes('..')) {
    return null;
  }
  const allowedRoots = [ctx.scan.docRoot, ctx.codeRepoRoot].filter(Boolean);
  const bases = [ctx.scan.docRoot, ctx.codeRepoRoot, path.dirname(doc.absPath)];
  for (const base of bases) {
    if (!base) {
      continue;
    }
    const cand = path.resolve(base, cleanRel);
    const inAllowed = allowedRoots.some((root) => isContainedInRoot(cand, root));
    const protOpts = { baseDir: base, includeGit: true, globalRoots: ctx.scan.globalRoots };
    if (!inAllowed || isProtectedRulePath(cand, protOpts)) {
      continue;
    }
    try {
      if (fs.statSync(cand).isFile()) {
        return cand;
      }
    } catch {
      // Try next base
    }
  }
  return null;
}

function checkSpanRelPath(ctx, doc, lineNo, span, seen) {
  if (/[<>*{}?$\s]|\.\./.test(span) || seen.paths.has(span)) {
    return;
  }
  const pm = span.match(CLEAN_REL_PATH_RE);
  if (!pm || !hasTopDirInRoots(ctx, pm[1].split('/')[0])) {
    return;
  }
  const bases = [ctx.scan.docRoot, ctx.codeRepoRoot, path.dirname(doc.absPath)];
  const exists = bases.some((b) => {
    if (!b) {
      return false;
    }
    try {
      fs.statSync(path.join(b, pm[1]));
      return true;
    } catch {
      return false;
    }
  });
  if (!exists) {
    seen.paths.add(span);
    ctx.warn(
      'MISSING_REFERENCED_PATH',
      doc.path,
      lineNo,
      `Referenced repo path "${span}" not found in doc root or code repo`,
    );
  }
}

function checkSpanNpmScripts(ctx, doc, lineNo, span, seen) {
  if (!ctx.pkgScripts.found) {
    return;
  }
  const npmRe = /\bnpm\s+run\s+([^\s`"'|;&]+)/g;
  let nm;
  while ((nm = npmRe.exec(span)) !== null) {
    const scriptName = nm[1];
    if (/[<>{}$*]/.test(scriptName) || seen.scripts.has(scriptName)) {
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(ctx.pkgScripts.scripts, scriptName)) {
      seen.scripts.add(scriptName);
      ctx.warn(
        'STALE_PACKAGE_SCRIPT',
        doc.path,
        lineNo,
        `Referenced npm script "npm run ${scriptName}" not found in package.json`,
      );
    }
  }
}

function checkSpanCliFlags(ctx, doc, lineNo, span, seen) {
  const nodeMatch = span.match(/\bnode\s+((?:\.\/)?[A-Za-z0-9_./-]+\.m?js)\b([\s\S]*)/);
  if (!nodeMatch) {
    return;
  }
  const scriptAbs = resolveScriptFile(ctx, doc, nodeMatch[1]);
  if (!scriptAbs) {
    return;
  }
  const corpus = getScriptCorpus(ctx, scriptAbs);
  if (!corpus) {
    return;
  }
  const flagRe = /(?:^|\s|\[)(--[a-z][a-z0-9-]*)(?![A-Za-z0-9_-])/g;
  let fm;
  while ((fm = flagRe.exec(nodeMatch[2])) !== null) {
    const flag = fm[1];
    const key = `${nodeMatch[1]}:${flag}`;
    if (seen.flags.has(key)) {
      continue;
    }
    const flagCheckRe = new RegExp(`${flag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9-])`);
    if (!flagCheckRe.test(corpus)) {
      seen.flags.add(key);
      ctx.warn(
        'STALE_CLI_FLAG',
        doc.path,
        lineNo,
        `CLI flag "${flag}" not found in ${nodeMatch[1]} or its sibling lib/*.mjs`,
      );
    }
  }
}

function checkSpanCodeTruth(ctx, doc, lineNo, span, seen) {
  checkSpanRelPath(ctx, doc, lineNo, span, seen);
  checkSpanNpmScripts(ctx, doc, lineNo, span, seen);
  checkSpanCliFlags(ctx, doc, lineNo, span, seen);
}

function checkCodeTruthRefs(ctx, doc, histMask, stopLineNo) {
  if (doc.role === 'ledger') {
    return;
  }
  const skipUpper =
    doc.hasHeader && stopLineNo > 0 && (doc.role === 'trunk' || doc.role === 'branch' || doc.role === 'single');
  for (let i = 0; i < doc.processedLines.length; i++) {
    const item = doc.processedLines[i];
    if (item.inCode || item.lineNo <= doc.frontmatterEndLine || histMask[i]) {
      continue;
    }
    if (doc.hasHeader && item.lineNo <= doc.headerEndLine) {
      continue;
    }
    if (skipUpper && item.lineNo <= stopLineNo) {
      continue;
    }
    const seen = { paths: new Set(), scripts: new Set(), flags: new Set() };
    for (const sm of item.rawNoComment.matchAll(/`([^`\n]+)`/g)) {
      checkSpanCodeTruth(ctx, doc, item.lineNo, sm[1].trim(), seen);
    }
  }
}

function probeAncestorTrunk(docRoot, scanRoot, globalRoots, archiveSpecs) {
  let foundTrunk = false;
  let hasBaseline = false;
  let cur = path.dirname(scanRoot);
  while (isContainedInRoot(cur, docRoot)) {
    if (!isProtectedRulePath(cur, { baseDir: docRoot, globalRoots })) {
      const hit = scanDirForTrunk(cur, docRoot, globalRoots, archiveSpecs);
      if (hit.foundTrunk) {
        foundTrunk = true;
      }
      if (hit.hasBaseline) {
        hasBaseline = true;
      }
    }
    if (resolveDeepPath(cur) === resolveDeepPath(docRoot)) {
      break;
    }
    const parent = path.dirname(cur);
    if (parent === cur) {
      break;
    }
    cur = parent;
  }
  return { foundTrunk, hasBaseline };
}

function scanDirForTrunk(dirAbs, docRoot, globalRoots, archiveSpecs) {
  let foundTrunk = false;
  let hasBaseline = false;
  let entries;
  try {
    entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    return { foundTrunk, hasBaseline };
  }
  for (const ent of sortEntries(entries)) {
    if (!isMd(ent.name)) {
      continue;
    }
    const full = path.join(dirAbs, ent.name);
    if (isProtectedRulePath(full, { baseDir: docRoot, globalRoots })) {
      continue;
    }
    if (!isContainedInRoot(full, docRoot)) {
      continue;
    }
    if (matchArchiveTarget(resolveDeepPath(full), docRoot, archiveSpecs, false)) {
      continue;
    }
    try {
      if (!fs.statSync(full).isFile()) {
        continue;
      }
      const content = decodeUtf8(fs.readFileSync(full));
      const cls = classifyDocument(full, content);
      if (cls.role === 'trunk') {
        foundTrunk = true;
        const lines = stripFencesAndInline(content.split(/\r?\n/));
        if (lines.some((l) => !l.inCode && l.lineNo > cls.frontmatterEndLine && HTML_BASELINE_RE.test(l.text))) {
          hasBaseline = true;
        }
      }
    } catch {
      // Ignore unreadable ancestor candidate
    }
  }
  return { foundTrunk, hasBaseline };
}

function checkTopologyAndBaselines(ctx) {
  const { parsedDocs } = ctx.scan;
  const treeDocs = parsedDocs.filter((d) => d.role === 'trunk' || d.role === 'branch' || d.role === 'ledger');
  const trunkDocs = parsedDocs.filter((d) => d.role === 'trunk');
  const topology = treeDocs.length > 0 ? 'map_tree' : 'standalone_docs';
  const holders = [];
  let totalBaseline = 0;
  let treeBaseline = 0;
  for (const doc of parsedDocs) {
    if (doc.baseline_count > 0) {
      holders.push({ path: doc.path, role: doc.role, count: doc.baseline_count });
      totalBaseline += doc.baseline_count;
    }
    if (doc.role === 'live_handoff' && doc.baseline_count >= 1) {
      ctx.err(
        'HANDOFF_FORBIDDEN_BASELINE',
        doc.path,
        1,
        `Live handoff must not contain <a id="baseline"> (found ${doc.baseline_count})`,
      );
    }
    if (doc.baseline_count >= 2) {
      ctx.err(
        'DUPLICATE_BASELINE',
        doc.path,
        1,
        `File contains ${doc.baseline_count} <a id="baseline"> anchors; at most 1 allowed`,
      );
    }
  }
  if (topology === 'map_tree') {
    treeBaseline = checkMapTreeRules(ctx, treeDocs, trunkDocs, parsedDocs);
  }
  return {
    doc_topology: topology,
    total_occurrences: totalBaseline,
    tree_occurrences: treeBaseline,
    holders,
  };
}

function reportTreeBaselineIssues(ctx, treeDocs, trunkDocs, treeBaseline, ancestor) {
  const trunkBaseline = trunkDocs.reduce((sum, d) => sum + d.baseline_count, 0);
  const missingBaseline =
    (!treeBaseline && !ancestor.hasBaseline) || (trunkDocs.length > 0 && trunkBaseline === 0);
  if (missingBaseline) {
    ctx.err(
      'MISSING_BASELINE',
      trunkDocs[0]?.path || '.',
      1,
      'map_tree trunk is missing required unique <a id="baseline"> anchor',
    );
  }
  const treeHolders = treeDocs.filter((d) => d.baseline_count > 0);
  if (treeHolders.length > 1) {
    ctx.err(
      'DUPLICATE_BASELINE',
      treeHolders.map((d) => d.path).join(', '),
      1,
      `Multiple tree documents hold <a id="baseline"> (${treeHolders.length} files)`,
    );
  }
}

function checkMapTreeRules(ctx, treeDocs, trunkDocs, parsedDocs) {
  let treeBaseline = 0;
  for (const doc of treeDocs) {
    treeBaseline += doc.baseline_count;
    if ((doc.role === 'branch' || doc.role === 'ledger') && doc.baseline_count > 0) {
      ctx.err(
        'MISPLACED_BASELINE',
        doc.path,
        1,
        `Only trunk may hold <a id="baseline"> in a map_tree (found in ${doc.role})`,
      );
    }
  }
  if (trunkDocs.length > 1) {
    ctx.err(
      'DUPLICATE_TRUNK',
      trunkDocs.map((d) => d.path).join(', '),
      1,
      `Multiple trunk documents found in map_tree (${trunkDocs.length} files)`,
    );
  }
  let ancestor = { foundTrunk: false, hasBaseline: false };
  if (trunkDocs.length === 0 && ctx.scan.scope) {
    ancestor = probeAncestorTrunk(ctx.scan.docRoot, ctx.scan.scanRoot, ctx.scan.globalRoots, ctx.scan.archiveSpecs);
  }
  if (trunkDocs.length === 0 && !ancestor.foundTrunk) {
    ctx.err('MISSING_TRUNK', '.', 1, 'map_tree contains branch/ledger documents but no trunk document');
  }
  reportTreeBaselineIssues(ctx, treeDocs, trunkDocs, treeBaseline, ancestor);
  for (const doc of parsedDocs) {
    if (doc.role === 'single' && doc.baseline_count === 1) {
      ctx.warn(
        'STANDALONE_BASELINE_IN_TREE',
        doc.path,
        1,
        'Standalone single doc defines <a id="baseline"> alongside a map_tree',
      );
    }
  }
  return treeBaseline;
}

function finalizeCheckResult(scan, ctx, baselineSummary) {
  const docs = scan.parsedDocs.map(serializeDoc);
  const unconfirmed = docs.filter((d) => d.role === 'identity_unconfirmed').map((d) => d.path);
  let verdict = 'partial_pass';
  if (ctx.errors.length > 0) {
    verdict = 'failed';
  } else if (unconfirmed.length > 0) {
    verdict = 'blocked';
  } else if (scan.coverage === 'complete') {
    verdict = 'full_pass';
  }
  const exitCode = verdict === 'full_pass' ? 0 : verdict === 'partial_pass' ? 2 : 1;
  return makeCheckEnvelope(scan, exitCode, {
    coverage: scan.coverage,
    coverage_gaps: scan.coverageGaps,
    verdict,
    archive_file_count: scan.archiveFileCount,
    scanned_doc_count: docs.length,
    unreadable_dirs: scan.unreadableDirs,
    identity_unconfirmed_count: unconfirmed.length,
    unconfirmed_identity_files: unconfirmed,
    handoff_files: docs.filter((d) => d.role === 'live_handoff').map((d) => d.path),
    errors: ctx.errors,
    warnings: ctx.warnings,
    baseline_summary: baselineSummary,
    docs,
  });
}

export function runCheck(options = {}) {
  const {
    targetDir = '.',
    scope = '',
    archiveDirs = [],
    codeRepo = '',
    retired = [],
    maxScan = DEFAULT_MAX_SCAN,
  } = options;
  const retiredTerms = normalizeTerms(retired);
  const scan = scanWorkspace({ targetDir, scope, archiveDirs, maxScan });
  const blocked = (code, msg, excl = 0, uDirs = 0) =>
    makeCheckEnvelope(scan, 1, {
      coverage_gaps: [code.toLowerCase()],
      excluded_rule_count: excl,
      unreadable_dirs: uDirs,
      warnings: [{ code, file: '.', line: 1, message: msg }],
    });
  if (scan.entryError) {
    return blocked(
      scan.entryErrorCode,
      scan.entryError,
      scan.excludedRuleCount ?? 0,
      scan.entryErrorCode === 'ENTRY_UNREADABLE' ? 1 : 0,
    );
  }
  const cr = resolveCodeRepo(scan.docRoot, codeRepo, scan.globalRoots);
  if (cr.error) {
    return blocked(cr.code, cr.error, cr.code === 'PROTECTED_RULE_TARGET' ? 1 : 0);
  }
  const ctx = createCheckContext(scan, cr.root, retiredTerms);
  runCheckPasses(ctx);
  const baselineSummary = checkTopologyAndBaselines(ctx);
  return finalizeCheckResult(scan, ctx, baselineSummary);
}

function checkSensitiveLiterals(ctx, doc) {
  for (let i = 0; i < doc.processedLines.length; i++) {
    const item = doc.processedLines[i];
    const inFrontmatter = item.lineNo <= doc.frontmatterEndLine;
    const lineText = inFrontmatter || item.inCode ? doc.rawLines[i] : item.rawNoComment;
    if (!lineText) {
      continue;
    }
    const rules = scanSensitiveLineRules(lineText, { allowDocPlaceholders: true });
    for (const rule of rules) {
      ctx.warn(
        'SENSITIVE_LITERAL_LEAK',
        doc.path,
        item.lineNo,
        `Potential unredacted sensitive literal or local home path (rule: ${rule}); replace with ~/ or a safe placeholder`,
      );
    }
  }
}

function runCheckPasses(ctx) {
  for (const uf of ctx.scan.unreadableFiles) {
    ctx.err('UNREADABLE_FILE', uf.path, 1, `Unable to read markdown file: ${uf.error}`);
  }
  for (const doc of ctx.scan.parsedDocs) {
    const anchors = collectAnchors(doc.processedLines, doc.frontmatterEndLine);
    ctx.anchorCache.set(doc.identityKey, { ok: true, anchors });
    if (doc.role === 'live_handoff') {
      ctx.handoffKeys.add(doc.identityKey);
    } else if (doc.role === 'identity_unconfirmed') {
      ctx.unconfirmedKeys.add(doc.identityKey);
      ctx.warn(
        'UNKNOWN_CONTRACT_ROLE',
        doc.path,
        1,
        `Unconfirmed document role (${doc.reason}); explicit confirmation or contract header required`,
      );
    }
  }
  for (const doc of ctx.scan.parsedDocs) {
    const links = extractLinks(doc.processedLines, doc.frontmatterEndLine);
    const refDefLabels = new Set(links.filter((l) => l.kind === 'refdef').map((l) => l.label.trim().toLowerCase()));
    for (const lk of links) {
      checkSingleLink(ctx, doc, lk);
    }
    const stopLineNo = checkVibeMapStructure(ctx, doc, refDefLabels);
    const histMask = computeHistoryMask(doc.processedLines, doc.frontmatterEndLine);
    checkRetiredTerms(ctx, doc, histMask);
    checkUndatedTemporal(ctx, doc, histMask);
    checkCodeTruthRefs(ctx, doc, histMask, stopLineNo);
    checkSensitiveLiterals(ctx, doc);
  }
}

// ---- Subcommand 3: runSnapshot ----

export function runSnapshot(filePaths = []) {
  const globalRoots = getGlobalRuleRoots();
  const files = filePaths.map((input) => snapshotSingleFile(input, globalRoots));
  return {
    ok: true,
    exitCode: 0,
    result: { tool_version: TOOL_VERSION, command: 'snapshot', files },
  };
}

function snapshotSingleFile(input, globalRoots) {
  const abs = path.resolve(input);
  const prot = isProtectedRulePath(abs, { globalRoots });
  let st = null;
  let statErr = null;
  try {
    st = fs.statSync(abs);
  } catch (err) {
    statErr = err;
    st = null;
  }
  const statBlocked = !st && Boolean(statErr) && statErr.code !== 'ENOENT' && statErr.code !== 'ENOTDIR';
  const base = {
    input,
    path: abs,
    exists: statBlocked ? null : Boolean(st),
    readable: false,
    protected_rule_refused: prot,
    sha256_12: null,
    sha256: null,
    bytes: null,
    lines: null,
    ...(statBlocked ? { error: statErr.code || statErr.message } : {}),
  };
  if (prot || !st || !st.isFile()) {
    return base;
  }
  try {
    const buf = fs.readFileSync(abs);
    const sha256 = sha256Hex(buf);
    return {
      ...base,
      readable: true,
      sha256_12: sha256.slice(0, 12),
      sha256,
      bytes: buf.length,
      lines: countLines(decodeUtf8(buf)),
    };
  } catch (err) {
    return { ...base, error: err.code || err.message };
  }
}

// ---- Hard Literal Extraction & Proposal/Expect Spec Parsers ----

function isHardLiteralSpan(span) {
  if (!span || span.length > 200) {
    return false;
  }
  if (HARD_CMD_RE.test(span) || HARD_PATH_RE.test(span) || HARD_ROOT_FILE_RE.test(span)) {
    return true;
  }
  if (HARD_FLAG_RE.test(span) || HARD_UPPER_RE.test(span)) {
    return true;
  }
  return /\s--[a-z][a-z0-9-]+(?![a-z0-9-])/.test(span);
}

function extractHardLiterals(content) {
  const rawLines = stripBom(content).split(/\r?\n/);
  const fmEnd = findFrontmatterEnd(rawLines);
  const processed = stripFencesAndInline(rawLines);
  const histMask = computeHistoryMask(processed, fmEnd);
  const set = new Set();
  for (let i = 0; i < processed.length; i++) {
    const item = processed[i];
    if (item.inCode || item.lineNo <= fmEnd || histMask[i]) {
      continue;
    }
    for (const m of item.rawNoComment.matchAll(/`([^`\n]+)`/g)) {
      const span = m[1].trim();
      if (isHardLiteralSpan(span)) {
        set.add(span);
      }
    }
  }
  return codePointSort([...set]);
}

function parseHashCounts(tok) {
  const parts = String(tok || '').trim().split(':');
  const sha = (parts[0] || '').trim();
  if (!VALID_SHA_RE.test(sha)) {
    return null;
  }
  if (parts.length !== 1 && parts.length !== 3) {
    return null;
  }
  if (parts.length === 1) {
    return { sha, pre_lines: null, pre_bytes: null };
  }
  if (!/^\d+$/.test(parts[1]) || !/^\d+$/.test(parts[2])) {
    return null;
  }
  return {
    sha,
    pre_lines: Number.parseInt(parts[1], 10),
    pre_bytes: Number.parseInt(parts[2], 10),
  };
}

function parseExpectSpec(rawSpec) {
  const s = String(rawSpec || '').trim().replace(/^`|`$/g, '');
  const at = s.lastIndexOf('@');
  if (at <= 0 || at === s.length - 1) {
    return null;
  }
  const specPath = s.slice(0, at).trim();
  const rhs = s.slice(at + 1).trim();
  if (!specPath || !rhs) {
    return null;
  }
  if (rhs.includes('->')) {
    const segs = rhs.split('->');
    if (segs.length !== 2) {
      return null;
    }
    const pre = parseHashCounts(segs[0]);
    const post = parseHashCounts(segs[1]);
    if (!pre || !post) {
      return null;
    }
    return {
      raw: s,
      path: specPath,
      pre_sha: pre.sha,
      post_sha: post.sha,
      has_explicit_pre: true,
      pre_lines: pre.pre_lines ?? post.pre_lines ?? null,
      pre_bytes: pre.pre_bytes ?? post.pre_bytes ?? null,
    };
  }
  const single = parseHashCounts(rhs);
  if (!single) {
    return null;
  }
  return {
    raw: s,
    path: specPath,
    pre_sha: single.sha,
    post_sha: single.sha,
    has_explicit_pre: false,
    pre_lines: single.pre_lines,
    pre_bytes: single.pre_bytes,
  };
}

function parseEvidenceSpec(rawSpec) {
  const s = String(rawSpec || '').trim().replace(/^`|`$/g, '');
  if (!s) {
    return null;
  }
  if (/口述依据/.test(s)) {
    return { kind: 'verbal', raw: '口述依据' };
  }
  const gm = s.match(/^git:(.+)@([0-9a-f]{7,40})$/i);
  if (gm) {
    return { kind: 'git', raw: s, repo: gm[1].trim(), expected_sha: gm[2].toLowerCase() };
  }
  const exp = parseExpectSpec(s);
  if (!exp) {
    return null;
  }
  return { kind: 'file', raw: s, path: exp.path, expected_sha: exp.pre_sha };
}

function extractInlineSpecs(text) {
  const seen = new Set();
  const add = (tok) => {
    const clean = tok.trim().replace(/^[（(「『【\[]+|[）)」』】\].,;；，。、]+$/g, '');
    if (clean) {
      seen.add(clean);
    }
  };
  const rest = text.replace(/`([^`\n]+)`/g, (_, inner) => {
    if (inner.includes('@') || /口述依据/.test(inner)) {
      add(inner);
    }
    return ' ';
  });
  const unquotedRe = new RegExp(
    'git:[^\\s、，,;；（）()]+@[0-9a-f]{7,40}' +
      '|[^\\s、，,;；（）()]+@(?:[0-9a-f]{7,64}|ABSENT)(?::\\d+:\\d+)?' +
      '(?:->(?:[0-9a-f]{7,64}|ABSENT)(?::\\d+:\\d+)?)?' +
      '|口述依据',
    'gi',
  );
  for (const m of rest.matchAll(unquotedRe)) {
    add(m[0]);
  }
  return [...seen];
}

function extractSection2Paths(text) {
  const cleaned = String(text || '').replace(/[（(][^（）()]*?来自[^（）()]*?\[C\d+\][^（）()]*?[）)]/g, ' ');
  let sep = -1;
  let inTick = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '`') {
      inTick = !inTick;
      continue;
    }
    if (inTick) {
      continue;
    }
    if (ch === '：' || ch === '·' || ch === '—' || (ch === ':' && !/[\\\/\d]/.test(cleaned[i + 1] || ''))) {
      sep = i;
      break;
    }
  }
  const head = (sep > 0 ? cleaned.slice(0, sep) : cleaned).trim();
  const out = [];
  const add = (raw) => {
    const p = raw.trim().replace(/^`|`$/g, '').split('@')[0].trim();
    if (p && !out.includes(p) && (/[\/\\]/.test(p) || /\.[A-Za-z0-9]{1,8}$/.test(p))) {
      out.push(p);
    }
  };
  for (const m of head.matchAll(/`([^`\n]+)`/g)) {
    add(m[1]);
  }
  if (out.length === 0) {
    const lead = head.split(/[\s（(]/)[0];
    if (lead) {
      for (const part of lead.split(/[、,，]/)) {
        add(part);
      }
    }
  }
  return out;
}

function detectProposalSection(raw) {
  if (/^##\s+(?:一[、.\s]|1[、.\s])/.test(raw)) {
    return 1;
  }
  if (/^##\s+(?:二[、.\s]|2[、.\s])/.test(raw)) {
    return 2;
  }
  if (/^##\s+(?:四[、.\s]|4[、.\s])/.test(raw)) {
    return 4;
  }
  if (/^##\s+(?:五[、.\s]|5[、.\s])/.test(raw)) {
    return 5;
  }
  return 0;
}

function handleProposalSection2Line(raw, state) {
  const h3 = raw.match(/^###\s+(?:\d+[.)、]\s*)?(.+)$/);
  if (h3) {
    const entry = {
      checked: true,
      text: h3[1].trim(),
      paths: extractSection2Paths(h3[1]),
      refs: [...new Set([...h3[1].matchAll(/\[(C\d+)\]/g)].map((x) => x[1]))],
      annotations: [],
      isH3Group: true,
    };
    state.s2.push(entry);
    state.cur = entry;
    return;
  }
  const m2 = raw.match(/^\s*-\s+\[([ xX])\]\s+(.+)$/);
  if (m2) {
    const isChecked = m2[1].toLowerCase() === 'x';
    const refs = [...new Set([...m2[2].matchAll(/\[(C\d+)\]/g)].map((x) => x[1]))];
    const paths = extractSection2Paths(m2[2]);
    if (state.cur && state.cur.isH3Group && paths.length === 0) {
      if (!isChecked) {
        state.cur.checked = false;
      }
      for (const r of refs) {
        if (!state.cur.refs.includes(r)) {
          state.cur.refs.push(r);
        }
      }
      return;
    }
    const entry = { checked: isChecked, text: m2[2].trim(), paths, refs, annotations: [] };
    state.s2.push(entry);
    state.cur = entry;
    return;
  }
  if (state.cur && state.cur.isH3Group) {
    for (const m of raw.matchAll(/\[(C\d+)\]/g)) {
      if (!state.cur.refs.includes(m[1])) {
        state.cur.refs.push(m[1]);
      }
    }
  }
}

function handleProposalSubfield(raw, cur) {
  const subRe = new RegExp(
    '^\\s*(?:[-*+]\\s+)?(?:\\*\\*)?(时效属性|拟写目标|关键依据|关联\\s*Handoff\\s*待办)' +
      '(?:\\*\\*)?(?:\\s*[（(][^）)\\n]*[）)])?(?:\\*\\*)?\\s*[：:]\\s*(.+)$',
    'i',
  );
  const sub = raw.match(subRe);
  if (!sub) {
    return;
  }
  const k = sub[1].replace(/\s+/g, '');
  const v = sub[2].trim();
  if (k === '时效属性') {
    cur.temporality = /固定历史快照/.test(v) ? '固定历史快照' : '现状核实';
  } else if (k === '拟写目标') {
    cur.targets.push(...extractInlineSpecs(v).map(parseExpectSpec).filter(Boolean));
  } else if (k === '关键依据') {
    cur.evidences.push(...extractInlineSpecs(v).map(parseEvidenceSpec).filter(Boolean));
  } else if (v && !/^(?:无|none|n\/a|-|—)$/i.test(v)) {
    for (const part of v.split(/[、,，;；]/)) {
      const todo = part.trim();
      if (todo && !cur.handoff_todos.includes(todo)) {
        cur.handoff_todos.push(todo);
      }
    }
  }
}

function createProposalItem(im, sec) {
  return {
    id: im[2],
    checked: im[1].toLowerCase() === 'x',
    title: im[3].trim(),
    temporality: '现状核实',
    targets: sec === 4 ? extractSection4Targets(im[3]) : [],
    evidences: [],
    handoff_todos: [],
    annotations: [],
    approved_removals: [],
    extraGateReasons: [],
  };
}

function parseProposal(content) {
  const state = { handoffSnapshot: null, sec: 0, cur: null, inNote: false, s1: [], s2: [], s4: [], s5: [] };
  const itemRe = /^\s*-\s+\[([ xX])\]\s+(?:\*\*|`)?\[([CDR]\d+)\](?:\*\*|`)?\s*(.*)$/;
  const handoffRe =
    /(?:\*\*)?Handoff\s*快照(?:\*\*)?(?:\s*[（(][^）)\n]*[）)])?(?:\*\*)?\s*[：:]\s*(.+)$/i;
  const lines = stripFencesAndInline(stripBom(content).split(/\r?\n/));
  for (const { raw, inCode } of lines) {
    if (inCode) {
      continue;
    }
    if (/^##\s+/.test(raw)) {
      state.cur = null;
      state.inNote = false;
      state.sec = detectProposalSection(raw);
      continue;
    }
    if (state.sec === 0) {
      state.inNote = false;
      const hm = raw.match(handoffRe);
      if (hm) {
        state.handoffSnapshot = extractInlineSpecs(hm[1]).map(parseExpectSpec).find(Boolean) || state.handoffSnapshot;
      }
      continue;
    }
    if (consumeProposalNote(raw, state)) {
      continue;
    }
    if (state.sec === 2) {
      handleProposalSection2Line(raw, state);
      continue;
    }
    const im = raw.match(itemRe);
    if (im && isMatchingItemSection(state.sec, im[2])) {
      state.cur = createProposalItem(im, state.sec);
      (state.sec === 1 ? state.s1 : state.sec === 4 ? state.s4 : state.s5).push(state.cur);
      continue;
    }
    if (state.sec === 1 && state.cur) {
      handleProposalSubfield(raw, state.cur);
    }
  }
  markDuplicateProposalItems(state.s1);
  return { handoffSnapshot: state.handoffSnapshot, s1: state.s1, s2: state.s2, s4: state.s4, s5: state.s5 };
}

function markDuplicateProposalItems(s1) {
  const counts = new Map();
  for (const item of s1) {
    counts.set(item.id, (counts.get(item.id) || 0) + 1);
  }
  for (const item of s1) {
    if ((counts.get(item.id) || 0) > 1 && !item.extraGateReasons.includes('DUPLICATE_ITEM_ID')) {
      item.extraGateReasons.push('DUPLICATE_ITEM_ID');
    }
  }
}

function consumeProposalNote(raw, state) {
  const nm = raw.match(/^\s*>\s*(?:\*\*)?批注(?:\*\*)?\s*[：:]\s*(.*)$/);
  if (nm) {
    state.inNote = true;
    const note = nm[1].replace(/<!--[\s\S]*?-->/g, '').trim();
    if (note && state.cur) {
      state.cur.annotations.push(note);
    }
    return true;
  }
  if (state.inNote) {
    const cont = raw.match(/^\s*>\s*(.*)$/);
    if (cont) {
      const note = cont[1].replace(/<!--[\s\S]*?-->/g, '').trim();
      if (note && state.cur) {
        state.cur.annotations.push(note);
      }
      return true;
    }
    state.inNote = false;
  }
  return false;
}

function isMatchingItemSection(sec, id) {
  return (sec === 1 && id[0] === 'C') || (sec === 4 && id[0] === 'D') || (sec === 5 && id[0] === 'R');
}

function extractSection4Targets(title) {
  const targets = extractInlineSpecs(title).map(parseExpectSpec).filter(Boolean);
  for (const m of title.matchAll(/`([^`\n]+)`/g)) {
    const raw = m[1].trim().split('@')[0].trim();
    if (raw && !targets.some((t) => t.path === raw)) {
      targets.push({ raw, path: raw, pre_sha: 'ABSENT', post_sha: 'ABSENT', pre_lines: null, pre_bytes: null });
    }
  }
  return targets;
}

// ---- Subcommand 4: runFreeze (.lock.json + <=5-Line Hash-Free Decision Card) ----

const FREEZE_PLAN_TOP_KEYS = new Set(['project', 'handoff', 'items']);
const FREEZE_PLAN_ITEM_KEYS = new Set([
  'id',
  'title',
  'summary',
  'temporality',
  'targets',
  'evidences',
  'handoff_todos',
  'approved_removals',
]);

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function isTargetInsideDocRoot(abs, docRoot) {
  const parentDeep = resolveDeepPath(path.dirname(abs));
  const candDeep = path.join(parentDeep, path.basename(abs));
  const rel = getRelativeInside(docRoot, candDeep);
  return Boolean(rel) && !hasSymlinkBelowRoot(docRoot, rel) && isContainedInRoot(candDeep, docRoot);
}

function computeTargetSnapshotSeal(t) {
  const payload = JSON.stringify({
    path: String(t.path ?? ''),
    pre_sha: String(t.pre_sha ?? ''),
    pre_lines: t.pre_lines ?? null,
    pre_bytes: t.pre_bytes ?? null,
    pre_literals: Array.isArray(t.pre_literals) ? t.pre_literals : null,
  });
  return sha256Hex(payload).slice(0, 24);
}

function computeHandoffSnapshotSeal(h) {
  const payload = JSON.stringify({
    path: String(h.path ?? ''),
    pre_sha: String(h.pre_sha ?? ''),
    pre_lines: h.pre_lines ?? null,
    pre_bytes: h.pre_bytes ?? null,
  });
  return sha256Hex(payload).slice(0, 24);
}

function computeLockItemSeal(item, handoffPath) {
  const payload = JSON.stringify({
    id: String(item.id ?? ''),
    temporality: String(item.temporality ?? ''),
    target_seals: (item.targets || []).map((t) => String(t?.snapshot_seal ?? '')),
    evidences: item.evidences || [],
    handoff_todos: item.handoff_todos || [],
    approved_removals: item.approved_removals || [],
    handoff_path: handoffPath ? String(handoffPath) : null,
  });
  return sha256Hex(payload).slice(0, 24);
}

function computeLockCollectionSeal(lockId, handoffSnap, items) {
  const payload = JSON.stringify({
    lock_id: String(lockId ?? ''),
    handoff_seal: handoffSnap ? String(handoffSnap.snapshot_seal ?? '') : null,
    item_seals: (items || []).map((it) => String(it?.item_seal ?? '')),
  });
  return sha256Hex(payload).slice(0, 24);
}

function shasMatch(a, b) {
  const sa = String(a || '').trim();
  const sb = String(b || '').trim();
  if (!VALID_SHA_RE.test(sa) || !VALID_SHA_RE.test(sb)) {
    return false;
  }
  const la = sa.toLowerCase();
  const lb = sb.toLowerCase();
  if (la === 'absent' || lb === 'absent') {
    return la === lb;
  }
  return la.startsWith(lb) || lb.startsWith(la);
}

function preShaMatchesRecord(expectedPreSha, actualPreSha, hasExplicitPre = true) {
  if (!VALID_SHA_RE.test(String(expectedPreSha || ''))) {
    return false;
  }
  if (!hasExplicitPre) {
    return true;
  }
  return !actualPreSha || shasMatch(actualPreSha, expectedPreSha);
}

function isNonEmptyString(val) {
  return typeof val === 'string' && val.trim().length > 0;
}

function isOptionalStringArray(val) {
  return val === undefined || (Array.isArray(val) && val.every((x) => typeof x === 'string'));
}

function isValidPlanTarget(t) {
  if (isNonEmptyString(t)) {
    return true;
  }
  if (!isPlainObject(t)) {
    return false;
  }
  const keys = Object.keys(t);
  return keys.length === 1 && keys[0] === 'path' && isNonEmptyString(t.path);
}

function isValidPlanEvidence(ev) {
  if (isNonEmptyString(ev)) {
    return true;
  }
  if (!isPlainObject(ev)) {
    return false;
  }
  const keys = Object.keys(ev);
  if (keys.length === 0 || keys.some((k) => k !== 'raw' && k !== 'path')) {
    return false;
  }
  const rawOk = ev.raw === undefined || isNonEmptyString(ev.raw);
  const pathOk = ev.path === undefined || isNonEmptyString(ev.path);
  return rawOk && pathOk && (isNonEmptyString(ev.raw) || isNonEmptyString(ev.path));
}

function validateFreezePlanItem(raw, idx) {
  const n = idx + 1;
  if (!isPlainObject(raw)) {
    return { errorCode: 'INVALID_PLAN', error: `Plan item #${n} must be a plain object` };
  }
  for (const key of Object.keys(raw)) {
    if (!FREEZE_PLAN_ITEM_KEYS.has(key)) {
      return { errorCode: 'INVALID_PLAN', error: `Unknown key "${key}" in plan item #${n}` };
    }
  }
  for (const field of ['id', 'title', 'summary']) {
    if (raw[field] !== undefined && !isNonEmptyString(raw[field])) {
      return { errorCode: 'INVALID_PLAN', error: `${field} in plan item #${n} must be a non-empty string` };
    }
  }
  if (!Array.isArray(raw.targets) || raw.targets.length === 0 || !raw.targets.every(isValidPlanTarget)) {
    return { errorCode: 'INVALID_PLAN', error: `Plan item #${n} requires a non-empty targets array of valid paths` };
  }
  if (!Array.isArray(raw.evidences) || raw.evidences.length === 0 || !raw.evidences.every(isValidPlanEvidence)) {
    return { errorCode: 'INVALID_PLAN', error: `Plan item #${n} requires a non-empty evidences array of valid specs` };
  }
  if (raw.temporality !== undefined && raw.temporality !== null && raw.temporality !== '') {
    if (raw.temporality !== '现状核实' && raw.temporality !== '固定历史快照') {
      return { errorCode: 'INVALID_PLAN', error: `Invalid temporality in plan item #${n}: ${String(raw.temporality)}` };
    }
  }
  if (!isOptionalStringArray(raw.handoff_todos) || !isOptionalStringArray(raw.approved_removals)) {
    return { errorCode: 'INVALID_PLAN', error: `handoff_todos/approved_removals in plan item #${n} must be string[]` };
  }
  return null;
}

function validateFreezePlanSchema(data) {
  if (!isPlainObject(data)) {
    return { errorCode: 'INVALID_PLAN', error: 'Freeze plan must be a plain JSON object' };
  }
  for (const key of Object.keys(data)) {
    if (!FREEZE_PLAN_TOP_KEYS.has(key)) {
      return { errorCode: 'INVALID_PLAN', error: `Unknown top-level key in freeze plan: ${key}` };
    }
  }
  if (data.project !== undefined && data.project !== null && data.project !== '' && !isNonEmptyString(data.project)) {
    return { errorCode: 'INVALID_PLAN', error: 'Freeze plan project must be a non-empty string' };
  }
  if (!Array.isArray(data.items) || data.items.length === 0) {
    return { errorCode: 'INVALID_PLAN', error: 'Freeze plan must contain a non-empty items array' };
  }
  if (data.handoff !== undefined && data.handoff !== null && data.handoff !== '' && !isValidPlanTarget(data.handoff)) {
    return { errorCode: 'INVALID_PLAN', error: 'Freeze plan handoff must be a non-empty string or { path }' };
  }
  for (let i = 0; i < data.items.length; i++) {
    const itemErr = validateFreezePlanItem(data.items[i], i);
    if (itemErr) {
      return itemErr;
    }
  }
  return null;
}

function snapshotLockTarget(specPath, docRoot, globalRoots) {
  const abs = path.isAbsolute(specPath) ? path.resolve(specPath) : path.resolve(docRoot, specPath);
  if (isProtectedRulePath(abs, { baseDir: docRoot, globalRoots })) {
    return { protected: true, path: specPath };
  }
  if (!isTargetInsideDocRoot(abs, docRoot)) {
    return { outOfBounds: true, path: specPath };
  }
  try {
    const st = fs.statSync(abs);
    if (!st.isFile()) {
      return { error: `Target is not a file: ${specPath}` };
    }
    const buf = fs.readFileSync(abs);
    const content = decodeUtf8(buf);
    const snap = {
      path: specPath,
      pre_sha: sha256Hex(buf).slice(0, 12),
      pre_lines: countLines(content),
      pre_bytes: buf.length,
      pre_literals: extractHardLiterals(content),
      exists: true,
    };
    return { ...snap, snapshot_seal: computeTargetSnapshotSeal(snap) };
  } catch (err) {
    if (err.code === 'ENOENT') {
      const snap = {
        path: specPath,
        pre_sha: 'ABSENT',
        pre_lines: 0,
        pre_bytes: 0,
        pre_literals: [],
        exists: false,
      };
      return { ...snap, snapshot_seal: computeTargetSnapshotSeal(snap) };
    }
    return { error: `Unable to read target ${specPath}: ${err.code || err.message}` };
  }
}

function snapshotGitLockEvidence(repoSpec, shaToken, docRoot, codeRepoRoot, globalRoots) {
  const repoAbs = resolveGitEvidenceRepo(repoSpec, docRoot, codeRepoRoot);
  if (isProtectedRulePath(repoAbs, { globalRoots })) {
    return { protected: true, path: repoSpec };
  }
  if (shaToken && shaToken.toUpperCase() !== 'HEAD') {
    const low = shaToken.toLowerCase();
    return { kind: 'git', repo: repoSpec, expected_sha: low, raw: `git:${repoSpec}@${low}`, label: `仓库 ${repoSpec}` };
  }
  const hd = runGitReadOnly(repoAbs, ['rev-parse', '--verify', '-q', 'HEAD']);
  if (!hd.ok || !hd.stdout) {
    return { error: `Unable to resolve git HEAD for evidence: ${repoSpec}` };
  }
  const sha12 = hd.stdout.slice(0, 12).toLowerCase();
  return {
    kind: 'git',
    repo: repoSpec,
    expected_sha: sha12,
    raw: `git:${repoSpec}@${sha12}`,
    label: `仓库 ${repoSpec}`,
  };
}

function snapshotLockEvidence(rawEv, docRoot, codeRepoRoot, globalRoots) {
  const text = typeof rawEv === 'string' ? rawEv.trim() : String(rawEv?.raw || rawEv?.path || '').trim();
  if (!text) {
    return { error: 'Empty evidence entry in plan' };
  }
  if (/口述依据/.test(text)) {
    return { kind: 'verbal', raw: '口述依据', label: '口述依据' };
  }
  const gitHead = text.match(/^git:(.+?)(?:@(HEAD|[0-9a-f]{7,40}))?$/i);
  if (gitHead) {
    return snapshotGitLockEvidence(gitHead[1].trim(), gitHead[2], docRoot, codeRepoRoot, globalRoots);
  }
  const filePart = text.includes('@') ? text.slice(0, text.lastIndexOf('@')).trim() : text;
  let abs = path.isAbsolute(filePart) ? path.resolve(filePart) : path.resolve(docRoot, filePart);
  const codeCandidate = codeRepoRoot ? path.resolve(codeRepoRoot, filePart) : null;
  if (!path.isAbsolute(filePart) && codeCandidate && !fs.existsSync(abs) && fs.existsSync(codeCandidate)) {
    abs = codeCandidate;
  }
  if (
    isProtectedRulePath(abs, { baseDir: docRoot, globalRoots }) ||
    (codeRepoRoot && isProtectedRulePath(abs, { baseDir: codeRepoRoot, globalRoots }))
  ) {
    return { protected: true, path: filePart };
  }
  try {
    const buf = fs.readFileSync(abs);
    const sha12 = sha256Hex(buf).slice(0, 12);
    return { kind: 'file', path: filePart, expected_sha: sha12, raw: `${filePart}@${sha12}`, label: filePart };
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { kind: 'file', path: filePart, expected_sha: 'ABSENT', raw: `${filePart}@ABSENT`, label: filePart };
    }
    return { error: `Unable to read evidence ${filePart}: ${err.code || err.message}` };
  }
}

function buildFreezeItems(rawItems, docRoot, codeRepoRoot, globalRoots) {
  const items = [];
  const seenIds = new Set();
  for (let i = 0; i < rawItems.length; i++) {
    const raw = rawItems[i];
    if (!raw || typeof raw !== 'object') {
      return { errorCode: 'INVALID_PLAN', error: `Plan item #${i + 1} must be an object` };
    }
    const id = String(raw.id || `C${i + 1}`).trim();
    if (seenIds.has(id)) {
      return { errorCode: 'INVALID_PLAN', error: `Duplicate plan item id: ${id}` };
    }
    seenIds.add(id);
    const rawTargets = Array.isArray(raw.targets) ? raw.targets : [];
    const rawEvs = Array.isArray(raw.evidences) ? raw.evidences : [];
    if (rawTargets.length === 0) {
      return { errorCode: 'INVALID_PLAN', error: `Plan item ${id} requires at least one target` };
    }
    const built = snapshotItemDeps(id, rawTargets, rawEvs, docRoot, codeRepoRoot, globalRoots);
    if (built.error) {
      return built;
    }
    items.push({
      id,
      title: String(raw.title || raw.summary || id).trim(),
      temporality: raw.temporality === '固定历史快照' ? '固定历史快照' : '现状核实',
      targets: built.targets,
      evidences: built.evidences,
      handoff_todos: Array.isArray(raw.handoff_todos)
        ? raw.handoff_todos.map((x) => String(x).trim()).filter(Boolean)
        : [],
      approved_removals: Array.isArray(raw.approved_removals)
        ? raw.approved_removals.map((x) => String(x).trim()).filter(Boolean)
        : [],
    });
  }
  return { items };
}

function snapshotItemDeps(id, rawTargets, rawEvs, docRoot, codeRepoRoot, globalRoots) {
  const targets = [];
  for (const t of rawTargets) {
    const tPath = typeof t === 'string' ? t.trim() : String(t?.path || '').trim();
    if (!tPath) {
      return { errorCode: 'INVALID_PLAN', error: `Empty target in ${id}` };
    }
    const snap = snapshotLockTarget(tPath, docRoot, globalRoots);
    if (snap.protected) {
      return { errorCode: 'PROTECTED_RULE_TARGET', error: `Protected target refused: ${tPath}` };
    }
    if (snap.outOfBounds) {
      return { errorCode: 'INVALID_PLAN', error: `Target path escapes targetDir: ${tPath}` };
    }
    if (snap.error) {
      return { errorCode: 'ENTRY_UNREADABLE', error: snap.error };
    }
    targets.push(snap);
  }
  const evidences = [];
  for (const ev of rawEvs) {
    const snap = snapshotLockEvidence(ev, docRoot, codeRepoRoot, globalRoots);
    if (snap.protected) {
      return { errorCode: 'PROTECTED_RULE_TARGET', error: `Protected evidence refused: ${snap.path}` };
    }
    if (snap.error) {
      return { errorCode: 'ENTRY_UNREADABLE', error: snap.error };
    }
    evidences.push(snap);
  }
  return { targets, evidences };
}

function renderDecisionCard(lockObj) {
  const blocks = [`# 活文档变更决策卡（${lockObj.lock_id}）`];
  for (const item of lockObj.items) {
    const targetNames = item.targets.map((t) => t.path).join('、');
    const actionLabel = item.targets.every((t) => !t.exists) ? '新增' : '更新';
    const evLabels = item.evidences.map((e) => e.label || e.path || e.repo || '口述依据').join('、') || '待补依据';
    const todoLabel = item.handoff_todos.length > 0 ? item.handoff_todos.join('、') : '无';
    blocks.push(
      [
        `- **[${item.id}]** ${item.title}`,
        `  - 涉及文档：${targetNames}`,
        `  - 变动方式：${actionLabel}（${item.temporality}）`,
        `  - 关键依据：${evLabels}`,
        `  - 关联待办：${todoLabel}`,
      ].join('\n'),
    );
  }
  return `${blocks.join('\n\n')}\n`;
}

function hasSymlinkBelowRoot(realRootAbs, relSubPath) {
  const segs = toPosix(relSubPath).split('/').filter(Boolean);
  let cur = path.resolve(realRootAbs);
  for (const seg of segs) {
    cur = path.join(cur, seg);
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) {
        return true;
      }
    } catch {
      // Non-existent trailing segment is safe
    }
  }
  return false;
}

function getRelativeInside(parentAbs, childAbs) {
  const rel = path.relative(path.resolve(parentAbs), path.resolve(childAbs));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  return rel;
}

function isScratchDirSafe(scratchDir, docRoot, globalRoots) {
  if (isProtectedRulePath(scratchDir, { baseDir: docRoot, includeGit: true, globalRoots })) {
    return false;
  }
  if (hasSymlinkBelowRoot(docRoot, '.scratch')) {
    return false;
  }
  return isContainedInRoot(scratchDir, docRoot);
}

function findScratchRel(outAbs, rawTargetDir, realScratch) {
  const direct =
    getRelativeInside(path.join(rawTargetDir, '.scratch'), outAbs) ||
    getRelativeInside(realScratch, outAbs);
  if (direct) {
    return direct;
  }
  for (const candTmp of ['/tmp', os.tmpdir()]) {
    const tmpRel = getRelativeInside(candTmp, outAbs);
    if (!tmpRel) {
      continue;
    }
    const realTmp = resolveDeepPath(candTmp);
    if (!hasSymlinkBelowRoot(realTmp, tmpRel)) {
      const viaTmp = getRelativeInside(realScratch, path.join(realTmp, tmpRel));
      if (viaTmp) {
        return viaTmp;
      }
    }
  }
  return null;
}

function resolveTmpFreezeOut(outAbs, docRoot, globalRoots) {
  const tmpRoots = ['/tmp', os.tmpdir(), resolveDeepPath('/tmp'), resolveDeepPath(os.tmpdir())];
  for (const candTmp of tmpRoots) {
    const rel = getRelativeInside(candTmp, outAbs);
    if (!rel) {
      continue;
    }
    const realTmp = resolveDeepPath(candTmp);
    const realTarget = path.join(realTmp, rel);
    const safe =
      !hasSymlinkBelowRoot(realTmp, rel) &&
      isContainedInRoot(realTarget, realTmp) &&
      !isProtectedRulePath(realTarget, { baseDir: docRoot, includeGit: true, globalRoots });
    if (safe) {
      return { outAbs: realTarget };
    }
  }
  return null;
}

function resolveFreezeOutPath(outFlag, docRoot, rawTargetDir, lockId, globalRoots) {
  const realScratch = path.join(docRoot, '.scratch');
  const outAbs = outFlag ? path.resolve(outFlag) : path.join(realScratch, `${lockId}.lock.json`);
  if (isProtectedRulePath(outAbs, { baseDir: docRoot, includeGit: true, globalRoots })) {
    return { errorCode: 'PROTECTED_RULE_TARGET', error: `Refused protected freeze output path: ${outFlag || outAbs}` };
  }
  const scratchSafe = isScratchDirSafe(realScratch, docRoot, globalRoots);
  if (!outFlag) {
    if (!scratchSafe || hasSymlinkBelowRoot(realScratch, `${lockId}.lock.json`)) {
      return { errorCode: 'PROTECTED_RULE_TARGET', error: 'Refused symlinked or escaping .scratch directory' };
    }
    return { outAbs };
  }
  const scratchRel = findScratchRel(outAbs, rawTargetDir, realScratch);
  if (scratchRel) {
    const realTarget = path.join(realScratch, scratchRel);
    const ok =
      scratchSafe &&
      !hasSymlinkBelowRoot(realScratch, scratchRel) &&
      isContainedInRoot(realTarget, realScratch) &&
      isContainedInRoot(realTarget, docRoot) &&
      !isProtectedRulePath(realTarget, { baseDir: docRoot, includeGit: true, globalRoots });
    if (!ok) {
      return { errorCode: 'PROTECTED_RULE_TARGET', error: 'Refused symlinked or escaping .scratch output path' };
    }
    return { outAbs: realTarget };
  }
  const inTarget =
    path.resolve(outAbs) === path.resolve(rawTargetDir) ||
    path.resolve(outAbs) === path.resolve(docRoot) ||
    Boolean(getRelativeInside(rawTargetDir, outAbs)) ||
    Boolean(getRelativeInside(docRoot, outAbs)) ||
    isContainedInRoot(outAbs, docRoot);
  if (inTarget) {
    return {
      errorCode: 'INVALID_OUT_PATH',
      error: `--out inside targetDir must stay under safe .scratch/: ${outFlag}`,
    };
  }
  const tmpRes = resolveTmpFreezeOut(outAbs, docRoot, globalRoots);
  if (tmpRes) {
    return tmpRes;
  }
  return { errorCode: 'INVALID_OUT_PATH', error: `--out must stay inside <targetDir>/.scratch/ or /tmp: ${outFlag}` };
}

function snapshotFreezeHandoff(handoff, docRoot, globalRoots) {
  if (!handoff) {
    return { handoffSnap: null };
  }
  const hPath = typeof handoff === 'string' ? handoff.trim() : String(handoff.path || '').trim();
  if (!hPath) {
    return { handoffSnap: null };
  }
  const hs = snapshotLockTarget(hPath, docRoot, globalRoots);
  if (hs.protected) {
    return { errorCode: 'PROTECTED_RULE_TARGET', error: `Protected handoff path refused: ${hPath}` };
  }
  if (hs.outOfBounds) {
    return { errorCode: 'INVALID_PLAN', error: `Target path escapes targetDir: ${hPath}` };
  }
  if (hs.error) {
    return { errorCode: 'ENTRY_UNREADABLE', error: hs.error };
  }
  const hBase = { path: hs.path, pre_sha: hs.pre_sha, pre_lines: hs.pre_lines, pre_bytes: hs.pre_bytes };
  return { handoffSnap: { ...hBase, snapshot_seal: computeHandoffSnapshotSeal(hBase) } };
}

export function runFreeze(options = {}) {
  const { targetDir = '.', plan = '', planData = null, out = '', codeRepo = '', dryRun = false } = options;
  const globalRoots = getGlobalRuleRoots();
  const fail = (code, msg) => ({
    ok: false,
    exitCode: 1,
    error: msg,
    result: { tool_version: TOOL_VERSION, command: 'freeze', verdict: 'failed', error_code: code, error: msg },
  });
  const tRes = resolveTargetDir(targetDir, globalRoots);
  if (tRes.error) {
    return fail(tRes.code, tRes.error);
  }
  const { docRoot } = tRes;
  const cr = resolveCodeRepo(docRoot, codeRepo, globalRoots);
  if (cr.error) {
    return fail(cr.code, cr.error);
  }
  let data = planData;
  if (!data) {
    const readRes = readSafeJsonInput(plan, { baseDir: process.cwd() });
    if (!readRes.ok) {
      return fail(readRes.error_code, readRes.reason);
    }
    data = readRes.data;
  }
  if (!data || typeof data !== 'object') {
    return fail('INVALID_PLAN', 'Freeze plan must be a JSON object with a non-empty items array');
  }
  const schemaErr = validateFreezePlanSchema(data);
  if (schemaErr) {
    return fail(schemaErr.errorCode, schemaErr.error);
  }
  const built = buildFreezeItems(data.items, docRoot, cr.root, globalRoots);
  if (built.error) {
    return fail(built.errorCode, built.error);
  }
  const hRes = snapshotFreezeHandoff(data.handoff, docRoot, globalRoots);
  if (hRes.error) {
    return fail(hRes.errorCode, hRes.error);
  }
  const rawTargetDir = path.resolve(targetDir);
  return commitFreezeLock(data, built.items, hRes.handoffSnap, docRoot, rawTargetDir, out, dryRun, globalRoots, fail);
}

function commitFreezeLock(data, items, handoffSnap, docRoot, rawTargetDir, outFlag, dryRun, globalRoots, fail) {
  const rawProj = String(data.project || path.basename(docRoot) || 'docs');
  const project = rawProj.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'docs';
  const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const shortHex = crypto.randomBytes(3).toString('hex');
  const lockId = `P-${project}-${ymd}-${shortHex}`;
  const outRes = resolveFreezeOutPath(outFlag, docRoot, rawTargetDir, lockId, globalRoots);
  if (outRes.error) {
    return fail(outRes.errorCode, outRes.error);
  }
  const hPath = handoffSnap ? handoffSnap.path : null;
  const sealedItems = items.map((it) => ({ ...it, item_seal: computeLockItemSeal(it, hPath) }));
  const lockObj = {
    lock_version: TOOL_VERSION,
    lock_id: lockId,
    created_at: new Date().toISOString(),
    target_dir: docRoot,
    handoff_snapshot: handoffSnap,
    items: sealedItems,
    lock_seal: computeLockCollectionSeal(lockId, handoffSnap, sealedItems),
  };
  if (!dryRun) {
    try {
      atomicWriteFileSync(outRes.outAbs, `${JSON.stringify(lockObj, null, 2)}\n`, { exclusive: true });
    } catch (err) {
      return fail('LOCK_WRITE_FAILED', `Unable to write lock file: ${err.code || err.message}`);
    }
  }
  return {
    ok: true,
    exitCode: 0,
    result: {
      tool_version: TOOL_VERSION,
      command: 'freeze',
      target_dir: docRoot,
      lock_id: lockId,
      lock_path: dryRun ? null : outRes.outAbs,
      planned_lock_path: outRes.outAbs,
      dry_run: Boolean(dryRun),
      lock: lockObj,
      decision_card_markdown: renderDecisionCard(lockObj),
    },
  };
}

// ---- Subcommand 5: runVerify (Pre-Write Gate + Post-Write 3 Views + Lock Guard) ----

function resolveGitEvidenceRepo(repoSpec, docRoot, codeRepoRoot) {
  if (path.isAbsolute(repoSpec)) {
    return path.resolve(repoSpec);
  }
  if (repoSpec === '.') {
    return codeRepoRoot || docRoot;
  }
  let repoAbs = path.resolve(docRoot, repoSpec);
  if (!fs.existsSync(repoAbs) && codeRepoRoot && fs.existsSync(path.resolve(codeRepoRoot, repoSpec))) {
    repoAbs = path.resolve(codeRepoRoot, repoSpec);
  }
  return repoAbs;
}

function resolveCheckHashPath(specPath, docRoot, codeRepoRoot, isEvidence) {
  let abs = path.isAbsolute(specPath) ? path.resolve(specPath) : path.resolve(docRoot, specPath);
  if (isEvidence && !path.isAbsolute(specPath) && codeRepoRoot && !fs.existsSync(abs)) {
    const codeCand = path.resolve(codeRepoRoot, specPath);
    if (fs.existsSync(codeCand)) {
      abs = codeCand;
    }
  }
  return abs;
}

function readFileHashStatus(abs, expectedSha, base) {
  let st;
  try {
    st = fs.statSync(abs);
  } catch (err) {
    if (err.code === 'ENOENT') {
      const okAbsent = String(expectedSha).toUpperCase() === 'ABSENT';
      return { ...base, actual_sha: 'ABSENT', status: okAbsent ? 'match' : 'drifted', lines: 0, bytes: 0 };
    }
    return { ...base, error: err.code || err.message };
  }
  if (!st.isFile()) {
    return { ...base, exists: true };
  }
  try {
    const buf = fs.readFileSync(abs);
    const sha = sha256Hex(buf);
    const ok = String(expectedSha).toUpperCase() !== 'ABSENT' && sha.startsWith(String(expectedSha).toLowerCase());
    return {
      ...base,
      exists: true,
      actual_sha: sha.slice(0, 12),
      status: ok ? 'match' : 'drifted',
      lines: countLines(decodeUtf8(buf)),
      bytes: buf.length,
    };
  } catch (err) {
    return { ...base, exists: true, error: err.code || err.message };
  }
}

function checkFileHash(specPath, expectedSha, docRoot, codeRepoRoot, globalRoots, isEvidence = false) {
  const abs = resolveCheckHashPath(specPath, docRoot, codeRepoRoot, isEvidence);
  const prot =
    isProtectedRulePath(abs, { baseDir: docRoot, globalRoots }) ||
    (codeRepoRoot ? isProtectedRulePath(abs, { baseDir: codeRepoRoot, globalRoots }) : false);
  const base = {
    path: specPath,
    abs_path: abs,
    expected_sha: expectedSha,
    actual_sha: null,
    status: 'drifted',
    protected_rule_refused: prot,
    exists: false,
    lines: null,
    bytes: null,
  };
  if (prot) {
    return { ...base, status: 'protected' };
  }
  if (!isEvidence && !isTargetInsideDocRoot(abs, docRoot)) {
    return { ...base, status: 'invalid_spec', out_of_bounds: true, error: 'Target path escapes targetDir' };
  }
  if (!VALID_SHA_RE.test(String(expectedSha || ''))) {
    return { ...base, status: 'invalid_spec', error: `Invalid SHA spec: ${expectedSha}` };
  }
  return readFileHashStatus(abs, expectedSha, base);
}

function checkEvidence(ev, docRoot, codeRepoRoot, globalRoots) {
  if (ev.kind === 'verbal') {
    return { ...ev, status: 'match', protected_rule_refused: false };
  }
  if (ev.kind === 'git') {
    const repoAbs = resolveGitEvidenceRepo(ev.repo, docRoot, codeRepoRoot);
    if (isProtectedRulePath(repoAbs, { globalRoots })) {
      return { ...ev, status: 'protected', protected_rule_refused: true };
    }
    const hd = runGitReadOnly(repoAbs, ['rev-parse', '--verify', '-q', 'HEAD']);
    const expSha = String(ev.expected_sha || '').trim().toLowerCase();
    const matched = /^[0-9a-f]{7,40}$/.test(expSha) && hd.ok && hd.stdout.toLowerCase().startsWith(expSha);
    return {
      ...ev,
      actual_sha: hd.ok ? hd.stdout.slice(0, 12) : null,
      status: matched ? 'match' : 'drifted',
      protected_rule_refused: false,
    };
  }
  return { ...ev, ...checkFileHash(ev.path, ev.expected_sha, docRoot, codeRepoRoot, globalRoots, true) };
}

function baseGate(item, s2ById, hasSection2, canonKey) {
  const s2Refs = s2ById.get(item.id) || [];
  const reasons = [...(item.extraGateReasons || [])];
  if (!item.checked && reasons.length === 0) {
    reasons.push('UNCHECKED');
  }
  if (s2Refs.some((x) => !x.checked)) {
    reasons.push('SECTION2_UNCHECKED');
  }
  if (item.annotations.length > 0 || s2Refs.some((x) => x.annotations.length > 0)) {
    reasons.push('HAS_ANNOTATION');
  }
  if (item.targets.length === 0) {
    reasons.push('MISSING_TARGET_SNAPSHOT');
  }
  if (item.evidences.length === 0) {
    reasons.push('MISSING_EVIDENCE_SNAPSHOT');
  }
  if (hasSection2) {
    if (s2Refs.length === 0) {
      reasons.push('SECTION2_MISSING');
    } else if (item.targets.length > 0) {
      const targetKeys = new Set(item.targets.map((t) => canonKey(t.path)));
      const s2PathKeys = new Set(s2Refs.flatMap((x) => (x.paths || []).map(canonKey)));
      const missingInS2 = [...targetKeys].some((k) => !s2PathKeys.has(k));
      const strayExclusive = s2Refs.some(
        (x) => x.refs.length === 1 && (x.paths || []).some((p) => !targetKeys.has(canonKey(p))),
      );
      if (s2PathKeys.size === 0 || missingInS2 || strayExclusive) {
        reasons.push('SECTION2_TARGET_MISMATCH');
      }
    }
  }
  return [...new Set(reasons)];
}

function buildTodoMap(s1) {
  const map = new Map();
  for (const item of s1) {
    for (const todo of item.handoff_todos) {
      if (!map.has(todo)) {
        map.set(todo, []);
      }
      const arr = map.get(todo);
      if (!arr.includes(item.id)) {
        arr.push(item.id);
      }
    }
  }
  return codePointSort([...map.entries()], (pair) => pair[0]);
}

function isValidLockHandoff(h) {
  if (!isPlainObject(h) || typeof h.path !== 'string' || !h.path.trim()) {
    return false;
  }
  if (typeof h.pre_sha !== 'string' || !VALID_SHA_RE.test(h.pre_sha)) {
    return false;
  }
  return typeof h.snapshot_seal === 'string' && h.snapshot_seal === computeHandoffSnapshotSeal(h);
}

function isValidLockEvidence(ev) {
  if (!isPlainObject(ev)) {
    return false;
  }
  if (ev.kind === 'verbal') {
    return true;
  }
  if (ev.kind === 'git') {
    return (
      isNonEmptyString(ev.repo) &&
      typeof ev.expected_sha === 'string' &&
      /^[0-9a-f]{7,40}$/i.test(ev.expected_sha)
    );
  }
  return isNonEmptyString(ev.path) && typeof ev.expected_sha === 'string' && VALID_SHA_RE.test(ev.expected_sha);
}

function parseLockTarget(t) {
  if (!isPlainObject(t) || typeof t.path !== 'string' || !t.path.trim()) {
    return null;
  }
  if (typeof t.pre_sha !== 'string' || !VALID_SHA_RE.test(t.pre_sha)) {
    return null;
  }
  if (!Array.isArray(t.pre_literals) || t.pre_literals.some((x) => typeof x !== 'string')) {
    return null;
  }
  if (typeof t.snapshot_seal !== 'string' || t.snapshot_seal !== computeTargetSnapshotSeal(t)) {
    return null;
  }
  return {
    raw: `${t.path}@${t.pre_sha}`,
    path: t.path,
    pre_sha: t.pre_sha,
    post_sha: t.pre_sha,
    pre_lines: t.pre_lines ?? null,
    pre_bytes: t.pre_bytes ?? null,
    pre_literals: t.pre_literals,
  };
}

function parseLockItem(item, approveSet, skipSet, handoffPath) {
  if (!isPlainObject(item) || !isNonEmptyString(item.id) || !Array.isArray(item.targets) || item.targets.length === 0) {
    return null;
  }
  if (item.temporality !== '现状核实' && item.temporality !== '固定历史快照') {
    return null;
  }
  if (!Array.isArray(item.evidences) || !item.evidences.every(isValidLockEvidence)) {
    return null;
  }
  if (!isOptionalStringArray(item.handoff_todos) || !isOptionalStringArray(item.approved_removals)) {
    return null;
  }
  const targets = [];
  for (const rawTarget of item.targets) {
    const parsedTarget = parseLockTarget(rawTarget);
    if (!parsedTarget) {
      return null;
    }
    targets.push(parsedTarget);
  }
  if (typeof item.item_seal !== 'string' || item.item_seal !== computeLockItemSeal(item, handoffPath)) {
    return null;
  }
  const extraGateReasons = [];
  let checked = true;
  if (skipSet.has(item.id)) {
    checked = false;
    extraGateReasons.push('SKIPPED_BY_FLAG');
  } else if (approveSet.size > 0 && !approveSet.has(item.id)) {
    checked = false;
    extraGateReasons.push('NOT_APPROVED');
  }
  return {
    id: item.id,
    checked,
    title: typeof item.title === 'string' && item.title ? item.title : item.id,
    temporality: item.temporality,
    targets,
    evidences: item.evidences,
    handoff_todos: item.handoff_todos || [],
    annotations: [],
    approved_removals: item.approved_removals || [],
    extraGateReasons,
  };
}

function verifyLockCollectionSeal(lockData, s1) {
  if (!isNonEmptyString(lockData.lock_id) || typeof lockData.lock_seal !== 'string') {
    return false;
  }
  const hSnap = lockData.handoff_snapshot || null;
  if (lockData.lock_seal === computeLockCollectionSeal(lockData.lock_id, hSnap, lockData.items)) {
    return true;
  }
  const hasDupId = s1.some((it) => it.extraGateReasons.includes('DUPLICATE_ITEM_ID'));
  if (!hasDupId) {
    return false;
  }
  const seenSeals = new Set();
  const uniqueItems = lockData.items.filter((it) => {
    if (seenSeals.has(it.item_seal)) {
      return false;
    }
    seenSeals.add(it.item_seal);
    return true;
  });
  return lockData.lock_seal === computeLockCollectionSeal(lockData.lock_id, hSnap, uniqueItems);
}

function loadLockAsParsed(lockData, approveTerms, skipTerms) {
  if (!isPlainObject(lockData) || !Array.isArray(lockData.items) || lockData.items.length === 0) {
    return null;
  }
  if (lockData.handoff_snapshot !== undefined && lockData.handoff_snapshot !== null) {
    if (!isValidLockHandoff(lockData.handoff_snapshot)) {
      return null;
    }
  }
  const handoffPath = lockData.handoff_snapshot ? lockData.handoff_snapshot.path : null;
  const approveSet = new Set(normalizeTerms(approveTerms));
  const skipSet = new Set(normalizeTerms(skipTerms));
  const s1 = [];
  for (const item of lockData.items) {
    const parsedItem = parseLockItem(item, approveSet, skipSet, handoffPath);
    if (!parsedItem) {
      return null;
    }
    s1.push(parsedItem);
  }
  markDuplicateProposalItems(s1);
  if (!verifyLockCollectionSeal(lockData, s1)) {
    return null;
  }
  return {
    isLock: true,
    handoffSnapshot: lockData.handoff_snapshot || null,
    s1,
    s2: [],
    s4: [],
    s5: [],
  };
}

function loadVerifyPlan(proposal, lock, approve, skip, docRoot, globalRoots, fail) {
  if (proposal && lock) {
    return { error: fail('CONFLICTING_INPUTS', 'Cannot combine --proposal and --lock in one verify call') };
  }
  if (proposal) {
    const pAbs = path.resolve(proposal);
    if (isProtectedRulePath(pAbs, { baseDir: docRoot, globalRoots })) {
      return { error: fail('PROTECTED_RULE_TARGET', `Proposal path is protected: ${proposal}`) };
    }
    try {
      return { parsed: parseProposal(decodeUtf8(fs.readFileSync(pAbs))) };
    } catch (err) {
      return { error: fail('ENTRY_UNREADABLE', `Unable to read proposal: ${proposal} (${err.code || err.message})`) };
    }
  }
  if (lock) {
    const res = readSafeJsonInput(lock, { baseDir: process.cwd() });
    if (!res.ok) {
      return { error: fail(res.error_code, res.reason) };
    }
    const parsed = loadLockAsParsed(res.data, approve, skip);
    if (!parsed) {
      return { error: fail('INPUT_INVALID', 'Invalid lock JSON schema') };
    }
    return { parsed };
  }
  return { parsed: null };
}

function collectPreWriteItems(parsed, vCtx, initialProt) {
  const executable = [];
  const skipped = [];
  let checkedProt = initialProt;
  for (const item of parsed.s1) {
    const evaluated = evaluatePreWriteItem(item, vCtx);
    if (evaluated.checkedProt) {
      checkedProt = true;
    }
    if (evaluated.reasons.length === 0) {
      executable.push({
        id: item.id,
        title: item.title,
        temporality: item.temporality,
        targets: item.targets.map((t) => t.path),
        handoff_todos: item.handoff_todos,
      });
    } else {
      skipped.push({
        id: item.id,
        title: item.title,
        reasons: evaluated.reasons,
        target_checks: evaluated.tChks,
        evidence_checks: evaluated.eChks,
      });
    }
  }
  return { executable, skipped, checkedProt };
}

function isSection4TargetSafe(t, docRoot, globalRoots) {
  const abs = path.resolve(docRoot, t.path);
  if (isProtectedRulePath(abs, { baseDir: docRoot, globalRoots })) {
    return false;
  }
  return isTargetInsideDocRoot(abs, docRoot);
}

function runVerifyPreWrite(vCtx) {
  const { parsed, expectSpecs, evidenceSpecs, docRoot, codeRepoRoot, globalRoots, mkVer } = vCtx;
  const directExp = expectSpecs.map((sp) => checkFileHash(sp.path, sp.pre_sha, docRoot, codeRepoRoot, globalRoots));
  const directEv = evidenceSpecs.map((ev) => checkEvidence(ev, docRoot, codeRepoRoot, globalRoots));
  const directOk = ![...directExp, ...directEv].some((c) => c.status !== 'match');
  if (!parsed) {
    const hasDirect = directExp.length > 0 || directEv.length > 0;
    return mkVer(hasDirect && directOk, {
      expect_checks: directExp,
      evidence_checks: directEv,
      executable_items: [],
      skipped_items: [],
      eligible_handoff_todos: [],
      approved_section4_items: [],
      approved_rule_cards: [],
    });
  }
  const handoffChk = parsed.handoffSnapshot
    ? checkFileHash(parsed.handoffSnapshot.path, parsed.handoffSnapshot.pre_sha, docRoot, codeRepoRoot, globalRoots)
    : null;
  const { executable, skipped, checkedProt } = collectPreWriteItems(
    parsed,
    vCtx,
    handoffChk?.status === 'protected',
  );
  const execSet = new Set(executable.map((x) => x.id));
  const eligibleTodos =
    !handoffChk || handoffChk.status === 'match'
      ? buildTodoMap(parsed.s1)
          .filter(([, ids]) => ids.every((id) => execSet.has(id)))
          .map(([todo]) => todo)
      : [];
  const approvedS4 = parsed.s4
    .filter(
      (d) =>
        d.checked &&
        d.annotations.length === 0 &&
        d.targets.every((t) => isSection4TargetSafe(t, docRoot, globalRoots)),
    )
    .map((d) => ({ id: d.id, title: d.title }));
  const approvedR = parsed.s5
    .filter((r) => r.checked && r.annotations.length === 0)
    .map((r) => ({ id: r.id, title: r.title }));
  return mkVer(directOk && !checkedProt && !handoffChk?.out_of_bounds && executable.length > 0, {
    handoff_snapshot: handoffChk,
    expect_checks: directExp,
    evidence_checks: directEv,
    executable_items: executable,
    skipped_items: skipped,
    eligible_handoff_todos: eligibleTodos,
    approved_section4_items: approvedS4,
    approved_rule_cards: approvedR,
  });
}

function evaluatePreWriteItem(item, vCtx) {
  const { docRoot, codeRepoRoot, globalRoots, s2ById, hasSection2, canonKey } = vCtx;
  const reasons = baseGate(item, s2ById, hasSection2, canonKey);
  const addReason = (r) => {
    if (!reasons.includes(r)) {
      reasons.push(r);
    }
  };
  let checkedProt = false;
  const tChks = item.targets.map((t) => checkFileHash(t.path, t.pre_sha, docRoot, codeRepoRoot, globalRoots));
  for (const tc of tChks) {
    if (tc.status === 'protected') {
      addReason('PROTECTED_TARGET');
      if (item.checked) {
        checkedProt = true;
      }
    } else if (tc.status !== 'match') {
      addReason('TARGET_DRIFTED');
    }
  }
  const eChks = item.evidences.map((ev) => checkEvidence(ev, docRoot, codeRepoRoot, globalRoots));
  for (const ec of eChks) {
    if (ec.status === 'protected') {
      addReason('PROTECTED_TARGET');
      if (item.checked) {
        checkedProt = true;
      }
    } else if (item.temporality !== '固定历史快照' && ec.status !== 'match') {
      addReason('EVIDENCE_DRIFTED');
    }
  }
  return { reasons, tChks, eChks, checkedProt };
}

function buildCheckErrorsByFile(checkResult, canonKey) {
  const map = new Map();
  const add = (fileSpec, entry) => {
    for (const part of String(fileSpec || '').split(', ')) {
      const trimmed = part.trim();
      if (!trimmed || trimmed === '.') {
        continue;
      }
      const k = canonKey(trimmed);
      if (!map.has(k)) {
        map.set(k, []);
      }
      map.get(k).push(entry);
    }
  };
  for (const e of checkResult.errors || []) {
    add(e.file, e);
  }
  for (const w of checkResult.warnings || []) {
    if (w.code === 'UNKNOWN_CONTRACT_ROLE') {
      add(w.file, w);
    }
  }
  return map;
}

function literalMatchesPostToken(postToken, expectedLit) {
  if (typeof postToken !== 'string' || typeof expectedLit !== 'string') {
    return false;
  }
  if (postToken === expectedLit) {
    return true;
  }
  const escaped = expectedLit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const boundaryRe = new RegExp(`(?<![A-Za-z0-9_./:-])${escaped}(?![A-Za-z0-9_./:-])`);
  return boundaryRe.test(postToken);
}

function checkLiteralLossForFile(absPath, preLiterals, allowedRemovals, docRoot, globalRoots) {
  if (!Array.isArray(preLiterals) || preLiterals.length === 0) {
    return [];
  }
  if (isProtectedRulePath(absPath, { baseDir: docRoot, globalRoots })) {
    return [];
  }
  let postLiterals = [];
  try {
    postLiterals = extractHardLiterals(decodeUtf8(fs.readFileSync(absPath)));
  } catch (err) {
    if (err.code !== 'ENOENT') {
      return [];
    }
    postLiterals = [];
  }
  const missing = [];
  for (const lit of preLiterals) {
    const stillPresent = postLiterals.some((p) => literalMatchesPostToken(p, lit));
    if (stillPresent) {
      continue;
    }
    const allowed = allowedRemovals.some((rem) => lit === rem || literalMatchesPostToken(lit, rem));
    if (!allowed) {
      missing.push(lit);
    }
  }
  return missing;
}

function createBucketGetter(buckets, checkErrorsByFile, canonKey) {
  return (specPath, role, chk) => {
    const k = canonKey(specPath);
    if (!buckets.has(k)) {
      const fileErrs = checkErrorsByFile.get(k) || [];
      buckets.set(k, {
        path: specPath,
        role,
        expected_sha: chk.expected_sha,
        actual_sha: chk.actual_sha,
        write_ok: chk.status === 'match',
        check_ok: fileErrs.length === 0,
        check_errors: fileErrs,
        protected_rule_refused: chk.protected_rule_refused,
        unauthorized_write: false,
        undeclared_literal_losses: [],
        lines: chk.lines,
        bytes: chk.bytes,
        delta_lines: chk.delta_lines ?? null,
        delta_bytes: chk.delta_bytes ?? null,
        linked_items: [],
        written_drifts: [],
      });
    }
    return buckets.get(k);
  };
}

function buildPlanTargetMeta(parsed, canonKey) {
  const meta = new Map();
  for (const item of parsed?.s1 || []) {
    for (const t of item.targets) {
      const k = canonKey(t.path);
      if (!meta.has(k)) {
        meta.set(k, t);
      }
    }
  }
  if (parsed?.handoffSnapshot?.path) {
    const hk = canonKey(parsed.handoffSnapshot.path);
    if (!meta.has(hk)) {
      meta.set(hk, parsed.handoffSnapshot);
    }
  }
  return meta;
}

function initAfterState(vCtx, checkOut) {
  const { expectSpecs, evidenceSpecs, docRoot, codeRepoRoot, globalRoots, canonKey, parsed, retiredTerms } = vCtx;
  const checkErrorsByFile = buildCheckErrorsByFile(checkOut.result, canonKey);
  const planTargetMeta = buildPlanTargetMeta(parsed, canonKey);
  const expectByKey = new Map();
  const expectChecks = [];
  const deltas = [];
  const buckets = new Map();
  const getBucket = createBucketGetter(buckets, checkErrorsByFile, canonKey);
  for (const sp of expectSpecs) {
    const k = canonKey(sp.path);
    const meta = planTargetMeta.get(k);
    const preLines = sp.pre_lines ?? meta?.pre_lines ?? null;
    const preBytes = sp.pre_bytes ?? meta?.pre_bytes ?? null;
    const chk = checkFileHash(sp.path, sp.post_sha, docRoot, codeRepoRoot, globalRoots);
    const dl = preLines !== null && chk.lines !== null ? chk.lines - preLines : null;
    const db = preBytes !== null && chk.bytes !== null ? chk.bytes - preBytes : null;
    const rec = {
      ...chk,
      pre_sha: sp.pre_sha,
      post_sha: sp.post_sha,
      has_explicit_pre: Boolean(sp.has_explicit_pre),
      delta_lines: dl,
      delta_bytes: db,
    };
    expectByKey.set(k, rec);
    expectChecks.push(rec);
    deltas.push({ path: sp.path, lines: chk.lines, bytes: chk.bytes, delta_lines: dl, delta_bytes: db });
    getBucket(sp.path, 'written', rec);
  }
  const directEv = evidenceSpecs.map((ev) => checkEvidence(ev, docRoot, codeRepoRoot, globalRoots));
  const treeCheckErrors = (checkOut.result.errors || []).filter((e) => !e.file || e.file === '.');
  const globalCheckFailed =
    (checkOut.result.errors || []).length > 0 || (checkOut.result.identity_unconfirmed_count || 0) > 0;
  return {
    expectByKey,
    expectChecks,
    deltas,
    buckets,
    getBucket,
    directEv,
    retiredTerms,
    treeCheckErrors,
    globalCheckFailed,
    anyEvDrift: directEv.some((e) => e.status !== 'match'),
    anyProt: expectChecks.some((c) => c.status === 'protected') || directEv.some((e) => e.status === 'protected'),
    anyItemFailed: false,
    anyUnauthorized: false,
    view1Items: [],
    allowedTargetKeys: new Set(),
  };
}

function evaluateAfterItem(item, vCtx, st) {
  const { docRoot, codeRepoRoot, globalRoots, s2ById, hasSection2, canonKey } = vCtx;
  const gate = baseGate(item, s2ById, hasSection2, canonKey);
  if (gate.length === 0) {
    for (const t of item.targets) {
      st.allowedTargetKeys.add(canonKey(t.path));
    }
  }
  const writtenCount = item.targets.filter((t) => st.expectByKey.has(canonKey(t.path))).length;
  const allWritten = gate.length === 0 && item.targets.length > 0 && writtenCount === item.targets.length;
  const partialWritten = gate.length === 0 && writtenCount > 0 && writtenCount < item.targets.length;
  const isWritten = allWritten || partialWritten;
  const evRes = item.evidences.map((ev) => checkEvidence(ev, docRoot, codeRepoRoot, globalRoots));
  const driftedEvs =
    item.temporality === '固定历史快照' ? [] : evRes.filter((e) => e.status !== 'match').map((e) => e.raw);
  if (isWritten && evRes.some((e) => e.status === 'protected')) {
    st.anyProt = true;
  }
  const reasons = [...gate];
  if (partialWritten) {
    reasons.push('PARTIAL_TARGET_UNWRITTEN');
  }
  const allowedRemovals = [...st.retiredTerms, ...(item.approved_removals || [])];
  for (const t of item.targets) {
    attachAfterTarget(t, item, gate, isWritten, driftedEvs, allowedRemovals, reasons, vCtx, st);
  }
  if (isWritten) {
    if (st.treeCheckErrors.length > 0) {
      reasons.push('CHECK_FAILED');
    }
    if (driftedEvs.length > 0) {
      reasons.push('EVIDENCE_DRIFTED');
      st.anyEvDrift = true;
    }
    const status = reasons.length > 0 ? 'failed' : 'verified';
    if (status === 'failed') {
      st.anyItemFailed = true;
    }
    st.view1Items.push({ id: item.id, title: item.title, status, reasons: [...new Set(reasons)] });
  } else {
    st.view1Items.push({
      id: item.id,
      title: item.title,
      status: 'skipped',
      reasons: gate.length > 0 ? gate : ['NOT_WRITTEN'],
    });
  }
}

function attachAfterTarget(t, item, gate, isWritten, driftedEvs, allowedRemovals, reasons, vCtx, st) {
  const { docRoot, codeRepoRoot, globalRoots, canonKey } = vCtx;
  const expRec = st.expectByKey.get(canonKey(t.path));
  if (expRec) {
    const b = st.getBucket(t.path, 'written', expRec);
    if (!b.linked_items.includes(item.id)) {
      b.linked_items.push(item.id);
    }
    if (isWritten) {
      if (expRec.status !== 'match') {
        reasons.push(expRec.status === 'protected' ? 'PROTECTED_TARGET' : 'TARGET_MISMATCH');
      }
      if (!preShaMatchesRecord(t.pre_sha, expRec.pre_sha, expRec.has_explicit_pre)) {
        reasons.push('TARGET_MISMATCH');
      }
      if (!b.check_ok) {
        reasons.push('CHECK_FAILED');
      }
      b.written_drifts.push(...driftedEvs);
      if (Array.isArray(t.pre_literals) && t.pre_literals.length > 0) {
        const losses = checkLiteralLossForFile(expRec.abs_path, t.pre_literals, allowedRemovals, docRoot, globalRoots);
        for (const lit of losses) {
          if (!b.undeclared_literal_losses.includes(lit)) {
            b.undeclared_literal_losses.push(lit);
          }
        }
        if (losses.length > 0) {
          reasons.push('UNDECLARED_LITERAL_LOSS');
        }
      }
    }
    return;
  }
  const unt = checkFileHash(t.path, t.pre_sha, docRoot, codeRepoRoot, globalRoots);
  if (unt.status === 'protected') {
    if (item.checked) {
      st.anyProt = true;
    }
    return;
  }
  const role = !isWritten ? 'untouched_skipped' : 'untouched';
  const b = st.getBucket(t.path, role, unt);
  if (!b.linked_items.includes(item.id)) {
    b.linked_items.push(item.id);
  }
  if (isWritten && unt.status !== 'match') {
    reasons.push('TARGET_MISMATCH');
  }
}

function evaluateAfterHandoffStatus(handoffSnapshot, eligibleCount, vCtx, st) {
  const { docRoot, codeRepoRoot, globalRoots, canonKey } = vCtx;
  if (!handoffSnapshot) {
    return { hStatus: 'none', handoffError: null };
  }
  const hPath = handoffSnapshot.path;
  const hk = canonKey(hPath);
  const hAbs = path.resolve(docRoot, hPath);
  if (isProtectedRulePath(hAbs, { baseDir: docRoot, globalRoots })) {
    st.anyProt = true;
    return { hStatus: 'protected', handoffError: 'PROTECTED_TARGET' };
  }
  if (!isTargetInsideDocRoot(hAbs, docRoot)) {
    return { hStatus: 'drifted', handoffError: 'HANDOFF_DRIFTED' };
  }
  if (st.expectByKey.has(hk)) {
    const hRec = st.expectByKey.get(hk);
    if (hRec.status !== 'match' || !preShaMatchesRecord(handoffSnapshot.pre_sha, hRec.pre_sha, hRec.has_explicit_pre)) {
      return { hStatus: 'drifted', handoffError: 'HANDOFF_DRIFTED' };
    }
    if (eligibleCount === 0 && !shasMatch(handoffSnapshot.pre_sha, hRec.post_sha)) {
      const hb = st.buckets.get(hk);
      if (hb) {
        hb.unauthorized_write = true;
      }
      return { hStatus: 'unauthorized_write', handoffError: 'UNAUTHORIZED_HANDOFF_WRITE' };
    }
    return { hStatus: 'updated', handoffError: null };
  }
  const hChk = checkFileHash(hPath, handoffSnapshot.pre_sha, docRoot, codeRepoRoot, globalRoots);
  if (hChk.status === 'protected') {
    st.anyProt = true;
    return { hStatus: 'protected', handoffError: 'PROTECTED_TARGET' };
  }
  if (hChk.status !== 'match') {
    return { hStatus: 'drifted', handoffError: 'HANDOFF_DRIFTED' };
  }
  return { hStatus: 'match', handoffError: null };
}

function evaluateAfterHandoffAndTodos(vCtx, st) {
  const { parsed } = vCtx;
  if (!parsed) {
    return { view3Todos: [], handoffError: null };
  }
  const v1ById = new Map();
  for (const entry of st.view1Items) {
    if (!v1ById.has(entry.id)) {
      v1ById.set(entry.id, []);
    }
    v1ById.get(entry.id).push(entry);
  }
  const isIdVerified = (id) => {
    const entries = v1ById.get(id) || [];
    return entries.length > 0 && entries.every((entry) => entry.status === 'verified');
  };
  const todoEntries = buildTodoMap(parsed.s1);
  const eligibleCount = st.globalCheckFailed
    ? 0
    : todoEntries.filter(([, ids]) => ids.every(isIdVerified)).length;
  const { hStatus, handoffError } = evaluateAfterHandoffStatus(
    parsed.handoffSnapshot,
    eligibleCount,
    vCtx,
    st,
  );
  const view3Todos = todoEntries.map(([todo, ids]) => {
    const ready =
      !st.globalCheckFailed &&
      ids.every(isIdVerified) &&
      hStatus !== 'drifted' &&
      hStatus !== 'protected' &&
      hStatus !== 'unauthorized_write';
    return {
      todo,
      linked_items: ids,
      handoff_snapshot_status: hStatus,
      status: ready ? (hStatus === 'updated' ? 'closed' : 'ready_to_close') : 'blocked',
    };
  });
  return { view3Todos, handoffError };
}

function computeAfterVerdict(vCtx, st, view2Files, handoffError, checkVerdict) {
  const hasVerified = !vCtx.parsed || st.view1Items.some((i) => i.status === 'verified');
  const allFilesOk = view2Files.every(
    (f) =>
      f.role === 'untouched_skipped' ||
      (f.write_ok &&
        f.check_ok &&
        !f.protected_rule_refused &&
        !f.unauthorized_write &&
        f.undeclared_literal_losses.length === 0),
  );
  const coreOk =
    !st.anyItemFailed &&
    hasVerified &&
    allFilesOk &&
    !st.anyEvDrift &&
    !st.anyProt &&
    !st.anyUnauthorized &&
    !handoffError;
  if (coreOk && checkVerdict === 'full_pass') {
    return 'passed';
  }
  if (coreOk && checkVerdict === 'partial_pass') {
    return 'partial_pass';
  }
  return 'failed';
}

function runVerifyAfter(vCtx, checkOpts) {
  const checkOut = runCheck(checkOpts);
  const st = initAfterState(vCtx, checkOut);
  for (const item of vCtx.parsed?.s1 || []) {
    evaluateAfterItem(item, vCtx, st);
  }
  const handoffKey = vCtx.parsed?.handoffSnapshot ? vCtx.canonKey(vCtx.parsed.handoffSnapshot.path) : null;
  if (vCtx.parsed) {
    for (const [k, b] of st.buckets.entries()) {
      if (b.role === 'written' && k !== handoffKey && !st.allowedTargetKeys.has(k)) {
        b.unauthorized_write = true;
        st.anyUnauthorized = true;
      }
    }
  }
  const { view3Todos, handoffError } = evaluateAfterHandoffAndTodos(vCtx, st);
  const view2Files = [...st.buckets.values()].map(({ written_drifts, ...bucket }) => {
    const drifts = [...new Set(written_drifts)];
    return { ...bucket, evidence_valid: drifts.length === 0, drifted_evidences: drifts };
  });
  const finalVerdict = computeAfterVerdict(vCtx, st, view2Files, handoffError, checkOut.result.verdict);
  const errorCode = st.anyUnauthorized ? 'UNAUTHORIZED_TARGET_WRITE' : handoffError || null;
  return {
    ok: finalVerdict === 'passed',
    exitCode: finalVerdict === 'passed' ? 0 : finalVerdict === 'partial_pass' ? 2 : 1,
    result: {
      tool_version: TOOL_VERSION,
      command: 'verify',
      mode: 'after',
      target_dir: vCtx.docRoot,
      verdict: finalVerdict,
      ...(errorCode ? { error_code: errorCode } : {}),
      check: checkOut.result,
      deltas: st.deltas,
      expect_checks: st.expectChecks,
      evidence_checks: st.directEv,
      views: { view1_items: st.view1Items, view2_files: view2Files, view3_handoff_todos: view3Todos },
    },
  };
}

function parseVerifyDirectSpecs(expect, evidence, fail) {
  const expectSpecs = [];
  for (const raw of Array.isArray(expect) ? expect : expect ? [expect] : []) {
    const spec = parseExpectSpec(raw);
    if (!spec) {
      return { error: fail('INVALID_SPEC', `Invalid --expect spec: ${raw}`) };
    }
    expectSpecs.push(spec);
  }
  const evidenceSpecs = [];
  for (const raw of Array.isArray(evidence) ? evidence : evidence ? [evidence] : []) {
    const spec = parseEvidenceSpec(raw);
    if (!spec) {
      return { error: fail('INVALID_SPEC', `Invalid --evidence spec: ${raw}`) };
    }
    evidenceSpecs.push(spec);
  }
  return { expectSpecs, evidenceSpecs };
}

function buildSection2Index(parsed) {
  const s2ById = new Map();
  for (const s2i of parsed?.s2 || []) {
    for (const ref of s2i.refs) {
      if (!s2ById.has(ref)) {
        s2ById.set(ref, []);
      }
      s2ById.get(ref).push(s2i);
    }
  }
  return s2ById;
}

function createVerifyContext(docRoot, codeRepoRoot, globalRoots, loaded, specs, retired, mode) {
  return {
    docRoot,
    codeRepoRoot,
    globalRoots,
    parsed: loaded.parsed,
    expectSpecs: specs.expectSpecs,
    evidenceSpecs: specs.evidenceSpecs,
    s2ById: buildSection2Index(loaded.parsed),
    hasSection2: Boolean(loaded.parsed?.s2?.length),
    retiredTerms: normalizeTerms(retired),
    canonKey: (p) => toPosix(path.resolve(docRoot, p)),
    mkVer: (ok, body) => ({
      ok,
      exitCode: ok ? 0 : 1,
      result: {
        tool_version: TOOL_VERSION,
        command: 'verify',
        mode,
        target_dir: docRoot,
        verdict: ok ? 'passed' : 'failed',
        ...body,
      },
    }),
  };
}

function makeVerifyFail(targetDir, mode) {
  return (code, msg) => ({
    ok: false,
    exitCode: 1,
    error: msg,
    result: {
      tool_version: TOOL_VERSION,
      command: 'verify',
      mode,
      target_dir: path.resolve(targetDir),
      verdict: 'failed',
      error_code: code,
      error: msg,
    },
  });
}

export function runVerify(options = {}) {
  const targetDir = options.targetDir ?? '.';
  const after = Boolean(options.after);
  const globalRoots = getGlobalRuleRoots();
  const mode = after ? 'after' : 'pre_write';
  const fail = makeVerifyFail(targetDir, mode);
  const tRes = resolveTargetDir(targetDir, globalRoots);
  if (tRes.error) {
    return fail(tRes.code, tRes.error);
  }
  const { docRoot } = tRes;
  const cr = resolveCodeRepo(docRoot, options.codeRepo || '', globalRoots);
  if (cr.error) {
    return fail(cr.code, cr.error);
  }
  const loaded = loadVerifyPlan(
    options.proposal || '',
    options.lock || '',
    options.approve || [],
    options.skip || [],
    docRoot,
    globalRoots,
    fail,
  );
  if (loaded.error) {
    return loaded.error;
  }
  const specs = parseVerifyDirectSpecs(options.expect || [], options.evidence || [], fail);
  if (specs.error) {
    return specs.error;
  }
  const vCtx = createVerifyContext(docRoot, cr.root, globalRoots, loaded, specs, options.retired || [], mode);
  if (!after) {
    return runVerifyPreWrite(vCtx);
  }
  return runVerifyAfter(vCtx, {
    targetDir: docRoot,
    scope: options.scope || '',
    archiveDirs: options.archiveDirs || [],
    codeRepo: options.codeRepo || '',
    retired: options.retired || [],
    maxScan: options.maxScan ?? DEFAULT_MAX_SCAN,
  });
}

// ---- Human-Readable Formatters & Strict CLI Entrypoint ----

function formatInventoryText(r) {
  const t = r.tree_summary;
  const lines = [
    `# waa-neat-freak doc-tool v${r.tool_version} — inventory`,
    `target_dir=${r.target_dir}`,
    `coverage=${r.coverage}${r.coverage_gaps.length ? ` (${r.coverage_gaps.join(', ')})` : ''}`,
    `scanned_doc_count=${r.scanned_doc_count} displayed_doc_count=${r.displayed_doc_count} ` +
      `display_truncated=${r.display_truncated}`,
    `excluded_rule_count=${r.excluded_rule_count} archive_file_count=${r.archive_file_count} ` +
      `unreadable_dirs=${r.unreadable_dirs}`,
  ];
  if (t) {
    lines.push(
      `topology=${t.doc_topology} trunk=${t.trunk_count} branch=${t.branch_count} ledger=${t.ledger_count} ` +
        `single=${t.single_count} live_handoff=${t.live_handoff_count} untagged=${t.untagged_doc_count} ` +
        `unconfirmed=${t.identity_unconfirmed_count}`,
    );
  }
  lines.push('', '## code-repo');
  lines.push(
    r.code_repo
      ? `mode=${r.code_repo.mode} branch=${r.code_repo.branch} head_sha=${r.code_repo.head_sha} ` +
          `status_entries=${r.code_repo.status_entries} changes_source=${r.code_repo.changes_source}`
      : 'none',
  );
  lines.push('', '## handoffs', ...(r.handoffs.length ? r.handoffs : ['(none)']));
  if (r.stale_copy_candidates?.length) {
    lines.push('', '## stale_copy_candidates', ...r.stale_copy_candidates);
  }
  lines.push(
    '',
    '## docs',
    ...r.docs
      .slice(0, r.displayed_doc_count)
      .map(
        (d) =>
          `${d.path}\trole=${d.role}\tsource=${d.role_source}` +
          `\tbaseline=${d.has_baseline}\tsha256_12=${d.sha256_12}`,
      ),
  );
  if (r.display_truncated) {
    lines.push(`... display truncated (${r.displayed_doc_count}/${r.scanned_doc_count} shown)`);
  }
  return `${lines.join('\n')}\n`;
}

function formatVerifyText(r) {
  const lines = [
    `# waa-neat-freak doc-tool v${r.tool_version} — verify (${r.mode})`,
    `target_dir=${r.target_dir}`,
    `verdict=${r.verdict}`,
  ];
  if (r.error) {
    lines.push(`[ERROR] ${r.error_code || 'VERIFY_ERROR'} - ${r.error}`);
  }
  if (r.mode === 'pre_write') {
    const execCount = r.executable_items?.length ?? 0;
    const skipCount = r.skipped_items?.length ?? 0;
    const todoCount = r.eligible_handoff_todos?.length ?? 0;
    lines.push(`executable=${execCount} skipped=${skipCount} eligible_todos=${todoCount}`);
    for (const s of r.skipped_items || []) {
      lines.push(`[SKIP] ${s.id} (${s.reasons.join(', ')})`);
    }
  } else if (r.views) {
    const errCount = r.check?.errors?.length ?? 0;
    const warnCount = r.check?.warnings?.length ?? 0;
    lines.push(`check_verdict=${r.check?.verdict} errors=${errCount} warnings=${warnCount}`);
    for (const f of r.views.view2_files) {
      const dl = f.delta_lines === null ? 'n/a' : `${f.delta_lines >= 0 ? '+' : ''}${f.delta_lines}`;
      lines.push(
        `[FILE] ${f.path} role=${f.role} write_ok=${f.write_ok} check_ok=${f.check_ok} ` +
          `evidence_valid=${f.evidence_valid} lines=${f.lines} delta_lines=${dl}`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

function formatText(cmd, r) {
  if (cmd === 'sense') {
    return [
      `# waa-neat-freak doc-tool v${r.tool_version} — sense`,
      `target_dir=${r.target_dir}`,
      `recommended_mode=${r.recommended_mode}`,
      ...(r.summary_lines || []),
      '',
    ].join('\n');
  }
  if (cmd === 'inventory') {
    return formatInventoryText(r);
  }
  if (cmd === 'check') {
    return `${[
      `# waa-neat-freak doc-tool v${r.tool_version} — check`,
      `target_dir=${r.target_dir}`,
      `verdict=${r.verdict} coverage=${r.coverage}${r.coverage_gaps.length ? ` (${r.coverage_gaps.join(', ')})` : ''}`,
      `scanned_doc_count=${r.scanned_doc_count} excluded_rule_count=${r.excluded_rule_count} ` +
        `archive_file_count=${r.archive_file_count} identity_unconfirmed_count=${r.identity_unconfirmed_count}`,
      `errors=${r.errors.length} warnings=${r.warnings.length}`,
      ...r.errors.map((e) => `[ERROR] ${e.code} ${e.file}:${e.line} - ${e.message}`),
      ...r.warnings.map((w) => `[WARN]  ${w.code} ${w.file}:${w.line} - ${w.message}`),
    ].join('\n')}\n`;
  }
  if (cmd === 'snapshot') {
    const rows = r.files.map((f) => {
      if (f.protected_rule_refused) {
        return `${f.input}\texists=${f.exists}\tprotected_rule_refused=true`;
      }
      if (!f.exists) {
        return `${f.input}\texists=false`;
      }
      if (!f.readable) {
        return `${f.input}\texists=true\treadable=false`;
      }
      return `${f.input}\texists=true\treadable=true\tsha256_12=${f.sha256_12}\tbytes=${f.bytes}\tlines=${f.lines}`;
    });
    return `${[`# waa-neat-freak doc-tool v${r.tool_version} — snapshot`, ...rows].join('\n')}\n`;
  }
  if (cmd === 'freeze') {
    return [
      `# waa-neat-freak doc-tool v${r.tool_version} — freeze`,
      `lock_id=${r.lock_id} lock_path=${r.lock_path || '(dry-run)'}`,
      '',
      r.decision_card_markdown || '',
    ].join('\n');
  }
  return formatVerifyText(r);
}

function printUsage(stream = process.stderr) {
  const lines = [
    `waa-neat-freak doc-tool v${TOOL_VERSION}`,
    'Usage:',
    '  doc-tool.mjs sense     [targetDir] [--code-repo <dir>] [--json]',
    '  doc-tool.mjs inventory [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] ' +
      '[--max-display <n>] [--max-scan <n>] [--json]',
    '  doc-tool.mjs check     [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] ' +
      '[--retired <terms>] [--max-scan <n>] [--json]',
    '  doc-tool.mjs snapshot  <file1> [file2 ...] [--json]',
    '  doc-tool.mjs freeze    [targetDir] --plan <jsonFile|-> [--out <lockPath>] [--code-repo <dir>] ' +
      '[--dry-run] [--json]',
    '  doc-tool.mjs verify    [targetDir] [--proposal <md> | --lock <json>] [--approve <ids>] ' +
      '[--skip <ids>] [--expect <spec> ...] [--evidence <spec> ...] [--after] [--scope <rel>] ' +
      '[--code-repo <dir>] [--archive-dir <dir>] [--retired <terms>] [--max-scan <n>] [--json]',
    '  doc-tool.mjs --version | --help',
    'Freeze --plan JSON schema:',
    '  Top-level: { project?, handoff?, items: [ ... ] }',
    '  Item keys: id, title (or summary), temporality? ("现状核实" | "固定历史快照"),',
    '             targets[] (non-empty), evidences[] (non-empty),',
    '             handoff_todos?[], approved_removals?[]',
    '',
  ];
  stream.write(lines.join('\n'));
}

const CLI_SCHEMA = {
  commands: {
    sense: {
      boolFlags: ['--json'],
      valueFlags: ['--code-repo'],
      repeatableFlags: [],
      allowDashFlags: [],
      minPositional: 0,
      maxPositional: 1,
    },
    inventory: {
      boolFlags: ['--json'],
      valueFlags: ['--scope', '--archive-dir', '--code-repo', '--max-display', '--max-scan'],
      repeatableFlags: ['--archive-dir'],
      allowDashFlags: [],
      minPositional: 0,
      maxPositional: 1,
    },
    check: {
      boolFlags: ['--json'],
      valueFlags: ['--scope', '--archive-dir', '--code-repo', '--retired', '--max-scan'],
      repeatableFlags: ['--archive-dir', '--retired'],
      allowDashFlags: [],
      minPositional: 0,
      maxPositional: 1,
    },
    snapshot: {
      boolFlags: ['--json'],
      valueFlags: [],
      repeatableFlags: [],
      allowDashFlags: [],
      minPositional: 1,
    },
    freeze: {
      boolFlags: ['--dry-run', '--json'],
      valueFlags: ['--plan', '--out', '--code-repo'],
      repeatableFlags: [],
      allowDashFlags: ['--plan'],
      minPositional: 0,
      maxPositional: 1,
    },
    verify: {
      boolFlags: ['--after', '--json'],
      valueFlags: [
        '--proposal',
        '--lock',
        '--approve',
        '--skip',
        '--expect',
        '--evidence',
        '--scope',
        '--code-repo',
        '--archive-dir',
        '--retired',
        '--max-scan',
      ],
      repeatableFlags: ['--approve', '--skip', '--expect', '--evidence', '--archive-dir', '--retired'],
      allowDashFlags: [],
      minPositional: 0,
      maxPositional: 1,
    },
  },
};

function parseIntFlag(raw, name, min = 0) {
  if (!/^\d+$/.test(String(raw))) {
    throw new Error(`${name} must be an integer: ${raw}`);
  }
  const n = Number.parseInt(raw, 10);
  if (n < min) {
    throw new Error(`${name} must be >= ${min}: ${raw}`);
  }
  return n;
}

function buildCommandOptions(parsed) {
  const f = parsed.flags;
  const targetDir = parsed.positionals[0] || '.';
  const maxDisplay = f['max-display'] !== undefined
    ? parseIntFlag(f['max-display'], '--max-display', 0)
    : DEFAULT_MAX_DISPLAY;
  const maxScan = f['max-scan'] !== undefined
    ? parseIntFlag(f['max-scan'], '--max-scan', 1)
    : DEFAULT_MAX_SCAN;
  if (parsed.command === 'freeze' && !f.plan) {
    throw new Error('freeze requires --plan <jsonFile|->');
  }
  return {
    targetDir,
    files: parsed.positionals,
    scope: f.scope || '',
    archiveDirs: f['archive-dir'] || [],
    codeRepo: f['code-repo'] || '',
    retired: f.retired || [],
    proposal: f.proposal || '',
    lock: f.lock || '',
    approve: f.approve || [],
    skip: f.skip || [],
    expect: f.expect || [],
    evidence: f.evidence || [],
    after: Boolean(f.after),
    plan: f.plan || '',
    out: f.out || '',
    dryRun: Boolean(f['dry-run']),
    maxDisplay,
    maxScan,
    json: Boolean(f.json),
  };
}

function dispatchCommand(command, opts) {
  if (command === 'sense') {
    return runSense(opts);
  }
  if (command === 'inventory') {
    return runInventory(opts);
  }
  if (command === 'check') {
    return runCheck(opts);
  }
  if (command === 'snapshot') {
    return runSnapshot(opts.files);
  }
  if (command === 'freeze') {
    return runFreeze(opts);
  }
  return runVerify(opts);
}

function main() {
  const parsed = parseStrictCli(process.argv.slice(2), CLI_SCHEMA);
  if (!parsed.ok) {
    process.stderr.write(`[ERR] ${parsed.error}\n`);
    printUsage(process.stderr);
    process.exit(64);
  }
  if (parsed.empty || parsed.help) {
    printUsage(process.stdout);
    process.exit(0);
  }
  if (parsed.version) {
    process.stdout.write(`${TOOL_VERSION}\n`);
    process.exit(0);
  }
  let opts;
  try {
    opts = buildCommandOptions(parsed);
  } catch (err) {
    process.stderr.write(`[ERR] ${err.message}\n`);
    printUsage(process.stderr);
    process.exit(64);
  }
  const out = dispatchCommand(parsed.command, opts);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(out.result, null, 2)}\n`);
  } else if (!out.ok && (parsed.command === 'inventory' || parsed.command === 'sense' || parsed.command === 'freeze')) {
    process.stderr.write(`[ERR] ${out.error}\n`);
  } else {
    process.stdout.write(formatText(parsed.command, out.result));
  }
  process.exit(out.exitCode);
}

const isEntry =
  Boolean(process.argv[1]) &&
  resolveDeepPath(path.resolve(process.argv[1])) === resolveDeepPath(fileURLToPath(import.meta.url));
if (isEntry) {
  main();
}
