import type { FitAnalysis } from "../components/analyzer";

export type Route = {
  topic: "summary" | "fit" | "gap" | "constraints" | "evidence";
  requirement_index: number | null;
};
export type Exchange = { question: string; answer: string; focus?: string };

export function explain(a: FitAnalysis, question: string, previous?: string, route?: Route): Exchange {
  const decision = a.decision!;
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
        lines.push("Which project demonstrates this, and what did you personally deliver?");
    } else if (topic === "evidence") lines.push("Which requirement would you like to check?");
    if (topic !== "evidence") lines.push(decision.what_would_change);
  }
  return {question, answer: lines.join("\n\n"), focus: selected?.id};
}
