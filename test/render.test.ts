import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, inject, it } from "vitest";

import { convert } from "../src/convert.ts";
import type { Comment, Target } from "../src/model.ts";
import { loadProject } from "../src/project.ts";
import { renderHtml } from "../src/render/html.ts";
import { renderMarkdown } from "../src/render/markdown.ts";
import { inlineMarkdown, markdownTree } from "../src/render/shared.ts";
import { fixture, query } from "./helpers.ts";

const fixtures = join(import.meta.dirname, "fixtures");

describe("renderMarkdown", () => {
  const files = renderMarkdown(fixture(["classes", "heritage"]), {
    basePath: "/api/",
  });

  it.each(["/api", "/api/"])("links with the base path %s", (basePath) => {
    expect(
      renderMarkdown(fixture(["classes"]), { basePath }).get("index.md"),
    ).toContain("(/api/classes/Base.md)");
  });

  it("writes a page per module and declaration, linking with the base path", () => {
    expect([...files.keys()]).toStrictEqual([
      "index.md",
      "modules/classes.md",
      "classes/classes.Base.md",
      "classes/classes.Derived.md",
      "interfaces/classes.Indexed.md",
      "interfaces/classes.Runner.md",
      "modules/heritage.md",
      "interfaces/heritage.Wrapper.md",
    ]);
  });

  it("indexes declarations with the first paragraph of their summary", () => {
    expect(files.get("modules/classes.md")).toContain(
      "| [Base](/api/classes/classes.Base.md) | Base docs. |",
    );
  });

  it("sections members by category", () => {
    expect(
      files.get("interfaces/heritage.Wrapper.md")!.match(/^## .*/gmu),
    ).toStrictEqual(["## Extends", "## Math", "## Other"]);
  });

  it("sections accessors by their getters' categories", () => {
    expect(
      renderMarkdown(fixture(["rendering"])).get("classes/Cache.md"),
    ).toMatch(/^## Settings\n\n### mode$/mu);
  });

  it("links inherited members to the members they are inherited from", () => {
    expect(files.get("classes/classes.Derived.md")).toContain(
      "#### Inherited from\n\n[`Base.value`](/api/classes/classes.Base.md#value)",
    );
  });
});

describe("renderMarkdown of READMEs", () => {
  it("writes the READMEs of packages on their modules' pages", () => {
    const files = renderMarkdown(
      loadProject(join(fixtures, "monorepo"), { packages: ["packages/*"] }),
    );

    expect(files.get("modules/one.md")).toContain("# one");
  });

  it("writes READMEs as they are", () => {
    const readme = "    npm install my-library\n";

    expect(
      renderMarkdown({ name: "p", readme, modules: [] }).get("index.md"),
    ).toBe(readme);
  });
});

describe("renderMarkdown of special cases", () => {
  const files = renderMarkdown(fixture(["rendering"]));

  it("writes code with backticks in longer code spans", () => {
    expect(files.get("functions/id.md")).toContain(
      `## Returns\n\n\`\` \`item- \`\`\${\`number\`}\`\` \` \`\``,
    );
  });

  it("escapes pipes in the names of table cells", () => {
    expect(files.get("types/Keys.md")).toContain("| `a\\|b` |");
  });

  it("writes the signatures of methods in tables", () => {
    expect(files.get("types/Hooks.md")).toContain(
      "| `onError` | (`error`) => `void` |",
    );
  });

  it("documents methods named new as methods", () => {
    expect(files.get("interfaces/Factory.md")).toContain(
      '```ts\n"new"(name): string;\n```',
    );
  });

  it("writes the names of optional methods as keys", () => {
    expect(files.get("interfaces/Events.md")).toContain('"on-error"?(): void;');
  });

  it("writes the overloads of methods in tables", () => {
    expect(files.get("types/Codec.md")).toContain(
      "| `decode` | ((`value`) => `string`) & ((`value`) => [`Uint8Array`](",
    );
  });

  it("documents a member of several categories once", () => {
    expect(
      files.get("interfaces/Multi.md")!.match(/^### both$/gmu),
    ).toHaveLength(1);
  });

  it("writes pages for the categories of declarations with enough members", () => {
    const project = fixture(["rendering"]);
    const split = renderMarkdown(project, { categoryPages: 4 });

    expect([
      [...split.keys()].filter((path) => path.startsWith("interfaces/Multi")),
      split.get("interfaces/Multi.md"),
      split.get("interfaces/Multi/b.md"),
      renderMarkdown(project, { categoryPages: 5 }).has(
        "interfaces/Multi/a.md",
      ),
    ]).toStrictEqual([
      [
        "interfaces/Multi.md",
        "interfaces/Multi/a.md",
        "interfaces/Multi/b.md",
        // Not `index.md`, which sites serve as the directory's page.
        "interfaces/Multi/index-category.md",
        "interfaces/Multi/other.md",
      ],
      expect.stringContaining(
        '## [A](Multi/a.md)\n\nThe first category.\n\n| Property | Description |\n| - | - |\n| <a id="both"></a>[both](Multi/a.md#both) | In two categories. |',
      ),
      expect.stringMatching(
        /^# Multi: B\n\nMembers of \[`Multi`\]\(\.\.\/Multi\.md\)\.\n\nSee \[both\]\(a\.md#both\)\.\n\n\*\*\*\n\n## second$/mu,
      ),
      false,
    ]);
  });

  it("does not count default constructors toward category pages", () => {
    const project = fixture(["rendering"]);
    const cache = project.modules[0].children!.find(
      (child) => child.name === "Cache",
    )!;
    const declared = cache.children!.filter((child) => child.implicit !== true);

    expect([
      cache.children!.length - declared.length,
      [
        ...renderMarkdown(project, {
          categoryPages: declared.length + 1,
        }).keys(),
      ].some((path) => path.startsWith("classes/Cache/")),
    ]).toStrictEqual([1, false]);
  });

  it("describes properties of function types as functions", () => {
    expect(
      renderMarkdown(fixture(["rendering"])).get("interfaces/Handlers.md"),
    ).toContain(
      "Handles values.\n\n#### Parameters\n\n| Parameter | Type | Description |\n| - | - | - |\n| `value` | `string` | The value. |\n\n#### Returns\n\n`boolean`\n\nWhether it was handled.",
    );
  });

  it("describes a variable's function type once, with its comment's tags", () => {
    const page = files.get("variables/load.md")!;

    expect([
      page.includes("## Returns\n\n`number`\n\nThe count."),
      page.match(/^## See$/gmu)?.length,
    ]).toStrictEqual([true, 1]);
  });

  it.each([
    "Zero when empty.",
    "A nonnegative number.",
    "protected abstract refresh(): void;",
    "static get count(): number;",
  ])("documents accessors and methods with %s", (text) => {
    expect(files.get("classes/Cache.md")).toContain(text);
  });

  it("writes the types accessors read in member tables", () => {
    expect(files.get("types/Settings.md")).toContain("| `volume` | `number` |");
  });

  it("documents index signatures of type aliases, keeping key types", () => {
    const page = files.get("types/Lookup.md")!;

    expect([
      page.includes("type Lookup = { [key: string]: number };"),
      page.includes("Values by key."),
      page.includes("## Type Declaration"),
    ]).toStrictEqual([true, true, false]);
  });

  it("documents index signatures", () => {
    expect(files.get("interfaces/Dictionary.md")).toMatch(
      /Values by name\.\n\nThe value\.\n\n### Example\n\n```ts\ndictionary\.a;/u,
    );
  });
});

describe("renderHtml", () => {
  it("points to the members Node.js documents for classes extending its own", async () => {
    const files = await renderHtml(fixture(["builtins"]));

    expect(files.get("classes/Stream.html")).toContain(
      '<p class="relation">Also has the members of <code><a class="n" href="https://nodejs.org/api/stream.html#class-streamtransform">Transform</a></code>, documented by Node.js.</p>',
    );
    // Without type arguments, which may be another class's parameters.
    expect(files.get("classes/Events.html")).toContain(
      '<p class="relation">Also has the members of <code><a class="n" href="https://nodejs.org/api/events.html#class-eventemitter">EventEmitter</a></code>, documented by Node.js.</p>',
    );
  });

  it.each([
    [
      "function",
      ["functions/export_.html"],
      [["index.html", "functions/export_.html"]],
    ],
    [
      "class",
      ["classes/export_.html"],
      [["index.html", "classes/export_.html"]],
    ],
    [
      "interface",
      ["interfaces/export_.html"],
      [["index.html", "interfaces/export_.html"]],
    ],
    [
      "namespace",
      [
        "functions/export_.f.html",
        "interfaces/T.html",
        "modules/export_.html",
        "types/A.html",
        "variables/export_.x.html",
      ],
      [
        ["index.html", "modules/export_.html"],
        ["modules/export_.html", "../variables/export_.x.html"],
        ["functions/export_.f.html", "../interfaces/T.html"],
      ],
    ],
  ] as const)("documents %s export assignments", async (kind, paths, links) => {
    const root = inject("fixtures");
    const files = await renderHtml(
      convert({
        name: "test",
        entryPoints: [
          {
            name: "test",
            file: join(root, `export-assignment-${kind}.d.cts`),
          },
        ],
        roots: [root],
      }),
    );

    expect(
      [...files.keys()]
        .filter((path) => path.includes("/") && path.endsWith(".html"))
        .toSorted(),
    ).toStrictEqual(paths);

    for (const [page, target] of links) {
      expect(files.get(page)).toContain(`href="${target}"`);
    }
  });

  it("documents the separate pages of merged type and value exports", async () => {
    const files = await renderHtml(fixture(["merged-type-value"]));

    expect(
      [...files.keys()]
        .filter((path) => /\/(?:I|Kind|merged(?:\.x)?)\.html$/u.test(path))
        .toSorted(),
    ).toStrictEqual([
      "functions/merged.html",
      "interfaces/I.html",
      "modules/merged.html",
      "types/Kind.html",
      "variables/I.html",
      "variables/Kind.html",
      "variables/merged.x.html",
    ]);
    expect(files.get("types/Instance.html")).toContain(
      'href="../interfaces/I.html"',
    );
    expect(files.get("types/Constructor.html")).toContain(
      'href="../variables/I.html"',
    );
    expect(files.get("types/KindValue.html")).toContain(
      'href="../variables/Kind.html"',
    );
    expect(files.get("types/MergedValue.html")).toContain(
      'href="../functions/merged.html"',
    );
    expect(files.get("modules/merged.html")).toContain(
      'href="../variables/merged.x.html"',
    );
    // Links find members of whichever declaration has them.
    expect(files.get("types/Linked.html")).toContain(
      'href="../variables/merged.x.html"',
    );
    // Also through re-exports and namespace imports.
    expect(
      files
        .get("types/AliasLinked.html")!
        .match(/variables\/merged\.x\.html/gu),
    ).toHaveLength(2);
    // Other projects link to what typeref documented the names as before.
    expect(JSON.parse(files.get("symbols.json")!)).toMatchObject({
      symbols: Object.fromEntries([
        ["I", "interfaces/I.html"],
        ["Kind", "variables/Kind.html"],
        ["merged", "functions/merged.html"],
        ["merged.x", "variables/merged.x.html"],
        ["Alias", "variables/Kind.html"],
        ["Box.value", "variables/Box.html#value"],
        ["N.x", "classes/N.x.html"],
        ["P.x", "interfaces/P.html#x"],
        ["C.Tool", "classes/C.html#tool"],
      ]),
    });
  });

  it("splits only what it documents, as each use needs", async () => {
    const directory = join(inject("fixtures"), "split-declarations");
    function write(path: string, text: string): string {
      const file = join(directory, path);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, text);
      return file;
    }
    try {
      write(
        "node_modules/dep/package.json",
        '{ "name": "dep", "types": "index.d.ts" }',
      );
      write(
        "node_modules/dep/index.d.ts",
        "export interface D {}\nexport declare const D: {};",
      );
      write(
        "impl.ts",
        "export interface I { v: string }\nexport declare const I: { new (): I };\nexport interface N { n: string }\nexport declare namespace N { interface Nested { a: string } }",
      );
      const index = write(
        "index.ts",
        `export type { I, N } from "./impl";
declare const Early: EarlyConstructor;
interface Early { early: string }
interface EarlyConstructor { new (): Early }
declare const Alias: typeof Early;
export declare class FromAlias extends Alias {}
export { D } from "dep";
export function over(value: string): void;
export function over(value: number): void;
export function over(value: unknown): void {}
interface Base { inherited: string }
interface BaseConstructor { new (): Base }
declare const Base: BaseConstructor;
export declare class Derived extends Base {}
declare function factory(): void;
declare namespace factory { const version: string }
export declare function make(): typeof factory;
export declare function merged(): void;
export declare namespace merged { const x: number }`,
      );
      const other = write(
        "other.ts",
        "/** See {@link merged.x}. */\nexport type Linked = number;",
      );
      const project = convert({
        name: "p",
        entryPoints: [
          { name: "index", file: index },
          { name: "other", file: other },
        ],
        roots: [directory],
        shouldDocumentUnexported: true,
      });
      const files = await renderHtml(project);
      const children = project.modules[0].children ?? [];
      function named(name: string) {
        return children.filter((child) => child.name === name);
      }
      const paths = [...files.keys()];

      // `export type` exports only the interface.
      expect
        .soft(named("I").map((child) => child.kind))
        .toStrictEqual(["Interface"]);
      expect
        .soft(
          paths.filter(
            (path) => path.includes("variables/") && path.endsWith(".I.html"),
          ),
        )
        .toStrictEqual([]);
      // Namespaces' types stay with them.
      expect.soft(paths.some((path) => path.includes("N.Nested"))).toBe(true);
      // Through \`typeof\`, whichever is declared first.
      expect
        .soft(named("FromAlias")[0]?.children?.map((child) => child.name))
        .toContain("early");
      // Dependencies' declarations are not split.
      expect.soft(named("D")).toHaveLength(1);
      // Implementations of overloads are not documented.
      expect.soft(named("over")[0]?.signatures).toHaveLength(2);
      // Classes extending a variable get its interface's members.
      expect
        .soft(named("Derived")[0]?.children?.map((child) => child.name))
        .toContain("inherited");
      // Declarations documented as they are used get both sides' pages.
      expect
        .soft(paths.filter((path) => /factory/u.test(path)).toSorted())
        .toStrictEqual([
          "functions/index.factory.html",
          "modules/index.factory.html",
          "variables/index.factory.version.html",
        ]);
      // Links from other modules find the side with the member.
      expect
        .soft(files.get("types/other.Linked.html"))
        .toContain('href="../variables/index.merged.x.html"');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("indexes names that entry points share as the first does", async () => {
    const files = await renderHtml(
      fixture(["symbol-index-a", "symbol-index-b"]),
    );
    const { symbols } = JSON.parse(files.get("symbols.json")!) as {
      symbols: Record<string, string>;
    };

    expect(symbols["Tool"]).toMatch(/^variables\//u);
  });

  it("shows the values of constants declared without types", async () => {
    const project = fixture(["round10-helpers"]);
    const files = await renderHtml(project);

    expect(files.get("variables/helper.html")).toContain(
      '<span class="n">helper</span> = <span class="l">1</span>',
    );
    expect(renderMarkdown(project).get("variables/helper.md")).toContain(
      "const helper = 1;",
    );
  });

  it("gives pages at the root a base URL that resolves to the site", async () => {
    const files = await renderHtml(fixture(["classes"]));

    expect([
      files.get("index.html")!.includes('<body data-base="./">'),
      files.get("classes/Base.html")!.includes('<body data-base="../">'),
    ]).toStrictEqual([true, true]);
  });

  it("keeps members' IDs apart from the layout's", async () => {
    const files = await renderHtml(fixture(["rendering"]));
    const page = files.get("interfaces/Layout.html")!;

    expect([
      page.includes('id="main"'),
      page.includes('<main id="Main-Content"'),
    ]).toStrictEqual([true, true]);
  });

  it.each([
    ["## [Configuration](https://example.org/config)", "configuration"],
    ["## A → B", "a--b"],
  ])("makes the ID of %s from its text, as GitHub does", async (readme, id) => {
    const files = await renderHtml({ name: "p", readme, modules: [] });

    expect(files.get("index.html")).toContain(`<h2 id="${id}">`);
  });

  it("puts tables in regions keyboards can scroll", async () => {
    const files = await renderHtml({
      name: "p",
      readme: "| a |\n| - |\n| b |",
      modules: [],
    });

    expect(files.get("index.html")).toContain(
      '<div class="table" tabindex="0" role="region" aria-label="Table"><table>',
    );
  });

  it("resolves a README's relative links where it is in its repository", async () => {
    const files = await renderHtml({
      name: "p",
      readme:
        "[Guide](docs/guide.md) ![Logo](./logo.png) [Top](#top) ![Icon][icon] ![Root](/root.png)\n\n[icon]: ./icon.png",
      readmeUrl: "https://github.com/o/r/blob/abc/packages/p/README.md",
      modules: [],
    });

    expect(files.get("index.html")).toContain(
      '<a href="https://github.com/o/r/blob/abc/packages/p/docs/guide.md">Guide</a> <img src="https://github.com/o/r/raw/abc/packages/p/logo.png" alt="Logo"> <a href="#top">Top</a> <img src="https://github.com/o/r/raw/abc/packages/p/icon.png" alt="Icon"> <img src="https://github.com/o/r/raw/abc/root.png" alt="Root">',
    );
  });

  it("adds the project title only when the README has no visible h1", async () => {
    for (const [readme, generated] of [
      ["# Title", false],
      ["<h1>Title</h1>", false],
      ["<!-- <h1>Title</h1> -->", true],
      ['<img alt="An <h1> tag" src="a.png">', true],
      ["<h1 hidden>Title</h1>", true],
      ['<h1 title="a hidden label">Title</h1>', false],
      ["<h1 title=x HIDDEN>Title</h1>", true],
      ["<h1 data=x=y>Title</h1>", false],
    ] as const) {
      const files = await renderHtml({ name: "project", readme, modules: [] });

      expect(files.get("index.html")!.includes("<h1>project</h1>")).toBe(
        generated,
      );
    }
  });

  it("links the API reference next to the README, with titles apart", async () => {
    const files = await renderHtml({ name: "p", readme: "# p", modules: [] });

    expect([
      files
        .get("index.html")!
        .includes('<a href="modules.html">API reference</a>'),
      /<title>(?<title>.*?)<\/title>/u.exec(files.get("index.html")!)?.groups?.[
        "title"
      ],
      /<title>(?<title>.*?)<\/title>/u.exec(files.get("modules.html")!)
        ?.groups?.["title"],
    ]).toStrictEqual([true, "Overview | p", "API reference | p"]);
  });

  it("links repeated README headings to their distinct anchors", async () => {
    const files = await renderHtml({
      name: "p",
      readme: "## Usage\n\n## Usage",
      modules: [],
    });
    const home = files.get("index.html")!;
    const links = /<nav class="toc".*?<\/nav>/u.exec(home)?.[0];

    expect(links).toContain('<a href="#usage">Usage</a>');
    expect(links).toContain('<a href="#usage-1">Usage</a>');
    expect(home).toContain('<h2 id="usage-1">Usage</h2>');
    expect(files.get("modules.html")).not.toContain('class="toc"');
  });

  it("gives the headings of READMEs IDs", async () => {
    const files = await renderHtml(loadProject(join(fixtures, "package")));

    expect(files.get("index.html")).toContain('<h1 id="pkg">pkg</h1>');
  });

  it("links the headings of members of object types to their anchors", async () => {
    const files = await renderHtml(fixture(["rendering"]));

    expect(files.get("types/Hooks.html")).toMatch(
      // CamelCase names may break between their words.
      /<h3 class="member-name" id="onerror"><a class="anchor" href="#onerror">on<wbr>Error<\/a>/u,
    );
  });

  it("publishes an index of its URLs by qualified name", async () => {
    const files = await renderHtml(fixture(["namespaces"]));

    expect(JSON.parse(files.get("symbols.json")!)).toMatchObject({
      version: 1,
      symbols: {
        "Outer.Deep.Options": "interfaces/Outer.Deep.Options.html",
        "Outer.Deep.Options.b": "interfaces/Outer.Deep.Options.html#b",
        // Static members, as `typeof Schema.parse` refers to them.
        "Schema.parse": "classes/Schema.html#parse-2",
      },
    });
  });

  it("links to members on the pages of their categories", async () => {
    const files = await renderHtml(fixture(["rendering"]), {
      categoryPages: 3,
    });
    const index = files.get("interfaces/Multi.html")!;
    const page = files.get("interfaces/Multi/b.html")!;

    expect([
      page,
      // Its navigation lists only the members on it, if any.
      /<nav class="toc".*?<\/nav>/u.exec(page)?.[0].match(/<li>/gu)?.length,
      files
        .get("interfaces/Multi/index-category.html")!
        .includes('class="toc"'),
      // Its outline is of the categories' indexes, on the page.
      /<nav class="toc".*?<\/nav>/u.exec(index)?.[0].match(/href="[^"]*"/gu),
      index,
      // Old links to members find them in the index, once.
      index.match(/id="both"/gu)?.length,
    ]).toStrictEqual([
      expect.stringContaining('<p class="also"><a href="a.html#both">'),
      1,
      false,
      ['href="#a"', 'href="#b"', 'href="#index"', 'href="#other"'],
      expect.stringContaining(
        '<h2 id="a"><span class="fragment-alias" id="a-1"></span><a href="Multi/a.html">A</a></h2>',
      ),
      1,
    ]);
  });

  it("closes the type arguments of type parameters' constraints", async () => {
    const files = await renderHtml(fixture(["rendering"]));

    expect(files.get("functions/first.html")).toMatch(
      /ArrayLike<\/a>&#x3C;<span class="n">T<\/span>><\/code><\/dt>/u,
    );
  });

  it("sets what functions return apart from what follows", async () => {
    const files = await renderHtml(fixture(["rendering"]));

    expect(files.get("functions/first.html")).toContain(
      '<p class="returns"><code><span class="n">T</span></code></p><div class="returns-description"><p>The first item.</p></div>',
    );
  });

  it("keeps summaries' inline code within their sentences", async () => {
    const files = await renderHtml(fixture(["rendering"]));

    expect(files.get("index.html")).toContain(
      "<dd>Accepts a <code>function</code>.</dd>",
    );
  });

  it("documents a member of several categories once", async () => {
    const files = await renderHtml(fixture(["rendering"]));
    const page = files.get("interfaces/Multi.html")!;

    expect(page.match(/id="both"/gu)).toHaveLength(1);
  });

  it.each([
    "Zero when empty.",
    "A nonnegative number.",
    /static<\/span> <span[^>]*>get<\/span> <span[^>]*>count/u,
  ])("documents accessors with %s", async (text) => {
    const files = await renderHtml(fixture(["rendering"]));

    expect(files.get("classes/Cache.html")).toMatch(text);
  });

  it("links to members of object types on their aliases' pages in Markdown", () => {
    expect(
      renderMarkdown(fixture(["rendering"])).get("functions/configure.md"),
    ).toContain("(../types/Config.md)");
  });

  it("documents call signatures of object types", async () => {
    const html = await renderHtml(fixture(["rendering"]));
    const pages = [
      renderMarkdown(fixture(["rendering"])).get("types/Loader.md")!,
      html.get("types/Loader.html")!,
    ];

    expect(
      pages.map((page) => [
        page.includes("Loads by ID."),
        page.includes("The ID."),
        page.includes('id="__type"'),
      ]),
    ).toStrictEqual([
      [true, true, false],
      [true, true, true],
    ]);
  });

  it("indexes members of object types for search", async () => {
    const files = await renderHtml(fixture(["rendering"]));

    expect(JSON.parse(files.get("assets/search.json")!)).toContainEqual({
      name: "strict",
      kind: "Property",
      url: "types/Config.html#strict",
      parent: "Config",
    });
  });

  it("links to members of object types on their aliases' pages", async () => {
    const files = await renderHtml(fixture(["rendering"]));

    expect([
      files
        .get("functions/configure.html")!
        .includes('href="../types/Config.html#strict"'),
      files.get("types/Config.html")!.includes('id="strict"'),
    ]).toStrictEqual([true, true]);
  });

  it("documents index signatures of type aliases", async () => {
    const files = await renderHtml(fixture(["rendering"]));
    const page = files.get("types/Lookup.html")!;

    expect([
      page.includes("<p>Values by key.</p>"),
      page.includes("<h2>Properties</h2>"),
    ]).toStrictEqual([true, false]);
  });

  it("documents index signatures", async () => {
    const files = await renderHtml(fixture(["rendering"]));

    expect(files.get("interfaces/Dictionary.html")).toMatch(
      /Values by name\.<\/p><p>The value\.<\/p>.*Example/su,
    );
  });

  it("indexes re-exports by their names for search", async () => {
    const files = await renderHtml(fixture(["exports"]));

    expect(JSON.parse(files.get("assets/search.json")!)).toContainEqual(
      expect.objectContaining({ name: "alias", kind: "Variable" }),
    );
  });

  it("indexes re-exports of dependencies by their docs' URLs, others by their pages", async () => {
    const url = "https://dep.example/interfaces/Dep.html";
    const files = await renderHtml({
      name: "test",
      modules: [
        {
          id: 0,
          kind: "Module",
          name: "test",
          flags: {},
          children: [
            {
              id: 1,
              kind: "Reference",
              name: "Dep",
              flags: {},
              type: {
                type: "reference",
                name: "Dep",
                target: { kind: "url", url },
              },
            },
            {
              id: 2,
              kind: "Variable",
              name: "pattern",
              flags: {},
              type: {
                type: "reference",
                name: "RegExp",
                target: { kind: "url", url: "https://developer.mozilla.org/" },
              },
            },
          ],
        },
      ],
    });

    expect(JSON.parse(files.get("assets/search.json")!)).toStrictEqual([
      { name: "Dep", kind: "Reference", url },
      { name: "pattern", kind: "Variable", url: "variables/pattern.html" },
    ]);
  });

  it("writes pages, the search index and the assets", async () => {
    const files = await renderHtml(fixture(["classes"]));

    expect([
      [...files.keys()].filter((path) => path.startsWith("assets/")),
      (JSON.parse(files.get("assets/search.json")!) as unknown[]).slice(0, 2),
    ]).toStrictEqual([
      ["assets/search.json", "assets/style.css", "assets/main.js"],
      [
        { name: "Base", kind: "Class", url: "classes/Base.html" },
        {
          name: "constructor",
          kind: "Constructor",
          url: "classes/Base.html#constructor",
          parent: "Base",
        },
      ],
    ]);
  });

  it("escapes code and links names to their pages", async () => {
    const files = await renderHtml(fixture(["classes"]));
    const page = files.get("classes/Derived.html")!;

    expect(page).toContain('<span class="k">extends</span>');
    expect(page).toContain(
      '<a class="n" href="Base.html">Base</a>&#x3C;<span class="t">string</span>>',
    );
  });
});

describe("module comments", () => {
  const project = fixture(["module-comment"]);

  it("shows the comment of a single module on the Markdown index", () => {
    expect(renderMarkdown(project).get("index.md")).toContain(
      "# test\n\nDocumented module\n\n## Functions",
    );
  });

  it("shows the comment of a single module on the HTML index", async () => {
    const files = await renderHtml(project);

    expect(files.get("index.html")).toContain("<p>Documented module</p>");
  });
});

describe("accessors", () => {
  const project = fixture(["inherit-doc"]);

  it.each([
    ["get x(): number;", 60, "getter"],
    ["set x(value);", 62, "setter"],
  ])(
    "shows %s with its source and comment in Markdown",
    (code, line, comment) => {
      expect(renderMarkdown(project).get("classes/Accessors.md")).toContain(
        `${code}\n\`\`\`\n\nDefined in: inherit-doc.ts:${line}\n\n${comment}`,
      );
    },
  );

  it.each([
    ["getter", 60],
    ["setter", 62],
  ])(
    "shows the %s with its source and comment in HTML",
    async (comment, line) => {
      const files = await renderHtml(project);

      expect(files.get("classes/Accessors.html")).toContain(
        `</pre><p class="source">Defined in inherit-doc.ts:${line}</p><p>${comment}</p>`,
      );
    },
  );
});

describe("markdownTree", () => {
  it("resolves footnotes only within the defining comment", () => {
    const text = "[^a]\n\n[^a]: note";

    expect(
      markdownTree([{ kind: "text", text }], link).children[0],
    ).toMatchObject({
      children: [{ type: "footnoteReference" }],
    });
    expect(
      markdownTree([{ kind: "text", text: "[^a]" }], link).children[0],
    ).toMatchObject({
      children: [{ type: "text", value: "[^a]" }],
    });
  });

  it.each([
    ["@linkcode", "[iterator]", { type: "inlineCode", value: "[iterator]" }],
    ["@link", "a]b", { type: "text", value: "a]b" }],
  ])("links %s tags, keeping their labels and URLs", (tag, text, label) => {
    const url = "https://example.com/a_(b) c";

    expect(
      markdownTree(
        [{ kind: "inline-tag", tag, text, target: { kind: "url", url } }],
        (target) => (target.kind === "url" ? target.url : undefined),
      ).children,
    ).toMatchObject([
      {
        type: "paragraph",
        children: [{ type: "link", url, children: [label] }],
      },
    ]);
  });
});

/**
 * @param target - A link's target.
 * @returns The URL of a URL target.
 */
function link(target: Target): string | undefined {
  return target.kind === "url" ? target.url : undefined;
}

describe("comment Markdown", () => {
  it("keeps a ! before a link out of it", () => {
    const [paragraph] = markdownTree(
      [
        { kind: "code", text: "`value`" },
        { kind: "text", text: "!" },
        {
          kind: "inline-tag",
          tag: "@link",
          text: "guide",
          target: { kind: "url", url: "u" },
        },
      ],
      link,
    ).children;

    expect(
      paragraph?.type === "paragraph" &&
        paragraph.children.map((child) => child.type),
    ).toStrictEqual(["inlineCode", "text", "link"]);
  });

  it("keeps list items apart on one line", () => {
    expect(
      inlineMarkdown(
        [{ kind: "text", text: "- first option\n- second option" }],
        link,
      ).map((node) => (node.type === "text" ? node.value : node.type)),
    ).toStrictEqual(["first option second option"]);
  });

  it("puts blocks on one line after parsing them", () => {
    expect(
      inlineMarkdown(
        [{ kind: "text", text: "First\nline.\n\n```ts\nfoo();\n```" }],
        link,
      ).map((node) => (node.type === "text" ? node.value : node.type)),
    ).toStrictEqual(["First line.", " ", "foo();"]);
  });
});

/**
 * @param title - A category's title.
 * @returns A comment putting a member in the category.
 */
function category(title: string): Comment {
  return {
    summary: [],
    blockTags: [{ tag: "@category", content: [{ kind: "text", text: title }] }],
    modifierTags: [],
  };
}

describe("TypeDoc HTML fragments", () => {
  it("links to overloads and their type parameters, reserving them before headings", async () => {
    const files = await renderHtml({
      name: "p",
      modules: [
        {
          id: 1,
          kind: "Module",
          name: "p",
          flags: {},
          children: [
            {
              id: 2,
              kind: "Function",
              name: "lookup",
              flags: {},
              signatures: [
                {
                  name: "lookup",
                  parameters: [],
                  typeParameters: [{ name: "T" }],
                  comment: {
                    summary: [{ kind: "text", text: "## Lookup" }],
                    blockTags: [
                      {
                        tag: "@example",
                        content: [{ kind: "text", text: "An example." }],
                      },
                    ],
                    modifierTags: [],
                  },
                },
                { name: "lookup", parameters: [] },
              ],
            },
            {
              id: 3,
              kind: "Interface",
              name: "Options",
              flags: {},
              children: [
                { id: 4, kind: "Property", name: "properties", flags: {} },
                { id: 5, kind: "Property", name: "a.b", flags: {} },
                { id: 6, kind: "Property", name: "ab", flags: {} },
                { id: 7, kind: "Property", name: "a  b", flags: {} },
              ],
            },
          ],
        },
      ],
    });
    const lookup = files.get("functions/lookup.html")!;

    expect(lookup).toContain('<div class="signature-block" id="lookup">');
    expect(lookup).toContain('<div class="signature-block" id="lookup-1">');
    expect(lookup).toContain('<h2 id="lookup-2">Lookup</h2>');
    expect(lookup).toContain(
      '<dt id="lookupt"><code><span class="n">T</span></code></dt>',
    );
    expect(lookup).toContain(
      '<h2 class="detail-title" id="example">Example</h2>',
    );

    const options = files.get("interfaces/Options.html")!;

    expect(options).toContain(
      '<h2 id="properties-2"><span class="fragment-alias" id="properties-1"></span>Properties</h2>',
    );
    expect(options).toContain('<h3 class="member-name" id="properties">');
    expect(options).toContain(
      '<h3 class="member-name" id="a-b"><span class="fragment-alias" id="a--b"></span>',
    );
    expect(options).toContain('<a class="anchor" href="#ab">a.<wbr>b</a>');
    expect(options).toContain('<a class="anchor" href="#ab-1">ab</a>');
    expect(options.match(/ id="ab-1"/gu)).toHaveLength(1);
    expect(files.get("index.html")).toContain(
      '<dt id="lookup"><a href="functions/lookup.html">',
    );
    expect(files.get("index.html")).toContain(
      '<h2 id="functions">Functions</h2>',
    );
  });

  it("retains GitHub README anchors and adds TypeDoc fragments for headings", async () => {
    const files = await renderHtml({
      name: "p",
      readme: "## Install `pkg`\n\n## Install `other`\n\n## Pkg ![CI](ci.svg)",
      modules: [],
    });
    const readme = files.get("index.html")!;

    expect(readme).toContain(
      '<h2 id="install-pkg"><span class="fragment-alias" id="install"></span>',
    );
    expect(readme).toContain(
      '<h2 id="install-other"><span class="fragment-alias" id="install-1"></span>',
    );
    expect(readme).toContain(
      '<h2 id="pkg"><span class="fragment-alias" id="pkg-ci"></span>',
    );
    expect(files.has("hierarchy.html")).toBe(false);
  });

  it("links to the default constructor of a class without a superclass", async () => {
    const files = await renderHtml(fixture(["rendering"]));
    const page = files.get("classes/Cache.html")!;

    expect(page).toContain('<h3 class="member-name" id="constructor">');
    expect(page).toContain(
      '<div class="signature-block" id="constructorcache">',
    );
  });

  it("links the hierarchy and marks the current page's module", async () => {
    const files = await renderHtml(fixture(["classes", "heritage"]));
    const search = JSON.parse(files.get("assets/search.json")!) as unknown[];

    expect([
      files
        .get("index.html")!
        .includes('<a href="hierarchy.html">Hierarchy</a>'),
      files
        .get("hierarchy.html")!
        .includes('<a href="hierarchy.html" aria-current="page">Hierarchy</a>'),
      /<a href="\.\.\/modules\/classes\.html"[^>]* aria-current="true"/u.test(
        files.get("classes/classes.Base.html")!,
      ),
      search,
    ]).toStrictEqual([
      true,
      true,
      true,
      expect.arrayContaining([
        // Several modules can export a name.
        {
          name: "Base",
          kind: "Class",
          url: "classes/classes.Base.html",
          parent: "classes",
        },
      ]),
    ]);
  });

  it("writes the hierarchy with TypeDoc's qualified member IDs", async () => {
    const files = await renderHtml(fixture(["classes", "heritage"]));
    const hierarchy = files.get("hierarchy.html")!;

    expect(hierarchy).toContain(
      '<li id="classes.Base"><a href="classes/classes.Base.html">Base</a><ul>',
    );
    expect(hierarchy).toContain(
      '<li id="classes.Derived"><a href="classes/classes.Derived.html">Derived</a>',
    );
  });

  it("keeps the layout's IDs apart from classes' on the hierarchy", async () => {
    const base = { type: "reference", name: "Main" } as const;
    const files = await renderHtml({
      name: "p",
      modules: [
        {
          id: 1,
          kind: "Module",
          name: "p",
          flags: {},
          children: [
            { id: 2, kind: "Class", name: "Main", flags: {} },
            {
              id: 3,
              kind: "Class",
              name: "Search",
              flags: {},
              extends: [{ ...base, target: { kind: "declaration", id: 2 } }],
            },
            {
              id: 4,
              kind: "Class",
              name: "Site",
              flags: {},
              extends: [{ ...base, target: { kind: "declaration", id: 2 } }],
            },
            {
              id: 5,
              kind: "Class",
              name: "Search-Dialog",
              flags: {},
              extends: [{ ...base, target: { kind: "declaration", id: 2 } }],
            },
          ],
        },
      ],
    });
    const ids = files.get("hierarchy.html")!.match(/ id="[^"]*"/gu)!;

    expect(ids).toStrictEqual([...new Set(ids)]);
    expect(ids).toStrictEqual(
      expect.arrayContaining([' id="Main"', ' id="Search"', ' id="Site"']),
    );
  });

  it("keeps optional and rest parameters on separate method signature lines", async () => {
    const project = fixture(["classes"]);
    query(project, "Runner.run").signatures![0].parameters = [
      { name: "first" },
      { name: "second", optional: true },
      { name: "others", rest: true },
    ];
    const files = await renderHtml(project);
    const html = files.get("interfaces/Runner.html")!;
    const code =
      /<pre class="signature multiline"><code>(?<lines>.*?)<\/code>/su.exec(
        html,
      )!.groups!["lines"];
    const lines = code
      .split("<span>")
      .slice(1)
      .map((line) => line.split(/<[^>]+>/u).join(""));

    expect(lines).toStrictEqual([
      "run(",
      "first,",
      "second?,",
      "...others",
      "): void",
    ]);
  });

  it("names the signatures of methods named like constructors after them", async () => {
    const files = await renderHtml({
      name: "p",
      modules: [
        {
          id: 1,
          kind: "Module",
          name: "p",
          flags: {},
          children: [
            {
              id: 2,
              kind: "Interface",
              name: "Methods",
              flags: {},
              children: [
                {
                  id: 3,
                  kind: "Method",
                  name: "new value",
                  flags: {},
                  signatures: [
                    {
                      name: "new value",
                      parameters: [],
                      typeParameters: [{ name: "T" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    const page = files.get("interfaces/Methods.html")!;

    expect(page).toContain('<h3 class="member-name" id="new-value">');
    expect(page).toContain('<div class="signature-block" id="new-value-1">');
    expect(page).toContain('<dt id="new-valuet">');
  });

  it("gives README headings their GitHub IDs before other headings' TypeDoc IDs", async () => {
    const files = await renderHtml({
      name: "p",
      readme: "## Install `foo`\n\n## Install",
      modules: [],
    });
    const readme = files.get("index.html")!;

    expect(readme).toContain('<h2 id="install-foo">Install');
    expect(readme).toContain(
      '<h2 id="install"><span class="fragment-alias" id="install-1"></span>Install</h2>',
    );
    expect(readme).toContain('<a href="#install-foo">Install foo</a>');
    expect(readme).toContain('<a href="#install">Install</a>');
    expect(readme.match(/ id="install"/gu)).toHaveLength(1);
  });

  it("keeps typeref's old anchors for members moved to category pages", async () => {
    const files = await renderHtml(
      {
        name: "p",
        modules: [
          {
            id: 1,
            kind: "Module",
            name: "p",
            flags: {},
            children: [
              {
                id: 2,
                kind: "Interface",
                name: "Options",
                flags: {},
                children: [
                  {
                    id: 3,
                    kind: "Property",
                    name: "a  b",
                    flags: {},
                    comment: category("A"),
                  },
                  {
                    id: 4,
                    kind: "Property",
                    name: "c",
                    flags: {},
                    comment: category("B"),
                  },
                ],
              },
            ],
          },
        ],
      },
      { categoryPages: 2 },
    );

    expect(files.get("interfaces/Options.html")).toContain(
      '<dt id="a-b"><span class="fragment-alias" id="a--b"></span><a href="Options/a.html#a-b">',
    );
  });
});
