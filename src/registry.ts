type Registration = { worker: string; path: string };

export function defineRegistry<T extends Record<string, Registration>>(entries: T): T {
  const paths = new Set<string>();
  const workers = new Set<string>();
  for (const { worker, path } of Object.values(entries)) {
    if (path !== "/" && !/^\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(path)) {
      throw new Error(`Expected a lowercase top-level namespace, got "${path}"`);
    }
    if (paths.has(path)) throw new Error(`Duplicate path: ${path}`);
    if (workers.has(worker)) throw new Error(`Duplicate Worker: ${worker}`);
    paths.add(path);
    workers.add(worker);
  }
  if (!paths.has("/")) throw new Error("Missing root application");
  return entries;
}

export const registry = defineRegistry({
  website: { worker: "website", path: "/" },
  ui: { worker: "hvn-ui", path: "/ui" },
});

type Identity = keyof typeof registry;
const owners = new Map(
  (Object.keys(registry) as Identity[]).map((name) => [registry[name].path, name]),
);

export function ownerOf(url: string): Identity {
  const [segment] = url.slice(1).split(/[/?#]/, 1);
  return owners.get(`/${segment}`) ?? owners.get("/")!;
}
