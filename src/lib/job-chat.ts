import type { FitAnalysis } from "../components/analyzer";

export type Route = {
  follow_up?: string | null;
  response_kind?: "question" | "experience" | "gap_confirmed" | "training";
  topic: "summary" | "fit" | "gap" | "constraints" | "evidence";
  requirement_index: number | null;
};
export type Exchange = { question: string; answer: string; focus?: string };

export function coachingContext(a: FitAnalysis, last?: Exchange) {
  const decision = a.decision!;
  const gap = a.requirements.find(r => decision.top_gap?.requirement_texts.includes(r.text)
    && a.assessments.some(item => item.requirement_id === r.id && ["missing","adjacent"].includes(item.status)));
  const row = a.requirements.find(r => r.id === last?.focus) ?? gap;
  const ids = a.assessments.find(item => item.requirement_id === row?.id)?.evidence_ids ?? [];
  const related_evidence = a.evidence.filter(item => ids.includes(item.id)).slice(0,3).map(item => item.claim.slice(0,1000));
  const opening = gap ? "Current fit — " + decision.signal.replaceAll("_"," ") +
    ". The posting asks for “" + gap.text + "” " +
    (related_evidence.length ? "I found related work, but the full requirement is unverified. " : "") +
    "Have you done relevant work that’s missing from your profile?" : "";
  return {opening, focus:row?.text ?? "", related_evidence, signal:decision.signal};
}

export function explain(a: FitAnalysis, question: string, previous?: string, route?: Route): Exchange {
  const decision = a.decision!;
  const gap = a.requirements.find(r => decision.top_gap?.requirement_texts.includes(r.text));
  const active = a.requirements.find(r => r.id === previous) ?? gap;
  const kind = route?.response_kind ?? (
    /\b(train(?:ing)?|course|plan to|intend to|learning)\b/i.test(question) ? "training" :
    /^(no\b|nope\b|not yet|i (haven't|have not|don't|do not|never))/i.test(question) ? "gap_confirmed" :
    /^(yes\b|i (built|used|worked|have|did|ran|managed|deployed|owned)\b)/i.test(question) ? "experience" : "question");
  if (active && kind !== "question") {
    const [note, prompt] = {
      training:["Training can help you prepare. The current fit still reflects completed work.",
        "What hands-on project could you complete to demonstrate this skill?"],
      gap_confirmed:["I’ll leave that gap open.", "Would you consider targeted training, or would you first ask how flexible the employer is?"],
      experience:["This stays in the job conversation until you review it under Add missing experience.",
        "Which project was this, and what did you personally own?"],
    }[kind];
    return {question,focus:active.id,answer:note+"\n\n"+(route?.follow_up || prompt)};
  }
  const words = question.toLowerCase().match(/[a-z0-9+#.]{3,}/g) ?? [];
  const matches = a.requirements.find(row => words.some(word =>
    row.text.toLowerCase().split(/[^a-z0-9+#.]+/).includes(word) &&
    !/^(the|for|what|how|and|can|that|with|this|from|about|are|job|role|which|does|have)$/.test(word)));
  const topic = route?.topic ?? (
    /salary|pay|location|remote|onsite|relocat|visa|authoriz|unknown|constraint/i.test(question) ? "constraints" :
    /summar|duties|responsibil|what.*role|what.*job/i.test(question) ? "summary" :
    /gap|weak|risk|missing|lack/i.test(question) ? "gap" :
    /evidence|proof|source|experience|support|that|citation/i.test(question) || matches ? "evidence" : "fit");
  const finding = topic === "gap" ? decision.top_gap : decision.decisive_reason;
  const target = topic === "evidence" ? a.requirements[route?.requirement_index ?? -1] ?? matches ??
    a.requirements.find(item => item.id === previous) : undefined;
  const focus = target ?? a.requirements.find(item => finding?.requirement_texts.includes(item.text));
  const assessment = a.assessments.find(item => item.requirement_id === focus?.id);
  const lines: string[] = [];
  let selected = focus;
  if (topic === "summary") {
    const duties = a.requirements.filter(row => ["responsibility", "required"].includes(row.category));
    selected = duties[0];
    lines.push(duties.length ? "Main duties and requirements" : "Please provide the main duties and qualifications.",
      ...duties.slice(0, 4).map(row => "• " + row.text));
  } else if (topic === "constraints") {
    const conditions = a.requirements.filter(row => ["location", "compensation", "work_authorization", "schedule"].includes(row.requirement_type));
    selected = conditions[0];
    lines.push(...conditions.map(row => "Posting — " + row.text),
      "Still to confirm — " + decision.unknowns.map(key => key.replaceAll("_", " ")).join(", "),
      decision.what_would_change);
  } else {
    if (topic === "fit") lines.push("Current fit — " + decision.signal.replaceAll("_", " "));
    if (topic !== "evidence") lines.push(finding?.explanation ?? "No decisive gap was identified.");
    if (focus && assessment) {
      lines.push("Posting — " + focus.text, assessment.explanation);
      for (const id of assessment.evidence_ids) {
        const source = a.evidence.find(item => item.id === id);
        if (source) lines.push(source.source_locator + " — “" + source.claim + "”");
      }
      if (["missing", "adjacent"].includes(assessment.status))
        lines.push(route?.follow_up || "Is any relevant work missing from your profile? If so, what did you personally deliver?");
    } else if (topic === "evidence") lines.push("Which requirement would you like to check?");
    if (!focus || !assessment || !["missing","adjacent"].includes(assessment.status)) {
      if (topic !== "evidence") lines.push(decision.what_would_change);
      if (route?.follow_up) lines.push(route.follow_up);
    }
  }
  return {question, answer: lines.join("\n\n"), focus: selected?.id};
}

export function propose(project: string, statement: string) {
  const context = project.trim().replace(/\s+/g, " ");
  const claim = statement.trim().replace(/\s+/g, " ");
  if (context.length < 3 || /^(unknown|n\/a|unsure|various|multiple|many|several)$/i.test(context))
    return {question:"Which specific project or employer was this for?"};
  if (!/^I\s+\S+\s+\S+/i.test(claim) || /\?|\b(would|could|might|never|didn't|not|learning|want to|plan to|intend to|will|planning to|going to)\b/i.test(claim))
    return {question:"What did you personally deliver? Describe one completed contribution starting with “I”."};
  const fact = "Job conversation · " + context + "\n" + claim;
  if (fact.length > 500) return {question:"Shorten the project and contribution to fit 500 characters."};
  return {fact};
}

export function compareRuns(before: FitAnalysis, after: FitAnalysis) {
  function entries(run: FitAnalysis) {
    return new Map(run.requirements.map(row => {
      const status = run.assessments.find(item => item.requirement_id === row.id);
      return [row.text, { status: status?.status ?? "unknown",
        sources: status?.evidence_ids.map(id => run.evidence.find(e => e.id === id)?.source_locator ?? id) ?? [] }];
    }));
  }
  const a = entries(before), b = entries(after);
  const changes = [];
  for (const text of new Set([...a.keys(), ...b.keys()])) {
    const old = a.get(text), current = b.get(text);
    if (JSON.stringify(old) !== JSON.stringify(current)) changes.push({
      text, from: old?.status ?? "absent", to: current?.status ?? "absent",
      previous: old?.sources ?? [], sources: current?.sources ?? [],
    });
  }
  return {from:before.decision?.signal, to:after.decision?.signal, changes};
}
