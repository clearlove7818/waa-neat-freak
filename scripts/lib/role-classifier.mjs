/**
 * waa-neat-freak v5.1.0 — Deterministic 3-Layer Role Classifier
 * Ported from verified v3.0.0 194-case classifier with BOM, YAML frontmatter,
 * explicit role:/doc_role: keys, and fullwidth slash normalization.
 * Node.js >= 18 ESM, standard library only.
 */

import path from 'node:path';
import { matchFenceBoundary, stripBom } from './core-guard.mjs';

const ROLE_TERM_SRC =
  '演进台账|台账|交接看板|活交接' +
  '|(?<![A-Za-z])(?:(?:live|living|active)[\\s_-]+)?handoffs?(?![A-Za-z])' +
  '|树根|树干|分枝|单篇';

const ROLE_TERM_RE = new RegExp(ROLE_TERM_SRC, 'i');
const ROLE_TERM_GLOBAL_RE = new RegExp(ROLE_TERM_SRC, 'gi');

const ROLE_CHAIN_SRC =
  `(?:${ROLE_TERM_SRC})` +
  `(?:\\s*(?:[/与和及、或&]|(?<![A-Za-z])(?:and|or)(?![A-Za-z]))\\s*(?:${ROLE_TERM_SRC}))*`;
const ROLE_CHAIN_EXACT_RE = new RegExp(`^\\s*${ROLE_CHAIN_SRC}\\s*$`, 'i');

const SPEC_SUFFIX_CORE_SRC =
  '(?:(?:维护规范|规范|标准|模板|指南|手册|说明|流程|协议|制度|规则)(?:文档|文件|页|书)?' +
  '|(?<![A-Za-z])(?:specifications?|specs?|guidelines?|guides?|templates?|manuals?' +
  '|polic(?:y|ies)|sops?|conventions?|standards?|rules?|checklists?|protocols?' +
  '|workflows?|process(?:es)?)(?=$|[^A-Za-z]|[vV]\\d))';

const SPEC_SUFFIX_RE = new RegExp(SPEC_SUFFIX_CORE_SRC, 'i');
const SPEC_SUFFIX_END_RE = new RegExp(
  `${SPEC_SUFFIX_CORE_SRC}(?:[\\s_-]*[vV]?\\d+(?:\\.\\d+)?)?\\s*$`,
  'i',
);

const SPEC_PHRASE_TAIL_BOUNDARY_RE =
  /^(?:$|[\s/·|\-_、，,；;：:。！？!?)\]）】]|[vV]\d|\d|专题分枝|分枝|树干|演进台账|台账|单篇)/;

const PRED_NEG_PREFIX_SRC =
  '(?:(?:并非|不属于|不是|不作为|不当作|不再作为|不再是|禁止作为|非属|(?<![除无并])非作为)' +
  '(?:\\s*(?:是|作为)\\s*)?|(?<![A-Za-z])(?:not|no\\s+longer)\\s+(?:(?:a|an|the)\\s+)?)';
const PRED_NEG_DETECT_RE = new RegExp(
  '(?:并非|不属于|不是|不作为|不当作|不再作为|不再是|禁止作为|非属|(?<![除无并])非作为' +
    '|(?<![A-Za-z])(?:not|no\\s+longer)(?![A-Za-z]))',
  'i',
);

const AFFIX_NEG_CHAIN_RE = new RegExp(
  `(?:(?<![除无并])非(?:\\s*(?:作为\\s*)?)?|(?<![A-Za-z])non[\\s_-]+(?:\\s*(?:作为\\s*)?)?)(${ROLE_CHAIN_SRC})`,
  'gi',
);

const EXCLUDE_PREFIX_GLOBAL_RE = /(?:不包含|不含)\s*/g;
const BRIDGE_NEG_RE = /非|不|无|(?<![A-Za-z])(?:not|non)(?![A-Za-z])/i;
const BRIDGE_POS_RE =
  /仍为|仍是|仍属|现为|现属|还是|改为|实为|而是|(?<![A-Za-z])(?:still|actually|remains?|is|are|see|e\.g\.|i\.e\.)(?![A-Za-z])/i;
const MOD_UNIT_POS_REF_RE = new RegExp(
  '仍为|仍是|仍属|现为|现属|还是|改为|实为|而是|详见|例如|比如|如下' +
    '|(?<![A-Za-z])(?:still|actually|remains?|is|are|see|e\\.g\\.|i\\.e\\.)(?![A-Za-z])',
  'i',
);
const MOD_UNIT_START_SINGLE_RE = /^\s*(?:为|是|属|见|如)/;
const MOD_UNIT_START_JI_RE = /^\s*即(?=\s*$|\s)/;
const ALWAYS_SEAL_AFTER_ALPHA_RE =
  /^\s*(?:[/&且]|(?<![A-Za-z])(?:and|or)(?![A-Za-z])|仍为|仍是|仍属|现为|现属|还是|改为|实为|而是)/i;
const ROLE_TERM_START_RE = new RegExp(`^(?:${ROLE_TERM_SRC})`, 'i');
const POS_REF_OR_NEG_START_RE = new RegExp(
  '^(?:仍为|仍是|仍属|现为|现属|还是|改为|实为|而是|详见|例如|比如|如下|非|不|无' +
    '|(?<![A-Za-z])(?:still|actually|remains?|is|are|see|e\\.g\\.|i\\.e\\.|not|non)(?![A-Za-z]))',
  'i',
);
const SPEC_SUFFIX_START_RE = new RegExp(`^${SPEC_SUFFIX_CORE_SRC}`, 'i');

