import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vite-plus/test";

export function consumer() {
  const cwd = mkdtempSync(join(tmpdir(), "routing-consumer-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const target =
    process.env.PACKED_TARBALL ??
    join(
      cwd,
      execFileSync("npm", ["pack", "--silent", "--pack-destination", cwd], {
        encoding: "utf8",
      }).trim(),
    );
  writeFileSync(join(cwd, "package.json"), '{"private":true,"type":"module"}');
  execFileSync(
    "npm",
    ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", target],
    {
      cwd,
    },
  );
  return cwd;
}
