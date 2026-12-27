/**
 * Where each declaration is documented: pages for modules, namespaces,
 * classes, interfaces, enums, type aliases, functions and variables, anchors
 * on those pages for their members. URLs follow TypeDoc's, so links to sites
 * TypeDoc built keep working. Optionally, categories of the members of
 * classes, interfaces and enums get pages of their own.
 *
 * @module
 */
import GithubSlugger, { slug as toSlug } from "github-slugger";

import {
  compareDeclarations,
  mergedRank,
  type Declaration,
  type Kind,
  type Project,
} from "../model.ts";
import type { SymbolIndex } from "../symbols.ts";
import { PageAnchors } from "./anchors.ts";
import { isCategorized, sections, type Section } from "./shared.ts";

export type { PageAnchors } from "./anchors.ts";

/** The directories of pages, by kind. */
const directories: Partial<Record<Kind, string>> = {
  Class: "classes",
  Interface: "interfaces",
  Enum: "enums",
  Module: "modules",
  Namespace: "modules",
  TypeAlias: "types",
  Function: "functions",
  Variable: "variables",
};

export interface Page {
  /** The page's path, relative to the output directory. */
  url: string;
  /** The declaration the page documents; none for the project's pages. */
  declaration?: Declaration;
  /**
   * The README, the index of the project's exports, a declaration, or a
   * category of its members.
   */
  kind: "readme" | "index" | "declaration" | "category" | "hierarchy";
  /** For categories: the members documented on the page. */
  section?: Section;
}

export interface RouterOptions {
  /**
   * Classes, interfaces and enums with at least this many members get a page
   * for each category of their members.
   */
  categoryPages?: number;
}

/** Where sites publish the index of their URLs, for others to link to. */
export const indexUrl = "symbols.json";

/** Kinds whose members are documented on their pages, not on their own. */
const splittable = new Set<Kind>(["Class", "Interface", "Enum"]);

/**
 * Replaces characters that are not safe in file names, as TypeDoc does.
 *
 * @param name - A name.
 * @returns The name, safe in URLs and file names.
 */
function normalize(name: string): string {
  return name.replaceAll(/[^\p{L}\p{N}()+,.\-_ -\u{10FFFD}]/gu, "_");
}

/**
 * A project with one entry point shows its exports, not the module, at the
 * top level.
 *
 * @param project - The project.
 * @returns The declarations at the top level.
 */
export function topLevel(project: Project): Declaration[] {
  return project.modules.length === 1
    ? (project.modules[0].children ?? [])
    : project.modules;
}

/**
 * @param left - A declaration.
 * @param right - Another declaration.
 * @returns Their order: static members first.
 */
function staticFirst(left: Declaration, right: Declaration): number {
  return (
    Number(right.flags.static ?? false) - Number(left.flags.static ?? false)
  );
}

/**
 * @param declaration - A declaration.
 * @returns The members of its object type, documented on its page if it has
 *   one (type aliases and variables do).
 */
export function objectMembers(declaration: Declaration): Declaration[] {
  return directories[declaration.kind] !== undefined &&
    declaration.type?.type === "object"
    ? (declaration.type.declaration.children ?? [])
    : [];
}

export class Router {
  readonly pages: Page[] = [];
  private readonly parents = new Map<Declaration, Declaration>();
  private readonly urls = new Map<Declaration, string>();
  private readonly objectMembers = new Set<Declaration>();
  private readonly byId = new Map<number, Declaration>();
  private readonly fileNames = new Set<string>();
  private readonly categories = new Map<Declaration, Page[]>();
  private readonly legacyAnchors = new Map<Declaration, string>();
  /** Members' anchors on the index of their categories' pages. */
  private readonly indexAnchors = new Map<Declaration, string>();
  private readonly legacyIndexAnchors = new Map<Declaration, string>();
  private readonly categoryPagesFrom: number;
  /** Anchors used on each page. */
  private readonly sluggers = new Map<string, GithubSlugger>();
  /** TypeDoc fragment IDs for HTML pages. */
  readonly htmlAnchors: Map<Page, PageAnchors> = new Map<Page, PageAnchors>();
  /** The URL of the project's index of exports. */
  readonly indexUrl: string;
  private readonly extension: string;
  private readonly project: Project;

