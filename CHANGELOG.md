# @hvn-oss/routing

## 0.1.0

### Minor Changes

- af233de: Report misplaced public files during development and reject production builds
  when public files or generated client assets cross application namespaces.
- a0b5665: Report HTTP and WebSocket endpoints that cross application boundaries in
  development and reject them in production builds, even without a matching page.
- 3a167f2: Use `routingLint` from `@hvn-oss/routing/lint` to report cross-application
  Void React links and visits in Oxlint and suggest document navigation.
- 41ff20a: Validate Void routing rules and public `_redirects` during development and production builds. Allow redirects across applications while keeping rewrites and fallbacks within their owner.
- 6a78641: Select `application("website")` or `application("ui")` to configure Cloudflare
  Worker names, routes and Vite client asset directories from the local registry.
  UI owns `/ui` and its descendants on hvn-oss.com. The website owns every
  other path, including `/uikit` and `/UI`.
- 03cc1df: Report misplaced Void React pages during development and reject conflicting
  pages or unsupported page discovery in production builds. Check dynamic,
  mixed and catch-all patterns against every registered namespace.

## 0.0.1

### Patch Changes

- 7140663: Verify public npm distribution, provenance and TypeScript resolution with an empty ESM entry point.
