# Third-Party Notices

This repository (`waa-neat-freak`) is independently maintained under its `v5.1.0` shared-library dual-engine architecture. It maintains an explicit upstream synchronization reference to the `neat-freak` skill in `KKKKhazix/khazix-skills` under the MIT License (tracked in [UPGRADE.md](UPGRADE.md) and [UPSTREAM-BASELINE.md](UPSTREAM-BASELINE.md)), while its runtime engines, shared guards, protection boundaries, verification lifecycle, and rule-vault tooling are designed and implemented independently.

## Upstream Attribution Table

| Project | Repository | Path | Verified Commit SHA | Commit Timestamp (UTC) | Version | License | Copyright |
|---|---|---|---|---|---|---|---|
| `neat-freak` | `https://github.com/KKKKhazix/khazix-skills` | `neat-freak/` | `ccc441b85914c02d72455ab00bbe0e79b755dcb3` (repo HEAD `ccc441b85914c02d72455ab00bbe0e79b755dcb3`) | `2026-12-26T08:48:21Z` | `v4.0.1` | MIT | `Copyright (c) 2026 数字生命卡兹克` |

## Architecture & Adaptation Notes (`v5.1.0`)

- **Absorbed & adapted upstream ideas**: Editor-not-logger distillation mindset, evidence ladder with absolute dating and exit-scope rigor, post-task and cold-audit workflows with stale-copy detection (`*.md(x).(bak|orig)` included) and fixture/manifest pruning, bidirectional stale-name sweeping, 6-dimension rule-health diagnostics, dual-track improvement routing with cross-repo impact radar, and strict separation between documentation alignment and `trash`-only deletion authority.
- **Autonomous `v5.1.0` shared-library dual-engine design**:
  - **MANUAL-ONLY lock** (`disable-model-invocation: true`, `agents/openai.yaml`, `MANUAL-ONLY.` prefix) and permanent zero-mutation wall covering 9 project rule categories (including `AGENTS.local.md`, `.windsurfrules`, `.qoder/`, `.trae/`, `.iflow/`, `.codebuddy/`), 4 global rule roots, `~/.codex/skills/`, generated memories, and credential files (including `secrets.*` and suffixed SSH keys `id_rsa*` / `id_ed25519*` / `id_ecdsa*` / `id_dsa*`).
  - **Shared zero-dependency internal foundation (`scripts/lib/`)**: `scripts/lib/core-guard.mjs` (unified 64-hop symlink/path guards, `isCredentialFilePath`, `scanSensitiveLineRules` dual-mode redaction/leak scanner, `isTestFixtureDirSegments`, `.vault.lock` file locking, `fsync` crash-atomic writes, `--no-optional-locks` Git, strict CLI exit code `64`) and `scripts/lib/role-classifier.mjs` (deterministic 3-layer Fail-Closed classifier with explicit `role:` key and full v3 regression coverage).
  - **Living-doc & gate engine (`scripts/doc-tool.mjs`)**: zero-dependency Node.js >= 18 ESM core unifying `sense` (0-arg auto-routing), `inventory` (with zero-read `*.md(x).(bak|orig)` stale-copy detection, broken `.md` symlink reporting, and fixture/sibling-manifest `vendor/`/`target/` pruning), `check` (30 diagnostic codes including `SENSITIVE_LITERAL_LEAK`, `DUPLICATE_TRUNK`, `UNDATED_TEMPORAL_ASSERTION`, `STALE_PACKAGE_SCRIPT`, `STALE_CLI_FLAG`), `snapshot`, `freeze` (`.scratch/P-*.lock.json` machine lock + hash-free `<= 5`-line Decision Card), and `verify` (`--lock`/`--approve`/`--skip` + legacy `--proposal`, `UNDECLARED_LITERAL_LOSS` anti-loss guard, `UNAUTHORIZED_TARGET_WRITE`, `CHECK_FAILED`, 3-view receipt with `Δ lines`).
  - **Rule-evolution vault engine (`scripts/vault-tool.mjs`)**: zero-dependency deterministic tooling sharing `isCredentialFilePath` from `scripts/lib/core-guard.mjs` and unifying `template`, `init`, `capture`, `status` (3-tier graduation triage `triage_summary`, `--include-card`, and explicit read-only `--audit-rules` covering `<project>/.claude/CLAUDE.md`, `.mdc` rule files, symlink metadata `is_symlink`/`symlink_target`, `coexistence_warnings`, and budget/dead-path checks with 0 writes), and preflight-atomic `close` (`--dry-run`, `CARD_ALREADY_CLOSED`, and full v3 legacy vault read compatibility).
  - **Consolidated 15-file layout & living-doc `doc-vibe-map` tree**: `README.md` (`trunk` + `#baseline`), `UPGRADE.md` (`branch`), `UPSTREAM-BASELINE.md` (`ledger`), 3 focused guides under `references/`, 2 shared modules under `scripts/lib/`, and unified regression suite `tests/neat-freak.test.mjs`.

---

## Verbatim Upstream License Text

### `KKKKhazix/khazix-skills` (MIT License)

```text
MIT License

Copyright (c) 2026 数字生命卡兹克

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
