# Third-Party Notices

This repository (`waa-neat-freak`) is independently maintained under its own `v3.0.0` autonomous dual-mission architecture. Its early knowledge-alignment philosophy took inspiration from the `neat-freak` skill in `KKKKhazix/khazix-skills` under the MIT License, while the runtime engine, protection boundaries, verification lifecycle, and rule-evolution protocol have been completely redesigned and built from scratch.

## Early Inspiration Attribution Table

| Project | Repository | Path | Verified Commit SHA | Commit Timestamp (UTC) | Version | License | Copyright |
|---|---|---|---|---|---|---|---|
| `neat-freak` | `https://github.com/KKKKhazix/khazix-skills` | `neat-freak/` | `e9a59f44cf255b2397392a37433be78f524171bd` (repo HEAD `d7d6b2b20e6372e9be012d57897b7113d49b4f96`) | `2026-12-09T21:43:44Z` | `v4.0.0` | MIT | `Copyright (c) 2026 数字生命卡兹克` |

## Autonomous Architecture Notes (`v3.0.0`)

- **Preserved early inspiration**: Editor-not-logger knowledge distillation, evidence-first verification, stale-name sweeping, and strict separation between documentation alignment and file deletion authority.
- **Autonomous `v3.0.0` redesign**:
  - **MANUAL-ONLY dual-mission skill** (`disable-model-invocation: true` + `agents/openai.yaml` + `MANUAL-ONLY.` prefix) combining Mission A (living documentation & Handoff distillation) and Mission B (explicit rule-evolution card capture and review with permanent hard pause before any rule edit).
  - **Four-tier permission matrix & permanent rule-chain zero-mutation wall**: hard-excludes all 9 project rule paths, 4-client global rule roots, `~/.codex/skills/`, and generated memories via lexical + `realpathSync` matching before file open, with zero-read-body cross-link checks (`stat` only, reporting `ANCHOR_UNVERIFIED_PROTECTED_RULE` for anchored links to protected rules).
  - **Single zero-dependency Node.js (>= 18) read-only engine (`scripts/doc-tool.mjs`)**: unifies `inventory`, `check`, and `snapshot` in one core with `--archive-dir` pruning, decoupled `--max-display` and `--max-scan` (`max_scan + 1` probe), responsibility-first role detection (including negation-governed parenthesis normalization), standalone vs map-tree topology decoupling, and honest 4-state `verdict` (`full_pass`, `partial_pass`, `blocked`, `failed`) backed by `tests/doc-tool.test.mjs`.
  - **Equal-protection dual approval & 3A→3D freshness loop**: binds `target_snapshots`, `handoff_snapshot`, and `evidence_snapshots` across both `.md` proposals and chat confirmations, distinguishes live-fact verification from explicit fixed historical snapshots, enforces 5-condition Fail-Closed gating, two-layer post-write isolation, file-level evidence-only attribution in View 2, and three non-lying completion views.
  - **Single authoritative rule-vault protocol & starter package (`assets/rule-vault-template/`)**: pointer-backed vault with transparent `暂未入库` fallback, atomic write + 4-item integrity verification, dual-fingerprint 4-branch idempotency, conditional read-only `03/` lookup, `latest_terminal_re(root)` tracking, and immutable `RE-followup` archival.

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
