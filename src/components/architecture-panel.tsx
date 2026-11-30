"use client";

import type { ReactNode } from "react";
import type { ArchitectureDiagrams } from "@/lib/architecture-source";
import ArchitectureDiagram from "@/components/architecture-diagram";
import ArchitectureRoadmap from "@/components/architecture-roadmap";

const REPOSITORY = "https://github.com/tjfalcon/rolesignal/";
const aiDiagram = `flowchart TB
  Job[Job posting: untrusted text] --> API
  Evidence[Approved public evidence snapshot] --> API
  subgraph Harness[Application harness: deterministic orchestration]
    API[Pydantic request and input validation]
    Rules[Section parser and rules baseline]
    Limits[Model, size, cost and concurrency bounds]
    Check[Source and citation validation]
    Result[Evidence map or item revision]
    API --> Rules
    API -->|AI explicitly requested| Limits
    Rules -->|Fallback for analysis| Result
    Check --> Result
  end
  Limits -->|Sections and whole evidence snapshot| Model[OpenAI structured review]
  Model -->|Untrusted proposal| Check
  classDef boundary fill:#e8edff,stroke:#2f5cff,color:#161915
  class Limits,Check boundary`;

const deliveryDiagram = `flowchart TB
  Change[Small change and reviewed evaluation cases] --> PR[Push or pull request]
  PR --> CI[GitHub Actions: independent verification lanes]
  CI --> Web[TypeScript, storage tests and Next build]
  CI --> Python[Ruff, mypy, pytest and coverage gates]
  CI --> Database[PostgreSQL migrations and integration tests]
  PR --> Vercel[Vercel preview or production build]
  Vercel --> Migration[Alembic: direct database URL]
  Migration --> Build[Next.js build]
  Build --> Serve[Serve UI and FastAPI with pooled database URL]
  Python --> Review[Human review of failures and fit disagreements]
  Review --> Change`;

function Source({ file, children }: { file: string; children?: ReactNode }) {
  const kind = file.split("/").at(-1)?.includes(".") ? "blob" : "tree";
  return <a href={`${REPOSITORY}${kind}/main/${file}`} target="_blank" rel="noreferrer">{children ?? file}<span className="srOnly"> (opens in a new tab)</span></a>;
}

