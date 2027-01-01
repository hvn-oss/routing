import { type Application, assetsDirectory, domain, registration } from "./registry.ts";

export function application(name: Application) {
  const { worker, path } = registration(name);
  const routes =
    path === "/"
      ? [{ pattern: domain, custom_domain: true }]
      : [
          { pattern: domain + path, zone_name: domain },
          { pattern: `${domain}${path}/*`, zone_name: domain },
        ];
  const assetsDir = assetsDirectory(path);
  return {
    cloudflare: { name: worker, routes },
    plugin: {
      name: "@hvn-oss/routing",
      config: () => ({ environments: { client: { build: { assetsDir } } } }),
    },
  };
}
