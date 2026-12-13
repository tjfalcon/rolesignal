import type { Block } from "./documents";

export type Kind = "Role" | "Project" | "Claim" | "Skill use" | "Reference";
export type Proposal = Block & {
  kind: Kind; skills: string[]; selected: boolean; conflict: boolean; duplicate: boolean;
  dates: string; level: string; source: string; confirmed: boolean;
};

const normalize = (s: string) => s.toLowerCase().replace(/^[•*\s-]+|[.\s]+$/g,"").replace(/\s+/g," ");
const action = /\b(built|created|shipped|delivered|owned|designed|implemented|maintained|used|managed|deployed|led|developed|operated|wrote|migrated|integrated|improved|reduced|tested|launched|supported|automated|architected|configured|optimized)\b/i;
const year = /\b(?:19|20)\d\d\b/g;
const key = (text: string) => normalize(text).replace(/\d+/g, "#");

export function proposeResume(blocks: Block[], source: string, existing: string[],
                              detect: (text: string) => string[]): Proposal[] {
  const seen = new Set(existing.map(normalize));
  const variants = new Map<string,Set<string>>();
  for (const text of [...existing, ...blocks.map(b => b.text)]) {
    const values = variants.get(key(text)) ?? new Set<string>();
    values.add(normalize(text));
    variants.set(key(text), values);
  }
  return blocks.map(block => {
    const {text} = block;
    const skills = detect(text);
    const kind: Kind = /@|https?:\/\//i.test(text) ? "Reference" :
      /^projects?\b/i.test(text) ? "Project" :
      action.test(text) ? (skills.length ? "Skill use" : "Claim") :
      /\b(engineer|developer|designer|manager|director|architect|analyst|consultant)\b/i.test(text)
        ? "Role" : "Reference";
    const duplicate = seen.has(normalize(text));
    seen.add(normalize(text));
    return {...block, source, skills, kind, selected:false, duplicate,
      conflict:(variants.get(key(text))?.size ?? 0) > 1, confirmed:false,
      dates:kind === "Role" ? (text.match(year) ?? []).join(", ") : "", level:""};
  });
}

export function resumeFact(row: Proposal): string | undefined {
  if (row.kind !== "Claim" && row.kind !== "Skill use") return;
  if (!action.test(row.text) || /@|https?:\/\/|\b(?:never|not|didn't)\b/i.test(row.text)) return;
  return ["Résumé", row.source, row.locator, row.kind].join(" · ") + "\n" + row.text;
}

export function reviewedVersion(rows: Proposal[], draft: string[]) {
  const selected = rows.filter(row => row.selected);
  if (!selected.length) throw new Error("Select at least one reviewed row.");
  const next = [...draft];
  const seen = new Set(next.map(fact => normalize(fact.split("\n").at(-1)!)));
  for (const row of selected) {
    if (row.duplicate || seen.has(normalize(row.text))) throw new Error("Remove duplicate selections.");
    if (draft.some(f => key(f.split("\n").at(-1)!) === key(row.text)))
      throw new Error("Remove the conflicting draft entry before replacing it.");
    if (row.conflict && !row.confirmed) throw new Error("Resolve conflicting values before saving.");
    if (selected.some(other => other !== row && key(other.text) === key(row.text)))
      throw new Error("Choose only one version of conflicting evidence.");
    const fact = resumeFact(row);
    if (row.kind === "Claim" || row.kind === "Skill use") {
      if (!fact) throw new Error("Select only completed contributions as evidence.");
      if (fact.length > 500) throw new Error("Shorten this entry in the original document and retry.");
      next.push(fact);
      seen.add(normalize(row.text));
    }
  }
  if (next.length > 100) throw new Error("Choose fewer claims. A local draft holds 100 facts.");
  return {items:selected.map(row => ({...row, skills:[...row.skills]})), facts:next};
}
