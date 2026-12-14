"use client";

import { useState } from "react";
import type { FitAnalysis } from "./analyzer";
import { coachingContext, explain, propose, type Exchange, type Route } from "@/lib/job-chat";
import { readSession, saveSession } from "@/lib/session";

export default function JobChat({analysis, origin, useAI, onCost, onAccept, disabled}: {
  onAccept?: (fact: string) => string; disabled: boolean;
  analysis: FitAnalysis; origin: string; useAI: boolean; onCost: (cost: number) => void;
}) {
  const key = "job-chat:" + analysis.analysis_id;
  const [turns, setTurns] = useState(() => readSession<Exchange[]>(key) ?? []);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState("");

  const [project, setProject] = useState("");
  const [statement, setStatement] = useState("");
  const [review, setReview] = useState(false);
  const [feedback, setFeedback] = useState("");
  const proposal = propose(project, statement);

  const {opening,...context} = coachingContext(analysis, turns.at(-1));
  async function ask(question: string) {
    if (busy || !question.trim()) return;
    setBusy(true);
    let route: Route | undefined;
    if (useAI) {
      try {
        const response = await fetch(origin + "/v1/job-topic", {
          method: "POST", headers: {"Content-Type":"application/json"},
          body: JSON.stringify({ ...context, prior_answer:(turns.at(-1)?.answer ?? opening).slice(-3000), questions: [...turns.slice(-4).map(t => t.question), question],
            requirements: analysis.requirements.map(r => r.text) }),
          signal: AbortSignal.timeout(45000),
        });
        if (response.ok) {
          const result = await response.json();
          route = result.route;
          onCost(result.estimated_cost_usd ?? 0);
        }
      } catch { /* Keep the evidence available offline. */ }
    }
    const reply = explain(analysis, question, turns.at(-1)?.focus, route);
    const next = [...turns, reply].slice(-30);
    setTurns(next);
    saveSession(key, next);
    setMode(route ? "AI-assisted discussion" : useAI ? "AI unavailable · local answer" : "Local answer");
    setInput("");
    setBusy(false);
  }

  return <details className="discussionBody">
    <summary className="discussButton">Discuss this job</summary>
    <p className="discussionHelp">Answers use this analysis. {useAI && "AI review sends recent questions, the last answer, requirements and relevant evidence to OpenAI for follow-ups."}</p>
    <div className="discussionActions">
      {["Summarize the role", "Why this fit?", "Biggest gap?", "Unknowns?"].map(q =>
        <button className="discussButton" key={q} disabled={busy} onClick={() => ask(q)}>{q}</button>)}
    </div>
    <div className="discussionTurns" role="log">
      {!turns.length && opening && <p>{opening}</p>}
      {turns.map((turn, i) => <div key={i} style={{overflowWrap:"anywhere"}}>
        <strong>{turn.question}</strong><p style={{whiteSpace:"pre-line"}}>{turn.answer}</p>
      </div>)}
    </div>
    <form onSubmit={event => { event.preventDefault(); void ask(input.trim()); }}>
      <label>Ask about this job or reply
        <textarea style={{minHeight:80}} maxLength={1500} value={input} disabled={busy}
          onChange={e => setInput(e.target.value)} />
      </label>
      <div className="discussionActions"><button className="analyze" disabled={busy || !input.trim()}>
        {busy ? "Checking…" : "Ask"}</button><small>{mode}</small></div>
    </form>
    <details>
      <summary className="discussButton">Add missing experience</summary>
      <p className="discussionHelp">Only add your own experience. Employer details and hypotheticals belong in job notes.</p>
      {!onAccept && <p>Sanitized preview only. Saving corrections requires the local workspace.</p>}
      <fieldset className="localDraft" disabled={disabled}>
        <legend>Review a contribution</legend>
        <label>Project or employer
          <input maxLength={100} value={project} onChange={e => {setProject(e.target.value); setReview(false); setFeedback("");}} />
        </label>
        <label>What did you personally deliver?
          <textarea value={statement} maxLength={460} onChange={e => {setStatement(e.target.value); setReview(false); setFeedback("");}}/>
        </label>
        <button className="discussButton" onClick={() => setReview(true)}>Propose correction</button>
        {review && <div aria-live="polite">
          {proposal.question ? <p>{proposal.question}</p> : <>
            <p>Proposed reusable evidence</p>
            <blockquote style={{whiteSpace:"pre-line",overflowWrap:"anywhere"}}>{proposal.fact}</blockquote>
            {useAI && <p>Rerunning with AI sends the reviewed claim to OpenAI.</p>}
            <button className="analyze" disabled={!onAccept} onClick={() => {
              if (proposal.fact && onAccept) setFeedback(onAccept(proposal.fact));
            }}>Accept into draft and rerun</button>
            <button className="discussButton" onClick={() => {
              setReview(false); setStatement(""); setProject(""); setFeedback("Discarded. No evidence changed.");
            }}>Discard proposal</button>
          </>}
        </div>}
        <p role="status">{feedback}</p>
      </fieldset>
    </details>
  </details>;
}