const LAYER2_SPEC_QUALIFIER_RE = new RegExp(
  '(?:规范|标准|模板|指南|手册|说明|流程|协议|制度|规则' +
    '|(?<![A-Za-z])(?:specifications?|specs?|guidelines?|guides?|templates?|manuals?' +
    '|polic(?:y|ies)|sops?|conventions?|standards?|rules?|checklists?|protocols?' +
    '|workflows?|process(?:es)?)(?=$|[^A-Za-z]|[vV]\\d))',
  'i',
);
const LAYER2_PLACEHOLDER_RE =
  /(?:<待填[^>]*>|\{\{[^}\n]+\}\}|\[待补充\]|\[待填[^\]]*\]|(?<![A-Za-z])(?:TBD|TBA)(?![A-Za-z]))/g;
const LAYER2_LIVE_HEADING_OR_BOLD_RE =
  /待办|下一步|当前状态|当前进度|未完成|阻塞|下轮|接手|待验证|(?<![A-Za-z])(?:TODO|Next Steps|Open Items|Blocker|Status)(?![A-Za-z])/i;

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

const CLAUSE_SEP_RE = /[；;：:，,。！？!?—|\n]|--/;
const TERMINAL_PUNCT_RE = /[；;。！？!?\n]/;
const HEADER_OPEN_RE = /^\s*<!--\s*(?:doc-vibe-map|doc-vibecoding)(?=[\s：:|·\-]|$|-->)/i;
const EXPLICIT_ROLE_LINE_RE = /^\s*(?:role|doc_role)\s*[：:]\s*(.+)$/i;

const EXPLICIT_ROLE_MAP = Object.assign(Object.create(null), {
  trunk: 'trunk',
  branch: 'branch',
  ledger: 'ledger',
  single: 'single',
  live_handoff: 'live_handoff',
  handoff: 'live_handoff',
});

// ---- Frontmatter & Markdown Line Stripping ----

function normalizeInputLines(input) {
  const lines = Array.isArray(input) ? [...input] : String(input ?? '').split(/\r?\n/);
  if (lines.length > 0) {
    lines[0] = stripBom(lines[0]);
  }
  return lines;
}

export function findFrontmatterEnd(rawLines) {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    return 0;
  }
  if (stripBom(rawLines[0]).trim() !== '---') {
    return 0;
  }
  for (let i = 1; i < rawLines.length; i++) {
    const trimmed = String(rawLines[i]).trim();
    if (trimmed === '---' || trimmed === '...') {
      return i + 1;
    }
    if (/^\s*(?:#\s|<!--)/.test(rawLines[i])) {
      return 0;
    }
  }
  return 0;
}

