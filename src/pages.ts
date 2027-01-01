import { createRequire } from "node:module";
import { join, normalize, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { ResolvedConfig, ViteDevServer } from "vite";
import { type Application, patternConflict, registry } from "./registry.ts";

async function pageScanner(name: Application, config: ResolvedConfig) {
  const { root, plugins } = config;
  const context = `${name}: Void page discovery failed in ${root}`;
  if (
    !["void:routing", "void-react:pages"].every((id) =>
      plugins.some((plugin) => plugin.name === id),
    )
  ) {
    throw new Error(`${context}. Configure voidPlugin() and voidReact() for Void 1.22.`);
  }
  // Void React resolves its pages from the working directory, not Vite's root.
  if (relative(process.cwd(), root) !== "") {
    throw new Error(`${context}. Run Vite from the application root with a matching Vite root.`);
  }
  const discoveryError = (cause: unknown) => new Error(`${context}: ${cause}`, { cause });
  const { scanPages, pagesDir } = await loadScanner(root).catch((cause) => {
    throw discoveryError(cause);
  });
  return {
    pagesDir,
    async scan(environment: "dev" | "prod") {
      try {
        const { pages } = await scanPages(root, { pagesDir, environment });
        return pages.map(({ pattern, componentPath }) => {
          if (!pattern.startsWith("/") || !componentPath)
            throw new Error("Unsupported Void page metadata");
          const source = relative(root, join(pagesDir, componentPath)).split(sep).join("/");
          return { path: pattern, source };
        });
      } catch (cause) {
        throw discoveryError(cause);
      }
    },
  };
}

async function loadScanner(root: string) {
  const entry = createRequire(join(root, "package.json")).resolve("void/pages");
  const { scanPages, resolvePagesDir }: typeof import("void/pages") = await import(
    pathToFileURL(entry).href
  );
  return { scanPages, pagesDir: resolvePagesDir(root) };
}

function validatePages(name: Application, pages: { path: string; source: string }[]) {
  const errors = [];
  for (const page of pages) {
    const conflict = patternConflict(name, page.path);
    if (!conflict) continue;
    const context = `${name}: ${page.source} declares ${page.path}`;
    if (conflict.kind === "unsupported") {
      errors.push(
        `${context}. Unsupported route pattern; use a static first segment owned by ${name}.`,
      );
    } else {
      const { owner } = conflict;
      errors.push(
        `${context}, which can match paths owned by ${owner} (${registry[owner].path}). Move or narrow the page to a path owned by ${name} (${registry[name].path}).`,
      );
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
}

export async function checkProductionPages(name: Application, config: ResolvedConfig) {
  const scanner = await pageScanner(name, config);
  validatePages(name, await scanner.scan("prod"));
}

export async function watchPages(
  name: Application,
  config: ResolvedConfig,
  watcher: ViteDevServer["watcher"],
) {
  const { logger } = config;
  const scanner = await pageScanner(name, config);
  let invalid = false;
  async function check() {
    try {
      validatePages(name, await scanner.scan("dev"));
      if (invalid) logger.info(`[routing] Page ownership restored for ${name}.`);
      invalid = false;
    } catch (error) {
      invalid = true;
      logger.error(`[routing] ${error}`);
    }
  }
  let pending = check();
  watcher.on("all", (_, file) => {
    const path = normalize(file);
    if (path === scanner.pagesDir || path.startsWith(scanner.pagesDir + sep)) {
      pending = pending.then(check);
    }
  });
  await pending;
}
