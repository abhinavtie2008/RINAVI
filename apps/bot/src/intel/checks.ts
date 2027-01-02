// Check and status states for one commit, against the branch's required list.
import { normaliseCheck, summariseRequired } from "../findings/ci.ts";
import type { RepositoryReader } from "../github/reader.ts";
import type { CIState } from "../domain/models.ts";
import { type Fact, link, quote, section, type Section, trusted } from "./facts.ts";

const STATUS_STATES = new Map<string, CIState>([
  ["success", "success"],
  ["failure", "failure"],
  ["error", "failure"],
  ["pending", "in_progress"],
]);

export function checksSection(
  reader: RepositoryReader,
  repository: string,
  sha: string,
  branch: string,
): Promise<Section> {
  return section("checks", "Checks", async () => {
    const [runs, statuses] = await Promise.all([reader.listCheckRuns(sha), reader.listStatuses(sha)]);
    let required: string[] | null = null;
    try {
      required = await reader.requiredChecks(branch);
    } catch {
      required = null;
    }
    const page = link(repository, `commit/${sha}`, "commit");
    const own = link(repository, `commit/${sha}`, "check");
    const observed = [
      ...runs.map((r) => ({ name: r.name, state: normaliseCheck(r), url: r.url })),
      ...statuses.map((s) => ({ name: s.name, state: STATUS_STATES.get(s.state) ?? ("unknown" as CIState), url: s.url })),
    ];
    const names = [...new Set([...(required ?? []), ...observed.map((o) => o.name)])].sort();
    const summary = summariseRequired(names, observed);
    const facts: Fact[] = summary.checks.map(({ name, state }) => {
      const source = observed.find((o) => o.name === name && o.state === state);
      const need = required === null ? "requirement unknown" : required.includes(name) ? "required" : "not required by a ruleset";
      return {
        text: `${quote(name, 80)}: ${state} (${need})`,
        evidence: [source?.url.startsWith(`https://github.com/${repository}/`) ? trusted(repository, source.url, own) : page],
      };
    });
    return { facts, ...(required === null ? { note: "Required checks could not be read." } : {}) };
  });
}
