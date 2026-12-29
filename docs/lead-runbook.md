# Sachin's implementation command centre — human lead runbook v1.3

## 1.3 · Resume from the reviewed integration branch

| Owner | Start in parallel | Evidence to bring back |
|---|---|---|
| Sachin | Verify current SHA, CI, contract review and Gemini smoke. T08a after T05a and T06 are available. | One confirmed case, policy decision, durable simulated assignment, trace ID and retry safety |
| M2 | Resolve isolated Postgres 17, Supabase migration, staff provisioning and recovery evidence. T07 after T03 and T01a, check quotas before batching. | Four skipped DB checks accounted for, vector dimension and actual retrieved IDs or empty fallback |
| M3 | Review intake delegation, prepare fresh sensitive, stale policy and concurrent retry scenarios. Arrange an independent reviewer of M3's T06 work. | No unauthorized transition, duplicate write or exposed identity |
| M4 | Refresh T02u shell, sign-in and T05 intake with shared components. Check target mic, translations and post-merge browser run. | Mobile and desktop evidence, T09a fixture shell ready for live T08a |

G3 requires T09a live integration after T08a. T08b and T10 both depend on T08a and T07. T09b follows T08b. T11 follows T10 and T06. T09c and T12 can then progress independently when their individual dependencies pass. T12u follows both. T13 gates optional work. Prepare host configuration early and retain DEPLOY approval. The ledger below or in implementation.md owns actual status. A design milestone never upgrades an engineering state.


Start with START-HERE.md in the distribution. The coding-agent task prompts are in execution-playbook.md; task status/dependencies in implementation.md. This is the human operational checklist, not another product spec. Use the dated ledger for observed project progress.

## 0. Stop/go before coding
- Sachin confirmed (2026-12-25) unrestricted AI tool usage and expects a complete website before the hackathon, with possible event add-ons. Start actual product now. Keep evidence of written/announced rules if available; check later changes and source redistribution rules separately. Do not misrepresent unverified features or official integration.
- Confirm team availability, ownership (S/M2/M3/M4), laptop/Node/Git access, actual API/hosting budget and account ownership. Create a team private repo or use existing approved repo. Ensure every member can clone, branch, create PR. No shared personal password.
- Freeze v1.2 specs after review. Apply only Markdown files to existing repository; preserve original sources, code and any task progress. The finalized product name is Nivaran OS. Copy original sources to canonical paths; compare hashes in source-audit.md. Keep source files private unless redistribution permitted. Do not push secrets or prohibited source material.
- Keep a lead-owned record of approved decisions and blocked gates in implementation.md. No unscheduled new technology.

## 1. Platform/setup checklist — recommended, not locked
Choose one service per capability. Accounts now, paid activation only by explicit approval; don't send keys to an agent chat or share a personal account password. Verify current region, terms, quotas, budget, model and provider use through T01. Service names below are preferred candidates, not claims of available capacity.
| Platform | Use | Human action before task | Evidence agent must return |
|---|---|---|---|
| GitHub (github.com) | repo, PRs, Issues, Actions | create/invite to private repo; branch protections if available; each member own authentication | clean clone, pushed baseline only if permitted, CI check |
| Local Node/npm, Git | development | verify Node LTS desired version and npm/Git on all laptops; use lockfile | actual versions; clean npm ci |
| Google AI Studio (aistudio.google.com) | Gemini text/tool + embedding | create/select approved project, create key, check model access/quotas/budget; privately add backend env | one real structured response, actual function call/tool result, embedding vector dimension and quota |
| Supabase (supabase.com/dashboard) | PostgreSQL, Auth, pgvector | create isolated dev project and approved staging/test environment (or separate schemas/local DB for tests); get project URL, public key and private connection/role credentials; verify region and pool | auth roles/JWT verified, vector SQL result, connection/pool/migration/import smoke |
| Langfuse Cloud (cloud.langfuse.com) | traces | create project, get public+secret key and base URL; use synthetic approved trace only | public redacted trace opened in signed-out browser, no raw user data |
| Vercel (vercel.com) | Vite frontend | connect approved GitHub repo, choose Vite build/output after T02, preview config; use only public web env | build URL, nested route reload, auth and API CORS smoke |
| Render (render.com) | persistent Express API + worker | evaluate permitted plan/budget; configure approved region, start commands and server env; test worker if persistent option approved | HTTPS health, restart recovery, scheduled scan, actual latency/limitations |
| Speech | voice intake | test target device/browser, mic permissions and Marathi/Hindi/English; if unsupported evaluate one verified STT provider and obtain consent/budget | actual transcript correction tests, no invented compatibility |
| Coding agents | implementation | each member select available tool; authorize only repo/worktree; enforce AGENTS.md and task scope | diff, tests, handoff, no extra modules |

