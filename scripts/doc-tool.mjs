#!/usr/bin/env node
/**
 * waa-neat-freak v4.0.1 — Zero-Dependency Read-Only Document Engine
 * Subcommands (0 disk writes): inventory | check | snapshot | verify
 * Node.js >= 18 ESM, stdlib only (fs, path, crypto, child_process, url).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const TOOL_VERSION = '4.0.1';

const DEFAULT_MAX_DISPLAY = 200, DEFAULT_MAX_SCAN = 5000, DEFAULT_ARCHIVE_DIR = '过程文件', MAX_CHANGED_DISPLAY = 50;

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '__pycache__', '.venv', 'venv', '.scratch', '.cache', '.turbo', 'coverage']);
const PROTECTED_RULE_FILES = new Set(['agents.md', 'agents.override.md', 'claude.md', 'claude.local.md', 'gemini.md', '.cursorrules', 'copilot-instructions.md']);
const PROTECTED_RULE_DIRS = new Set(['.agents', '.agent', '.claude', '.codex', '.gemini', '.opencode', '.cursor', '.windsurf']);
const CREDENTIAL_FILES = new Set(['opencode.json', 'opencode.jsonc', '.npmrc', '.pypirc', 'credentials.json', 'secrets.json', 'secrets.yaml', 'secrets.yml']);
const SAFE_ENV_FILES = new Set(['.env.example', '.env.sample', '.env.template']);
const CREDENTIAL_RE = /\.(?:pem|key|p12|pfx)$|^id_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?$/i;
const STALE_COPY_RE = /(?:_副本|_old|_backup|_bak|-old|-backup|\.bak|\.orig)(?:\.mdx?)?$/i;
const ROOT_SCRATCH_RE = /^(?:PLAN|TODO|SCRATCH)\.md$/i;
const BLOCKED_WARN_CODES = new Set(['UNKNOWN_CONTRACT_ROLE', 'ENTRY_UNREADABLE', 'ENTRY_NOT_DIRECTORY', 'INVALID_SCOPE', 'PROTECTED_RULE_TARGET']);

// ---- Path Guards (Protected Rules + Credentials Zero-Read) & Archive Matching ----
const toPosix = (p) => p.replace(/\\/g, '/');
const fileKey = (st) => `${st.dev}:${st.ino}`;
const isMd = (name) => /\.mdx?$/i.test(name);
const realOrSelf = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
const countLines = (s) => (!s ? 0 : (s.endsWith('\r\n') ? s.slice(0, -2) : s.endsWith('\n') ? s.slice(0, -1) : s).split(/\r?\n/).length);
const sortEntries = (arr) => arr.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
function getGlobalRuleRoots() {
  const home = process.env.HOME || process.env.USERPROFILE || '';
  const raw = [
    ...(home ? ['.claude', '.codex', '.gemini', path.join('.config', 'opencode')].map((d) => path.join(home, d)) : []),
    process.env.CLAUDE_CONFIG_DIR?.trim(), process.env.CODEX_HOME?.trim(),
    process.env.XDG_CONFIG_HOME?.trim() ? path.join(process.env.XDG_CONFIG_HOME.trim(), 'opencode') : '',
  ].filter(Boolean);
  const seen = new Set();
  for (const r of raw) {
    seen.add(toPosix(path.resolve(r)).replace(/\/+$/, '').toLowerCase());
    try { seen.add(toPosix(fs.realpathSync(r)).replace(/\/+$/, '').toLowerCase()); } catch { /* absent */ }
  }
  return [...seen];
}
function segmentsMatchProtected(segs) {
  if (!segs.length) return false;
  const low = segs.map((s) => s.toLowerCase()), last = low[low.length - 1];
  if (PROTECTED_RULE_FILES.has(last) || CREDENTIAL_FILES.has(last) || CREDENTIAL_RE.test(last)) return true;
  if ((last === '.env' || last.startsWith('.env.')) && !SAFE_ENV_FILES.has(last)) return true;
  return low.some((s, i) => PROTECTED_RULE_DIRS.has(s) || (s === '.github' && low[i + 1] === 'instructions'));
}
function resolvePathWithExistingAncestor(absPath) {
  const norm = path.resolve(absPath);
  try { return fs.realpathSync(norm); } catch { /* climb */ }
  for (let cur = norm, tail = []; ; ) {
    const parent = path.dirname(cur);
    if (parent === cur) return norm;
    tail.unshift(path.basename(cur)); cur = parent;
    try { return path.join(fs.realpathSync(cur), ...tail); } catch { /* climb */ }
  }
}
export function isProtectedRulePath(targetPath, options = {}) {
  if (!targetPath || typeof targetPath !== 'string') return false;
  const baseDir = options.baseDir ? path.resolve(options.baseDir) : null, globalRoots = options.globalRoots ?? getGlobalRuleRoots();
  const checkAbs = (full) => {
    const norm = toPosix(path.resolve(full)).replace(/\/+$/, ''), low = norm.toLowerCase();
    return globalRoots.some((g) => low === g || low.startsWith(`${g}/`)) || segmentsMatchProtected(norm.split('/').filter((s) => s && s !== '.'));
  };
  const isRel = !path.isAbsolute(targetPath);
  if (isRel && segmentsMatchProtected(toPosix(targetPath).split('/').filter((s) => s && s !== '.'))) return true;
  const absLex = baseDir && isRel ? path.resolve(baseDir, targetPath) : path.resolve(targetPath);
  if (checkAbs(absLex)) return true;
  const absReal = resolvePathWithExistingAncestor(absLex);
  return absReal !== absLex && checkAbs(absReal);
}
function normalizeArchiveSpecs(archiveDirs) {
  const rawList = [DEFAULT_ARCHIVE_DIR, ...(Array.isArray(archiveDirs) ? archiveDirs : []).flatMap((x) => (typeof x === 'string' ? x.split(',') : []))];
  const seen = new Set(), specs = [];
  for (const piece of rawList) {
    const raw = toPosix(piece.trim()).replace(/^\.\/+/, '').replace(/^\/+|\/+$/g, '');
    const segs = raw.split('/').filter((s) => s && s !== '.').map((s) => s.toLowerCase()), key = segs.join('/');
    if (segs.length && !seen.has(key)) { seen.add(key); specs.push({ raw, segs }); }
  }
  return specs;
}
function matchArchiveSegs(segsLower, specs) {
  for (const { raw, segs } of specs) {
    if (segs.length === 1) { if (segsLower.includes(segs[0])) return raw; }
    else for (let i = 0; i <= segsLower.length - segs.length; i++) if (segs.every((s, j) => segsLower[i + j] === s)) return raw;
  }
  return null;
}
function matchArchiveTarget(absTarget, docRoot, specs, isDir) {
  const nd = toPosix(path.resolve(docRoot)).replace(/\/+$/, ''), nt = toPosix(path.resolve(absTarget)).replace(/\/+$/, '');
  let rel = nt.startsWith(`${nd}/`) ? nt.slice(nd.length + 1) : '';
  if (!rel && nt !== nd) {
    const ds = nd.split('/').filter(Boolean), ts = nt.split('/').filter(Boolean);
    let c = 0; while (c < ds.length && c < ts.length && ds[c] === ts[c]) c++;
    rel = ts.slice(c).join('/');
  }
  const segs = rel.split('/').filter(Boolean).map((s) => s.toLowerCase());
  return segs.length ? matchArchiveSegs(isDir ? segs : segs.slice(0, -1), specs) : null;
}

