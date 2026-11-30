import { buildRoadmapSnapshot, fallbackRoadmap } from "@/lib/architecture-roadmap";

// ISR shares a bounded public snapshot across visitors. No browser GitHub credentials or polling upstream.
export const dynamic = "force-static";
export const revalidate = 3600;

const API = "https://api.github.com/repos/tjfalcon/rolesignal";
const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };

export async function GET() {
  try {
    const responses = await Promise.all([
      fetch(`${API}/issues?state=all&per_page=100&sort=updated&direction=desc`, {
        headers, cache: "no-store", signal: AbortSignal.timeout(8_000),
      }),
      fetch(`${API}/issues/41`, {
        headers, cache: "no-store", signal: AbortSignal.timeout(8_000),
      }),
    ]);
    if (responses.some(response => !response.ok)) throw new Error("GitHub unavailable");
    const [issues, plan] = await Promise.all(responses.map(response => response.json()));
    const dates = responses.map(response => Date.parse(response.headers.get("date") ?? ""));
    const oldest = dates.every(Number.isFinite) ? new Date(Math.min(...dates)).toISOString() : new Date().toISOString();
    const snapshot = buildRoadmapSnapshot(issues, plan, oldest, /rel="next"/.test(responses[0].headers.get("link") ?? ""));
    return Response.json(snapshot);
  } catch {
    // This successful ISR response also caches failures, avoiding repeated rate-limit/timeout requests.
    return Response.json(fallbackRoadmap());
  }
}
