// Strict loader for .github/rinavi-bot.yml. Anything unexpected is a rejection,
// and a rejection carries no config, so a caller cannot act on a half-read one.
import { readFileSync, statSync } from "node:fs";
import { parseDocument } from "yaml";
import { CATEGORIES } from "../remediation/policy.ts";

export const BASELINE_PROTECTED_PATHS: readonly string[] = [
  ".github/**",
  "docs/compliance/**",
  "docs/architecture/decisions/**",
  "docs/operations/**",
  "backend/**",
  "infra/**",
  "apps/bot/**",
  "SECURITY.md",
  "CONTRIBUTING.md",
  "LICENSE",
  "NOTICE",
  "**/.env*",
  // Authentication, consent, personal data and security code, wherever it is.
  ...[
    "auth", "consent", "identity", "vault", "document", "profile", "personal",
    "encrypt", "redact", "retention", "audit", "session", "wipe", "delet", "account", "invite", "restricted",
  ].flatMap((word) => [`**/*${word}*`, `**/*${word}*/**`]),
  // The web API client sends the credentials.
  "apps/web/src/lib/api*",
];

export interface SyncConfig {
  /** Allows an owner-approved apply to write issues. */
  enabled: boolean;
  /** The App's login, `name[bot]`. Only its issues are trusted. */
  botLogin: string;
  owners: string[];
  batchSize: number;
  largeImportThreshold: number;
  maxReportAgeHours: number;
  publishSecurityFindings: boolean;
  resolution: "comment" | "close";
}

export interface TeamConfig {
  /** Labels in order of urgency. */
  priorityLabels: string[];
  areas: Array<{ prefix: string; logins: string[] }>;
  staleDays: number;
}

export interface BotConfig {
  version: 1;
  ai: { enabled: false };
  writeCommands: { enabled: boolean };
  /** Allows live, read-only Codacy requests. */
  codacy: { enabled: boolean };
  remediation: { enabled: boolean; categories: string[]; owners: string[] };
  sync: SyncConfig;
  /** Who may use the read-only comment commands. */
  commands: { readAccess: "allowlist" | "disabled" };
  team: TeamConfig;
  allowedUsers: string[];
  protectedPaths: string[];
}

export type ConfigResult = { ok: true; config: BotConfig } | { ok: false; errors: string[] };

const MAX_BYTES = 64 * 1024;
const FEATURES = ["ai", "write_commands", "codacy", "remediation"] as const;
const TOP_LEVEL = new Set<string>(["version", "allowed_users", "protected_paths", "sync", "commands", "team", ...FEATURES]);
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const BOT_LOGIN = /^[A-Za-z0-9-]{1,39}\[bot\]$/;
const PATTERN = /^[A-Za-z0-9._*/-]{1,200}$/;

const isMapping = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function stringList(
  value: unknown,
  key: string,
  valid: (item: string) => boolean,
  errors: string[],
): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    errors.push(`${key} must be a list`);
    return [];
  }
  const items: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && valid(item)) items.push(item);
    else errors.push(`${key} has an invalid entry`);
  }
  return items;
}

const validPattern = (item: string): boolean =>
  PATTERN.test(item) && !item.startsWith("/") && !item.split("/").includes("..");

const SYNC_KEYS = new Set([
  "enabled",
  "bot_login",
  "owners",
  "batch_size",
  "large_import_threshold",
  "max_report_age_hours",
  "publish_security_findings",
  "resolution",
]);

function parseSync(value: unknown, errors: string[]): SyncConfig {
  const section = value === undefined ? {} : value;
  if (!isMapping(section)) errors.push("sync must be a mapping");
  const raw = isMapping(section) ? section : {};
  for (const key of Object.keys(raw)) {
    if (!SYNC_KEYS.has(key)) errors.push(`unknown key: sync.${key}`);
  }
  const flag = (key: string): boolean => {
    const v = raw[key] ?? false;
    if (typeof v !== "boolean") errors.push(`sync.${key} must be true or false`);
    return v === true;
  };
  const count = (key: string, fallback: number, max: number): number => {
    const v = raw[key] ?? fallback;
    if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max) return v;
    errors.push(`sync.${key} must be a whole number from 1 to ${max}`);
    return fallback;
  };
  const botLogin = raw["bot_login"] ?? "";
  if (typeof botLogin !== "string" || (botLogin !== "" && !BOT_LOGIN.test(botLogin))) {
    errors.push("sync.bot_login must be an App login such as name[bot]");
  }
  const resolution = raw["resolution"] ?? "comment";
  if (resolution !== "comment" && resolution !== "close") errors.push("sync.resolution must be comment or close");
  const sync: SyncConfig = {
    enabled: flag("enabled"),
    botLogin: typeof botLogin === "string" ? botLogin : "",
    owners: stringList(raw["owners"], "sync.owners", (u) => LOGIN.test(u), errors),
    batchSize: count("batch_size", 25, 50),
    largeImportThreshold: count("large_import_threshold", 50, 1000),
    maxReportAgeHours: count("max_report_age_hours", 24, 72),
    publishSecurityFindings: flag("publish_security_findings"),
    resolution: resolution === "close" ? "close" : "comment",
  };
  if (sync.enabled && (sync.botLogin === "" || sync.owners.length === 0)) {
    errors.push("sync.enabled needs sync.bot_login and sync.owners");
  }
  return sync;
}

const LABEL = /^[A-Za-z0-9 ._:/-]{1,50}$/;
const DEFAULT_PRIORITIES = ["P0", "P1", "P2", "P3"];

