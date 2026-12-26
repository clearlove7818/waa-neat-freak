/**
 * waa-neat-freak v5.1.0 — Shared Security, Redaction, Lock, Atomic-IO, Git & CLI Guard
 * Node.js >= 18 ESM, standard library only.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const NEAT_FREAK_VERSION = '5.1.0';

export const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '__pycache__',
  '.venv',
  'venv',
  '.scratch',
  '.cache',
  '.turbo',
  'coverage',
  '__fixtures__',
]);

const TEST_FIXTURE_PARENT_DIRS = new Set([
  'test',
  'tests',
  '__tests__',
  'spec',
  'specs',
]);

const PROTECTED_RULE_FILES = new Set([
  'agents.md',
  'agents.override.md',
  'agents.local.md',
  'claude.md',
  'claude.local.md',
  'gemini.md',
  '.cursorrules',
  '.windsurfrules',
  'copilot-instructions.md',
  'hooks.json',
  'plugin.json',
]);

const PROTECTED_RULE_DIRS = new Set([
  '.agents',
  '.agent',
  '_agents',
  '_agent',
  '.claude',
  '.codex',
  '.gemini',
  '.opencode',
  '.cursor',
  '.windsurf',
  '.qoder',
  '.trae',
  '.iflow',
  '.codebuddy',
]);

const PROTECTED_DIR_PAIRS = [
  ['.github', 'instructions'],
  ['.config', 'opencode'],
];

const CREDENTIAL_FILES = new Set([
  'opencode.json',
  'opencode.jsonc',
  '.npmrc',
  '.pypirc',
  'credentials.json',
  'secrets.json',
  'secrets.yaml',
  'secrets.yml',
  'mcp_config.json',
  '.mcp.json',
]);

const SAFE_ENV_FILES = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
]);

const CREDENTIAL_RE = /\.(?:pem|key|p12|pfx)$|^id_(?:rsa|ed25519|ecdsa|dsa)(?:$|[._-])|^secrets\./i;

const POSIX_HOME_PATH_RE = new RegExp(
  '(?<![A-Za-z0-9_])(?:' +
    '/System/Volumes/Data/Users/' +
    '|/Volumes/[^/\\s"\'`）)，、。；;：:<>]+/Users/' +
    '|/mnt/[a-z]/Users/' +
    '|/Users/' +
    '|/home/' +
    ')[^\\s"\'`）)，、。；;：:<>]+',
);

const WIN_HOME_PATH_RE = new RegExp(
  '(?<![A-Za-z0-9_])[A-Za-z]:[\\\\/]Users[\\\\/][^\\s"\'`）)，、。；;：:<>]+',
  'i',
);

const SECRET_TOKEN_RE = new RegExp(
  '(?<![A-Za-z0-9_])(?:' +
    'sk-(?:live_|test_|proj-|ant-)?[A-Za-z0-9_-]{16,}' +
    '|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}' +
    '|gh[pousr]_[A-Za-z0-9]{20,}' +
    '|github_pat_[A-Za-z0-9_]{22,}' +
    '|glpat-[A-Za-z0-9_-]{20,}' +
    '|xox[baprs]-[A-Za-z0-9-]{16,}' +
    '|(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Z])' +
    '|AIza[0-9A-Za-z_-]{30,}' +
    '|eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}' +
    ')',
);

const SECRET_TOKEN_GLOBAL_RE = new RegExp(SECRET_TOKEN_RE.source, 'g');
const AWS_DOC_EXAMPLE_KEY_RE = /^(?:AKIA|ASIA)[0-9A-Z]*EXAMPLE$/;

const BEARER_TOKEN_RE = new RegExp(
  '\\bBearer[ \\t]+(?=[A-Za-z0-9._+/=-]{16,})' +
    '(?:(?:eyJ|sk-|gh)[A-Za-z0-9._+/=-]+' +
    '|[A-Za-z0-9._+/=-]*[0-9+/=][A-Za-z0-9._+/=-]*)',
  'i',
);

const BASIC_AUTH_RE = new RegExp(
  '\\bBasic[ \\t]+(?=[A-Za-z0-9+/=]{16,}(?![A-Za-z0-9+/=]))' +
    '(?:[A-Za-z0-9+/]*[0-9+/=][A-Za-z0-9+/=]*' +
    '|(?:[a-z0-9+/]*[A-Z][A-Za-z0-9+/]*[a-z]' +
    '|[A-Z0-9+/]*[a-z][A-Za-z0-9+/]*[A-Z])[A-Za-z0-9+/=]*)',
);

const URL_CREDENTIAL_RE = new RegExp(
  '\\b(?:https?|postgres(?:ql)?|mysql|mariadb|mongodb(?:\\+srv)?|rediss?|amqps?|ftps?|sftp|ssh)' +
    '://[^\\s:@/?#]+:[^\\s@/?#]+@[^\\s/?#]+',
  'i',
);

const URL_CREDENTIAL_GLOBAL_RE = new RegExp(
  '\\b(?:https?|postgres(?:ql)?|mysql|mariadb|mongodb(?:\\+srv)?|rediss?|amqps?|ftps?|sftp|ssh)' +
    '://[^\\s:@/?#]+:([^\\s@/?#]+)@[^\\s/?#]+',
  'gi',
);

const DOC_URL_PASS_PLACEHOLDER_RE =
  /^(?:\*+|x+|\.+|_+|pass(?:word)?|pwd|secret|token|changeme|replace[_-]?me|placeholder|dummy|redacted|<[^>]*>|\$\{[^}]*\}|\{\{[^}]*\}\}|your[_-]?[a-z0-9_.-]*|example[_-]?[a-z0-9_.-]*)$/i;

const DOC_ENV_VALUE_PLACEHOLDER_RE =
  /^(?:\*+|x+|\.+|_+|none|null|true|false|empty|unset|redacted|masked|changeme|replace[_-]?me|placeholder|dummy|todo|<[^>]*>|\$\{[^}]+\}|\$[A-Z_][A-Z0-9_]*|\{\{[^}]+\}\}|your[_-]?[a-z0-9_.-]*|example[_-]?[a-z0-9_.-]*)$/i;

const DOC_ENV_RUNTIME_LOOKUP_RE =
  /^(?:process\.env\.[A-Za-z0-9_]+|import\.meta\.env\.[A-Za-z0-9_]+|os\.environ(?:\.get)?|os\.getenv|Deno\.env\.get|env\.[A-Za-z0-9_]+)$/i;

const DOC_ENV_SCHEMA_KEYWORD_RE =
  /^(?:required|optional|nullable|undefined|string|number|boolean)$/i;

const PRIVATE_KEY_RE = /-----BEGIN [A-Za-z0-9 ]*(?:PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----/i;

const ENV_ASSIGN_RE = new RegExp(
  '(?<![A-Za-z0-9_-])(["\']?)([A-Za-z][A-Za-z0-9_-]*)\\1[ \\t]*(?:=|:)[ \\t]*' +
    '(?:"([^"\\r\\n]{8,})"|\'([^\'\\r\\n]{8,})\'|([A-Za-z0-9._/+!@#$%^&~=-]{8,}))',
  'g',
);

const COUNTER_KEY_RE = new RegExp(
  '^(?:MAX_TOKEN|MIN_TOKEN|TOKEN_LIMIT|TOKEN_COUNT|TOKEN_BUDGET)' +
    '|(?:^|_)(?:MAX_TOKENS?|MIN_TOKENS?|TOKEN_LIMIT|TOKEN_COUNT|TOKEN_BUDGET)$',
  'i',
);

const SECRET_KEY_SUFFIX_RE = new RegExp(
  '(?:^|_)(?:API_KEY|AUTH_KEY|SIGNING_KEY|SECRET|SECRET_KEY|SECRET_TOKEN|CLIENT_SECRET' +
    '|ACCESS_TOKEN|REFRESH_TOKEN|AUTH_TOKEN|API_TOKEN|BOT_TOKEN|PRIVATE_TOKEN|PRIVATE_KEY' +
    '|PASSWORD|PASSWD)$' +
    '|(?:^|_)(?:DB|PG|POSTGRES|MYSQL|MARIA|MONGO|REDIS|SMTP|MAIL|FTP|SFTP|SSH|AUTH|ADMIN' +
    '|ROOT|USER|LOGIN|APP|API|PROXY|ACCOUNT|SERVICE|CLIENT|MASTER|VAULT|SECRET|WIFI|VPN' +
    '|HOST|SERVER|KEYSTORE)_(?:PASS|PWD)$',
);

// ---- Text, Hash, Sort, Fence & Date Primitives ----

export function matchFenceBoundary(raw, inFence, fenceChar, fenceLen) {
  const line = String(raw ?? '');
  if (!inFence) {
    const openBacktick = line.match(/^ {0,3}(`{3,})([^`]*)$/);
    if (openBacktick) {
      return { matched: true, nextInFence: true, nextChar: '`', nextLen: openBacktick[1].length };
    }
    const openTilde = line.match(/^ {0,3}(~{3,})/);
    if (openTilde) {
      return { matched: true, nextInFence: true, nextChar: '~', nextLen: openTilde[1].length };
    }
    return { matched: false, nextInFence: false, nextChar: '', nextLen: 0 };
  }
  const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
  if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
    return { matched: true, nextInFence: false, nextChar: '', nextLen: 0 };
  }
  return { matched: false, nextInFence: true, nextChar: fenceChar, nextLen: fenceLen };
}

export function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/');
}

export function stripBom(str) {
  return String(str ?? '').replace(/^\uFEFF/, '');
}

export function decodeUtf8(buf) {
  if (Buffer.isBuffer(buf)) {
    return stripBom(buf.toString('utf8'));
  }
  if (buf instanceof Uint8Array) {
    return stripBom(Buffer.from(buf).toString('utf8'));
  }
  return stripBom(String(buf ?? ''));
}

export function countLines(str) {
  const clean = stripBom(str);
  if (clean.length === 0) {
    return 0;
  }
  let body = clean;
  if (body.endsWith('\r\n')) {
    body = body.slice(0, -2);
  } else if (body.endsWith('\n')) {
    body = body.slice(0, -1);
  }
  return body.split(/\r?\n/).length;
}

export function normText(str) {
  return stripBom(str).normalize('NFC').replace(/\r\n?/g, '\n').trim().replace(/\s+/g, ' ');
}

export function sha256Hex(input) {
  const hash = crypto.createHash('sha256');
  if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
    hash.update(input);
  } else {
    hash.update(String(input ?? ''), 'utf8');
  }
  return hash.digest('hex');
}

export function sliceCodePoints(str, maxLen) {
  const limit = Number.isFinite(maxLen) ? Math.max(0, Math.floor(maxLen)) : 0;
  return Array.from(String(str ?? '')).slice(0, limit).join('');
}

function compareCodePoints(a, b) {
  const iterA = String(a ?? '')[Symbol.iterator]();
  const iterB = String(b ?? '')[Symbol.iterator]();
  while (true) {
    const nextA = iterA.next();
    const nextB = iterB.next();
    if (nextA.done && nextB.done) {
      return 0;
    }
    if (nextA.done) {
      return -1;
    }
    if (nextB.done) {
      return 1;
    }
    const cpA = nextA.value.codePointAt(0);
    const cpB = nextB.value.codePointAt(0);
    if (cpA !== cpB) {
      return cpA < cpB ? -1 : 1;
    }
  }
}

export function codePointSort(arr, keyFn = (x) => x) {
  return [...arr].sort((a, b) => compareCodePoints(keyFn(a), keyFn(b)));
}

export function isValidIsoDate(ymd) {
  if (typeof ymd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    return false;
  }
  const parts = ymd.split('-');
  const year = Number.parseInt(parts[0], 10);
  const month = Number.parseInt(parts[1], 10);
  const day = Number.parseInt(parts[2], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(2000, 0, 1));
  dt.setUTCFullYear(year, month - 1, day);
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

// ---- Path Resolution, Protected Rule Guards & Vault Layout Safety ----

function getTrimmedHome(env = process.env) {
  const home = String(env?.HOME ?? '').trim();
  if (home) {
    return home;
  }
  return String(env?.USERPROFILE ?? '').trim();
}

export function expandHome(raw, env = process.env) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed === '~') {
    return getTrimmedHome(env);
  }
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    const home = getTrimmedHome(env);
    return home ? path.join(home, trimmed.slice(2)) : '';
  }
  return trimmed;
}

export function resolveDeepPath(targetPath) {
  let cur = path.resolve(String(targetPath ?? ''));
  let tail = [];
  for (let hops = 0; hops < 64; hops++) {
    try {
      const real = fs.realpathSync(cur);
      return tail.length > 0 ? path.join(real, ...tail) : real;
    } catch {
      // Fall through to lstat / ancestor climb
    }
    let st = null;
    try {
      st = fs.lstatSync(cur);
    } catch {
      st = null;
    }
    if (st && st.isSymbolicLink()) {
      try {
        const linkTarget = fs.readlinkSync(cur);
        const nextBase = path.resolve(path.dirname(cur), linkTarget);
        cur = tail.length > 0 ? path.join(nextBase, ...tail) : nextBase;
        tail = [];
        continue;
      } catch {
        // Cannot readlink; climb to parent
      }
    }
    const parent = path.dirname(cur);
    if (parent === cur) {
      return tail.length > 0 ? path.join(cur, ...tail) : cur;
    }
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  return tail.length > 0 ? path.join(cur, ...tail) : cur;
}

function normalizeRootKey(rawPath) {
  return toPosix(rawPath).replace(/\/+$/, '').toLowerCase();
}

export function getGlobalRuleRoots(env = process.env) {
  const home = getTrimmedHome(env);
  const candidates = [];
  if (home) {
    candidates.push(path.join(home, '.claude'));
    candidates.push(path.join(home, '.codex'));
    candidates.push(path.join(home, '.gemini'));
    candidates.push(path.join(home, '.config', 'opencode'));
  }
  const claudeDir = String(env?.CLAUDE_CONFIG_DIR ?? '').trim();
  if (claudeDir) {
    candidates.push(expandHome(claudeDir, env));
  }
  const codexHome = String(env?.CODEX_HOME ?? '').trim();
  if (codexHome) {
    candidates.push(expandHome(codexHome, env));
  }
  const geminiCliHome = String(env?.GEMINI_CLI_HOME ?? '').trim();
  if (geminiCliHome) {
    candidates.push(expandHome(geminiCliHome, env));
  }
  const xdgConfig = String(env?.XDG_CONFIG_HOME ?? '').trim();
  if (xdgConfig) {
    const expandedXdg = expandHome(xdgConfig, env);
    if (expandedXdg) {
      candidates.push(path.join(expandedXdg, 'opencode'));
    }
  }
  const seen = new Set();
  for (const item of candidates) {
    if (!item) {
      continue;
    }
    const lexKey = normalizeRootKey(path.resolve(item));
    if (lexKey) {
      seen.add(lexKey);
    }
    const deepKey = normalizeRootKey(resolveDeepPath(item));
    if (deepKey) {
      seen.add(deepKey);
    }
  }
  return [...seen];
}

export function isTestFixtureDirSegments(segs) {
  if (!Array.isArray(segs) || segs.length === 0) {
    return false;
  }
  const low = segs.map((s) => String(s).toLowerCase());
  for (let i = 0; i < low.length; i++) {
    if (low[i] === '__fixtures__') {
      return true;
    }
    if (
      i + 1 < low.length &&
      TEST_FIXTURE_PARENT_DIRS.has(low[i]) &&
      low[i + 1] === 'fixtures'
    ) {
      return true;
    }
  }
  return false;
}

function isCredentialBaseName(name) {
  if (!name) {
    return false;
  }
  if (CREDENTIAL_FILES.has(name) || CREDENTIAL_RE.test(name)) {
    return true;
  }
  if ((name === '.env' || name.startsWith('.env.')) && !SAFE_ENV_FILES.has(name)) {
    return true;
  }
  return false;
}

export function isCredentialFilePath(targetPath) {
  const base = path.basename(String(targetPath ?? '')).toLowerCase();
  if (!base) {
    return false;
  }
  const stripped = base.replace(/\.(?:bak|orig)$/, '');
  return isCredentialBaseName(base) || (stripped !== base && isCredentialBaseName(stripped));
}

export function segmentsMatchProtected(segs, { includeGit = false } = {}) {
  if (!Array.isArray(segs) || segs.length === 0) {
    return false;
  }
  const low = segs.map((s) => String(s).toLowerCase());
  const last = low[low.length - 1];
  const stripped = last.replace(/\.(?:bak|orig)$/, '');
  if (
    PROTECTED_RULE_FILES.has(last) ||
    PROTECTED_RULE_FILES.has(stripped) ||
    isCredentialFilePath(last) ||
    isCredentialFilePath(stripped)
  ) {
    return true;
  }
  for (let i = 0; i < low.length; i++) {
    const seg = low[i];
    if (includeGit && seg === '.git') {
      return true;
    }
    if (PROTECTED_RULE_DIRS.has(seg)) {
      return true;
    }
    for (const [first, second] of PROTECTED_DIR_PAIRS) {
      if (seg === first && low[i + 1] === second) {
        return true;
      }
    }
  }
  return false;
}

function matchesAbsProtected(fullAbs, globalRoots, includeGit) {
  const norm = toPosix(path.resolve(fullAbs)).replace(/\/+$/, '');
  const low = norm.toLowerCase();
  for (const root of globalRoots) {
    if (low === root || low.startsWith(`${root}/`)) {
      return true;
    }
  }
  const segs = norm.split('/').filter((s) => s.length > 0 && s !== '.');
  return segmentsMatchProtected(segs, { includeGit });
}

export function isProtectedRulePath(targetPath, options = {}) {
  if (!targetPath || typeof targetPath !== 'string') {
    return false;
  }
  const env = options.env ?? process.env;
  const globalRoots = options.globalRoots ?? getGlobalRuleRoots(env);
  const includeGit = Boolean(options.includeGit);
  const isRel = !path.isAbsolute(targetPath);
  if (isRel) {
    const relSegs = toPosix(targetPath).split('/').filter((s) => s.length > 0 && s !== '.');
    if (segmentsMatchProtected(relSegs, { includeGit })) {
      return true;
    }
  }
  const baseDir = options.baseDir ? path.resolve(options.baseDir) : null;
  const absLex = baseDir && isRel ? path.resolve(baseDir, targetPath) : path.resolve(targetPath);
  if (matchesAbsProtected(absLex, globalRoots, includeGit)) {
    return true;
  }
  const absReal = resolveDeepPath(absLex);
  if (absReal !== absLex && matchesAbsProtected(absReal, globalRoots, includeGit)) {
    return true;
  }
  return false;
}

function normalizePosixDeep(absPath) {
  const resolved = toPosix(resolveDeepPath(absPath)).replace(/\/+$/, '');
  return resolved || '/';
}

export function isContainedInRoot(candidateAbs, rootAbs) {
  const cand = normalizePosixDeep(candidateAbs);
  const root = normalizePosixDeep(rootAbs);
  if (root === '/') {
    return cand.startsWith('/');
  }
  return cand === root || cand.startsWith(`${root}/`);
}

function inspectEntryNoSymlink(entryPath, vaultRootAbs, env) {
  if (isProtectedRulePath(entryPath, { baseDir: vaultRootAbs, includeGit: true, env })) {
    return { ok: false, reason: `Protected path inside vault: ${path.basename(entryPath)}` };
  }
  let st = null;
  try {
    st = fs.lstatSync(entryPath);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      return { ok: false, reason: `Entry unreadable: ${path.basename(entryPath)}` };
    }
  }
  if (st && st.isSymbolicLink()) {
    return { ok: false, reason: `Symlink forbidden inside vault: ${path.basename(entryPath)}` };
  }
  if (!isContainedInRoot(entryPath, vaultRootAbs)) {
    return { ok: false, reason: `Entry escapes vault root: ${path.basename(entryPath)}` };
  }
  return { ok: true, stat: st };
}

function checkPointerSafety(pointerPath, env) {
  const absPtr = path.resolve(pointerPath);
  const ptrDir = path.dirname(absPtr);
  if (isProtectedRulePath(absPtr, { includeGit: true, env })) {
    return { ok: false, reason: 'Pointer path resolves into protected or .git location' };
  }
  if (isProtectedRulePath(ptrDir, { includeGit: true, env })) {
    return { ok: false, reason: 'Pointer parent directory resolves into protected or .git location' };
  }
  for (const target of [ptrDir, absPtr]) {
    try {
      if (fs.lstatSync(target).isSymbolicLink()) {
        return { ok: false, reason: 'Pointer or pointer directory cannot be a symlink' };
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        return { ok: false, reason: `Pointer path stat error (${err.code || err.message})` };
      }
    }
  }
  return { ok: true };
}

function checkTemplateDirChildren(tplPath, absVault, env) {
  let entries;
  try {
    entries = fs.readdirSync(tplPath);
  } catch (err) {
    return { ok: false, reason: `Template directory unreadable (${err.code || err.message})` };
  }
  for (const name of entries) {
    const child = path.join(tplPath, name);
    const res = inspectEntryNoSymlink(child, absVault, env);
    if (!res.ok) {
      return res;
    }
  }
  return { ok: true };
}

export function assertSafeVaultLayout(vaultRoot, { subdirs = [], pointerPath = null, env = process.env } = {}) {
  if (!vaultRoot || typeof vaultRoot !== 'string') {
    return { ok: false, reason: 'Vault root path is required' };
  }
  const absVault = path.resolve(vaultRoot);
  if (isProtectedRulePath(absVault, { includeGit: true, env })) {
    return { ok: false, reason: 'Refused protected rule or .git vault root' };
  }
  let vaultLstat = null;
  try {
    vaultLstat = fs.lstatSync(absVault);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      return { ok: false, reason: `Vault root stat failed (${err.code || err.message})` };
    }
  }
  if (vaultLstat) {
    try {
      if (!fs.statSync(absVault).isDirectory()) {
        return { ok: false, reason: 'Existing vault root is not a directory' };
      }
    } catch (err) {
      return { ok: false, reason: `Vault root unavailable (${err.code || err.message})` };
    }
  }
  const targets = [...new Set([...subdirs, 'README.md', '模板'])];
  for (const rel of targets) {
    const full = path.resolve(absVault, rel);
    const check = inspectEntryNoSymlink(full, absVault, env);
    if (!check.ok) {
      return check;
    }
    if (rel === '模板' && check.stat && check.stat.isDirectory()) {
      const childCheck = checkTemplateDirChildren(full, absVault, env);
      if (!childCheck.ok) {
        return childCheck;
      }
    }
  }
  if (pointerPath) {
    return checkPointerSafety(pointerPath, env);
  }
  return { ok: true };
}

// ---- Hard Redaction Gate (5 Rules) ----

function normalizeKeyForSecretCheck(rawKey) {
  return String(rawKey)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/-/g, '_')
    .toUpperCase();
}

function isSecretKeyName(rawKey) {
  const upper = normalizeKeyForSecretCheck(rawKey);
  if (COUNTER_KEY_RE.test(upper)) {
    return false;
  }
  if (upper === 'TOKEN') {
    return true;
  }
  return SECRET_KEY_SUFFIX_RE.test(upper);
}

function hasLocalHomePath(text) {
  return POSIX_HOME_PATH_RE.test(text) || WIN_HOME_PATH_RE.test(text);
}

function hasSecretToken(text, allowDocPlaceholders = false) {
  if (!allowDocPlaceholders) {
    return SECRET_TOKEN_RE.test(text);
  }
  SECRET_TOKEN_GLOBAL_RE.lastIndex = 0;
  let m;
  while ((m = SECRET_TOKEN_GLOBAL_RE.exec(text)) !== null) {
    if (!AWS_DOC_EXAMPLE_KEY_RE.test(m[0])) {
      return true;
    }
  }
  return false;
}

function hasUrlCredential(text, allowDocPlaceholders = false) {
  if (!allowDocPlaceholders) {
    return URL_CREDENTIAL_RE.test(text);
  }
  URL_CREDENTIAL_GLOBAL_RE.lastIndex = 0;
  let m;
  while ((m = URL_CREDENTIAL_GLOBAL_RE.exec(text)) !== null) {
    const pass = m[1] ?? '';
    if (!DOC_URL_PASS_PLACEHOLDER_RE.test(pass)) {
      return true;
    }
  }
  return false;
}

function hasEnvSecretAssignment(text, allowDocPlaceholders = false) {
  ENV_ASSIGN_RE.lastIndex = 0;
  let m;
  while ((m = ENV_ASSIGN_RE.exec(text)) !== null) {
    const key = m[2];
    const val = (m[3] ?? m[4] ?? m[5] ?? '').trim();
    if (!isSecretKeyName(key)) {
      continue;
    }
    if (/^\d+$/.test(val)) {
      continue;
    }
    if (
      allowDocPlaceholders &&
      (DOC_ENV_VALUE_PLACEHOLDER_RE.test(val) ||
        DOC_ENV_RUNTIME_LOOKUP_RE.test(val) ||
        DOC_ENV_SCHEMA_KEYWORD_RE.test(val))
    ) {
      continue;
    }
    return true;
  }
  return false;
}

export function scanSensitiveLineRules(text, { allowDocPlaceholders = false } = {}) {
  const str = String(text ?? '');
  const rules = [];
  if (hasLocalHomePath(str)) {
    rules.push('local_home_path');
  }
  if (hasSecretToken(str, allowDocPlaceholders)) {
    rules.push('secret_token');
  }
  if (
    BEARER_TOKEN_RE.test(str) ||
    BASIC_AUTH_RE.test(str) ||
    hasUrlCredential(str, allowDocPlaceholders)
  ) {
    rules.push('bearer_auth');
  }
  if (PRIVATE_KEY_RE.test(str)) {
    rules.push('private_key');
  }
  if (hasEnvSecretAssignment(str, allowDocPlaceholders)) {
    rules.push('env_secret_assignment');
  }
  return rules;
}

function scanStringForRedaction(text, field, violations) {
  const loc = field || '(root)';
  for (const rule of scanSensitiveLineRules(text, { allowDocPlaceholders: false })) {
    violations.push({ field: loc, rule });
  }
}

function walkRedactionValue(val, field, violations) {
  if (typeof val === 'string') {
    scanStringForRedaction(val, field, violations);
    return;
  }
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      walkRedactionValue(val[i], `${field}[${i}]`, violations);
    }
    return;
  }
  if (val && typeof val === 'object') {
    for (const [k, v] of Object.entries(val)) {
      const nextField = field ? `${field}.${k}` : k;
      walkRedactionValue(v, nextField, violations);
    }
  }
}

export function checkRedaction(payload) {
  const violations = [];
  walkRedactionValue(payload, '', violations);
  return { ok: violations.length === 0, violations };
}

// ---- Crash-Atomic Write & Cross-Process File Lock ----

function fsyncDirectoryBestEffort(dirPath) {
  let fd = null;
  try {
    fd = fs.openSync(dirPath, 'r');
    fs.fsyncSync(fd);
  } catch {
    // Directory fsync is best-effort on platforms/filesystems that restrict it
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close failure
      }
    }
  }
}

function commitAtomicTemp(tmpPath, targetPath, exclusive) {
  if (!exclusive) {
    fs.renameSync(tmpPath, targetPath);
    return;
  }
  try {
    fs.linkSync(tmpPath, targetPath);
    fs.unlinkSync(tmpPath);
  } catch (err) {
    if (err.code !== 'EXDEV' && err.code !== 'EPERM') {
      throw err;
    }
    let exists = true;
    try {
      fs.lstatSync(targetPath);
    } catch (statErr) {
      if (statErr.code === 'ENOENT') {
        exists = false;
      } else {
        throw statErr;
      }
    }
    if (exists) {
      const existErr = new Error('Target already exists');
      existErr.code = 'EEXIST';
      throw existErr;
    }
    fs.renameSync(tmpPath, targetPath);
  }
}

export function atomicWriteFileSync(targetPath, content, { mode = 0o644, exclusive = false } = {}) {
  try {
    const st = fs.lstatSync(targetPath);
    if (st.isSymbolicLink()) {
      throw new Error('Refusing atomic write to symlink target');
    }
    if (exclusive) {
      const existErr = new Error('Target already exists');
      existErr.code = 'EEXIST';
      throw existErr;
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      throw err;
    }
  }
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const suffix = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const tmpPath = path.join(dir, `.tmp-${suffix}`);
  const fd = fs.openSync(tmpPath, 'wx', mode);
  try {
    try {
      if (Buffer.isBuffer(content) || content instanceof Uint8Array) {
        fs.writeFileSync(fd, content);
      } else {
        fs.writeFileSync(fd, String(content), 'utf8');
      }
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    commitAtomicTemp(tmpPath, targetPath, exclusive);
    fsyncDirectoryBestEffort(dir);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Best-effort temp cleanup
    }
    throw err;
  }
}

function sleepSync(ms) {
  const waitMs = Math.max(1, Math.floor(ms));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function isLockStale(lockPath, staleMs) {
  let st;
  try {
    st = fs.statSync(lockPath);
  } catch {
    return false;
  }
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Number.isInteger(parsed.pid) && !isPidAlive(parsed.pid)) {
      return true;
    }
    if (parsed && Number.isFinite(parsed.ts) && Date.now() - parsed.ts > staleMs) {
      return true;
    }
    return false;
  } catch {
    return Date.now() - st.mtimeMs > staleMs;
  }
}

function tryAcquireLock(lockPath) {
  const fd = fs.openSync(lockPath, 'wx', 0o600);
  try {
    const body = JSON.stringify({ pid: process.pid, ts: Date.now() });
    fs.writeFileSync(fd, body, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export function withFileLockSync(
  lockDirParent,
  lockName,
  fn,
  { timeoutMs = 8000, staleMs = 30000 } = {},
) {
  fs.mkdirSync(lockDirParent, { recursive: true });
  const lockPath = path.join(lockDirParent, lockName);
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let acquired = false;
  while (!acquired) {
    try {
      tryAcquireLock(lockPath);
      acquired = true;
    } catch (err) {
      if (err.code !== 'EEXIST') {
        throw err;
      }
      if (isLockStale(lockPath, staleMs)) {
        try {
          fs.unlinkSync(lockPath);
        } catch {
          // Another process may have already removed the stale lock
        }
        continue;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        const timeoutErr = new Error(`Timed out acquiring lock: ${lockName}`);
        timeoutErr.code = 'ELOCKTIMEOUT';
        throw timeoutErr;
      }
      sleepSync(Math.min(25, remaining));
    }
  }
  try {
    return fn();
  } finally {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // Lock file already removed
    }
  }
}

// ---- Read-Only Git, Safe JSON Input & Strict CLI Parser ----

export function runGitReadOnly(repoDir, args) {
  const res = spawnSync('git', ['--no-optional-locks', '-C', repoDir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    ok: res.status === 0 && !res.error,
    status: res.status,
    stdout: (res.stdout || '').trim(),
    raw: res.stdout || '',
    stderr: res.stderr || '',
  };
}

function classifyIoError(err) {
  if (err && err.code === 'ENOENT') {
    return { ok: false, error_code: 'INPUT_NOT_FOUND', reason: 'Input file not found' };
  }
  return { ok: false, error_code: 'INPUT_UNREADABLE', reason: 'Input file unreadable' };
}

export function readSafeJsonInput(src, { baseDir = process.cwd(), env = process.env } = {}) {
  if (typeof src !== 'string' || !src.trim()) {
    return { ok: false, error_code: 'INPUT_INVALID', reason: 'Missing JSON input path' };
  }
  const trimmed = src.trim();
  let rawText;
  if (trimmed === '-') {
    try {
      rawText = fs.readFileSync(0, 'utf8');
    } catch (err) {
      return classifyIoError(err);
    }
  } else {
    const expanded = expandHome(trimmed, env);
    const absPath = path.isAbsolute(expanded)
      ? path.resolve(expanded)
      : path.resolve(baseDir, expanded);
    const protLex = isProtectedRulePath(trimmed, { baseDir, includeGit: true, env });
    const protAbs = isProtectedRulePath(absPath, { baseDir, includeGit: true, env });
    if (protLex || protAbs) {
      return { ok: false, error_code: 'PROTECTED_PATH', reason: 'Refused protected input path' };
    }
    try {
      const st = fs.statSync(absPath);
      if (st.isDirectory()) {
        return { ok: false, error_code: 'INPUT_UNREADABLE', reason: 'Input path is a directory' };
      }
      rawText = fs.readFileSync(absPath, 'utf8');
    } catch (err) {
      return classifyIoError(err);
    }
  }
  try {
    const data = JSON.parse(stripBom(rawText));
    return { ok: true, data };
  } catch {
    return { ok: false, error_code: 'INPUT_INVALID', reason: 'Malformed JSON input' };
  }
}

function toNullSet(list) {
  const table = Object.create(null);
  for (const item of Array.isArray(list) ? list : []) {
    table[item] = true;
  }
  return table;
}

function buildCommandSpec(rawSpec) {
  const spec = rawSpec && typeof rawSpec === 'object' ? rawSpec : {};
  return {
    bools: toNullSet(spec.boolFlags),
    values: toNullSet(spec.valueFlags),
    repeatables: toNullSet(spec.repeatableFlags),
    allowDash: toNullSet(spec.allowDashFlags),
    minPositional: spec.minPositional,
    maxPositional: spec.maxPositional,
  };
}

function cliFail(error) {
  return {
    ok: false,
    help: false,
    version: false,
    empty: false,
    command: null,
    flags: Object.create(null),
    positionals: [],
    error,
  };
}

function recordFlagValue(flags, flagName, val, isRepeatable) {
  const key = flagName.replace(/^-+/, '');
  if (isRepeatable) {
    if (!Array.isArray(flags[key])) {
      flags[key] = [];
    }
    flags[key].push(val);
    return;
  }
  flags[key] = val;
}

function consumeValueFlag(flag, inlineVal, rest, idx, spec) {
  let val = inlineVal;
  let nextIdx = idx;
  if (val === null) {
    if (nextIdx + 1 >= rest.length) {
      return { error: `Missing value for ${flag}` };
    }
    val = rest[++nextIdx];
    if (val === '-') {
      if (!(flag in spec.allowDash)) {
        return { error: `Missing value for ${flag} (got "-")` };
      }
    } else if (val.startsWith('-')) {
      return { error: `Missing value for ${flag} (got option "${val}")` };
    }
  }
  if (val === '') {
    return { error: `Empty value for ${flag}` };
  }
  return { val, nextIdx };
}

function parseCommandArgs(command, rest, spec) {
  const flags = Object.create(null);
  const positionals = [];
  for (let i = 0; i < rest.length; i++) {
    const raw = rest[i];
    if (raw === '-h' || raw === '--help') {
      return { ok: true, help: true, version: false, empty: false, command, flags, positionals };
    }
    if (raw === '--') {
      positionals.push(...rest.slice(i + 1));
      break;
    }
    const eqIdx = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const flag = eqIdx >= 0 ? raw.slice(0, eqIdx) : raw;
    const inlineVal = eqIdx >= 0 ? raw.slice(eqIdx + 1) : null;
    if (flag in spec.bools) {
      if (inlineVal !== null) {
        return cliFail(`Flag ${flag} does not accept a value`);
      }
      flags[flag.replace(/^-+/, '')] = true;
      continue;
    }
    if (flag in spec.values) {
      const taken = consumeValueFlag(flag, inlineVal, rest, i, spec);
      if (taken.error) {
        return cliFail(taken.error);
      }
      i = taken.nextIdx;
      recordFlagValue(flags, flag, taken.val, flag in spec.repeatables);
      continue;
    }
    if (raw.startsWith('-')) {
      return cliFail(`Unknown option for ${command}: ${raw}`);
    }
    positionals.push(raw);
  }
  if (spec.minPositional !== undefined && positionals.length < spec.minPositional) {
    return cliFail(`${command} requires at least ${spec.minPositional} positional argument(s)`);
  }
  if (spec.maxPositional !== undefined && positionals.length > spec.maxPositional) {
    return cliFail(`Too many positional arguments for ${command}`);
  }
  return { ok: true, help: false, version: false, empty: false, command, flags, positionals };
}

export function parseStrictCli(argv, schema = {}) {
  const args = Array.isArray(argv) ? argv : [];
  if (args.length === 0) {
    return {
      ok: true,
      help: false,
      version: false,
      empty: true,
      command: null,
      flags: Object.create(null),
      positionals: [],
    };
  }
  const first = args[0];
  if (first === '-h' || first === '--help') {
    return {
      ok: true,
      help: true,
      version: false,
      empty: false,
      command: null,
      flags: Object.create(null),
      positionals: [],
    };
  }
  if (first === '-v' || first === '--version') {
    return {
      ok: true,
      help: false,
      version: true,
      empty: false,
      command: null,
      flags: Object.create(null),
      positionals: [],
    };
  }
  if (first.startsWith('-')) {
    return cliFail(`Unknown option: ${first}`);
  }
  const cmdTable = Object.create(null);
  const rawCommands = schema.commands && typeof schema.commands === 'object' ? schema.commands : {};
  for (const key of Object.keys(rawCommands)) {
    cmdTable[key] = buildCommandSpec(rawCommands[key]);
  }
  if (!(first in cmdTable)) {
    return cliFail(`Unknown subcommand: ${first}`);
  }
  return parseCommandArgs(first, args.slice(1), cmdTable[first]);
}
