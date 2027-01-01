import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createTestApp } from "void/testing";
import { expect, test } from "vite-plus/test";

function consumer() {
  const cwd = mkdtempSync(join(tmpdir(), "routing-consumer-"));
  try {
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
  } catch (error) {
    rmSync(cwd, { recursive: true, force: true });
    throw error;
  }
}

test("a clean consumer selects a registered Worker by typed identity", () => {
  const cwd = consumer();
  try {
    writeFileSync(
      join(cwd, "consumer.mts"),
      `
      import { application } from "@hvn-oss/routing";
      const site = application("website");
      const ui = application("ui");
      console.log(JSON.stringify([site.cloudflare, ui.cloudflare]));
      for (const name of ["missing", "constructor", "__proto__"] as const) {
        try {
          // @ts-expect-error only registered identities are valid
          application(name);
        } catch (error) {
          if (error instanceof Error && error.message.includes(name)) continue;
        }
        throw new Error("Expected rejection for " + name);
      }
    `,
    );
    execFileSync("tsc", ["--strict", "--noEmit", "--module", "nodenext", "consumer.mts"], {
      cwd,
      stdio: "inherit",
    });
    expect(
      JSON.parse(execFileSync(process.execPath, ["consumer.mts"], { cwd, encoding: "utf8" })),
    ).toEqual([
      { name: "website", routes: [{ pattern: "hvn-oss.com", custom_domain: true }] },
      {
        name: "hvn-ui",
        routes: [
          { pattern: "hvn-oss.com/ui", zone_name: "hvn-oss.com" },
          { pattern: "hvn-oss.com/ui/*", zone_name: "hvn-oss.com" },
        ],
      },
    ]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 60_000);

test.each([
  { name: "website", page: "/", assets: "/assets/" },
  { name: "ui", page: "/ui/", assets: "/ui/assets/" },
])(
  "$name serves its typed page and client scripts",
  async ({ name, page, assets }) => {
    const cwd = consumer();
    try {
      for (const dependency of [
        "void",
        "@void/react",
        "react",
        "react-dom",
        "vite",
        "@types/react",
        "@types/node",
      ]) {
        const destination = join(cwd, "node_modules", dependency);
        mkdirSync(dirname(destination), { recursive: true });
        symlinkSync(resolve("node_modules", dependency), destination, "dir");
      }
      function file(path: string, text: string) {
        const target = join(cwd, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, text);
      }
      file(
        "app.ts",
        `import { application } from "@hvn-oss/routing";
      export const app = application("${name}");`,
      );
      file(
        "void.config.ts",
        `import { defineConfig } from "void/config";
      import { app } from "./app";
      export default defineConfig({
        cloudflare: { ...app.cloudflare, workers_dev: false },
        routing: { typedRoutes: true, trailingSlash: true },
      });`,
      );
      file(
        "vite.config.ts",
        `import { defineConfig } from "vite";
      import { voidPlugin } from "void";
      import { voidReact } from "@void/react/plugin";
      import { app } from "./app";
      export default defineConfig({ plugins: [app.plugin, voidPlugin(), voidReact()] });`,
      );
      file(
        `pages${page}index.tsx`,
        `import { Link } from "@void/react";
      export default function Home() { return <Link href="${page}">${name}</Link>; }`,
      );
      file(
        "tsconfig.json",
        JSON.stringify({
          compilerOptions: {
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            module: "preserve",
            jsx: "react-jsx",
          },
          include: ["**/*.ts", "**/*.tsx", ".void/**/*.d.ts"],
        }),
      );
      file(
        "links.tsx",
        `import { Link } from "@void/react";
      // @ts-expect-error Void's generated routes must reject unknown links
      <Link href="/missing/">Missing</Link>;`,
      );
      execFileSync("vp", ["build"], { cwd });
      execFileSync("tsc", [], { cwd, stdio: "inherit" });
      const app = await createTestApp({ root: cwd });
      try {
        const response = await app.fetch(page);
        expect(response.status, JSON.stringify(app.logs)).toBe(200);
        const html = await response.text();
        expect(html).toContain(`href="${page}"`);
        const scripts = [...html.matchAll(/<script[^>]* src="([^"]+)"/g)];
        expect(scripts.length, html).toBeGreaterThan(0);
        for (const [, url] of scripts) {
          expect(url.startsWith(assets), url).toBe(true);
          const script = await app.fetch(url);
          expect(script.status).toBe(200);
          expect(script.headers.get("content-type")).toContain("javascript");
        }
      } finally {
        await app.dispose();
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
  60_000,
);