Hosting is deferred to [DEPLOY](quality-gates.md) and requires lead approval. Check current region, limits, pricing and rollback plan before provisioning. Render Free sleeps on idle. A supervised local worker cannot establish hosted recovery or unattended monitoring. Keep public trace sharing restricted to approved redacted synthetic examples.
Official verification entrypoints: https://vercel.com/docs/frameworks/frontend/vite ; https://render.com/docs/free ; https://langfuse.com/docs/observability/features/url ; https://supabase.com/docs ; https://ai.google.dev/gemini-api/docs . Recheck availability and cost at setup. No purchases authorized.

### Environment inventory (names proposed; T02 owns exact .env.example)
Server only: DATABASE_URL, SUPABASE_URL, auth verification/public key configuration, restricted auth admin credential only when necessary, GEMINI_API_KEY, GEMINI_MODEL, EMBEDDING_MODEL, EMBEDDING_DIMENSIONS, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL, WEB_ORIGIN, PORT, concurrency/timeout limits, worker mode and demo flag. Browser public configuration: VITE_API_BASE_URL, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLIC_KEY (choose actual Supabase public key type). Never expose DB URL, admin/service role key, Gemini key or Langfuse secret via VITE_. Keep dev/test/staging/release separate; do not paste values in docs, PRs, screenshots or prompts. Rotate exposed keys. Agent reads env availability only; do not print values. Set real provider IDs from smoke tests, not guessed model names.

## 2. What to do while agents work
The sequence uses task graph in implementation.md; wave labels do not override dependencies.
| Gate/phase | Agents implement | Sachin/human actions before/during | Exit condition |
|---|---|---|---|
| G0/B00 | Finish short read-only audit of v1.2; no scaffold | preserve B00 prior evidence, repo access, source permission, review specs, assign team; create permitted accounts | B00 output and baseline SHA reviewed |
| G1/T01 | review isolated AI, DB/Auth, speech, policy and trace checks | confirm provider access, quota evidence and open limitations | lead records accepted baseline and assigns T02 |
| T02 | build shared foundation, configs/CI/contracts | verify existing integration branch or create only if absent; confirm feature scope, review contract DTOs/errors/events and naming; give agents commit SHA | baseline CI and clean setup |
| T02u | original brand/name, design system, route/state/control inventory and English/Hindi/Marathi locale architecture | approve screenshots, identity, components, colors/fonts and locale review plan; allocate actual language reviewer | one cohesive approved shell/design system before feature UI |
| G2/T03–T06 | data/import, auth, domain policy | create isolated DB and demo accounts, confirm policy note and source hash, review migration/test outputs and shared contract PR | import/auth/policy integrated |
| G3/T05a/b,T08a,T09a | text + durable assignment + actual queue | inspect actual end-to-end case ID, receipt and trace; record screenshot, verify role restrictions; prep staging URLs | first working vertical slice |
| G4/T05c,T07,T08b,T09b/c,T10–T12,T12u | voice, retrieval, safe resolution, dispute, incidents, SLA, full core admin and real trace view | approve quota-friendly embedding batches, check public trace redaction; test phone microphone, unseen multilingual cases and confirm-then-dispute; review parallel PRs and all core screens | all mandatory workflows working |
| G5/T13–T15u | core verification then differentiation | run requirement matrix + actual route/locale/control audit, content/visual review; review surprise change rehearsal; select high-value enhancements, not at expense of baseline | core quality gate + verified selected enhancements |
| G6/T16 | deploy and harden, tests, docs | verify hosted link, worker, env, auth, public trace incognito; full release screenshot/control/locale audit, demo rehearsal, video and checklist; confirm final GitHub visibility | tested pre-event candidate + judge evidence |

