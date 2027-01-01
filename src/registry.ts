type Registration = { worker: string; path: string };

export const domain = "hvn-oss.com";

export function assetsDirectory(path: string) {
  return path === "/" ? "assets" : `${path.slice(1)}/assets`;
}

export function defineRegistry<T extends Record<string, Registration>>(entries: T) {
  const names = Object.keys(entries) as (keyof T & string)[];
  const owners = new Map<string, keyof T & string>();
  const workers = new Set<string>();
  for (const name of names) {
    const { worker, path } = entries[name];
    if (path !== "/" && !/^\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(path)) {
      throw new Error(`Expected a lowercase top-level namespace, got "${path}"`);
    }
    if (owners.has(path)) throw new Error(`Duplicate path: ${path}`);
    if (workers.has(worker)) throw new Error(`Duplicate Worker: ${worker}`);
    owners.set(path, name);
    workers.add(worker);
  }
  const root = owners.get("/");
  if (root === undefined) throw new Error("Missing root application");
  const ownerOf = (requestPath: string) => {
    const [segment] = requestPath.slice(1).split(/[/?#]/, 1);
    return owners.get(`/${segment}`) ?? root;
  };
  for (const name of names) {
    const assets = `/${assetsDirectory(entries[name].path)}/`;
    if (ownerOf(assets) !== name) {
      throw new Error(`${assets} is reserved for ${name}'s client assets`);
    }
  }
  return { registry: entries, ownerOf };
}

export const { registry, ownerOf } = defineRegistry({
  website: { worker: "website", path: "/" },
  ui: { worker: "hvn-ui", path: "/ui" },
});

export type Application = keyof typeof registry;

type PatternConflict = { kind: "unsupported" } | { kind: "overlap"; owner: Application };

export function patternConflict(name: Application, pattern: string): PatternConflict | undefined {
  const segment = pattern.split("/", 2)[1];
  const parameter = /^:[^{}[\]]+(?:\{\.\+\})?$/.test(segment);
  if ((segment.startsWith(":") && !parameter) || (segment.includes("*") && segment !== "*")) {
    return { kind: "unsupported" };
  }
  const mixed = /^([^[]*)\[[^\]]+\](.*)$/.exec(segment);
  if (segment === "*" || parameter || mixed) {
    const prefix = mixed?.[1] ?? "";
    const suffix = mixed?.[2] ?? "";
    return captureConflict(name, { prefix, suffix, splat: false });
  }
  const owner = ownerOf(pattern);
  return owner === name ? undefined : { kind: "overlap", owner };
}

export function captureConflict(
  name: Application,
  { prefix, suffix, splat }: { prefix: string; suffix: string; splat: boolean },
): PatternConflict | undefined {
  const owner = (Object.keys(registry) as Application[]).find((owner) => {
    if (owner === name) return false;
    const { path } = registry[owner];
    // A nonempty parameter can always reach the root's unreserved paths.
    if (path === "/") return true;
    const namespace = path.slice(1);
    // A splat may be empty or consume a slash and push the suffix into a descendant.
    if (splat) return namespace.startsWith(prefix);
    return (
      namespace.length > prefix.length + suffix.length &&
      namespace.startsWith(prefix) &&
      namespace.endsWith(suffix)
    );
  });
  return owner && { kind: "overlap", owner };
}

export function registration(name: Application) {
  if (!Object.hasOwn(registry, name)) throw new Error(`Unknown application: ${name}`);
  return registry[name];
}
