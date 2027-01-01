import { execFileSync, fork, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createTestApp } from "void/testing";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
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

const sites = {
  website: { page: "/", assets: "/assets/", image: "/ui-library/logo.svg" },
  ui: { page: "/ui/", assets: "/ui/assets/", image: "/ui/logo.svg" },
};

function fixture(
  name: keyof typeof sites,
  { options = "", plugin = "", styled = false, trailingSlash = true, standalone = false } = {},
) {
  const { page, image } = sites[name];
  const cwd = consumer({ standalone });
  if (!standalone) {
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
  function routing(rules: string) {
    file(
      "void.config.ts",
      `import { defineConfig } from "void/config";
      import { app } from "./app";
      export default defineConfig({
        cloudflare: { ...app.cloudflare, workers_dev: false },
        routing: { typedRoutes: true, trailingSlash: ${trailingSlash}, ${rules} },
      });`,
    );
  }
  routing("");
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
      ${styled ? 'import "./home.css";' : ""}
      export default function Home() {
        return <Link href="${page}">${styled ? `<img src="${image}" />` : ""}${name}</Link>;
      }`,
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
  return { cwd, file, page, routing };
}

function rejectedBuild(cwd: string, ...details: string[]) {
  const result = spawnSync("vp", ["build"], { cwd, encoding: "utf8" });
  expect(result.status).not.toBe(0);
  const log = result.stdout + result.stderr;
  for (const detail of details) expect(log).toContain(detail);
  return log;
}

test("website can redirect but cannot rewrite a legacy URL to ui", () => {
  const { cwd, routing } = fixture("website");
  routing(`rewrites: { "/old/:id": "/ui/:id" }`);
  rejectedBuild(
    cwd,
    "website",
    "void.config.ts",
    "rewrites",
    "/old/:id",
    "/ui/:id",
    "owned by ui",
    "redirect",
  );
  routing(`redirects: { "/old/:id": { to: "/ui/:id", status: 301 }, "/away": "https://example.org/" },
    rewrites: { "/archive/*": "/blog/:splat" }`);
  execFileSync("vp", ["build"], { cwd });
}, 60_000);

test("ui checks shared-domain redirect sources and fallback substitutions", () => {
  const { cwd, routing } = fixture("ui");
  routing(`redirects: { "https://HVN-OSS.com/:section/old": "/ui/" }`);
  rejectedBuild(cwd, "redirects", "/:section/old", "owned by website");
  routing(`fallbacks: { "/ui/:rest*": "/:rest" }`);
  rejectedBuild(cwd, "fallbacks", "/:rest", "owned by website");
  routing(`redirects: { "https://hvn-ui.example.workers.dev/*": "https://hvn-oss.com/ui/" },
    fallbacks: { "/ui/old/:rest*": "/ui/:rest" }`);
  execFileSync("vp", ["build"], { cwd });
}, 60_000);

test("authored directives check sources and both kinds of internal rewrite", () => {
  const { cwd, file } = fixture("website", { options: 'publicDir: "static",' });
  const directives = (text: string) => file("static/_redirects", `# Legacy links\n${text}`);
  directives("/ui/* /docs/:splat 301");
  rejectedBuild(cwd, "static/_redirects:2", "/ui/*", "owned by ui");
  directives("/docs/* /ui/:splat 200!");
  rejectedBuild(cwd, "static/_redirects:2", "/ui/:splat", "owned by ui");
  directives("/docs/:name /:name 200");
  rejectedBuild(cwd, "/:name", "owned by ui");
  directives("/docs/* /ui/:splat 301\n/old/:name /docs/:name 200\n/away https://example.org/");
  execFileSync("vp", ["build"], { cwd });
}, 60_000);

test("rule captures cannot construct another namespace or escape an owned prefix", () => {
  const { cwd, file } = fixture("website");
  const reject = (line: string, reason: string) => {
    file("public/_redirects", line);
    rejectedBuild(cwd, "website", "_redirects:1", reason);
  };
  reject("/u:id /docs 301", "owned by ui");
  reject("/docs/:id /u:id 200", "owned by ui");
  reject("/ui* /docs 302", "owned by ui");
  reject("/docs/* /docs/../ui/:splat 200", "unsupported");
  reject("/docs/* /docs/:unknown 200", "unsupported");
  reject("/docs/* https://example.org/ 200", "unsupported");
  reject("https://*.example.org/* /docs 301", "unsupported");
  reject("https://-bad.example/* /docs 301", "unsupported");
  file(
    "public/_redirects",
    "/post-:slug /docs/:slug 301\n/uikit* /docs 301\n/docs/:id /blog/post-:id 200",
  );
  execFileSync("vp", ["build"], { cwd });
}, 60_000);

