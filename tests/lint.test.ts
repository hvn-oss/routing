import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { consumer } from "./consumer.ts";

test.each([
  ["website", "/ui/docs?tab=a#top", "/uikit", "ui"],
  ["ui", "https://hvn-oss.com/?ref=ui#top", "/ui/", "website"],
])("%s checks only static Void visits across applications", (app, target, local, owner) => {
  const cwd = consumer();
  const page = `import { useRouter as useNavigation } from "@void/react";
export function Page({ other, path }) {
  const nav = useNavigation();
  nav.visit("${target}");
  nav.visit("${local}");
  nav.visit(path);
  other.visit("${target}");
  return null;
}`;
  const result = lint(cwd, app, page);
  expect(result.status, result.stdout).toBe(1);
  expect(result.stdout).toContain("Page.tsx:4:");
  expect(result.stdout).toContain(`owned by ${owner}`);
  expect(result.stdout).toContain("location.assign");
  const fixed = lint(cwd, app, page.replace("nav.visit", "window.location.assign"));
  expect(fixed.status, fixed.stdout + fixed.stderr).toBe(0);
});

test("namespace imports and destructured visits keep their Void identity", () => {
  const cwd = consumer();
  const page = `import * as Void from "@void/react";
export function Page({ slug }) {
  const { visit: go } = Void.useRouter();
  go(\`/ui\`);
  Void.useRouter().visit("//hvn-oss.com/ui/");
  return <><Void.Link href="/ui/" /><Void.Link href={\`/ui/\${slug}\`} /></>;
}`;
  const result = lint(cwd, "website", page);
  expect(result.status, result.stdout).toBe(1);
  for (const line of [4, 5, 6]) expect(result.stdout).toContain(`Page.tsx:${line}:`);
  const fixed = lint(cwd, "website", page.replaceAll("/ui", "/ui-library"));
  expect(fixed.status, fixed.stdout + fixed.stderr).toBe(0);
});

test("UI checks Void links by binding and origin", () => {
  const cwd = consumer();
  const page = `import { Link as Go } from "@void/react";
export const Page = ({ href, Link }) => <>
  <Go href={"https://hvn-oss.com/docs?q=1#top"} reloadDocument={false} />
  <Go href="/ui/missing" />
  <Go href="https://other.example/docs" />
  <Go href={href} />
  <Go href="/docs" reloadDocument={true} />
  <Link href="/" />
  <a href="/">Home</a>
</>;`;
  const result = lint(cwd, "ui", page);
  expect(result.stdout).toMatch(/ui.*https:\/\/hvn-oss.com\/docs\?q=1#top.*owned by website/);
  expect(result.status).toBe(1);
  const fixed = lint(cwd, "ui", page.replace("{false}", "{true}"));
  expect(fixed.status, fixed.stdout + fixed.stderr).toBe(0);
});

function lint(cwd: string, app: string, source: string) {
  writeFileSync(
    join(cwd, "vite.config.ts"),
    `
    import { routingLint } from "@hvn-oss/routing/lint";
    export default { lint: routingLint("${app}") };
  `,
  );
  writeFileSync(join(cwd, "Page.tsx"), source);
  return spawnSync("oxlint", ["-c", "vite.config.ts", "--format=agent", "Page.tsx"], {
    cwd,
    encoding: "utf8",
  });
}

test("website links to UI require a document load", () => {
  const cwd = consumer();
  const page = `import { Link } from "@void/react";
export const Page = () => <Link href="/ui?from=home#intro" />;`;
  const result = lint(cwd, "website", page);
  expect(result.status, result.stderr).toBe(1);
  expect(result.stdout).toContain("Page.tsx:2:");
  expect(result.stdout).toMatch(/website.*\/ui\?from=home#intro.*owned by ui/);
  expect(result.stdout).toContain("reloadDocument");
  const fixed = lint(cwd, "website", page.replace("href", "reloadDocument href"));
  expect(fixed.status, fixed.stdout + fixed.stderr).toBe(0);
});
