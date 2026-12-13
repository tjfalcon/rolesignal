"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { readSession, saveSession } from "@/lib/session";
import { createDictation, speechConstructor, type DictationController, type DictationState } from "@/lib/dictation";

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

export default function ItemDiscussion({ facts, profileVersion, apiOrigin, jobText, requirement, model, sessionKey, onUpdate }: {
  facts: string[];
  profileVersion?: string;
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
  const [canDictate, setCanDictate] = useState(false);
  const [dictation, setDictation] = useState<DictationState>("idle");
  const [dictationNotice, setDictationNotice] = useState("");
  const microphone = useRef<DictationController | null>(null);
  const dictating = dictation !== "idle";

  useEffect(() => {
    setCanDictate(!!speechConstructor());
    const stop = () => microphone.current?.cancel();
    const visibility = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", stop);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", stop);
    };
  }, []);

  function toggleDictation() {
    if (dictating) { microphone.current?.stop(); return; }
    const Recognition = speechConstructor();
    if (!Recognition || busy) return;
    setDictationNotice("");
    try {
      const controller = createDictation(Recognition, {
        text: message, language: navigator.language || "en-US", onText: setMessage,
        onState: state => {
          setDictation(state);
          if (state === "idle") microphone.current = null;
        },
        onError: setDictationNotice,
      });
      microphone.current = controller;
      controller.start();
    } catch {
      setDictationNotice("Chrome could not open dictation. Your text is preserved; you can keep typing.");
    }
  }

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
    if (!message.trim() || busy || dictating) return;
    const conversation: Turn[] = [...turns, { role: "user", content: message.trim() }];
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`${apiOrigin}/v1/refine`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_text: jobText, reviewed_facts: facts, profile_version: profileVersion, candidate_profile_id: "demo-thomas",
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
    <button className="discussButton" type="button" aria-expanded={open} onClick={() => {
      if (open) microphone.current?.cancel();
      setOpen(!open);
    }}>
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
            onChange={event => setMessage(event.target.value)} disabled={busy || dictating} />
        </label>
        <div className="discussionActions">
          <button className="dictateButton" type="button" onClick={toggleDictation}
            disabled={!canDictate || busy || dictation === "stopping" || (!dictating && message.length >= 2000)}
            aria-pressed={dictating}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" aria-hidden="true">
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
            </svg>
            {dictation === "stopping" ? "Finishing dictation…" : dictating ? "Stop dictation" : "Dictate"}
          </button>
          <button className="analyze" type="submit" disabled={busy || dictating || !message.trim()}>
            {busy ? "Reviewing this item…" : "Send to AI"}
          </button>
        </div>
        <p className="dictationStatus" role="status" aria-live="polite">
          {dictation === "starting" ? "Waiting for Chrome’s microphone permission…"
            : dictation === "listening" ? "Listening… speak now. Stop dictation to edit or send."
            : dictation === "stopping" ? "Finishing the transcript…"
            : dictationNotice || (canDictate
              ? "Dictation uses Chrome’s speech service. Review the text before sending it to AI."
              : "Dictation is unavailable in this browser. You can still type, or use Chrome over HTTPS.")}
        </p>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </div>}
  </div>;
}
