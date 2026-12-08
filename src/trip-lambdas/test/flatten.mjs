// Lambda zips are flat (see deploy.sh: `zip -j`), which is why handlers import
// "./db.js" rather than "../shared/db.js". This copies every handler and
// shared module into one directory so tests load them exactly as Lambda does.
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const flatDir = join(root, ".test-build");

export function flatten() {
  rmSync(flatDir, { recursive: true, force: true });
  mkdirSync(flatDir, { recursive: true });
  for (const dir of ["shared", "trips", "expenses", "payments", "users", "receipts", "splits"]) {
    for (const file of readdirSync(join(root, dir))) {
      if (file.endsWith(".js")) cpSync(join(root, dir, file), join(flatDir, file));
    }
  }
  cpSync(join(root, "package.json"), join(flatDir, "package.json"));
  return flatDir;
}
