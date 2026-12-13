# RoleSignal

RoleSignal evaluates a job description against a citation-backed candidate evidence corpus. It distinguishes what is **supported**, **adjacent**, **missing**, or **unknown**, cites every positive conclusion, and refuses to turn a gap into a resume claim.

This repository is a public applied-AI engineering case study by Thomas Falcon. It combines a Next.js/TypeScript interface with a typed Python/FastAPI service, hybrid retrieval, structured contracts, automated evaluation, failure-aware UI, and provider adapters.

[Open the live demo](https://rolesignal-ten.vercel.app) · [Inspect the public project board](https://github.com/users/tjfalcon/projects/2)

## Local job sessions

Run `ROLESIGNAL_LOCAL_DRAFTS=1 npm run dev` with the default localhost API. Analyze a job,
enter a job-only note, and confirm it as reusable only after checking the wording. **Rerun
with draft** uses a copy of the evidence. The normal Analyze button uses the active
profile. Under Discuss this job, choose Add missing experience to review a project claim.
Accepting reruns the same job with a draft. Only the separate local default action changes
future analyses for this browser session. Draft analysis uses local retrieval. Disable AI review and avoid discussions to
keep evidence off external AI services. Review imported job text before analyzing. TXT is read in the browser. Local PDF and
DOCX extraction requires updated Python dependencies and the loopback API. Original bytes
are discarded after processing. Limits are 2 MB, 30 PDF pages and 30,000 extracted characters.
Scanned files need OCR before import.

The development UI retains up to ten prior runs and a shared draft of up to 100 facts in
browser storage with the existing eight-hour idle expiry. Select a run to recover its posting,
evidence snapshot, notes and discussions. A changed evidence fingerprint requires a fresh
analysis before discussion. The hosted demo has no local draft controls.

### Review a résumé locally

Install current requirements with `.venv/bin/python -m pip install -e '.[dev]'` and start
`ROLESIGNAL_LOCAL_DRAFTS=1 npm run dev`. Open **Upload or paste a résumé**. Review each
source excerpt, resolve numeric conflicts, then save selected rows. Roles and projects
are context. Only reviewed contributions affect **Analyze with draft**. A bare skill list
is excluded. Review the citations before choosing the local default. Up to ten reviewed
snapshots are retained in browser session storage. This storage is not encrypted. Use
a private device. Re-enabling AI sends selected evidence to the configured provider.

### Technology Experience

In the local workspace, paste columns A–E from the technology-experience tab, including
the headers, or import its CSV/TSV export. Row numbers assume the header is row 1.
Select individual skills and verify a specific project and source note. Blank level and
year fields remain unknown. Reported years retain qualifiers and do not independently
establish duration. Saving replaces previous draft entries by sheet row. Recheck row
order if the source has been sorted. Rerun against the draft before activating it.

## What works now

- Paste a job description and analyze a preloaded sanitized Thomas profile.
- Detect company, position, qualification, authorization, benefit, legal, and other source sections.
- Extract requirements with section provenance, information type, importance, and normalized skills.
- Exclude company marketing, ordinary benefits, EEO language, and privacy boilerplate from fit scoring.
- Route education, language, work authorization, schedule, compensation, and location constraints
  to explicit human confirmation instead of résumé-similarity matching.
- Retrieve candidate evidence through a configurable backend: PostgreSQL full-text search plus
  pgvector in local and hosted environments, or deterministic fixture retrieval when no database
  is configured.
- Create immutable sanitized résumé versions, review evidence, and atomically activate the version
  used for future comparisons through a token-protected administrator workspace.
- Render exact claim and source-locator citations for supported or adjacent assessments.
- Treat compensation and location as human-confirmation items.
- Return missing requirements without fabricated evidence.
- Report latency, estimated model cost, and evidence coverage.
- Validate API requests and responses with Pydantic.
- Run a 30-case retrieval set and grounding tests in CI.

The web interface offers **grounded AI review**, with Luna selected by default and Terra as the only alternative. Select **Analyze with AI**, then use **Discuss this item** on any requirement to clarify evidence, revise an assessment, or exclude a heading with a visible reason. The API remains deterministic unless `use_ai` is requested; missing or failed model access is explicitly labeled as a rules-based fallback. Local hashed vectors are not production embeddings. See [live AI review, limits, and browser sessions](docs/LIVE_ANALYSIS.md).

## Original retrieval baseline

| Check | Recorded baseline result |
|---|---:|
| Golden retrieval cases | 30 |
| Recall@5 | 100% (30/30) |
| Automated tests | 32 passing with PostgreSQL enabled |
| Python coverage | 91% with PostgreSQL integration tests |
| Positive citation IDs | Resolve to returned evidence; semantic support still needs evaluation |
| Hosted model calls in original rules baseline | 0 |

This small, deliberately clear fixture set is a baseline—not a general-quality claim. PostgreSQL
full-text search and pgvector retrieval are implemented and integration-tested. The remaining
Week 2 work expands the evaluation set with hard negatives, conflicting evidence, irrelevant
retrieval, and paraphrase stress cases.

The active [core signal track](https://github.com/tjfalcon/rolesignal/issues/41) starts with a
[draft fit rubric](docs/FIT_RUBRIC.md) and a [whole-job baseline report](evals/CORE_FIT_BASELINE.md).
Its 13 authored synthetic jobs cover proposed strong, plausible, stretch, poor, incomplete,
conflicting, and hard-negative cases. Individual review records distinguish Thomas-reviewed
judgments from draft proposals. The API returns a whole-job decision, source-linked reasons, the main gap
and unresolved constraints. The rules use the duties and required qualifications separately
from preferences. Career dealbreakers and attendance choices apply only to the current job.
The signal is uncalibrated and does not predict interview or hiring outcomes.

## Architecture

See the canonical [executive overview and engineering HLD](docs/ARCHITECTURE.md) for both the
implemented demo and the remaining core release work.

The **Architecture** tab renders those same diagrams, explains the AI harness and verification
boundaries, and shows a GitHub-backed roadmap. Current-system diagrams update at build time;
roadmap titles, issue status and core order refresh through a one-hour, demand-driven server cache.
The visible tab checks at most hourly and labels stale/fallback snapshots. Planned and partially
implemented scope have distinct styles; GitHub closure alone is not evidence that a feature shipped.

The header offers **Auto**, **Light**, and **Dark** themes, including diagram colors. Auto follows
the system appearance; an explicit choice is saved in this browser until Auto is selected again.

Next.js client components call FastAPI directly. The rules baseline uses hybrid retrieval; an
explicitly requested AI review instead reviews the full selected public evidence snapshot and
returns source-checked proposals. Item discussions revise the browser result without updating
the cached server result or global profile. PostgreSQL persists candidate profiles, immutable
résumé versions and evidence; the API caches at most 50 initial analyses per process. The browser
also retains job/result/discussion data in expiring localStorage. The hosted demo rejects the local document endpoint.
See [section-aware ingestion](docs/SECTION_INGESTION.md) for the classification and exclusion
policy.

### Deployment modes

| Environment | Retrieval backend | Current behavior |
|---|---|---|
| Local with `DATABASE_URL` | PostgreSQL FTS + pgvector + RRF | Active and integration-tested |
| Local without `DATABASE_URL` | Repository fixtures + local hashed vectors | Deterministic fallback |
| Vercel production | Neon PostgreSQL FTS + pgvector + RRF | Active; migrations run before deployment |
| Vercel previews | Shared Neon `preview` branch | Active; migration runs before preview build |

Hosted branch settings above are previously recorded deployment configuration; they were not
rechecked during the 2026-11-30 architecture refresh.

The deployed application queries Neon through its pooled runtime URL. Alembic uses the direct
unpooled URL during Vercel builds. If the initial version/corpus load fails, the public demo can
fall back to packaged fixtures for the two known demo profiles. Once PostgreSQL is pinned, a failed
search returns no matches; a legitimate empty or unknown profile never silently receives another
candidate's evidence.

Vercel's Neon integration is connected to Production only, with automatic preview branch creation
disabled. Preview-only secret `DATABASE_URL` and `DATABASE_URL_UNPOOLED` values point to the persistent
Neon `preview` branch; the corresponding Production values continue to point to `main`.

## API contracts

- `POST /v1/analyze` — accepts `job_text` and `candidate_profile_id`; returns detected sections,
  provenance-backed requirements, assessments, evidence, limitations, and metrics.
- `GET /v1/analyses/{analysis_id}` — returns an analysis still present in the bounded demo cache.
- `GET /v1/health` — reports the real demo mode, storage state, and provider configuration.
- `POST /v1/refine` — discusses one requirement against the public profile and job-local clarifications; never silently changes the global profile.
- Token-protected profile routes create/list résumé versions, add or edit evidence, and activate a
  reviewed draft. Active and archived versions are immutable.
- Interactive OpenAPI docs are available at `/docs` while the API is running.

Core public models live in [`api/models.py`](api/models.py): `CandidateEvidence`, `JobRequirement`, `RequirementAssessment`, and `FitAnalysis`.

## Run locally

Requires Node.js 22.12+ and Python 3.12+.

```bash
npm ci
python3 -m venv .venv
.venv/bin/pip install -e '.[dev]'
docker compose up -d postgres
export DATABASE_URL="postgresql+psycopg://rolesignal:rolesignal-local@localhost:5432/rolesignal"
export PROFILE_ADMIN_TOKEN="choose-a-local-development-secret"
.venv/bin/alembic upgrade head
.venv/bin/python -m scripts.seed_evidence
npm run dev
```

`npm run dev` starts both Next.js and FastAPI. Open the Next.js URL printed in the terminal; it
uses port 3000 when available and typically 3001 when the portfolio is already using 3000. The
API defaults to `http://localhost:8000`; set `NEXT_PUBLIC_API_URL` for another API origin.
Production uses the same-origin `/v1` contract. `vercel.json` sends that complete route tree to the
single FastAPI function at `api/index.py`, while FastAPI continues to evaluate the original request
path. Do not add per-route Python entrypoints beneath `api/`; their filesystem routes can take
precedence and leave nested FastAPI routes unreachable.

## Verify

```bash
.venv/bin/ruff check .
.venv/bin/mypy api evals scripts/evaluate_fit.py
.venv/bin/pytest --cov=api --cov=evals --cov-report=term-missing
.venv/bin/coverage report --include='evals/*' --fail-under=80
npm run typecheck
npm run build
```

CI runs the TypeScript build and Python test/evaluation lanes independently.
Run `.venv/bin/python -m scripts.evaluate_fit` for the offline whole-job report, or add
`--format json` for individual checks and separate strong/poor error lists. This command uses
only pinned repository fixtures, never the configured database or a model provider.

## Privacy and truthfulness

- Public users cannot upload résumés in v1.
- Hosted profile mutations require `PROFILE_ADMIN_TOKEN`; if it is absent, they fail closed.
- The current editor is for sanitized public evidence only, not private documents.
- The demo corpus is sanitized and stored as public evidence.
- Server-side job analysis uses a bounded in-memory cache that resets with the process. The browser saves job drafts, results, discussions, and the administrator token in an eight-hour idle session that survives refresh and tab reopening.
- Requested AI reviews send job text and public candidate evidence to OpenAI; the API key stays server-side. Only Luna and Terra are permitted, with bounded request budgets and visible usage estimates.
- A positive assessment must include an evidence ID that resolves to a returned citation.
- “Adjacent” means transferable evidence, not proof of the complete requirement.
- Compensation, location, authorization, and current preferences are never inferred from technical evidence.

Do not add employer source code, private documents, private résumé data, or claims that cannot be tied to an inspectable source.

## Delivery roadmap

- **Week 1:** end-to-end deterministic RAG-shaped slice, typed API, public evidence profile, responsive result UI, CI baseline.
- **Week 2:** PostgreSQL/pgvector and full-text retrieval shipped; next add real embeddings,
  metadata-aware chunks, 50+ difficult evaluation cases, and a retrieval/grounding report.
- **Week 3:** structured logs, correlation IDs, provider timeouts/retries, rate limits, prompt-injection cases, cached demo analyses, browser tests.
- **Week 4:** deployed case study, architecture/data-flow/threat-model diagrams, accessibility and performance audit, demo video.

## License and data

Source licensing will be finalized before accepting external contributions. The candidate fixtures may be used to run this project but must not be presented as another person's experience.
