import { readFileSync } from "node:fs";
import { join } from "node:path";

// The site builds from site/, one level under the root package.json, which is
// the single source of the released version. Read at build time so no page
// carries a hand-written copy.
export const VERSION: string = JSON.parse(
  readFileSync(join(process.cwd(), "..", "package.json"), "utf8"),
).version;
