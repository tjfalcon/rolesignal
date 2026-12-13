export type Technology = {
  row:number; category:string; skill:string; years:string; level:string;
  notes:string; project:string; selected:boolean;
};

const headers = ["Category", "Technology or skill", "Years of experience", "Level", "Notes"];

export function parseTable(input: string): Technology[] {
  if (input.length > 200000) throw new Error("Import at most 200,000 characters.");
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const separator = text.split("\n",1)[0].includes("\t") ? "\t" : ",";
  const records:string[][] = [];
  let fields:string[] = [], cell = "", quoted = false;
  for (let i=0; i<text.length; i++) {
    const c = text[i];
    if (c === '"' && quoted && text[i+1] === '"') { cell += '"'; i++; }
    else if (c === '"' && (quoted || !cell)) quoted = !quoted;
    else if (!quoted && (c === separator || c === "\n")) {
      fields.push(cell); cell = "";
      if (c === "\n") { records.push(fields); fields = []; }
    } else cell += c;
  }
  if (quoted) throw new Error("Unclosed quoted field. Copy the full rows again.");
  records.push([...fields,cell]);
  if (!headers.every((name,i)=>records[0][i]?.trim().toLowerCase() === name.toLowerCase()))
    throw new Error("Include the header row from technology-experience, columns A through E.");
  const rows: Technology[] = [];
  records.slice(1).forEach((values,index)=>{
    if (!values.some(v=>v.trim())) return;
    const [category, skill, years="", level="", notes=""] = values;
    if (!skill?.trim() || values.length > 5) throw new Error("Check the five columns in row "+(index+2)+".");
    rows.push({row:index+2, category, skill, years, level, notes, project:"", selected:false});
  });
  if (!rows.length || rows.length > 500) throw new Error("Include 1–500 data rows.");
  return rows;
}

export function technologyFacts(rows:Technology[], draft:string[]) {
  const selected = rows.filter(r=>r.selected);
  if (!selected.length) throw new Error("Check at least one reviewed skill.");
  const next = [...draft];
  const seen = new Set<string>();
  for (const row of selected) {
    const name = row.skill.trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) throw new Error("Choose one row per named skill.");
    seen.add(key);
    if (!row.project.trim() || row.notes.trim().split(/\s+/).length < 3 ||
      row.notes.trim().toLowerCase() === key)
      throw new Error("Row "+row.row+" needs a project and a note describing your actual contribution.");
    const locator = "Technology Experience · Row " + row.row + " · " + row.project.trim();
    const detail = [name, row.years.trim() && "Years reported: "+row.years.trim(),
      row.level.trim() && "Level reported: "+row.level.trim(), row.notes.trim()].filter(Boolean).join(" · ");
    const fact = locator.replace(/[\r\n]+/g," ")+"\n"+detail.replace(/[\r\n]+/g," ");
    if (fact.length > 500) throw new Error("Shorten the note in row "+row.row+".");
    const previous = next.findIndex(f=>f.startsWith("Technology Experience · Row "+row.row+" · "));
    if (previous < 0) next.push(fact);
    else next[previous] = fact;
  }
  if (next.length > 100) throw new Error("Select fewer rows. The local draft holds 100 facts.");
  return next;
}
