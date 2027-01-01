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

export function registration(name: Application) {
  if (!Object.hasOwn(registry, name)) throw new Error(`Unknown application: ${name}`);
  return registry[name];
}
