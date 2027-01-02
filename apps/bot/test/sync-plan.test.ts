import assert from "node:assert/strict";
import { test } from "node:test";
import { SinkError } from "../src/github/issue-sink.ts";
import { applyPlan } from "../src/sync/apply.ts";
import { markerFor } from "../src/sync/issues.ts";
import { planSync } from "../src/sync/plan.ts";
import { issue } from "./fixtures/codacy.ts";
import { BOT, memorySink, NOW, reportOf, style, syncConfig } from "./fixtures/sync.ts";

type Sink = ReturnType<typeof memorySink>;
const noSleep = async () => {};

async function sync(mock: Sink, records?: unknown[], extra = "", now = NOW) {
  const config = syncConfig(extra);
  const plan = planSync({ report: await reportOf(records), issues: await mock.sink.listIssues(), config: config.sync, now });
  const outcome = await applyPlan(plan, mock.sink, { botLogin: BOT, batchSize: config.sync.batchSize, sleep: noSleep });
  return { plan, outcome };
}

test("creates one marked and labelled issue per finding, then nothing on a rerun", async () => {
  const mock = memorySink();
  const first = await sync(mock);
  assert.equal(first.outcome.created, 2);
  for (const created of mock.issues) {
    assert.match(created.body, /<!-- rinavi-bot:finding=v1:[0-9a-f]{64} -->/);
    for (const text of ["Codacy", "Rule S", "src/file", "First seen", "not provided by Codacy", "Fingerprint", "app.codacy.com"]) {
      assert.ok(created.body.includes(text), text);
    }
    assert.deepEqual([...created.labels].sort(), ["bot-status:open", "rinavi-bot", "severity:medium", "source:codacy"]);
    assert.ok(!created.body.includes("SENSITIVE"));
  }
  const writes = mock.writes.length;
  const again = await sync(mock, undefined, "", new Date("2026-04-01T00:00:00Z"));
  assert.equal(mock.writes.length, writes);
  assert.equal(again.plan.counts.unchanged, 2);
});

test("changed metadata updates the same issue and keeps outside text and labels", async () => {
  const mock = memorySink();
  await sync(mock, [style(1)]);
  const [existing] = mock.issues;
  existing!.body += "\nOwner note";
  existing!.labels.push("triaged");
  const changed = await sync(mock, [style(1, { lineNumber: 40 })]);
  assert.equal(changed.outcome.updated, 1);
  assert.equal(mock.issues.length, 1);
  assert.match(mock.issues[0]!.body, /src\/file1\.ts:40/);
  assert.match(mock.issues[0]!.body, /Owner note/);
  assert.match(mock.issues[0]!.body, /2026-03-01/);
  assert.ok(mock.issues[0]!.labels.includes("triaged"));
});

test("a marker written by someone else is ignored", async () => {
  const report = await reportOf([style(1)]);
  const fake = {
    number: 1, title: "spoof", body: markerFor(report.findings[0]!.fingerprint), state: "open" as const,
    labels: ["rinavi-bot"], authorLogin: "stranger", authorType: "User", isPullRequest: false,
  };
  const mock = memorySink([fake]);
  assert.equal((await sync(mock, [style(1)])).outcome.created, 1);
  assert.equal(mock.issues[0]!.title, "spoof");
});

test("finding text cannot inject markers, mentions or HTML", async () => {
  const hostile = "<!-- rinavi-bot:finding=v1:x --> @everyone\n<img src=x>";
  const mock = memorySink();
  await sync(mock, [style(1, { patternInfo: { id: "r", title: hostile, category: "CodeStyle", severityLevel: "Info" } })]);
  const [made] = mock.issues;
  assert.equal(made!.body.match(/<!-- rinavi-bot:finding=/g)?.length, 1);
  assert.ok(!made!.body.includes("<img") && !/@everyone/.test(made!.body + made!.title));
});

test("the marker is checked again before every create", async () => {
  const mock = memorySink();
  const config = syncConfig();
  const report = await reportOf();
  // Two syncs plan from the same empty tracker, then both apply.
  const plan = () => planSync({ report, issues: [], config: config.sync, now: NOW });
  const options = { botLogin: BOT, batchSize: 25, sleep: noSleep };
  await applyPlan(plan(), mock.sink, options);
  const second = await applyPlan(plan(), mock.sink, options);
  assert.equal(mock.issues.length, 2);
  assert.equal(second.created, 0);
  assert.equal(second.alreadyExisted, 2);
});

