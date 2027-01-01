import { expect, test } from "vite-plus/test";
import { defineRegistry, ownerOf } from "../src/registry.ts";

const root = { worker: "root", path: "/" };
const docs = { worker: "docs", path: "/docs" };

test.each<Record<string, typeof root>>([
  { docs },
  { root, docs: { worker: "docs", path: "/assets" } },
  { root, docs: { ...docs, path: "/" } },
  { root, docs, other: { worker: "other", path: "/docs" } },
  { root, docs, other: { worker: "docs", path: "/other" } },
  ...["", "docs", "/Docs", "/docs/", "/docs/help", "/docs?x", "/*", "/.."].map((path) => ({
    root,
    docs: { ...docs, path },
  })),
])("rejects invalid registrations: %j", (entries) => {
  expect(() => defineRegistry(entries)).toThrow();
});

test.each([
  ["/", "website"],
  ["/ui", "ui"],
  ["/ui/", "ui"],
  ["/ui/missing/page", "ui"],
  ["/ui?from=/home#top", "ui"],
  ["/ui#examples", "ui"],
  ["/?to=/ui", "website"],
  ["/uikit", "website"],
  ["/ui-library", "website"],
  ["/UI", "website"],
])("%s belongs to %s", (url, owner) => {
  expect(ownerOf(url)).toBe(owner);
});