test("website rejects public files claimed by ui", () => {
  const { cwd, file } = fixture("website", { options: 'publicDir: "static",' });
  file("static/ui/logo.svg", "<svg/>");
  rejectedBuild(cwd, "static/ui/logo.svg", "/ui/logo.svg", "website", "owned by ui", "Move");
}, 60_000);

test("ui dev reports public claims and routing rules and recovers after edits", async () => {
  const { cwd, file, routing } = fixture("ui", { standalone: true });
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
    rmSync(join(cwd, "public/outside.svg"));
    file("public/_redirects", "/ui/old /outside 200");
    await expect.poll(async () => (await request()).text()).toContain("public/_redirects:1");
    file("public/_redirects", "https://hvn-ui.example.workers.dev/* https://hvn-oss.com/ui/ 301");
    await expect.poll(async () => (await request()).status, { timeout: 10000 }).toBe(200);
    routing(`redirects: { "/outside": "/ui/" }`);
    await expect
      .poll(async () => (await request()).text(), { timeout: 10000 })
      .toContain("routing.redirects");
    routing(`redirects: { "/ui/old": "/" }`);
    await expect.poll(async () => (await request()).status, { timeout: 10000 }).toBe(200);
  } finally {
    if (server.connected) server.disconnect();
    await exited;
  }
}, 60_000);

test("ui rejects a later override of the client asset directory", () => {
  const { cwd } = fixture("ui", {
    plugin: `{
    name: "override",
    config: () => ({ environments: { client: { build: { assetsDir: "shared" } } } })
  }`,
  });
  rejectedBuild(cwd, "assetsDir", "/shared/", "owned by website", "ui/assets");
}, 60_000);

test("ui rejects custom client entry names outside its namespace", () => {
  const { cwd } = fixture("ui", {
    options: `environments: { client: { build: {
    rolldownOptions: { output: { entryFileNames: "escaped/[name].js" } }
  } } },`,
  });
  rejectedBuild(cwd, "client output", "/escaped/", "owned by website", "ui/assets");
}, 60_000);

test("website rejects a Vite base that sends generated URLs to ui", () => {
  const { cwd } = fixture("website", { options: `base: "/ui/",` });
  rejectedBuild(cwd, "base", "/ui/assets/", "owned by ui", "website");
}, 60_000);

test("ui rejects unverifiable generated URL overrides", () => {
  const { cwd } = fixture("ui", {
    options: `experimental: { renderBuiltUrl: () => "/outside.js" },`,
  });
  rejectedBuild(cwd, "ui", "renderBuiltUrl", "Remove");
}, 60_000);

test("website rejects an explicitly emitted client asset even with the default directory", () => {
  const { cwd } = fixture("website", {
    plugin: `{
    name: "emit-icon",
    generateBundle() {
      if (this.environment.name === "client") {
        this.emitFile({ type: "asset", fileName: "ui/icon.svg", source: "<svg/>" });
      }
    }
  }`,
  });
  rejectedBuild(cwd, "client output ui/icon.svg", "/ui/icon.svg", "owned by ui", "website");
}, 60_000);

test("website rejects public assets generated after config resolution", () => {
  const { cwd } = fixture("website", {
    plugin: `{
    name: "late-public",
    async buildStart() {
      const fs = await import("node:fs");
      fs.writeFileSync("public/ui/late.svg", "<svg/>");
    }
  }`,
  });
  mkdirSync(join(cwd, "public/ui"), { recursive: true });
  rejectedBuild(cwd, "/ui/late.svg", "owned by ui");
}, 60_000);

test("website checks final paths relative to the client root", () => {
  const { cwd } = fixture("website", {
    plugin: `{
    name: "nested-output",
    outputOptions(options) {
      if (this.environment.name === "client") return { ...options, dir: options.dir + "/ui" };
    }
  }`,
  });
  rejectedBuild(cwd, "/ui/assets/", "owned by ui", "website");
}, 60_000);

