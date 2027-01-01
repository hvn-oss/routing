import type { ESTree, Plugin, Scope } from "vite-plus/lint/plugins";
import { domain, ownerOf, registry } from "./registry.ts";

const origin = `https://${domain}`;
const methodRemedy =
  'Preserve the request method with a document navigation, e.g. <form method="POST"> for POST.';

function definition(scope: Scope | null, name: string) {
  while (scope) {
    const binding = scope.set.get(name);
    if (binding) return binding.defs[0]?.node;
    scope = scope.upper;
  }
}

function voidSpecifier(scope: Scope, local: string) {
  const spec = definition(scope, local);
  if (spec?.parent?.type === "ImportDeclaration" && spec.parent.source.value === "@void/react")
    return spec;
}

function voidImport(scope: Scope, node: ESTree.Node, name: string) {
  if (node.type === "JSXMemberExpression" || node.type === "MemberExpression") {
    if (node.type === "MemberExpression" && node.computed) return false;
    if (node.object.type !== "JSXIdentifier" && node.object.type !== "Identifier") return false;
    return (
      (node.property.type === "JSXIdentifier" || node.property.type === "Identifier") &&
      node.property.name === name &&
      voidSpecifier(scope, node.object.name)?.type === "ImportNamespaceSpecifier"
    );
  }
  if (node.type !== "JSXIdentifier" && node.type !== "Identifier") return false;
  const spec = voidSpecifier(scope, node.name);
  return (
    spec?.type === "ImportSpecifier" &&
    spec.imported.type === "Identifier" &&
    spec.imported.name === name
  );
}

function constDeclaration(scope: Scope, name: string) {
  const decl = definition(scope, name);
  if (
    decl?.type === "VariableDeclarator" &&
    decl.parent.type === "VariableDeclaration" &&
    decl.parent.kind === "const"
  )
    return decl;
}

function visitReceiver(scope: Scope, callee: ESTree.Node) {
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "visit"
  ) {
    if (callee.object.type !== "Identifier") return callee.object;
    const decl = constDeclaration(scope, callee.object.name);
    if (decl?.id.type === "Identifier") return decl.init;
  }
  if (callee.type === "Identifier") {
    const decl = constDeclaration(scope, callee.name);
    if (decl?.id.type !== "ObjectPattern") return;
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
              check(
                args[0],
                args[1]
                  ? `For GET use window.location.assign(url). ${methodRemedy}`
                  : "Use window.location.assign(url).",
              );
            }
          },
          JSXOpeningElement(node) {
            if (!voidImport(context.sourceCode.getScope(node), node.name, "Link")) return;
            let href;
            let remedy = "Use <Link reloadDocument> or <a>.";
            for (const attr of node.attributes) {
              if (attr.type === "JSXSpreadAttribute") return;
              const value =
                attr.value?.type === "JSXExpressionContainer" ? attr.value.expression : attr.value;
              if (
                (attr.name.name === "reloadDocument" || attr.name.name === "download") &&
                (!value || value.type !== "Literal" || value.value !== false)
              )
                return;
              if (
                attr.name.name === "target" &&
                !(value?.type === "Literal" && value.value === "_self")
              )
                return;
              if (attr.name.name === "href") href = value;
              if (
                attr.name.name === "method" &&
                !(value?.type === "Literal" && value.value === "GET")
              )
                remedy = methodRemedy;
            }
            if (href) check(href, remedy);
          },
        };
      },
    },
  },
};

export default plugin;
