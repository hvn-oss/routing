import { fileURLToPath } from "node:url";
import { type Application, registration } from "./registry.ts";

export function routingLint(name: Application) {
  registration(name);
  return {
    jsPlugins: [fileURLToPath(new URL("./oxlint-plugin.mjs", import.meta.url))],
    rules: { "routing/document-navigation": ["error", name] as ["error", Application] },
  };
}