  /**
   * @param project - The project.
   * @param extension - The pages' extension, including its dot.
   * @param options - How to divide the documentation into pages.
   */
  constructor(
    project: Project,
    extension: string,
    options: RouterOptions = {},
  ) {
    this.extension = extension;
    this.project = project;
    this.categoryPagesFrom = options.categoryPages ?? Infinity;
    if (project.readme !== undefined && project.readme !== "") {
      this.pages.push({ url: this.fileName("index"), kind: "readme" });
      this.indexUrl = this.fileName("modules");
    } else {
      this.indexUrl = this.fileName("index");
    }
    this.pages.push({ url: this.indexUrl, kind: "index" });
    for (const module of topLevel(project)) {
      this.route(module, undefined, this.indexUrl);
    }
    if (extension === ".html") this.reserveHtmlAnchors();
  }

  private reserveHtmlAnchors(): void {
    for (const page of this.pages) {
      const anchors = new PageAnchors();
      this.htmlAnchors.set(page, anchors);
      const root = page.declaration;
      const children =
        page.kind === "index"
          ? topLevel(this.project)
          : (page.section?.members ?? root?.children ?? []);
      anchors.reserve(
        page.kind === "category" ? undefined : root,
        children.filter(
          (member) =>
            !this.hasPage(member) &&
            (page.kind !== "category" ||
              this.urls.get(member)?.split("#")[0] === page.url),
        ),
      );
      for (const member of [
        ...children,
        ...(root ? objectMembers(root) : []),
      ]) {
        const id = anchors.reflections.get(member);
        if (id === undefined) continue;
        const oldUrl = this.urls.get(member);
        const [url, legacy] = oldUrl?.split("#") ?? [];
        if (url === page.url && legacy !== undefined) {
          this.legacyAnchors.set(member, legacy);
          this.urls.set(member, `${page.url}#${id}`);
        } else if (
          root &&
          this.categories.has(root) &&
          page.kind !== "category"
        ) {
          const previous = this.indexAnchors.get(member);
          if (previous !== undefined && previous !== id) {
            this.legacyIndexAnchors.set(member, previous);
          }
          this.indexAnchors.set(member, id);
        }
      }
    }
  }

  /**
   * @param member - A member with an HTML fragment.
   * @returns The fragment originally used by typeref.
   */
  legacyAnchor(member: Declaration): string | undefined {
    return this.legacyAnchors.get(member);
  }

  /**
   * @param declaration - A declaration.
   * @param ancestor - A module, namespace, class or other container.
   * @returns Whether the declaration is documented inside the ancestor.
   */
  isWithin(declaration: Declaration, ancestor: Declaration): boolean {
    return this.ancestors(declaration).includes(ancestor);
  }

  /**
   * @param declaration - A declaration.
   * @returns Its containers, starting at the module.
   */
  ancestors(declaration: Declaration): Declaration[] {
    const result: Declaration[] = [];
    for (
      let item = this.parents.get(declaration);
      item;
      item = this.parents.get(item)
    ) {
      result.unshift(item);
    }
    return result;
  }

  /**
   * @param declaration - A declaration with a page.
   * @returns Its name qualified by its module or namespace, as on the hierarchy page.
   */
  qualifiedName(declaration: Declaration): string {
    return [...this.ancestors(declaration), declaration]
      .map((item) => item.name)
      .join(".");
  }

  private fileName(base: string): string {
    const lower = base.toLowerCase();
    let name = lower;
    for (let index = 1; this.fileNames.has(name); index++) {
      name = `${lower}-${index}`;
    }
    this.fileNames.add(name);
    return `${base}${name.slice(lower.length)}${this.extension}`;
  }

