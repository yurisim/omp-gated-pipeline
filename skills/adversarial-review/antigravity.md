# adversarial-review — Antigravity runtime mapping

Use [SKILL.md](./SKILL.md) for review scoping, preparation, verdict rules, cooldown, and barrier/wave-0 review procedures, and [reviewer.md](./reviewer.md) for the reviewer's instructions. Apply these runtime mappings in Antigravity:

## Tool & path mapping

| OMP (`SKILL.md` / `reviewer.md`) | Antigravity |
| --- | --- |
| `local://<file>` | `<scratch>/<file>` (or `<artifact-dir>/<plan>.md` for plans) |
| `skill://adversarial-review/reviewer.md` | `./reviewer.md` (pass its absolute path to the reviewer) |
| `write agent://<id>` | For swarm workers: `post_message` mentioning `@<worker-name>` (note `post_message` may only appear once a swarm is active); for subagents: `send_message` (`Recipient: <conversationId>`) |
| `ask` | `ask_question` |
| `AGENTS.md` | `AGENTS.md` / `GEMINI.md` (if present) |

For either runtime, pass `SCOPE`, `BASE`, `OUTPUT`, `CHECKS`, `BASELINE_CHECKS`, `PLAN`, `PLAN_DEVIATIONS`, `KNOWN`, and `INTENT`.

## Cross-family review via `swarm`

For every reviewer model choice in this file (including Wave-0 routing and Quota / 429 fallback), **never select `claude-opus-5-5-high`** for review; cap Claude Opus review models at `claude-opus-5-5-medium` (or lower / Sonnet).

Use `swarm` for adversarial review even when the user did not invoke `/swarm` (this skill explicitly authorizes calling `swarm`), so the reviewer can run on a different model family/line than the author:
1. Call `swarm{action: "models", all: true}` and choose a healthy non-zero-quota model from a different family/line than the implementation author (respecting the Opus cap above). If all other model families report `0%` `quota_remaining`, still spawn the reviewer via `swarm` on a distinct healthy model line or tier (e.g. a different Gemini line or `pro` vs `flash`) and record cross-family quota exhaustion in `planDeviations`; fall back to `define_subagent` + `invoke_subagent` only if `swarm` is unavailable, fails, or stalls.
2. Spawn a read-only worker via `swarm{action: "add", name: "reviewer", model: <chosen>, workspace: "inherit"}`. In the brief, give the absolute path to `reviewer.md`; instruct the worker to follow it strictly (no edits, shell commands, or subagents) and report via `post_message` mentioning `@coordinator` before ending its turn. Do not bail out preemptively just because `post_message` or `swarm_wait` is not declared before calling `swarm{action: "add"}` (they may only appear once the swarm starts).
3. Use `swarm{action: "kill"}` on startup failure, on stall, or after handling the verdict:
   - **Unmapped catalog keys**: The catalog can list unavailable backend keys (`unknown model key ...: model not found`). On startup failure, switch to another verified model line with a fresh name (e.g. `reviewer-2`) or use subagent fallback.
   - **Stall fallback**: If the reviewer stays `working` for >3 minutes without a board post, use subagent fallback.
   - **Focused untracked scope**: For greenfield/no-git reviews, scope `artifacts:` to core logic, schemas, UI components, and tests; exclude static docs and generated output.

## Subagent fallback (`define_subagent` + `invoke_subagent`)

If `swarm` is unavailable or fails/stalls, define a read-only reviewer subagent once per conversation via `define_subagent`:
- `Name`: `"adversarial-reviewer"`
- `EnableWriteTools`: `false`
- `SystemPrompt`: instruct the reviewer to read `./reviewer.md` (using its absolute path) first and follow it strictly (treating `ask` as `ask_question` and checking `AGENTS.md`/`GEMINI.md` if present), or embed `reviewer.md` directly.

Pass the shared fields in `Prompt` to `invoke_subagent` (`TypeName: "adversarial-reviewer"`). This fallback separates tiers only, not model families:
- If implementation slices ran on `"flash"`, run the reviewer on `Model: "pro"` (or `"inherit"` if the coordinator is on a larger tier).
- If the coordinator/author ran on `"pro"` (or `"inherit"`), run the reviewer on `Model: "flash"` (or `"pro"` for critical security/architecture reviews where depth matters more than tier separation).
- When both coordinator-written files (coordinator-authored wave-0 files, inline edits, `sonic` text) and `synth`-written files exist, run one reviewer covering the combined scope.

## Wave-0 spec test review routing

Route Wave-0 review from [SKILL.md](./SKILL.md) by who authored each wave-0 file:
- **Cross-family via `swarm` (primary):**
  - **Task-model-authored wave-0 spec test files** (equivalent to OMP `adversarial-reviewer`): spawn a read-only `swarm` reviewer on a healthy model from a different family/line than the task-model wave-0 workers (or on the coordinator's model family/line when distinct from the task-model author's family/line), respecting the Opus cap above.
  - **Coordinator-written wave-0 files** (spec tests, contracts, helpers; equivalent to OMP `adversarial-reviewer-alt`): spawn a read-only `swarm` reviewer on a healthy model from a different family/line than the coordinator, respecting the Opus cap above.
  - **Both groups non-empty:** spawn one `swarm` reviewer per author group in parallel (e.g. `reviewer-wave0-task` and `reviewer-wave0-coord`), each scoped to its own files under `artifacts:` and the same `<scratch>/<topic>-wave0.patch`. If all other model families report `0%` `quota_remaining`, still use `swarm` on a distinct healthy model line or tier and record cross-family quota exhaustion in `planDeviations`.
- **Tier separation via `define_subagent` + `invoke_subagent` (fallback):**
  - **Task-model-authored wave-0 spec test files** (workers ran on `"flash"`): invoke `adversarial-reviewer` with `Model: "pro"` (or `"inherit"` if the coordinator is on a larger tier).
  - **Coordinator-written wave-0 files** (coordinator ran on `"pro"` / `"inherit"`): invoke `adversarial-reviewer` with `Model: "flash"` (or `"pro"` when security/architecture depth outweighs tier separation).
  - **Both groups non-empty:** invoke one tier-separated reviewer per author group (or one combined reviewer when splitting offers no distinct tier separation).
- **Fixes & final stage:** route accepted wave-0 fixes to the file's author (coordinator directly, or via `post_message` mentioning `@<worker-name>` / `send_message` for task-model wave-0 workers), notify affected wave-1 `synth` workers (`Wave-0 fix: <what changed>. Rerun Turn 1.`), and in the final stage pass only files/hunks created or edited after `<scratch>/<topic>-wave0.patch` was saved.

## Quota / 429 fallback

When the reviewer hits `RESOURCE_EXHAUSTED` (429):
1. Call `swarm{action: "models", all: true}` to inspect per-model `quotas` (`quota_remaining`, `quota_resets`).
2. If every model reports `0%` `quota_remaining`, stop and call `ask_question` with the earliest `quota_resets` timestamp.
3. Otherwise, switch or spawn a replacement (using a fresh suffixed name such as `reviewer-2` if the prior worker was killed) on a healthy non-zero-quota model from a different family/line (respecting the Opus cap above), or—if all other model families report `0%` `quota_remaining`—on a distinct healthy model line or tier and record cross-family quota exhaustion in `planDeviations`.