test("ui fails closed when Vite disables client writes", () => {
  const { cwd } = fixture("ui", {
    options: `environments: { client: { build: { write: false } } },`,
  });
  rejectedBuild(cwd, "ui", "build.write", "enable");
}, 60_000);

test.each(["website", "ui"] as const)(
  "%s serves its typed page, public image and generated scripts, CSS, fonts and images",
  async (name) => {
    const { cwd, page, file } = fixture(name, {
      options: `build: { assetsInlineLimit: 0, manifest: true },`,
      styled: true,
      standalone: true,
    });
    const { image, assets } = sites[name];
    file(`public${image}`, "<svg/>");
    file("public/_redirects", `${page}old ${page} 301`);
    file("public/_headers", `${page}*\n  X-Test: yes`);
    file("public/.assetsignore", "# no exclusions");
    file("styles.d.ts", 'declare module "*.css";');
    file(
      `pages${page}home.css`,
      `@font-face { font-family: Test; src: url("./test.woff2"); }
      body { background: url("./background.svg"); font-family: Test; }`,
    );
    file(`pages${page}test.woff2`, "wOF2".repeat(1200));
    file(`pages${page}background.svg`, `<svg>${" ".repeat(5000)}</svg>`);
    for (const dependency of ["void", "@void/react", "react", "vite", "@hvn-oss/routing"]) {
      const path = realpathSync(join(cwd, "node_modules", dependency));
      expect(path.startsWith(`${realpathSync(cwd)}/node_modules/`), path).toBe(true);
    }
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
      async function fetchAndVerifyAsset(url: string, mime: string, prefix = assets) {
        expect(url.startsWith(prefix), url).toBe(true);
        const response = await app.fetch(url);
        expect(response.status, url).toBe(200);
        expect(response.headers.get("content-type"), url).toContain(mime);
        return response.text();
      }
      expect(html).toContain(`src="${image}"`);
      await fetchAndVerifyAsset(image, "image/svg+xml", page);
      const scripts = [...html.matchAll(/<script[^>]* src="([^"]+)"/g)];
      expect(scripts.length, html).toBeGreaterThan(0);
      for (const [, url] of scripts) {
        await fetchAndVerifyAsset(url, "javascript");
      }
      const styles = [...html.matchAll(/<link[^>]* href="([^"]+\.css)"/g)];
      expect(styles.length, html).toBeGreaterThan(0);
      const css = (
        await Promise.all(styles.map(([, url]) => fetchAndVerifyAsset(url, "text/css")))
      ).join("");
      for (const [ext, mime] of [
        ["woff2", "font/woff2"],
        ["svg", "image/svg+xml"],
      ]) {
        const url = css.match(new RegExp(`url\\(["']?([^"')]+\\.${ext})`))?.[1];
        expect(url, css).toBeDefined();
        await fetchAndVerifyAsset(url!, mime);
      }
    } finally {
      await app.dispose();
    }
  },
  60_000,
);
const component = "export default function Page() { return null; }";

const http = `export function GET() { return new Response("ready"); }`;
const socket = `import { defineWebSocket } from "void/ws";
const message = { "~standard": { version: 1, vendor: "fixture", validate: (value) => ({ value }) } };
export default defineWebSocket({
  messages: { client: message, server: message },
  onConnect: ({ socket }) => socket.send("connected")
});`;

test.each([
  ["website", "(api)/ui/status", "/ui/status", "ui"],
  ["ui", "status", "/status", "website"],
  ["website", "[slug]/chat", "/:slug/chat", "ui"],
  ["ui", "[slug]/chat", "/:slug/chat", "website"],
  ["website", "[...rest]", "/:rest{.+}", "ui"],
  ["ui", "[...]", "/*", "website"],
] as const)(
  "%s blocks server-only endpoints at %s",
  (name, path, pattern, owner) => {
    const { cwd, file } = fixture(name);
    for (const [kind, extension, handler] of [
      ["HTTP", "ts", http],
      ["WebSocket", "ws.ts", socket],
    ]) {
      const source = `routes/${path}.prod.${extension}`;
      file(source, handler);
      rejectedBuild(cwd, name, kind, source, pattern, `owned by ${owner}`, "Move");
      rmSync(join(cwd, source));
    }
  },
  60_000,
);

