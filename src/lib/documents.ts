export type Block = { locator: string; text: string };

export async function extractDocument(file: File, origin: string, local: boolean): Promise<Block[]> {
  const kind = file.name.split(".").pop()?.toLowerCase();
  if (file.size > 2_000_000) throw new Error("Choose a file under 2 MB.");
  if (kind === "txt") {
    const value = new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer());
    if (!value.trim() || value.includes("\0") || value.length > 30000)
      throw new Error("Use readable UTF-8 text up to 30,000 characters.");
    return value.split(/\r\n?|\n/).map((text,i) => ({locator:"Line " + (i+1), text:text.trim()}))
      .filter(block => block.text);
  }
  if (!local || !["pdf","docx"].includes(kind ?? ""))
    throw new Error("Choose TXT, or use the local workspace for PDF and DOCX.");
  const response = await fetch(origin + "/v1/local/extract/" + kind, {
    method:"POST", body:file, redirect:"error", signal:AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(response.status === 403 ? "Enable local drafts on the API." :
    "Could not read the file. Try an unlocked, text-based document or paste its text.");
  return response.json();
}
