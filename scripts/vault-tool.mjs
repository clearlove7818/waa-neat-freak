#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const VAULT_TOOL_VERSION = '4.0.1';

const DIRS = { pending: '01-待聚合素材', archived: '02-已吸收归档', evolution: '03-规则演进记录', templates: '模板' };
const POINTER_FILE = 'rule_vault_root';
const TARGET_LAYERS = new Set(['doc-vibe-map', '项目规则', '四端全局规则', '跨技能协同', 'waa-neat-freak']);
const CARD_CATEGORIES = new Set(['死引用', '规则冲突', '缺乏可执行标准', '多处重复', '历史淹没过长', '复发需转脚本或测试', '有效正向经验']);
const DECISIONS = { adopted: '已采纳落地', rejected: '正式否决', deferred: '暂缓观察' };
const PROTECTED_SEGS = new Set(['.git', 'agents.md', 'agents.override.md', 'claude.md', 'claude.local.md', 'gemini.md', '.cursorrules', 'copilot-instructions.md', '.claude', '.codex', '.gemini', '.agents', '.agent', '.opencode', '.cursor', '.windsurf']);
const PROTECTED_PAIRS = [['.config', 'opencode'], ['.github', 'instructions']];
const REDACTION_RULES = [
  ['local_home_path', /(?<![A-Za-z0-9_])(?:\x2fUsers\x2f|\x2fhome\x2f|[A-Za-z]:\\Users\\)[^\s"'`）)，、。；;：:<>]+/],
  ['secret_token', /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b/],
  ['bearer_auth', /Bearer\s+[A-Za-z0-9._-]{16,}/i],
  ['private_key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['env_secret_assignment', /(?<![A-Za-z0-9_])(?:[A-Z0-9_]*?(?:API_KEY|SECRET|TOKEN|PASSWORD))\s*=\s*['"]?[A-Za-z0-9._/+=-]{8,}/i],
];

const norm = (s) => String(s).replace(/\r\n?/g, '\n').trim().replace(/\s+/g, ' ');
const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const yq = (v) => JSON.stringify(String(v));
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const pathExists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const homeDir = () => process.env.HOME || process.env.USERPROFILE || '';
const expandHome = (raw) => { const s = String(raw || '').trim(); return !s ? '' : (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) ? (homeDir() ? path.join(homeDir(), s.slice(2)) : '') : s; };
const getConfigDir = (ov) => { const r = ov || process.env.WAA_NEAT_FREAK_CONFIG_DIR; return r ? path.resolve(expandHome(r)) : (homeDir() ? path.join(homeDir(), '.config', 'waa-neat-freak') : ''); };
const isDirWritable = (root, sub) => { try { fs.accessSync(root, fs.constants.R_OK | fs.constants.W_OK); if (sub && pathExists(sub)) fs.accessSync(sub, fs.constants.R_OK | fs.constants.W_OK); return true; } catch { return false; } };

function resolveReal(targetPath) {
  let cur = path.resolve(targetPath);
  for (let tail = [], i = 0; i < 64; i++) {
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink()) { try { return path.join(fs.realpathSync(cur), ...tail); } catch { cur = path.resolve(path.dirname(cur), fs.readlinkSync(cur)); continue; } }
      return path.join(fs.realpathSync(cur), ...tail);
    } catch { const p = path.dirname(cur); if (p === cur) return path.join(cur, ...tail); tail.unshift(path.basename(cur)); cur = p; }
  }
  return path.resolve(targetPath);
}

function hasProtectedSegment(absPath) {
  const resolved = path.resolve(absPath), segs = resolved.split(path.sep).filter(Boolean).map((s) => s.toLowerCase());
  if (segs.some((s, i) => PROTECTED_SEGS.has(s) || PROTECTED_PAIRS.some(([a, b]) => s === a && segs[i + 1] === b))) return true;
  return [process.env.CLAUDE_CONFIG_DIR, process.env.CODEX_HOME, process.env.XDG_CONFIG_HOME && path.join(process.env.XDG_CONFIG_HOME, 'opencode')]
    .filter(Boolean).map((r) => resolveReal(expandHome(r))).some((r) => resolved === r || resolved.startsWith(r + path.sep));
}

const isRefusedVaultPath = (raw) => { const e = expandHome(raw); return !e || hasProtectedSegment(path.resolve(e)) || hasProtectedSegment(resolveReal(e)); };

export function resolveVaultConfig(options = {}) {
  const opts = typeof options === 'string' ? { vault: options } : (options || {});
  const configDir = getConfigDir(opts.configDir), pointer_path = configDir ? path.join(configDir, POINTER_FILE) : null;
  const inv = (reason, vault_root = null) => ({ state: 'invalid', vault_root, pointer_path, reason });
  const verifyDir = (target, okState, okReason) => {
    if (isRefusedVaultPath(target)) return inv('refused protected or .git path', target);
    try {
      if (!fs.statSync(target).isDirectory()) return inv('vault path is not a directory', target);
      const real = fs.realpathSync(target);
      return hasProtectedSegment(real) ? inv('refused protected or .git path', real) : { state: okState, vault_root: real, pointer_path, reason: okReason };
    } catch (err) { return inv(`vault directory unavailable (${err.code || err.message})`, target); }
  };
  const overrideRaw = opts.vault ?? opts.vaultDir;
  if (overrideRaw !== undefined && overrideRaw !== null) { const e = expandHome(overrideRaw); return e ? verifyDir(path.resolve(e), 'override', 'explicit --vault override') : inv('empty --vault override'); }
  if (!pointer_path) return { state: 'unbound', vault_root: null, pointer_path: null, reason: 'config directory unavailable' };
  let raw;
  try { raw = fs.readFileSync(pointer_path, 'utf8'); }
  catch (err) { return err.code === 'ENOENT' ? { state: 'unbound', vault_root: null, pointer_path, reason: 'pointer file not found' } : inv(`pointer unreadable (${err.code || err.message})`); }
  const lines = raw.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() !== '');
  if (lines.length !== 1) return inv('pointer must contain exactly one non-empty line');
  const exp = expandHome(lines[0]);
  return exp && path.isAbsolute(exp) ? verifyDir(exp, 'valid', 'bound via rule_vault_root') : inv('pointer path must be absolute');
}