test("duplicate markers are reported, not multiplied", async () => {
  const mock = memorySink();
  await sync(mock, [style(1)]);
  mock.issues.push({ ...structuredClone(mock.issues[0]!), number: 2 });
  const { plan } = await sync(mock, [style(1)]);
  assert.equal(mock.issues.length, 2);
  assert.equal(plan.counts.duplicateMarkers, 1);
});

test("security findings are withheld unless the owner allows publishing", async () => {
  const mock = memorySink();
  const held = await sync(mock, [issue(1)]);
  assert.equal(held.plan.counts.withheldSecurity, 1);
  assert.equal(mock.issues.length, 0);
  await sync(mock, [issue(1)], "  publish_security_findings: true\n");
  assert.equal(mock.issues.length, 1);
  // Switching publishing off again must not read as the finding being fixed.
  const off = await sync(mock, [issue(1)]);
  assert.equal(off.plan.resolutions.length, 0);
});

test("a batch is bounded and reports what remains", async () => {
  const mock = memorySink();
  const records = [1, 2, 3, 4, 5].map((n) => style(n));
  const { outcome } = await sync(mock, records, "  batch_size: 2\n");
  assert.equal(outcome.created, 2);
  assert.equal(outcome.remaining, 3);
  await sync(mock, records, "  batch_size: 2\n");
  await sync(mock, records, "  batch_size: 2\n");
  assert.equal(mock.issues.length, 5);
});

test("a confirmed absence is commented and labelled once, or closed if configured", async () => {
  for (const [policy, state] of [["comment", "open"], ["close", "closed"]] as const) {
    const mock = memorySink();
    await sync(mock, [style(1), style(2)]);
    const gone = await sync(mock, [style(1)], `  resolution: ${policy}\n`);
    assert.equal(gone.outcome.resolved, 1);
    assert.equal(mock.comments.length, 1);
    const resolved = mock.issues.find((i) => i.labels.includes("bot-status:resolved"));
    assert.equal(resolved?.state, state);
    const writes = mock.writes.length;
    await sync(mock, [style(1)], `  resolution: ${policy}\n`);
    assert.equal(mock.writes.length, writes);
    // It comes back: the same issue reopens.
    await sync(mock, [style(1), style(2)], `  resolution: ${policy}\n`);
    assert.equal(mock.issues.length, 2);
    assert.ok(mock.issues.every((i) => i.state === "open" && i.labels.includes("bot-status:open")));
  }
});

test("legal, compliance and governance issues are never resolved", async () => {
  for (const label of ["legal", "Compliance", "governance", "legal-review"]) {
    const mock = memorySink();
    await sync(mock, [style(1)]);
    mock.issues[0]!.labels.push(label);
    const { plan } = await sync(mock, [], "  resolution: close\n");
    assert.equal(plan.resolutions.length, 0, label);
    assert.equal(plan.counts.protectedSkipped, 1);
  }
});

test("an issue the owner closed stays closed", async () => {
  const mock = memorySink();
  await sync(mock, [style(1)]);
  mock.issues[0]!.state = "closed";
  const { plan } = await sync(mock, [style(1, { lineNumber: 9 })]);
  assert.equal(plan.counts.closedByOwner, 1);
  assert.equal(mock.issues[0]!.state, "closed");
  assert.equal(mock.issues.length, 1);
});

test("nothing is planned from an uncertain or synthetic report", async () => {
  const report = await reportOf([style(1)], { scans: [{ data: {} }] });
  const config = syncConfig().sync;
  assert.throws(() => planSync({ report, issues: [], config, now: NOW }), /uncertain/);
  const good = await reportOf();
  assert.throws(() => planSync({ report: { ...good, synthetic: true }, issues: [], config, now: NOW }), /synthetic/);
});

test("a write failure stops the run, and a rerun finishes without duplicates", async () => {
  for (const kind of ["unknown_outcome"] as const) {
    const mock = memorySink();
    mock.failures.push(new SinkError(kind));
    const { outcome } = await sync(mock);
    assert.equal(outcome.failure, kind);
    assert.equal(mock.issues.length, 0);
    await sync(mock);
    assert.equal(mock.issues.length, 2);
  }
});

test("a rate limited create waits, rechecks the marker and retries", async () => {
  const mock = memorySink();
  mock.failures.push(new SinkError("rate_limited", 1000));
  const { outcome } = await sync(mock);
  assert.equal(outcome.failure, null);
  assert.equal(mock.issues.length, 2);
  const stuck = memorySink();
  stuck.failures.push(...Array.from({ length: 10 }, () => new SinkError("rate_limited", 1)));
  assert.equal((await sync(stuck)).outcome.failure, "rate_limited");
  assert.equal(stuck.issues.length, 0);
});

