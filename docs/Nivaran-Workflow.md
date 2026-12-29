# Nivaran OS • From C2 to release
29 December 2026 · Additive guide for Sachin and team · Suggested repository path `docs/Nivaran-Workflow.md`

**Next assignment — T08a.** The supplied C2 report records the UI merge at e7ea781 and a documentation update at c8a62e9, with local and remote integration matching then. Use the current reviewed integration tip. Do not reset to these historical commits. C2 records 79 passing unit/contract tests, 4 skipped database tests and 19 passing browser tests. CI, live provider/device checks and sign-offs remain open.

## 1. Ownership and one-time setup

**Only Sachin or the assigned human contributor runs Git operations that change state.** Agents may inspect status, diffs, logs and ancestry, edit scoped files, run tests and suggest commands. They must never run fetch, pull, switch, checkout, branch creation, stage, commit, stash, reset, clean, merge, rebase, push, tag or worktree changes, or operate PRs, CI reruns or deployments. Earlier C2 permissions ended with C2. Keep this boundary in fresh sessions and other tools too.

The existing task register, contracts, quality gates and engineering rules remain authoritative. This guide supplements the launcher in execution-playbook.md §7. No need to replace the post-C2 documents with older copies. Place this file in docs/ on the first feature branch. If desired, manually add this sentence near the top of AGENTS.md and a link in the playbook.

> Humans own every Git mutation and all publication. Agents may inspect Git read-only, implement scoped changes, test and propose commands. Follow docs/Nivaran-Workflow.md for task selection, handoff and finalization.

Use the optional CSV as a working checklist. Compare its required evidence with your current quality-gates.md before first use and whenever that file changes. Keep the official progress history in implementation.md. Do not count empty checklist rows as completed.

## 2. Human workflow in PowerShell

### Start one task

Read the task row and dependency rows in docs/implementation.md. Check the actual merged SHAs and any outstanding prerequisite that affects your task. A merged dependency can support development while verification remains pending where the project permits it. A failed prerequisite affecting correctness must be resolved. Check for an existing owner, worktree or remote feature branch before creating one. Use a separate checkout per concurrent contributor.

Run each line yourself. Stop if any line fails. If status shows edits, preserve and reconcile them before switching. If integration is ahead or diverged, inspect it with its owner before continuing.

~~~powershell
git status --short --branch
git fetch origin
git switch integration
git pull --ff-only origin integration
git rev-list --left-right --count integration...origin/integration
git log -1 --oneline
git branch -a --list '*t08a*'
~~~

Expect 0 0 before starting. If no T08a work exists, run the following and record the base SHA.

~~~powershell
git switch -c feat/t08a-orchestration
git rev-parse HEAD
~~~

For later tasks substitute the agreed branch name. Assign the migration author and next unused timestamp with M2 before parallel schema work. Do not reuse an applied migration or assume a historical filename is reserved.

### Implement, review and fix

Use the prompts in §3. Review the diff and every new file, especially assets omitted from standard diff output. For a P0/P1 issue return the reproduction to the implementer, require a regression test, then repeat review. Check the actual feature yourself. For T08a inspect persisted records and retry behavior. For UI test the rendered route.

### Commit, publish and integrate

Run git status and git diff first. Stage reviewed paths individually with git add -- followed by the file paths you inspected. Include new modules and tests. Exclude .env, .local, private references, credentials, traces with personal data and generated outputs. The commands below assume reviewed files have been staged.

~~~powershell
git status --short --branch
git diff --cached --name-status
git diff --cached --check
git diff --cached
git commit -m "feat(T08a): persist confirmed runs and simulated assignments"
git status --short --branch
git push -u origin feat/t08a-orchestration
~~~

Preferred team path — open a GitHub PR with **base integration**, compare the feature branch. Include evidence, skipped checks, schema impact and reviewer. Verify required checks and review, then merge in GitHub. Do not also merge locally. If CI runs only on integration, rerun checks locally before merging and inspect CI immediately after. Record the PR and merge SHA.

