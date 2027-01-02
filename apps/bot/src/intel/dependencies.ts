// How an open pull request relates to others, from branch names alone. A stack
// is claimed only when another open PR of this repository owns the base branch.
import type { PullRequest, RepositoryReader } from "../github/reader.ts";
import { type Fact, link, quote, type Report, section } from "./facts.ts";

const MAX_CHAIN = 20;
// Many PRs target these, and one open from such a branch is a release, not a stack.
const LONG_LIVED = /^(?:main|master|trunk|dev|develop|development|staging|production|release(?:[/-].*)?)$/;

export async function buildDependencies(
  reader: RepositoryReader,
  repository: string,
  number: number,
): Promise<Report> {
  const pull = await reader.getPullRequest(number);
  const open = reader.listOpenPullRequests();
  open.catch(() => {});
  const evidence = (p: PullRequest) => link(repository, `pull/${p.number}`, `#${p.number}`);
  // A fork's branch of the same name is a different branch.
  const owns = (p: PullRequest, branch: string) => p.headRepository === repository && p.headRef === branch;

  const sections = await Promise.all([
    section("source", "Stacked on", async () => {
      if (pull.baseRef === pull.defaultBranch) {
        return { facts: [], status: "none" as const, note: "The base is the default branch." };
      }
      if (LONG_LIVED.test(pull.baseRef)) {
        return { facts: [], status: "unknown" as const, note: "the base is a long-lived branch, not evidence of a stack" };
      }
      const all = await open;
      const chain: Fact[] = [];
      const seen = new Set([pull.number]);
      let current = pull;
      while (!LONG_LIVED.test(current.baseRef) && current.baseRef !== pull.defaultBranch && chain.length < MAX_CHAIN) {
        const sources = all.filter((p) => !seen.has(p.number) && owns(p, current.baseRef));
        if (sources.length === 0) break;
        for (const source of sources) {
          seen.add(source.number);
          chain.push({
            text: `#${current.number} is likely stacked on #${source.number}: its base is ${quote(current.baseRef)}`,
            evidence: [evidence(current), evidence(source)],
          });
        }
        current = sources[0]!;
      }
      if (chain.length === 0) {
        return { facts: [], status: "unknown" as const, note: "no open PR owns the base branch" };
      }
      return chain;
    }),
    section("dependants", "Open PRs based on this one", async () => {
      if (pull.headRepository !== repository) return [];
      return (await open)
        .filter((p) => p.number !== number && p.baseRef === pull.headRef)
        .map((p) => ({ text: `#${p.number} uses ${quote(pull.headRef)} as its base`, evidence: [evidence(p)] }));
    }),
    section("base", "Base freshness", async () => {
      const { behindBy, aheadBy } = await reader.compare(pull.baseRef, pull.headSha);
      return [
        {
          text:
            behindBy > 0
              ? `Stale: ${behindBy} commit(s) behind ${quote(pull.baseRef)}, ${aheadBy} ahead`
              : `Up to date with ${quote(pull.baseRef)}, ${aheadBy} ahead`,
          evidence: [link(repository, `compare/${pull.baseRef}...${pull.headSha}`, "compare")],
        },
      ];
    }),
  ]);

  return {
    schemaVersion: 1,
    kind: "pr-dependencies",
    repository,
    subject: `#${number}`,
    baseSha: pull.baseSha,
    headSha: pull.headSha,
    sections,
  };
}
