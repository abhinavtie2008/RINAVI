import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { Report } from "../src/intel/facts.ts";
import { safeOutDir } from "../src/intel/out.ts";
import { runCli } from "../src/run.ts";
import { auditDocs, type DocsInput, readDocs } from "../src/signals/docs.ts";
import { fakeReader, pr, REPO, sha, world } from "./fixtures/intel.ts";
import { auditReader, HEAD } from "./fixtures/signals.ts";

const CONFIG = new URL("../../../.github/rinavi-bot.yml", import.meta.url).pathname;

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "docs-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}
const audit = (files: Record<string, string>, over: Partial<DocsInput> = {}) => {
  const root = repo(files);
  return auditDocs({ root, docs: readDocs(root), repository: REPO, commitSha: HEAD, ...over });
};
const section = (report: Report, id: string) => report.sections.find((s) => s.id === id)!;
const text = (report: Report, id: string) => {
  const s = section(report, id);
  return [s.status, s.note ?? "", ...s.facts.map((f) => f.text)].join("\n");
};

test("broken links come from the repository's own checker", async () => {
  const files = { "docs/a.md": "[x](missing.md)\n" };
  const broken = await audit(files, { linkReport: "docs/a.md:1: broken link -> missing.md\n\n1 broken link(s) in 1 Markdown files.\n" });
  assert.match(text(broken, "links"), /docs\/a\.md.*missing\.md/);
  assert.match(section(broken, "links").facts[0]!.evidence[0]!.url, /docs\/a\.md#L1/);
  assert.equal(section(await audit(files, { linkReport: "All relative links resolve in 1 Markdown files.\n" }), "links").status, "none");
  for (const linkReport of [undefined, "", "Traceback (most recent call last):\n"]) {
    assert.equal(section(await audit(files, linkReport === undefined ? {} : { linkReport }), "links").status, "unknown");
  }
});

test("unknown commits and branches are reported, and not checked without a reader", async () => {
  const files = {
    "docs/a.md": `Migration \`b7e4f1a2c9d3\`, image \`3cefb025cb09\`.\nThe commit added migration \`a51cf575109b\`.\nSee commits \`abc1234\`, \`def5678\` and https://github.com/${REPO}/tree/gone-branch/docs\n`,
  };
  const report = await audit(files, { reader: auditReader({ commits: ["abc1234"] }) });
  assert.match(text(report, "references"), /def5678/);
  assert.doesNotMatch(text(report, "references"), /b7e4f1a|3cefb025|a51cf575/);
  assert.doesNotMatch(text(report, "references"), /abc1234/);
  assert.match(text(report, "references"), /gone-branch/);
  assert.equal(section(await audit(files), "references").status, "unknown");
  assert.equal(section(await audit(files, { reader: auditReader({ failing: ["commits"] }) }), "references").status, "unknown");
});

test("paths that no longer exist and ADR clashes are flagged", async () => {
  const report = await audit({
    "docs/a.md": "Run `scripts/gone.py` and `scripts/here.py`; see ADR-0009.\nCopy to `docs/x-YYYY-MM-DD.md` or `catalog/services/.../a.json`.\n",
    "scripts/here.py": "",
    "docs/architecture/decisions/0001-a.md": "# ADR-0001\n",
    "docs/architecture/decisions/0001-b.md": "# ADR-0001\n",
  });
  assert.match(text(report, "drift"), /scripts\/gone\.py/);
  assert.doesNotMatch(text(report, "drift"), /here\.py|YYYY|\.\.\./);
  assert.match(text(report, "architecture"), /ADR-0001.*two/i);
  assert.match(text(report, "architecture"), /ADR-0009/);
});

test("disagreeing legal documents are flagged with both lines and left unchanged", async () => {
  const files = {
    "docs/compliance/retention.md": "| `sessions` | 7 days from issue |\n",
    "docs/compliance/notice.md": "Your session token expires after 30 days.\n",
    "docs/planning/list.md": "- [ ] **83. Legal review**\n",
    "docs/compliance/plan.md": "Item 83 is signed off.\nNothing runs until item 83 is signed off.\n",
  };
  const root = repo(files);
  const report = await auditDocs({ root, docs: readDocs(root), repository: REPO, commitSha: HEAD });
  const governance = section(report, "governance");
  const retention = governance.facts.find((f) => /session lifetime/i.test(f.text))!;
  assert.equal(retention.evidence.length, 2);
  assert.ok(retention.evidence.every((e) => /#L1-L1$/.test(e.url)));
  assert.match(retention.text, /7 days.*30 days|30 days.*7 days/);
  const gate = governance.facts.filter((f) => /item 83/i.test(f.text));
  assert.equal(gate.length, 1);
  assert.match(text(report, "governance"), /owner review/i);
  for (const [path, content] of Object.entries(files)) assert.equal(readFileSync(join(root, path), "utf8"), content);
});

test("agreeing documents are not flagged, and that is not called compliance", async () => {
  const report = await audit({
    "docs/compliance/a.md": "Session TTL is 7 days.\n",
    "docs/compliance/b.md": "| `sessions` | 7 days; 4 hours for invites |\n",
  });
  assert.equal(section(report, "governance").status, "none");
  assert.match(text(report, "governance"), /not proof/i);
});

test("a code change without changelog or test evidence is noted", async () => {
  const reader = fakeReader(world({ pulls: [pr(7)], files: [{ path: "backend/app/x.py", status: "modified" }] }));
  const report = await audit({}, { pull: { reader, number: 7 } });
  assert.match(text(report, "evidence"), /CHANGELOG/);
  assert.match(text(report, "evidence"), /no test file/i);
  assert.equal(section(await audit({}), "evidence").status, "unknown");
});

test("the checkout's commit is read from loose or packed refs", async () => {
  const out = mkdtempSync(join(tmpdir(), "out-"));
  const loose = { ".git/HEAD": "ref: refs/heads/x\n", ".git/refs/heads/x": `${HEAD}\n` };
  const packed = { ".git/HEAD": "ref: refs/heads/x\n", ".git/packed-refs": `# pack\n${HEAD} refs/heads/x\n` };
  for (const files of [loose, packed]) {
    const result = await runCli(["docs-audit", "--out", out], CONFIG, { env: {}, checkout: repo(files) });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, new RegExp(HEAD));
  }
});

test("the Bot will not write its report onto protected paths", async () => {
  const root = repo({ "docs/compliance/report.md": "keep\n" });
  symlinkSync(join(root, "docs/compliance"), join(root, "sneaky"));
  for (const out of ["docs/compliance", "docs/compliance/new", "sneaky", "docs/operations", ".github", "apps/bot/src", "docs", "."]) {
    assert.equal(safeOutDir(join(root, out), root), false, out);
  }
  assert.equal(safeOutDir(join(root, "apps/bot/bot-report"), root), true);
  assert.equal(safeOutDir(mkdtempSync(join(tmpdir(), "out-")), root), true);

  const result = await runCli(["docs-audit", "--out", join(root, "docs/compliance")], CONFIG, { checkout: root, env: {} });
  assert.equal(result.code, 2);
  assert.equal(readFileSync(join(root, "docs/compliance/report.md"), "utf8"), "keep\n");
  assert.equal(existsSync(join(root, "docs/compliance/report.json")), false);
});

test("the three commands run end to end without writing to GitHub", async () => {
  const root = repo({ "README.md": "# x\n", "docs/a.md": "ok\n" });
  const out = mkdtempSync(join(tmpdir(), "out-"));
  const reader = () => ({ ...fakeReader(world({ pulls: [pr(7)] })), ...auditReader() });
  const deps = { env: { GITHUB_TOKEN: "placeholder", GITHUB_REPOSITORY: REPO }, checkout: root, reader };
  for (const argv of [["security-report"], ["dependency-report", "7"], ["docs-audit", "--pr", "7", "--commit", HEAD]]) {
    const result = await runCli([...argv, "--out", out], CONFIG, deps);
    assert.equal(result.code, 0, `${argv[0]} ${result.stderr}`);
    assert.equal(readFileSync(join(out, "report.md"), "utf8"), result.stdout);
  }
  assert.equal((await runCli(["security-report", "--out", out], CONFIG, { env: {}, checkout: root })).code, 2);
  assert.equal((await runCli(["docs-audit", "--commit", HEAD, "--out", out], CONFIG, { env: {}, checkout: root })).code, 0);
  assert.equal((await runCli(["dependency-report"], CONFIG, deps)).code, 1);
  assert.ok(sha("a"));
});
