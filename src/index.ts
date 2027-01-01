import { routingPlugin } from "./assets.ts";
import { type Application, domain, registration } from "./registry.ts";

export function application(name: Application) {
  const { worker, path } = registration(name);
  const routes =
    path === "/"
      ? [{ pattern: domain, custom_domain: true }]
      : [
          { pattern: domain + path, zone_name: domain },
          { pattern: `${domain}${path}/*`, zone_name: domain },
        ];
  // Keep Vite's hook types out of the standalone Cloudflare consumer's declarations.
  const plugin: { name: string } = routingPlugin(name);
  return {
    cloudflare: { name: worker, routes },
    plugin,
  };
}