Alternative only where direct integration pushes are allowed — after feature review, synchronize integration, merge locally using git merge --no-ff feat/t08a-orchestration, run all checks below and push integration yourself only if successful. Never override a rejected push. Resolve conflicts with owners and rerun review on changes.

### Close the loop

After a GitHub merge, synchronize locally. Use the merged integration revision for finalization. A squash merge has a different SHA from the feature tip. Verify it by the PR and actual diff.

~~~powershell
git switch integration
git pull --ff-only origin integration
git log -1 --oneline
git status --short --branch
~~~

Run FINALIZE in §3. Check GitHub Actions for the exact merged commit and capture a run URL. Review the ledger diff and commit it yourself per repository policy. For protected integration use a separate docs PR from the merged base. Record the tested code SHA in the ledger, never predict the commit containing the ledger edit. Start the next branch from updated integration. Leave failed attempts and pending checks visible.

## 3. Three reusable agent prompts

Change the ID, owner and branch only. Each agent must independently inspect the current checkout. For work on one of the later subtasks, its row limits broader parent prompts. The agent should fill in the Section 7 launcher from actual evidence rather than asking the lead to copy boilerplate.

### IMPLEMENT • use on the feature branch

~~~text
IMPLEMENT T08a | owner Sachin | branch feat/t08a-orchestration
Git is read-only for you. I handle all Git operations that change state, PRs and deployment. Read AGENTS.md, docs/Nivaran-Workflow.md, the exact task row and ledger in docs/implementation.md, docs/execution-playbook.md §7 and the matching scoped prompt, docs/quality-gates.md and relevant requirements and architecture. For UI inspect the screen index, tokens and permitted references. If an assigned task includes migrations, confirm the reserved timestamp and owner. Respect the authorized paths and contract ownership.
Give a short preflight with actual branch/base, merged prerequisites, open risks, paths and applicable R/N/E/D acceptance IDs. Then implement only this task. Reuse existing modules. Test happy, negative, failure and retry paths with evidence. Do not start later work, change the ledger, invent success, expose secrets or contact real placeholder endpoints. Distinguish tests using mocks, isolated database, actual provider and live browser. If a material blocker affects part of the task, continue other safe work. Return READY_FOR_REVIEW or BLOCKED, exact commands/results, changed and new files, requirement evidence, gaps and proposed human Git commands. Do not run those Git commands.
~~~

### REVIEW • fresh independent session before commit or PR approval

~~~text
REVIEW T08a independently. Git read-only. Do not edit, stage, publish or merge. Read AGENTS.md and docs/Nivaran-Workflow.md. Compare the correct task base against the complete candidate including uncommitted and untracked files. Trace each assigned acceptance ID to tests and inspect the actual code. Reproduce failure paths and check for weakened tests, missing assets, secrets and unintended changes. Run appropriate checks with isolated data. Identify real bugs by severity, file and reproduction. Separate missing external evidence from failing behavior. Give GO or BLOCKED for integration, remaining verification gaps and a proposed exact staging list for me. Do not self-certify release.
~~~

### FINALIZE • after the human integration merge

~~~text
FINALIZE T08a. I have merged it. Git read-only. Verify the actual integrated revision, scope and supplied PR/CI evidence. Rerun applicable checks. Follow the post-integration finalization section of docs/execution-playbook.md. You may edit only docs/implementation.md to append the accurate ledger entry and preserve history. Include tested SHA, actual outcomes, skipped checks, limitations, review evidence and next unblocked tasks. Use REVIEW until mandatory evidence is complete. Give me the ledger diff summary, next task and suggested human commands. No Git mutation or next implementation.
~~~

## 4. Batch D • T08a acceptance supplement

Scope ends at one **durable simulated assignment**. T05a and T06 provide intake and lifecycle. Inspect the existing confirmation transaction, domain service, policy repository, dispatch adapter, contracts, audit and notifications before editing. The previous correlation UUID alone is insufficient.