export function checkRedaction(payload) {
  const violations = [];
  const scan = (val, field) => {
    if (typeof val === 'string') { for (const [rule, rx] of REDACTION_RULES) if (rx.test(val)) violations.push({ field: field || '(root)', rule }); }
    else if (Array.isArray(val)) val.forEach((v, i) => scan(v, `${field}[${i}]`));
    else if (val && typeof val === 'object') for (const [k, v] of Object.entries(val)) scan(v, field ? `${field}.${k}` : k);
  };
  scan(payload, '');
  return { ok: violations.length === 0, violations };
}

export function renderTemplate(kind, data = {}) {
  const v = (k, fb) => data[k] ?? fb;
  const fm = (rows) => rows.map(([k, val]) => Array.isArray(val) ? `${k}:\n${val.map((x) => `  - ${yq(x)}`).join('\n')}` : `${k}: ${yq(val)}`).join('\n');
  if (kind === 'card') {
    const head = fm([
      ['格式', '规则素材卡/1'], ['编号', v('card_id', 'R-YYYYMMDD-<6hex>')], ['状态', v('status', '待聚合')],
      ['提交幂等键', v('idempotency_key', 'prop:<project>-<YYYYMMDD>-<id>#R1')], ['完整性指纹', v('content_hash', 'sha256:<24hex>')],
      ['现场事实指纹', v('fact_hash', 'sha256:<24hex>')], ['关联原事件编号', v('related_root', '无')], ['来源引用', v('source_ref', 'manual')],
      ['记录日期', v('record_date', 'YYYY-MM-DD')], ['来源项目标识', v('project', '<anon-project-slug-or-未知>')],
      ['目标对象', v('target_layer', 'doc-vibe-map')], ['类型', v('category', '缺乏可执行标准')],
    ]);
    const body = [['现场触发事实', 'trigger_fact', '<匿名化具体情境、涉及文档或实证锚点与导致的问题>'], ['当前规则缺口或冲突', 'rule_gap', '<现有条款哪里没覆盖、过死板或互相打架>'], ['最小改动草案', 'minimal_draft', '<1-3 句拟增/删/改措辞，遵循删并优先于硬增>'], ['可证伪检验样例', 'falsifiable_case', '<改完后拿什么具体正/反例能证明问题根治且不误伤旧场景>'], ['复用边界与未知', 'scope_and_unknowns', '<仅限哪类文档或场景生效；尚缺哪些证据>']]
      .map(([lbl, k, fb]) => `- **${lbl}**：${v(k, fb)}`).join('\n');
    return `---\n${head}\n---\n# ${String(v('title', '<一句话说清规则哪里卡壳或值得升级>')).replace(/[\r\n]+/g, ' ')}\n\n${body}\n`;
  }
  if (kind === 'evolution') {
    const decision = DECISIONS[data.decision] ? data.decision : 'adopted';
    const ids = Array.isArray(data.card_ids) && data.card_ids.length ? data.card_ids : ['R-YYYYMMDD-<6hex>'];
    const head = fm([
      ['格式', '规则演进/1'], ['编号', v('evolution_id', 'RE-YYYYMMDD-<6hex>')], ['决策幂等键', v('decision_key', `${decision}|${[...ids].sort().join(',')}`)],
      ['完整性指纹', v('content_hash', 'sha256:<24hex>')], ['处置结果', DECISIONS[decision]], ['处置结果代码', decision], ['归结卡片', ids], ['记录日期', v('record_date', 'YYYY-MM-DD')], ['目标规则范围', v('target_rules', '<目标规则对象与只读核对过的具体路径或无>')],
    ]);
    const body = [['决策摘要与理由', 'summary', '<说明为何采纳、正式否决或暂缓观察>'], ['改动落点或暂缓说明', 'diff_or_note', '<外部实际落地 Diff 摘要或暂缓观察边界>'], ['正反例验证记录', 'verification', '<外部改完后的正例与防误伤反例实测结果；非 adopted 写不适用>'], ['重审触发条件', 'revisit_trigger', '<明确什么新的可证伪信号出现时才允许重启重审>']]
      .map(([h, k, fb]) => `## ${h}\n- ${v(k, fb)}`).join('\n\n');
    return `---\n${head}\n---\n# ${String(v('title', '<一句话说明本轮规则演进决策结论>')).replace(/[\r\n]+/g, ' ')}\n\n${body}\n`;
  }
  throw new Error(`Unknown template kind: ${kind} (expected "card" or "evolution")`);
}

