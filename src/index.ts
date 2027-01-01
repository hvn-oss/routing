import { registry } from "./registry.ts";

const domain = "hvn-oss.com";

export function application(name: keyof typeof registry) {
  if (!Object.hasOwn(registry, name)) throw new Error(`Unknown application: ${name}`);
  const { worker, path } = registry[name];
  const routes =
    path === "/"
      ? [{ pattern: domain, custom_domain: true }]
      : [
          { pattern: domain + path, zone_name: domain },
          { pattern: `${domain}${path}/*`, zone_name: domain },
        ];
  const assetsDir = path === "/" ? "assets" : `${path.slice(1)}/assets`;
  return {
    cloudflare: { name: worker, routes },
    plugin: {
      name: "@hvn-oss/routing",
      config: () => ({ environments: { client: { build: { assetsDir } } } }),
    },
  };
}
