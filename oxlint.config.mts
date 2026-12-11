import { readdirSync } from "node:fs";
import { builtinModules } from "node:module";
import { defineConfig } from "oxlint";


const LAYERS = ["core", "formats", "game", "node", "platform", "services", "features", "webview"];
const LEGACY = ["actions", "binary", "commands", "common", "language", "model", "providers", "tools", "ui", "constants", "extension"];

const listFolders = (path: string): string[] => {
    try {
        return readdirSync(path, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name);
    } catch {
        return [];
    }
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const climbingTo = (names: string[], message: string) => ({
    regex: `^(\\.\\./)+(${names.map(escape).join("|")})(/|$)`,
    message,
});

const NODE_BUILTINS = {
    regex: `^(node:.*|(${builtinModules.map(escape).join("|")})(/.*)?)$`,
    message: "Node built-ins belong in src/node.",
};

const VSCODE = {
    name: "vscode",
    message: "Only src/platform, src/services and src/features import vscode.",
};

type Pattern = { regex: string; message: string };
type Path = { name: string; message: string };

const restrict = (
    files: string[],
    { patterns = [], paths = [] }: { patterns?: Pattern[]; paths?: Path[] },
    rule = "no-restricted-imports",
) => ({
    files,
    rules: {
        [rule]: ["error" as const, { paths, patterns }],
    },
});

const below = (layer: string, allowed: string[], description = allowed.join(", ")) =>
    climbingTo(
        [...LAYERS.filter((name) => !allowed.includes(name)), ...LEGACY],
        `src/${layer} imports only ${description}.`,
    );

const features = listFolders("src/features");
const pages = listFolders("src/webview");

const layerRules = [
    restrict(["src/core/**/*.ts"], {
        paths: [VSCODE],
        patterns: [NODE_BUILTINS, below("core", ["core"], "itself")],
    }),
    restrict(["src/formats/**/*.ts"], {
        paths: [VSCODE],
        patterns: [NODE_BUILTINS, below("formats", ["core", "formats"])],
    }),
    restrict(["src/game/**/*.ts"], {
        paths: [VSCODE],
        patterns: [NODE_BUILTINS, below("game", ["core", "formats", "game"])],
    }),
    restrict(["src/node/**/*.ts"], {
        paths: [VSCODE],
        patterns: [below("node", ["core", "formats", "game", "node"])],
    }),
    restrict(["src/platform/**/*.ts"], {
        patterns: [below("platform", ["core", "platform"])],
    }),
    restrict(["src/services/**/*.ts"], {
        patterns: [climbingTo(["features", "webview"], "src/services never imports features or webview code.")],
    }),
    ...features.map((feature) =>
        restrict([`src/features/${feature}/**/*.ts`], {
            patterns: [
                climbingTo(
                    features.filter((name) => name !== feature),
                    "A feature never imports another feature; move what they share down a layer.",
                ),
                {
                    regex: `^(\\.\\./)+webview/(?!${escape(feature)}/protocol$)`,
                    message: `src/features/${feature} imports only webview/${feature}/protocol from the webview.`,
                },
            ],
        }, "eslint-js/no-restricted-imports"),
    ),
    ...pages.map((page) =>
        restrict([`src/webview/${page}/**/*.ts`], {
            paths: [VSCODE],
            patterns: [
                NODE_BUILTINS,
                below(`webview/${page}`, ["core", "formats", "game", "webview"], "core, formats, game, webview/shared and its own folder"),
                climbingTo(
                    pages.filter((name) => name !== page && name !== "shared"),
                    `src/webview/${page} imports only webview/shared and its own folder.`,
                ),
            ],
        }),
    ),
];

const WORD = "/[A-Za-z]{2}/";
const WORDY_TEMPLATE = `TemplateLiteral:has(> TemplateElement[value.raw=${WORD}])`;
const L10N_MESSAGE = "User-visible text goes through l10n.t with a German translation (docs/conventions.md, Localization).";
const untranslated = (selector: string) => ({ selector, message: L10N_MESSAGE });
const l10nRules = {
    files: ["src/**/*.ts"],
    excludeFiles: ["src/test/**"],
    rules: {
        "eslint-js/no-restricted-syntax": ["error" as const,
            untranslated(`CallExpression[callee.property.name=/^show(Information|Warning|Error)Message$/] > Literal[value=${WORD}]`),
            untranslated(`CallExpression[callee.property.name=/^show(Information|Warning|Error)Message$/] > ${WORDY_TEMPLATE}`),
            untranslated(`CallExpression[callee.property.name=/^(showQuickPick|showInputBox|showOpenDialog|showSaveDialog|withProgress)$/] Property[key.name=/^(label|description|detail|placeHolder|prompt|title|openLabel|saveLabel)$/] > Literal.value[value=${WORD}]`),
            untranslated(`CallExpression[callee.property.name=/^(showQuickPick|showInputBox|showOpenDialog|showSaveDialog|withProgress)$/] Property[key.name=/^(label|description|detail|placeHolder|prompt|title|openLabel|saveLabel)$/] > ${WORDY_TEMPLATE}.value`),
            untranslated(`CallExpression[callee.name="element"] > Literal.arguments:nth-child(2)[value=${WORD}]`),
            untranslated(`CallExpression[callee.name="element"] > ${WORDY_TEMPLATE}.arguments:nth-child(2)`),
            untranslated(`AssignmentExpression[left.property.name=/^(textContent|innerText|title|placeholder|ariaLabel)$/] > Literal.right[value=${WORD}]`),
            untranslated(`AssignmentExpression[left.property.name=/^(textContent|innerText|title|placeholder|ariaLabel)$/] > ${WORDY_TEMPLATE}.right`),
            untranslated(`CallExpression[callee.property.name=/^(append|prepend|createTextNode|after|before)$/] > Literal[value=${WORD}]`),
            untranslated(`CallExpression[callee.property.name=/^(append|prepend|createTextNode|after|before)$/] > ${WORDY_TEMPLATE}`),
            untranslated(`CallExpression[callee.property.name="setAttribute"][arguments.0.value=/^(title|placeholder|aria-label)$/] > Literal.arguments:nth-child(2)[value=${WORD}]`),
        ],
    },
};

const platformOnly = {
    files: ["src/features/**/*.ts", "src/services/**/*.ts"],
    rules: {
        "no-restricted-properties": ["error" as const,
            { property: "registerCommand", message: "Register commands with registerCommand from platform/commands.ts, which reports their errors." },
            { property: "registerTextEditorCommand", message: "Register commands with registerCommand from platform/commands.ts, which reports their errors." },
            { property: "getConfiguration", message: "Read settings through the typed accessors of platform/createSettings.ts." },
        ],
    },
};

export default defineConfig({
    plugins: ["typescript", "import"],
    jsPlugins: [{ name: "eslint-js", specifier: "oxlint-plugin-eslint" }],
    categories: { correctness: "off" },
    rules: {
        "typescript/ban-ts-comment": "error",
        "typescript/no-duplicate-enum-values": "error",
        "typescript/no-empty-object-type": "error",
        "typescript/no-explicit-any": "error",
        "typescript/no-extra-non-null-assertion": "error",
        "typescript/no-misused-new": "error",
        "typescript/no-namespace": "error",
        "typescript/no-non-null-asserted-optional-chain": "error",
        "typescript/no-require-imports": "error",
        "typescript/no-this-alias": "error",
        "typescript/no-unnecessary-type-constraint": "error",
        "typescript/no-unsafe-declaration-merging": "error",
        "typescript/no-unsafe-function-type": "error",
        "typescript/no-wrapper-object-types": "error",
        "typescript/prefer-as-const": "error",
        "typescript/prefer-namespace-keyword": "error",
        "typescript/triple-slash-reference": "error",
        "no-array-constructor": "error",
        "no-unused-expressions": "error",
        "no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
        curly: "warn",
        eqeqeq: "warn",
        "no-throw-literal": "warn",
        "import/no-cycle": ["error", { ignoreTypes: false }],
    },
    overrides: [
        {
            files: ["tools/**/*.cjs"],
            rules: { "typescript/no-require-imports": "off" },
        },
        l10nRules,
        platformOnly,
        ...layerRules,
    ],
});
