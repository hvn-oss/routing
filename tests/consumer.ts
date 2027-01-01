import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, vi } from "vite-plus/test";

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
  writeFileSync(join(cwd, "package.json"), JSON.stringify(manifest));
  execFileSync(
    "npm",
    ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", target],
    { cwd },
  );
  if (standalone) {
    // Install the toolchain separately: changing the lockfile requires registry metadata.
    const scope = join(cwd, "node_modules/@hvn-oss");
    const packed = join(cwd, "packed");
    renameSync(scope, packed);
    rmSync(join(cwd, "package-lock.json"));
    const { devDependencies, packageManager } = JSON.parse(readFileSync("package.json", "utf8"));
    const manifestPath = join(cwd, "package.json");
    const installed = JSON.parse(readFileSync(manifestPath, "utf8"));
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, devDependencies, packageManager }));
    for (const file of ["pnpm-lock.yaml", "pnpm-workspace.yaml"]) {
      copyFileSync(file, join(cwd, file));
    }
    execFileSync("pnpm", ["install", "--offline", "--frozen-lockfile"], {
      cwd,
      stdio: "inherit",
    });
    renameSync(packed, scope);
    writeFileSync(manifestPath, JSON.stringify({ ...installed, devDependencies, packageManager }));
    vi.stubEnv("PATH", `${cwd}/node_modules/.bin:${process.env.PATH}`);
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
  }
  return cwd;
}
