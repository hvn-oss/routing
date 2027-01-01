import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vite-plus/test";

export function consumer({ standalone = false } = {}) {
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
  const manifest = { private: true, type: "module" };
  if (standalone) {
    const { devDependencies, packageManager } = JSON.parse(readFileSync("package.json", "utf8"));
    const dependencies = { "@hvn-oss/routing": `file:${target}` };
    writeFileSync(
      join(cwd, "package.json"),
      JSON.stringify({ ...manifest, devDependencies, packageManager, dependencies }),
    );
    for (const file of ["pnpm-lock.yaml", "pnpm-workspace.yaml"]) {
      copyFileSync(file, join(cwd, file));
    }
    // Reuse the locked toolchain, adding only the tarball to the temporary lockfile.
    execFileSync("pnpm", ["install", "--offline", "--no-frozen-lockfile"], {
      cwd,
      stdio: "inherit",
    });
    return cwd;
  }
  writeFileSync(join(cwd, "package.json"), JSON.stringify(manifest));
  execFileSync(
    "npm",
    ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", target],
    {
      cwd,
    },
  );
  return cwd;
}
