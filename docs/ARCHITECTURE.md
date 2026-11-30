# RoleSignal architecture

RoleSignal turns a pasted job description into a requirement-by-requirement evidence map for a
sanitized candidate profile. A visitor inspects citations, gaps and unknowns, then discusses an
individual requirement to revise or exclude it. An administrator separately reviews profile drafts
and activates evidence for future comparisons.

This HLD reflects the checked-out code inspected on **2026-11-30**. The
[active core signal plan](https://github.com/tjfalcon/rolesignal/issues/41) requires a broader local fit-and-conversation loop;
the public demo implements only part of that release. Solid paths are implemented; the dashed
executive path is planned. Deployment configuration is inspected, not live-verified.

## Executive overview

```mermaid
flowchart TB
  Visitor[Visitor] -->|Paste job or discuss one item| Compare
  Admin[Profile administrator] -->|Review sanitized facts| Profiles
  subgraph App[RoleSignal public evidence demo]
    Profiles[Manage reviewed profiles]
    Compare[Analyze and discuss evidence]
    Result[Evidence map with citations, gaps and unknowns]
    Architecture[Explore architecture and upcoming work]
    Compare --> Result
  end
  Visitor -->|Open Architecture tab| Architecture
  GitHub[GitHub issue backlog] -->|Cached roadmap| Architecture
  Profiles -->|Draft edits and activation| DB[(PostgreSQL)]
  DB -->|Approved public evidence| Compare
  Fixtures[Packaged demo evidence] -->|Without database or initial failure| Compare
  Compare <-->|Requested AI review or discussion| OpenAI[OpenAI]
  Result -.->|Planned local release| Future[Overall fit signal and job conversation<br/>Reviewed correction and draft recheck]
  classDef planned fill:#fff8e7,stroke:#a16207,stroke-width:2px,stroke-dasharray:6 4,color:#713f12
  class Future planned
```

## Engineering HLD

```mermaid
flowchart TB
  subgraph App[RoleSignal application]
    subgraph Browser[Next.js client UI - user browser]
      UI[Analysis and profile components<br/>Architecture tab]
      Session[(localStorage<br/>Eight-hour idle expiry)]
      UI <-->|Save and restore| Session
    end
    subgraph NextRuntime[Next.js runtime]
      Architecture[Build-time HLD diagrams<br/>Cached roadmap feed]
    end
    UI <-->|Architecture view and roadmap JSON| Architecture
    subgraph Python[FastAPI process or Vercel Python function]
      API[FastAPI /v1<br/>Analysis, review and validation<br/>50-result process cache]
      Retrieval[Retrieval backend<br/>Pin public active version]
      Provider[OpenAIProvider<br/>Structured review proposals]
      Profiles[ProfileService<br/>Draft edits and activation]
      Fixtures[(Packaged sanitized JSON<br/>Read-only demo fallback)]
      API <-->|Read corpus and ranked evidence| Retrieval
      API <-->|Sections, evidence and review| Provider
      API -->|Administrator routes| Profiles
      Retrieval -->|No DB or initial load failure| Fixtures
    end
    UI <-->|JSON over /v1 HTTP| API
  end
  Retrieval <-->|Read: FTS, pgvector and rank fusion| DB[(PostgreSQL<br/>Persistent profiles, versions and evidence)]
  Profiles <-->|Read and transactional writes| DB
  Provider <-->|Responses API: structured JSON| OpenAI[OpenAI service]
  Architecture <-->|Read public issues; one-hour cache| GitHub[GitHub API]
```

### Workflow and contracts

1. **Analyze a posting.** [`page.tsx`](../src/app/page.tsx) mounts the client components.
   [`Analyzer`](../src/components/analyzer.tsx) posts `job_text`, `candidate_profile_id`, `use_ai`
   and `model` to `POST /v1/analyze`; the UI uses `demo-thomas`. For an illustrative posting about
   commerce modernization with Next.js, React and TypeScript, the service loads the profile
   snapshot, detects sections, extracts requirements and computes a rules baseline.
   [`main.py`](../api/main.py) routes requests; [`analyzer.py`](../api/analyzer.py) orchestrates;
   [`job_parser.py`](../api/job_parser.py) retains section IDs, headings and item positions.
2. **Select evidence.** [`retrieval_backends.py`](../api/retrieval_backends.py) selects repository
   fixtures without `DATABASE_URL`, otherwise PostgreSQL. It pins the active résumé version and
   reads only its approved public evidence. Rules retrieval fuses full-text and vector ranks;
   fixtures use local lexical/vector ranks. Both use deterministic 192-dimensional hashed vectors
   ([`retrieval.py`](../api/retrieval.py)), not learned embeddings. The example can cite the
   fixture's `cb-platform-lead` claim; that alone cannot prove every compound or duration requirement.
3. **Optionally review meaning.** With `use_ai=true` and a server key,
   [`providers.py`](../api/providers.py) sends detected sections and the **entire selected evidence
   snapshot** to OpenAI, rather than just top retrieval hits. Its validated requirements and
   assessments replace the rules result. [`semantic.py`](../api/semantic.py) checks requirement
   provenance and positive citation IDs/claim quotations. Invalid support becomes unknown per item;
   invalid source content is omitted. A wholly unusable or failed review leaves a labeled rules
   fallback. These checks cannot establish semantic entailment or extraction completeness.
4. **Return an evidence map.** [`models.py`](../api/models.py) defines `FitAnalysis`: sections,
   requirements, assessments, evidence, limitations and usage/latency metrics. States are
   `supported`, `adjacent`, `missing` and `unknown`. Rules positives return evidence IDs/matches;
   AI positives also require exact claim quotes. Detected personal constraints are forced unknown;
   parser misclassification remains a failure mode. Coverage counts supported and adjacent equally
   over non-unknown items; it is not a fit verdict. Input is 80–30,000 characters, with at most
   30 extracted requirements. Shorter blurbs are rejected rather than given an insufficient-information signal.
5. **Discuss one item.** [`ItemDiscussion`](../src/components/item-discussion.tsx) sends the analyzed
   job, requirement, model and recent turns to `POST /v1/refine` (API maximum ten turns). The route
   reloads the **current** active profile, adds user messages as labeled job-local clarification
   evidence, and requests `assess`, `exclude` or `clarify`. Instructions distinguish factual
   experience from questions/hypotheticals; that distinction is model-mediated. The UI replaces
   that assessment or records a reversible exclusion and recomputes visible counts. This neither
   changes global evidence nor rewrites the server's cached result. No original profile-version
   ID is supplied, so discussion can use newer evidence than the initial analysis.
6. **Inspect this architecture and roadmap.** [Workspace tabs](../src/components/workspace-tabs.tsx)
   retain the analysis components while switching views. The server page reads these first two
   Mermaid blocks through [the HLD loader](../src/lib/architecture-source.ts); the
   [Architecture panel](../src/components/architecture-panel.tsx) and local Mermaid renderer load
   on first visit. Thus current-system diagrams change with reviewed documentation and a rebuild.
   The separate [roadmap route](../src/app/api/architecture/roadmap/route.ts) reads the latest
   100 public GitHub issue/PR records plus plan #41, excludes PRs, and derives core order from its
   checklist. [Roadmap normalization](../src/lib/architecture-roadmap.ts) separates GitHub status
   from code-inspected partial implementation and escapes issue titles before diagram rendering.
   New issues and status changes can update the roadmap without rebuilding the HLD.

### State, writes and failures

- **Browser:** [`session.ts`](../src/lib/session.ts) saves job drafts, results, discussions,
  exclusions and the administrator token in `localStorage` with an eight-hour idle expiry.
  Activity renews unexpired records; expired records are deleted when read, not automatically at
  the deadline. Blocked storage leaves React state usable until the page is lost. A successful
  new analysis resets visible exclusions, reviewed items and discussion cost and uses new discussion
  keys; older stored discussions can remain until expiry. “Reset example” changes input only.
  A separate `rolesignal:theme` preference has no idle expiry; Auto removes the override and follows
  the system appearance. The root prepaint script and theme control share its validation policy
  ([theme rules](../src/lib/theme.ts)); diagram palettes update in the browser with the theme.
- **API:** `ANALYSES` is a 50-entry insertion-ordered process cache of initial results. Raw job text
  is processed per request; returned sections also retain posting text in cached/browser results.
  Eviction/restart loses cache entries; another Vercel instance may not have them.
  `GET /v1/analyses/{id}` returns 404 when absent. The UI restores its own copy and resends discussion
  context. There is no durable job or conversation store.
- **Evidence truth:** [`ProfileService`](../api/profile_service.py) handles mutations through
  token-protected routes; [`ProfileManager`](../src/components/profile-manager.tsx) exposes manual
  editing. PostgreSQL owns `candidate_profiles.active_resume_version_id`, `resume_versions` and
  `candidate_evidence` (claim, tags, source/locator, approval, visibility and embedding;
  [`db_models.py`](../api/db_models.py)). Drafts can clone active evidence. Activation requires
  approved public evidence, archives the prior version and moves the pointer transactionally.
  Active/archived versions are immutable. There is no analyze-against-draft API or discussion-to-draft
  promotion. Administration requires PostgreSQL and `X-Profile-Admin-Token`: missing configuration
  returns 503, a bad token 401, and immutable edits/invalid activation 409. This editor is for
  sanitized public facts; the token is not a private multi-user ownership system.
- **Database failure:** an initial version/corpus load exception selects fixtures for the two known
  demo profiles. Empty/unknown profiles do not receive another profile's facts. After PostgreSQL is
  pinned, failed searches return no matches instead of switching sources. `/v1/health` reports
  backend/readiness and key presence; it does not prove model access.
- **AI failure:** API clients default to rules; the UI initially requests Luna, with Terra the only
  alternative. Missing/failed AI access leaves a labeled analysis fallback. Discussion returns
  503 without a key or 502 on review failure, preserving the UI result. The provider uses a
  40-second timeout, no automatic retries and `store=False`. Two concurrent calls and twenty
  starts/minute are **per process**; excess returns 429. A configured-price estimate bounds each
  request to $0.05, not account-wide spend. The API key stays server-side. See
  [provider details](LIVE_ANALYSIS.md).
- **Roadmap metadata:** Next.js caches the public route for one hour using demand-driven ISR;
  the first request after expiry may receive the previous snapshot while regeneration runs.
  Upstream fetches have eight-second timeouts, no additional fetch-cache TTL and no credentials.
  The [browser panel](../src/components/architecture-roadmap.tsx) checks at most hourly while its
  tab and browser are visible, sharing pending requests across remounts. Failures show either a
  timestamped prior browser snapshot or an explicitly dated saved fallback. A feed capped at
  100 records can omit older issues; missing core metadata is labeled unknown. This is metadata
  refresh, not background AI inference or an automatic rewrite of the implemented architecture.

### Runtime and reconstruction

Local `npm run dev` runs Next.js and Uvicorn separately; the browser calls port 8000 unless
`NEXT_PUBLIC_API_URL` overrides it. Production uses same-origin `/v1` rewrites to the single
[`api/index.py`](../api/index.py) FastAPI entrypoint, with a 60-second function limit
([`vercel.json`](../vercel.json)). Next.js delivers the interface; it does not proxy local API
analysis requests or own evidence. Its separate read-only roadmap route serves public GitHub
metadata. FastAPI middleware records request IDs, status and latency.

The configured Vercel build runs Alembic before Next.js using `DATABASE_URL_UNPOOLED`; runtime
uses `DATABASE_URL` ([`migrate_deployment.py`](../scripts/migrate_deployment.py),
[`package.json`](../package.json)). The [recorded deployment setup](POSTGRES_RETRIEVAL.md) uses
Neon `main` for production and a shared `preview` branch; hosted settings were not checked this
run. Shared preview migrations can interfere if schemas conflict.

Reconstruct in this order: typed contracts plus fixture/parser/rules slice; client evidence map;
migrations/seeding and versioned PostgreSQL retrieval/administration; bounded AI review/discussion;
browser persistence. Keeping reviewed facts and writes outside model authority preserves the
evidence boundary, while the deterministic baseline enables quality comparison
([design rationale](DECISIONS.md)). Follow [local setup](../README.md#run-locally),
[retrieval setup](POSTGRES_RETRIEVAL.md) and [section policy](SECTION_INGESTION.md).

The [CI workflow](../.github/workflows/ci.yml) runs independent web, Python/evaluation and
PostgreSQL lanes on pull requests and main pushes. The web lane includes storage and roadmap
tests; the database lane migrates/seeds before exercising retrieval and version activation.
The configured Vercel build is a separate delivery path; repository configuration does not prove
that GitHub CI completion gates deployment. Continuous improvement follows reviewed fit
disagreements into focused cases and bounded changes, then rechecks quality, cost and latency.
The UI supports human review through plain status names, visible unknowns/fallbacks, source
locators, reversible exclusions, keyboard tabs, system-aware light/dark themes and zoom/scroll/source
views for diagrams. Five theme tests cover initial paint, preference persistence, blocked storage,
semantic diagram colors and representative text contrast; manual desktop/mobile checks verified
switching, reload persistence, Auto behavior and diagram retheming.

### Status, next feature and verification

**Implemented:** the evidence demo, optional AI review, per-item discussion, manual versioned
profile editing, expiring browser persistence and the Architecture tab with cached GitHub roadmap.
Hashed vectors and sanitized fixtures are
explicit baseline/demo mechanisms, not production semantic retrieval or a substitute for release requirements.

**Required but incomplete:** the local single-user workspace, overall fit synthesis with a
separate Needs review indicator, whole-job conversation, reviewed correction proposals, rerunning
the same job against a draft and showing what changed. Résumé ingestion follows in the active
plan; there is no upload endpoint. Hosted private access and pipeline workflows are deferred.

**Next:** finish human review of the draft [fit rubric](FIT_RUBRIC.md) and four remaining authored
cases; then establish local job context and draft ownership before fit synthesis and the full
correction loop. The agent entry control and need for job-file upload remain product choices.
Unknown salary/location/authorization must stay separate from fit; confirmed blockers can change
it. See the [ordered release plan](https://github.com/tjfalcon/rolesignal/issues/41).

**Checked this run:** source tracing; Mermaid 12 syntax/render checks and visual inspection of
both diagrams; Ruff and mypy; **136 Python tests passed, five PostgreSQL integration tests skipped**,
with **85% combined API/evaluation statement coverage**; three browser-storage unit tests passed.
Five roadmap unit tests passed with 100% helper line/function coverage and 84% branch coverage.
TypeScript typecheck and the production build passed. Manual browser checks verified four
rendered diagrams, keyboard tab switching, preservation of unsent job text, zoom/reset and no
page overflow at a 390-pixel viewport; this is not an automated end-to-end suite.
Provider tests use mocks. The offline whole-job run used the local review working copy (8/12
reviewed cases; those review edits are separate from this architecture release), **0/12 overall decisions**
and **105/127 requirement checks passing**. Remaining failures include importance, production
depth and constraints. These checks do not establish real-model quality. The older
[saved baseline](../evals/CORE_FIT_BASELINE.md) records 99/127 and remains historical evidence.
Hosted services and browser end-to-end behavior were not checked in that test run.
