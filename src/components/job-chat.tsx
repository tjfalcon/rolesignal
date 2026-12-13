"use client";

import { useState } from "react";
import type { FitAnalysis } from "./analyzer";
import { explain, type Exchange, type Route } from "@/lib/job-chat";
import { readSession, saveSession } from "@/lib/session";

export default function JobChat({analysis, origin, useAI, onCost}: {
  analysis: FitAnalysis; origin: string; useAI: boolean; onCost: (cost: number) => void;
}) {
  const key = "job-chat:" + analysis.analysis_id;
  const [turns, setTurns] = useState(() => readSession<Exchange[]>(key) ?? []);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState("");

  async function ask(question: string) {
    if (busy || !question.trim()) return;
    setBusy(true);
    let route: Route | undefined;
    if (useAI) {
      try {
        const response = await fetch(origin + "/v1/job-topic", {
          method: "POST", headers: {"Content-Type":"application/json"},
          body: JSON.stringify({ questions: [...turns.slice(-4).map(t => t.question), question],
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
    setMode(route ? "AI selected the topic" : useAI ? "AI unavailable · local answer" : "Local answer");
    setInput("");
    setBusy(false);
  }

  return <details className="discussionBody">
    <summary className="discussButton">Discuss this job</summary>
    <p className="discussionHelp">Answers use this analysis. {useAI && "AI review sends recent questions and job requirements to OpenAI to select the topic."}</p>
    <div className="discussionActions">
      {["Summarize the role", "Why this fit?", "Biggest gap?", "Unknowns?"].map(q =>
        <button className="discussButton" key={q} disabled={busy} onClick={() => ask(q)}>{q}</button>)}
    </div>
    <div className="discussionTurns" role="log">
      {turns.map((turn, i) => <div key={i} style={{overflowWrap:"anywhere"}}>
        <strong>{turn.question}</strong><p style={{whiteSpace:"pre-line"}}>{turn.answer}</p>
      </div>)}
    </div>
    <form onSubmit={event => { event.preventDefault(); void ask(input.trim()); }}>
      <label>Ask about this job
        <textarea style={{minHeight:80}} maxLength={1500} value={input} disabled={busy}
          onChange={e => setInput(e.target.value)} />
      </label>
      <div className="discussionActions"><button className="analyze" disabled={busy || !input.trim()}>
        {busy ? "Checking…" : "Ask"}</button><small>{mode}</small></div>
    </form>
  </details>;
}
