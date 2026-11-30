# RoleSignal

RoleSignal evaluates a job description against a citation-backed candidate evidence corpus. It distinguishes what is **supported**, **adjacent**, **missing**, or **unknown**, cites every positive conclusion, and refuses to turn a gap into a resume claim.

This repository is a public applied-AI engineering case study by Thomas Falcon. It combines a Next.js/TypeScript interface with a typed Python/FastAPI service, hybrid retrieval, structured contracts, automated evaluation, failure-aware UI, and provider adapters.

[Open the live demo](https://rolesignal-ten.vercel.app) · [Inspect the public project board](https://github.com/users/tjfalcon/projects/2)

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

| Check | Current result |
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
Its 12 authored synthetic jobs cover proposed strong, plausible, stretch, poor, incomplete,
conflicting, and hard-negative cases. All labels await Thomas's review. The current API has no
overall fit verdict, and the report records that absence explicitly. It also exposes cases where
valid citation IDs accompany unsupported conclusions, including CUDA kernel work cited to
commerce experience and production Python duration inferred from prototypes.

## Architecture

```mermaid
flowchart LR
  Browser[Next.js analysis + profile editor] --> API[FastAPI API]
  API --> Profiles[Active resume version]
  API --> Sections[Section detection + provenance]
  Sections --> Extract[Typed requirement extraction]
  Extract --> Select{DATABASE_URL configured?}
  Select -->|Yes| PG[(Neon or local PostgreSQL)]
  PG --> FTS[Full-text ranking]
  PG --> Vector[pgvector ranking]
  FTS --> Fuse[Reciprocal-rank fusion]
  Vector --> Fuse
  Select -->|No or unavailable| Fixture[Sanitized fixture corpus]
  Fixture --> Local[Local lexical + hashed-vector ranking]
  Local --> Fuse
  Fuse --> Assess[Grounded assessment policy]
  Assess --> Contract[Pydantic FitAnalysis]
  Contract --> Browser
```

Candidate profiles, immutable résumé versions, evidence, source locators, and deterministic test
embeddings are stored in PostgreSQL. Job submissions and completed analyses remain transient: the
API keeps only a bounded in-process analysis cache. There is still no public résumé-upload
endpoint. See [the full runtime and data-flow diagrams](docs/ARCHITECTURE.md).
See [section-aware ingestion](docs/SECTION_INGESTION.md) for the classification and exclusion
policy.

### Deployment modes

| Environment | Retrieval backend | Current behavior |
|---|---|---|
| Local with `DATABASE_URL` | PostgreSQL FTS + pgvector + RRF | Active and integration-tested |
| Local without `DATABASE_URL` | Repository fixtures + local hashed vectors | Deterministic fallback |
| Vercel production | Neon PostgreSQL FTS + pgvector + RRF | Active; migrations run before deployment |
| Vercel previews | Shared Neon `preview` branch | Active; migration runs before preview build |

The deployed application queries Neon through its pooled runtime URL. Alembic uses the direct
unpooled URL during Vercel builds. If a runtime database query fails, the public demo can fall back
to the packaged fixtures for the two known demo profiles; a legitimate empty or unknown profile
never silently receives another candidate's evidence.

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

Requires Node.js 22+ and Python 3.12+.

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