## 3. Four-person collaboration (confirm before start)
| Engineer | Primary accountable work | Backup | Tool choice |
|---|---|---|---|
| Sachin | integration, shared contracts, AI intake/orchestrator/tools, observability, release | M2 | Codex/Claude Code/other available |
| M2 | DB/migrations/import, auth, historical RAG, later isolated SLA module, deployment support | S | any approved coding agent |
| M3 | deterministic policy, lifecycle, dispatch, reviews, incidents, safety tests | S | any approved agent; TypeScript via repository interfaces, no independent Java backend |
| M4 | design system, responsive citizen/officer/admin UI, localization/voice and browser tests | S | any approved coding agent |

No one owns an entire competing full app; no one independently changes architecture/route names. Lead owns shared packages/contracts and root config/lockfile; M2 alone writes migrations; M3 owns grievance/policy/incident domain (T11 SLA transferred to M2); M4 owns web. Use the exact file boundaries finalized T02. If teammate unavailable, backup takes the existing branch/worktree/handoff, never restarts the feature. For the same laptop, separate clones/worktrees; configure individual commit identity and authenticate individually; no sharing a token/password.

### Completion, review and integration protocol
1. Lead assigns the task ID, dependencies, base SHA, exact paths, owner and acceptance IDs. Open a task branch from the latest verified integration commit. Use one coding agent per worktree.
2. Paste the reusable launcher and matching task prompt from docs/execution-playbook.md. The agent reads the docs and code first, gives a preflight and implements only the assigned task.
3. The agent returns the mandatory completion report. Human review checks the status, diff, acceptance evidence, security implications, test results, blockers, pending checks and next-task guidance. Ask a separate agent or human for read-only review when the task affects policy, auth, data, contracts or tool mutations.
4. Keep the agent at IMPLEMENTED or READY_FOR_REVIEW until the review is complete. The agent does not commit, push, merge, delete branches or edit docs/implementation.md unless explicit authorization is given.
5. For independent development, use the reviewed local Git merge commands in docs/execution-playbook.md when repository rules permit it. For collaborative development, significant shared-contract or migration changes, safety review and production releases, push the branch and use a GitHub pull request. PR creation is not mandatory for an independent task.
6. Merge one task at a time. Use git merge --no-ff --no-edit for a direct local merge unless a custom merge message is required. Rerun the project-specific post-merge checks from docs/execution-playbook.md. Mark the task INTEGRATED in the handoff only after the merge.
7. Instruct the agent to “Finalize” the merged task by ID. It verifies the integration revision and updates docs/implementation.md directly. Keep REVIEW while any required check, independent review or external evidence is open. Use VERIFIED only when every mandatory check passes and required approvals are recorded. Document each deferred or blocked check.
8. Commit and push the progress update on integration. Promote only a demonstrable checkpoint to main. If a merge breaks, make a reviewed minimal repair or revert. Never force-push, reset destructively or make silent scope changes.
9. If agent usage reaches a limit, pass the current completion report and exact handoff commands to the next agent. Continue only unfinished acceptance criteria. Do not automatically start the next task.

### Copy-paste lead handoff

The full command sequence is maintained in docs/execution-playbook.md. Use it in this order after a task is READY_FOR_REVIEW.

~~~powershell
# Review the task worktree
git status --short --branch
git rev-parse HEAD
git diff --check
git diff --stat
git diff --name-only
git diff

# Stage only the reviewed, allowed paths
git add -- <exact-allowed-paths>
git diff --cached --check
git diff --cached --stat
git diff --cached

# Commit and push the task branch
git commit -m "<task-specific commit message>"
git push -u origin <task-branch>

# Direct local integration when approved
git fetch origin
git switch integration
git pull --ff-only origin integration
git merge --no-ff --no-edit <task-branch>

# Post-merge verification for this npm workspace
git pull --ff-only origin integration
npm.cmd ci
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
~~~

For a GitHub pull request, push the task branch, open it against integration, complete the required review and checks, and merge through GitHub. This repository currently has no gh executable, so PR creation uses the GitHub web interface. Do not merge until the same acceptance and safety review is complete.

