/**
 * HTML pages: a static site with navigation, a table of contents per page,
 * search, and highlighted code.
 *
 * @module
 */
import { readFileSync } from "node:fs";

import { toHtml } from "hast-util-to-html";
import { h, type Child, type Result } from "hastscript";
import {
  defaultHandlers,
  toHast,
  type Options as ToHastOptions,
} from "mdast-util-to-hast";
import { toString } from "mdast-util-to-string";
import { createHighlighter, type Highlighter } from "shiki";

import type {
  Comment,
  Declaration,
  Module,
  Parameter,
  Part,
  Project,
  Signature,
  Source,
  Target,
  Type,
  TypeParameter,
} from "../model.ts";
import {
  indexUrl,
  objectMembers,
  Router,
  topLevel,
  type Page,
  type PageAnchors,
} from "./router.ts";
import {
  blockTags,
  headingText,
  htmlSections,
  inlineMarkdown,
  isDeprecated,
  kindNames,
  markdownTree,
  returnsOf,
  sections,
  type Section,
  signaturesOf,
  summaryOf,
} from "./shared.ts";
import { plain, tokens, type Token, type TypePrinter } from "./types.ts";

const languages = [
  "bash",
  "css",
  "html",
  "javascript",
  "json",
  "jsx",
  "shellscript",
  "tsx",
  "typescript",
  "xml",
  "yaml",
];

const assets = new URL("../../assets/", import.meta.url);

/**
 * @param sources A declaration's sources.
 * @returns Where the first one is, linked to its repository if possible.
 */
function definedIn(sources: Source[] | undefined): Result | undefined {
  if (sources === undefined || sources.length === 0) return undefined;
  const [source] = sources;
  const label = `${source.file}:${source.line}`;
  return h(
    "p.source",
    "Defined in ",
    source.url === undefined ? label : h("a", { href: source.url }, label),
  );
}

/**
 * @param declaration A declaration.
 * @returns The header of its page: its kind, name and badges.
 */
function pageHeading(declaration: Declaration): Result {
  const badges = [
    declaration.flags.abstract && "abstract",
    isDeprecated(declaration) && "deprecated",
  ].filter((badge) => typeof badge === "string");
  return h(
    "header.page-header",
    h(
      "p.kind",
      { "data-kind": kindNames[declaration.kind] },
      kindNames[declaration.kind],
      badges.flatMap((badge) => [" ", h("span.badge", badge)]),
    ),
    h(
      "h1",
      declaration.name,
      declaration.typeParameters !== undefined &&
        declaration.typeParameters.length > 0
        ? h(
            "span.type-parameters",
            `<${declaration.typeParameters.map((parameter) => parameter.name).join(", ")}>`,
          )
        : undefined,
    ),
  );
}

/**
 * @param sources A member's sources.
 * @returns A link to the first, for the member's heading row.
 */
function sourceLink(sources: Source[] | undefined): Result | undefined {
  if (sources === undefined || sources.length === 0) return undefined;
  const [source] = sources;
  const label = `${source.file}:${source.line}`;
  return source.url === undefined
    ? h("span.source-link", label)
    : h(
        "a.source-link",
        { href: source.url, "aria-label": `Source: ${label}` },
        label,
      );
}

/**
 * Keeps the navigation's scroll position from page to page of a site: run
 * right after it, so pages show it in place from their first frame.
 */
const restoreNavigation = `try {
  const site = document.getElementById("Site-Navigation");
  const key = "typeref:nav:" + new URL(document.body.dataset.base, location.href).pathname;
  const restore = () => {
    site.scrollTop = Number(sessionStorage.getItem(key));
  };
  restore();
  // Prerendered pages run this early: again when they are shown.
  if (document.prerendering) {
    document.addEventListener("prerenderingchange", restore, { once: true });
  }
  addEventListener("pagehide", () => sessionStorage.setItem(key, String(site.scrollTop)));
} catch {}`;

/**
 * @param name A name, such as `getDocumentTypeNodeName` or `parse5-sax-parser`.
 * @returns It, able to break between its words in narrow columns.
 */
function breakable(name: string): (Result | string)[] {
  return name
    .split(/(?<=[a-z\d])(?=[A-Z])|(?<=[._-])(?=.)/u)
    .flatMap((part, index) => (index === 0 ? [part] : [h("wbr"), part]));
}

type Heading = Parameters<typeof defaultHandlers.heading>[1];
type Element = ReturnType<typeof defaultHandlers.heading>;

/**
 * The layout's IDs. They have capitals and a hyphen, so no slug can take them;
 * the hierarchy page leaves out names that would.
 */
const layoutIds = new Set([
  "Main-Content",
  "Search-Dialog",
  "Search-Help",
  "Site-Navigation",
]);

/**
 * @param id A second ID for a heading.
 * @returns A native fragment target at the same location.
 */
function fragmentAlias(id: string): Element {
  return h("span.fragment-alias", { id });
}

export interface HtmlOptions {
  /**
   * Classes, interfaces and enums with at least this many members get a page
   * for each category of their members.
   */
  categoryPages?: number;
}

class HtmlWriter {
  private readonly router: Router;
  private readonly project: Project;
  /** How comments' Markdown becomes HTML. */
  private readonly markdown: ToHastOptions;
  private page = "";
  private anchors!: PageAnchors;
  private readonly aliases: (() => void)[] = [];
  private readonly outline: { element: Element; label: string }[] = [];
  private readonly readmeHeadings: {
    element: Element;
    id: string;
    github: string;
  }[] = [];
  private readonly indexSections = new Map<
    string,
    { id: string; description: Child }
  >();
  private inReadme = false;
  private hasReadmeTitle = false;
  /** The README page's link to the API, until its title row takes it. */
  private browseLink: Element | undefined;
  private readonly hasReadme: boolean;
  private hasHierarchy = false;
  /** The members documented on the current page. */
  private readonly rendered = new Set<Declaration>();
  /** The IDs of the sections' headings on the current page. */
  private readonly sectionAnchors = new Map<string, string>();