function parseFrontmatter(text) {
  const unq = (r) => { const s = r.trim(); if (s.startsWith('"') && s.endsWith('"')) { try { return JSON.parse(s); } catch { return s.slice(1, -1); } } return s.startsWith("'") && s.endsWith("'") ? s.slice(1, -1).replace(/''/g, "'") : s; };
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'), endIdx = clean.startsWith('---\n') ? clean.indexOf('\n---', 4) : -1;
  if (endIdx === -1) return null;
  const after = clean.slice(endIdx + 4);
  if (after.length && after[0] !== '\n') return null;
  const meta = {};
  for (let listKey = null, lines = clean.slice(4, endIdx).split('\n'), i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (listKey && /^\s+-\s+/.test(line)) { meta[listKey].push(unq(line.replace(/^\s+-\s+/, ''))); continue; }
    listKey = null;
    const sep = line.indexOf(':');
    if (sep <= 0) continue;
    const key = line.slice(0, sep).trim(), val = line.slice(sep + 1).trim();
    if (!val) { meta[key] = []; listKey = key; } else meta[key] = val.startsWith('[') && val.endsWith(']') ? val.slice(1, -1).split(',').map(unq).filter(Boolean) : unq(val);
  }
  return { meta, title: (after.match(/^#\s+(.+)$/m)?.[1] || '').trim() };
}

function scanFolder(vaultRoot, folder, kind) {
  const dirPath = path.join(vaultRoot, folder), items = [], malformed = [], orphan_temps = [], allFiles = new Set();
  const bad = (file, p, reason) => malformed.push({ folder, file, path: p, reason });
  if (!pathExists(dirPath)) return { items, malformed, orphan_temps, allFiles };
  let entries;
  try { entries = fs.readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); }
  catch (err) { bad('', dirPath, err.code || err.message); return { items, malformed, orphan_temps, allFiles }; }
  for (const ent of entries) {
    if (ent.name === '.DS_Store') continue;
    if (ent.name.startsWith('.tmp-')) { orphan_temps.push(`${folder}/${ent.name}`); continue; }
    if (!ent.isFile() || !ent.name.endsWith('.md')) continue;
    allFiles.add(ent.name);
    const fullPath = path.join(dirPath, ent.name);
    let parsed;
    try { parsed = parseFrontmatter(fs.readFileSync(fullPath, 'utf8')); } catch (err) { bad(ent.name, fullPath, err.code || err.message); continue; }
    if (!parsed) { bad(ent.name, fullPath, 'missing or malformed YAML frontmatter'); continue; }
    const m = parsed.meta;
    if (kind === 'card') {
      const miss = ['格式', '编号', '提交幂等键', '完整性指纹', '现场事实指纹', '目标对象'].filter((k) => !isStr(m[k]));
      if (miss.length || m['格式'] !== '规则素材卡/1' || !m['完整性指纹'].startsWith('sha256:') || !m['现场事实指纹'].startsWith('sha256:')) { bad(ent.name, fullPath, miss.length ? `missing keys: ${miss.join(', ')}` : 'invalid card format or hash'); continue; }
      items.push({ card_id: m['编号'], idempotency_key: m['提交幂等键'], content_hash: m['完整性指纹'], fact_hash: m['现场事实指纹'], related_root: isStr(m['关联原事件编号']) ? m['关联原事件编号'] : '无', target_layer: m['目标对象'], category: m['类型'] || '', record_date: m['记录日期'] || '', project: (isStr(m['项目归属更正']) && m['项目归属更正'] !== '无') ? m['项目归属更正'] : (isStr(m['来源项目标识']) ? m['来源项目标识'] : '未知'), title: parsed.title, folder, file: ent.name, path: fullPath });
    } else {
      const ids = Array.isArray(m['归结卡片']) ? m['归结卡片'].filter(isStr) : [];
      if (m['格式'] !== '规则演进/1' || !isStr(m['编号']) || !isStr(m['决策幂等键']) || !DECISIONS[m['处置结果代码']] || !ids.length) { bad(ent.name, fullPath, 'invalid evolution frontmatter'); continue; }
      items.push({ evolution_id: m['编号'], decision_key: m['决策幂等键'], content_hash: isStr(m['完整性指纹']) ? m['完整性指纹'] : '', decision: m['处置结果代码'], card_ids: ids, record_date: m['记录日期'] || '', title: parsed.title, folder, file: ent.name, path: fullPath });
    }
  }
  return { items, malformed, orphan_temps, allFiles };
}

function allocAndWrite(dirPath, prefix, ymd, usedIds, usedFiles, slug, buildMd, verifyFn) {
  let id = '', fileName = '';
  for (let i = 0; i < 32; i++) { const c = `${prefix}-${ymd}-${crypto.randomBytes(3).toString('hex')}`, f = slug ? `${c}-${slug}.md` : `${c}.md`; if (!usedIds.has(c) && !usedFiles.has(f)) { id = c; fileName = f; break; } }
  if (!id) return { ok: false, error: 'ID_ALLOCATION_FAILED' };
  fs.mkdirSync(dirPath, { recursive: true });
  const finalPath = path.join(dirPath, fileName), tmpPath = path.join(dirPath, `.tmp-${id}-${crypto.randomBytes(3).toString('hex')}.md`);
  try {
    fs.writeFileSync(tmpPath, buildMd(id), { flag: 'wx', encoding: 'utf8' });
    const parsed = parseFrontmatter(fs.readFileSync(tmpPath, 'utf8'));
    if (!parsed || !verifyFn(parsed.meta, id)) throw new Error('WRITE_VERIFY_FAILED');
    if (pathExists(finalPath)) throw new Error('TARGET_ALREADY_EXISTS');
    fs.renameSync(tmpPath, finalPath);
    return { ok: true, id, path: finalPath };
  } catch (err) { try { if (pathExists(tmpPath)) fs.unlinkSync(tmpPath); } catch {} return { ok: false, error: err.message }; }
}

function validateInput(input, reqFields, extraErrors) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { err: { exitCode: 1, status: 'schema_invalid', error_code: 'SCHEMA_INVALID', errors: ['input must be a JSON object'] } };
  const red = checkRedaction(input);
  if (!red.ok) return { err: { exitCode: 1, status: 'redaction_violation', error_code: 'REDACTION_VIOLATION', violations: red.violations } };
  const record_date = isStr(input.record_date) ? input.record_date.trim() : new Date().toISOString().slice(0, 10);
  const errors = [...reqFields.filter((k) => !isStr(input[k])).map((k) => `missing required field: ${k}`), ...extraErrors(input), ...(/^\d{4}-\d{2}-\d{2}$/.test(record_date) ? [] : ['record_date must be YYYY-MM-DD'])];
  return errors.length ? { err: { exitCode: 1, status: 'schema_invalid', error_code: 'SCHEMA_INVALID', errors } } : { record_date };
}

export function runVaultInit(vaultDir, options = {}) {
  const opts = vaultDir && typeof vaultDir === 'object' ? vaultDir : { ...options, vaultDir };
  if (!isStr(opts.vaultDir)) return { exitCode: 1, status: 'schema_invalid', error_code: 'SCHEMA_INVALID', reason: 'vaultDir is required' };
  const expanded = expandHome(opts.vaultDir), lexical = path.resolve(expanded);
  if (isRefusedVaultPath(expanded)) return { exitCode: 1, status: 'refused_protected_path', error_code: 'PROTECTED_PATH', vault_root: lexical, reason: 'refused protected or .git path' };
  if (pathExists(lexical) && !fs.statSync(lexical).isDirectory()) return { exitCode: 1, status: 'schema_invalid', error_code: 'SCHEMA_INVALID', reason: 'vaultDir exists and is not a directory' };
  const candidateReal = resolveReal(expanded), forceBind = Boolean(opts.forceBind ?? opts.force_bind), doBind = Boolean(opts.bind || forceBind), curCfg = resolveVaultConfig({ configDir: opts.configDir });
  if (doBind && !curCfg.pointer_path) return { exitCode: 1, status: 'pointer_unavailable', error_code: 'POINTER_UNAVAILABLE', reason: 'config directory unavailable' };
  if (doBind && !forceBind && curCfg.state !== 'unbound' && !(curCfg.state === 'valid' && curCfg.vault_root === candidateReal)) return { exitCode: 1, status: 'pointer_conflict', error_code: 'POINTER_CONFLICT', vault_root: candidateReal, pointer_path: curCfg.pointer_path, existing_pointer_state: curCfg.state, existing_vault_root: curCfg.vault_root, reason: 'rule_vault_root points elsewhere or is malformed; pass --force-bind to overwrite' };
  const created = [], preserved = [];
  fs.mkdirSync(lexical, { recursive: true });
  const realRoot = fs.realpathSync(lexical);
  for (const d of Object.values(DIRS)) { const p = path.join(realRoot, d); if (pathExists(p)) preserved.push(`${d}/`); else { fs.mkdirSync(p, { recursive: true }); created.push(`${d}/`); } }
  const readme = `# 规则演进建议库（Rule Evolution Vault）\n\n- \`${DIRS.pending}/\`：待聚合规则素材卡\n- \`${DIRS.archived}/\`：已采纳或否决并原子归档的素材卡\n- \`${DIRS.evolution}/\`：规则演进决策记录（\`RE-*\`）\n- \`${DIRS.templates}/\`：单源模板（与 \`vault-tool.mjs template\` 一致）\n`;
  for (const [rel, body] of [['README.md', readme], [`${DIRS.templates}/rule-card-template.md`, renderTemplate('card')], [`${DIRS.templates}/rule-evolution-template.md`, renderTemplate('evolution')]]) {
    try { fs.writeFileSync(path.join(realRoot, rel), body, { flag: 'wx', encoding: 'utf8' }); created.push(rel); } catch (err) { if (err.code === 'EEXIST') preserved.push(rel); else throw err; }
  }
  if (doBind) { const cfgDir = path.dirname(curCfg.pointer_path), tmpPtr = path.join(cfgDir, `.tmp-${POINTER_FILE}-${crypto.randomBytes(3).toString('hex')}`); fs.mkdirSync(cfgDir, { recursive: true }); fs.writeFileSync(tmpPtr, `${realRoot}\n`, { flag: 'wx', encoding: 'utf8' }); fs.renameSync(tmpPtr, curCfg.pointer_path); }
  return { exitCode: 0, status: doBind ? 'initialized_and_bound' : 'initialized', vault_root: realRoot, created, preserved, bound: doBind, pointer_path: curCfg.pointer_path, pointer_state: doBind ? 'valid' : curCfg.state };
}

export function runVaultStatus(options = {}) {
  const cfg = resolveVaultConfig(options), base = { exitCode: 0, pointer_state: cfg.state, vault_root: cfg.vault_root, pointer_path: cfg.pointer_path, reason: cfg.reason };
  if (cfg.state !== 'valid' && cfg.state !== 'override') return { ...base, pending_count: 0, archived_count: 0, evolution_count: 0, groups_by_target_layer: {}, interrupted_moves: [], malformed_cards: [], orphan_temps: [] };
  const pending = scanFolder(cfg.vault_root, DIRS.pending, 'card'), archived = scanFolder(cfg.vault_root, DIRS.archived, 'card'), evolutions = scanFolder(cfg.vault_root, DIRS.evolution, 'evolution');
  const pendingById = new Map(pending.items.map((c) => [c.card_id, c])), groups_by_target_layer = {};
  for (const c of pending.items) {
    const g = (groups_by_target_layer[c.target_layer] ??= { cards: [], _roots: new Set(), _projects: new Set() });
    g.cards.push({ card_id: c.card_id, title: c.title, category: c.category, project: c.project, related_root: c.related_root, record_date: c.record_date, file: c.file, path: c.path });
    let root = c.related_root !== '无' ? c.related_root : c.card_id;
    for (const seen = new Set([c.card_id]); pendingById.has(root) && !seen.has(root);) { seen.add(root); const p = pendingById.get(root); if (!p.related_root || p.related_root === '无') break; root = p.related_root; }
    g._roots.add(root); if (c.project && c.project !== '未知') g._projects.add(c.project);
  }
  for (const g of Object.values(groups_by_target_layer)) { g.root_event_count = g._roots.size; g.distinct_known_projects = g._projects.size; g.known_projects = [...g._projects].sort(); delete g._roots; delete g._projects; }
  const closedByCard = new Map();
  for (const re of evolutions.items) if (re.decision === 'adopted' || re.decision === 'rejected') for (const cid of re.card_ids) if (!closedByCard.has(cid)) closedByCard.set(cid, re);
  const interrupted_moves = pending.items.filter((c) => closedByCard.has(c.card_id)).map((c) => { const re = closedByCard.get(c.card_id); return { card_id: c.card_id, card_path: c.path, evolution_id: re.evolution_id, decision: re.decision, evolution_path: re.path }; });
  return { ...base, pending_count: pending.items.length, archived_count: archived.items.length, evolution_count: evolutions.items.length, groups_by_target_layer, interrupted_moves, malformed_cards: [...pending.malformed, ...archived.malformed, ...evolutions.malformed], orphan_temps: [...pending.orphan_temps, ...archived.orphan_temps, ...evolutions.orphan_temps] };
}

export function runVaultCapture(input, options = {}) {
  const opts = options || {}, req = ['idempotency_key', 'title', 'target_layer', 'category', 'project', 'trigger_fact', 'rule_gap', 'minimal_draft', 'falsifiable_case', 'scope_and_unknowns'];
  const v = validateInput(input, req, (i) => [...(isStr(i.target_layer) && !TARGET_LAYERS.has(i.target_layer.trim()) ? [`invalid target_layer: ${i.target_layer}`] : []), ...(isStr(i.category) && !CARD_CATEGORIES.has(i.category.trim()) ? [`invalid category: ${i.category}`] : [])]);
  if (v.err) return v.err;
  const p = { ...Object.fromEntries(req.map((k) => [k, input[k].trim()])), related_root: isStr(input.related_root) ? input.related_root.trim() : '无', source_ref: isStr(input.source_ref) ? input.source_ref.trim() : 'manual', record_date: v.record_date };
  const fact_hash = 'sha256:' + sha256(norm(p.trigger_fact).toLowerCase()).slice(0, 24);
  const content_hash = 'sha256:' + sha256(JSON.stringify([p.target_layer, p.category, p.related_root, p.title, p.trigger_fact, p.rule_gap, p.minimal_draft, p.falsifiable_case, p.scope_and_unknowns].map(norm))).slice(0, 24);
  const cfg = resolveVaultConfig(opts), dryRun = Boolean(opts.dryRun ?? opts.dry_run), pendingDir = cfg.vault_root ? path.join(cfg.vault_root, DIRS.pending) : null;
  if (dryRun || (cfg.state !== 'valid' && cfg.state !== 'override') || !isDirWritable(cfg.vault_root, pendingDir)) {
    return { exitCode: 0, status: 'draft_not_persisted', pointer_state: cfg.state, reason: dryRun ? 'dry_run' : (cfg.reason || 'vault_not_writable'), fact_hash, content_hash, markdown: renderTemplate('card', { ...p, card_id: '暂未分配', status: '暂未入库', fact_hash, content_hash }), hint: 'Run `node scripts/vault-tool.mjs init <vaultDir> --bind` (or pass `--vault <vaultDir>`) to persist cards.' };
  }
  const pending = scanFolder(cfg.vault_root, DIRS.pending, 'card'), archived = scanFolder(cfg.vault_root, DIRS.archived, 'card');
  const allCards = [...pending.items, ...archived.items], malformed_cards = [...pending.malformed, ...archived.malformed], orphan_temps = [...pending.orphan_temps, ...archived.orphan_temps];
  const byKey = allCards.find((c) => c.idempotency_key === p.idempotency_key);
  if (byKey) return byKey.content_hash === content_hash ? { exitCode: 0, status: 'exact_retry', card_id: byKey.card_id, folder: byKey.folder, path: byKey.path, fact_hash, content_hash, malformed_cards, orphan_temps } : { exitCode: 1, status: 'key_conflict', error_code: 'KEY_CONFLICT', existing_card_id: byKey.card_id, existing_folder: byKey.folder, existing_path: byKey.path, malformed_cards, orphan_temps };
  if (p.related_root === '无') { const dup = allCards.find((c) => c.fact_hash === fact_hash); if (dup) return { exitCode: 2, status: 'duplicate_fact_candidate', existing_card_id: dup.card_id, existing_folder: dup.folder, existing_path: dup.path, fact_hash, content_hash, malformed_cards, orphan_temps }; }
  const usedFiles = new Set([...pending.allFiles, ...archived.allFiles]), usedIds = new Set([...allCards.map((c) => c.card_id), ...[...usedFiles].map((f) => f.match(/^(R-\d{8}-[0-9a-f]{6})/)?.[1]).filter(Boolean)]);
  const slug = p.title.normalize('NFKC').replace(/[\/\\:*?"<>|\r\n\t]+/g, ' ').replace(/[^\p{L}\p{N}\s_-]+/gu, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 40) || 'card';
  const wr = allocAndWrite(pendingDir, 'R', p.record_date.replace(/-/g, ''), usedIds, usedFiles, slug, (id) => renderTemplate('card', { ...p, card_id: id, status: '待聚合', fact_hash, content_hash }), (m, id) => m['格式'] === '规则素材卡/1' && m['编号'] === id && m['完整性指纹'] === content_hash && m['现场事实指纹'] === fact_hash && m['提交幂等键'] === p.idempotency_key);
  return wr.ok ? { exitCode: 0, status: 'persisted', card_id: wr.id, folder: DIRS.pending, path: wr.path, fact_hash, content_hash, malformed_cards, orphan_temps } : { exitCode: 1, status: 'write_failed', error_code: wr.error, malformed_cards, orphan_temps };
}

export function runVaultClose(input, options = {}) {
  const req = ['title', 'target_rules', 'summary', 'diff_or_note', 'verification', 'revisit_trigger'];
  const v = validateInput(input, req, (i) => [...(!isStr(i.decision) || !DECISIONS[i.decision.trim()] ? ['decision must be adopted | rejected | deferred'] : []), ...(!Array.isArray(i.card_ids) || !i.card_ids.length || !i.card_ids.every(isStr) ? ['card_ids must be a non-empty string array'] : [])]);
  if (v.err) return v.err;
  const cfg = resolveVaultConfig(options), evoDir = cfg.vault_root ? path.join(cfg.vault_root, DIRS.evolution) : null;
  if ((cfg.state !== 'valid' && cfg.state !== 'override') || !isDirWritable(cfg.vault_root, evoDir)) return { exitCode: 1, status: 'vault_unavailable', error_code: 'VAULT_UNAVAILABLE', pointer_state: cfg.state, reason: cfg.reason || 'vault_not_writable' };
  const decision = input.decision.trim(), sortedIds = [...new Set(input.card_ids.map((s) => s.trim()))].sort(), decision_key = `${decision}|${sortedIds.join(',')}`;
  const closeFields = Object.fromEntries(req.map((k) => [k, input[k].trim()]));
  const content_hash = 'sha256:' + sha256(JSON.stringify([decision, ...sortedIds, ...req.map((k) => closeFields[k])].map(norm))).slice(0, 24);
  const pending = scanFolder(cfg.vault_root, DIRS.pending, 'card'), archived = scanFolder(cfg.vault_root, DIRS.archived, 'card'), evolutions = scanFolder(cfg.vault_root, DIRS.evolution, 'evolution');
  const pendingById = new Map(pending.items.map((c) => [c.card_id, c])), archivedById = new Map(archived.items.map((c) => [c.card_id, c]));
  const missingBefore = sortedIds.filter((cid) => !pendingById.has(cid) && !archivedById.has(cid));
  if (missingBefore.length) return { exitCode: 1, status: 'missing_cards', error_code: 'MISSING_CARDS', decision, decision_key, missing_cards: missingBefore };
  const existing = evolutions.items.find((re) => re.decision_key === decision_key);
  if (existing && existing.content_hash && existing.content_hash !== content_hash) {
    return { exitCode: 1, status: 'decision_key_conflict', error_code: 'DECISION_KEY_CONFLICT', existing_evolution_id: existing.evolution_id, existing_evolution_path: existing.path, decision, decision_key };
  }
  let evolution_id = existing?.evolution_id, evolution_path = existing?.path, reused_existing = Boolean(existing);
  if (!existing) {
    const usedIds = new Set([...evolutions.items.map((re) => re.evolution_id), ...[...evolutions.allFiles].map((f) => f.match(/^(RE-\d{8}-[0-9a-f]{6})/)?.[1]).filter(Boolean)]);
    const wr = allocAndWrite(evoDir, 'RE', v.record_date.replace(/-/g, ''), usedIds, evolutions.allFiles, '', (id) => renderTemplate('evolution', { ...closeFields, evolution_id: id, decision_key, content_hash, decision, card_ids: sortedIds, record_date: v.record_date }), (m, id) => m['格式'] === '规则演进/1' && m['编号'] === id && m['决策幂等键'] === decision_key && m['完整性指纹'] === content_hash && m['处置结果代码'] === decision && Array.isArray(m['归结卡片']) && m['归结卡片'].join(',') === sortedIds.join(','));
    if (!wr.ok) return { exitCode: 1, status: 'write_failed', error_code: wr.error };
    evolution_id = wr.id; evolution_path = wr.path;
  }
  const moved_cards = [], already_archived = [], missing_cards = [], move_conflicts = [], untouched_cards = [];
  if (decision === 'deferred') { for (const cid of sortedIds) (pendingById.has(cid) ? untouched_cards : archivedById.has(cid) ? already_archived : missing_cards).push(cid); }
  else {
    const archivedDir = path.join(cfg.vault_root, DIRS.archived); fs.mkdirSync(archivedDir, { recursive: true });
    for (const cid of sortedIds) {
      const card = pendingById.get(cid);
      if (!card) { (archivedById.has(cid) ? already_archived : missing_cards).push(cid); continue; }
      const dest = path.join(archivedDir, card.file);
      if (pathExists(dest)) move_conflicts.push({ card_id: cid, from: card.path, to: dest, reason: 'destination_exists' });
      else { fs.renameSync(card.path, dest); moved_cards.push({ card_id: cid, from: card.path, to: dest }); }
    }
  }
  const hasConflict = move_conflicts.length > 0;
  return { exitCode: hasConflict ? 1 : 0, status: hasConflict ? 'move_conflict' : (reused_existing ? 'reused_and_closed' : 'closed'), ...(hasConflict ? { error_code: 'MOVE_CONFLICT' } : {}), evolution_id, evolution_path, decision, decision_key, reused_existing, moved_cards, already_archived, untouched_cards, missing_cards, move_conflicts };
}

function runCli(argv) {
  const pos = [], flags = {};
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (['--bind', '--force-bind', '--dry-run', '--json', '-h', '--help', '-v', '--version'].includes(a)) flags[a.replace(/^-+/, '')] = true;
      else if (a === '--vault' || a === '--input') { if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`); flags[a.slice(2)] = argv[++i]; }
      else if (a.startsWith('--vault=') || a.startsWith('--input=')) { const j = a.indexOf('='); flags[a.slice(2, j)] = a.slice(j + 1); }
      else pos.push(a);
    }
  } catch (err) { process.stderr.write(`${err.message}\n`); process.exitCode = 1; return; }
  const [cmd, ...rest] = pos;
  if (flags.version || flags.v) return void process.stdout.write(`${VAULT_TOOL_VERSION}\n`);
  if (!cmd || flags.help || flags.h) { process.stdout.write('Usage: vault-tool.mjs <template|init|status|capture|close> [options]\n'); process.exitCode = (flags.help || flags.h) ? 0 : 1; return; }
  if (cmd === 'template') { try { const md = renderTemplate(rest[0]); process.stdout.write(flags.json ? `${JSON.stringify({ kind: rest[0], template: md }, null, 2)}\n` : md); } catch (err) { process.stderr.write(`${err.message}\n`); process.exitCode = 1; } return; }
  const readJson = (src) => { if (!isStr(src)) throw new Error('Missing --input <jsonFileOrDash>'); return JSON.parse(src === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(src, 'utf8')); };
  let res;
  try {
    const fn = { init: () => runVaultInit(rest[0], { bind: flags.bind, forceBind: flags['force-bind'] }), status: () => runVaultStatus({ vault: flags.vault }), capture: () => runVaultCapture(readJson(flags.input), { vault: flags.vault, dryRun: flags['dry-run'] }), close: () => runVaultClose(readJson(flags.input), { vault: flags.vault }) }[cmd];
    res = fn ? fn() : { exitCode: 1, status: 'unknown_command', error_code: 'UNKNOWN_COMMAND', command: cmd };
  } catch (err) { res = { exitCode: 1, status: 'input_invalid', error_code: 'INPUT_INVALID', reason: err.message }; }
  if (flags.json) process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
  else { process.stdout.write(`${res.status || res.pointer_state || 'ok'}${res.card_id ? ` ${res.card_id}` : ''}${res.evolution_id ? ` ${res.evolution_id}` : ''}${res.path ? ` ${res.path}` : ''}${res.reason ? ` (${res.reason})` : ''}\n`); if (res.markdown) process.stdout.write(`\n${res.markdown}`); }
  process.exitCode = res.exitCode ?? 0;
}

if (process.argv[1] && (() => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url)); } })()) runCli(process.argv.slice(2));