function mapping(value: unknown, name: string, keys: readonly string[], errors: string[]): Record<string, unknown> {
  if (value === undefined) return {};
  if (!isMapping(value)) {
    errors.push(`${name} must be a mapping`);
    return {};
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) errors.push(`unknown key: ${name}.${key}`);
  }
  return value;
}

function parseCommands(value: unknown, errors: string[]): BotConfig["commands"] {
  const access = mapping(value, "commands", ["read_access"], errors)["read_access"] ?? "allowlist";
  if (access !== "allowlist" && access !== "disabled") errors.push("commands.read_access must be allowlist or disabled");
  return { readAccess: access === "allowlist" ? "allowlist" : "disabled" };
}

function parseTeam(value: unknown, errors: string[]): TeamConfig {
  const raw = mapping(value, "team", ["priority_labels", "areas", "stale_days"], errors);
  const labels =
    raw["priority_labels"] === undefined
      ? DEFAULT_PRIORITIES
      : stringList(raw["priority_labels"], "team.priority_labels", (l) => LABEL.test(l), errors);
  const areas = raw["areas"] ?? {};
  if (!isMapping(areas)) errors.push("team.areas must be a mapping");
  const staleDays = raw["stale_days"] ?? 30;
  if (typeof staleDays !== "number" || !Number.isInteger(staleDays) || staleDays < 1 || staleDays > 365) {
    errors.push("team.stale_days must be a whole number from 1 to 365");
  }
  return {
    priorityLabels: labels,
    areas: Object.entries(isMapping(areas) ? areas : {}).map(([prefix, logins]) => {
      if (!validPattern(prefix)) errors.push("team.areas has an invalid path");
      return { prefix, logins: stringList(logins, "team.areas", (u) => LOGIN.test(u), errors) };
    }),
    staleDays: Number(staleDays),
  };
}

function parseRemediation(raw: Record<string, unknown>, botLogin: string, errors: string[]): BotConfig["remediation"] {
  const section = isMapping(raw["remediation"]) ? raw["remediation"] : {};
  const remediation = {
    enabled: section["enabled"] === true,
    categories: stringList(section["categories"], "remediation.categories", (c) => Object.hasOwn(CATEGORIES, c), errors),
    owners: stringList(section["owners"], "remediation.owners", (u) => LOGIN.test(u), errors),
  };
  const writes = isMapping(raw["write_commands"]) && raw["write_commands"]["enabled"] === true;
  if (writes !== remediation.enabled) errors.push("write_commands.enabled and remediation.enabled must match");
  if (remediation.enabled && (!remediation.categories.length || !remediation.owners.length || botLogin === "")) {
    errors.push("remediation.enabled needs categories, owners and sync.bot_login");
  }
  return remediation;
}

export function parseConfig(text: string): ConfigResult {
  let raw: unknown;
  try {
    const document = parseDocument(text, { uniqueKeys: true });
    if (document.errors.length > 0 || document.warnings.length > 0) {
      return { ok: false, errors: ["config is not valid YAML"] };
    }
    raw = document.toJS({ maxAliasCount: 0 });
  } catch {
    return { ok: false, errors: ["config is not valid YAML"] };
  }
  if (!isMapping(raw)) return { ok: false, errors: ["config must be a mapping"] };

  const errors: string[] = [];
  for (const key of Object.keys(raw)) {
    if (!TOP_LEVEL.has(key)) errors.push(`unknown key: ${key}`);
  }
  if (raw["version"] !== 1) errors.push("version must be 1");

  for (const feature of FEATURES) {
    const section = raw[feature];
    if (section === undefined) continue;
    if (!isMapping(section)) {
      errors.push(`${feature} must be a mapping`);
      continue;
    }
    const keys = feature === "remediation" ? ["enabled", "categories", "owners"] : ["enabled"];
    for (const key of Object.keys(section)) {
      if (!keys.includes(key)) errors.push(`unknown key: ${feature}.${key}`);
    }
    const enabled = section["enabled"];
    if (feature !== "ai") {
      if (enabled !== undefined && typeof enabled !== "boolean") errors.push(`${feature}.enabled must be true or false`);
    } else if (enabled !== undefined && enabled !== false) {
      errors.push(`${feature}.enabled must be false: it is not built yet`);
    }
  }

  const allowedUsers = stringList(raw["allowed_users"], "allowed_users", (u) => LOGIN.test(u), errors);
  const extraPaths = stringList(raw["protected_paths"], "protected_paths", validPattern, errors);
  const sync = parseSync(raw["sync"], errors);
  const commands = parseCommands(raw["commands"], errors);
  const team = parseTeam(raw["team"], errors);
  const remediation = parseRemediation(raw, sync.botLogin, errors);
  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    config: {
      version: 1,
      ai: { enabled: false },
      writeCommands: { enabled: remediation.enabled },
      codacy: { enabled: isMapping(raw["codacy"]) && raw["codacy"]["enabled"] === true },
      remediation,
      sync,
      commands,
      team,
      allowedUsers,
      protectedPaths: [...new Set([...BASELINE_PROTECTED_PATHS, ...extraPaths])],
    },
  };
}

export function loadConfigFile(path: string): ConfigResult {
  try {
    if (statSync(path).size > MAX_BYTES) return { ok: false, errors: ["config file is too large"] };
    return parseConfig(readFileSync(path, "utf8"));
  } catch {
    return { ok: false, errors: ["config file is missing or unreadable"] };
  }
}