  private route(
    declaration: Declaration,
    parent: Declaration | undefined,
    parentPage: string,
  ): void {
    this.byId.set(declaration.id, declaration);
    if (parent) this.parents.set(declaration, parent);
    if (declaration.kind === "Reference") return;
    const directory = directories[declaration.kind];
    let page = parentPage;
    if (directory === undefined) {
      // Members are anchors on the page of the nearest declaration with one.
      const names = [declaration.name];
      for (
        let ancestor = parent;
        ancestor && directories[ancestor.kind] === undefined;
        ancestor = this.parents.get(ancestor)
      ) {
        names.unshift(ancestor.name);
      }
      this.urls.set(
        declaration,
        `${page}#${this.anchor(page, names.join("."))}`,
      );
    } else {
      const names = [normalize(declaration.name)];
      for (
        let ancestor = parent;
        ancestor;
        ancestor = this.parents.get(ancestor)
      ) {
        names.unshift(normalize(ancestor.name));
      }
      page = this.fileName(`${directory}/${names.join(".")}`);
      this.urls.set(declaration, page);
      this.pages.push({ url: page, declaration, kind: "declaration" });
    }
    const children = declaration.children ?? [];
    // Members in several categories are documented in the first.
    const pages = new Map<Declaration, string>();
    if (
      // Default constructors don't count: they would split classes whose
      // members' pages had not moved before.
      children.filter((child) => child.implicit !== true).length >=
        this.categoryPagesFrom &&
      splittable.has(declaration.kind) &&
      isCategorized(children)
    ) {
      const base = page.slice(0, -this.extension.length);
      const categories = sections(children, declaration.comment).map(
        (section): Page => {
          // Sites skip files starting with `_`, and serve `index` pages as
          // their directories' (the declaration's).
          const slug = toSlug(section.title).replace(/^_+/u, "");
          const name = slug === "index" ? "index-category" : slug || "category";
          return {
            url: this.fileName(`${base}/${name}`),
            declaration,
            kind: "category",
            section,
          };
        },
      );
      for (const category of categories) {
        for (const member of category.section!.members) {
          if (!pages.has(member)) pages.set(member, category.url);
        }
      }
      this.categories.set(declaration, categories);
      this.pages.push(...categories);
      // Links to members on the declaration's page, from before it was
      // split, find them in its index.
      for (const child of children) {
        this.indexAnchors.set(child, this.anchor(page, child.name));
      }
    }
    for (const child of children) {
      this.route(child, declaration, pages.get(child) ?? page);
    }
    for (const child of objectMembers(declaration)) {
      this.objectMembers.add(child);
      this.route(child, declaration, page);
    }
  }

  /**
   * Of names declared more than once, static members win over instance
   * members, otherwise the first (in the first entry point) does.
   *
   * @returns The index of the project's URLs, for others to link to.
   */
  symbolIndex(): SymbolIndex {
    const symbols = new Map<string, string>();
    // References rank as what they refer to.
    const rank = (declaration: Declaration): number =>
      mergedRank(
        (declaration.kind === "Reference" && declaration.target !== undefined
          ? this.byId.get(declaration.target)
          : declaration
        )?.kind ?? declaration.kind,
      );
    // `Class.member` is the static member, as in TypeDoc's references.
    // Declarations sharing a name, a type and a value, are indexed as typeref
    // indexed them as one before they had pages of their own: as the one
    // that ranks first, with the members of all, sorted as it sorted them.
    function groups(declarations: Declaration[]): Declaration[][] {
      const byName = new Map<string, Declaration[]>();
      for (const declaration of declarations.toSorted(staticFirst)) {
        const group = byName.get(declaration.name);
        if (group) group.push(declaration);
        else byName.set(declaration.name, [declaration]);
      }
      // Declarations typeref documented as one, of kinds it merged, are
      // ranked among themselves; members keep their places.
      const unmerged = mergedRank("Property");
      return [...byName.values()].map((group) => {
        const slots = group.flatMap((declaration, index) =>
          rank(declaration) < unmerged ? [index] : [],
        );
        const ranked = slots
          .map((index) => group[index])
          .toSorted((left, right) => rank(left) - rank(right));
        for (const [position, index] of slots.entries()) {
          group[index] = ranked[position];
        }
        return group;
      });
    }
    // oxlint-disable-next-line func-style -- A declaration does not keep `this`.
    const visit = (group: Declaration[], prefix: string): void => {
      const name = `${prefix}${group[0].name}`;
      const url = group
        .map((declaration) => this.url(declaration))
        .find((candidate) => candidate !== undefined);
      if (url !== undefined && !symbols.has(name)) symbols.set(name, url);
      const own = group.flatMap((declaration) => declaration.children ?? []);
      const children = [
        // Each is sorted already; enums' members as they are declared.
        ...(group.length > 1 ? own.toSorted(compareDeclarations) : own),
        ...group.flatMap((declaration) => objectMembers(declaration)),
      ];
      for (const members of groups(children)) visit(members, `${name}.`);
    };
    for (const module of this.project.modules) {
      for (const group of groups(module.children ?? [])) visit(group, "");
    }
    return { version: 1, symbols: Object.fromEntries(symbols) };
  }

