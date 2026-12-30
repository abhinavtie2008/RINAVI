import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BASELINE_PROTECTED_PATHS, loadConfigFile, parseConfig } from "../src/config/config.ts";

const errorsOf = (text: string): string => {
  const result = parseConfig(text);
  assert.equal(result.ok, false, `expected a rejection for: ${text}`);
  return result.ok ? "" : result.errors.join("; ");
};

test("a minimal config gets safe defaults", () => {
  const result = parseConfig("version: 1\n");
  assert.ok(result.ok);
  assert.equal(result.config.ai.enabled, false);
  assert.equal(result.config.writeCommands.enabled, false);
  assert.equal(result.config.codacy.enabled, false);
  assert.equal(result.config.remediation.enabled, false);
  assert.deepEqual(result.config.allowedUsers, []);
  assert.deepEqual(result.config.protectedPaths, [...BASELINE_PROTECTED_PATHS]);
});

test("a repository can add protected paths but never remove the baseline", () => {
  const result = parseConfig("version: 1\nprotected_paths:\n  - 'catalog/**'\n");
  assert.ok(result.ok);
  assert.ok(result.config.protectedPaths.includes("catalog/**"));
  for (const path of BASELINE_PROTECTED_PATHS) assert.ok(result.config.protectedPaths.includes(path));
});

test("valid allowed_users are accepted", () => {
  const result = parseConfig("version: 1\nallowed_users: [octo-cat]\n");
  assert.ok(result.ok);
  assert.deepEqual(result.config.allowedUsers, ["octo-cat"]);
});

test("invalid documents are rejected", () => {
  assert.match(errorsOf(""), /mapping/);
  assert.match(errorsOf("- 1\n"), /mapping/);
  assert.match(errorsOf("version: [\n"), /YAML/);
  assert.match(errorsOf("ai: {enabled: false}\n"), /version/);
  assert.match(errorsOf("version: 2\n"), /version/);
  assert.match(errorsOf("version: 1\nsurprise: true\n"), /surprise/);
  assert.match(errorsOf("version: 1\nai: {enabled: false, model: x}\n"), /ai\.model/);
  assert.match(errorsOf("version: 1\nai: {enabled: 'no'}\n"), /ai\.enabled/);
  assert.match(errorsOf("version: 1\nai: null\n"), /ai/);
  assert.match(errorsOf("version: 1\nallowed_users: octocat\n"), /allowed_users/);
  assert.match(errorsOf("version: 1\nallowed_users: ['*']\n"), /allowed_users/);
  assert.match(errorsOf("version: 1\nprotected_paths: ['../x']\n"), /protected_paths/);
  assert.match(errorsOf("version: 1\nprotected_paths: ['/etc']\n"), /protected_paths/);
  assert.match(errorsOf("version: 1\nversion: 1\n"), /YAML/);
});

test("enabling a capability that is not built yet is rejected", () => {
  for (const key of ["ai", "write_commands", "remediation"]) {
    assert.match(errorsOf(`version: 1\n${key}: {enabled: true}\n`), new RegExp(`${key}\\.enabled`));
  }
});

test("Codacy reading can be switched on, and only with a boolean", () => {
  const result = parseConfig("version: 1\ncodacy: {enabled: true}\n");
  assert.ok(result.ok);
  assert.equal(result.config.codacy.enabled, true);
  assert.match(errorsOf("version: 1\ncodacy: {enabled: 'yes'}\n"), /codacy\.enabled/);
});

test("issue sync is off by default and validated strictly", () => {
  const off = parseConfig("version: 1\n");
  assert.ok(off.ok);
  assert.equal(off.config.sync.enabled, false);
  assert.equal(off.config.sync.publishSecurityFindings, false);
  assert.equal(off.config.sync.resolution, "comment");
  assert.match(errorsOf("version: 1\nsync: {enabled: true}\n"), /bot_login.*owners|owners.*bot_login/);
  for (const bad of ["batch_size: 0", "batch_size: 51", "resolution: delete", "owners: ['*']", "bot_login: someone",
    "max_report_age_hours: 100", "large_import_threshold: 1.5", "publish_security_findings: 'yes'", "force: true"]) {
    assert.match(errorsOf(`version: 1\nsync: {${bad}}\n`), /sync/, bad);
  }
  const committedConfig = loadConfigFile(fileURLToPath(new URL("../../../.github/rinavi-bot.yml", import.meta.url)));
  assert.ok(committedConfig.ok);
  assert.equal(committedConfig.config.sync.enabled, false);
  assert.equal(committedConfig.config.codacy.enabled, false);
  assert.deepEqual(committedConfig.config.sync.owners, []);
});

test("a missing or oversized file fails closed", () => {
  const dir = mkdtempSync(join(tmpdir(), "bot-config-"));
  assert.equal(loadConfigFile(join(dir, "absent.yml")).ok, false);
  const big = join(dir, "big.yml");
  writeFileSync(big, `version: 1\n# ${"x".repeat(70_000)}\n`);
  assert.equal(loadConfigFile(big).ok, false);
});

test("the committed repository config is valid and safe", () => {
  const result = loadConfigFile(fileURLToPath(new URL("../../../.github/rinavi-bot.yml", import.meta.url)));
  assert.ok(result.ok);
  assert.deepEqual(result.config.allowedUsers, []);
});
