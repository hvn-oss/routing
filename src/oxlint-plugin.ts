import type { ESTree, Plugin, Scope } from "vite-plus/lint/plugins";
import { domain, ownerOf, registry } from "./registry.ts";

const origin = `https://${domain}`;

function definition(scope: Scope | null, name: string) {
  while (scope) {
    const binding = scope.set.get(name);
    if (binding) return binding.defs[0]?.node;
    scope = scope.upper;
  }
}

function voidImport(scope: Scope, node: ESTree.Node, name: string) {
  if (node.type === "JSXMemberExpression" || node.type === "MemberExpression") {
    if (node.type === "MemberExpression" && node.computed) return false;
    if (node.object.type !== "JSXIdentifier" && node.object.type !== "Identifier") return false;
    const spec = definition(scope, node.object.name);
    return (
      (node.property.type === "JSXIdentifier" || node.property.type === "Identifier") &&
      node.property.name === name &&
      spec?.type === "ImportNamespaceSpecifier" &&
      spec.parent.type === "ImportDeclaration" &&
      spec.parent.source.value === "@void/react"
    );
  }
  if (node.type !== "JSXIdentifier" && node.type !== "Identifier") return false;
  const spec = definition(scope, node.name);
  return (
    spec?.type === "ImportSpecifier" &&
    spec.parent.type === "ImportDeclaration" &&
    spec.parent.source.value === "@void/react" &&
    spec.imported.type === "Identifier" &&
    spec.imported.name === name
  );
}

function visitReceiver(scope: Scope, callee: ESTree.Node) {
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "visit"
  ) {
    if (callee.object.type !== "Identifier") return callee.object;
    const decl = definition(scope, callee.object.name);
    if (
      decl?.type === "VariableDeclarator" &&
      decl.id.type === "Identifier" &&
      decl.parent.type === "VariableDeclaration" &&
      decl.parent.kind === "const"
    )
      return decl.init;
  }
  if (callee.type === "Identifier") {
    const decl = definition(scope, callee.name);
    if (
      decl?.type !== "VariableDeclarator" ||
      decl.id.type !== "ObjectPattern" ||
      decl.parent.type !== "VariableDeclaration" ||
      decl.parent.kind !== "const"
    )
      return;
    for (const prop of decl.id.properties) {
      if (
        prop.type === "Property" &&
        !prop.computed &&
        prop.key.type === "Identifier" &&
        prop.key.name === "visit" &&
        prop.value.type === "Identifier" &&
        prop.value.name === callee.name
      )
        return decl.init;
    }
  }
}

const plugin: Plugin = {
  meta: { name: "routing" },
  rules: {
    "document-navigation": {
      meta: { schema: [{ enum: Object.keys(registry) }] },
      create(context) {
        const [app] = context.options;
        function check(node: ESTree.Node, remedy: string) {
          const href =
            node.type === "TemplateLiteral" && !node.expressions.length
              ? node.quasis[0].value.cooked
              : node.type === "Literal"
                ? node.value
                : null;
          if (typeof href !== "string") return;
          if (!href.startsWith("/") && !URL.canParse(href)) return;
          const url = URL.parse(href, origin);
          if (url?.origin !== origin) return;
          const owner = ownerOf(url.pathname);
          if (owner !== app)
            context.report({
              node,
              message: `${app} links to ${href}, owned by ${owner}. ${remedy}`,
            });
        }
        return {
          CallExpression(node) {
            const { callee, arguments: args } = node;
            if (!args[0]) return;
            const router = visitReceiver(context.sourceCode.getScope(node), callee);
            if (
              router?.type === "CallExpression" &&
              voidImport(context.sourceCode.getScope(router), router.callee, "useRouter")
            ) {
              check(args[0], "Use window.location.assign(url).");
            }
          },
          JSXOpeningElement(node) {
            if (!voidImport(context.sourceCode.getScope(node), node.name, "Link")) return;
            let href;
            for (const attr of node.attributes) {
              if (attr.type !== "JSXAttribute") continue;
              const value =
                attr.value?.type === "JSXExpressionContainer" ? attr.value.expression : attr.value;
              if (
                attr.name.name === "reloadDocument" &&
                (!value || value.type !== "Literal" || value.value !== false)
              )
                return;
              if (attr.name.name === "href") href = value;
            }
            if (href) check(href, "Use <Link reloadDocument> or <a>.");
          },
        };
      },
    },
  },
};

export default plugin;