  /**
   * @param member - A member documented on the page of its category.
   * @returns Its anchor in the index of the categories' pages.
   */
  indexAnchor(member: Declaration): string | undefined {
    return this.indexAnchors.get(member);
  }

  /**
   * @param member - A member documented on the page of its category.
   * @returns The anchor typeref originally gave it in the index of the
   *   categories' pages, if TypeDoc's differs.
   */
  legacyIndexAnchor(member: Declaration): string | undefined {
    return this.legacyIndexAnchors.get(member);
  }

  /**
   * @param declaration - A class, interface or enum.
   * @returns The pages of its members' categories, if they have pages.
   */
  categoryPages(declaration: Declaration): Page[] | undefined {
    return this.categories.get(declaration);
  }

  /**
   * @param declaration - A declaration.
   * @returns Whether it is a member of an object type, which Markdown lists
   *   in a table.
   */
  isObjectMember(declaration: Declaration): boolean {
    return this.objectMembers.has(declaration);
  }

  /**
   * Makes a unique anchor on a page, as GitHub and Astro do.
   *
   * @param page - The page.
   * @param text - The heading the anchor is for.
   * @returns The anchor.
   */
  anchor(page: string, text: string): string {
    let slugger = this.sluggers.get(page);
    if (!slugger) {
      slugger = new GithubSlugger();
      this.sluggers.set(page, slugger);
    }
    // Names of punctuation alone have no slug.
    const slug = slugger.slug(text);
    return slug === "" ? slugger.slug("_") : slug;
  }

  /**
   * @param id - A declaration's ID.
   * @returns The declaration, if it is documented.
   */
  get(id: number): Declaration | undefined {
    return this.byId.get(id);
  }

  /**
   * @param declaration - A declaration.
   * @returns Its URL, relative to the output directory: its page's, with an
   *   anchor for members. References link to what they reference.
   */
  url(declaration: Declaration): string | undefined {
    // References link to what they reference; they have no anchors.
    if (declaration.kind === "Reference") {
      const target =
        declaration.target === undefined
          ? undefined
          : this.byId.get(declaration.target);
      return target && this.url(target);
    }
    return this.urls.get(declaration);
  }

  /**
   * @param declaration - A declaration.
   * @returns Whether it has a page of its own.
   */
  hasPage(declaration: Declaration): boolean {
    return (
      directories[declaration.kind] !== undefined && this.urls.has(declaration)
    );
  }

  /**
   * @param from - The page a link is on.
   * @param to - The URL it links to, relative to the output directory.
   * @returns The URL relative to the page.
   */
  static relative(from: string, to: string): string {
    const hash = to.indexOf("#");
    if (hash !== -1 && to.slice(0, hash) === from) return to.slice(hash);
    const fromParts = from.split("/").slice(0, -1);
    const toParts = to.split("/");
    let common = 0;
    while (
      common < fromParts.length &&
      common < toParts.length - 1 &&
      fromParts[common] === toParts[common]
    ) {
      common++;
    }
    return [
      ...Array.from({ length: fromParts.length - common }, () => ".."),
      ...toParts.slice(common),
    ].join("/");
  }
}
