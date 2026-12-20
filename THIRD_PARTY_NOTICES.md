# Third-Party Notices

This repository (`waa-neat-freak`) is independently maintained under its `v4.0.0` orthogonal dual-engine architecture. It maintains an explicit upstream synchronization reference to the `neat-freak` skill in `KKKKhazix/khazix-skills` under the MIT License (tracked in [UPGRADE.md](UPGRADE.md) and [UPSTREAM-BASELINE.md](UPSTREAM-BASELINE.md)), while its runtime engines, protection boundaries, verification lifecycle, and rule-vault tooling are designed and implemented independently.

## Upstream Attribution Table

| Project | Repository | Path | Verified Commit SHA | Commit Timestamp (UTC) | Version | License | Copyright |
|---|---|---|---|---|---|---|---|
| `neat-freak` | `https://github.com/KKKKhazix/khazix-skills` | `neat-freak/` | `e9a59f44cf255b2397392a37433be78f524171bd` (repo HEAD `d7d6b2b20e6372e9be012d57897b7113d49b4f96`) | `2026-12-09T21:43:44Z` | `v4.0.0` | MIT | `Copyright (c) 2026 数字生命卡兹克` |

## Architecture & Adaptation Notes (`v4.0.0`)

- **Absorbed & adapted upstream ideas**: Editor-not-logger distillation mindset, evidence ladder with absolute dating, post-task and cold-audit workflows with stale-copy detection, bidirectional stale-name sweeping, 6-dimension rule-health diagnostics, dual-track improvement routing with cross-repo impact radar, and strict separation between documentation alignment and `trash`-only deletion authority.
- **Autonomous `v4.0.0` orthogonal dual-engine design**:
  - **MANUAL-ONLY lock** (`disable-model-invocation: true`, `agents/openai.yaml`, `MANUAL-ONLY.` prefix) and permanent zero-mutation wall covering 9 project rule paths, 4 global rule roots, `~/.codex/skills/`, generated memories, and credential files.
  - **Read-only living-doc engine (`scripts/doc-tool.mjs`)**: zero-dependency Node.js >= 18 ESM core unifying `inventory`, `check`, `snapshot`, and `verify` (5-condition Fail-Closed pre-write gate, post-write 3-view receipt with `Δ lines`, `--retired` sweep, `MISSING_REFERENCED_PATH`, and 25 diagnostic codes).
  - **Rule-evolution vault engine (`scripts/vault-tool.mjs`)**: zero-dependency deterministic tooling unifying `template`, `init`, `capture`, `status`, and `close` with hard redaction, canonical dual-hash idempotency, malformed-card fault tolerance, transparent `暂未入库` fallback, and atomic non-overwriting archival.
  - **Consolidated 13-file layout**: 3 focused guides under `references/`, unified regression suite `tests/neat-freak.test.mjs`, and read-only upstream sync protocol in [UPGRADE.md](UPGRADE.md).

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
