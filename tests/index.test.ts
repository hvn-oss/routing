import { execFileSync, fork, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createTestApp } from "void/testing";
import { expect, test } from "vite-plus/test";
import { consumer } from "./consumer.ts";

test("a clean consumer selects a registered Worker by typed identity", () => {
  const cwd = consumer();
  writeFileSync(
    join(cwd, "consumer.mts"),
    `
      import { application } from "@hvn-oss/routing";
      import { routingLint } from "@hvn-oss/routing/lint";
      routingLint("ui");
      // @ts-expect-error the lint configuration uses the same application identities
      if (false) routingLint("missing");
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
}, 60_000);

function fixture(name: string, options = "", plugin = "") {
  const page = name === "ui" ? "/ui/" : "/";
  const cwd = consumer();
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
      export default defineConfig({ ${options} plugins: [app.plugin, voidPlugin(), voidReact(), ${plugin}] });`,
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
  return { cwd, file, page };
}

function rejectedBuild(cwd: string, ...details: string[]) {
  const result = spawnSync("vp", ["build"], { cwd, encoding: "utf8" });
  expect(result.status).not.toBe(0);
  const log = result.stdout + result.stderr;
  for (const detail of details) expect(log).toContain(detail);
}

test("website rejects public files claimed by ui", () => {
  const { cwd, file } = fixture("website", 'publicDir: "static",');
  file("static/ui/logo.svg", "<svg/>");
  rejectedBuild(cwd, "static/ui/logo.svg", "/ui/logo.svg", "website", "owned by ui", "Move");
}, 60_000);

test("ui dev reports public claims at startup and recovers after edits", async () => {
  const { cwd, file } = fixture("ui");
  file("public/logo.svg", "<svg/>");
  // Void resolves the project from process.cwd(), even with an explicit Vite root.
  file(
    "dev.mjs",
    `import { createServer } from "vite";
    const server = await createServer({ server: { port: 0 } });
    await server.listen();
    process.send(server.resolvedUrls.local[0]);
    process.on("disconnect", async () => { await server.close(); process.exit(); });`,
  );
  const server = fork(join(cwd, "dev.mjs"), { cwd, execArgv: [] });
  const exited = once(server, "exit");
  try {
    const [origin] = await Promise.race([
      once(server, "message"),
      exited.then(() => {
        throw new Error("Vite exited before listening");
      }),
    ]);
    const request = () => fetch(new URL("/ui/logo.svg", origin));
    const response = await request();
    expect(response.status).toBe(500);
    expect(await response.text()).toContain("public/logo.svg claims /logo.svg, owned by website");
    rmSync(join(cwd, "public/logo.svg"));
    file("public/ui/logo.svg", "<svg/>");
    await expect.poll(async () => (await request()).status).toBe(200);
    file("public/outside.svg", "<svg/>");
    await expect.poll(async () => (await request()).text()).toContain("/outside.svg");
  } finally {
    if (server.connected) server.disconnect();
    await exited;
  }
}, 60_000);

test("ui rejects a later override of the client asset directory", () => {
  const { cwd } = fixture(
    "ui",
    "",
    `{
    name: "override",
    config: () => ({ environments: { client: { build: { assetsDir: "shared" } } } })
  }`,
  );
  rejectedBuild(cwd, "assetsDir", "/shared/", "owned by website", "ui/assets");
}, 60_000);

test("ui rejects custom client entry names outside its namespace", () => {
  const { cwd } = fixture(
    "ui",
    `environments: { client: { build: {
    rolldownOptions: { output: { entryFileNames: "escaped/[name].js" } }
  } } },`,
  );
  rejectedBuild(cwd, "client output", "/escaped/", "owned by website", "ui/assets");
}, 60_000);

test("website rejects a Vite base that sends generated URLs to ui", () => {
  const { cwd } = fixture("website", `base: "/ui/",`);
  rejectedBuild(cwd, "base", "/ui/assets/", "owned by ui", "website");
}, 60_000);

test("ui rejects unverifiable generated URL overrides", () => {
  const { cwd } = fixture("ui", `experimental: { renderBuiltUrl: () => "/outside.js" },`);
  rejectedBuild(cwd, "ui", "renderBuiltUrl", "Remove");
}, 60_000);

test("website rejects an explicitly emitted client asset even with the default directory", () => {
  const { cwd } = fixture(
    "website",
    "",
    `{
    name: "emit-icon",
    generateBundle() {
      if (this.environment.name === "client") {
        this.emitFile({ type: "asset", fileName: "ui/icon.svg", source: "<svg/>" });
      }
    }
  }`,
  );
  rejectedBuild(cwd, "client output ui/icon.svg", "/ui/icon.svg", "owned by ui", "website");
}, 60_000);

test.each([
  { name: "website", assets: "/assets/" },
  { name: "ui", assets: "/ui/assets/" },
])(
  "$name serves its typed page, public image and generated scripts, CSS, fonts and images",
  async ({ name, assets }) => {
    const { cwd, page, file } = fixture(name, `build: { assetsInlineLimit: 0, manifest: true },`);
    const image = name === "website" ? "/ui-library/logo.svg" : "/ui/logo.svg";
    file(`public${image}`, "<svg/>");
    file("public/_redirects", `${page}old ${page} 301`);
    file("public/_headers", `${page}*\n  X-Test: yes`);
    file("public/.assetsignore", "# no exclusions");
    file(
      `pages${page}index.tsx`,
      `import { Link } from "@void/react";
      import "./home.css";
      export default function Home() {
        return <Link href="${page}"><img src="${image}" />${name}</Link>;
      }`,
    );
    file("styles.d.ts", 'declare module "*.css";');
    file(
      `pages${page}home.css`,
      `@font-face { font-family: Test; src: url("./test.woff2"); }
      body { background: url("./background.svg"); font-family: Test; }`,
    );
    file(`pages${page}test.woff2`, "wOF2".repeat(1200));
    file(`pages${page}background.svg`, `<svg>${" ".repeat(5000)}</svg>`);
    execFileSync("vp", ["build"], { cwd });
    execFileSync("tsc", [], { cwd, stdio: "inherit" });
    const app = await createTestApp({ root: cwd });
    try {
      if (name === "ui") {
        expect((await app.fetch("/ui/missing/")).status).toBe(404);
      }
      const response = await app.fetch(page);
      expect(response.status, JSON.stringify(app.logs)).toBe(200);
      const html = await response.text();
      expect(html).toContain(`href="${page}"`);
      async function asset(url: string, mime: string, prefix = assets) {
        expect(url.startsWith(prefix), url).toBe(true);
        const response = await app.fetch(url);
        expect(response.status, url).toBe(200);
        expect(response.headers.get("content-type"), url).toContain(mime);
        return response.text();
      }
      expect(html).toContain(`src="${image}"`);
      await asset(image, "image/svg+xml", page);
      const scripts = [...html.matchAll(/<script[^>]* src="([^"]+)"/g)];
      expect(scripts.length, html).toBeGreaterThan(0);
      for (const [, url] of scripts) {
        await asset(url, "javascript");
      }
      const styles = [...html.matchAll(/<link[^>]* href="([^"]+\.css)"/g)];
      expect(styles.length, html).toBeGreaterThan(0);
      const css = (await Promise.all(styles.map(([, url]) => asset(url, "text/css")))).join("");
      for (const [ext, mime] of [
        ["woff2", "font/woff2"],
        ["svg", "image/svg+xml"],
      ]) {
        const url = css.match(new RegExp(`url\\(["']?([^"')]+\\.${ext})`))?.[1];
        expect(url, css).toBeDefined();
        await asset(url!, mime);
      }
    } finally {
      await app.dispose();
    }
  },
  60_000,
);
