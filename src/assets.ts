import { existsSync, readdirSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import type { Plugin } from "vite";
import { checkProductionPages, watchPages } from "./pages.ts";
import { configRuleError, directiveError } from "./rules.ts";
import { type Application, assetsDirectory, ownerOf, registry } from "./registry.ts";

const directives = new Set(["_headers", "_redirects", ".assetsignore"]);

function clientDirectory(name: Application) {
  return assetsDirectory(registry[name].path);
}

function violation(name: Application, source: string, url: string) {
  const owner = ownerOf(url);
  if (owner !== name) {
    return `${name}: ${source} claims ${url}, owned by ${owner}. Move it under /${clientDirectory(name)}/ or to ${owner}.`;
  }
}

function directoryError(
  name: Application,
  root: string,
  directory: string,
  metadata = new Set<string>(),
) {
  if (!directory || !existsSync(directory)) return;
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory() || entry.name === ".DS_Store") continue;
    const file = join(entry.parentPath, entry.name);
    const path = relative(directory, file).replaceAll("\\", "/");
    if (directives.has(path) || metadata.has(path)) continue;
    const error = violation(name, relative(root, file), `/${path}`);
    if (error) return error;
  }
}

export function routingPlugin(name: Application): Plugin {
  const assetsDir = clientDirectory(name);
  return {
    name: "@hvn-oss/routing",
    config: () => ({ environments: { client: { build: { assetsDir } } } }),
    writeBundle(output, bundle) {
      if (this.environment.name !== "client") return;
      const { root, build } = this.environment.config;
      const clientRoot = resolve(root, build.outDir);
      const prefix = relative(clientRoot, resolve(root, output.dir ?? build.outDir)).replaceAll(
        "\\",
        "/",
      );
      if (prefix === ".." || prefix.startsWith("../")) {
        this.error(
          `${name}: cannot verify client output ${output.dir} outside ${clientRoot}. Remove the output directory override.`,
        );
      }
      const { manifest, ssrManifest } = build;
      const metadata = new Set([
        manifest === true ? ".vite/manifest.json" : manifest || "",
        ssrManifest === true ? ".vite/ssr-manifest.json" : ssrManifest || "",
      ]);
      for (const { fileName } of Object.values(bundle)) {
        if (metadata.has(fileName) || directives.has(fileName)) continue;
        const error = violation(
          name,
          `client output ${fileName}`,
          posix.join("/", prefix, fileName),
        );
        if (error) this.error(error);
      }
      const error =
        directiveError(name, root, clientRoot) ?? directoryError(name, root, clientRoot, metadata);
      if (error) this.error(error);
    },
    async configureServer({ config, middlewares, watcher, ws }) {
      await watchPages(name, config, watcher);
      // Void restarts Vite when the config or one of its imports changes.
      const configured = await configRuleError(name, config.root);
      if (!config.publicDir && !configured) return;
      let error: string | undefined;
      function refresh() {
        const next =
          configured ??
          directiveError(name, config.root, config.publicDir) ??
          directoryError(name, config.root, config.publicDir);
        if (next === error) return;
        error = next;
        if (error) {
          config.logger.error(error);
          ws.send({ type: "error", err: { message: error, stack: "" } });
        } else {
          ws.send({ type: "full-reload" });
        }
      }
      if (config.publicDir) watcher.add(config.publicDir);
      watcher.on("all", (_, file) => {
        if (file === config.publicDir || file.startsWith(`${config.publicDir}/`)) refresh();
      });
      refresh();
      middlewares.use((_req, res, next) => {
        if (!error) return next();
        res.statusCode = 500;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(error);
      });
    },
    async configResolved(config) {
      const build = config.environments.client.build;
      if (config.command === "build" && !build.write) {
        throw new Error(
          `${name}: cannot verify client output with build.write disabled. Re-enable client writes.`,
        );
      }
      if (config.experimental.renderBuiltUrl) {
        throw new Error(
          `${name}: cannot verify Vite experimental.renderBuiltUrl. Remove the override to keep URLs under /${assetsDir}/.`,
        );
      }
      const assetsError = violation(
        name,
        "Vite client assetsDir",
        posix.join("/", build.assetsDir, "/"),
      );
      if (assetsError) throw new Error(assetsError);
      if (config.base !== "/") {
        const url = posix.join("/", config.base, build.assetsDir, "/");
        const error = violation(name, "Vite base", url);
        throw new Error(
          `${error ?? `${name}: unsupported Vite base ${config.base} for ${url}.`} Set base to "/" for Void.`,
        );
      }
      if (config.command === "build" && build.copyPublicDir) {
        const error = directoryError(name, config.root, config.publicDir);
        if (error) throw new Error(error);
      }
      if (config.command === "build") {
        await checkProductionPages(name, config);
        const error =
          (await configRuleError(name, config.root)) ??
          directiveError(name, config.root, config.publicDir);
        if (error) throw new Error(error);
      }
    },
  };
}