function stripFencedCodeAndInline(lines) {
  const out = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const fence = matchFenceBoundary(raw, inFence, fenceChar, fenceLen);
    if (fence.matched) {
      inFence = fence.nextInFence;
      fenceChar = fence.nextChar;
      fenceLen = fence.nextLen;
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

function extractTitle(processedLines, fmEnd) {
  for (const { lineNo, raw, inCode } of processedLines) {
    if (inCode || lineNo <= fmEnd) {
      continue;
    }
    const m = raw.match(/^#\s+(.+?)\s*#*\s*$/);
    if (m) {
      return m[1].trim();
    }
  }
  return '';
}

// ---- Role Mapping, Parentheses & Modifier Bridge Helpers ----

function mapRoleTermToCategory(term) {
  const lower = term.toLowerCase();
  if (term === '树干') {
    return 'trunk';
  }
  if (term === '分枝') {
    return 'branch';
  }
  if (term === '演进台账' || term === '台账') {
    return 'ledger';
  }
  if (term === '单篇') {
    return 'single';
  }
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
    if (cat) {
      roles.add(cat);
    }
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
  if (!isOpenParen(str[openIdx])) {
    return -1;
  }
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i];
    if (isOpenParen(ch)) {
      depth++;
    } else if (isCloseParen(ch)) {
      depth--;
      if (depth === 0) {
        return i;
      }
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
  if (!s) {
    return { cjk: 0, eng: 0, weight: 0, validChars: true, hadOnlyArticle: false };
  }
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
  const leftover = s.replace(/[\p{Script=Han}A-Za-z0-9\s\-_、]/gu, '');
  if (leftover.length > 0) {
    return { cjk: 0, eng: 0, weight: Infinity, validChars: false, hadOnlyArticle: false };
  }
  const cjkMatches = s.match(/\p{Script=Han}/gu);
  const engMatches = s.match(/[A-Za-z0-9]+/g);
  const cjk = cjkMatches ? cjkMatches.length : 0;
  const eng = engMatches ? engMatches.length : 0;
  const weight = cjk + eng * 2;
  const hadOnlyArticle = strippedArticle && cjk === 0 && eng === 0;
  return { cjk, eng, weight, validChars: true, hadOnlyArticle };
}

function isValidShortBridge(text, { allowLeadingEngArticle = false } = {}) {
  const s = text.trim();
  if (!s) {
    return true;
  }
  if (ROLE_TERM_RE.test(s) || BRIDGE_NEG_RE.test(s) || BRIDGE_POS_RE.test(s)) {
    return false;
  }
  if (/[·|/;；:：,，。！？!?（）()—\n]/.test(s) || s.includes('--')) {
    return false;
  }
  const m = measureBridgeWeight(s, { allowLeadingEngArticle });
  return m.validChars && m.eng <= 2 && m.weight <= 6;
}

function isValidModUnit(text, opts = {}) {
  const {
    allowLeadingCnConj = false,
    allowTrailingCnConj = false,
    allowLeadingEngArticle = false,
  } = opts;
  const s = text.trim();
  if (!s || ROLE_TERM_RE.test(s) || BRIDGE_NEG_RE.test(s) || SPEC_SUFFIX_RE.test(s)) {
    return false;
  }
  if (MOD_UNIT_POS_REF_RE.test(s) || MOD_UNIT_START_SINGLE_RE.test(s) || MOD_UNIT_START_JI_RE.test(s)) {
    return false;
  }
  if (/[·|/&;；:：,，。！？!?（）()—\n]/.test(s) || s.includes('--')) {
    return false;
  }
  if (/(?<![A-Za-z])(?:and|or)(?![A-Za-z])/i.test(s)) {
    return false;
  }
  if (/[与和及、或]\s*$/.test(s)) {
    if (!allowTrailingCnConj) {
      return false;
    }
    const beforeConj = s.replace(/\s*[与和及、或]\s*$/, '');
    if (!beforeConj || /[与和及、或]\s*$/.test(beforeConj)) {
      return false;
    }
  }
  if (/^\s*[与和及、或]/.test(s)) {
    if (!allowLeadingCnConj) {
      return false;
    }
    const afterConj = s.replace(/^\s*[与和及、或]\s*/, '');
    if (!afterConj || /^\s*[与和及、或]/.test(afterConj)) {
      return false;
    }
  }
  const m = measureBridgeWeight(s, { allowLeadingEngArticle });
  return m.validChars && m.eng <= 2 && m.weight <= 6;
}

function afterParenStartsWithNonRoleModifier(afterText) {
  const rest = afterText.trimStart();
  if (!rest) {
    return false;
  }
  if (/^[；;：:，,。！？!?—|/&·\n)）且与和及、或]/.test(rest) || rest.startsWith('--')) {
    return false;
  }
  if (ROLE_TERM_START_RE.test(rest) || POS_REF_OR_NEG_START_RE.test(rest) || SPEC_SUFFIX_START_RE.test(rest)) {
    return false;
  }
  if (isOpenParen(rest[0])) {
    const closeIdx = findMatchingParen(rest, 0);
    if (closeIdx === -1) {
      return false;
    }
    const inner = rest.slice(1, closeIdx);
    return Boolean(inner.trim()) && !TERMINAL_PUNCT_RE.test(inner) && !ROLE_TERM_RE.test(inner);
  }
  return true;
}

function shouldSealAfterBranchAlpha(afterText) {
  if (ALWAYS_SEAL_AFTER_ALPHA_RE.test(afterText)) {
    return true;
  }
  const cnConj = afterText.match(/^\s*[与和及、或]([\s\S]*)$/);
  if (cnConj) {
    return !afterParenStartsWithNonRoleModifier(cnConj[1]);
  }
  return false;
}

function isValidSpecBridge(bridgeText) {
  const s = bridgeText.trim();
  if (!s) {
    return true;
  }
  if (ROLE_TERM_RE.test(s) || BRIDGE_NEG_RE.test(s)) {
    return false;
  }
  if (/[·|;；:：,，。！？!?（）()—\n]/.test(s) || s.includes('--')) {
    return false;
  }
  if (/\p{Script=Han}/u.test(s)) {
    if (/[\/&]/.test(s)) {
      return false;
    }
    const leftover = s.replace(/[\p{Script=Han}A-Za-z0-9.\s\-_]/gu, '');
    if (leftover.length > 0) {
      return false;
    }
    const cjk = (s.match(/\p{Script=Han}/gu) || []).length;
    const versionOrEng = s.match(/[vV]?\d+(?:\.\d+)*|[A-Za-z]+/g) || [];
    let weight = cjk;
    for (const tok of versionOrEng) {
      weight += /^[vV]?\d+(?:\.\d+)*$/.test(tok) ? 1 : 2;
    }
    return weight <= 6;
  }
  const leftover = s.replace(/[A-Za-z0-9.\s\-_&/]/g, '');
  if (leftover.length > 0) {
    return false;
  }
  const words = s.match(/[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*/g) || [];
  return words.length <= 3;
}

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
      result += `${text.slice(cursor, chainStart)} ； `;
      cursor = matchedEnd;
    } else {
      result += text.slice(cursor, chainEnd);
      cursor = chainEnd;
    }
  }
  return result;
}

// ---- Step 1.5: Wrapper Preservation, Inline Stripping & Fullwidth Slash ----

function tryReplaceAffixWrapper(text, wPos, isEng) {
  for (const [open, close] of INLINE_WRAPPER_STARTERS) {
    if (!text.startsWith(open, wPos)) {
      continue;
    }
    if (open === "'" && wPos > 0 && /[A-Za-z]/.test(text[wPos - 1])) {
      continue;
    }
    const closeIdx = text.indexOf(close, wPos + open.length);
    if (closeIdx === -1) {
      continue;
    }
    if (close === "'" && closeIdx + 1 < text.length && /[A-Za-z]/.test(text[closeIdx + 1])) {
      continue;
    }
    const inner = text.slice(wPos + open.length, closeIdx);
    if (!inner.includes('\n') && !CLAUSE_SEP_RE.test(inner) && ROLE_TERM_RE.test(inner)) {
      const normPrefix = isEng ? 'not ' : '非作为 ';
      return { replacement: `${normPrefix}${inner} `, nextCursor: closeIdx + close.length };
    }
  }
  return null;
}

