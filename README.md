# @hvn-oss/routing

The upcoming `0.1.0` configures hvn-oss.com applications at build time.
`0.0.1` only verifies distribution. Reserve `0.0.x` patches for publishing fixes.

Choose an application once, then use its settings in Void 1.22 and Vite:

```ts
// app.ts
import { application } from "@hvn-oss/routing";
export const app = application("ui"); // or "website"
```

```ts
// void.config.ts
import { defineConfig } from "void/config";
import { app } from "./app";

export default defineConfig({
  cloudflare: { ...app.cloudflare, workers_dev: false },
  routing: { typedRoutes: true, trailingSlash: true },
});
```

```ts
// vite.config.ts
import { voidReact } from "@void/react/plugin";
import { defineConfig } from "vite";
import { voidPlugin } from "void";
import { app } from "./app";

export default defineConfig({ plugins: [app.plugin, voidPlugin(), voidReact()] });
```

Keep page paths and typed links explicit. For UI, `pages/ui/index.tsx`
serves `/ui/`; the `hvn-ui` Worker owns `/ui` and `/ui/*` and serves
client assets under `/ui/assets/`. The `website` Worker owns the custom
domain and serves `/assets/`. Visibility and trailing slashes are local choices.

Every URL a page can match must belong to its application. On `website`,
`pages/[slug].tsx`, `pages/u[slug].tsx` and `pages/[...rest].tsx` can all
capture `/ui/`. Narrow the route to `pages/blog/[slug].tsx` or use a
disjoint pattern such as `pages/post-[slug].tsx`. In `ui`, keep parameters
and catch-alls under `pages/ui/`, for example `pages/ui/docs/[...rest].tsx`.

The same checks apply to HTTP and WebSocket endpoints, even without a page.
For example, `routes/api/items/[id].ts` belongs to `website`, while
`routes/ui/rooms/[id].ws.ts` belongs to `ui`. Void 1.22's route scanner
reads the configured source directory on startup and after route changes.
The plugin respects `.dev` and `.prod` suffixes and fails the build if it
cannot verify endpoint discovery.

## Redirects and rewrites

The plugin checks `routing.redirects`, `routing.rewrites`, `routing.fallbacks`
and the public directory's `_redirects`. Only claim sources your application
owns. A literal HTTPS source on another host, such as
`https://hvn-ui.example.workers.dev/*`, can redirect to `https://hvn-oss.com/ui/`
without claiming `/*` on the shared domain.

On `website`, `/old/:id /ui/:id 301` can send visitors to UI. Changing the
status to `200` (fallback) or `200!` (forced rewrite) fails the build because
the website Worker cannot serve `/ui/:id`. Keep substitutions in whole
segments under an owned prefix, e.g. `/old/* /docs/:splat 200`.

## React navigation

Enable the Oxlint rule in Vite+ and run `vp lint` before deploying:

```ts
// vite.config.ts
import { routingLint } from "@hvn-oss/routing/lint";
import { defineConfig } from "vite-plus";

export default defineConfig({ lint: routingLint("website") }); // or "ui"
```

Keep Void client navigation within the current application. Crossing to a
different Worker requires a document load. For example, on the website:

```tsx
<Link href="/uikit" />                    // website: client navigation
<Link href="/ui/?tab=docs#intro" />       // error: owned by ui
<Link href="/ui/?tab=docs#intro" reloadDocument /> // OK
<a href="/ui/">UI</a>                     // OK
```

For programmatic navigation, replace `router.visit("/ui/")` with
`window.location.assign("/ui/")` for GET. For POST, submit a native
`<form method="POST" action="/ui/">` instead. The same rule applies in reverse from UI.

The rule recognizes `Link` and `useRouter` from `@void/react`, including
named aliases and namespace imports. It checks explicit `href` props and the
first argument of `useRouter().visit(...)`, `const router = useRouter()`
followed by `router.visit(...)`, and `const { visit } = useRouter()` (including
renamed bindings). `reloadDocument={false}` still uses client navigation.

Destinations must be string literals or templates without substitutions,
starting with `/` or specifying the `https://hvn-oss.com` origin. Queries
and fragments do not affect ownership. Other origins, page-relative paths,
computed destinations, links with spread props, and custom wrappers
are outside the check. Downloads and links targeting another browsing
context (such as `target="_blank"`) are left to the browser.
Tested with Void 1.22, Vite+ 1.12 and Oxlint 1.99.

## Local checks

Use Node 26 and pnpm 12.31.0. Run `pnpm install --frozen-lockfile`,
`pnpm run check`, `pnpm run typecheck` and `pnpm test`. The test builds
with Vite+, installs the tarball offline outside the checkout, checks its
types and builds both Void applications using installed dependencies.
Local Workers serve the pages and scripts; Cloudflare triggers are checked separately.

## One-time setup

1. Use the public `hvn-oss/routing` repository. Allow GitHub Actions to
   create pull requests in Settings → Actions → General. Require the
   `validate` check on `main` and review the generated version PR.
2. Before merging the first version PR, an npm maintainer with 2FA and
   `@hvn-oss` write access must register the package. From the checked
   `0.0.0` checkout, run `pnpm test`, `npm pack`, then
   `npm publish ./hvn-oss-routing-0.0.0.tgz --access public --tag bootstrap`.
   Skip registration if the package already exists.
3. Configure the npm trusted publisher with
   `npm trust github @hvn-oss/routing --repo hvn-oss/routing --file release.yml --allow-publish`.
   Confirm with `npm trust list @hvn-oss/routing`. Use GitHub Actions,
   workflow filename `release.yml`, no environment, and direct publish
   permission. No npm token is needed in GitHub.

## Release and verification

Pushes to `main` with pending changesets update the Changesets version PR.
Review its version and changelog, approve any pending workflow runs and
merge the PR explicitly. Only a merged bot PR from this repository's
`changeset-release/main` branch can publish. The release workflow rechecks
the merge, then publishes the tested tarball with OIDC and provenance.

To check release metadata, substitute the published version:

```sh
npm view @hvn-oss/routing@0.0.1 version dist.integrity dist.attestations
```

Open the provenance link on the npm version page. Match the source commit
and `.github/workflows/release.yml` run to the merged release in
`hvn-oss/routing`. Record the npm version, integrity, provenance, run URL
and consumer result on the release ticket.
