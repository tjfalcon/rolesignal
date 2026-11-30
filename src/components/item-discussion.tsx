"use client";

import { FormEvent, useEffect, useState } from "react";
import { readSession, saveSession } from "@/lib/session";

interface Turn { role: "user" | "assistant"; content: string }
export interface ItemUpdate {
  action: "assess" | "exclude" | "clarify";
  answer: string;
  exclusion_reason: string | null;
  assessment: {
    requirement_id: string;
    status: "supported" | "adjacent" | "missing" | "unknown";
    evidence_ids: string[];
    explanation: string;
    confidence: number;
    citations: { evidence_id: string; quote: string }[];
  } | null;
  evidence: { id: string; claim: string; source: string; source_locator: string }[];
  metrics: { model: string; estimated_cost_usd: number | null };
}

export default function ItemDiscussion({ apiOrigin, jobText, requirement, model, sessionKey, onUpdate }: {
  apiOrigin: string;
  jobText: string;
  requirement: string;
  model: string;
  sessionKey: string;
  onUpdate: (update: ItemUpdate) => void;
}) {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    const saved = readSession<{ open: boolean; turns: Turn[]; message: string }>(`item:${sessionKey}`);
    if (saved) { setOpen(!!saved.open); setTurns(saved.turns ?? []); setMessage(saved.message ?? ""); }
    setRestored(true);
  }, [sessionKey]);
  useEffect(() => {
    if (restored) saveSession(`item:${sessionKey}`, { open, turns, message });
  }, [restored, sessionKey, open, turns, message]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!message.trim() || busy) return;
    const conversation: Turn[] = [...turns, { role: "user", content: message.trim() }];
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`${apiOrigin}/v1/refine`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_text: jobText, candidate_profile_id: "demo-thomas",
          requirement_text: requirement, messages: conversation.slice(-9), model }),
      });
      if (!response.ok) {
        const problem = await response.json() as { detail?: unknown };
        throw new Error(typeof problem.detail === "string" ? problem.detail : "Discussion failed. Please retry.");
      }
      const update = await response.json() as ItemUpdate;
      setTurns([...conversation, { role: "assistant", content: update.answer }]);
      setMessage("");
      onUpdate(update);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Discussion failed. Please retry.");
    } finally { setBusy(false); }
  }

  return <div className="itemDiscussion">
    <button className="discussButton" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span aria-hidden="true">↳</span> {turns.length ? "Continue discussion" : "Discuss this item"}
    </button>
    {open && <div className="discussionBody">
      <p className="discussionHelp">Ask why it matches, add an example, or explain that it is a heading.
        This discussion can strengthen, weaken, or exclude the item. New facts stay with this analysis.</p>
      <div className="discussionTurns" role="log" aria-label="Item discussion" aria-live="polite">
        {turns.map((turn, index) => <div className={`chatTurn ${turn.role}`} key={index}>
          <strong>{turn.role === "user" ? "You" : "AI reviewer"}</strong><p>{turn.content}</p>
        </div>)}
      </div>
      <form onSubmit={send}>
        <label>Discuss this requirement
          <textarea className="chatInput" value={message} maxLength={2000} required
            placeholder="For example: I built an LLM feature in Ask Assistant. What does that establish here?"
            onChange={event => setMessage(event.target.value)} disabled={busy} />
        </label>
        <button className="analyze" type="submit" disabled={busy || !message.trim()}>
          {busy ? "Reviewing this item…" : "Send to AI"}
        </button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </div>}
  </div>;
}
