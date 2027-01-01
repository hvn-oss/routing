import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import type { VoidConfig } from "void/config";
import { type Application, captureConflict, domain, patternConflict } from "./registry.ts";

// Void 1.22 caches the evaluated config here. Re-evaluating the TS file with
// another loader could give us different rules from those the Worker uses.
async function loadRules(root: string) {
  const dist = dirname(createRequire(join(root, "package.json")).resolve("void/config"));
  const chunks = readdirSync(dist).filter((file) => /^project-paths-[\da-f]+\.mjs$/.test(file));
  if (chunks.length !== 1) throw new Error("Cannot locate Void's project config loader");
  const { loadVoidConfig } = await import(pathToFileURL(join(dist, chunks[0])).href);
  return loadVoidConfig(root) as { source: string; value: VoidConfig } | null;
}

function ruleError(name: Application, location: string, source: string, rewrite?: string) {
  const host = /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})(\/.*)?$/i.exec(source);
  const path = host ? host[2] || "/" : source;
  const context = `${name}: ${location} ${source}${rewrite === undefined ? "" : ` → ${rewrite}`}`;
  const captures = new Map<string, { splat: boolean; whole: boolean }>();
  function check(value: string, role: "source" | "target") {
    const target = role === "target";
    const unsupported = `${context}: unsupported rule. Use absolute paths, literal HTTPS hosts and whole-segment captures such as /docs/:id or /docs/* → /blog/:splat.`;
    if (!value.startsWith("/") || value.startsWith("//") || /[\\?#\s{}[\]]/.test(value))
      return unsupported;
    const segments = value.slice(1).split("/");
    let conflict = patternConflict(name, value);
    for (const [index, segment] of segments.entries()) {
      if (/^(?:\.|%2e){1,2}$/i.test(segment)) return unsupported;
      if (!/[:*]/.test(segment)) continue;
      const match = /^([^:*]*)(?::([a-zA-Z_]\w*)(\*)?|(\*))([^:*]*)$/.exec(segment);
      if (!match) return unsupported;
      const [, prefix, key, rest, star, suffix] = match;
      const id = key ?? "splat";
      const whole = !prefix && !suffix;
      let splat = !!(rest || star);
      if (target) {
        const capture = captures.get(id);
        // A partial capture could extract ".." from an otherwise ordinary slug.
        if (star || !capture?.whole) return unsupported;
        splat = capture.splat;
      } else {
        if (captures.has(id)) return unsupported;
        captures.set(id, { splat, whole });
      }
      if (index === 0) conflict = captureConflict(name, { prefix, suffix, splat });
      // An affix can combine with a capture to form ".." (including encoded
      // dots). A splat can also put the two affixes on separate segments.
      if (target && !whole && !conflict) {
        const dots = ["..", "%2e.", ".%2e", "%2e%2e"];
        if (
          dots.some((dot) => {
            const start = dot.startsWith(prefix.toLowerCase());
            const end = dot.endsWith(suffix.toLowerCase());
            return splat ? (prefix && start) || (suffix && end) : start && end;
          })
        )
          return unsupported;
      }
    }
    if (!target && host && host[1].toLowerCase() !== domain) return;
    if (conflict?.kind === "unsupported") return unsupported;
    if (conflict) {
      const fix = target
        ? `Keep the target in ${name} or use a redirect.`
        : `Narrow the source to a path owned by ${name}.`;
      return `${context}: ${value} can match paths owned by ${conflict.owner}. ${fix}`;
    }
  }
  return check(path, "source") ?? (rewrite === undefined ? undefined : check(rewrite, "target"));
}

export function directiveError(name: Application, root: string, directory: string) {
  const file = join(directory, "_redirects");
  if (!directory || !existsSync(file)) return;
  const lines = readFileSync(file, "utf8").split("\n");
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const location = `${relative(root, file)}:${index + 1}`;
    const [source, destination, status = "302", extra] = line.split(/\s+/);
    if (!destination || extra || !/^(200|30[12378])!?$/.test(status)) {
      return `${name}: ${location}: unsupported directive "${line}". Use source destination [200|301|302|303|307|308].`;
    }
    const error = ruleError(
      name,
      location,
      source,
      status.startsWith("200") ? destination : undefined,
    );
    if (error) return error;
  }
}

export async function configRuleError(name: Application, root: string) {
  try {
    const config = await loadRules(root);
    const routing = config?.value.routing;
    if (!config || !routing) return;
    for (const kind of ["redirects", "rewrites", "fallbacks"] as const) {
      for (const source of Object.keys(routing[kind] ?? {})) {
        const error = ruleError(
          name,
          `${config.source}#routing.${kind}`,
          source,
          kind === "redirects" ? undefined : routing[kind]?.[source],
        );
        if (error) return error;
      }
    }
  } catch (error) {
    return `${name}: cannot verify Void routing rules in ${root}: ${error}. Use Void 1.22.`;
  }
}
