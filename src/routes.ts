import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, normalize, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { ResolvedConfig, ViteDevServer } from "vite";
import { type Application, patternConflict, registry } from "./registry.ts";

async function routeScanner(name: Application, config: ResolvedConfig) {
  const { root, plugins } = config;
  const context = `${name}: Void page discovery failed in ${root}`;
  if (
    !["void:routing", "void-react:pages"].every((id) =>
      plugins.some((plugin) => plugin.name === id),
    )
  ) {
    throw new Error(
      `${context}. Configure voidPlugin() and voidReact() for Void 1.22 to verify pages, HTTP and WebSocket endpoints.`,
    );
  }
  // Void React resolves its pages from the working directory, not Vite's root.
  if (relative(process.cwd(), root) !== "") {
    throw new Error(`${context}. Run Vite from the application root with a matching Vite root.`);
  }
  const discoveryError = (cause: unknown) => new Error(`${context}: ${cause}`, { cause });
  const { scanPages, pagesDir } = await loadPageScanner(root).catch((cause) => {
    throw discoveryError(cause);
  });
  // Void resolves both conventions under the configured sourceDir.
  const routesDir = join(dirname(pagesDir), "routes");
  const endpointError = (cause: unknown) =>
    new Error(
      `${name}: Void HTTP/WebSocket discovery failed in ${routesDir}. Check Void 1.22 compatibility: ${cause}`,
      { cause },
    );
  const scanEndpoints = await loadEndpointScanner(root, routesDir).catch((cause) => {
    throw endpointError(cause);
  });
  return {
    directories: [pagesDir, routesDir],
    async scan(environment: Environment) {
      let endpointClaims;
      try {
        endpointClaims = scanEndpoints(environment);
      } catch (cause) {
        throw endpointError(cause);
      }
      try {
        const { pages } = await scanPages(root, { pagesDir, environment });
        const pageClaims = pages.map(({ pattern, componentPath }) => {
          if (!pattern.startsWith("/") || !componentPath)
            throw new Error("Unsupported Void page metadata");
          const source = sourcePath(root, pagesDir, componentPath);
          return { path: pattern, source, kind: "page" };
        });
        return [...pageClaims, ...endpointClaims];
      } catch (cause) {
        throw discoveryError(cause);
      }
    },
  };
}

function sourcePath(root: string, directory: string, file: string) {
  return relative(root, join(directory, file)).split(sep).join("/");
}

async function loadPageScanner(root: string) {
  const entry = createRequire(join(root, "package.json")).resolve("void/pages");
  const { scanPages, resolvePagesDir }: typeof import("void/pages") = await import(
    pathToFileURL(entry).href
  );
  return { scanPages, pagesDir: resolvePagesDir(root) };
}

type Environment = "dev" | "prod";
type Endpoint = { pattern: string; env: Environment | null };

// Void 1.22 ships its server filename parsers alongside scanPages, but
// doesn't re-export them from void/pages. Read source, never cached route types.
async function loadEndpointScanner(root: string, routesDir: string) {
  const dist = dirname(createRequire(join(root, "package.json")).resolve("void/config"));
  const chunks = readdirSync(dist).filter((file) => /^scan-[\da-f]+\.mjs$/.test(file));
  if (chunks.length !== 1) throw new Error("Cannot locate Void's route scanner");
  const {
    listRouteFiles,
    parseRouteFilename,
    parseWebSocketFilename,
  }: {
    listRouteFiles(dir: string): string[];
    parseRouteFilename(file: string): Endpoint;
    parseWebSocketFilename(file: string): Endpoint;
  } = await import(pathToFileURL(join(dist, chunks[0])).href);
  if (
    typeof listRouteFiles !== "function" ||
    typeof parseRouteFilename !== "function" ||
    typeof parseWebSocketFilename !== "function"
  )
    throw new Error("Unsupported Void route parsers");
  return (environment: Environment) => {
    const claims = [];
    for (const file of listRouteFiles(routesDir)) {
      const socket = /\.ws\.[^.]+$/.test(file);
      const { pattern, env } = socket ? parseWebSocketFilename(file) : parseRouteFilename(file);
      if (!pattern.startsWith("/") || ![null, "dev", "prod"].includes(env))
        throw new Error(`Unsupported route metadata for ${file}`);
      if (env && env !== environment) continue;
      const source = sourcePath(root, routesDir, file);
      claims.push({ path: pattern, source, kind: socket ? "WebSocket endpoint" : "HTTP endpoint" });
    }
    return claims;
  };
}

function validateRoutes(
  name: Application,
  routes: { path: string; source: string; kind: string }[],
) {
  const errors = [];
  for (const { path, source, kind } of routes) {
    const conflict = patternConflict(name, path);
    if (!conflict) continue;
    const context = `${name}: ${source} declares ${kind} ${path}`;
    if (conflict.kind === "unsupported") {
      errors.push(
        `${context}. Unsupported route pattern; use a static first segment owned by ${name}.`,
      );
    } else {
      const { owner } = conflict;
      errors.push(
        `${context}, which can match paths owned by ${owner} (${registry[owner].path}). Move or narrow the ${kind} to a path owned by ${name} (${registry[name].path}).`,
      );
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
}

export async function checkProductionRoutes(name: Application, config: ResolvedConfig) {
  const scanner = await routeScanner(name, config);
  validateRoutes(name, await scanner.scan("prod"));
}

export async function watchRoutes(
  name: Application,
  config: ResolvedConfig,
  watcher: ViteDevServer["watcher"],
) {
  const { logger } = config;
  const scanner = await routeScanner(name, config);
  let invalid = false;
  async function check() {
    try {
      validateRoutes(name, await scanner.scan("dev"));
      if (invalid) logger.info(`[routing] Route ownership restored for ${name}.`);
      invalid = false;
    } catch (error) {
      invalid = true;
      logger.error(`[routing] ${error}`);
    }
  }
  let pending = check();
  watcher.on("all", (_, file) => {
    const path = normalize(file);
    if (scanner.directories.some((dir) => path === dir || path.startsWith(dir + sep))) {
      pending = pending.then(check);
    }
  });
  await pending;
}