  constructor(
    project: Project,
    highlighter: Highlighter,
    options: HtmlOptions,
  ) {
    this.project = project;
    this.hasReadme = project.readme !== undefined && project.readme !== "";
    this.router = new Router(project, ".html", options);
    const loaded = new Set(highlighter.getLoadedLanguages());
    this.markdown = {
      allowDangerousHtml: true,
      handlers: {
        code: (state, node) => {
          const lang = node.lang ?? "typescript";
          const [child] = loaded.has(lang)
            ? highlighter.codeToHast(node.value, {
                lang,
                // Their colors contrast 4.5:1 with the code's background.
                themes: {
                  light: "github-light-high-contrast",
                  dark: "github-dark-default",
                },
                defaultColor: false,
              }).children
            : [];
          if (child?.type === "element") return child;
          // Code scrolls, in a region keyboards can reach, as Shiki's does.
          const pre = defaultHandlers.code(state, node);
          pre.properties.tabIndex = 0;
          return pre;
        },
        // Wide tables scroll in a region keyboards can reach (Safari's cannot).
        table: (state, node) =>
          h(
            "div",
            { class: "table", tabIndex: 0, role: "region", ariaLabel: "Table" },
            defaultHandlers.table(state, node),
          ),
        html: (state, node) => {
          // Tags, with their quoted attributes, and comments.
          for (const { groups } of node.value.matchAll(
            /<(?<tag>\w+)(?<attributes>(?:\s+[^\s=>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>|<!--.*?-->/gsu,
          )) {
            if (
              this.inReadme &&
              groups?.["tag"]?.toLowerCase() === "h1" &&
              !/\shidden(?:[\s=]|$)/iu.test(groups["attributes"] ?? "")
            ) {
              this.hasReadmeTitle = true;
            }
          }
          return defaultHandlers.html(state, node);
        },
        // Headings get IDs, unique on their page, for the links to them.
        heading: (state, node) => this.markdownHeading(node, state.all(node)),
      } satisfies Partial<typeof defaultHandlers>,
    };
  }

  render(): Map<string, string> {
    const files = new Map<string, string>();
    // Pages link to the hierarchy if there is one.
    this.page = "hierarchy.html";
    const hierarchy = this.hierarchy();
    this.hasHierarchy = hierarchy !== undefined;
    for (const page of this.router.pages) {
      this.page = page.url;
      this.anchors = this.router.htmlAnchors.get(page)!;
      this.aliases.length = 0;
      this.readmeHeadings.length = 0;
      this.outline.length = 0;
      this.hasReadmeTitle = false;
      this.browseLink = undefined;
      this.indexSections.clear();
      this.rendered.clear();
      this.sectionAnchors.clear();
      let title: string;
      let content: Result;
      if (page.kind === "readme") {
        title = "Overview";
        this.browseLink = h(
          "a.browse",
          { href: this.url(this.router.indexUrl) },
          "Browse API",
        );
        content = h(
          "article.readme",
          this.readme(this.project.readme ?? "", this.project.readmeUrl),
        );
      } else if (page.kind === "index") {
        // The index is the home page unless there is a README.
        title =
          this.router.pages[0].kind === "readme"
            ? "API reference"
            : this.project.name;
        content = this.index(this.project);
      } else if (page.kind === "category") {
        const { declaration, section } = page as Required<Page>;
        title = `${declaration.name}: ${section.title}`;
        content = this.categoryPage(declaration, section);
      } else {
        const declaration = page.declaration!;
        title = declaration.name;
        content = this.declarationPage(declaration);
      }
      this.readmeAliases();
      for (const apply of this.aliases) apply();
      files.set(page.url, this.layout(title, content, page));
    }
    if (hierarchy) {
      this.page = "hierarchy.html";
      files.set(
        this.page,
        this.layout("Hierarchy", hierarchy, {
          url: this.page,
          kind: "hierarchy",
        }),
      );
    }
    files.set("assets/search.json", JSON.stringify(this.searchIndex()));
    // For the docs of other packages, to link here.
    files.set(indexUrl, JSON.stringify(this.router.symbolIndex()));
    for (const asset of ["style.css", "main.js"]) {
      files.set(
        `assets/${asset}`,
        readFileSync(new URL(asset, assets), "utf8"),
      );
    }
    return files;
  }

  private url(to: string): string {
    return Router.relative(this.page, to);
  }

  private link(target: Target): string | undefined {
    if (target.kind === "url") return target.url;
    const declaration = this.router.get(target.id);
    const url = declaration && this.router.url(declaration);
    return url === undefined ? undefined : this.url(url);
  }

  /**
   * @param member A declaration in an index.
   * @returns Where it is documented: for re-exports of dependencies, in
   *   their docs.
   */
  private memberUrl(member: Declaration): string | undefined {
    if (member.kind === "Reference" && member.type?.type === "reference") {
      return member.type.target && this.link(member.type.target);
    }
    const url = this.router.url(member);
    return url === undefined ? undefined : this.url(url);
  }

  private anchorOf(declaration: Declaration): string | undefined {
    return this.router.url(declaration)?.split("#")[1];
  }

  private markdownHeading(node: Heading, content: Child): Element {
    const id = this.anchors.slug(headingText(node.children));
    const label = toString(node, {
      includeHtml: false,
      includeImageAlt: false,
    }).trim();
    const github = this.router.anchor(this.page, label);
    const heading = h(`h${node.depth}`, { id }, content);
    if (this.inReadme && node.depth === 1) this.hasReadmeTitle = true;
    if (this.inReadme && node.depth === 2 && label) {
      this.outline.push({ element: heading, label });
    }
    if (github === id) return this.titleRow(heading);
    if (this.inReadme) {
      this.readmeHeadings.push({ element: heading, id, github });
    } else {
      this.addAlias(heading, github);
    }
    return this.titleRow(heading);
  }

  /**
   * @param heading A heading.
   * @returns The heading; the README's title shares its row with the link to
   *   the API.
   */
  private titleRow(heading: Element): Element {
    if (!this.inReadme || heading.tagName !== "h1" || !this.browseLink) {
      return heading;
    }
    const row = h("div.overview", heading, this.browseLink);
    this.browseLink = undefined;
    return row;
  }

  /**
   * Gives README headings the IDs GitHub gives them, which the README's own
   * links use, ahead of TypeDoc's IDs: one heading's TypeDoc ID can be
   * another's GitHub ID.
   */
  private readmeAliases(): void {
    const typedoc = new Set(this.readmeHeadings.map(({ id }) => id));
    const github = new Set<string>();
    for (const heading of this.readmeHeadings) {
      if (
        !this.anchors.used.has(heading.github) ||
        typedoc.has(heading.github)
      ) {
        github.add(heading.github);
        this.anchors.used.add(heading.github);
      }
    }
    for (const { element, id, github: alias } of this.readmeHeadings) {
      if (github.has(alias)) {
        element.properties.id = alias;
        if (!github.has(id)) element.children.unshift(fragmentAlias(id));
      } else if (github.has(id)) {
        element.properties.id = undefined;
      }
    }
  }

  private addAlias(element: Element, alias: string | undefined): void {
    if (alias === undefined || alias === element.properties.id) return;
    this.aliases.push(() => {
      if (this.anchors.used.has(alias)) return;
      this.anchors.used.add(alias);
      element.children.unshift(fragmentAlias(alias));
    });
  }

  private readme(text: string, url: string | undefined): Child {
    this.inReadme = true;
    const result = this.text([{ kind: "text", text }], url);
    this.inReadme = false;
    return result;
  }

  private text(parts: Part[] | undefined, readmeUrl?: string): Child {
    return toHast(
      markdownTree(parts ?? [], (target) => this.link(target), readmeUrl),
      this.markdown,
    );
  }

  private inlineText(parts: Part[] | undefined): Child {
    const tree = toHast(
      {
        type: "root",
        children: inlineMarkdown(parts ?? [], (target) => this.link(target)),
      },
      this.markdown,
    );
    // Roots' children are joined by line breaks, which are spaces inline.
    if (tree.type === "root") {
      tree.children = tree.children.filter(
        (child) => child.type !== "text" || child.value !== "\n",
      );
    }
    return tree;
  }

  private tokens(list: Token[]): (Result | string)[] {
    return list.map((token) => {
      if (token.kind === "punctuation") return token.text;
      const url = token.target && this.link(token.target);
      const className = {
        keyword: "k",
        intrinsic: "t",
        name: "n",
        literal: "l",
        parameter: "p",
      }[token.kind];
      return url === undefined
        ? h("span", { class: className }, token.text)
        : h("a", { class: className, href: url }, token.text);
    });
  }

  private type(type: Type): (Result | string)[] {
    return this.tokens(
      tokens((printer) => {
        printer.type(type);
      }),
    );
  }

  private code(
    print: (printer: TypePrinter, multiline: boolean) => void,
    id?: string,
    parameterCount = 0,
  ): Result {
    if (parameterCount < 3) {
      const list = tokens((printer) => print(printer, false));
      if (parameterCount === 0 || plain(list).length <= 80) {
        return h("pre.signature", { id }, h("code", this.tokens(list)));
      }
    }
    const lines: (Result | string)[][] = [[]];
    for (const part of this.tokens(tokens((printer) => print(printer, true)))) {
      if (typeof part === "string") {
        for (const [index, text] of part.split("\n").entries()) {
          if (index > 0) lines.push([]);
          lines.at(-1)!.push(text);
        }
      } else lines.at(-1)!.push(part);
    }
    return h(
      "pre.signature.multiline",
      { id },
      h(
        "code",
        lines.map((line) => h("span", line)),
      ),
    );
  }

  private layout(title: string, content: Result, page: Page): string {
    const { project } = this;
    const current = page.declaration;
    const description = current
      ? toString(markdownTree(summaryOf(current), () => undefined))
          .replaceAll(/\s+/gu, " ")
          .trim()
      : "";
    // Pages at the root have an empty URL to it.
    const base = this.url("") || "./";
    return toHtml(
      {
        type: "root",
        children: [
          { type: "doctype" },
          h(
            "html",
            { lang: "en" },
            h(
              "head",
              {},
              // HTML spells the encoding `utf-8`; the rule is for Node's names.
              // oxlint-disable-next-line unicorn/text-encoding-identifier-case
              h("meta", { charSet: "utf-8" }),
              h("meta", {
                name: "viewport",
                content: "width=device-width, initial-scale=1",
              }),
              h("meta", { name: "color-scheme", content: "light dark" }),
              h(
                "title",
                title === project.name ? title : `${title} | ${project.name}`,
              ),
              description
                ? h("meta", { name: "description", content: description })
                : undefined,
              h("link", { rel: "stylesheet", href: `${base}assets/style.css` }),
              h("script", { type: "module", src: `${base}assets/main.js` }),
            ),
            h(
              "body",
              { "data-base": base },
              h("a.skip", { href: "#Main-Content" }, "Skip to content"),
              h(
                "header.top",
                // Narrow screens show the site's navigation on demand.
                h(
                  "button.menu-button",
                  { type: "button", popovertarget: "Site-Navigation" },
                  "Menu",
                ),
                h(
                  "a.project",
                  { href: this.url(this.router.pages[0].url) },
                  project.name,
                  project.version !== undefined && project.version !== ""
                    ? [" ", h("span.version", project.version)]
                    : undefined,
                ),
                h(
                  "button",
                  {
                    type: "button",
                    class: "search-button",
                    command: "show-modal",
                    commandfor: "Search-Dialog",
                    "aria-keyshortcuts": "Control+K Meta+K",
                  },
                  "Search ",
                  h("kbd", "Ctrl K"),
                ),
              ),
              h(
                "div.layout",
                h(
                  "nav#Site-Navigation.site",
                  { "aria-label": "API", popover: "auto" },
                  h(
                    "div.site-bar",
                    h(
                      "span.site-title",
                      project.name,
                      project.version !== undefined && project.version !== ""
                        ? [" ", h("span.version", project.version)]
                        : undefined,
                    ),
                    h(
                      "button.close-button",
                      {
                        type: "button",
                        popovertarget: "Site-Navigation",
                        popovertargetaction: "hide",
                      },
                      "Close",
                    ),
                  ),
                  this.navigation(page),
                ),
                // Before the first frame, which page transitions show.
                h("script", restoreNavigation),
                this.toc(page),
                h(
                  "main#Main-Content",
                  { tabindex: "-1" },
                  // Unless the README's title took it.
                  this.browseLink &&
                    h(
                      "div.overview",
                      this.hasReadmeTitle ? undefined : h("h1", project.name),
                      this.browseLink,
                    ),
                  content,
                ),
              ),
              h(
                "dialog#Search-Dialog",
                { closedby: "any", "aria-label": "Search" },
                h(
                  "div.search-bar",
                  h("input", {
                    type: "search",
                    placeholder: "Search the API",
                    "aria-label": "Search the API",
                    "aria-describedby": "Search-Help",
                    autocomplete: "off",
                    autofocus: true,
                  }),
                  h(
                    "form",
                    { method: "dialog" },
                    h("button", { type: "submit" }, "Close"),
                  ),
                ),
                h("span.search-status", { role: "status" }),
                h("ul.results"),
                h(
                  "p.search-help#Search-Help",
                  "Search by name or Parent.member. Use ↑ ↓ to select and Enter to open.",
                ),
              ),
            ),
          ),
        ],
      },
      { allowDangerousHtml: true },
    );
  }

  /**
   * @param url A page of the site.
   * @param title Its title.
   * @param page The current page.
   * @returns An item of the navigation linking to it.
   */
  private siteLink(url: string, title: string, page: Page): Result {
    return h(
      "li",
      h(
        "a",
        {
          href: this.url(url),
          "aria-current": url === page.url ? "page" : undefined,
        },
        title,
      ),
    );
  }

  private navigation(page: Page): Result {
    return h(
      null,
      this.hasReadme || this.hasHierarchy
        ? h("ul", [
            this.hasReadme
              ? [
                  this.siteLink(this.router.pages[0].url, "Overview", page),
                  this.siteLink(this.router.indexUrl, "API reference", page),
                ]
              : [],
            this.hasHierarchy
              ? this.siteLink("hierarchy.html", "Hierarchy", page)
              : [],
          ])
        : undefined,
      sections(topLevel(this.project)).flatMap((section) => [
        h("h2", section.title),
        h(
          "ul",
          section.members.map((declaration) => {
            const url = this.memberUrl(declaration);
            const categories = this.router.categoryPages(declaration);
            return h(
              "li",
              url === undefined
                ? declaration.name
                : h(
                    "a",
                    {
                      href: url,
                      "data-k": kindNames[declaration.kind][0],
                      // On the pages of its categories and members, it is
                      // the parent.
                      "aria-current":
                        declaration === page.declaration
                          ? page.kind === "category"
                            ? "true"
                            : "page"
                          : page.declaration &&
                              this.router.isWithin(
                                page.declaration,
                                declaration,
                              )
                            ? "true"
                            : undefined,
                      class: isDeprecated(declaration)
                        ? "deprecated"
                        : undefined,
                    },
                    declaration.name,
                  ),
              categories &&
                h(
                  "ul",
                  categories.map((category) =>
                    h(
                      "li",
                      h(
                        "a",
                        {
                          href: this.url(category.url),
                          "aria-current":
                            category === page ? "page" : undefined,
                        },
                        category.section!.title,
                      ),
                    ),
                  ),
                ),
            );
          }),
        ),
      ]),
    );
  }

  private toc(page: Page): Result | undefined {
    if (page.kind !== "hierarchy" && this.outline.length > 1) {
      const links = this.outline.flatMap(({ element, label }) => {
        const { id } = element.properties;
        return typeof id === "string"
          ? [h("li", h("a", { href: `#${id}` }, label))]
          : [];
      });
      if (links.length > 1) return HtmlWriter.contents([h("ul", links)]);
    }
    const current = page.declaration;
    if (
      !current ||
      current.kind === "Module" ||
      current.kind === "Namespace" ||
      (current.children ?? []).length === 0
    ) {
      return undefined;
    }
    const categories = page.section
      ? undefined
      : this.router.categoryPages(current);
    let content: Result[];
    if (categories) {
      // The page indexes its categories, which have pages of their own.
      content = [
        h(
          "ul",
          categories.map(({ section }) =>
            h(
              "li",
              h(
                "a",
                { href: `#${this.sectionAnchor(section!.title)}` },
                section!.title,
              ),
            ),
          ),
        ),
      ];
    } else {
      const list = page.section
        ? [
            {
              ...page.section,
              // Members of several categories are on their first one's page.
              members: page.section.members.filter(
                (member) => this.router.url(member)?.split("#")[0] === page.url,
              ),
            },
          ]
        : htmlSections(current.children ?? [], current.comment);
      if (list.every((section) => section.members.length === 0)) {
        return undefined;
      }
      content = list.flatMap((section) => [
        h("h3", section.title),
        h(
          "ul",
          section.members.map((member) => {
            const url = this.memberUrl(member);
            return url === undefined
              ? undefined
              : h(
                  "li",
                  h(
                    "a",
                    {
                      href: url,
                      class: member.flags.protected ? "protected" : undefined,
                    },
                    breakable(member.name),
                  ),
                );
          }),
        ),
      ]);
    }
    return HtmlWriter.contents(content);
  }

  private static contents(content: Result[]): Result {
    // Collapsed where the page is too narrow for it to have a column.
    return h(
      "nav.toc",
      { "aria-label": "On this page" },
      h("details", h("summary", "On this page"), h("div.toc-list", content)),
    );
  }

  /**
   * @param title A section's title.
   * @returns The ID of its heading on the current page.
   */
  private sectionAnchor(title: string): string {
    let anchor = this.sectionAnchors.get(title);
    if (anchor === undefined) {
      anchor = this.anchors.slug(title);
      this.sectionAnchors.set(title, anchor);
    }
    return anchor;
  }

  private index(project: Project): Result {
    // With one entry point, the index is the module's page.
    return h(
      null,
      h("p.path", "API reference"),
      h("h1", project.name),
      project.modules.length === 1
        ? this.comment(project.modules[0], 2)
        : undefined,
      htmlSections(
        topLevel(project),
        project.modules.length === 1 ? project.modules[0].comment : undefined,
      ).map((section) => this.sectionIndex(section)),
    );
  }

  /** @returns The hierarchy of classes and interfaces with local bases. */
  private hierarchy(): Result | undefined {
    const bases = new Set<Declaration>();
    const derived = new Map<Declaration, Declaration[]>();
    for (const { declaration, kind } of this.router.pages) {
      if (
        kind !== "declaration" ||
        (declaration?.kind !== "Class" && declaration?.kind !== "Interface")
      ) {
        continue;
      }
      for (const type of [
        ...(declaration.extends ?? []),
        ...(declaration.implements ?? []),
      ]) {
        if (type.type !== "reference" || type.target?.kind !== "declaration") {
          continue;
        }
        const base = this.router.get(type.target.id);
        if (base?.kind !== "Class" && base?.kind !== "Interface") continue;
        const children = derived.get(base) ?? [];
        if (!children.includes(declaration)) children.push(declaration);
        derived.set(base, children);
        bases.add(declaration);
      }
    }
    const roots = [...derived.keys()]
      .filter((declaration) => !bases.has(declaration))
      .toSorted((left, right) => left.name.localeCompare(right.name));
    if (roots.length === 0) return undefined;
    const seen = new Set<Declaration>();
    const branch = (declaration: Declaration): Result => {
      const first = !seen.has(declaration);
      seen.add(declaration);
      const children = first ? derived.get(declaration) : undefined;
      const id = first ? this.router.qualifiedName(declaration) : undefined;
      return h(
        "li",
        { id: id === undefined || layoutIds.has(id) ? undefined : id },
        h("a", { href: this.memberUrl(declaration) }, declaration.name),
        children
          ? h(
              "ul",
              children.map((child) => branch(child)),
            )
          : undefined,
      );
    };
    return h(
      "article",
      h("h1", "Hierarchy"),
      h(
        "ul",
        roots.map((root) => branch(root)),
      ),
    );
  }

  /**
   * @param declaration A class, interface or enum.
   * @param section A category of its members.
   * @returns The page of the category.
   */
  private categoryPage(declaration: Declaration, section: Section): Result {
    return h(
      "article",
      h(
        "header.page-header",
        h(
          "p.kind",
          { "data-kind": kindNames[declaration.kind] },
          `${kindNames[declaration.kind]} `,
          h("a", { href: this.memberUrl(declaration) }, declaration.name),
        ),
        h("h1", section.title),
      ),
      this.text(section.description),
      this.members(section.members, 2),
    );
  }

  /**
   * @param section A section of members.
   * @param url The page it has, if any.
   * @returns An index of the section's members.
   */
  private sectionIndex(section: Section, url?: string): Result {
    const description =
      this.indexSections.get(section.title)?.description ??
      this.text(section.description);
    const entries = section.members.flatMap((member) => {
      const href = this.memberUrl(member);
      const external =
        member.kind === "Reference" && member.type?.type === "reference";
      const name = h("code", breakable(member.name));
      // A category index links to the first copy of an old member fragment.
      const id =
        url === undefined
          ? member.kind === "Reference" && this.rendered.has(member)
            ? undefined
            : (this.anchors.reflections.get(member) ??
              this.anchors.slug(member.name))
          : this.rendered.has(member)
            ? undefined
            : this.router.indexAnchor(member);
      const term = h(
        "dt",
        { id, class: isDeprecated(member) ? "deprecated" : undefined },
        href === undefined ? name : h("a", { href }, name),
      );
      if (url !== undefined && !this.rendered.has(member)) {
        this.addAlias(term, this.router.legacyIndexAnchor(member));
      }
      this.rendered.add(member);
      return [
        term,
        h(
          "dd",
          external
            ? "Re-exported from a dependency."
            : this.inlineText(summaryOf(member)),
        ),
      ];
    });
    const id = url === undefined ? this.anchors.slug(section.title) : undefined;
    const heading =
      url === undefined
        ? h("h2", { id }, section.title)
        : this.memberSectionHeading(
            section.title,
            h("a", { href: this.url(url) }, section.title),
            true,
          );
    if (id !== undefined && heading.type === "element") {
      this.outline.push({ element: heading, label: section.title });
    }
    return h("section", heading, description, h("dl.index", entries));
  }

  private memberSectionHeading(
    title: string,
    content: Child,
    split = false,
  ): Result {
    const index = this.indexSections.get(title)?.id;
    const section = this.anchors.slug(title);
    if (split && index !== undefined) {
      this.sectionAnchors.set(title, index);
      return h("h2", { id: index }, fragmentAlias(section), content);
    }
    return h(
      "h2",
      { id: section },
      index === undefined ? undefined : fragmentAlias(index),
      content,
    );
  }

  private declarationPage(declaration: Declaration): Result {
    const trail = this.router
      .ancestors(declaration)
      .map((parent) =>
        h("li", h("a", { href: this.memberUrl(parent) }, parent.name)),
      );
    const parts: Child[] = [
      h(
        "nav.path",
        { "aria-label": "Breadcrumb" },
        h(
          "ol",
          h(
            "li",
            h("a", { href: this.url(this.router.indexUrl) }, "API reference"),
          ),
          ...trail,
        ),
      ),
      pageHeading(declaration),
    ];
    switch (declaration.kind) {
      case "Function": {
        parts.push(
          this.comment(declaration, 2),
          this.signatures(declaration, 2, "function"),
        );
        break;
      }
      case "Variable":
      case "TypeAlias": {
        const { type } = declaration;
        const signature =
          type?.type === "function" ? type.signature : undefined;
        parts.push(
          this.code(
            (printer) => {
              printer
                .keyword(
                  declaration.kind === "Variable"
                    ? declaration.flags.const
                      ? "const"
                      : "let"
                    : "type",
                )
                .punctuation(" ")
                .name(declaration.name);
              if (declaration.kind === "TypeAlias") {
                printer
                  .typeParameters(declaration.typeParameters, true)
                  .punctuation(" = ");
                if (type) printer.type(type);
              } else if (type) {
                printer.punctuation(": ").type(type);
              } else if (declaration.defaultValue !== undefined) {
                printer.punctuation(" = ").tokens.push({
                  kind: "literal",
                  text: declaration.defaultValue,
                });
              }
            },
            signature && this.anchors.reflections.get(signature),
          ),
          definedIn(declaration.sources),
          this.text(declaration.comment?.summary),
          this.typeParameterList(declaration.typeParameters, 2),
        );
        if (signature) {
          parts.push(this.signatureDetails(signature, 2, declaration));
        }
        if (type?.type === "object") {
          const object = type.declaration;
          const { children } = object;
          parts.push(...this.indexable(object));
          if (object.signatures) {
            parts.push(
              h("h2", "Call signatures"),
              this.signatures(object, 3, ""),
            );
          }
          if (children && children.length > 0) {
            parts.push(h("h2", "Properties"), this.members(children, 3));
          }
        }
        if (declaration.type?.type !== "function") {
          parts.push(this.tags(declaration.comment, 2, true));
        }
        break;
      }
      case "Module":
      case "Namespace": {
        parts.push(this.comment(declaration, 2));
        const { readme, readmeUrl } = declaration as Module;
        if (readme !== undefined) {
          parts.push(h("section.readme", this.readme(readme, readmeUrl)));
        }
        parts.push(
          htmlSections(declaration.children ?? [], declaration.comment).map(
            (section) => this.sectionIndex(section),
          ),
        );
        break;
      }
      default: {
        parts.push(
          this.declarationSignature(declaration),
          definedIn(declaration.sources),
          this.nodeBases(declaration),
          this.comment(declaration, 2),
          this.typeParameterList(declaration.typeParameters, 2),
        );
        if (declaration.signatures) {
          parts.push(
            h("h2", "Call signatures"),
            this.signatures(declaration, 3, ""),
          );
        }
        parts.push(...this.indexable(declaration));
        const memberSections = htmlSections(
          declaration.children ?? [],
          declaration.comment,
        );
        for (const { title, description } of memberSections) {
          const id = this.anchors.slug(title);
          this.indexSections.set(title, {
            id,
            description: this.text(description),
          });
        }
        const categories = this.router.categoryPages(declaration);
        // The members are on the categories' pages; this is their index.
        const list = categories
          ? categories.map(({ url, section }) =>
              this.sectionIndex(section!, url),
            )
          : memberSections.map((section) =>
              h(
                null,
                this.memberSectionHeading(section.title, section.title),
                this.indexSections.get(section.title)?.description,
                this.members(section.members, 3),
              ),
            );
        parts.push(...list);
      }
    }
    return h("article", ...parts);
  }

  private indexable(declaration: Declaration): Result[] {
    return (declaration.indexSignatures ?? []).map((signature) =>
      h(
        null,
        h(
          "h2",
          { id: this.anchors.reflections.get(signature) },
          "Index signature",
        ),
        this.code((printer) => {
          printer.indexSignature(signature);
        }),
        this.text(signature.comment?.summary),
        this.text(returnsOf(signature.comment)),
        this.tags(signature.comment, 3),
      ),
    );
  }

  /**
   * @param declaration A class, interface or enum.
   * @returns Its declaration, as code: `class A<T> extends B`.
   */
  private declarationSignature(declaration: Declaration): Result | undefined {
    const keyword = { Class: "class", Interface: "interface", Enum: "enum" }[
      declaration.kind as "Class"
    ];
    if (!keyword) return undefined;
    return this.code((printer) => {
      if (declaration.flags.abstract) {
        printer.keyword("abstract").punctuation(" ");
      }
      if (declaration.flags.const) printer.keyword("const").punctuation(" ");
      printer.keyword(keyword).punctuation(" ").name(declaration.name);
      printer.typeParameters(declaration.typeParameters, true);
      for (const [clause, types] of [
        ["extends", declaration.extends],
        ["implements", declaration.implements],
      ] as const) {
        if (!types) continue;
        printer.punctuation(" ").keyword(clause).punctuation(" ");
        for (const [index, type] of types.entries()) {
          if (index > 0) printer.punctuation(", ");
          printer.type(type);
        }
      }
    });
  }

  private comment(declaration: Declaration, level: number): Result | undefined {
    const { comment } = declaration;
    if (!comment) return undefined;
    return h(null, this.text(comment.summary), this.tags(comment, level));
  }

  private tags(
    comment: Comment | undefined,
    level: number,
    includeReturns = false,
  ): Result[] {
    return blockTags(comment, { html: true, includeReturns }).map(
      ({ title, content }) =>
        h(
          "section.tag",
          h(`h${level}.detail-title`, { id: this.anchors.slug(title) }, title),
          this.text(content),
        ),
    );
  }

  private typeParameterList(
    parameters: TypeParameter[] | undefined,
    level: number,
  ): Result | undefined {
    if (parameters === undefined || parameters.length === 0) {
      return undefined;
    }
    return h(
      null,
      h(`h${level}.detail-title`, "Type parameters"),
      h(
        "dl.parameters",
        parameters.flatMap((parameter) => [
          h(
            "dt",
            { id: this.anchors.reflections.get(parameter) },
            h(
              "code",
              this.tokens(
                tokens((printer) => {
                  printer.typeParameter(parameter, true);
                }),
              ),
            ),
          ),
          h("dd", this.text(parameter.comment)),
        ]),
      ),
    );
  }

  private parameterList(
    parameters: Parameter[],
    level: number,
  ): Result | undefined {
    if (parameters.length === 0) return undefined;
    return h(
      null,
      h(`h${level}.detail-title`, "Parameters"),
      h(
        "dl.parameters",
        parameters.flatMap((parameter) => [
          h(
            "dt",
            h(
              "code",
              this.tokens(
                tokens((printer) => {
                  printer.parameter(parameter);
                }),
              ),
            ),
          ),
          h("dd", this.text(parameter.comment)),
        ]),
      ),
    );
  }

  /**
   * @param declaration A declaration with signatures.
   * @param level The level of their details' headings.
   * @param prefix A keyword before each, such as `function`.
   * @param isSourceShown Whether each shows its source: not when the
   *   declaration's heading shows the only one.
   * @returns The signatures.
   */
  private signatures(
    declaration: Declaration,
    level: number,
    prefix: string,
    isSourceShown = true,
  ): Result[] {
    return signaturesOf(declaration).map((signature) =>
      h(
        "div.signature-block",
        { id: this.anchors.reflections.get(signature) },
        this.signature(signature, level, prefix, declaration, isSourceShown),
      ),
    );
  }

  private signature(
    signature: Signature,
    level: number,
    prefix: string,
    declaration: Declaration,
    isSourceShown: boolean,
  ): Result {
    // Construct signatures are named `new`, methods may be too.
    const name =
      signature.name === "new" && declaration.kind !== "Method"
        ? "new "
        : signature.name;
    return h(
      null,
      this.code(
        (printer, multiline) => {
          if (prefix) printer.keyword(prefix).punctuation(" ");
          printer.modifiers(declaration.flags);
          if (declaration.kind === "Method") {
            printer.property(name);
            if (declaration.flags.optional) printer.punctuation("?");
          } else if (name) {
            printer.name(name);
          }
          printer.signature(signature, "", false, multiline);
        },
        undefined,
        signature.parameters.length,
      ),
      isSourceShown ? definedIn(signature.sources) : undefined,
      this.text(signature.comment?.summary),
      this.signatureDetails(signature, level, declaration),
    );
  }

  private signatureDetails(
    signature: Signature,
    level: number,
    declaration: Declaration,
  ): Result {
    // Variables and properties of function types describe the function.
    const comment =
      signature.comment ??
      (declaration.type?.type === "function" ? declaration.comment : undefined);
    return h(
      null,
      this.typeParameterList(signature.typeParameters, level),
      this.parameterList(signature.parameters, level),
      ...(signature.returns
        ? [
            h(`h${level}.detail-title`, "Returns"),
            h("p.returns", h("code", this.type(signature.returns))),
            (returnsOf(comment) ?? []).length > 0
              ? h("div.returns-description", this.text(returnsOf(comment)))
              : undefined,
          ]
        : []),
      this.tags(comment, level),
      this.relations(declaration),
    );
  }

  /**
   * @param declaration A class or interface.
   * @returns Where Node.js documents the members it inherits, also through
   *   its bases, which are not listed here.
   */
  private nodeBases(declaration: Declaration): Result | undefined {
    const bases: Type[] = [];
    const seen = new Set<Declaration>();
    const visit = (item: Declaration): void => {
      if (seen.has(item)) return;
      seen.add(item);
      for (const type of item.extends ?? []) {
        if (type.type !== "reference") continue;
        if (type.target?.kind === "declaration") {
          const base = this.router.get(type.target.id);
          if (base) visit(base);
        } else if (type.target?.url.startsWith("https://nodejs.org/api/")) {
          // Not its type arguments, which may be another class's parameters.
          bases.push({
            type: "reference",
            name: type.name,
            target: type.target,
          });
        }
      }
    };
    visit(declaration);
    if (bases.length === 0) return undefined;
    return h(
      "p.relation",
      "Also has the members of ",
      bases.flatMap((type, index) => [
        index === 0 ? "" : ", ",
        h("code", this.type(type)),
      ]),
      ", documented by Node.js.",
    );
  }

  private relations(declaration: Declaration): Result | undefined {
    if (declaration.inheritedFrom) {
      return h(
        "p.relation",
        "Inherited from ",
        h("code", this.type(declaration.inheritedFrom)),
      );
    }
    if (declaration.overwrites) {
      return h(
        "p.relation",
        "Overrides ",
        h("code", this.type(declaration.overwrites)),
      );
    }
    return undefined;
  }

  private members(members: Declaration[], level: number): Result[] {
    return members.map((member) => this.member(member, level));
  }

  private member(member: Declaration, level: number): Result {
    const anchor = this.anchorOf(member);
    // Members in several categories are documented in the first.
    const home = this.router.url(member)?.split("#")[0];
    if (
      this.rendered.has(member) ||
      (home !== undefined && home !== this.page)
    ) {
      return h(
        "p.also",
        h("a", { href: this.memberUrl(member) }, h("code", member.name)),
      );
    }
    this.rendered.add(member);
    const flags = (
      ["static", "abstract", "protected", "readonly", "optional"] as const
    ).filter((flag) => member.flags[flag]);
    if (isDeprecated(member)) flags.push("deprecated" as "static");
    // A member's only source is on its heading's row; overloads show theirs.
    let sources: Source[] | undefined;
    let body: Child;
    switch (member.kind) {
      case "Constructor":
      case "Method": {
        const list = signaturesOf(member);
        if (list.length === 1) [{ sources }] = list;
        body = this.signatures(member, level + 1, "", list.length > 1);
        break;
      }
      case "Accessor": {
        const accessors = [member.getSignature, member.setSignature];
        const present = accessors.filter(
          (signature) => signature !== undefined,
        );
        if (present.length === 1) [{ sources }] = present;
        body = h(
          null,
          accessors.map((signature, index) =>
            signature
              ? h(
                  // Getters and setters are apart, as overloads are.
                  "div.signature-block",
                  { id: this.anchors.reflections.get(signature) },
                  this.code((printer) => {
                    printer
                      .modifiers(member.flags)
                      .keyword(index === 0 ? "get" : "set")
                      .punctuation(" ")
                      .signature(signature, member.name);
                  }),
                  present.length > 1 ? definedIn(signature.sources) : undefined,
                  this.text(signature.comment?.summary),
                  this.signatureDetails(signature, level + 1, member),
                )
              : undefined,
          ),
        );
        break;
      }
      case "Reference": {
        const target =
          member.target === undefined
            ? undefined
            : this.router.get(member.target);
        const url = target && this.router.url(target);
        body = h(
          "p",
          "Re-exports ",
          target !== undefined && url !== undefined
            ? h("a", { href: this.url(url) }, h("code", target.name))
            : h("code", member.name),
        );
        break;
      }
      default: {
        ({ sources } = member);
        body = h(
          null,
          this.code((printer) => {
            printer.modifiers(member.flags);
            printer.property(member.name);
            if (member.flags.optional) printer.punctuation("?");
            if (member.type) printer.punctuation(": ").type(member.type);
            else if (member.defaultValue !== undefined) {
              printer
                .punctuation(" = ")
                .tokens.push({ kind: "literal", text: member.defaultValue });
            }
          }),
          // Members of function types are described as functions.
          member.type?.type === "function"
            ? h(
                null,
                this.text(member.comment?.summary),
                this.signatureDetails(member.type.signature, level + 1, member),
              )
            : h(null, this.comment(member, level + 1), this.relations(member)),
        );
      }
    }
    const heading = h(
      `h${level}.member-name`,
      { id: anchor },
      anchor === undefined
        ? breakable(member.name)
        : h("a.anchor", { href: `#${anchor}` }, breakable(member.name)),
      flags.flatMap((flag) => [" ", h("span.badge", flag)]),
    );
    this.addAlias(heading, this.router.legacyAnchor(member));
    return h(
      "section",
      {
        class: isDeprecated(member) ? "member deprecated" : "member",
        tabindex: anchor === undefined ? undefined : "-1",
      },
      h("div.member-header", heading, sourceLink(sources)),
      body,
    );
  }

  private searchIndex(): {
    name: string;
    kind: string;
    url: string;
    parent?: string;
  }[] {
    const entries: {
      name: string;
      kind: string;
      url: string;
      parent?: string;
    }[] = [];
    const visit = (declaration: Declaration, parent?: Declaration): void => {
      // Re-exports are found by their names, as what they re-export, and
      // those of dependencies by their docs' URLs.
      const external =
        declaration.kind === "Reference" &&
        declaration.type?.type === "reference" &&
        declaration.type.target?.kind === "url"
          ? declaration.type.target.url
          : undefined;
      const url = external ?? this.router.url(declaration);
      const target =
        declaration.target === undefined
          ? declaration
          : this.router.get(declaration.target);
      if (url !== undefined && target && declaration.kind !== "Module") {
        const entry: (typeof entries)[number] = {
          name: declaration.name,
          kind: kindNames[target.kind],
          url,
        };
        // Qualified, so exports of several modules with a name differ.
        if (
          parent &&
          (parent.kind !== "Module" || this.project.modules.length > 1)
        ) {
          entry.parent = this.router.qualifiedName(parent);
        }
        entries.push(entry);
      }
      for (const child of [
        ...(declaration.children ?? []),
        ...objectMembers(declaration),
      ]) {
        visit(child, declaration);
      }
    };
    for (const module of this.project.modules) visit(module);
    return entries;
  }
}

/**
 * Renders a project as an HTML site.
 *
 * @param project The project.
 * @param options How to render it.
 * @returns The files, by path.
 */
export async function renderHtml(
  project: Project,
  options: HtmlOptions = {},
): Promise<Map<string, string>> {
  const highlighter = await createHighlighter({
    themes: ["github-light-high-contrast", "github-dark-default"],
    langs: languages,
  });
  try {
    return new HtmlWriter(project, highlighter, options).render();
  } finally {
    highlighter.dispose();
  }
}