Review the agent’s actual docs/implementation.md diff and supporting evidence after finalization. Keep the existing ledger states. The historical T02 example is:

~~~markdown
| 2026-12-27 | T02 | REVIEW | S | 976b1ee | Foundation merged into integration. Local evidence includes clean npm ci, lint, typecheck, 27 automated tests, build and 6 browser checks. The finalizing agent must record post-merge results, independent review and remaining provider, quota and deployment limitations before changing the state to VERIFIED. Next: T02u and T03. |
~~~

The lead reviews, commits and pushes the progress update.

~~~powershell
git diff -- docs/implementation.md
git add -- docs/implementation.md
git diff --cached --check
git diff --cached -- docs/implementation.md
git commit -m "docs: record <task-id> integration verification"
git push origin integration
~~~

Delete completed branches only after confirming the branch is merged and no reviewer needs it for rollback or audit.

~~~powershell
git branch --merged integration
git push origin --delete <task-branch>
git branch --delete <task-branch>
~~~

Do not run the deletion commands for unmerged or recovery-only branches.

## 4. Pre-event completion and 36-hour finale readiness
The new objective is a complete working website BEFORE the competition, not bootstrapping during the event. Confirm actual available hours with team; the plan below is relative and gate-based (not a promise). Parallelize only after contract/design gates, with daily merge checkpoints.
| Pre-event milestone | Main work | Exit |
|---|---|---|
| P0 | Apply v1.2, finish B00, account/provider feasibility T01 | approved dependency decisions |
| P1 | T02/T02u foundation and visual/localization approval; data/auth/policy in parallel after T02 | passing foundation/design/data/auth |
| P2 | first real vertical slice, then voice/RAG/tool resolution/feedback/incidents/SLA/core admin and traces | G3 then G4 |
| P3 | T13 quality gates: complete official scope + full UI/locale/content/security/interaction review | verified T1 |
| P4 | approved T2 differentiators, T16 final regression, staging deployment, release evidence, demo and handoff | pre-event release SHA/URL + complete tested candidate |

If there is insufficient time, finish all T1 and core quality first, implement highest-impact T2 as feasible, report unimplemented features honestly. Do not defer mandatory admin/trace UI, localization or basic polish. Reserve pre-event time for release review; freeze stable baseline via tag/checkpoint only after evidence.

During the 36-hour event (adjust exact clock to organizer schedule):
| Elapsed | Objective |
|---|---|
| 0–3h | verify pre-built release/credentials and fresh judging input; read actual add-ons, classify scope, map to IDs/module owners, approve minimal contracts |
| 3–14h | parallel scoped add-on implementation; integrate early, test real paths; preserve stable baseline |
| 14–21h | complete add-ons and test end-to-end in isolated/staging environments; fix safety/deployment blockers |
| 21–26h | full regression, unseen languages, security/data/worker/trace checks, responsive/locale/control/content review |
| 26–30h | polish only approved verified features, judge rehearsal, technical evidence and failure fallback |
| 30–34h | freeze release, deploy verified SHA, verify public trace, README, video and submission checklist |
| 34–36h | contingency, final submission verification; no risky new features |

If no add-ons, invest available time in failure handling, measured reliability, user tests, mock judging and refinement. Rotate rest. Keep previous known-good release accessible; use scoped task/change prompt and regression before enabling any new feature. Never invent requirements, performance or results. Organizer's actual additional requirements override our optional feature priority (not privacy/safety constraints).
## 5. Win-oriented story and final submission
Core narrative: "One conversation turns a messy citizen grievance into a trackable, policy-governed action; officers see evidence, duplicates and early delays; citizens retain control." Not just a chatbot or dashboard.
- Routine: fresh Marathi/Hindi/English complaint, real voice/text, versioned citizen confirmation, retrieved precedent IDs, dynamic policy gate, model-selected tool, mock completion receipt, persisted RESOLVED, explicit resolution confirmation can subsequently close it; demonstrate later dispute reopening.
- Sensitive: a new synthetic complaint, sensitive/identity-hiding gate, human review, no automated closure; show redacted explanation.
- Duplicate/SLA: two separate references grouped by authorized officer after evidence, or pre-deadline escalation with historical factors; show independent status and mock escalation receipt. If time show both.
- Demonstrate one dispute reopening, actual trace and mock backend state. No fake data or private model reasoning. Use synthetic test accounts; no personally identifying data in public links.
- 2–5 minute demo video: problem/solution 20s; routine voice-to-tool 70s; sensitive gate 40s; duplicate/SLA 50s; trace, dispute and impact 40s. Adjust to fit actual organizer range.
- Check clean repo and README/architecture/API, actual deployed interface, public redacted Langfuse link opened signed-out, video access and official portal submission requirements. Confirm exact current rules before final submit. Keep a local demo with same real provider and seeded synthetic data as fallback; label any recorded fallback honestly.