- Confirm the exact saved draft version. Commit the grievance, durable run and required pending work atomically. A failed transaction leaves no orphan case or run. Retry returns the same persisted identifiers. Same key with changed payload conflicts.
- Add only agreed forward migrations for persistent runs, ordered events and tool execution records. Coordinate with M2. Use safe, bounded worker claims, lease recovery, attempts and idempotent dispatch. Never hold an open transaction across a provider call.
- Recheck authorization, current category flags, policy version, department and jurisdiction before mutations. Protected, low-confidence, stale, conflicting or unknown cases require safe review. A failed dispatch has no success receipt. Keep individual references. No auto-rejection, liability determination, resolution or closure.
- Correlate run, policy decision, audit actor, typed tool outcome, trace and receipt. Preserve redaction. No invented model selection. Show which existing authorized queue reads will support T09a. Do not add broad run-management endpoints, RAG, a new UI, or live department messaging.
- On isolated PostgreSQL prove one run, one grievance and one logical assignment receipt after 20 concurrent retries of one eligible confirmation. Test crash after durable pending work, restart, competing workers, delayed retry and no duplicate receipt or notification. Test rollback, changed policy, invalid scope, protected cases and failed dispatch. Demonstrate no cross-citizen or cross-department data. Capture actual evidence or mark blocked.
- Map partial contributions to R02–04, R09–10, R12, R15–16 and N01–06, N12–13, N17–18 as applicable. T08a alone does not complete all these requirements. Full model-selected tool execution, historical evidence, and end-to-end trace publication have later gates.

## 5. Suggested sequence and verification

| Task | Start when | Proof to collect |
|---|---|---|
| T08a | T05a + T06 integrated | Persistent assignment and retry evidence above |
| T09a | T02u + T08a for live work | Fresh case, same citizen reference, receipt, scoped officer queue, unrelated access denied and matching trace. This completes G3 when accepted. |
| T07 | T03 + T01a, can run in parallel | Actual multilingual top-k IDs, isolated vector tests, sparse/failure fallback and quota before full indexing |
| T08b and T10 | Both require T08a + T07 | Validated tool calls and eligible simulated resolution. Separately test candidate grouping and independent case histories. |
| T09b and T11 | T06 + T08b for T09b. T06 + T10 for T11 | Confirmation, closure, versioned dispute and reopening. Separately test SLA deadlines, risk and escalation deduplication. |
| T09c and T12 | Check separate dependencies in implementation.md | Complete citizen and staff controls, real audit events, redacted signed-out trace |
| T12u then T13 | T12u needs T09c + T12. T13 requires all listed core predecessors. | Real run views and full R/N evidence review including unseen complaints |
| Selected T14/T15 work | T13 passes | E01–E08 only for agreed scope. Include T14b and T15u where applicable. |
| DEPLOY and T16 | Explicit hosting approval and applicable predecessor evidence | Hosted recovery, final clean build, D01–D05 and live 2–5 minute demo |

### Test discipline

Run commands individually and record failures. Passing unit counts do not prove database transactions or provider behavior.

~~~powershell
git diff --check
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
~~~

Check the C2 GitHub Actions jobs for e7ea781 and c8a62e9. Confirm two import tests plus T05a and T06 database tests executed against PostgreSQL 17. A skipped database suite remains pending. Record live Supabase signup and recovery, real Gemini intake, target Chrome mic in en-IN, hi-IN, mr-IN, fluent copy review and named sign-offs separately.

At T13 and T16 use the canonical workload and recovery protocol. In isolation with 10,000 synthetic operational records, 50 virtual users and a five-minute run, measure p95 reads ≤500 ms, accepted confirmations ≤1 s and unexpected failures <1%. Prove restart recovery within two scan intervals and no duplicate actions. Stub provider calls during load and separately document real-provider smoke. Check role boundaries, voice fallback, sensitive-case handling, identity hiding, language quality, keyboard and device behavior. Report observed values and capacity limits. Do not infer scalability from architecture alone.
