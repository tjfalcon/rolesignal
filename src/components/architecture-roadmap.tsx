"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import ArchitectureDiagram from "@/components/architecture-diagram";
import {
  fallbackRoadmap, REPOSITORY_URL, ROADMAP_REFRESH_SECONDS, roadmapDiagram, shouldRefreshRoadmap,
  type RoadmapSnapshot, type RoadmapTrack,
} from "@/lib/architecture-roadmap";
import styles from "./architecture-roadmap.module.css";

// Shared across tab remounts and React's development effect checks; HTTP/ISR caches cover page reloads.
let browserSnapshot: RoadmapSnapshot | null = null;
let lastAttemptAt = 0;
let pending: Promise<RoadmapSnapshot> | null = null;

function requestRoadmap(): Promise<RoadmapSnapshot> {
  if (pending) return pending;
  lastAttemptAt = Date.now();
  pending = fetch("/api/architecture/roadmap", { signal: AbortSignal.timeout(10_000) })
    .then(async response => {
      if (!response.ok) throw new Error("Roadmap unavailable");
      const result = await response.json() as RoadmapSnapshot;
      if (!Array.isArray(result.issues) || !Array.isArray(result.coreOrder)
        || !["github", "fallback"].includes(result.source)) throw new Error("Invalid roadmap");
      browserSnapshot = result;
      return result;
    })
    .catch(() => {
      const result = browserSnapshot ? { ...browserSnapshot,
        notice: "The latest refresh failed. Showing the previously received snapshot; check its timestamp." }
        : fallbackRoadmap("The roadmap feed is unavailable. Showing the saved roadmap snapshot.");
      browserSnapshot = result;
      return result;
    })
    .finally(() => { pending = null; });
  return pending;
}

const TRACKS: { key: RoadmapTrack; label: string }[] = [
  { key: "core", label: "Core release" }, { key: "supporting", label: "Reliability & evaluation" },
  { key: "deferred", label: "Deferred workflows" }, { key: "other", label: "Other open issues" },
];

export default function ArchitectureRoadmap({ active = true }: { active?: boolean }) {
  const [snapshot, setSnapshot] = useState<RoadmapSnapshot>(() => browserSnapshot ?? fallbackRoadmap());
  const [loading, setLoading] = useState(!browserSnapshot);
  const [track, setTrack] = useState<RoadmapTrack>("core");
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let mounted = true;
    async function refresh() {
      const visible = document.visibilityState === "visible" && !!container.current?.getClientRects().length;
      if (!active || !visible) return;
      if (pending) {
        const result = await pending;
        if (mounted) { setSnapshot(result); setLoading(false); }
        return;
      }
      if (!shouldRefreshRoadmap(active, visible, lastAttemptAt, Date.now())) {
        if (browserSnapshot) { setSnapshot(browserSnapshot); setLoading(false); }
        return;
      }
      setLoading(true);
      const result = await requestRoadmap();
      if (mounted) { setSnapshot(result); setLoading(false); }
    }
    void refresh();
    const onVisibility = () => { void refresh(); };
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(onVisibility, ROADMAP_REFRESH_SECONDS * 1000);
    return () => { mounted = false; document.removeEventListener("visibilitychange", onVisibility); window.clearInterval(timer); };
  }, [active]);

  const visibleIssues = useMemo(() => {
    const filtered = snapshot.issues.filter(issue => issue.track === track
      && (track !== "other" || issue.state !== "closed"));
    return track === "core"
      ? [...filtered].sort((a, b) => snapshot.coreOrder.indexOf(a.number) - snapshot.coreOrder.indexOf(b.number))
      : filtered;
  }, [snapshot, track]);
  const diagram = useMemo(() => roadmapDiagram(visibleIssues, track === "core"), [visibleIssues, track]);
  const fetchedDate = snapshot.fetchedAt ? new Date(snapshot.fetchedAt).toLocaleString() : null;

  return <div ref={container} className={styles.roadmap}>
    <div className={styles.heading}>
      <h3>Roadmap from GitHub</h3>
      <a href={`${REPOSITORY_URL}/issues/41`} target="_blank" rel="noreferrer">Open core plan #41 ↗</a>
    </div>
    <p className={styles.meta} aria-live="polite">
      {loading ? "Checking the cached GitHub feed…" : snapshot.source === "github"
        ? `GitHub snapshot fetched ${fetchedDate ?? "at an unavailable time"}.`
        : `Saved fallback snapshot · ${snapshot.snapshotDate}.`}
      {" "}Shared server cache refreshes after one hour on the next request. This visible tab checks at most hourly.
    </p>
    {snapshot.notice && !loading && <p role="status" className={styles.notice}>{snapshot.notice}</p>}
    <p className={styles.explanation}>
      Core order comes from {snapshot.orderSource === "github-plan" ? "the current #41 checklist" : "the saved core plan"}.
      {" "}Titles, open/closed status and explicit in-progress labels come from GitHub.
      Implementation notes reflect code inspected on {snapshot.snapshotDate}; closing an issue does not verify shipped behavior.
      Amber dashed cards describe planned scope; blue cards identify related work already present. New issues appear below without a rebuild.
    </p>
    <div className={styles.filters} role="group" aria-label="Roadmap track">
      {TRACKS.map(item => <button key={item.key} type="button" aria-pressed={track === item.key}
        onClick={() => setTrack(item.key)}>{item.label} ({snapshot.issues.filter(issue => issue.track === item.key
          && (item.key !== "other" || issue.state !== "closed")).length})</button>)}
    </div>
    {visibleIssues.length ? <>
      <ArchitectureDiagram title={`${TRACKS.find(item => item.key === track)?.label} roadmap`}
        description={track === "core" ? "Dashed arrows show the plan's delivery order, not implemented data flow. Scroll or zoom to read each issue."
          : "Issue cards grouped by product track. GitHub status and implementation notes remain separate."}
        code={diagram} minCanvasWidth={track === "core" ? Math.max(640, Math.min(30, visibleIssues.length) * 220) : undefined} />
      <ol className={styles.list}>
        {visibleIssues.map(issue => <li key={issue.number} className={styles.issue}
          data-implementation={issue.implementation} data-state={issue.state}>
          <div className={styles.badges}>
            <span className={styles.badge}>GitHub: {issue.state}</span>
            <span className={styles.badge}>{issue.implementation === "partial" ? "Related work present"
              : issue.implementation === "planned" ? "Planned" : "Needs code review"}</span>
            {issue.inProgress && <span className={styles.badge}>In progress label</span>}
          </div>
          <h4><a href={issue.url} target="_blank" rel="noreferrer">#{issue.number} {issue.title} ↗</a></h4>
          <p>{issue.implementationNote}</p>
        </li>)}
      </ol>
    </> : <p className={styles.explanation}>No issues in this track are present in the received snapshot.</p>}
    <p className={styles.footnote}>
      The feed reads the latest 100 issue/PR records and core plan #41; pull requests are excluded.
      {snapshot.truncated && " GitHub has more records than this bounded feed; older items may be omitted."}
      {visibleIssues.length > 30 && " The diagram shows the first 30 items; all received issues are listed below it."}
      {" "}No API key, WebSocket or model call is used. <a href={`${REPOSITORY_URL}/issues`} target="_blank" rel="noreferrer">View all issues ↗</a>
    </p>
  </div>;
}