// ---- Markdown Helpers: Frontmatter, Fences, GitHub Slugs, Anchors & Links ----
function findFrontmatterEnd(rawLines) {
  if (!rawLines.length || rawLines[0].replace(/^\uFEFF/, '').trim() !== '---') return 0;
  for (let i = 1; i < rawLines.length; i++) {
    const t = rawLines[i].trim();
    if (t === '---' || t === '...') return i + 1;
    if (/^\s*(?:#\s|<!--)/.test(rawLines[i])) return 0;
  }
  return 0;
}
function stripFencesAndInline(lines) {
  let inFence = false, fCh = '', fLen = 0;
  return lines.map((raw, i) => {
    const m = raw.match(/^\s*(`{3,}|~{3,})/);
    if (m) {
      if (!inFence) { inFence = true; fCh = m[1][0]; fLen = m[1].length; }
      else if (m[1][0] === fCh && m[1].length >= fLen && raw.trim().length === m[1].length) inFence = false;
      return { lineNo: i + 1, text: '', raw, inCode: true };
    }
    return { lineNo: i + 1, text: inFence ? '' : raw.replace(/(`+)([\s\S]*?)\1/g, (f) => ' '.repeat(f.length)), raw, inCode: inFence };
  });
}
const githubSlug = (h) => h.replace(/<[^>]+>/g, '').replace(/`([^`]*)`/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/[ \t]/g, '-');
function collectAnchors(processed, fmEnd = 0) {
  const anchors = new Set(), counts = new Map();
  for (const { lineNo, raw, text, inCode } of processed) {
    if (inCode || lineNo <= fmEnd) continue;
    const h = raw.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
    if (h) { const base = githubSlug(h[1]); if (base) { const n = counts.get(base) || 0; anchors.add(n ? `${base}-${n}` : base); counts.set(base, n + 1); } }
    for (const m of text.matchAll(/<a\s+[^>]*id=["']([^"']+)["'][^>]*>/gi)) { anchors.add(m[1]); anchors.add(m[1].toLowerCase()); }
  }
  return anchors;
}
function extractLinks(processed, fmEnd = 0) {
  const links = [];
  for (const { lineNo, text, inCode } of processed) {
    if (inCode || lineNo <= fmEnd) continue;
    for (const m of text.matchAll(/(?<!!)\[([^\]]+)\]\((?:<([^>\n]+)>|([^)\s]+))(?:\s+"[^"]*")?\)/g)) links.push({ lineNo, label: m[1], target: m[2] ?? m[3], kind: 'inline' });
    const r = text.match(/^\s*\[([^\]]+)\]:\s*(?:<([^>\n]+)>|(\S+))/);
    if (r) links.push({ lineNo, label: r[1], target: r[2] ?? r[3], kind: 'refdef' });
  }
  return links;
}

// ---- Lean Fail-Closed 3-Layer Role Classifier (~110 lines) ----
const ROLE_SRC = '演进台账|台账|交接看板|活交接|(?<![A-Za-z])(?:(?:live|living|active)[\\s_-]+)?handoffs?(?![A-Za-z])|树根|树干|分枝|单篇';
const ROLE_RE = new RegExp(ROLE_SRC, 'gi');
const SPEC_COMPOUND_RE = /(?:演进台账|台账|交接看板|活交接|(?<![A-Za-z])handoffs?(?![A-Za-z])|树根|树干|分枝|单篇)[\s_-]*(?:维护规范|规范|标准|模板|指南|手册|说明|流程|协议|制度|规则|(?<![A-Za-z])(?:specifications?|specs?|guidelines?|templates?|manuals?|polic(?:y|ies)|sops?|protocols?|workflows?)(?![A-Za-z]))/gi;
const EXCL_CONTENT_RE = new RegExp(`(?:不包含|不含)\\s*(?:${ROLE_SRC})`, 'gi');
const NEG_CUE_RE = /(?:并非|不属于|不是|不作为|不当作|不再作为|不再是|禁止作为|停用|已停用|废弃|已废弃|旧版|(?<![除无])非|(?<![A-Za-z])(?:not|non|no\s+longer|deprecated)(?![A-Za-z]))/i;
const STRONG_NEG_RE = /(?:并非|不属于|不是|不作为|不当作|不再作为|不再是|禁止作为|停用|已停用|废弃|已废弃|旧版|(?<![A-Za-z])(?:not|non|no\s+longer|deprecated)(?![A-Za-z]))/i;
const DIRECT_FEI_RE = new RegExp(`(?<![除无并])非[\\s「『【\\[("'“‘\`*（(]*(?:${ROLE_SRC})`, 'gi');
const L2_SPEC_RE = /(?:规范|标准|模板|指南|手册|说明|流程|协议|制度|规则|(?<![A-Za-z])(?:specifications?|specs?|guidelines?|guides?|templates?|manuals?|polic(?:y|ies)|sops?|conventions?|standards?|rules?|checklists?|protocols?|workflows?)(?![A-Za-z]))/i;
const L2_PLACEHOLDER_RE = /(?:<待填[^>]*>|\{\{[^}\n]+\}\}|\[待补充\]|\[待填[^\]]*\]|(?<![A-Za-z])(?:TBD|TBA)(?![A-Za-z]))/g;
const L2_LIVE_RE = /待办|下一步|当前状态|当前进度|未完成|阻塞|下轮|接手|待验证|(?<![A-Za-z])(?:TODO|Next Steps|Open Items|Blocker|Status)(?![A-Za-z])/i;

const collectRoles = (s) => new Set([...s.replace(SPEC_COMPOUND_RE, ' ； ').replace(EXCL_CONTENT_RE, ' ').matchAll(ROLE_RE)].map(([t]) => (
  t === '树干' ? 'trunk' : t === '分枝' ? 'branch' : (t === '演进台账' || t === '台账') ? 'ledger' : t === '单篇' ? 'single' : 'live_handoff'
)));
function splitTopLevel(str, delimRe) {
  const parts = [];
  for (let i = 0, d = 0, s = 0; i <= str.length; i++) {
    const ch = str[i];
    if (ch === '(' || ch === '（') d++;
    else if (ch === ')' || ch === '）') d = Math.max(0, d - 1);
    else if (i === str.length || (d === 0 && delimRe.test(ch))) { parts.push(str.slice(s, i)); s = i + 1; }
  }
  return parts;
}
function splitParens(str) {
  let outer = '', d = 0, open = -1;
  const inners = [];
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(' || ch === '（') { if (!d) open = i; d++; }
    else if (ch === ')' || ch === '）') { if (!d) return { balanced: false, outer: str, inners: [] }; if (--d === 0) { inners.push(str.slice(open + 1, i)); outer += ' '; } }
    else if (!d) outer += ch;
  }
  return d === 0 ? { balanced: true, outer, inners } : { balanced: false, outer: str, inners: [] };
}
function checkInner(text, R, neg) {
  let bad = false;
  for (const piece of splitTopLevel(text, /[·|，,；;。]/)) {
    const ps = splitParens(piece);
    if (NEG_CUE_RE.test(ps.outer.replace(SPEC_COMPOUND_RE, ' ； '))) collectRoles(piece).forEach((r) => neg.add(r));
    else { collectRoles(ps.outer).forEach((r) => { if (r !== R) bad = true; }); if (ps.inners.some((ni) => checkInner(ni, R, neg))) bad = true; }
  }
  return bad;
}
function evalRoleLine(rawLine, pos, neg) {
  let conflict = false;
  for (const sub of splitTopLevel(splitTopLevel(rawLine, /[;；。]/)[0] || '', /[·|，,]/)) {
    if (!sub.trim()) continue;
    const { balanced, outer, inners } = splitParens(sub);
    if (NEG_CUE_RE.test(outer.replace(SPEC_COMPOUND_RE, ' ； '))) { collectRoles(sub).forEach((r) => neg.add(r)); continue; }
    if (!balanced) { const a = collectRoles(sub); if (a.size > 1) conflict = true; else a.forEach((r) => pos.add(r)); continue; }
    const oRoles = collectRoles(outer);
    if (oRoles.size > 1) conflict = true;
    else if (oRoles.size === 1) { const R = [...oRoles][0]; if (inners.some((inn) => checkInner(inn, R, neg))) conflict = true; else pos.add(R); }
    else if (NEG_CUE_RE.test(sub.replace(SPEC_COMPOUND_RE, ' ； '))) collectRoles(sub).forEach((r) => neg.add(r));
    else { const a = collectRoles(sub); if (a.size === 1) pos.add([...a][0]); else if (a.size > 1) conflict = true; }
  }
  return conflict;
}
function scanNegText(text, neg) {
  for (const seg of splitTopLevel(text, /[;；。，,、·|]/)) {
    if (!seg.trim()) continue;
    const { outer, inners } = splitParens(seg);
    const oM = outer.replace(SPEC_COMPOUND_RE, ' ； '), sM = seg.replace(SPEC_COMPOUND_RE, ' ； ');
    const sm = STRONG_NEG_RE.exec(oM);
    if (sm) collectRoles(seg.slice(seg.indexOf(sm[0]))).forEach((r) => neg.add(r));
    for (const m of [...oM.matchAll(DIRECT_FEI_RE), ...sM.matchAll(DIRECT_FEI_RE)]) collectRoles(m[0]).forEach((r) => neg.add(r));
    inners.forEach((inn) => scanNegText(inn, neg));
  }
}
export function classifyDocument(filePath, content) {
  const rawLines = String(content ?? '').split(/\r?\n/), fmEnd = findFrontmatterEnd(rawLines), processed = stripFencesAndInline(rawLines);
  const title = (processed.find((l) => !l.inCode && l.lineNo > fmEnd && /^#\s+/.test(l.raw))?.raw || '').replace(/^#\s+|\s*#*\s*$/g, '').trim();
  const mk = (role, status, source, reason, hasHeader = false, headerEndLine = 0, neg = []) => ({
    role, identity_status: status, role_source: source, reason, title, hasHeader, frontmatterEndLine: fmEnd, headerEndLine, negated_roles_full: neg,
  });
  const hStart = rawLines.slice(fmEnd, fmEnd + 30).findIndex((l, idx) => !processed[fmEnd + idx]?.inCode && /^\s*<!--\s*(?:doc-vibe-map|doc-vibecoding)(?=[\s：:|·\-]|$|-->)/i.test(l));
  if (hStart !== -1) {
    const startIdx = fmEnd + hStart, chunk = rawLines.slice(startIdx, startIdx + 60), closeOff = chunk.findIndex((l) => l.includes('-->'));
    const hEnd = closeOff !== -1 ? startIdx + closeOff + 1 : startIdx + chunk.length;
    const body = chunk.slice(0, closeOff !== -1 ? closeOff + 1 : chunk.length).join('\n').replace(/^\s*<!--\s*(?:doc-vibe-map|doc-vibecoding)/i, '').split('-->')[0];
    const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const priA = lines.map((l) => l.match(/^(?:角色与主权|角色)\s*[：:]\s*(.+)$/)?.[1]?.trim()).filter(Boolean);
    const priB = lines.map((l) => l.match(/^职责与边界\s*[：:]\s*(.+)$/)?.[1]?.trim()).filter(Boolean);
    const pos = new Set(), neg = new Set();
    let conflict = false;
    if (priA.length) {
      for (const l of priA) if (evalRoleLine(l, pos, neg)) conflict = true;
      const bPos = new Set();
      for (const l of priB) if (evalRoleLine(l, bPos, neg)) conflict = true;
      if (bPos.size > 1 || (pos.size === 1 && bPos.size === 1 && [...bPos][0] !== [...pos][0])) conflict = true;
    } else if (priB.length) { for (const l of priB) if (evalRoleLine(l, pos, neg)) conflict = true; }
    else if (lines.length && evalRoleLine(lines[0].replace(/^[\s：:|·]+/, ''), pos, neg)) conflict = true;
    lines.forEach((l) => scanNegText(l, neg));
    const R = !conflict && pos.size === 1 ? [...pos][0] : null, ok = Boolean(R && !neg.has(R));
    const reason = ok ? 'contract_header_unique_match' : !lines.length ? 'contract_header_empty'
      : (conflict || pos.size > 1) ? 'contract_header_conflicting_roles' : (R && neg.has(R)) ? 'contract_header_self_negated' : 'contract_header_no_role_match';
    return mk(ok ? R : 'identity_unconfirmed', ok ? 'confirmed' : 'unconfirmed', 'contract_header', reason, true, hEnd, [...neg].sort());
  }
  const base = path.basename(String(filePath || ''));
  if (!/handoff|交接/i.test(base)) return mk('untagged_doc', 'confirmed', 'untagged_default', 'untagged_non_handoff');
  let placeholders = 0, hasLive = false;
  for (const { lineNo, raw, text, inCode } of processed) {
    if (inCode || lineNo <= fmEnd) continue;
    placeholders += (text.match(L2_PLACEHOLDER_RE) || []).length;
    if (!hasLive && (/^\s*[-*+]\s+\[[ xX]\]\s+/.test(raw) || (/^#{2,3}\s+/.test(raw) && L2_LIVE_RE.test(raw.replace(/^#{2,3}\s+/, ''))) || [...raw.matchAll(/\*\*([^*\n]{1,40})\*\*\s*[：:]?/g)].some((m) => L2_LIVE_RE.test(m[1])))) hasLive = true;
  }
  const hasSpec = L2_SPEC_RE.test(base) || Boolean(title && L2_SPEC_RE.test(title)) || placeholders >= 2, isLive = hasLive && !hasSpec;
  return mk(isLive ? 'live_handoff' : 'identity_unconfirmed', isLive ? 'confirmed' : 'unconfirmed', 'structure_signals',
    isLive ? 'handoff_filename_with_live_signals' : hasSpec ? 'handoff_filename_with_spec_signals' : 'handoff_filename_without_live_signals');
}

// ---- Unified Read-Only Workspace Scanner & Git Inspector ----
function resolveTargetDir(targetDir, globalRoots) {
  const absIn = path.resolve(targetDir);
  if (isProtectedRulePath(absIn, { globalRoots })) return { code: 'PROTECTED_RULE_TARGET', error: `Protected rule path cannot be scanned: ${targetDir}`, docRoot: absIn, excl: 1 };
  let st; try { st = fs.statSync(absIn); } catch (e) { return { code: 'ENTRY_UNREADABLE', error: `Target directory is inaccessible: ${targetDir} (${e.code || e.message})`, docRoot: absIn, excl: 0 }; }
  if (!st.isDirectory()) return { code: 'ENTRY_NOT_DIRECTORY', error: `Target path is not a directory: ${targetDir}`, docRoot: absIn, excl: 0 };
  const docRoot = realOrSelf(absIn);
  return isProtectedRulePath(docRoot, { globalRoots }) ? { code: 'PROTECTED_RULE_TARGET', error: `Protected rule path cannot be scanned: ${targetDir}`, docRoot, excl: 1 } : { docRoot };
}
function countArchiveMd(dirAbs, docRoot, globalRoots, stats, visited = new Set()) {
  let entries; try { entries = fs.readdirSync(dirAbs, { withFileTypes: true }); } catch { return; }
  for (const ent of sortEntries(entries)) {
    if (ent.name === '.DS_Store' || ent.isSymbolicLink()) continue;
    const full = path.join(dirAbs, ent.name);
    if (isProtectedRulePath(full, { baseDir: docRoot, globalRoots })) continue;
    let lst; try { lst = fs.lstatSync(full); } catch { continue; }
    if (lst.isSymbolicLink()) continue;
    if (lst.isDirectory()) { const k = fileKey(lst); if (!IGNORED_DIRS.has(ent.name) && !visited.has(k)) { visited.add(k); countArchiveMd(full, docRoot, globalRoots, stats, visited); } }
    else if (lst.isFile() && isMd(ent.name)) { const k = fileKey(lst); if (!stats.seenArchiveFiles.has(k)) { stats.seenArchiveFiles.add(k); stats.archiveFileCount++; } }
  }
}
function scanWorkspace({ targetDir = '.', scope = '', archiveDirs = [], maxScan = DEFAULT_MAX_SCAN }) {
  const globalRoots = getGlobalRuleRoots(), archiveSpecs = normalizeArchiveSpecs(archiveDirs), res = resolveTargetDir(targetDir, globalRoots);
  const fail = (code, msg, root = res.docRoot, excl = 0) => ({ entryError: msg, entryErrorCode: code, docRoot: root, scanRoot: root, scope: scope || null, excludedRuleCount: excl });
  if (res.error) return fail(res.code, res.error, res.docRoot, res.excl);
  const { docRoot } = res;
  let scanRoot = docRoot, normScope = '';
  if (scope) {
    if (path.isAbsolute(scope)) return fail('INVALID_SCOPE', `--scope must be relative: ${scope}`);
    const cand = path.resolve(docRoot, scope);
    if (isProtectedRulePath(cand, { baseDir: docRoot, globalRoots })) return fail('PROTECTED_RULE_TARGET', `Protected rule path cannot be scanned via --scope: ${scope}`, docRoot, 1);
    let sStat; try { sStat = fs.statSync(cand); } catch { return fail('INVALID_SCOPE', `--scope does not exist: ${scope}`); }
    if (!sStat.isDirectory()) return fail('INVALID_SCOPE', `--scope is not a directory: ${scope}`);
    scanRoot = realOrSelf(cand);
    if (isProtectedRulePath(scanRoot, { baseDir: docRoot, globalRoots })) return fail('PROTECTED_RULE_TARGET', `Protected rule path cannot be scanned via --scope: ${scope}`, docRoot, 1);
    const nd = toPosix(docRoot).replace(/\/+$/, ''), ns = toPosix(scanRoot).replace(/\/+$/, '');
    if (ns !== nd && !ns.startsWith(`${nd}/`)) return fail('INVALID_SCOPE', `--scope escapes targetDir: ${scope}`);
    normScope = toPosix(path.relative(docRoot, scanRoot)) || '';
    if (matchArchiveTarget(cand, docRoot, archiveSpecs, true) || matchArchiveTarget(scanRoot, docRoot, archiveSpecs, true)) {
      const aStats = { archiveFileCount: 0, seenArchiveFiles: new Set() };
      countArchiveMd(scanRoot, docRoot, globalRoots, aStats, new Set());
      return { entryError: null, docRoot, scanRoot, scope: normScope || scope, archiveSpecs, globalRoots, archiveDirs: [normScope || scope], coverage: 'partial', coverageGaps: ['scope_limited', 'archive_scope_pruned'], excludedRuleCount: 0, archiveFileCount: aStats.archiveFileCount, unreadableDirs: 0, parsedDocs: [], unreadableFiles: [] };
    }
  }
  try { fs.readdirSync(scanRoot); } catch (e) { return fail('ENTRY_UNREADABLE', `Scan root is unreadable: ${scanRoot} (${e.code || e.message})`); }
  const visitedDirs = new Set(), seenFiles = new Set(), activeFiles = [], archiveDirPaths = [];
  const stats = { excludedRuleCount: 0, archiveFileCount: 0, unreadableDirs: 0, hasMoreBeyondCap: false, seenArchiveFiles: new Set() };
  try { visitedDirs.add(fileKey(fs.statSync(scanRoot))); } catch { /* ignore */ }
  function walk(dir) {
    if (stats.hasMoreBeyondCap) return;
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { stats.unreadableDirs++; return; }
    for (const ent of sortEntries(entries)) {
      if (stats.hasMoreBeyondCap || ent.name === '.DS_Store' || (ent.isDirectory() && IGNORED_DIRS.has(ent.name))) continue;
      const full = path.join(dir, ent.name), rel = toPosix(path.relative(docRoot, full));
      if (isProtectedRulePath(full, { baseDir: docRoot, globalRoots })) { stats.excludedRuleCount++; continue; }
      const relArch = matchArchiveSegs(rel.split('/').filter(Boolean).map((s) => s.toLowerCase()), archiveSpecs);
      if (ent.isDirectory() && relArch) { archiveDirPaths.push(rel); countArchiveMd(full, docRoot, globalRoots, stats, new Set()); continue; }
      let st; try { st = fs.statSync(full); } catch { continue; }
      const realFull = resolvePathWithExistingAncestor(full);
      if (st.isDirectory()) {
        if (IGNORED_DIRS.has(ent.name)) continue;
        if (relArch || matchArchiveTarget(realFull, docRoot, archiveSpecs, true)) { if (relArch) archiveDirPaths.push(rel); countArchiveMd(realFull, docRoot, globalRoots, stats, new Set()); continue; }
        const dk = fileKey(st); if (!visitedDirs.has(dk)) { visitedDirs.add(dk); walk(full); }
      } else if (st.isFile() && isMd(ent.name)) {
        const fk = fileKey(st);
        if (matchArchiveTarget(realFull, docRoot, archiveSpecs, false)) { if (!stats.seenArchiveFiles.has(fk)) { stats.seenArchiveFiles.add(fk); stats.archiveFileCount++; } continue; }
        if (seenFiles.has(fk)) continue; seenFiles.add(fk);
        if (activeFiles.length >= maxScan) { stats.hasMoreBeyondCap = true; return; }
        activeFiles.push({ absPath: full, relPath: rel, identityKey: fk });
      }
    }
  }
  walk(scanRoot);
  const parsedDocs = [], unreadableFiles = [];
  for (const item of activeFiles) {
    let buf; try { buf = fs.readFileSync(item.absPath); } catch (e) { unreadableFiles.push({ path: item.relPath, error: e.code || e.message }); continue; }
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex'), content = buf.toString('utf8');
    const rawLines = content.split(/\r?\n/), processedLines = stripFencesAndInline(rawLines), cls = classifyDocument(item.absPath, content);
    const baselineCount = processedLines.reduce((n, l) => (!l.inCode && l.lineNo > cls.frontmatterEndLine ? n + (l.text.match(/<a\s+[^>]*id=["']baseline["'][^>]*>/gi) || []).length : n), 0);
    parsedDocs.push({ ...cls, absPath: item.absPath, identityKey: item.identityKey, path: item.relPath, sha256_12: sha256.slice(0, 12), sha256, has_baseline: baselineCount > 0, baseline_count: baselineCount, rawLines, processedLines });
  }
  const coverageGaps = [...(stats.hasMoreBeyondCap ? ['truncated_at_scan_cap'] : []), ...(stats.unreadableDirs ? ['unreadable_dirs'] : []), ...(unreadableFiles.length ? ['unreadable_files'] : []), ...(normScope ? ['scoped_subset'] : [])];
  return { entryError: null, docRoot, scanRoot, scope: normScope || null, globalRoots, archiveSpecs, archiveDirs: archiveDirPaths.sort(), coverage: coverageGaps.length ? 'partial' : 'complete', coverageGaps, excludedRuleCount: stats.excludedRuleCount, archiveFileCount: stats.archiveFileCount, unreadableDirs: stats.unreadableDirs, unreadableFiles, parsedDocs };
}
const serializeDoc = ({ path: p, role, role_source, sha256_12, has_baseline, baseline_count, title, identity_status, reason }) => ({ path: p, role, role_source, sha256_12, has_baseline, baseline_count, title, identity_status, reason });
function runGit(repoDir, args) {
  const r = spawnSync('git', ['-C', repoDir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { ok: r.status === 0 && !r.error, stdout: (r.stdout || '').trim(), raw: r.stdout || '' };
}
function inspectGitRepo(repoDir, mode) {
  const top = runGit(repoDir, ['rev-parse', '--show-toplevel']);
  if (!top.ok) return null;
  const br = runGit(repoDir, ['branch', '--show-current']), hd = runGit(repoDir, ['rev-parse', '--verify', '-q', 'HEAD']);
  const headSha = hd.ok && hd.stdout ? hd.stdout : 'unborn', wt = runGit(repoDir, ['worktree', 'list', '--porcelain']);
  const keep = (s) => s.split(/\r?\n/).filter((l) => l && !/(?:^|[\/\s])\.DS_Store$/.test(l.trim()));
  const st = runGit(repoDir, ['-c', 'core.quotepath=false', 'status', '--porcelain=v1']), dirty = st.ok ? keep(st.raw) : [];
  let src = 'unborn_clean', files = [], total = 0;
  if (dirty.length) { src = 'working_tree'; total = dirty.length; files = dirty.slice(0, MAX_CHANGED_DISPLAY); }
  else if (headSha !== 'unborn') {
    const df = runGit(repoDir, ['-c', 'core.quotepath=false', 'diff-tree', '--no-commit-id', '--name-status', '-r', '--root', 'HEAD']);
    const cl = df.ok ? keep(df.raw) : []; src = cl.length ? 'head_commit' : 'clean_empty'; total = cl.length; files = cl.slice(0, MAX_CHANGED_DISPLAY);
  }
  return { mode, path: repoDir, git_root: top.stdout, branch: br.ok && br.stdout ? br.stdout : 'detached', head_sha: headSha, status_entries: dirty.length, worktrees: wt.ok ? wt.raw.split(/\r?\n/).filter((l) => l.startsWith('worktree ')).length : 0, changes_source: src, total_changes: total, changed_files: files };
}
function resolveCodeRepo(docRoot, codeRepo, globalRoots) {
  if (codeRepo) {
    const res = resolveTargetDir(codeRepo, globalRoots);
    return res.error ? { code: res.code, error: res.error.replace(/Target (?:directory|path)/, '--code-repo') } : { root: res.docRoot, git: inspectGitRepo(res.docRoot, 'external_code_repo') || null };
  }
  const same = inspectGitRepo(docRoot, 'same_repo_git');
  return { root: same ? realOrSelf(same.git_root) : null, git: same || null };
}
const normalizeTerms = (terms) => [...new Set((Array.isArray(terms) ? terms : terms ? [terms] : []).flatMap((x) => String(x).split(',').map((t) => t.trim()).filter(Boolean)))];

// ---- Subcommand 1: runInventory ----

export function runInventory(options = {}) {
  const { targetDir = '.', scope = '', archiveDirs = [], codeRepo = '', maxDisplay = DEFAULT_MAX_DISPLAY, maxScan = DEFAULT_MAX_SCAN } = options;
  const scan = scanWorkspace({ targetDir, scope, archiveDirs, maxScan });
  const baseRes = {
    tool_version: TOOL_VERSION, command: 'inventory', target_dir: scan.docRoot, scan_root: scan.scanRoot, scope: scan.scope,
    coverage: scan.coverage ?? 'partial', coverage_gaps: scan.coverageGaps ?? [scan.entryErrorCode?.toLowerCase()],
    excluded_rule_count: scan.excludedRuleCount ?? 0, archive_file_count: scan.archiveFileCount ?? 0,
    scanned_doc_count: 0, displayed_doc_count: 0, display_truncated: false,
    unreadable_dirs: scan.unreadableDirs ?? (scan.entryErrorCode === 'ENTRY_UNREADABLE' ? 1 : 0),
    docs: [], handoffs: [], unconfirmed_identity_files: [], stale_copy_candidates: [], tree_summary: null, code_repo: null,
  };
  if (scan.entryError) return { ok: false, exitCode: 1, error: scan.entryError, result: { ...baseRes, error: scan.entryError } };
  const cr = resolveCodeRepo(scan.docRoot, codeRepo, scan.globalRoots);
  if (cr.error) return { ok: false, exitCode: 1, error: cr.error, result: { tool_version: TOOL_VERSION, command: 'inventory', target_dir: scan.docRoot, error: cr.error } };

  const docs = scan.parsedDocs.map(serializeDoc);
  const c = { trunk: 0, branch: 0, ledger: 0, single: 0, live_handoff: 0, untagged_doc: 0, identity_unconfirmed: 0 };
  let baselineTotal = 0;
  for (const d of docs) { if (d.role in c) c[d.role]++; baselineTotal += d.baseline_count; }
  const staleCopies = scan.parsedDocs
    .filter((d) => !d.hasHeader && (STALE_COPY_RE.test(path.basename(d.path)) || (!d.path.includes('/') && ROOT_SCRATCH_RE.test(path.basename(d.path)))))
    .map((d) => d.path).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  return {
    ok: true, exitCode: 0,
    result: {
      ...baseRes, scanned_doc_count: docs.length, displayed_doc_count: Math.min(docs.length, maxDisplay),
      display_truncated: docs.length > maxDisplay, docs,
      handoffs: docs.filter((d) => d.role === 'live_handoff').map((d) => d.path),
      unconfirmed_identity_files: docs.filter((d) => d.role === 'identity_unconfirmed').map((d) => d.path),
      stale_copy_candidates: staleCopies, code_repo: cr.git,
      tree_summary: {
        doc_topology: c.trunk + c.branch + c.ledger > 0 ? 'map_tree' : 'standalone_docs',
        trunk_count: c.trunk, branch_count: c.branch, ledger_count: c.ledger, single_count: c.single,
        live_handoff_count: c.live_handoff, untagged_doc_count: c.untagged_doc,
        identity_unconfirmed_count: c.identity_unconfirmed, baseline_total_count: baselineTotal, archive_dirs: scan.archiveDirs,
      },
    },
  };
}

// ---- Subcommand 2: runCheck (Exact 25 Diagnostic Codes) ----

const UPPER_LINK_RE = /(?<!!)\[[^\]]+\]\([^)]+\)|(?<!!)\[[^\]]+\]\[[^\]]*\]|<https?:\/\/[^>]+>/i;
const UPPER_TECH_PATTERNS = [
  ['inline code', /`[^`\n]+`/],
  ['file path', /(?<![A-Za-z0-9_./:-])(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z][A-Za-z0-9]*/],
  ['root config file', /\bsources\.lock\b|\b(?:package|tsconfig|plugin|hooks|mcp_config|Cargo|pyproject|go)\.(?:json|toml|mod|yaml|yml|lock)\b/],
  ['home path', /(?<![A-Za-z0-9_./:-])(?:\/[U]sers\/|~\/)[^\s"'`）)，、。；;：:<>]+/],
  ['PR ref', /\bPR\s*#\d+\b/], ['commit ref', /\b[A-Za-z0-9_./-]+@[0-9a-f]{7,40}\b/],
  ['machine identifier', /\b[A-Z][A-Z0-9]{1,}(?:_[A-Z0-9]{2,})+\b/], ['CLI flag', /(?<![A-Za-z0-9_-])--[a-z0-9][a-z0-9-]+\b/],
];
const HISTORY_HEADING_RE = /^#{2,6}\s*(?:(?:\d+(?:\.\d+)*|[一二三四五六七八九十]+)[.、．\s]+)?(?:滚动|版本|迭代|历史)?(?:演进|历史|变更记录|变更日志|Changelog)/i;
const CLEAN_REL_PATH_RE = /^(?:\.\/)?([A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_.-]+)+\.(?:mjs|js|ts|tsx|py|sh|json|yaml|yml|md|go|rs))$/;

export function runCheck(options = {}) {
  const { targetDir = '.', scope = '', archiveDirs = [], codeRepo = '', retired = [], maxScan = DEFAULT_MAX_SCAN } = options;
  const retiredTerms = normalizeTerms(retired), scan = scanWorkspace({ targetDir, scope, archiveDirs, maxScan });
  const mkCheck = (exitCode, fields) => ({
    ok: exitCode === 0, exitCode,
    result: {
      tool_version: TOOL_VERSION, command: 'check', target_dir: scan.docRoot, scan_root: scan.scanRoot, scope: scan.scope,
      coverage: 'partial', coverage_gaps: [], verdict: 'blocked', excluded_rule_count: scan.excludedRuleCount ?? 0,
      archive_file_count: 0, scanned_doc_count: 0, unreadable_dirs: 0, identity_unconfirmed_count: 0,
      unconfirmed_identity_files: [], handoff_files: [], errors: [], warnings: [],
      baseline_summary: { doc_topology: 'standalone_docs', total_occurrences: 0, tree_occurrences: 0, holders: [] }, docs: [], ...fields,
    },
  });
  const blocked = (code, msg, excl = 0, uDirs = 0) => mkCheck(1, { coverage_gaps: [code.toLowerCase()], excluded_rule_count: excl, unreadable_dirs: uDirs, warnings: [{ code, file: '.', line: 1, message: msg }] });
  if (scan.entryError) return blocked(scan.entryErrorCode, scan.entryError, scan.excludedRuleCount ?? 0, scan.entryErrorCode === 'ENTRY_UNREADABLE' ? 1 : 0);
  const cr = resolveCodeRepo(scan.docRoot, codeRepo, scan.globalRoots);
  if (cr.error) return blocked(cr.code, cr.error, cr.code === 'PROTECTED_RULE_TARGET' ? 1 : 0);

  const errors = [], warnings = [], codeRepoRoot = cr.root;
  const err = (code, file, line, message) => errors.push({ code, file, line, message });
  const warn = (code, file, line, message) => warnings.push({ code, file, line, message });
  const anchorCache = new Map(), handoffKeys = new Set(), unconfirmedKeys = new Set(), topDirCache = new Map();
  const relFromRoot = (p) => toPosix(path.relative(scan.docRoot, p)) || '.';
  const hasTopDir = (dir) => {
    if (!topDirCache.has(dir)) topDirCache.set(dir, [scan.docRoot, codeRepoRoot].some((r) => { if (!r) return false; try { return fs.statSync(path.join(r, dir)).isDirectory(); } catch { return false; } }));
    return topDirCache.get(dir);
  };
  const getAnchors = (absPath, st) => {
    const k = fileKey(st);
    if (anchorCache.has(k)) return anchorCache.get(k);
    try { const raw = fs.readFileSync(absPath, 'utf8').split(/\r?\n/), set = collectAnchors(stripFencesAndInline(raw), findFrontmatterEnd(raw)); anchorCache.set(k, set); return set; }
    catch { return new Set(); }
  };

  for (const uf of scan.unreadableFiles) err('UNREADABLE_FILE', uf.path, 1, `Unable to read markdown file: ${uf.error}`);
  for (const doc of scan.parsedDocs) {
    anchorCache.set(doc.identityKey, collectAnchors(doc.processedLines, doc.frontmatterEndLine));
    if (doc.role === 'live_handoff') handoffKeys.add(doc.identityKey);
    else if (doc.role === 'identity_unconfirmed') { unconfirmedKeys.add(doc.identityKey); warn('UNKNOWN_CONTRACT_ROLE', doc.path, 1, `Unconfirmed document role (${doc.reason}); explicit confirmation or contract header required`); }
  }

  for (const doc of scan.parsedDocs) {
    for (const lk of extractLinks(doc.processedLines, doc.frontmatterEndLine)) {
      const rawTgt = lk.target.replace(/^<|>$/g, '');
      if (/^(?:https?:|mailto:|tel:|data:|javascript:|file:)/i.test(rawTgt) || rawTgt.startsWith('`') || rawTgt.includes('${')) continue;
      const hi = rawTgt.indexOf('#'), pathPart = hi >= 0 ? rawTgt.slice(0, hi) : rawTgt, frag = hi >= 0 ? rawTgt.slice(hi + 1) : '';
      let lexAbs = doc.absPath, realAbs = doc.absPath, st = null;
      if (pathPart) {
        let dec = pathPart; try { dec = decodeURIComponent(pathPart); } catch { /* raw */ }
        lexAbs = pathPart.startsWith('/') ? path.resolve(scan.docRoot, `.${dec}`) : path.resolve(path.dirname(doc.absPath), dec);
        let sErr = null;
        try { st = fs.statSync(lexAbs); realAbs = realOrSelf(lexAbs); } catch (e) { sErr = e; realAbs = resolvePathWithExistingAncestor(lexAbs); }
        const isDir = Boolean(st?.isDirectory()) || dec.endsWith('/');
        const arch = matchArchiveTarget(lexAbs, scan.docRoot, scan.archiveSpecs, isDir) || matchArchiveTarget(realAbs, scan.docRoot, scan.archiveSpecs, isDir);
        if (arch) err('PROCESS_ARCHIVE_LINK', doc.path, lk.lineNo, `Business document must not link into archive directory "${arch}": ${rawTgt}`);
        const isProt = isProtectedRulePath(lexAbs, { baseDir: scan.docRoot, globalRoots: scan.globalRoots }) || isProtectedRulePath(realAbs, { baseDir: scan.docRoot, globalRoots: scan.globalRoots });
        if (!st) {
          if (isProt && (sErr?.code === 'EACCES' || sErr?.code === 'EPERM')) warn('PROTECTED_RULE_UNSTATTABLE', doc.path, lk.lineNo, `Protected rule target ${relFromRoot(lexAbs)} cannot be stat'd (${sErr.code})`);
          else err('BROKEN_LINK', doc.path, lk.lineNo, `Broken relative link target: ${rawTgt}`);
          continue;
        }
        if (isProt) { if (frag) warn('ANCHOR_UNVERIFIED_PROTECTED_RULE', doc.path, lk.lineNo, `Anchor #${frag} in protected rule target ${relFromRoot(lexAbs)} skipped (zero-read boundary)`); continue; }
        if (arch) continue;
      } else { try { st = fs.statSync(doc.absPath); } catch { st = null; } }

      if (frag && st?.isFile()) {
        let df = frag; try { df = decodeURIComponent(frag); } catch { /* raw */ }
        const anchors = getAnchors(realAbs, st);
        if (!anchors.has(df) && !anchors.has(df.toLowerCase())) err('BROKEN_ANCHOR', doc.path, lk.lineNo, `Missing anchor #${df} in ${relFromRoot(realAbs)}`);
      }
      if (pathPart && st && (doc.role === 'trunk' || doc.role === 'branch' || doc.role === 'ledger' || doc.role === 'single')) {
        const k = fileKey(st);
        if (handoffKeys.has(k)) err('VIBE_MAP_REVERSE_HANDOFF', doc.path, lk.lineNo, `Long-term business doc (${doc.role}) must not reverse-link to live handoff: ${rawTgt}`);
        else if (unconfirmedKeys.has(k)) warn('LINK_TO_UNCONFIRMED_HANDOFF_CANDIDATE', doc.path, lk.lineNo, `Link points to unconfirmed handoff-like document ${relFromRoot(realAbs)}`);
      }
    }

    let stopLineNo = 0;
    if (doc.hasHeader) {
      for (const item of doc.processedLines) {
        if (item.inCode || item.lineNo <= doc.frontmatterEndLine) continue;
        for (const m of item.text.matchAll(/<a\s+[^>]*id=["']([^"']+)["'][^>]*>/gi)) if (m[1].toLowerCase() !== 'baseline') warn('VIBE_MAP_EXTRA_HTML_ANCHOR', doc.path, item.lineNo, `Non-baseline manual HTML anchor <a id="${m[1]}"> in doc-vibe-map`);
      }
      stopLineNo = doc.processedLines.find((l) => !l.inCode && l.lineNo > doc.frontmatterEndLine && l.lineNo > doc.headerEndLine && l.raw.trim() === '---')?.lineNo || 0;
      if (stopLineNo > 0 && (doc.role === 'trunk' || doc.role === 'branch' || doc.role === 'single')) {
        for (const item of doc.processedLines) {
          if (item.lineNo <= doc.headerEndLine || item.lineNo >= stopLineNo || item.inCode) continue;
          if (UPPER_LINK_RE.test(item.text)) err('VIBE_MAP_UPPER_LINK', doc.path, item.lineNo, 'Clickable or reference link detected above doc-vibe-map stop-line');
          for (const [label, re] of UPPER_TECH_PATTERNS) { const m = item.raw.match(re); if (m) { err('VIBE_MAP_UPPER_TECH_LITERAL', doc.path, item.lineNo, `Technical literal (${label}: ${m[0].trim()}) detected above doc-vibe-map stop-line`); break; } }
        }
      } else if (!stopLineNo && (doc.role === 'trunk' || doc.role === 'branch')) err('VIBE_MAP_MISSING_STOPLINE', doc.path, 1, `doc-vibe-map (${doc.role}) has no standalone --- stop-line`);
    }

    if (retiredTerms.length && doc.role !== 'ledger' && doc.role !== 'live_handoff') {
      let skipHistLevel = 0;
      for (const item of doc.processedLines) {
        if (item.lineNo <= doc.frontmatterEndLine) continue;
        if (!item.inCode) {
          const hm = item.raw.match(/^(#{1,6})\s+/);
          if (hm) {
            const lvl = hm[1].length;
            if (HISTORY_HEADING_RE.test(item.raw)) { if (!skipHistLevel || lvl <= skipHistLevel) skipHistLevel = lvl; continue; }
            if (skipHistLevel && lvl <= skipHistLevel) skipHistLevel = 0;
          }
        }
        if (skipHistLevel) continue;
        for (const term of retiredTerms) if (item.raw.includes(term)) err('RETIRED_TERM_RESIDUE', doc.path, item.lineNo, `Retired term "${term}" still appears in active section`);
      }
    }

    const skipUpper = doc.hasHeader && stopLineNo > 0 && (doc.role === 'trunk' || doc.role === 'branch' || doc.role === 'single');
    for (const item of doc.processedLines) {
      if (item.inCode || item.lineNo <= doc.frontmatterEndLine || (doc.hasHeader && item.lineNo <= doc.headerEndLine) || (skipUpper && item.lineNo <= stopLineNo)) continue;
      const seen = new Set();
      for (const sm of item.raw.matchAll(/`([^`\n]+)`/g)) {
        const span = sm[1].trim(), pm = !/[<>*{}?$\s]|\.\./.test(span) && !seen.has(span) ? span.match(CLEAN_REL_PATH_RE) : null;
        if (!pm || !hasTopDir(pm[1].split('/')[0])) continue;
        if (![scan.docRoot, codeRepoRoot, path.dirname(doc.absPath)].some((b) => { if (!b) return false; try { fs.statSync(path.join(b, pm[1])); return true; } catch { return false; } })) {
          seen.add(span); warn('MISSING_REFERENCED_PATH', doc.path, item.lineNo, `Referenced repo path "${span}" not found in doc root or code repo`);
        }
      }
    }
  }

  const treeDocs = scan.parsedDocs.filter((d) => d.role === 'trunk' || d.role === 'branch' || d.role === 'ledger');
  const trunkDocs = scan.parsedDocs.filter((d) => d.role === 'trunk'), topology = treeDocs.length ? 'map_tree' : 'standalone_docs', holders = [];
  let totalBaseline = 0, treeBaseline = 0;
  for (const doc of scan.parsedDocs) {
    if (doc.baseline_count > 0) { holders.push({ path: doc.path, role: doc.role, count: doc.baseline_count }); totalBaseline += doc.baseline_count; }
    if (doc.role === 'live_handoff' && doc.baseline_count >= 1) err('HANDOFF_FORBIDDEN_BASELINE', doc.path, 1, `Live handoff must not contain <a id="baseline"> (found ${doc.baseline_count})`);
    if (doc.baseline_count >= 2) err('DUPLICATE_BASELINE', doc.path, 1, `File contains ${doc.baseline_count} <a id="baseline"> anchors; at most 1 allowed`);
  }
  if (topology === 'map_tree') {
    for (const doc of treeDocs) { treeBaseline += doc.baseline_count; if ((doc.role === 'branch' || doc.role === 'ledger') && doc.baseline_count > 0) err('MISPLACED_BASELINE', doc.path, 1, `Only trunk may hold <a id="baseline"> in a map_tree (found in ${doc.role})`); }
    if (!trunkDocs.length) err('MISSING_TRUNK', '.', 1, 'map_tree contains branch/ledger documents but no trunk document');
    if (!treeBaseline || (trunkDocs.length && !trunkDocs.reduce((s, d) => s + d.baseline_count, 0))) err('MISSING_BASELINE', trunkDocs[0]?.path || '.', 1, 'map_tree trunk is missing required unique <a id="baseline"> anchor');
    const treeHolders = treeDocs.filter((d) => d.baseline_count > 0);
    if (treeHolders.length > 1) err('DUPLICATE_BASELINE', treeHolders.map((d) => d.path).join(', '), 1, `Multiple tree documents hold <a id="baseline"> (${treeHolders.length} files)`);
    for (const doc of scan.parsedDocs) if (doc.role === 'single' && doc.baseline_count === 1) warn('STANDALONE_BASELINE_IN_TREE', doc.path, 1, 'Standalone single doc defines <a id="baseline"> alongside a map_tree');
  }

  const docs = scan.parsedDocs.map(serializeDoc), unconfirmed = docs.filter((d) => d.role === 'identity_unconfirmed').map((d) => d.path);
  const verdict = errors.length ? 'failed' : unconfirmed.length ? 'blocked' : scan.coverage === 'complete' ? 'full_pass' : 'partial_pass';
  return mkCheck(verdict === 'full_pass' ? 0 : verdict === 'partial_pass' ? 2 : 1, {
    coverage: scan.coverage, coverage_gaps: scan.coverageGaps, verdict, archive_file_count: scan.archiveFileCount,
    scanned_doc_count: docs.length, unreadable_dirs: scan.unreadableDirs, identity_unconfirmed_count: unconfirmed.length,
    unconfirmed_identity_files: unconfirmed, handoff_files: docs.filter((d) => d.role === 'live_handoff').map((d) => d.path),
    errors, warnings, baseline_summary: { doc_topology: topology, total_occurrences: totalBaseline, tree_occurrences: treeBaseline, holders }, docs,
  });
}

// ---- Subcommand 3: runSnapshot ----

export function runSnapshot(filePaths = []) {
  const globalRoots = getGlobalRuleRoots();
  const files = filePaths.map((input) => {
    const abs = path.resolve(input), prot = isProtectedRulePath(abs, { globalRoots });
    let st = null; try { st = fs.statSync(abs); } catch { /* missing */ }
    const base = { input, path: abs, exists: Boolean(st), readable: false, protected_rule_refused: prot, sha256_12: null, sha256: null, bytes: null, lines: null };
    if (prot || !st?.isFile()) return base;
    try {
      const buf = fs.readFileSync(abs), sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      return { ...base, readable: true, sha256_12: sha256.slice(0, 12), sha256, bytes: buf.length, lines: countLines(buf.toString('utf8')) };
    } catch (e) { return { ...base, error: e.code || e.message }; }
  });
  return { ok: true, exitCode: 0, result: { tool_version: TOOL_VERSION, command: 'snapshot', files } };
}

// ---- Subcommand 4: runVerify (Proposal Gate + Pre/Post Verification) ----
const parseHashCounts = (tok) => {
  const [sha, l, b] = tok.trim().split(':'), ok = /^\d+$/.test(l || '') && /^\d+$/.test(b || '');
  return { sha: sha.trim(), pre_lines: ok ? Number.parseInt(l, 10) : null, pre_bytes: ok ? Number.parseInt(b, 10) : null };
};
function parseExpectSpec(rawSpec) {
  const s = String(rawSpec || '').trim().replace(/^`|`$/g, ''), at = s.lastIndexOf('@');
  if (at <= 0 || at === s.length - 1) return null;
  const specPath = s.slice(0, at).trim(), rhs = s.slice(at + 1).trim();
  const [a, b] = rhs.includes('->') ? rhs.split('->').map(parseHashCounts) : [parseHashCounts(rhs), null];
  return { raw: s, path: specPath, pre_sha: a.sha, post_sha: b ? b.sha : a.sha, pre_lines: a.pre_lines ?? b?.pre_lines ?? null, pre_bytes: a.pre_bytes ?? b?.pre_bytes ?? null };
}
function parseEvidenceSpec(rawSpec) {
  const s = String(rawSpec || '').trim().replace(/^`|`$/g, '');
  if (!s) return null;
  if (/口述依据/.test(s)) return { kind: 'verbal', raw: '口述依据' };
  const gm = s.match(/^git:(.+)@([0-9a-f]{7,40})$/i);
  if (gm) return { kind: 'git', raw: s, repo: gm[1].trim(), expected_sha: gm[2].toLowerCase() };
  const exp = parseExpectSpec(s);
  return exp ? { kind: 'file', raw: s, path: exp.path, expected_sha: exp.pre_sha } : null;
}
function extractInlineSpecs(text) {
  const seen = new Set(), add = (tok) => { const c = tok.trim().replace(/^[（(「『【\[]+|[）)」』】\].,;；，。、]+$/g, ''); if (c) seen.add(c); };
  const rest = text.replace(/`([^`\n]+)`/g, (_, inner) => { if (inner.includes('@') || /口述依据/.test(inner)) add(inner); return ' '; });
  for (const m of rest.matchAll(/git:[^\s、，,;；（）()]+@[0-9a-f]{7,40}|[^\s、，,;；（）()]+@(?:[0-9a-f]{7,64}|ABSENT)(?::\d+:\d+)?(?:->(?:[0-9a-f]{7,64}|ABSENT)(?::\d+:\d+)?)?|口述依据/gi)) add(m[0]);
  return [...seen];
}
function extractSection2Paths(text) {
  const cleaned = String(text || '').replace(/[（(][^（）()]*?来自[^（）()]*?\[C\d+\][^（）()]*?[）)]/g, ' ');
  let sep = -1, inTick = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '`') { inTick = !inTick; continue; }
    if (inTick) continue;
    if (ch === '：' || ch === '·' || ch === '—' || (ch === ':' && !/[\\\/\d]/.test(cleaned[i + 1] || ''))) { sep = i; break; }
  }
  const head = (sep > 0 ? cleaned.slice(0, sep) : cleaned).trim();
  const out = [], add = (raw) => {
    const p = raw.trim().replace(/^`|`$/g, '').split('@')[0].trim();
    if (p && !out.includes(p) && (/[\/\\]/.test(p) || /\.[A-Za-z0-9]{1,8}$/.test(p))) out.push(p);
  };
  for (const m of head.matchAll(/`([^`\n]+)`/g)) add(m[1]);
  if (!out.length) {
    const lead = head.split(/[\s（(]/)[0];
    if (lead) for (const part of lead.split(/[、,，]/)) add(part);
  }
  return out;
}
function parseProposal(content) {
  let handoffSnapshot = null, sec = 0, cur = null, inNote = false;
  const s1 = [], s2 = [], s4 = [], s5 = [], itemRe = /^\s*-\s+\[([ xX])\]\s+(?:\*\*|`)?\[([CDR]\d+)\](?:\*\*|`)?\s*(.*)$/;
  for (const { raw, inCode } of stripFencesAndInline(String(content ?? '').split(/\r?\n/))) {
    if (inCode) continue;
    if (/^##\s+/.test(raw)) {
      cur = null; inNote = false;
      sec = /^##\s+(?:一[、.\s]|1[、.\s])/.test(raw) ? 1 : /^##\s+(?:二[、.\s]|2[、.\s])/.test(raw) ? 2 : /^##\s+(?:四[、.\s]|4[、.\s])/.test(raw) ? 4 : /^##\s+(?:五[、.\s]|5[、.\s])/.test(raw) ? 5 : 0;
      continue;
    }
    if (sec === 0) { inNote = false; const hm = raw.match(/(?:\*\*)?Handoff\s*快照(?:\*\*)?\s*[：:]\s*(.+)$/i); if (hm) handoffSnapshot = extractInlineSpecs(hm[1]).map(parseExpectSpec).find(Boolean) || handoffSnapshot; continue; }
    const nm = raw.match(/^\s*>\s*(?:\*\*)?批注(?:\*\*)?\s*[：:]\s*(.*)$/);
    if (nm) { inNote = true; const note = nm[1].replace(/<!--[\s\S]*?-->/g, '').trim(); if (note && cur) cur.annotations.push(note); continue; }
    if (inNote) {
      const cont = raw.match(/^\s*>\s*(.*)$/);
      if (cont) { const note = cont[1].replace(/<!--[\s\S]*?-->/g, '').trim(); if (note && cur) cur.annotations.push(note); continue; }
      inNote = false;
    }
    if (sec === 2) { const m2 = raw.match(/^\s*-\s+\[([ xX])\]\s+(.+)$/); if (m2) { cur = { checked: m2[1].toLowerCase() === 'x', text: m2[2].trim(), paths: extractSection2Paths(m2[2]), refs: [...new Set([...m2[2].matchAll(/\[(C\d+)\]/g)].map((x) => x[1]))], annotations: [] }; s2.push(cur); } continue; }
    const im = raw.match(itemRe);
    if (im && ((sec === 1 && im[2][0] === 'C') || (sec === 4 && im[2][0] === 'D') || (sec === 5 && im[2][0] === 'R'))) {
      cur = { id: im[2], checked: im[1].toLowerCase() === 'x', title: im[3].trim(), temporality: '现状核实', targets: sec === 4 ? extractInlineSpecs(im[3]).map(parseExpectSpec).filter(Boolean) : [], evidences: [], handoff_todos: [], annotations: [] };
      (sec === 1 ? s1 : sec === 4 ? s4 : s5).push(cur); continue;
    }
    const sub = sec === 1 && cur && raw.match(/^\s*(?:[-*+]\s+)?(?:\*\*)?(时效属性|拟写目标|关键依据|关联\s*Handoff\s*待办)(?:\*\*)?\s*[：:]\s*(.+)$/i);
    if (!sub) continue;
    const k = sub[1].replace(/\s+/g, ''), v = sub[2].trim();
    if (k === '时效属性') cur.temporality = /固定历史快照/.test(v) ? '固定历史快照' : '现状核实';
    else if (k === '拟写目标') cur.targets.push(...extractInlineSpecs(v).map(parseExpectSpec).filter(Boolean));
    else if (k === '关键依据') cur.evidences.push(...extractInlineSpecs(v).map(parseEvidenceSpec).filter(Boolean));
    else if (v && !/^(?:无|none|n\/a|-|—)$/i.test(v)) v.split(/[、,，;；]/).map((t) => t.trim()).filter(Boolean).forEach((t) => { if (!cur.handoff_todos.includes(t)) cur.handoff_todos.push(t); });
  }
  return { handoffSnapshot, s1, s2, s4, s5 };
}
function checkFileHash(specPath, expectedSha, docRoot, codeRepoRoot, globalRoots, isEvidence = false) {
  let abs = path.isAbsolute(specPath) ? path.resolve(specPath) : path.resolve(docRoot, specPath);
  if (isEvidence && !path.isAbsolute(specPath) && codeRepoRoot && !fs.existsSync(abs) && fs.existsSync(path.resolve(codeRepoRoot, specPath))) abs = path.resolve(codeRepoRoot, specPath);
  const prot = isProtectedRulePath(abs, { baseDir: docRoot, globalRoots }) || (codeRepoRoot ? isProtectedRulePath(abs, { baseDir: codeRepoRoot, globalRoots }) : false);
  const base = { path: specPath, abs_path: abs, expected_sha: expectedSha, actual_sha: null, status: 'drifted', protected_rule_refused: prot, exists: false, lines: null, bytes: null };
  if (prot) return { ...base, status: 'protected' };
  let st; try { st = fs.statSync(abs); } catch (e) { return e.code === 'ENOENT' ? { ...base, actual_sha: 'ABSENT', status: String(expectedSha).toUpperCase() === 'ABSENT' ? 'match' : 'drifted', lines: 0, bytes: 0 } : { ...base, error: e.code || e.message }; }
  if (!st.isFile()) return { ...base, exists: true };
  try {
    const buf = fs.readFileSync(abs), sha = crypto.createHash('sha256').update(buf).digest('hex');
    const ok = String(expectedSha).toUpperCase() !== 'ABSENT' && sha.startsWith(String(expectedSha).toLowerCase());
    return { ...base, exists: true, actual_sha: sha.slice(0, 12), status: ok ? 'match' : 'drifted', lines: countLines(buf.toString('utf8')), bytes: buf.length };
  } catch (e) { return { ...base, exists: true, error: e.code || e.message }; }
}
function checkEvidence(ev, docRoot, codeRepoRoot, globalRoots) {
  if (ev.kind === 'verbal') return { ...ev, status: 'match', protected_rule_refused: false };
  if (ev.kind === 'git') {
    let repoAbs = path.isAbsolute(ev.repo) ? path.resolve(ev.repo) : ev.repo === '.' ? (codeRepoRoot || docRoot) : path.resolve(docRoot, ev.repo);
    if (!fs.existsSync(repoAbs) && codeRepoRoot && !path.isAbsolute(ev.repo) && fs.existsSync(path.resolve(codeRepoRoot, ev.repo))) repoAbs = path.resolve(codeRepoRoot, ev.repo);
    if (isProtectedRulePath(repoAbs, { globalRoots })) return { ...ev, status: 'protected', protected_rule_refused: true };
    const hd = runGit(repoAbs, ['rev-parse', '--verify', '-q', 'HEAD']);
    return { ...ev, actual_sha: hd.ok ? hd.stdout.slice(0, 12) : null, status: hd.ok && hd.stdout.toLowerCase().startsWith(ev.expected_sha) ? 'match' : 'drifted', protected_rule_refused: false };
  }
  return { ...ev, ...checkFileHash(ev.path, ev.expected_sha, docRoot, codeRepoRoot, globalRoots, true) };
}
const baseGate = (item, s2ById, hasSection2, canonKey) => {
  const s2Refs = s2ById.get(item.id) || [];
  const reasons = [
    ...(!item.checked ? ['UNCHECKED'] : []),
    ...(s2Refs.some((x) => !x.checked) ? ['SECTION2_UNCHECKED'] : []),
    ...(item.annotations.length || s2Refs.some((x) => x.annotations.length) ? ['HAS_ANNOTATION'] : []),
    ...(!item.targets.length ? ['MISSING_TARGET_SNAPSHOT'] : []),
    ...(!item.evidences.length ? ['MISSING_EVIDENCE_SNAPSHOT'] : []),
  ];
  if (hasSection2) {
    if (!s2Refs.length) reasons.push('SECTION2_MISSING');
    else if (item.targets.length) {
      const targetKeys = new Set(item.targets.map((t) => canonKey(t.path)));
      const s2PathKeys = new Set(s2Refs.flatMap((x) => (x.paths || []).map(canonKey)));
      const missingInS2 = [...targetKeys].some((k) => !s2PathKeys.has(k));
      const strayExclusiveS2 = s2Refs.some((x) => x.refs.length === 1 && (x.paths || []).some((p) => !targetKeys.has(canonKey(p))));
      if (!s2PathKeys.size || missingInS2 || strayExclusiveS2) reasons.push('SECTION2_TARGET_MISMATCH');
    }
  }
  return reasons;
};
function buildTodoMap(s1) {
  const map = new Map();
  for (const item of s1) for (const t of item.handoff_todos) { const arr = map.get(t) || map.set(t, []).get(t); if (!arr.includes(item.id)) arr.push(item.id); }
  return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

export function runVerify(options = {}) {
  const { targetDir = '.', proposal = '', expect = [], evidence = [], after = false, scope = '', codeRepo = '', archiveDirs = [], retired = [], maxScan = DEFAULT_MAX_SCAN } = options;
  const globalRoots = getGlobalRuleRoots(), mode = after ? 'after' : 'pre_write';
  const fail = (code, msg) => ({ ok: false, exitCode: 1, error: msg, result: { tool_version: TOOL_VERSION, command: 'verify', mode, target_dir: path.resolve(targetDir), verdict: 'failed', error_code: code, error: msg } });

  const tRes = resolveTargetDir(targetDir, globalRoots); if (tRes.error) return fail(tRes.code, tRes.error);
  const { docRoot } = tRes, cr = resolveCodeRepo(docRoot, codeRepo, globalRoots); if (cr.error) return fail(cr.code, cr.error);
  const codeRepoRoot = cr.root;

  let parsed = null;
  if (proposal) {
    const pAbs = path.resolve(proposal);
    if (isProtectedRulePath(pAbs, { baseDir: docRoot, globalRoots })) return fail('PROTECTED_RULE_TARGET', `Proposal path is protected: ${proposal}`);
    try { parsed = parseProposal(fs.readFileSync(pAbs, 'utf8')); } catch (e) { return fail('ENTRY_UNREADABLE', `Unable to read proposal: ${proposal} (${e.code || e.message})`); }
  }
  const expectSpecs = [], evidenceSpecs = [];
  for (const raw of Array.isArray(expect) ? expect : expect ? [expect] : []) { const p = parseExpectSpec(raw); if (!p) return fail('INVALID_SPEC', `Invalid --expect spec: ${raw}`); expectSpecs.push(p); }
  for (const raw of Array.isArray(evidence) ? evidence : evidence ? [evidence] : []) { const p = parseEvidenceSpec(raw); if (!p) return fail('INVALID_SPEC', `Invalid --evidence spec: ${raw}`); evidenceSpecs.push(p); }

  const s2ById = new Map();
  const hasSection2 = Boolean(parsed?.s2?.length);
  for (const s2i of parsed?.s2 || []) for (const ref of s2i.refs) (s2ById.get(ref) || s2ById.set(ref, []).get(ref)).push(s2i);
  const canonKey = (p) => toPosix(path.resolve(docRoot, p));
  const mkVer = (ok, body) => ({ ok, exitCode: ok ? 0 : 1, result: { tool_version: TOOL_VERSION, command: 'verify', mode, target_dir: docRoot, verdict: ok ? 'passed' : 'failed', ...body } });

  if (!after) {
    const directExp = expectSpecs.map((sp) => checkFileHash(sp.path, sp.pre_sha, docRoot, codeRepoRoot, globalRoots));
    const directEv = evidenceSpecs.map((ev) => checkEvidence(ev, docRoot, codeRepoRoot, globalRoots));
    const directOk = ![...directExp, ...directEv].some((c) => c.status !== 'match');
    if (!parsed) return mkVer(directOk, { expect_checks: directExp, evidence_checks: directEv, executable_items: [], skipped_items: [], eligible_handoff_todos: [], approved_section4_items: [], approved_rule_cards: [] });

    const handoffChk = parsed.handoffSnapshot ? checkFileHash(parsed.handoffSnapshot.path, parsed.handoffSnapshot.pre_sha, docRoot, codeRepoRoot, globalRoots) : null;
    const executable = [], skipped = [];
    let checkedProt = handoffChk?.status === 'protected';
    for (const item of parsed.s1) {
      const reasons = baseGate(item, s2ById, hasSection2, canonKey), addR = (r) => { if (!reasons.includes(r)) reasons.push(r); };
      const tChks = item.targets.map((t) => checkFileHash(t.path, t.pre_sha, docRoot, codeRepoRoot, globalRoots));
      for (const tc of tChks) { if (tc.status === 'protected') { addR('PROTECTED_TARGET'); if (item.checked) checkedProt = true; } else if (tc.status !== 'match') addR('TARGET_DRIFTED'); }
      const eChks = item.evidences.map((ev) => checkEvidence(ev, docRoot, codeRepoRoot, globalRoots));
      for (const ec of eChks) { if (ec.status === 'protected') { addR('PROTECTED_TARGET'); if (item.checked) checkedProt = true; } else if (item.temporality !== '固定历史快照' && ec.status !== 'match') addR('EVIDENCE_DRIFTED'); }
      if (!reasons.length) executable.push({ id: item.id, title: item.title, temporality: item.temporality, targets: item.targets.map((t) => t.path), handoff_todos: item.handoff_todos });
      else skipped.push({ id: item.id, title: item.title, reasons, target_checks: tChks, evidence_checks: eChks });
    }
    const execSet = new Set(executable.map((x) => x.id));
    const eligibleTodos = (!handoffChk || handoffChk.status === 'match') ? buildTodoMap(parsed.s1).filter(([, ids]) => ids.every((id) => execSet.has(id))).map(([t]) => t) : [];
    const approvedS4 = parsed.s4.filter((d) => d.checked && !d.annotations.length && !d.targets.some((t) => isProtectedRulePath(path.resolve(docRoot, t.path), { baseDir: docRoot, globalRoots }))).map((d) => ({ id: d.id, title: d.title }));
    const approvedR = parsed.s5.filter((r) => r.checked && !r.annotations.length).map((r) => ({ id: r.id, title: r.title }));
    return mkVer(directOk && !checkedProt && executable.length > 0, {
      handoff_snapshot: handoffChk, expect_checks: directExp, evidence_checks: directEv,
      executable_items: executable, skipped_items: skipped, eligible_handoff_todos: eligibleTodos,
      approved_section4_items: approvedS4, approved_rule_cards: approvedR,
    });
  }

  const checkOut = runCheck({ targetDir: docRoot, scope, archiveDirs, codeRepo, retired, maxScan });
  const checkVerdict = checkOut.result.verdict;
  const checkClean = checkVerdict === 'full_pass', checkPartialOnly = checkVerdict === 'partial_pass';
  const expectByKey = new Map(), expectChecks = [], deltas = [], view1Items = [], buckets = new Map();
  const getBucket = (specPath, role, chk) => {
    const k = canonKey(specPath);
    if (!buckets.has(k)) buckets.set(k, {
      path: specPath, role, expected_sha: chk.expected_sha, actual_sha: chk.actual_sha, write_ok: chk.status === 'match',
      protected_rule_refused: chk.protected_rule_refused, lines: chk.lines, bytes: chk.bytes,
      delta_lines: chk.delta_lines ?? null, delta_bytes: chk.delta_bytes ?? null, linked_items: [], written_drifts: [],
    });
    return buckets.get(k);
  };
  for (const sp of expectSpecs) {
    const chk = checkFileHash(sp.path, sp.post_sha, docRoot, codeRepoRoot, globalRoots);
    const dl = sp.pre_lines !== null && chk.lines !== null ? chk.lines - sp.pre_lines : null;
    const db = sp.pre_bytes !== null && chk.bytes !== null ? chk.bytes - sp.pre_bytes : null;
    const rec = { ...chk, pre_sha: sp.pre_sha, post_sha: sp.post_sha, delta_lines: dl, delta_bytes: db };
    expectByKey.set(canonKey(sp.path), rec); expectChecks.push(rec);
    deltas.push({ path: sp.path, lines: chk.lines, bytes: chk.bytes, delta_lines: dl, delta_bytes: db });
    getBucket(sp.path, 'written', rec);
  }
  const directEv = evidenceSpecs.map((ev) => checkEvidence(ev, docRoot, codeRepoRoot, globalRoots));
  let anyEvDrift = directEv.some((e) => e.status !== 'match');
  let anyProt = expectChecks.some((c) => c.status === 'protected') || directEv.some((e) => e.status === 'protected');
  let anyItemFailed = false;

  for (const item of parsed?.s1 || []) {
    const gate = baseGate(item, s2ById, hasSection2, canonKey);
    const writtenCount = item.targets.filter((t) => expectByKey.has(canonKey(t.path))).length;
    const allTargetsWritten = !gate.length && item.targets.length > 0 && writtenCount === item.targets.length;
    const partialTargetsWritten = !gate.length && writtenCount > 0 && writtenCount < item.targets.length;
    const isWritten = allTargetsWritten || partialTargetsWritten;
    const evRes = item.evidences.map((ev) => checkEvidence(ev, docRoot, codeRepoRoot, globalRoots));
    const driftedEvs = item.temporality === '固定历史快照' ? [] : evRes.filter((e) => e.status !== 'match').map((e) => e.raw);
    if (isWritten && evRes.some((e) => e.status === 'protected')) anyProt = true;

    const reasons = [...gate];
    if (partialTargetsWritten) reasons.push('PARTIAL_TARGET_UNWRITTEN');
    for (const t of item.targets) {
      const expRec = expectByKey.get(canonKey(t.path));
      if (expRec) {
        const b = getBucket(t.path, 'written', expRec);
        if (!b.linked_items.includes(item.id)) b.linked_items.push(item.id);
        if (isWritten) { if (expRec.status !== 'match') reasons.push(expRec.status === 'protected' ? 'PROTECTED_TARGET' : 'TARGET_MISMATCH'); b.written_drifts.push(...driftedEvs); }
      } else {
        const unt = checkFileHash(t.path, t.pre_sha, docRoot, codeRepoRoot, globalRoots);
        if (unt.status === 'protected') { if (item.checked) anyProt = true; continue; }
        const b = getBucket(t.path, 'untouched', unt);
        if (!b.linked_items.includes(item.id)) b.linked_items.push(item.id);
        if (isWritten && unt.status !== 'match') reasons.push('TARGET_MISMATCH');
      }
    }
    if (isWritten) {
      if (driftedEvs.length) { reasons.push('EVIDENCE_DRIFTED'); anyEvDrift = true; }
      const st = reasons.length ? 'failed' : 'verified';
      if (st === 'failed') anyItemFailed = true;
      view1Items.push({ id: item.id, title: item.title, status: st, reasons: [...new Set(reasons)] });
    } else view1Items.push({ id: item.id, title: item.title, status: 'skipped', reasons: gate.length ? gate : ['NOT_WRITTEN'] });
  }

  const view2Files = [...buckets.values()].map(({ written_drifts, ...b }) => { const d = [...new Set(written_drifts)]; return { ...b, evidence_valid: !d.length, drifted_evidences: d }; });
  const view3Todos = [];
  if (parsed) {
    let hStatus = 'none';
    if (parsed.handoffSnapshot) {
      const hk = canonKey(parsed.handoffSnapshot.path);
      hStatus = expectByKey.has(hk) ? (expectByKey.get(hk).status === 'match' ? 'updated' : 'drifted')
        : (checkFileHash(parsed.handoffSnapshot.path, parsed.handoffSnapshot.pre_sha, docRoot, codeRepoRoot, globalRoots).status === 'match' ? 'match' : 'drifted');
    }
    const v1Map = new Map(view1Items.map((i) => [i.id, i]));
    for (const [todo, ids] of buildTodoMap(parsed.s1)) {
      const ready = ids.every((id) => v1Map.get(id)?.status === 'verified') && hStatus !== 'drifted';
      view3Todos.push({ todo, linked_items: ids, handoff_snapshot_status: hStatus, status: ready ? (hStatus === 'updated' ? 'closed' : 'ready_to_close') : 'blocked' });
    }
  }
  const hasVerifiedItem = !parsed || view1Items.some((i) => i.status === 'verified');
  const coreOk = !anyItemFailed && hasVerifiedItem && view2Files.every((f) => f.write_ok && !f.protected_rule_refused) && !anyEvDrift && !anyProt;
  const finalVerdict = (coreOk && checkClean) ? 'passed' : (coreOk && checkPartialOnly) ? 'partial_pass' : 'failed';
  return {
    ok: finalVerdict === 'passed', exitCode: finalVerdict === 'passed' ? 0 : finalVerdict === 'partial_pass' ? 2 : 1,
    result: {
      tool_version: TOOL_VERSION, command: 'verify', mode, target_dir: docRoot, verdict: finalVerdict,
      check: checkOut.result, deltas, expect_checks: expectChecks, evidence_checks: directEv,
      views: { view1_items: view1Items, view2_files: view2Files, view3_handoff_todos: view3Todos },
    },
  };
}

// ---- Human-Readable Formatters & CLI Entrypoint ----
function formatText(cmd, r) {
  if (cmd === 'inventory') {
    const t = r.tree_summary;
    return [
      `# waa-neat-freak doc-tool v${r.tool_version} — inventory`, `target_dir=${r.target_dir}`,
      `coverage=${r.coverage}${r.coverage_gaps.length ? ` (${r.coverage_gaps.join(', ')})` : ''}`,
      `scanned_doc_count=${r.scanned_doc_count} displayed_doc_count=${r.displayed_doc_count} display_truncated=${r.display_truncated}`,
      `excluded_rule_count=${r.excluded_rule_count} archive_file_count=${r.archive_file_count} unreadable_dirs=${r.unreadable_dirs}`,
      ...(t ? [`topology=${t.doc_topology} trunk=${t.trunk_count} branch=${t.branch_count} ledger=${t.ledger_count} single=${t.single_count} live_handoff=${t.live_handoff_count} untagged=${t.untagged_doc_count} unconfirmed=${t.identity_unconfirmed_count}`] : []),
      '', '## code-repo', r.code_repo ? `mode=${r.code_repo.mode} branch=${r.code_repo.branch} head_sha=${r.code_repo.head_sha} status_entries=${r.code_repo.status_entries} changes_source=${r.code_repo.changes_source}` : 'none',
      '', '## handoffs', ...(r.handoffs.length ? r.handoffs : ['(none)']),
      ...(r.stale_copy_candidates?.length ? ['', '## stale_copy_candidates', ...r.stale_copy_candidates] : []),
      '', '## docs', ...r.docs.slice(0, r.displayed_doc_count).map((d) => `${d.path}\trole=${d.role}\tsource=${d.role_source}\tbaseline=${d.has_baseline}\tsha256_12=${d.sha256_12}`),
      ...(r.display_truncated ? [`... display truncated (${r.displayed_doc_count}/${r.scanned_doc_count} shown)`] : []),
    ].join('\n') + '\n';
  }
  if (cmd === 'check') return [
    `# waa-neat-freak doc-tool v${r.tool_version} — check`, `target_dir=${r.target_dir}`,
    `verdict=${r.verdict} coverage=${r.coverage}${r.coverage_gaps.length ? ` (${r.coverage_gaps.join(', ')})` : ''}`,
    `scanned_doc_count=${r.scanned_doc_count} excluded_rule_count=${r.excluded_rule_count} archive_file_count=${r.archive_file_count} identity_unconfirmed_count=${r.identity_unconfirmed_count}`,
    `errors=${r.errors.length} warnings=${r.warnings.length}`,
    ...r.errors.map((e) => `[ERROR] ${e.code} ${e.file}:${e.line} - ${e.message}`),
    ...r.warnings.map((w) => `[WARN]  ${w.code} ${w.file}:${w.line} - ${w.message}`),
  ].join('\n') + '\n';
  if (cmd === 'snapshot') return [`# waa-neat-freak doc-tool v${r.tool_version} — snapshot`, ...r.files.map((f) =>
    f.protected_rule_refused ? `${f.input}\texists=${f.exists}\tprotected_rule_refused=true` : !f.exists ? `${f.input}\texists=false`
    : !f.readable ? `${f.input}\texists=true\treadable=false` : `${f.input}\texists=true\treadable=true\tsha256_12=${f.sha256_12}\tbytes=${f.bytes}\tlines=${f.lines}`,
  )].join('\n') + '\n';
  return [
    `# waa-neat-freak doc-tool v${r.tool_version} — verify (${r.mode})`, `target_dir=${r.target_dir}`, `verdict=${r.verdict}`,
    ...(r.error ? [`[ERROR] ${r.error_code || 'VERIFY_ERROR'} - ${r.error}`] : []),
    ...(r.mode === 'pre_write'
      ? [`executable=${r.executable_items?.length ?? 0} skipped=${r.skipped_items?.length ?? 0} eligible_todos=${r.eligible_handoff_todos?.length ?? 0}`, ...(r.skipped_items || []).map((s) => `[SKIP] ${s.id} (${s.reasons.join(', ')})`)]
      : r.views ? [`check_verdict=${r.check?.verdict} errors=${r.check?.errors?.length ?? 0} warnings=${r.check?.warnings?.length ?? 0}`, ...r.views.view2_files.map((f) => `[FILE] ${f.path} role=${f.role} write_ok=${f.write_ok} evidence_valid=${f.evidence_valid} lines=${f.lines} delta_lines=${f.delta_lines === null ? 'n/a' : `${f.delta_lines >= 0 ? '+' : ''}${f.delta_lines}`}`)] : []),
  ].join('\n') + '\n';
}
const printUsage = (s = process.stderr) => s.write([
  `waa-neat-freak doc-tool v${TOOL_VERSION} (read-only)`, 'Usage:',
  '  doc-tool.mjs inventory [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--max-display <n>] [--max-scan <n>] [--json]',
  '  doc-tool.mjs check     [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--retired <terms>] [--max-scan <n>] [--json]',
  '  doc-tool.mjs snapshot  <file1> [file2 ...] [--json]',
  '  doc-tool.mjs verify    [targetDir] [--proposal <md>] [--expect <spec> ...] [--evidence <spec> ...] [--after] [--scope <rel>] [--code-repo <dir>] [--archive-dir <dir>] [--retired <terms>] [--json]', '',
].join('\n'));
const parseIntFlag = (raw, name, min = 0) => {
  if (!/^\d+$/.test(String(raw))) throw new Error(`${name} must be an integer: ${raw}`);
  const n = Number.parseInt(raw, 10);
  if (n < min) throw new Error(`${name} must be >= ${min}: ${raw}`);
  return n;
};
function parseCliArgs(argv) {
  if (!argv.length || argv[0] === '-h' || argv[0] === '--help') return { help: true };
  const command = argv[0], rest = argv.slice(1);
  if (!['inventory', 'check', 'snapshot', 'verify'].includes(command)) throw new Error(`Unknown subcommand: ${command}`);
  const opts = { command, targetDir: '.', hasTargetDir: false, files: [], scope: '', archiveDirs: [], codeRepo: '', retired: [], proposal: '', expect: [], evidence: [], after: false, maxDisplay: DEFAULT_MAX_DISPLAY, maxScan: DEFAULT_MAX_SCAN, json: false };
  const handlers = {
    '--scope': (v) => { opts.scope = v; }, '--archive-dir': (v) => opts.archiveDirs.push(v),
    '--max-scan': (v) => { opts.maxScan = parseIntFlag(v, '--max-scan', 1); }, '--code-repo': (v) => { opts.codeRepo = v; },
    ...(command === 'inventory' ? { '--max-display': (v) => { opts.maxDisplay = parseIntFlag(v, '--max-display', 0); } } : {}),
    ...(command === 'check' || command === 'verify' ? { '--retired': (v) => opts.retired.push(v) } : {}),
    ...(command === 'verify' ? { '--proposal': (v) => { opts.proposal = v; }, '--expect': (v) => opts.expect.push(v), '--evidence': (v) => opts.evidence.push(v) } : {}),
  };
  for (let i = 0; i < rest.length; i++) {
    const raw = rest[i];
    if (raw === '-h' || raw === '--help') return { help: true };
    if (raw === '--json') { opts.json = true; continue; }
    if (raw === '--after' && command === 'verify') { opts.after = true; continue; }
    if (raw === '--') {
      const rem = rest.slice(i + 1);
      if (command === 'snapshot') { opts.files.push(...rem); break; }
      if (rem.length > 1 || (rem.length === 1 && opts.hasTargetDir)) throw new Error('Too many positional arguments');
      if (rem.length === 1) { opts.targetDir = rem[0]; opts.hasTargetDir = true; }
      break;
    }
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1, flag = eq >= 0 ? raw.slice(0, eq) : raw, inlineVal = eq >= 0 ? raw.slice(eq + 1) : null;
    if (command !== 'snapshot' && handlers[flag]) {
      const v = inlineVal !== null ? inlineVal : (++i < rest.length ? rest[i] : (() => { throw new Error(`Missing value for ${flag}`); })());
      handlers[flag](v);
    } else if (raw.startsWith('-')) throw new Error(`Unknown option for ${command}: ${raw}`);
    else if (command === 'snapshot') opts.files.push(raw);
    else { if (opts.hasTargetDir) throw new Error(`Unexpected positional argument: ${raw}`); opts.targetDir = raw; opts.hasTargetDir = true; }
  }
  if (command === 'snapshot' && !opts.files.length) throw new Error('snapshot requires at least one file path');
  return opts;
}
function main() {
  let parsed;
  try { parsed = parseCliArgs(process.argv.slice(2)); }
  catch (e) { process.stderr.write(`[ERR] ${e.message}\n`); printUsage(process.stderr); process.exit(64); }
  if (parsed.help) { printUsage(process.stdout); process.exit(0); }
  const out = parsed.command === 'inventory' ? runInventory(parsed) : parsed.command === 'check' ? runCheck(parsed)
    : parsed.command === 'snapshot' ? runSnapshot(parsed.files) : runVerify(parsed);
  if (parsed.json) process.stdout.write(`${JSON.stringify(out.result, null, 2)}\n`);
  else if (parsed.command === 'inventory' && !out.ok) process.stderr.write(`[ERR] ${out.error}\n`);
  else process.stdout.write(formatText(parsed.command, out.result));
  process.exit(out.exitCode);
}
if (process.argv[1] && realOrSelf(path.resolve(process.argv[1])) === realOrSelf(fileURLToPath(import.meta.url))) main();
