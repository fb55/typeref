/**
 * Fragment IDs from TypeDoc's default HTML theme.
 *
 * @module
 */
import {
  compareDeclarations,
  type Declaration,
  type Signature,
  type TypeParameter,
} from "../model.ts";

type Reflection = Declaration | Signature | TypeParameter;

/** The fragment IDs reserved for reflections and rendered content on a page. */
export class PageAnchors {
  readonly reflections: Map<Reflection, string> = new Map<Reflection, string>();
  readonly used: Set<string> = new Set<string>();

  /**
   * @param name - A reflection name or heading.
   * @returns A unique fragment ID using TypeDoc's spelling.
   */
  slug(name: string): string {
    const base =
      name
        .trim()
        .replaceAll(
          /[\u2000-\u206F\u2E00-\u2E7F\\'!"#$%&()*+,./:;<=>?@[\]^`{|}~]/gu,
          "",
        )
        .replaceAll(/\s/gu, "-")
        .replace(/--+/u, "-")
        .toLocaleLowerCase() || "_";
    let id = base;
    for (let index = 1; this.used.has(id); index++) id = `${base}-${index}`;
    this.used.add(id);
    return id;
  }

  /**
   * Reserves a page's reflection IDs before allocating any heading IDs.
   *
   * @param declaration - The page's declaration, if it has one.
   * @param children - The declarations contained on the page.
   */
  reserve(declaration: Declaration | undefined, children: Declaration[]): void {
    if (declaration) {
      this.declaration(declaration, [], false, children);
    } else {
      for (const child of children.toSorted(compareDeclarations)) {
        this.declaration(child, []);
      }
    }
  }

  private declaration(
    declaration: Declaration,
    parents: string[],
    anchored = true,
    children = declaration.children ?? [],
  ): void {
    if (anchored) this.add(declaration, declaration.name, parents);
    const path =
      anchored &&
      declaration.kind !== "Function" &&
      declaration.kind !== "Method"
        ? [...parents, declaration.name]
        : parents;
    for (const parameter of declaration.typeParameters ?? []) {
      this.add(parameter, parameter.name, path);
    }
    const { type } = declaration;
    // Exported object types have an implicit TypeLiteral parent, omitted from
    // the name. Inline property, return and parameter types have no anchors.
    if (!anchored && type?.type === "object") {
      this.declaration(type.declaration, path, false);
    }
    if (!anchored && type?.type === "function") {
      this.signature(type.signature, "__type", path);
    }
    for (const signature of declaration.signatures ?? []) {
      // Constructor signatures are named `new Class`, construct signatures
      // `new`: methods can have either name.
      this.signature(
        signature,
        declaration.kind === "Constructor"
          ? signature.name.slice("new ".length)
          : (signature.name === "new" && declaration.kind !== "Method") ||
              signature.name === ""
            ? declaration.name
            : signature.name,
        path,
      );
    }
    for (const signature of declaration.indexSignatures ?? []) {
      this.signature(signature, "__index", path);
    }
    for (const signature of [
      declaration.getSignature,
      declaration.setSignature,
    ]) {
      if (signature) this.signature(signature, declaration.name, path);
    }
    for (const child of children.toSorted(compareDeclarations)) {
      this.declaration(child, path);
    }
  }

  private signature(signature: Signature, name: string, path: string[]): void {
    this.add(signature, name, path);
    for (const parameter of signature.typeParameters ?? []) {
      this.add(parameter, parameter.name, [...path, name]);
    }
  }

  private add(reflection: Reflection, name: string, path: string[]): void {
    this.reflections.set(reflection, this.slug([...path, name].join(".")));
  }
}
