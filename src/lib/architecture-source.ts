import { readFile } from "node:fs/promises";
import path from "node:path";

export interface ArchitectureDiagrams {
  executive: string;
  engineering: string;
}

/** The page is prerendered from the canonical HLD; diagrams have one source of truth. */
export async function readArchitectureDiagrams(): Promise<ArchitectureDiagrams> {
  const document = await readFile(path.join(process.cwd(), "docs/ARCHITECTURE.md"), "utf8");
  const diagrams = [...document.matchAll(/```mermaid\s*\n([\s\S]*?)```/g)];
  if (diagrams.length < 2) throw new Error("The architecture HLD needs executive and engineering diagrams.");
  return { executive: diagrams[0][1].trim(), engineering: diagrams[1][1].trim() };
}
