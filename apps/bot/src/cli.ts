import { fileURLToPath } from "node:url";
import { runCli } from "./run.ts";

// Same depth from src/ and dist/, and independent of the working directory.
const configPath = fileURLToPath(new URL("../../../.github/rinavi-bot.yml", import.meta.url));

const result = await runCli(process.argv.slice(2), configPath, {
  env: process.env,
  // The repository root, whatever directory the command was started from.
  checkout: fileURLToPath(new URL("../../../", import.meta.url)),
});
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.code;
