import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuditLogger } from "../src/audit/audit.ts";
import { redactText, redactValue } from "../src/audit/redact.ts";

// Token-shaped fixtures are assembled at run time so no scanner sees a literal.
const fake = (...parts: string[]): string => parts.join("");
const body = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";

test("token shapes are redacted", () => {
  const samples = [
    fake("gh", "p_", body),
    fake("gh", "s_", body),
    fake("github", "_pat_", body, "_", body),
    fake("AK", "IA", "ABCDEFGHIJKLMNOP"),
    fake("ey", "Jhbdefghij", ".", "eyJzdWIiOiIx", ".", "c2lnbmF0dXJl"),
    fake("sk", "-", body),
    fake("xox", "b-", "1234567890-abcdef"),
    fake("glp", "at-", body),
  ];
  for (const sample of samples) {
    const out = redactText(`before ${sample} after`);
    assert.ok(!out.includes(sample), sample.slice(0, 6));
    assert.match(out, /before .*\[REDACTED\].* after/);
  }
});

test("headers, URL credentials, assignments and Aadhaar shapes are redacted", () => {
  assert.ok(!redactText(`Authorization: Bearer ${body}`).includes(body));
  assert.ok(!redactText("postgres://bot:hunter2pass@db/x").includes("hunter2pass"));
  assert.ok(!redactText("CLIENT_SECRET=hunter2pass").includes("hunter2pass"));
  assert.ok(!redactText('{"password": "hunter2 pass"}').includes("hunter2"));
  assert.ok(!redactText("id 2345 6789 0123 end").includes("6789"));
});

test("PEM blocks are redacted, including a truncated one", () => {
  const begin = fake("-----BEGIN ", "RSA PRIVATE ", "KEY-----");
  const end = fake("-----END ", "RSA PRIVATE ", "KEY-----");
  assert.equal(redactText(`a ${begin}\nMIIBsecret\n${end} b`), "a [REDACTED] b");
  assert.ok(!redactText(`${begin}\nMIIBsecret`).includes("MIIBsecret"));
});

test("environment secret values are redacted wherever they appear", () => {
  const env = { BOT_APP_PRIVATE_KEY: "opaque-value-123", HOME: "/home/x" };
  assert.equal(redactText("saw opaque-value-123 in /home/x", env), "saw [REDACTED] in /home/x");
});

test("sensitive fields are replaced, nested and cyclic values are safe", () => {
  const value: Record<string, unknown> = {
    token: "plain",
    rawPayload: { a: 1 },
    nested: [{ Authorization: "x", ok: "yes" }],
    [fake("gh", "p_", body)]: 1,
  };
  value["self"] = value;
  const out = JSON.stringify(redactValue(value));
  assert.ok(!out.includes("plain") && !out.includes('"a":1') && !out.includes(body));
  assert.ok(out.includes('"ok":"yes"'));
});

test("the audit logger keeps flat scalars only and redacts them", () => {
  const lines: string[] = [];
  const log = createAuditLogger((line) => lines.push(line), {
    env: { API_TOKEN: "opaque-value-123" },
    now: () => new Date("2026-01-01T00:00:00Z"),
  });
  const record = log({
    action: "status",
    actor: "local",
    outcome: "allowed",
    details: {
      note: "opaque-value-123",
      payload: "raw webhook text",
      event: { secretStuff: "do-not-log" } as unknown as string,
      long: "y".repeat(2000),
      count: 2,
    },
  });
  assert.equal(record.timestamp, "2026-01-01T00:00:00.000Z");
  assert.equal(record.details["count"], 2);
  assert.equal(record.details["payload"], "[REDACTED]");
  assert.equal(record.details["event"], "[OMITTED]");
  assert.ok(String(record.details["long"]).length < 600);
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0] ?? "", /opaque-value|raw webhook|do-not-log/);
});

test("the logger redacts process secrets by default and restricted numbers", () => {
  const lines: string[] = [];
  process.env["PROBE_TOKEN"] = "probe-value-123456";
  try {
    createAuditLogger((line) => lines.push(line))({
      action: "probe-value-123456",
      actor: "local",
      outcome: "allowed",
      details: { note: 234567890123, count: 12 },
    });
  } finally {
    delete process.env["PROBE_TOKEN"];
  }
  assert.ok(!lines[0]!.includes("probe-value") && !lines[0]!.includes("234567890123"));
  assert.match(lines[0]!, /"count":12/);
});
