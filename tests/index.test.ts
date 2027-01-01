import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vite-plus/test";

test("a clean consumer can import the verification package with matching types", () => {
  const cwd = mkdtempSync(join(tmpdir(), "routing-consumer-"));
  try {
    const version = process.env.PUBLISHED_VERSION;
    const target = version
      ? `@hvn-oss/routing@${version}`
      : (process.env.PACKED_TARBALL ??
        join(
          cwd,
          execFileSync("npm", ["pack", "--silent", "--pack-destination", cwd], {
            encoding: "utf8",
          }).trim(),
        ));
    writeFileSync(join(cwd, "package.json"), '{"private":true,"type":"module"}');
    execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", target], {
      cwd,
    });
    writeFileSync(
      join(cwd, "consumer.mts"),
      `
      import * as routing from "@hvn-oss/routing";
      const empty: keyof typeof routing extends never ? true : false = true;
      if (!empty || Object.keys(routing).length) throw new Error("Unexpected routing exports");
    `,
    );
    execFileSync("tsc", ["--strict", "--noEmit", "--module", "nodenext", "consumer.mts"], {
      cwd,
      stdio: "inherit",
    });
    execFileSync(process.execPath, ["consumer.mts"], { cwd });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 60_000);
