"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { compareRuns } from "@/lib/job-chat";
import { extractDocument } from "@/lib/documents";
import TechnologyReview from "@/components/technology-review";
import ResumeReview from "@/components/resume-review";
import JobChat from "@/components/job-chat";
import ItemDiscussion, { ItemUpdate } from "@/components/item-discussion";
import { acceptFact, rememberRun, readSession, saveSession, touchSessions } from "@/lib/session";

type AssessmentStatus = "supported" | "adjacent" | "missing" | "unknown";

interface Evidence {
  id: string;
  claim: string;
  source: string;
  source_locator: string;
}

interface Requirement {
  id: string;
  text: string;
  category: string;
  importance: string;
  requirement_type: string;
  section_id: string;
  source_heading: string;
  source_position: number;
}

interface JobSection {
  id: string;
  heading: string;
  section_type: string;
  source_position: number;
  text: string;
}

interface Assessment {
  requirement_id: string;
  status: AssessmentStatus;
  evidence_ids: string[];
  explanation: string;
  confidence: number;
  citations?: { evidence_id: string; quote: string }[];
}

interface Finding {
  explanation: string;
  requirement_texts: string[];
  evidence_ids: string[];
}

export interface FitAnalysis {
  inputSource?: string;
  comparison?: ReturnType<typeof compareRuns>;
  direction?: string;
  attendance?: string;
  decision?: {
    signal: string;
    decisive_reason: Finding;
    top_gap: Finding | null;
    unknowns: string[];
    what_would_change: string;
  };
  profile_version?: string;
  analysis_id: string;
  sections: JobSection[];
  requirements: Requirement[];
  assessments: Assessment[];
  primary_strengths: string[];
  ranked_gaps: string[];
  interview_prompts: string[];
  limitations: string[];
  evidence: Evidence[];
  metrics: {
    mode: string;
    latency_ms: number;
    estimated_cost_usd: number | null;
    evidence_coverage: number;
    analysis_method: string;
    model: string | null;
    input_tokens: number;
    output_tokens: number;
    validation_warnings?: number;
  };
}

const sampleJob = `Senior Applied AI Engineer
Required: 6+ years building production web applications with TypeScript and React.
Build APIs and backend services using Python and FastAPI.
Design retrieval-augmented generation systems using embeddings and vector search.
Establish evaluation, testing, observability, and cost controls for LLM features.
Lead ambiguous cross-functional initiatives and mentor other engineers.
Experience with Kubernetes is preferred.
This is a remote role in the United States.`;

const API_ORIGIN = process.env.NEXT_PUBLIC_API_URL
  ?? (process.env.NODE_ENV === "development" ? "http://localhost:8000" : "");

type Run = {
  analysis: FitAnalysis; analyzedJob: string; note: string; facts: string[];
  excluded: Record<string, string>; reviewedItems: string[]; discussionCost: number;
};

const localDrafts = process.env.NODE_ENV === "development" &&
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(API_ORIGIN);

const analysisKey = localDrafts ? "local-analysis" : "analysis";