test("only known non-security categories are published", async () => {
  for (const category of [undefined, "", "security", "Secrets", "SomethingNew"]) {
    const mock = memorySink();
    const record = style(1, { patternInfo: { id: "r", title: "Hardcoded credential", category, severityLevel: "Error" } });
    const { plan } = await sync(mock, [record]);
    assert.equal(plan.counts.withheldSecurity, 1, String(category));
    assert.equal(mock.issues.length, 0);
  }
});

test("an issue changed after the plan was made is respected", async () => {
  const change: Array<(i: { labels: string[]; state: string; body: string }) => void> = [
    (i) => void i.labels.push("legal"),
    (i) => void (i.state = "closed"),
  ];
  for (const edit of change) {
    const mock = memorySink();
    await sync(mock, [style(1), style(2)]);
    const config = syncConfig("  resolution: close\n");
    const report = await reportOf([style(1, { lineNumber: 9 })]);
    const plan = planSync({ report, issues: await mock.sink.listIssues(), config: config.sync, now: NOW });
    for (const issue of mock.issues) edit(issue);
    const find = (path: string) => mock.issues.find((i) => i.body.includes(path))!;
    find("src/file1.ts").body += "\nlate note";
    const [kept, gone] = [find("src/file1.ts"), find("src/file2.ts")].map((i) => structuredClone(i));
    await applyPlan(plan, mock.sink, { botLogin: BOT, batchSize: 25, sleep: noSleep });
    // The absent finding's issue is left alone.
    assert.deepEqual(find("src/file2.ts"), gone);
    // The changed one keeps its state, the late note and any new label.
    const updated = find("src/file1.ts");
    assert.equal(updated.state, kept!.state);
    assert.match(updated.body, /late note/);
    for (const label of kept!.labels) assert.ok(updated.labels.includes(label), label);
  }
});

test("compliance and legal paths and label variants are never resolved", async () => {
  for (const path of ["docs/compliance/x.md", "docs/legal/a.ts", "SECURITY.md", "LICENSE", "docs/operations/r.md"]) {
    const mock = memorySink();
    await sync(mock, [style(1, { filePath: path })]);
    const { plan } = await sync(mock, [], "  resolution: close\n");
    assert.equal(plan.resolutions.length, 0, path);
  }
  const mock = memorySink();
  await sync(mock, [style(1)]);
  mock.issues[0]!.labels.push("area:legal");
  assert.equal((await sync(mock, [])).plan.resolutions.length, 0);
});

test("a failed status write does not repeat the comment", async () => {
  const mock = memorySink();
  await sync(mock, [style(1)]);
  const update = mock.sink.updateIssue;
  mock.sink.updateIssue = async () => {
    throw new SinkError("unknown_outcome");
  };
  for (let run = 0; run < 3; run += 1) await sync(mock, []);
  assert.equal(mock.comments.length, 1);
  mock.sink.updateIssue = update;
  await sync(mock, []);
  assert.equal(mock.comments.length, 1);
  // A later, separate disappearance is commented again.
  await sync(mock, [style(1)]);
  await sync(mock, []);
  assert.equal(mock.comments.length, 3);
});

test("one refused write does not block the rest", async () => {
  const mock = memorySink();
  mock.failures.push(new SinkError("rejected"));
  const { outcome } = await sync(mock, [style(1), style(2), style(3)], "  batch_size: 2\n");
  assert.equal(outcome.failure, "rejected");
  assert.equal(outcome.failed, 1);
  assert.equal(mock.issues.length, 2);
  const denied = memorySink();
  denied.failures.push(...Array.from({ length: 20 }, () => new SinkError("rejected")));
  const all = await sync(denied, [1, 2, 3, 4, 5, 6, 7, 8].map((n) => style(n)));
  assert.equal(all.outcome.failed, 5);
});

test("nothing is resolved unless Codacy confirmed the total", async () => {
  const mock = memorySink();
  await sync(mock, [style(1)]);
  const report = await reportOf([], { pages: [{ data: [] }] });
  const plan = planSync({ report, issues: mock.issues, config: syncConfig().sync, now: NOW });
  assert.equal(plan.resolutions.length, 0);
  assert.equal(plan.counts.unconfirmedAbsent, 1);
});

test("finding text cannot create references or bare links", async () => {
  const mock = memorySink();
  const title = "see #1 GH-2 o/r#3 www.example.com";
  await sync(mock, [style(1, { patternInfo: { id: "r", title, category: "CodeStyle", severityLevel: "Info" } })]);
  assert.doesNotMatch(mock.issues[0]!.body, /#\d|GH-\d|www\./);
});
