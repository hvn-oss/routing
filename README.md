# @hvn-oss/routing

`0.0.1` verifies distribution for the hvn-oss.com routing package. The ESM
entry point has no side effects or exports. There is no routing API yet.
Reserve `0.0.x` patches for publishing fixes. Hold functional changesets
for `0.1.0`.

## Local checks

Use Node 26 and pnpm 12.31.0. Run `pnpm install --frozen-lockfile`,
`pnpm run check`, `pnpm run typecheck` and `pnpm test`. The test builds
with Vite+, packs the package and installs it outside the checkout. It
checks the public entry point with strict NodeNext TypeScript and Node.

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

For the first release, run:

```sh
npm view @hvn-oss/routing@0.0.1 version dist.integrity dist.attestations
PUBLISHED_VERSION=0.0.1 pnpm exec vp test run tests/index.test.ts
```

Open the provenance link on the npm version page. Match the source commit
and `.github/workflows/release.yml` run to the merged release in
`hvn-oss/routing`. Record the npm version, integrity, provenance, run URL
and consumer result on STO-448.
