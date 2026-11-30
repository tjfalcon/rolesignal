import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRoadmapSnapshot, fallbackRoadmap, parseCoreOrder, roadmapDiagram, shouldRefreshRoadmap,
} from "../src/lib/architecture-roadmap.ts";

const plan = { number: 41, title: "Core plan", body: "- [ ] #42 Foundation\n- [x] #37 Fit\n- [ ] #99 New work\n- [ ] #42 Duplicate" };
const issue = (number, title, state = "open", labels = []) => ({ number, title, state, labels });

test("core sequence follows the current GitHub checklist and discovers new issues", () => {
  const result = buildRoadmapSnapshot([
    issue(42, "Foundation"), issue(37, "Fit", "closed"), issue(99, "New core feature"),
    issue(100, "New backlog item"), { ...issue(101, "PR"), pull_request: {} },
  ], plan, "2026-11-30T12:00:00Z");
  assert.deepEqual(result.coreOrder, [42, 37, 99]);
  assert.equal(result.issues.find(i => i.number === 99).track, "core");
  assert.equal(result.issues.find(i => i.number === 100).track, "other");
  assert.equal(result.issues.some(i => i.number === 101), false);
  assert.equal(result.issues.find(i => i.number === 37).implementation, "review-required");
  assert.equal(result.source, "github");
});

test("GitHub status is distinct from implementation and in-progress requires a label", () => {
  const result = buildRoadmapSnapshot([
    issue(31, "Agent"), issue(42, "Foundation", "open", [{ name: "in-progress" }]),
    issue(35, "Pipeline"), issue(102, "Future work", "open", ["deferred"]),
  ], plan, "2026-11-30T12:00:00Z");
  assert.equal(result.issues.find(i => i.number === 31).implementation, "partial");
  assert.equal(result.issues.find(i => i.number === 31).inProgress, false);
  assert.equal(result.issues.find(i => i.number === 42).inProgress, true);
  assert.equal(result.issues.find(i => i.number === 35).track, "deferred");
  assert.equal(result.issues.find(i => i.number === 102).track, "deferred");
});

test("bounded missing metadata and fallback remain visibly unverified", () => {
  const result = buildRoadmapSnapshot([], plan, "2026-11-30T12:00:00Z", true);
  assert.equal(result.issues.find(i => i.number === 99).state, "unknown");
  assert.equal(result.truncated, true);
  assert.equal(fallbackRoadmap().source, "fallback");
  assert.equal(fallbackRoadmap().fetchedAt, null);
  assert.throws(() => buildRoadmapSnapshot({}, plan, "now"));
  assert.deepEqual(parseCoreOrder("not a checklist #42"), []);
});

test("untrusted titles cannot insert Mermaid nodes or external links", () => {
  const result = buildRoadmapSnapshot([issue(42, 'Bad"] --> evil["<script>')], plan, "2026-11-30T12:00:00Z");
  assert.equal(result.issues[0].url, "https://github.com/tjfalcon/rolesignal/issues/42");
  const diagram = roadmapDiagram([result.issues[0]], true);
  assert.ok(diagram.includes("&quot;"));
  assert.ok(diagram.includes("&lt;script&gt;"));
  assert.ok(!diagram.includes('<script>'));
  assert.ok(!diagram.includes('"] --> evil["'));
});

test("refreshes are limited to an active visible view and one-hour intervals", () => {
  assert.equal(shouldRefreshRoadmap(true, true, 0, 100), true);
  assert.equal(shouldRefreshRoadmap(false, true, 0, 100), false);
  assert.equal(shouldRefreshRoadmap(true, false, 0, 100), false);
  assert.equal(shouldRefreshRoadmap(true, true, 100, 3_600_099), false);
  assert.equal(shouldRefreshRoadmap(true, true, 100, 3_600_100), true);
});