Implement task T08a for Nivaran OS.

Owner: Sachin
Branch: feat/t08a-orchestration

Follow the canonical repository documentation.

Read:

- AGENTS.md
- docs/Nivaran-Workflow.md
- docs/implementation.md
- docs/execution-playbook.md
- docs/quality-gates.md
- Relevant requirements.md sections
- Relevant architecture.md sections

Locate and execute the exact T08a implementation
prompt from execution-playbook.md.

Follow the additional T08a acceptance instructions
in Nivaran-Workflow.md.

Inspect the actual merged dependencies,
existing contracts, modules and migrations.

Respect existing architecture, task boundaries,
security rules and non-functional requirements.

Before creating a migration, inspect existing
migration filenames and confirm the assigned
migration ownership.

Give a concise preflight and then proceed with
actual implementation.

Implement the assigned scope completely,
including applicable tests, failure recovery,
authorization, idempotency, persistence,
audit events and trace instrumentation.

Do not expand into T08b, T07 or T09a.

Do not implement unrelated frontend changes.

Run all applicable verification commands.

Report exact evidence for each relevant
functional and non-functional acceptance criterion.

Distinguish mocked, local, database, CI and
live-provider verification.

Git is read-only for you.
I will perform all Git operations.

Do not commit, push, merge, create branches
or modify docs/implementation.md.

Return the mandatory completion report with:

- Implementation summary
- Changed files
- Requirements addressed
- Verification results
- Remaining limitations
- Recommended human Git commands
- READY_FOR_REVIEW or BLOCKED decision

Stop at the assigned task boundary.










Independently review task T08a.

Read AGENTS.md, docs/Nivaran-Workflow.md,
docs/implementation.md, docs/quality-gates.md,
docs/execution-playbook.md and relevant
requirements and architecture sections.

Inspect the complete implementation diff,
including untracked files and migrations.

Verify:

- Assigned functional requirements
- Applicable non-functional requirements
- Authorization and privacy
- Database correctness
- Transaction boundaries
- Failure handling
- Idempotency
- Scalability considerations
- Test coverage
- Regression risks
- Compliance with existing contracts

Run relevant verification tests independently.

Identify defects with severity, exact file,
reproduction and acceptance criteria.

Do not edit implementation files.

Do not perform Git modifications.

Return:

- GO or NO-GO for integration
- Confirmed defects
- Missing acceptance evidence
- Recommended corrections
- Exact proposed staging list
- Suggested commit message

Do not claim full verification without evidence.







Finalize task T08a.

The human contributor has merged the feature
into integration.

Read:

AGENTS.md
docs/Nivaran-Workflow.md
docs/implementation.md
docs/execution-playbook.md
docs/quality-gates.md

Follow the post-integration finalization protocol.

Verify the actual integrated revision,
implemented scope, merge evidence and applicable
test results.

Run applicable post-merge verification.

I authorize updating docs/implementation.md
for this task only.

Preserve all historical ledger entries.

Record:

- Task ID
- Owner
- Actual integrated commit
- Implementation summary
- Functional acceptance evidence
- Non-functional acceptance evidence
- Test results
- Skipped or blocked checks
- Remaining limitations
- Next eligible tasks
- Dependency status

Do not mark VERIFIED unless all mandatory
verification requirements are satisfied.

Provide the recommended next branch name,
owner, requirements and exact human Git commands.

Do not perform Git modifications.
Do not start another task.