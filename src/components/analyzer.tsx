"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import ItemDiscussion, { ItemUpdate } from "@/components/item-discussion";
import { readSession, saveSession, touchSessions } from "@/lib/session";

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

interface FitAnalysis {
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

export default function Analyzer() {
  const [jobText, setJobText] = useState(sampleJob);
  const [analysis, setAnalysis] = useState<FitAnalysis | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [useAI, setUseAI] = useState(true);
  const [model, setModel] = useState("gpt-6-luna");
  const [analyzedJob, setAnalyzedJob] = useState("");
  const [excluded, setExcluded] = useState<Record<string, string>>({});
  const [reviewedItems, setReviewedItems] = useState<string[]>([]);
  const [discussionCost, setDiscussionCost] = useState(0);
  const generation = useRef("");
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    const saved = readSession<{ jobText: string; useAI: boolean; model: string;
      analysis: FitAnalysis | null; analyzedJob: string; excluded: Record<string, string>;
      reviewedItems: string[]; discussionCost: number }>("analysis");
    if (saved && typeof saved.jobText === "string") {
      setJobText(saved.jobText); setUseAI(saved.useAI !== false);
      setModel(saved.model === "gpt-6.1-terra" ? saved.model : "gpt-6-luna");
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
    if (restored) saveSession("analysis", { jobText, useAI, model, analysis, analyzedJob,
      excluded, reviewedItems, discussionCost });
  }, [restored, jobText, useAI, model, analysis, analyzedJob, excluded, reviewedItems, discussionCost]);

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
  const assessed = visibleAssessments.length - counts.unknown;
  const coverage = assessed ? Math.round((counts.supported + counts.adjacent) / assessed * 100) : 0;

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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");

    try {
      const response = await fetch(`${API_ORIGIN}/v1/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_text: jobText, candidate_profile_id: "demo-thomas", use_ai: useAI, model }),
      });
      if (!response.ok) throw new Error(`Analysis failed (${response.status})`);
      const result = await response.json() as FitAnalysis;
      generation.current = result.analysis_id;
      setAnalysis(result);
      setAnalyzedJob(jobText);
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
          <button type="button" onClick={() => setJobText(sampleJob)}>Reset example</button>
        </div>
        <label htmlFor="job-text">Paste a role to compare with the sanitized Thomas profile</label>
        <textarea
          id="job-text"
          minLength={80}
          maxLength={30000}
          value={jobText}
          onChange={(event) => setJobText(event.target.value)}
          required
        />
        <div className="aiControls">
          <label className="aiToggle"><input type="checkbox" checked={useAI}
            onChange={event => setUseAI(event.target.checked)} /> Use AI review</label>
          <label>AI model
            <select value={model} onChange={event => setModel(event.target.value)}>
              <option value="gpt-6-luna">Luna · lowest cost</option>
              <option value="gpt-6.1-terra">Terra</option>
            </select>
          </label>
          <p>AI reviews meaning against your public evidence and checks citations.
            Job text and public evidence are sent to OpenAI. Luna and Terra only; $0.05 maximum per request.</p>
        </div>
        <div className="formFoot">
          <span>{jobText.length.toLocaleString()} characters</span>
          <button className="analyze" disabled={loading} type="submit">
            {loading ? (useAI ? "AI is reviewing…" : "Analyzing…") : (useAI ? "Analyze with AI" : "Analyze evidence")}<b aria-hidden="true">→</b>
          </button>
        </div>
        {error && <p className="error" role="alert">{error}. Start the Python API or configure the hosted API URL.</p>}
      </form>

      <section className="results" aria-live="polite">
        <div className="panelHead resultHead">
          <div><span>02</span><h2>Evidence map</h2></div>
          {analysis && <small>{analysis.metrics.latency_ms} ms · {analysis.metrics.estimated_cost_usd === null
            ? "cost unavailable" : `~$${(analysis.metrics.estimated_cost_usd + discussionCost).toFixed(4)}`}</small>}
        </div>

        {!analysis ? (
          <div className="empty">
            <strong>Run the preloaded example.</strong>
            <p>The result will show supported, adjacent, missing, and human-confirmation items with citations.</p>
          </div>
        ) : (
          <>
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
              <p>{coverage}% evidence coverage across {assessed} assessed work items.
                This is not a job-match score. Confirmation items are shown separately.</p>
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
                      apiOrigin={API_ORIGIN} jobText={analyzedJob} requirement={requirement.text}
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