test.each(["website", "ui"] as const)(
  "%s serves owned HTTP and WebSocket endpoints without pages",
  async (name) => {
    const { cwd, file, page } = fixture(name);
    const prefix = `${page}api`;
    file(`routes${prefix}/status.ts`, http);
    file(`routes${prefix}/items/[id].ts`, http);
    file(`routes${prefix}/live.ws.ts`, socket);
    file(`routes${prefix}/rooms/[id].ws.ts`, socket);
    const outside = name === "website" ? "/ui" : "/other";
    file(`routes${outside}/debug.dev.ts`, http);
    file(`routes${outside}/debug.dev.ws.ts`, socket);
    execFileSync("vp", ["build"], { cwd });
    const app = await createTestApp({ root: cwd });
    try {
      for (const path of ["status", "items/123"]) {
        const response = await app.fetch(`${prefix}/${path}`);
        expect(await response.text()).toBe("ready");
      }
      for (const path of ["live", "rooms/123"]) {
        const url = new URL(`${prefix}/${path}`, app.url);
        url.protocol = "ws:";
        const client = new WebSocket(url);
        try {
          const [message] = await once(client, "message", { signal: AbortSignal.timeout(5000) });
          expect(message.data).toContain("connected");
        } finally {
          client.close();
        }
      }
    } finally {
      await app.dispose();
    }
  },
  60_000,
);

test("website rejects ambiguous endpoint discovery even with working Void pages", () => {
  const { cwd, file } = fixture("website");
  // Mirror the installed distribution with a second scanner chunk, as can
  // happen after an incomplete upgrade. Never modify the shared installation.
  const local = join(cwd, "node_modules/void");
  rmSync(local);
  mkdirSync(join(local, "dist"), { recursive: true });
  symlinkSync(resolve("node_modules/void/package.json"), join(local, "package.json"));
  for (const entry of readdirSync("node_modules/void/dist")) {
    if (entry === "config-entry.mjs") {
      file(
        `node_modules/void/dist/${entry}`,
        readFileSync(`node_modules/void/dist/${entry}`, "utf8"),
      );
      continue;
    }
    symlinkSync(resolve("node_modules/void/dist", entry), join(local, "dist", entry));
  }
  file("node_modules/void/dist/scan-deadbeef.mjs", "export {};");
  rejectedBuild(cwd, "website", "HTTP/WebSocket discovery failed", "Void 1.22");
}, 60_000);

test("website builds fail explicitly without the supported Void page adapter", () => {
  const { cwd, file } = fixture("website");
  file(
    "vite.config.ts",
    `import { app } from "./app";
    export default { plugins: [app.plugin] };`,
  );
  file("index.html", "<title>Website</title>");
  rejectedBuild(cwd, "website", "Void page discovery", "HTTP", "WebSocket", "voidReact()");
}, 60_000);

test("website rejects the bare UI namespace without trailing slashes", () => {
  const { cwd, file } = fixture("website", { trailingSlash: false, standalone: true });
  file("pages/ui.tsx", component);
  expect(rejectedBuild(cwd, "pages/ui.tsx", "owned by ui")).toMatch(/\s\/ui\b(?!\/)/);
}, 60_000);

test.each([
  ["[slug{foo}]", "/:slug{foo}/"],
  ["u*", "/u*/"],
])(
  "website reports unsupported first segment %s",
  (segment, pattern) => {
    const { cwd, file } = fixture("website");
    const source = `pages/${segment}.tsx`;
    file(source, component);
    rejectedBuild(cwd, "website", source, pattern, "Unsupported", "static");
  },
  60_000,
);

