/** Public GitHub metadata and inspected implementation are deliberately separate. */
export const ROADMAP_REFRESH_SECONDS = 60 * 60;
export const ROADMAP_SNAPSHOT_DATE = "2026-11-30";
export const REPOSITORY_URL = "https://github.com/tjfalcon/rolesignal";

export type RoadmapTrack = "core" | "supporting" | "deferred" | "other";
export type IssueState = "open" | "closed" | "unknown";
export interface RoadmapIssue {
  number: number;
  title: string;
  url: string;
  state: IssueState;
  labels: string[];
  updatedAt: string | null;
  track: RoadmapTrack;
  inProgress: boolean;
  implementation: "partial" | "planned" | "review-required";
  implementationNote: string;
}

export interface RoadmapSnapshot {
  source: "github" | "fallback";
  fetchedAt: string | null;
  snapshotDate: string;
  refreshAfterSeconds: number;
  coreOrder: number[];
  orderSource: "github-plan" | "saved-plan";
  issues: RoadmapIssue[];
  truncated: boolean;
  notice: string | null;
}

const CORE_ORDER = [36, 42, 37, 31, 38, 39, 30, 29, 40, 43];
const DEFERRED_IDS = new Set([22, 23, 24, 25, 26, 27, 28, 32, 33, 34, 35]);
const SUPPORTING_IDS = new Set([2, 3]);
const PARTIAL_NOTES: Record<number, string> = {
  2: "Thirty retrieval cases exist; the proposed expansion to 50+ difficult cases remains open.",
  3: "Request IDs, limits, timeouts and contract tests exist. Broader reliability work remains; browser automation is deferred in the current plan.",
  36: "The draft rubric and 12 authored fit cases exist; human review is still in progress. The API has no overall fit verdict.",
  31: "Per-item AI discussion exists. The whole-job signal agent described by this issue remains planned.",
  43: "Request tokens, latency and cost estimates exist. Broader usage aggregation remains planned.",
};
const SNAPSHOT_TITLES: Record<number, string> = {
  2: "Expand the evaluation set to 50 difficult cases",
  3: "Add reliability, abuse, and browser test coverage",
  22: "Later: hosted private access and preferences",
  23: "Opportunity model and tracker dry-run import",
  24: "Lead inbox and repeat-lead detection",
  25: "Triage decisions and preference fit",
  26: "Sourced activity timeline and message intake",
  27: "Pipeline state, contacts and next-action tasks",
  28: "Searchable work-activity view",
  29: "Technology experience table",
  30: "Reviewable resume upload",
  31: "Grounded job-signal agent",
  32: "Application material handoff and explicit sync state",
  33: "Optional Gmail selected-message intake",
  34: "Parity evaluation and preferred-workflow gate",
  35: "Plan: personal job-search workspace",
  36: "End-to-end fit baseline and rubric",
  37: "Fit synthesis and result UI",
  38: "Conversational profile correction and rerun",
  39: "Job blurb and file input",
  40: "Signal and conversation acceptance gate",
  41: "Plan: core job fit signal and agent",
  42: "Local job context and profile drafts",
  43: "API usage and cost visibility",
  48: "Future: live voice mode for RoleSignal conversations",
  49: "Live voice: discuss the entire selected job",
  50: "Live voice: discuss one requirement or evidence item",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function timestamp(value: unknown): string | null {
  return typeof value === "string" && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString() : null;
}

export function parseCoreOrder(body: unknown): number[] {
  if (typeof body !== "string") return [];
  const numbers = [...body.slice(0, 50_000).matchAll(/^\s*-\s*\[[ xX]\]\s*#(\d+)\b/gm)]
    .map(match => Number(match[1]))
    .filter(number => Number.isSafeInteger(number) && number > 0 && number !== 41);
  return [...new Set(numbers)].slice(0, 30);
}

function normalizeIssue(value: unknown, coreOrder: number[]): RoadmapIssue | null {
  if (!isRecord(value) || "pull_request" in value || !Number.isSafeInteger(value.number)
    || Number(value.number) <= 0 || typeof value.title !== "string") return null;
  const number = Number(value.number);
  const labels = Array.isArray(value.labels) ? value.labels.flatMap(label => {
    const name = typeof label === "string" ? label : isRecord(label) ? label.name : null;
    return typeof name === "string" ? [name.slice(0, 80)] : [];
  }).slice(0, 20) : [];
  const lowerLabels = labels.map(label => label.toLowerCase());
  const track: RoadmapTrack = coreOrder.includes(number) ? "core"
    : DEFERRED_IDS.has(number) || lowerLabels.some(label => /deferred|later/.test(label))
      ? "deferred" : SUPPORTING_IDS.has(number) ? "supporting" : "other";
  const state = value.state === "open" || value.state === "closed" ? value.state : "unknown";
  const partial = PARTIAL_NOTES[number];
  return {
    number,
    title: value.title.replace(/\s+/g, " ").trim().slice(0, 160),
    url: `${REPOSITORY_URL}/issues/${number}`,
    state,
    labels,
    updatedAt: timestamp(value.updated_at),
    track,
    inProgress: state === "open" && lowerLabels.some(label => /^(?:status[ :/-]*)?(?:in[ -]progress|doing|working)$/.test(label)),
    implementation: partial ? "partial" : state === "closed" || track === "other" ? "review-required" : "planned",
    implementationNote: partial ?? (state === "closed"
      ? "GitHub marks this issue closed; the architecture must be checked before declaring its scope implemented."
      : track === "other" ? "Discovered in GitHub. Implementation and delivery order have not been reconciled with the HLD."
        : track === "deferred" ? "Deferred by the current product plan; not part of the first local core release."
          : "Planned scope in the current product track; open status alone does not mean work has started."),
  };
}

export function buildRoadmapSnapshot(
  rawIssues: unknown,
  rawPlan: unknown,
  fetchedAt: string,
  truncated = false,
): RoadmapSnapshot {
  if (!Array.isArray(rawIssues) || !isRecord(rawPlan) || rawPlan.number !== 41
    || typeof rawPlan.body !== "string") throw new Error("Invalid GitHub roadmap response");
  const parsedOrder = parseCoreOrder(rawPlan.body);
  const coreOrder = parsedOrder.length ? parsedOrder : CORE_ORDER;
  const byNumber = new Map<number, RoadmapIssue>();
  for (const raw of [...rawIssues.slice(0, 100), rawPlan]) {
    const issue = normalizeIssue(raw, coreOrder);
    if (issue) byNumber.set(issue.number, issue);
  }
  for (const number of coreOrder) {
    if (!byNumber.has(number)) {
      const issue = normalizeIssue({ number, title: SNAPSHOT_TITLES[number] ?? `Issue #${number}`, state: "unknown" }, coreOrder)!;
      issue.implementationNote = "Referenced by the core plan, but current metadata is outside this bounded GitHub response. Open the issue for status.";
      byNumber.set(number, issue);
    }
  }
  return {
    source: "github", fetchedAt: timestamp(fetchedAt), snapshotDate: ROADMAP_SNAPSHOT_DATE,
    refreshAfterSeconds: ROADMAP_REFRESH_SECONDS, coreOrder,
    orderSource: parsedOrder.length ? "github-plan" : "saved-plan",
    issues: [...byNumber.values()].filter(issue => issue.number !== 41), truncated,
    notice: parsedOrder.length ? null : "The core checklist was unavailable; ordering uses the reviewed saved plan.",
  };
}

export function fallbackRoadmap(notice = "GitHub is unavailable. Showing the saved roadmap snapshot."): RoadmapSnapshot {
  return {
    source: "fallback", fetchedAt: null, snapshotDate: ROADMAP_SNAPSHOT_DATE,
    refreshAfterSeconds: ROADMAP_REFRESH_SECONDS, coreOrder: CORE_ORDER,
    orderSource: "saved-plan", truncated: false, notice,
    issues: Object.entries(SNAPSHOT_TITLES).flatMap(([number, title]) => {
      if (Number(number) === 41) return [];
      const issue = normalizeIssue({ number: Number(number), title, state: "open" }, CORE_ORDER);
      return issue ? [issue] : [];
    }),
  };
}

/** GitHub titles are untrusted text, never Mermaid syntax or HTML. */
export function escapeMermaidLabel(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 72)
    .replace(/&/g, "&amp;").replace(/"/g, "&quot;")
    .replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function roadmapDiagram(issues: RoadmapIssue[], ordered: boolean): string {
  const nodes = issues.slice(0, 30).map(issue => {
    const title = issue.title.replace(/^Core\s+\d+\s+/i, "");
    const status = issue.state === "unknown" ? "status unavailable" : `GitHub ${issue.state}`;
    const progress = issue.inProgress ? " / in progress" : "";
    return `  issue${issue.number}["#${issue.number} ${escapeMermaidLabel(title)}<br/>${status}${progress}"]`;
  });
  const edges = ordered ? issues.slice(0, 29).flatMap((issue, index) => {
    const next = issues[index + 1];
    return next ? [`  issue${issue.number} -.-> issue${next.number}`] : [];
  }) : [];
  const classes = issues.slice(0, 30).map(issue =>
    `  class issue${issue.number} ${issue.inProgress ? "working" : issue.state === "closed" ? "closed" : issue.implementation === "partial" ? "partial" : "planned"}`);
  return ["flowchart LR", ...nodes, ...edges,
    "  classDef planned fill:#fff4d5,stroke:#996414,stroke-dasharray:5 4,color:#332400",
    "  classDef partial fill:#eef3ff,stroke:#2f5cff,color:#10204d",
    "  classDef working fill:#e4f6ed,stroke:#286244,stroke-width:3px,color:#153624",
    "  classDef closed fill:#ededeb,stroke:#63675f,color:#343731", ...classes].join("\n");
}

export function shouldRefreshRoadmap(active: boolean, visible: boolean, lastAttemptAt: number, now: number): boolean {
  return active && visible && (!lastAttemptAt || now - lastAttemptAt >= ROADMAP_REFRESH_SECONDS * 1000);
}