function tryReplaceAffixParen(text, start, wPos, isEng) {
  if (wPos >= text.length || !isOpenParen(text[wPos])) {
    return null;
  }
  const alreadyNormalized = !isEng && /^非作为\s+$/.test(text.slice(start, wPos));
  if (alreadyNormalized) {
    return null;
  }
  const closeIdx = findMatchingParen(text, wPos);
  if (closeIdx === -1) {
    return null;
  }
  const inner = text.slice(wPos + 1, closeIdx);
  if (TERMINAL_PUNCT_RE.test(inner)) {
    return null;
  }
  const firstSep = inner.search(CLAUSE_SEP_RE);
  const beforeFirstSep = firstSep === -1 ? inner : inner.slice(0, firstSep);
  if (!ROLE_TERM_RE.test(beforeFirstSep)) {
    return null;
  }
  const normPrefix = isEng ? 'not ' : '非作为 ';
  return { replacement: `${normPrefix}${text.slice(wPos, closeIdx + 1)}`, nextCursor: closeIdx + 1 };
}

function step15aSingleRound(text) {
  const affixRe = /(?:(?<![除无并])非(?:\s*(?:作为\s*)?)?|(?<![A-Za-z])non[\s_-]*(?:作为\s*)?)/gi;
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
    const afterAffix = start + m[0].length;
    const isEng = /^non/i.test(m[0]);
    let wPos = afterAffix;
    while (wPos < text.length && /\s/.test(text[wPos])) {
      wPos++;
    }
    const hit =
      tryReplaceAffixWrapper(text, wPos, isEng) ||
      tryReplaceAffixParen(text, start, wPos, isEng);
    if (hit) {
      out += text.slice(cursor, start) + hit.replacement;
      cursor = hit.nextCursor;
      changed = true;
    } else {
      out += text.slice(cursor, afterAffix);
      cursor = afterAffix;
    }
  }
  return { text: out, changed };
}

function step15aPreserveAffixWrappers(input) {
  let text = input;
  for (let round = 0; round < 4; round++) {
    const res = step15aSingleRound(text);
    text = res.text;
    if (!res.changed) {
      break;
    }
  }
  return text;
}

function isProtectedBareRolePrefix(prefixBefore) {
  if (SPEC_SUFFIX_END_RE.test(prefixBefore)) {
    return true;
  }
  if (/[）)]\s*(?:的\s*)?$/.test(prefixBefore)) {
    return true;
  }
  let lastSepEnd = 0;
  const sepRe = /[；;：:，,。！？!?—|\n]|--/g;
  let sm;
  while ((sm = sepRe.exec(prefixBefore)) !== null) {
    lastSepEnd = sm.index + sm[0].length;
  }
  return PRED_NEG_DETECT_RE.test(prefixBefore.slice(lastSepEnd));
}

function stripGuardedBareRoleParens(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (isOpenParen(text[i])) {
      const closeIdx = findMatchingParen(text, i);
      if (closeIdx !== -1) {
        const inner = text.slice(i + 1, closeIdx);
        const isBare =
          !CLAUSE_SEP_RE.test(inner) &&
          !/[()（）]/.test(inner) &&
          ROLE_CHAIN_EXACT_RE.test(inner);
        if (isBare && !isProtectedBareRolePrefix(text.slice(0, i))) {
          out += ` ${inner.trim()} `;
          i = closeIdx + 1;
          continue;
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
    if (text === prev) {
      break;
    }
  }
  return text;
}

function normalizeStep15(line) {
  const slashNorm = String(line ?? '').replace(/／/g, '/');
  return step15bStripInlineWrappers(step15aPreserveAffixWrappers(slashNorm));
}

function step2TruncateRoleSlot(normalizedLine) {
  const idx = normalizedLine.search(/[；;：:，,。（(—]|-->/);
  const head = idx === -1 ? normalizedLine : normalizedLine.slice(0, idx);
  return head.trim();
}

// ---- Step 3: Positive Slot Cleaning & Full Negation-Span Normalization ----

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
      if (onMatch) {
        onMatch(matchedChainText);
      }
      result += `${text.slice(cursor, negStart)} ； `;
      cursor = matchedChainEnd;
    } else {
      result += text.slice(cursor, negEnd);
      cursor = negEnd;
    }
  }
  return result;
}

function cleanPositiveRoleSlot(roleSlot) {
  let s = roleSlot.replace(AFFIX_NEG_CHAIN_RE, ' ； ');
  s = scanNegationOrExclusionMatches(s, new RegExp(PRED_NEG_PREFIX_SRC, 'gi'), null);
  s = scanNegationOrExclusionMatches(s, new RegExp(EXCLUDE_PREFIX_GLOBAL_RE.source, 'g'), null);
  return maskSpecObjects(s);
}