const cases = [
  {
    name: "website",
    owned: "blog/docs/[...rest]",
    dev: "[...rest]",
    prod: "[...]",
    path: "/*/",
    owner: "ui",
  },
  {
    name: "ui",
    owned: "ui/docs/[...]",
    dev: "[...]",
    prod: "[...rest]",
    path: "/:rest{.+}/",
    owner: "website",
  },
  {
    name: "website",
    owned: "u[slug]i",
    dev: "[slug]i",
    prod: "u[slug]",
    path: "/u[slug]/",
    owner: "ui",
  },
  {
    name: "ui",
    owned: "ui/[slug]",
    dev: "u[slug]",
    prod: "[slug]i",
    path: "/[slug]i/",
    owner: "website",
  },
  {
    name: "website",
    owned: "blog/[slug]",
    dev: "[slug]",
    prod: "[slug]",
    path: "/:slug/",
    owner: "ui",
  },
  {
    name: "website",
    owned: "uikit",
    dev: "ui/detail",
    prod: "ui/index",
    path: "/ui/",
    owner: "ui",
  },
  { name: "ui", owned: "ui/about", dev: "about", prod: "about", path: "/about/", owner: "website" },
] as const;

function devFeedback(cwd: string) {
  const server = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { createServer } from "vite";
    const server = await createServer({ server: { port: 0 } });
    await server.listen();
    console.log("server started");
  `,
    ],
    { cwd },
  );
  onTestFinished(() => {
    server.kill();
  });
  let output = "";
  for (const pipe of [server.stdout, server.stderr]) {
    pipe.on("data", (chunk) => {
      output += chunk;
    });
  }
  async function feedback(...messages: string[]) {
    await vi.waitFor(
      () => {
        for (const message of messages) expect(output).toContain(message);
      },
      { timeout: 10_000 },
    );
    output = "";
  }
  return feedback;
}

async function checkRouteChanges(
  { cwd, file }: ReturnType<typeof fixture>,
  source: string,
  owned: string,
  content: string,
  ...diagnostics: string[]
) {
  const destination = join(cwd, owned);
  mkdirSync(dirname(destination), { recursive: true });
  file(source, content);
  const feedback = devFeedback(cwd);
  async function routeTypes(hasSource: boolean, hasOwned: boolean) {
    if (!source.startsWith("routes/")) return;
    await vi.waitFor(
      () => {
        const types = readFileSync(join(cwd, ".void/routes.d.ts"), "utf8");
        expect(types.includes(source)).toBe(hasSource);
        expect(types.includes(owned)).toBe(hasOwned);
      },
      { timeout: 10_000 },
    );
  }
  await feedback("server started", source, ...diagnostics);
  await routeTypes(true, false);
  renameSync(join(cwd, source), destination);
  await feedback("Route ownership restored");
  await routeTypes(false, true);
  file(source, content);
  await feedback(source, ...diagnostics);
  await routeTypes(true, true);
  file(source, `${content}\n`);
  await feedback(source, ...diagnostics);
  rmSync(join(cwd, source));
  await feedback("Route ownership restored");
  await routeTypes(false, true);
}

test.each([
  ["website", "HTTP", "[slug]/status.dev.ts", "blog/status.ts", http, "ui"],
  ["ui", "WebSocket", "[...rest].dev.ws.ts", "ui/chat.ws.ts", socket, "website"],
] as const)(
  "%s updates server-only %s diagnostics during development",
  async (name, kind, path, owned, handler, owner) => {
    await checkRouteChanges(
      fixture(name),
      `routes/${path}`,
      `routes/${owned}`,
      handler,
      kind,
      `owned by ${owner}`,
    );
  },
  60_000,
);

test.each([...cases, { name: "website", dev: "u*", owned: "post-[slug]" } as const])(
  "$name updates page diagnostics for $dev on a running dev server",
  async ({ name, dev: conflict, owned }) => {
    const app = fixture(name);
    app.file(`pages/${conflict}.prod.tsx`, component);
    const diagnostic = conflict === "u*" ? "Unsupported route pattern" : "owned by";
    await checkRouteChanges(
      app,
      `pages/${conflict}.dev.tsx`,
      `pages/${owned}.tsx`,
      component,
      diagnostic,
    );
  },
  60_000,
);

test.each(cases)(
  "$name blocks misplaced pages at $prod and builds after correction",
  ({ name, prod: conflict, owned, path, owner }) => {
    const { cwd, file } = fixture(name);
    const source = `pages/${conflict}.prod.tsx`;
    file(source, component);
    rejectedBuild(cwd, source, path, name, `owned by ${owner}`, "Move", "/ui");
    rmSync(join(cwd, source));
    file(`pages/${conflict}.dev.tsx`, component);
    file(`pages/${owned}.tsx`, component);
    execFileSync("vp", ["build"], { cwd });
  },
  60_000,
);
