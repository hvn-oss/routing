import { existsSync, readdirSync } from "node:fs";
import { join, posix, relative } from "node:path";
import type { Plugin, ResolvedConfig } from "vite";
import { type Application, assetsDirectory, ownerOf, registry } from "./registry.ts";

const directives = new Set(["_headers", "_redirects", ".assetsignore"]);

function violation(name: Application, source: string, url: string) {
  const owner = ownerOf(url);
  if (owner !== name) {
    return `${name}: ${source} claims ${url}, owned by ${owner}. Move it under /${assetsDirectory(registry[name].path)}/ or to ${owner}.`;
  }
}

function publicError(name: Application, { publicDir, root }: ResolvedConfig) {
  if (!publicDir || !existsSync(publicDir)) return;
  for (const entry of readdirSync(publicDir, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory() || entry.name === ".DS_Store") continue;
    const file = join(entry.parentPath, entry.name);
    const path = relative(publicDir, file).replaceAll("\\", "/");
    if (directives.has(path)) continue;
    const error = violation(name, relative(root, file), `/${path}`);
    if (error) return error;
  }
}

export function assetPlugin(name: Application): Plugin {
  const assetsDir = assetsDirectory(registry[name].path);
  return {
    name: "@hvn-oss/routing",
    config: () => ({ environments: { client: { build: { assetsDir } } } }),
    writeBundle(_, bundle) {
      if (this.environment.name !== "client") return;
      const { manifest, ssrManifest } = this.environment.config.build;
      const metadata = new Set([
        manifest === true ? ".vite/manifest.json" : manifest,
        ssrManifest === true ? ".vite/ssr-manifest.json" : ssrManifest,
      ]);
      for (const { fileName } of Object.values(bundle)) {
        if (metadata.has(fileName) || directives.has(fileName)) continue;
        const error = violation(name, `client output ${fileName}`, `/${fileName}`);
        if (error) this.error(error);
      }
    },
    configureServer({ config, middlewares, watcher, ws }) {
      if (!config.publicDir) return;
      let error: string | undefined;
      function refresh() {
        const next = publicError(name, config);
        if (next === error) return;
        error = next;
        if (error) {
          config.logger.error(error);
          ws.send({ type: "error", err: { message: error, stack: "" } });
        } else {
          ws.send({ type: "full-reload" });
        }
      }
      watcher.add(config.publicDir);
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
    configResolved(config) {
      const build = config.environments.client.build;
      if (config.experimental.renderBuiltUrl) {
        throw new Error(
          `${name}: cannot verify Vite experimental.renderBuiltUrl. Remove the override to keep URLs under /${assetsDir}/.`,
        );
      }
      const directoryError = violation(
        name,
        "Vite client assetsDir",
        posix.join("/", build.assetsDir, "/"),
      );
      if (directoryError) throw new Error(directoryError);
      if (config.base !== "/") {
        const url = posix.join("/", config.base, build.assetsDir, "/");
        const error = violation(name, "Vite base", url);
        throw new Error(
          `${error ?? `${name}: unsupported Vite base ${config.base} for ${url}.`} Set base to "/" for Void.`,
        );
      }
      if (config.command === "build" && build.copyPublicDir) {
        const error = publicError(name, config);
        if (error) throw new Error(error);
      }
    },
  };
}
