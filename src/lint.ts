import { fileURLToPath } from "node:url";
import { registry } from "./registry.ts";

type Application = keyof typeof registry;

export function routingLint(name: Application) {
  if (!Object.hasOwn(registry, name)) throw new Error(`Unknown application: ${name}`);
  return {
    jsPlugins: [fileURLToPath(new URL("./oxlint-plugin.mjs", import.meta.url))],
    rules: { "routing/document-navigation": ["error", name] as ["error", Application] },
  };
}
