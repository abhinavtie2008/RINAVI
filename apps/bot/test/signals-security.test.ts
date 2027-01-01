import assert from "node:assert/strict";
import { test } from "node:test";
import { renderReport, type Report } from "../src/intel/facts.ts";
import { buildSecurityReport, type SecurityInput } from "../src/signals/security.ts";
import { REPO, sha } from "./fixtures/intel.ts";
import { auditReader, codeAlert, depAlert, HEAD, type SignalWorld } from "./fixtures/signals.ts";

const build = (world: Partial<SignalWorld> = {}, input: Partial<SecurityInput> = {}) =>
  buildSecurityReport({
    reader: auditReader(world),
    repository: REPO,
    branch: "main",
    workflows: [],
    codacy: { status: "not_run", note: "live reads are off" },
    now: new Date("2026-12-31T00:00:00Z"),
    ...input,
  });
const section = (report: Report, id: string) => report.sections.find((s) => s.id === id)!;
const text = (report: Report, id: string) => {
  const s = section(report, id);
  return [s.status, s.note ?? "", ...s.facts.map((f) => f.text)].join("\n");
};
const line = (report: Report, tool: string) =>
  section(report, "coverage").facts.find((f) => f.text.startsWith(`${tool}:`))!.text;
const noCleanClaim = (report: Report) =>
  assert.doesNotMatch(renderReport(report), /\b(is|appears|looks) (secure|clean|safe)\b|no vulnerabilities/i);

test("absent scanners are shown as not configured, not as passing", async () => {
  const report = await build();
  assert.match(line(report, "Scorecard"), /not configured/);
  assert.match(line(report, "zizmor"), /not configured/);
  assert.match(line(report, "Codacy"), /not run/);
  assert.match(line(report, "Secret scanning"), /not read/);
  assert.match(text(report, "high"), /not covered: .*Scorecard/i);
  noCleanClaim(report);
});

test("a configured scanner with no analysis is not run", async () => {
  const report = await build({ analyses: [] }, { workflows: ["uses: ossf/scorecard-action@abc"] });
  assert.match(line(report, "Scorecard"), /not run/);
  assert.equal(section(report, "high").status, "unknown");
});

test("stale, partial, failed and unreadable scans are never an empty result", async () => {
  const cases: Array<[Partial<SignalWorld>, string, RegExp]> = [
    [{ analyses: [{ tool: "CodeQL", category: "js", commitSha: sha("b"), error: "" }] }, "CodeQL", /stale/],
    [{ analyses: [{ tool: "CodeQL", category: "js", commitSha: HEAD, error: "boom" }] }, "CodeQL", /partial/],
    [{ truncated: ["codeAlerts"] }, "CodeQL", /partial/],
    [{ truncated: ["depAlerts"] }, "Dependabot alerts", /partial/],
    [{ failing: ["analyses"] }, "CodeQL", /unknown/],
    [{ failing: ["codeAlerts"] }, "CodeQL", /unknown/],
    [{ failing: ["depAlerts"] }, "Dependabot alerts", /unknown/],
    [{ failing: ["branches"] }, "CodeQL", /unknown/],
  ];
  for (const [world, tool, expected] of cases) {
    const report = await build(world);
    assert.match(line(report, tool), expected, JSON.stringify(world));
    assert.equal(section(report, "critical").status, "unknown", JSON.stringify(world));
    noCleanClaim(report);
  }
});

test("alerts are grouped by severity with source severity, state, age, link and remediation", async () => {
  const report = await build({
    codeAlerts: [codeAlert(1), codeAlert(2, { securitySeverity: "", severity: "warning" })],
    depAlerts: [depAlert(5, { severity: "critical" })],
  });
  const high = text(report, "high");
  assert.match(high, /codeql:1\b/);
  assert.match(high, /source severity: `high`/);
  assert.match(high, /state: `open`/);
  assert.match(high, /first seen 30 days ago/);
  assert.match(text(report, "medium"), /codeql:2\b.*source severity: `warning`/s);
  assert.match(text(report, "critical"), /dependabot:5\b.*first seen 10 days ago/s);
  const evidence = section(report, "critical").facts[0]!.evidence.map((e) => e.url);
  assert.ok(evidence.includes(`https://github.com/${REPO}/security/dependabot/5`));
  assert.ok(evidence.includes("https://github.com/advisories/GHSA-aaaa-bbbb-cccc"));
});

test("an alert listed twice appears once, and differing severities are both kept", async () => {
  const report = await build({ codeAlerts: [codeAlert(1, { securitySeverity: "low" }), codeAlert(1)] });
  const all = ["critical", "high", "medium", "low", "unknown"].map((id) => text(report, id)).join("\n");
  assert.equal(all.split("codeql:1 ").length - 1, 1);
  assert.match(text(report, "high"), /conflicting.*low.*high|conflicting.*high.*low/);
});

test("an unrecognised severity stays unknown, and hostile titles are inert", async () => {
  const report = await build({
    codeAlerts: [codeAlert(1, { securitySeverity: "", severity: "weird", title: "[x](http://evil) @everyone" })],
  });
  assert.match(text(report, "unknown"), /source severity: `?weird/);
  assert.doesNotMatch(renderReport(report).replace(/`[^`\n]*`/g, ""), /evil|@everyone/);
});