export default function Analyzer() {
  const [jobText, setJobText] = useState(sampleJob);
  const [analysis, setAnalysis] = useState<FitAnalysis | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [useAI, setUseAI] = useState(!localDrafts);
  const [model, setModel] = useState("gpt-6-luna");
  const [analyzedJob, setAnalyzedJob] = useState("");
  const [excluded, setExcluded] = useState<Record<string, string>>({});
  const [reviewedItems, setReviewedItems] = useState<string[]>([]);
  const [discussionCost, setDiscussionCost] = useState(0);
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState<string[]>([]);
  const [facts, setFacts] = useState<string[]>([]);
  const [activeFacts, setActiveFacts] = useState<string[]>([]);
  const [history, setHistory] = useState<Run[]>([]);
  const [direction, setDirection] = useState("unspecified");
  const [attendance, setAttendance] = useState("unknown");
  const [inputSource, setInputSource] = useState("Pasted text");
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState("");
  async function importPosting(file: File) {
    setReading(true);
    setFileError("");
    try {
      const blocks = await extractDocument(file, API_ORIGIN, localDrafts);
      editPosting(blocks.map(block => block.text).join("\n"));
      setInputSource(file.name + " · " + blocks[0].locator + " – " + blocks.at(-1)!.locator);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "Could not import. Try another file.");
    } finally { setReading(false); }
  }
  function editPosting(text: string) {
    setInputSource("Pasted or edited text");
    setFileError("");
    setJobText(text);
    setDirection("unspecified");
    setAttendance("unknown");
  }
  const generation = useRef("");
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    const saved = readSession<{ activeFacts?: string[]; note?: string; draft?: string[]; facts?: string[]; history?: Run[]; jobText: string; useAI: boolean; model: string;
      analysis: FitAnalysis | null; analyzedJob: string; excluded: Record<string, string>;
      reviewedItems: string[]; discussionCost: number }>(analysisKey);
    if (saved && typeof saved.jobText === "string") {
      if (localDrafts) {
        setActiveFacts(saved.activeFacts ?? []);
        setNote(saved.note ?? ""); setDraft(saved.draft ?? []);
        setFacts(saved.facts ?? []); setHistory(saved.history ?? []);
      }
      setInputSource(saved.analysis?.inputSource ?? "Pasted text");
      setJobText(saved.jobText); setUseAI(saved.useAI !== false);
      setModel(saved.model === "gpt-6.1-terra" ? saved.model : "gpt-6-luna");
      if (saved.jobText === saved.analyzedJob) {
        setDirection(saved.analysis?.direction ?? "unspecified");
        setAttendance(saved.analysis?.attendance ?? "unknown");
      }
      setAnalysis(saved.analysis ?? null); setAnalyzedJob(saved.analyzedJob ?? "");
      setExcluded(saved.excluded ?? {}); setReviewedItems(saved.reviewedItems ?? []);
      setDiscussionCost(saved.discussionCost ?? 0);
      generation.current = saved.analysis?.analysis_id ?? "";
    }
    setRestored(true);
    let lastTouch = 0;
    const activity = () => {
      if (Date.now() - lastTouch > 60_000) { touchSessions(); lastTouch = Date.now(); }
    };
    window.addEventListener("pointerdown", activity);
    window.addEventListener("keydown", activity);
    return () => {
      window.removeEventListener("pointerdown", activity);
      window.removeEventListener("keydown", activity);
    };
  }, []);

  useEffect(() => {
    if (restored) saveSession(analysisKey, { jobText, useAI, model, analysis, analyzedJob,
      excluded, reviewedItems, discussionCost, history, note, facts, draft, activeFacts });
  }, [restored, jobText, useAI, model, analysis, analyzedJob, excluded, reviewedItems, discussionCost, history, note, facts, draft, activeFacts]);

  const evidence = useMemo(
    () => new Map(analysis?.evidence.map((item) => [item.id, item]) ?? []),
    [analysis],
  );
  const assessments = useMemo(
    () => new Map(analysis?.assessments.map((item) => [item.requirement_id, item]) ?? []),
    [analysis],
  );
  const visibleAssessments = analysis?.assessments.filter(item => !excluded[item.requirement_id]) ?? [];
  const counts = { supported: 0, adjacent: 0, missing: 0, unknown: 0 };
  visibleAssessments.forEach(item => counts[item.status]++);
  const decision = analysis?.decision;
  function renderFinding(finding: Finding) {
    return <div>
      <p>{finding.explanation}</p>
      {finding.requirement_texts.map(text => <q key={text}>{text}</q>)}
      {finding.evidence_ids.map(id => {
        const item = evidence.get(id);
        return item && <details key={id}>
          <summary>{item.source} · {item.source_locator}</summary>
          <p>{item.claim}</p>
        </details>;
      })}
    </div>;
  }

  function applyItemUpdate(id: string, update: ItemUpdate) {
    setDiscussionCost(value => value + (update.metrics.estimated_cost_usd ?? 0));
    if (update.action === "exclude") {
      setExcluded(value => ({ ...value, [id]: update.exclusion_reason ?? update.answer }));
    } else if (update.assessment) {
      setExcluded(value => { const next = { ...value }; delete next[id]; return next; });
      setAnalysis(value => value ? { ...value,
        assessments: value.assessments.map(item => item.requirement_id === id
          ? { ...update.assessment!, requirement_id: id } : item),
        evidence: [...new Map([...value.evidence, ...update.evidence].map(item => [item.id, item])).values()],
      } : value);
    }
    setReviewedItems(value => [...new Set([...value, id])]);
  }

  function archive() {
    if (localDrafts && analysis) {
      const run = { analysis, analyzedJob, note, facts, excluded, reviewedItems, discussionCost };
      setHistory(previous => rememberRun(previous, run));
    }
  }

  function resume(run: Run) {
    archive();
    generation.current = run.analysis.analysis_id;
    setInputSource(run.analysis.inputSource ?? "Pasted text");
    setDirection(run.analysis.direction ?? "unspecified");
    setAttendance(run.analysis.attendance ?? "unknown");
    setAnalysis(run.analysis); setAnalyzedJob(run.analyzedJob); setJobText(run.analyzedJob);
    setNote(run.note); setFacts(run.facts); setExcluded(run.excluded);
    setReviewedItems(run.reviewedItems); setDiscussionCost(run.discussionCost); setError("");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void analyze(jobText, activeFacts);
  }

  function acceptCorrection(fact: string) {
    if (loading || jobText !== analyzedJob || direction !== analysis?.direction || attendance !== analysis?.attendance)
      return "Rerun the changed job or preferences before accepting.";
    const next = acceptFact(draft, fact);
    if (next === draft) return "Already in the draft or the draft is full.";
    void analyze(analyzedJob, next, true);
    return "";
  }

  async function analyze(text: string, snapshot: string[], commitDraft = false) {
    if (reading || loading) return;
    setLoading(true);
    setError("");

    try {
      const response = await fetch(`${API_ORIGIN}/v1/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_text: text, career_direction: direction, attendance, reviewed_facts: snapshot, candidate_profile_id: "demo-thomas", use_ai: useAI, model }),
      });
      if (response.status === 403 && snapshot.length) throw new Error("Enable ROLESIGNAL_LOCAL_DRAFTS=1 on the local API");
      if (!response.ok) throw new Error(`Analysis failed (${response.status})`);
      const result = await response.json() as FitAnalysis;
      if (analysis && analyzedJob === text && snapshot.length) {
        result.comparison = compareRuns(analysis, result);
      }
      archive();
      if (commitDraft) setDraft(snapshot);
      setFacts(snapshot);
      if (text !== analyzedJob) setNote("");
      generation.current = result.analysis_id;
      setAnalysis({ ...result, direction, attendance, inputSource });
      setAnalyzedJob(text);
      setExcluded({});
      setReviewedItems([]);
      setDiscussionCost(0);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Analysis failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="workspace" aria-label="Role analysis workspace">
      <form className="inputPanel" onSubmit={submit}>
        <div className="panelHead">
          <div><span>01</span><h2>Job description</h2></div>
          <button type="button" disabled={loading || reading} onClick={() => editPosting(sampleJob)}>Reset example</button>
        </div>
        {restored && <TechnologyReview local={localDrafts} draft={draft} disabled={loading || reading}
          apply={next=>{setDraft(next);setUseAI(false);}} />}
        {restored && <ResumeReview local={localDrafts} origin={API_ORIGIN} disabled={loading || reading}
          existing={analysis?.evidence.filter(e => !e.id.startsWith("draft-")).map(e => e.claim) ?? []} draft={draft}
          apply={next=>{setDraft(next);setUseAI(false);}} />}
        {localDrafts && history.length > 0 && <label>Resume a previous analysis
          <select disabled={loading || reading} value="" onChange={e => { if (e.target.value) resume(history[Number(e.target.value)]); }}>
            <option value="" disabled>Saved runs on this device</option>
            {history.map((run, index) => run.analysis.analysis_id !== analysis?.analysis_id &&
              <option key={run.analysis.analysis_id} value={index}>
                {run.analyzedJob.trim().slice(0, 54)} · {run.facts.length ? "Draft" : "Active"} · {run.analysis.analysis_id.slice(0, 6)}
              </option>)}
          </select>
        </label>}
        <label>Import a job description · {localDrafts ? "TXT, PDF or DOCX" : "TXT"} · 2 MB max
          <input type="file" disabled={loading || reading} accept={localDrafts ? ".txt,.pdf,.docx" : ".txt"}
            onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importPosting(file);
            }} />
        </label>
        {fileError && <p role="alert" className="error">{fileError}</p>}
        <p className="discussionHelp">{reading ? "Reading file…" : inputSource}</p>
        <label htmlFor="job-text">Paste a role or review the imported text before analysis</label>
        <textarea
          id="job-text" disabled={loading || reading}
          minLength={1}
          maxLength={30000}
          value={jobText}
          onChange={(event) => editPosting(event.target.value)}
          required
        />
        <label className="fitPreference">Career direction for this job
          <select value={direction} disabled={loading} onChange={e => setDirection(e.target.value)}>
            <option value="unspecified">No preference supplied</option>
            <option value="aligned">Matches my goals</option>
            <option value="outside">Outside my goals · dealbreaker</option>
          </select>
        </label>
        <label>Attendance for this job
          <select value={attendance} disabled={loading} onChange={e => setAttendance(e.target.value)}>
            <option value="unknown">Needs confirmation</option>
            <option value="conditional">Willing to relocate for the right pay</option>
            <option value="blocked">I cannot meet the location requirement</option>
          </select>
        </label>
        <div className="aiControls">
          <label className="aiToggle"><input type="checkbox" checked={useAI}
            onChange={event => setUseAI(event.target.checked)} /> Use AI review</label>
          <label>AI model
            <select value={model} onChange={event => setModel(event.target.value)}>
              <option value="gpt-6-luna">Luna · lowest cost</option>
              <option value="gpt-6.1-terra">Terra</option>
            </select>
          </label>
          <p>AI reviews meaning against your selected evidence and checks citations.
            Job text and selected evidence, including active local corrections, are sent to OpenAI. Luna and Terra only; $0.05 maximum per request.</p>
        </div>
        <div className="formFoot">
          <span>{jobText.length.toLocaleString()} characters</span>
          <button className="analyze" disabled={loading || reading || !jobText.trim()} type="submit">
            {loading ? (useAI ? "AI is reviewing…" : "Analyzing…") : (useAI ? "Analyze with AI" : "Analyze evidence")}<b aria-hidden="true">→</b>
          </button>
        </div>
        {localDrafts && draft.length > 0 && (!analysis || analyzedJob !== jobText) &&
          <button type="button" className="analyze" disabled={loading || reading || !jobText.trim()}
            onClick={()=>void analyze(jobText,draft)}>Analyze with draft · {draft.length} facts</button>}
        {localDrafts && analysis && analyzedJob === jobText && <fieldset className="localDraft" disabled={loading}>
          <legend>Job notes and profile draft</legend>
          <label>Note for this job only
            <textarea value={note} maxLength={500} onChange={e => setNote(e.target.value)}
              placeholder="Keep a tentative fact here until you verify it." />
          </label>
          <button type="button" className="discussButton" disabled={acceptFact(draft, note) === draft}
            onClick={() => { setDraft(acceptFact(draft, note)); setNote(""); }}>
            Confirm as reusable and add to draft
          </button>
          <p>Local draft · {draft.length}/100 facts. Your active profile stays unchanged.</p>
          {draft.map(fact => <div key={fact}>{fact} <button type="button" className="discussButton"
            onClick={() => setDraft(draft.filter(item => item !== fact))}>Remove</button></div>)}
          {draft.length > 0 && <>
            <p>AI review and discussions send draft facts to OpenAI. Turn off AI review for a local rerun.</p>
            <button type="button" className="analyze" onClick={() => void analyze(analyzedJob, draft)}>Rerun with draft</button>
            {JSON.stringify(facts) === JSON.stringify(draft) && JSON.stringify(activeFacts) !== JSON.stringify(draft) &&
              <button type="button" className="discussButton" onClick={() => setActiveFacts([...facts])}>Use this reviewed version by default in this local session</button>}
          </>}
          {activeFacts.length > 0 && <button type="button" className="discussButton" onClick={() => setActiveFacts([])}>Restore default profile for future jobs</button>}
        </fieldset>}
        {error && <p className="error" role="alert">{error}. Start the Python API or configure the hosted API URL.</p>}
      </form>

      <section className="results" aria-live="polite">
        <div className="panelHead resultHead">
          <div><span>02</span><h2>Job fit</h2></div>
          {analysis && <small>{analysis.metrics.latency_ms} ms · {analysis.metrics.estimated_cost_usd === null
            ? "cost unavailable" : `~$${(analysis.metrics.estimated_cost_usd + discussionCost).toFixed(4)}`}</small>}
        </div>

        {facts.length > 0 && <p>Discussions send this run’s draft facts to OpenAI.</p>}
        {analysis?.profile_version && <p>{facts.length ? "Local version" : "Default"} profile at analysis · {analysis.profile_version.slice(0, 12)}</p>}
        {!analysis ? (
          <div className="empty">
            <strong>Run the preloaded example.</strong>
            <p>The result will show supported, adjacent, missing, and human-confirmation items with citations.</p>
          </div>
        ) : (
          <>
            {decision && <section className="fitSignal" aria-label="Fit at analysis">
              <h3>{decision.signal.replaceAll("_", " ")}</h3>
              {(reviewedItems.length > 0 || analyzedJob !== jobText || direction !== analysis.direction ||
                attendance !== analysis.attendance) && <strong>Earlier result · rerun to update the signal.</strong>}
              {renderFinding(decision.decisive_reason)}
              {decision.top_gap && decision.top_gap.explanation !== decision.decisive_reason.explanation &&
                renderFinding(decision.top_gap)}
              <details className="fitUnknowns">
                <summary>Needs review · {decision.unknowns.length} unresolved</summary>
                {decision.unknowns.map(value => value.replaceAll("_", " ")).join(", ")}
              </details>
              <p>{decision.what_would_change}</p>
            </section>}
            {analysis.comparison && <section className="discussionBody">
              <h3>Changes since the previous run</h3>
              <p>{analysis.comparison.from?.replaceAll("_"," ")} → {analysis.comparison.to?.replaceAll("_"," ")}</p>
              {!analysis.comparison.changes.length && <p>No requirement or citation changed.</p>}
              {analysis.comparison.changes.map(change => <div key={change.text}>
                <strong>{change.text}</strong>
                <p>{change.from} → {change.to}</p>
                <p>Sources before · {change.previous.join(", ") || "None"}</p>
                <p>Sources now · {change.sources.join(", ") || "None"}</p>
              </div>)}
            </section>}
            {decision && <JobChat disabled={loading} onAccept={localDrafts ? acceptCorrection : undefined} key={analysis.analysis_id} analysis={analysis} origin={API_ORIGIN} useAI={useAI}
              onCost={cost => { if (generation.current === analysis.analysis_id) setDiscussionCost(c => c + cost); }} />}
            <div className="scorecard">
              <span className="reviewStatus">{analysis.metrics.analysis_method === "ai"
                ? `AI review completed · ${analysis.metrics.model === "gpt-6.1-terra" ? "Terra" : "Luna"}${analysis.metrics.validation_warnings ? " · source review needed" : ""}`
                : reviewedItems.length
                  ? `Rules-based initial review · ${reviewedItems.length} items discussed with AI`
                  : "Rules-based review · AI not used"}</span>
              <div className="evidenceCounts">
                <span><b>{counts.supported}</b> supported</span>
                <span><b>{counts.adjacent}</b> transferable / partial</span>
                <span><b>{counts.missing}</b> not evidenced</span>
                <span><b>{counts.unknown}</b> need confirmation</span>
              </div>
              {(analysis.metrics.analysis_method !== "ai" || !!analysis.metrics.validation_warnings)
                && <p className="reviewNotice">{analysis.limitations[1]}</p>}
            </div>
            <details className="sectionSummary">
              <summary>{analysis.sections.length} source sections detected</summary>
              <ul>
                {analysis.sections.map((section) => (
                  <li key={section.id}>
                    <strong>{section.heading}</strong> — {section.section_type.replaceAll("_", " ")}
                  </li>
                ))}
              </ul>
            </details>
            <div className="requirementList">
              {analysis.requirements.map((requirement) => {
                const assessment = assessments.get(requirement.id);
                if (!assessment) return null;
                return (
                  <article key={requirement.id} className={`requirement ${assessment.status} ${excluded[requirement.id] ? "excludedItem" : ""}`}>
                    <div className="requirementMeta">
                      <span className="status">{excluded[requirement.id] ? "Excluded from comparison"
                        : assessment.status === "missing" ? "Not evidenced yet"
                        : assessment.status === "unknown" ? "Needs confirmation" : assessment.status}</span>
                      <span>
                        {requirement.category} · {requirement.requirement_type.replaceAll("_", " ")}
                        {(analysis.metrics.analysis_method === "ai" || reviewedItems.includes(requirement.id)) && " · AI reviewed"}
                      </span>
                    </div>
                    <h3>{requirement.text}</h3>
                    <small className="provenance">
                      {requirement.source_heading} · item {requirement.source_position}
                    </small>
                    <p>{excluded[requirement.id] ?? assessment.explanation}</p>
                    {excluded[requirement.id] && <button type="button" className="discussButton" onClick={() =>
                      setExcluded(value => { const next = { ...value }; delete next[requirement.id]; return next; })}>Restore to comparison</button>}
                    {!excluded[requirement.id] && assessment.evidence_ids.map((id) => {
                      const item = evidence.get(id);
                      return item ? (
                        <blockquote key={id}>
                          “{assessment.citations?.find(citation => citation.evidence_id === id)?.quote ?? item.claim}”
                          <cite>{item.source}{item.source_locator ? ` · ${item.source_locator}` : ""}</cite>
                        </blockquote>
                      ) : null;
                    })}
                    <ItemDiscussion key={`${analysis.analysis_id}:${requirement.id}`}
                      facts={facts} profileVersion={analysis.profile_version} apiOrigin={API_ORIGIN} jobText={analyzedJob} requirement={requirement.text}
                      sessionKey={`${analysis.analysis_id}:${requirement.id}`}
                      model={model} onUpdate={update => {
                        if (generation.current === analysis.analysis_id) applyItemUpdate(requirement.id, update);
                      }} />
                  </article>
                );
              })}
            </div>
            <details>
              <summary>Limitations and interpretation notes</summary>
              <ul>{analysis.limitations.map((item) => <li key={item}>{item}</li>)}</ul>
            </details>
          </>
        )}
      </section>
    </section>
  );
}