function foldInnerModUnitPass(cur, outerBridgeNonEmpty, isEngNegWithoutArticle) {
  let changed = false;
  let out = '';
  let i = 0;
  while (i < cur.length) {
    if (isOpenParen(cur[i])) {
      const closeIdx = findMatchingParen(cur, i);
      if (closeIdx !== -1) {
        const inner = cur.slice(i + 1, closeIdx);
        if (!/[()（）]/.test(inner)) {
          const localPrefix = cur.slice(0, i).trim();
          const hasLocalNonConj =
            localPrefix.length > 0 && !/[与和及、或·|/;；:：,，。！？!?—]$/.test(localPrefix);
          const allowLeadingCnConj =
            hasLocalNonConj || (localPrefix.length === 0 && outerBridgeNonEmpty);
          const allowLeadingEngArticle =
            isEngNegWithoutArticle && localPrefix.length === 0 && !outerBridgeNonEmpty;
          const afterClose = cur.slice(closeIdx + 1);
          const allowTrailingCnConj = afterParenStartsWithNonRoleModifier(afterClose);
          const validMod = isValidModUnit(inner, {
            allowLeadingCnConj,
            allowTrailingCnConj,
            allowLeadingEngArticle,
          });
          if (validMod && !shouldSealAfterBranchAlpha(afterClose)) {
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
  return { text: out, changed };
}

function foldInnerModUnitParens(content, outerBridgeNonEmpty, isEngNegWithoutArticle) {
  let cur = content;
  for (let round = 0; round < 6; round++) {
    const res = foldInnerModUnitPass(cur, outerBridgeNonEmpty, isEngNegWithoutArticle);
    cur = res.text;
    if (!res.changed) {
      break;
    }
  }
  return cur;
}

function splitBranchBetaHeadTail(content) {
  let depth = 0;
  let firstComma = -1;
  let firstOpenAfterRole = -1;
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
    if (i === content.length) {
      break;
    }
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
      if (depth === 0) {
        segStart = i + 1;
      }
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
  return cut === -1 ? { head: content, tail: '' } : { head: content.slice(0, cut), tail: content.slice(cut) };
}

function isHarmlessNestedParenContent(inner) {
  if (!inner.trim()) {
    return false;
  }
  if (/[：:—|；;。！？!?\n]/.test(inner) || inner.includes('--')) {
    return false;
  }
  if (BRIDGE_NEG_RE.test(inner) || SPEC_SUFFIX_RE.test(inner) || MOD_UNIT_POS_REF_RE.test(inner)) {
    return false;
  }
  return !MOD_UNIT_START_SINGLE_RE.test(inner) && !MOD_UNIT_START_JI_RE.test(inner);
}

function findMatchingOpenFromEnd(str) {
  let depth = 0;
  for (let i = str.length - 1; i >= 0; i--) {
    if (isCloseParen(str[i])) {
      depth++;
    } else if (isOpenParen(str[i])) {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function stripTrailingHarmlessParens(head) {
  let cur = head.trim();
  for (let r = 0; r < 4; r++) {
    const prev = cur;
    cur = stripRedundantOuterParens(cur);
    if (cur.length >= 2 && isCloseParen(cur[cur.length - 1])) {
      const openIdx = findMatchingOpenFromEnd(cur);
      if (openIdx > 0) {
        const inner = cur.slice(openIdx + 1, cur.length - 1);
        if (isHarmlessNestedParenContent(inner)) {
          cur = `${cur.slice(0, openIdx)} ${inner.trim()} `.trim();
        }
      }
    }
    if (cur === prev) {
      break;
    }
  }
  return cur;
}

function tryNormalizeBranchAlpha(content, outerTrim, allowLeading, isEngNoArt, afterOuter) {
  const outerNonEmpty = outerTrim.length > 0;
  const allowTrailing = afterParenStartsWithNonRoleModifier(afterOuter);
  const bareUnwrapped = stripRedundantOuterParens(content).trim();
  if (/^[与和及、或]$/.test(bareUnwrapped) && allowLeading && allowTrailing) {
    const merged = `${outerTrim} ${bareUnwrapped}`;
    const mc = measureBridgeWeight(merged, { allowLeadingEngArticle: false });
    return mc.validChars && mc.eng <= 2 && mc.weight <= 6 ? ` ${bareUnwrapped} ` : null;
  }
  const folded = foldInnerModUnitParens(content, allowLeading, isEngNoArt).trim();
  if (!folded || /[()（）]/.test(folded)) {
    return null;
  }
  const validMod = isValidModUnit(folded, {
    allowLeadingCnConj: allowLeading,
    allowTrailingCnConj: allowTrailing,
    allowLeadingEngArticle: isEngNoArt && !outerNonEmpty,
  });
  if (!validMod) {
    return null;
  }
  const merged = outerNonEmpty ? `${outerTrim} ${folded}` : folded;
  const mc = measureBridgeWeight(merged, { allowLeadingEngArticle: isEngNoArt && !outerNonEmpty });
  if (!mc.validChars || mc.eng > 2 || mc.weight > 6) {
    return null;
  }
  return shouldSealAfterBranchAlpha(afterOuter) ? ` ${folded} ；` : ` ${folded} `;
}

function tryNormalizeBranchBeta(content, outerTrim, outerEndsWithCnConj, allowLeading, isEngNoArt) {
  if (outerEndsWithCnConj) {
    return null;
  }
  const outerNonEmpty = outerTrim.length > 0;
  const unwrapped = stripRedundantOuterParens(content);
  const { head: rawHead, tail } = splitBranchBetaHeadTail(unwrapped);
  let head = foldInnerModUnitParens(rawHead, allowLeading, isEngNoArt);
  head = stripTrailingHarmlessParens(head);
  head = foldInnerModUnitParens(head, allowLeading, isEngNoArt).trim();
  if (!head || /[()（）]/.test(head) || /[：:—|；;。！？!?\n]/.test(head) || head.includes('--')) {
    return null;
  }
  const bm = head.match(new RegExp(`^([\\s\\S]*?)(${ROLE_CHAIN_SRC})\\s*$`, 'i'));
  if (!bm) {
    return null;
  }
  const innerMod = bm[1].trim();
  const roleChain = bm[2].trim();
  if (innerMod) {
    const okInner = isValidModUnit(innerMod, {
      allowLeadingCnConj: outerNonEmpty,
      allowLeadingEngArticle: isEngNoArt && !outerNonEmpty,
    });
    if (!okInner) {
      return null;
    }
  }
  const mergedMod = outerNonEmpty ? (innerMod ? `${outerTrim} ${innerMod}` : outerTrim) : innerMod;
  if (mergedMod) {
    const mc = measureBridgeWeight(mergedMod, { allowLeadingEngArticle: isEngNoArt && !outerNonEmpty });
    if (!mc.validChars || mc.eng > 2 || mc.weight > 6) {
      return null;
    }
  }
  const normalizedHead = innerMod ? `${innerMod} ${roleChain}` : roleChain;
  return tail.trim() ? ` ${normalizedHead} ； ${tail} ；` : ` ${normalizedHead} ；`;
}

function tryNormalizeNegationParen(content, outerBridge, isEngNoArt, afterOuter) {
  if (TERMINAL_PUNCT_RE.test(content)) {
    return null;
  }
  const outerTrim = outerBridge.trim();
  const outerEndsWithCnConj = /[与和及、或]\s*$/.test(outerTrim);
  const allowLeading = outerTrim.length > 0 && !outerEndsWithCnConj;
  if (!ROLE_TERM_RE.test(content)) {
    return tryNormalizeBranchAlpha(content, outerTrim, allowLeading, isEngNoArt, afterOuter);
  }
  return tryNormalizeBranchBeta(content, outerTrim, outerEndsWithCnConj, allowLeading, isEngNoArt);
}

function findParenFrontier(text, negEnd) {
  let frontier = negEnd;
  while (frontier < text.length) {
    const ch = text[frontier];
    if (isOpenParen(ch)) {
      return frontier;
    }
    if (
      isCloseParen(ch) ||
      /[；;：:，,。！？!?—|·/&]/.test(ch) ||
      ch === '\n' ||
      text.startsWith('--', frontier)
    ) {
      return -1;
    }
    frontier++;
  }
  return -1;
}

function normalizeNegationSpansPass(inputText) {
  let text = inputText;
  let changed = false;
  let searchFrom = 0;
  const negRe = new RegExp(PRED_NEG_PREFIX_SRC, 'gi');
  while (searchFrom < text.length) {
    negRe.lastIndex = searchFrom;
    const nm = negRe.exec(text);
    if (!nm) {
      break;
    }
    const negRaw = nm[0];
    const negEnd = nm.index + negRaw.length;
    const isEngNeg = /^(?:not|no\s+longer)\b/i.test(negRaw);
    const hasEngArticle = isEngNeg && /\b(?:a|an|the)\s+$/i.test(negRaw);
    const isEngNoArt = isEngNeg && !hasEngArticle;
    const frontier = findParenFrontier(text, negEnd);
    if (frontier === -1) {
      searchFrom = negEnd;
      continue;
    }
    const closeIdx = findMatchingParen(text, frontier);
    if (closeIdx === -1) {
      searchFrom = negEnd;
      continue;
    }
    const outerBridge = text.slice(negEnd, frontier);
    const content = text.slice(frontier + 1, closeIdx);
    const isAlpha = !ROLE_TERM_RE.test(content);
    const bridgeOk =
      !outerBridge.trim() ||
      isValidModUnit(outerBridge, {
        allowLeadingCnConj: false,
        allowTrailingCnConj: isAlpha,
        allowLeadingEngArticle: false,
      });
    if (!bridgeOk) {
      searchFrom = negEnd;
      continue;
    }
    const afterOuter = text.slice(closeIdx + 1);
    const replacement = tryNormalizeNegationParen(content, outerBridge, isEngNoArt, afterOuter);
    if (replacement !== null) {
      text = text.slice(0, frontier) + replacement + text.slice(closeIdx + 1);
      changed = true;
      searchFrom = frontier + replacement.length;
    } else {
      searchFrom = negEnd;
    }
  }
  return { text, changed };
}

function normalizeNegationSpans(input) {
  let text = maskSpecObjects(input);
  for (let round = 0; round < 8; round++) {
    const res = normalizeNegationSpansPass(text);
    text = res.text;
    if (!res.changed) {
      break;
    }
  }
  return text;
}

function scanNegatedRolesFull(normalizedFullLines) {
  const negated = new Set();
  for (const line of normalizedFullLines) {
    const prepped = normalizeNegationSpans(line);
    const clauses = prepped.split(/[；;：:，,。！？!?（）()—|\n]+|-->?|--+/);
    for (const rawClause of clauses) {
      if (!rawClause.trim()) {
        continue;
      }
      const masked = maskSpecObjects(rawClause);
      for (const sub of masked.split('；')) {
        if (!sub.trim()) {
          continue;
        }
        AFFIX_NEG_CHAIN_RE.lastIndex = 0;
        let am;
        while ((am = AFFIX_NEG_CHAIN_RE.exec(sub)) !== null) {
          for (const cat of collectRoleCategories(am[1])) {
            negated.add(cat);
          }
        }
        scanNegationOrExclusionMatches(sub, new RegExp(PRED_NEG_PREFIX_SRC, 'gi'), (chainText) => {
          for (const cat of collectRoleCategories(chainText)) {
            negated.add(cat);
          }
        });
      }
    }
  }
  return negated;
}

// ---- Layer 1 Contract Header Extraction & Classification ----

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

function parseExplicitRoleValue(rawVal) {
  const trimmed = String(rawVal ?? '').trim();
  const qm = trimmed.match(/^(?:"([^"]*)"|'([^']*)'|`([^`]*)`)$/);
  const inner = (qm ? (qm[1] ?? qm[2] ?? qm[3]) : trimmed).trim().toLowerCase();
  const mapped = inner in EXPLICIT_ROLE_MAP ? EXPLICIT_ROLE_MAP[inner] : null;
  return {
    normalized: normalizeStep15(trimmed),
    roles: mapped ? new Set([mapped]) : new Set(),
  };
}

function findHeaderStartIndex(rawLines, fmEnd) {
  const limit = Math.min(rawLines.length, fmEnd + 30);
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  for (let i = fmEnd; i < limit; i++) {
    const raw = rawLines[i];
    const fence = matchFenceBoundary(raw, inFence, fenceChar, fenceLen);
    if (fence.matched) {
      inFence = fence.nextInFence;
      fenceChar = fence.nextChar;
      fenceLen = fence.nextLen;
      continue;
    }
    if (!inFence && HEADER_OPEN_RE.test(raw)) {
      return i;
    }
  }
  return -1;
}

function extractContractHeaderBlock(rawLines, fmEnd) {
  const startIdx = findHeaderStartIndex(rawLines, fmEnd);
  if (startIdx === -1) {
    return null;
  }
  const headerStartLine = startIdx + 1;
  const afterTag = rawLines[startIdx].replace(/^\s*<!--\s*(?:doc-vibe-map|doc-vibecoding)/i, '');
  const endOnFirst = afterTag.indexOf('-->');
  if (endOnFirst !== -1) {
    return {
      body: afterTag.slice(0, endOnFirst),
      headerStartLine,
      headerEndLine: headerStartLine,
    };
  }
  const collected = [afterTag];
  const maxEnd = Math.min(rawLines.length, startIdx + 60);
  let headerEndLine = maxEnd;
  for (let i = startIdx + 1; i < maxEnd; i++) {
    const line = rawLines[i];
    const closePos = line.indexOf('-->');
    if (closePos !== -1) {
      collected.push(line.slice(0, closePos));
      headerEndLine = i + 1;
      break;
    }
    collected.push(line);
  }
  return { body: collected.join('\n'), headerStartLine, headerEndLine };
}

function parseHeaderLines(body) {
  const priorityALines = [];
  const priorityBLines = [];
  const nonEmptyLines = [];
  for (const rawLine of body.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }
    nonEmptyLines.push(trimmed);
    const me = rawLine.match(EXPLICIT_ROLE_LINE_RE);
    if (me) {
      priorityALines.push({ kind: 'explicit', raw: me[1].trim() });
      continue;
    }
    const ma = rawLine.match(/^\s*(?:角色与主权|角色)\s*[：:]\s*(.+)$/);
    if (ma) {
      priorityALines.push({ kind: 'text', raw: ma[1].trim() });
      continue;
    }
    const mb = rawLine.match(/^\s*职责与边界\s*[：:]\s*(.+)$/);
    if (mb) {
      priorityBLines.push(mb[1].trim());
    }
  }
  return { priorityALines, priorityBLines, nonEmptyLines };
}

function collectUniqueRole(results) {
  const unique = new Set();
  for (const r of results) {
    if (r.roles.size === 0) {
      return { role: null, failureReason: 'contract_header_no_role_match' };
    }
    if (r.roles.size > 1) {
      return { role: null, failureReason: 'contract_header_conflicting_roles' };
    }
    unique.add([...r.roles][0]);
  }
  if (unique.size !== 1) {
    return { role: null, failureReason: 'contract_header_conflicting_roles' };
  }
  return { role: [...unique][0], failureReason: null };
}

function evalPriorityAList(priorityALines, priorityBLines) {
  const aResults = priorityALines.map((item) =>
    item.kind === 'explicit' ? parseExplicitRoleValue(item.raw) : extractPositiveRolesFromLine(item.raw),
  );
  const bResults = priorityBLines.map(extractPositiveRolesFromLine);
  const fullScanNormalized = [
    ...aResults.map((r) => r.normalized),
    ...bResults.map((r) => r.normalized),
  ];
  const { role, failureReason } = collectUniqueRole(aResults);
  if (failureReason) {
    return { candidateRole: null, failureReason, fullScanNormalized };
  }
  for (const br of bResults) {
    if (br.roles.size > 1 || (br.roles.size === 1 && [...br.roles][0] !== role)) {
      return { candidateRole: null, failureReason: 'contract_header_priority_b_conflict', fullScanNormalized };
    }
  }
  return { candidateRole: role, failureReason: null, fullScanNormalized };
}

function resolveHeaderCandidate(parsed) {
  const { priorityALines, priorityBLines, nonEmptyLines } = parsed;
  if (priorityALines.length > 0) {
    return evalPriorityAList(priorityALines, priorityBLines);
  }
  if (priorityBLines.length > 0) {
    const bResults = priorityBLines.map(extractPositiveRolesFromLine);
    const fullScanNormalized = bResults.map((r) => r.normalized);
    const { role, failureReason } = collectUniqueRole(bResults);
    return { candidateRole: role, failureReason, fullScanNormalized };
  }
  if (nonEmptyLines.length > 0) {
    const firstFallback = nonEmptyLines[0].replace(/^[\s：:|·]+/, '');
    const explicitMatch = firstFallback.match(EXPLICIT_ROLE_LINE_RE);
    const res = explicitMatch
      ? parseExplicitRoleValue(explicitMatch[1])
      : extractPositiveRolesFromLine(firstFallback);
    const fullScanNormalized = nonEmptyLines.map((l, idx) =>
      idx === 0 ? res.normalized : normalizeStep15(l),
    );
    const { role, failureReason } = collectUniqueRole([res]);
    return { candidateRole: role, failureReason, fullScanNormalized };
  }
  return { candidateRole: null, failureReason: 'contract_header_empty', fullScanNormalized: [] };
}

export function classifyHeader(input) {
  const rawLines = normalizeInputLines(input);
  const fmEnd = findFrontmatterEnd(rawLines);
  const block = extractContractHeaderBlock(rawLines, fmEnd);
  if (block === null) {
    return {
      hasHeader: false,
      role: null,
      identity_status: null,
      role_source: null,
      reason: 'no_contract_header',
      negated_roles_full: [],
      frontmatterEndLine: fmEnd,
      headerStartLine: 0,
      headerEndLine: 0,
    };
  }
  const { candidateRole, failureReason, fullScanNormalized } = resolveHeaderCandidate(
    parseHeaderLines(block.body),
  );
  const negatedSet = scanNegatedRolesFull(fullScanNormalized);
  const negatedArr = [...negatedSet].sort();
  const base = {
    hasHeader: true,
    role_source: 'contract_header',
    negated_roles_full: negatedArr,
    frontmatterEndLine: fmEnd,
    headerStartLine: block.headerStartLine,
    headerEndLine: block.headerEndLine,
  };
  if (failureReason || !candidateRole) {
    return {
      ...base,
      role: 'identity_unconfirmed',
      identity_status: 'unconfirmed',
      reason: failureReason || 'contract_header_no_role_match',
    };
  }
  if (negatedSet.has(candidateRole)) {
    return {
      ...base,
      role: 'identity_unconfirmed',
      identity_status: 'unconfirmed',
      reason: 'contract_header_self_negated',
    };
  }
  return {
    ...base,
    role: candidateRole,
    identity_status: 'confirmed',
    reason: 'contract_header_unique_match',
  };
}

// ---- Layer 2 & Layer 3 Document Classifier ----

function lineHasLiveSignal(raw) {
  if (/^\s*[-*+]\s+\[[ xX]\]\s+/.test(raw)) {
    return true;
  }
  const h23 = raw.match(/^#{2,3}\s+(.+)$/);
  if (h23 && LAYER2_LIVE_HEADING_OR_BOLD_RE.test(h23[1])) {
    return true;
  }
  const boldRe = /\*\*([^*\n]{1,40})\*\*\s*[：:]?/g;
  let bm;
  while ((bm = boldRe.exec(raw)) !== null) {
    if (LAYER2_LIVE_HEADING_OR_BOLD_RE.test(bm[1])) {
      return true;
    }
  }
  return false;
}

function scanLayer2Signals(processedLines, fmEnd) {
  let placeholderCount = 0;
  let hasLiveSignals = false;
  for (const { lineNo, raw, text, inCode } of processedLines) {
    if (inCode || lineNo <= fmEnd) {
      continue;
    }
    LAYER2_PLACEHOLDER_RE.lastIndex = 0;
    const pm = text.match(LAYER2_PLACEHOLDER_RE);
    if (pm) {
      placeholderCount += pm.length;
    }
    if (!hasLiveSignals && lineHasLiveSignal(raw)) {
      hasLiveSignals = true;
    }
  }
  return { placeholderCount, hasLiveSignals };
}

function classifyLayer2Handoff(base, title, processedLines, fmEnd, meta) {
  const specByFilename = LAYER2_SPEC_QUALIFIER_RE.test(base);
  const specByTitle = title ? LAYER2_SPEC_QUALIFIER_RE.test(title) : false;
  const { placeholderCount, hasLiveSignals } = scanLayer2Signals(processedLines, fmEnd);
  const hasSpecSignals = specByFilename || specByTitle || placeholderCount >= 2;
  if (hasLiveSignals && !hasSpecSignals) {
    return {
      ...meta,
      role: 'live_handoff',
      identity_status: 'confirmed',
      role_source: 'structure_signals',
      reason: 'handoff_filename_with_live_signals',
    };
  }
  return {
    ...meta,
    role: 'identity_unconfirmed',
    identity_status: 'unconfirmed',
    role_source: 'structure_signals',
    reason: hasSpecSignals
      ? 'handoff_filename_with_spec_signals'
      : 'handoff_filename_without_live_signals',
  };
}

export function classifyDocument(filePath, content) {
  const rawLines = normalizeInputLines(content);
  const fmEnd = findFrontmatterEnd(rawLines);
  const processedLines = stripFencedCodeAndInline(rawLines);
  const title = extractTitle(processedLines, fmEnd);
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
      frontmatterEndLine: headerResult.frontmatterEndLine,
      headerStartLine: headerResult.headerStartLine,
      headerEndLine: headerResult.headerEndLine,
    };
  }
  const base = path.basename(String(filePath || ''));
  const noHeaderMeta = {
    title,
    hasHeader: false,
    negated_roles_full: [],
    frontmatterEndLine: fmEnd,
    headerStartLine: 0,
    headerEndLine: 0,
  };
  if (!/handoff|交接/i.test(base)) {
    return {
      ...noHeaderMeta,
      role: 'untagged_doc',
      identity_status: 'confirmed',
      role_source: 'untagged_default',
      reason: 'untagged_non_handoff',
    };
  }
  return classifyLayer2Handoff(base, title, processedLines, fmEnd, noHeaderMeta);
}