export default function ArchitecturePanel({ diagrams, active }: { diagrams: ArchitectureDiagrams; active: boolean }) {
  return <article className="architecturePanel">
    <header className="architectureIntro">
      <p className="eyebrow">An inspectable engineering case study</p>
      <h1>How RoleSignal <em>works.</em></h1>
      <p>From a pasted job to a cited evidence map. Explore what runs today, where the AI is bounded,
        and how changes are checked before they reach the demo.</p>
      <div className="architectureMeta"><span className="architectureBadge">Current implementation</span>
        <span>Source review · November 30, 2026</span><Source file="docs/ARCHITECTURE.md">Canonical HLD</Source></div>
    </header>

    <nav className="architectureNav" aria-label="Architecture sections">
      <a href="#architecture-overview">Overview</a><a href="#architecture-ai">AI & boundaries</a>
      <a href="#architecture-quality">Testing & readability</a><a href="#architecture-delivery">Delivery</a>
      <a href="#architecture-roadmap">Upcoming</a>
    </nav>

    <section id="architecture-overview" className="architectureSection">
      <div className="architectureSectionHead"><span>01 / System</span><h2>Two views of the same app</h2>
        <p>Solid paths describe implemented behavior. Amber dashed paths describe planned work.</p></div>
      <ArchitectureDiagram title="Executive overview" description="A visitor compares a job with reviewed evidence. Profile editing is separate; an overall fit verdict and correction loop are still planned." code={diagrams.executive} />
      <ArchitectureDiagram title="Engineering boundaries" description="Browser state, the FastAPI process, persistent evidence and the external model have distinct responsibilities and lifetimes." code={diagrams.engineering} />
      <div className="architectureCards threeColumns">
        <div><h3>Browser owns the session</h3><p>Job drafts, results and item discussions restore from localStorage with an eight-hour idle expiry. New analysis resets its visible item revisions.</p><Source file="src/lib/session.ts" /></div>
        <div><h3>PostgreSQL owns reviewed facts</h3><p>Only approved public evidence from the active résumé version enters analysis. Draft edits and explicit activation are separate from discussion.</p><Source file="api/profile_service.py" /></div>
        <div><h3>The API cache is temporary</h3><p>At most 50 initial analyses live in each process. Item discussions revise the browser copy; they do not rewrite that cache or the global profile.</p><Source file="api/main.py" /></div>
      </div>
    </section>

    <section id="architecture-ai" className="architectureSection">
      <div className="architectureSectionHead"><span>02 / AI strategy</span><h2>Models propose. The application checks.</h2>
        <p>The harness is ordinary application code coordinating requests, evidence, model calls and validation. It has no autonomous tool-execution loop.</p></div>
      <ArchitectureDiagram title="AI harness and control boundaries" description="Rules give a deterministic baseline. Requested AI review replaces it with source-checked proposals; model output cannot activate profile facts." code={aiDiagram} />
      <div className="architectureCards">
        <div><h3>Two assessment paths</h3><p>Rules combine lexical retrieval, hashed vectors and rank fusion. AI reviews sections against the whole selected evidence snapshot, including meaningful paraphrases.</p><Source file="api/analyzer.py" /></div>
        <div><h3>Grounding has a measurable limit</h3><p>Positive AI claims need valid evidence IDs and exact claim quotes. Those checks prove provenance, not that the quotation fully supports the interpretation. Unknown constraints stay visible.</p><Source file="api/semantic.py" /></div>
      </div>
      <div className="architectureTableWrap"><table className="architectureTable"><caption>Harness configuration and implemented bounds</caption>
        <thead><tr><th scope="col">Boundary</th><th scope="col">Current behavior</th><th scope="col">Source</th></tr></thead>
        <tbody>
          <tr><th scope="row">Model access</th><td>Server-side OPENAI_API_KEY; analysis requires use_ai. Luna is the UI default, Terra the only alternative. API analysis defaults to rules.</td><td><Source file="api/providers.py" /></td></tr>
          <tr><th scope="row">Request budget</th><td>40-second timeout; no automatic retries; configured-price estimate capped at $0.05/request; bounded input and output. No account-wide spend enforcement.</td><td><Source file="api/providers.py" /></td></tr>
          <tr><th scope="row">Concurrency</th><td>Two concurrent AI operations, twenty starts/minute per process. A busy process returns 429.</td><td><Source file="api/main.py" /></td></tr>
          <tr><th scope="row">Evidence selection</th><td>DATABASE_URL selects PostgreSQL; otherwise packaged fixtures. Each analysis pins an active version; item discussion reloads the current profile.</td><td><Source file="api/retrieval_backends.py" /></td></tr>
          <tr><th scope="row">Failure behavior</th><td>Failed analysis review visibly falls back to rules. Failed item discussion preserves the result. Missing administrator configuration fails closed.</td><td><Source file="api/main.py" /></td></tr>
        </tbody></table></div>
      <p className="architectureNote">Evidence coverage counts supported and adjacent items equally. It is a descriptive counter, not a job-fit verdict or hiring prediction.</p>
    </section>

    <section id="architecture-quality" className="architectureSection">
      <div className="architectureSectionHead"><span>03 / Quality and organization</span><h2>Readable results. Inspectable evidence.</h2>
        <p>Product clarity and test coverage support the review process; neither substitutes for human judgments of fit quality.</p></div>
      <div className="architectureMetrics">
        <div><strong>136</strong><span>Python tests passed</span><small>Offline run · 5 database tests skipped</small></div>
        <div><strong>85%</strong><span>Combined Python statement coverage</span><small>API + evaluator · November 30, 2026</small></div>
        <div><strong>12</strong><span>Authored whole-job cases</span><small>105/127 requirement checks; no overall verdict</small></div>
      </div>
      <p className="architectureNote">The provider tests use mocks. Database-dependent modules have lower offline coverage; these results do not establish live-model quality, hosted readiness or browser end-to-end behavior. Three browser-storage unit tests also passed.</p>
      <div className="architectureCards">
        <div><h3>Tests follow the boundaries</h3><p>API and domain tests cover citations, source extraction, model restrictions, budgets, failures and item discussions. PostgreSQL CI separately migrates, seeds and checks retrieval plus the version lifecycle.</p><Source file="tests" /><br /><Source file=".github/workflows/ci.yml">CI checks and coverage gates</Source></div>
        <div><h3>Measure decision quality separately</h3><p>The 30-case retrieval baseline checks recall. Twelve authored whole-job cases exercise gaps, hard negatives and unknowns. The draft rubric is still under review; zero of twelve cases currently receive an overall fit decision.</p><Source file="evals/fit.py" /><br /><Source file="docs/FIT_RUBRIC.md" /></div>
        <div><h3>People can inspect the claim</h3><p>Status names, source headings, evidence quotes and locators sit beside each requirement. Unknowns have their own count. AI fallback is labeled, exclusions stay visible and can be restored, and discussions explain the changed item.</p><Source file="src/components/analyzer.tsx" /></div>
        <div><h3>Readability shapes the interface</h3><p>Responsive panels, named controls, visible focus states and live result announcements support review. These tabs add keyboard navigation; diagrams offer zoom, scroll and source text.</p><Source file="src/app/globals.css" /><br /><Source file="src/components/workspace-tabs.tsx" /></div>
      </div>
      <div className="architectureTableWrap"><table className="architectureTable"><caption>Where responsibilities live</caption>
        <thead><tr><th scope="col">Area</th><th scope="col">Responsibility</th></tr></thead><tbody>
          <tr><th scope="row"><Source file="src/app">src/app</Source> · <Source file="src/components">components</Source></th><td>Server page composition, accessible client interactions and result presentation.</td></tr>
          <tr><th scope="row"><Source file="src/lib">src/lib</Source></th><td>Browser session rules, skill helpers and canonical HLD loading.</td></tr>
          <tr><th scope="row"><Source file="api">api</Source> · <Source file="migrations">migrations</Source></th><td>Typed contracts, parsing, retrieval, review validation, provider calls and transactional evidence versions.</td></tr>
          <tr><th scope="row"><Source file="tests">tests</Source> · <Source file="evals">evals</Source> · <Source file="scripts">scripts</Source></th><td>Behavior checks, pinned quality cases, offline reporting, seeding and deployment migration.</td></tr>
        </tbody></table></div>
    </section>

    <section id="architecture-delivery" className="architectureSection">
      <div className="architectureSectionHead"><span>04 / Continuous improvement and delivery</span><h2>Make a change. Check its consequences.</h2>
        <p>Evaluation disagreements guide small reviewed changes. CI and Vercel builds are separate configured paths; this view does not assert a verified branch-protection gate.</p></div>
      <ArchitectureDiagram title="Verification and deployment paths" description="GitHub Actions checks web, Python and PostgreSQL lanes. Vercel applies migrations before building. Human review turns observed failures into the next improvement." code={deliveryDiagram} />
      <div className="architectureCards">
        <div><h3>Deployment has a migration gate</h3><p>Preview and production builds use the direct DATABASE_URL_UNPOOLED for Alembic, then build Next.js. Runtime uses a pooled connection. Failed migrations stop that build.</p><Source file="scripts/migrate_deployment.py" /><br /><Source file="package.json" /></div>
        <div><h3>Keep the evidence trail current</h3><p>New failures should become focused fixtures and reviewed judgments. The HLD diagrams on this page are read from the canonical documentation at build time. Refreshing the HLD and rebuilding updates them.</p><a href="https://github.com/tjfalcon/rolesignal/issues/41" target="_blank" rel="noreferrer">Core release plan #41</a><br /><Source file="docs/ARCHITECTURE.md" /></div>
      </div>
      <p className="architectureNote">Recorded setup uses Neon main for production and a shared preview branch. Hosted settings were not rechecked in this source review; shared preview migrations can conflict.</p>
    </section>

    <section id="architecture-roadmap" className="architectureSection architectureUpcoming">
      <div className="architectureSectionHead"><span>05 / Upcoming</span><h2>The next architecture is explicit.</h2>
        <p>Upcoming work is shown separately from implemented behavior. The core fit-signal release precedes private hosting and the job-search pipeline.</p></div>
      <ArchitectureRoadmap active={active} />
      <p className="architectureNote"><a href="https://github.com/tjfalcon/rolesignal/issues/41" target="_blank" rel="noreferrer">Overall project plan and core release track #41</a></p>
    </section>
  </article>;
}
