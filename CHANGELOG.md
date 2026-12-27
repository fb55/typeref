# Changelog

## Unreleased

- A repository whose `origin` remote is not on GitHub or GitLab, such as a
  clone of a local clone, gets a warning (`TYPEREF_NO_SOURCE_LINKS`) instead
  of losing its source links silently.
- Newly generated pages no longer include hidden aliases for member anchors
  from typeref 0.1 and 0.2. For a property named `a  b`, an old link ending
  in `#a--b` opens at the top of the page. A link ending in `#a-b` still
  opens at the property.

## 0.5.0

- Constructors that TypeScript 6 leaves out of declaration maps, those after
  property initializers, link to their source rather than the `.d.ts` file.
- The HTML theme is redesigned: kind badges and coloured kind initials,
  multi-line signatures with hanging indents, breadcrumbs through namespaces,
  and a contents outline for READMEs. URLs and anchors are unchanged.
- Search ranks exact names first, finds `Parent.member` across modules, and
  says how many results it shows.

## 0.4.0

- A type and a value sharing a name, such as an interface and a variable, or a
  function and a namespace, get a page each instead of one hiding the other.
  Type references link to the type's page, `typeof` to the value's, and
  `symbols.json` keeps the URLs names had before. Pages for the side that was
  hidden are new, for example `variables/I.html` next to `interfaces/I.html`.
- Declaration files using `export =` are documented: the assigned function,
  class, interface or namespace, at TypeDoc's `export_` paths.
- Inherited members show the type arguments supplied to their base class or
  interface: a field inherited from `Base<string>` is a `string`, not a `T`.
- Links to Node.js's classes land on their sections
  (`stream.html#class-streamtransform`), and classes extending them, also
  through other classes, say that Node.js documents the members they inherit.
- The navigation links to `hierarchy.html` and marks the module or namespace a
  page is in, and search results name the modules of projects with several.

## 0.3.2

- Declaration files with syntax errors fail the build, naming the file and
  line, instead of dropping what could not be parsed.
- Constants declared without a type show their value: `const answer = 42`.
- Root pages of sites served below a domain's root prefetch the pages they
  link to and keep the navigation's scroll position, as other pages do.

## 0.3.1

- Fixes for 0.3.0's anchors: a class or interface named `Main`, `Search` or
  `Site` no longer breaks search, as the layout's own IDs are now
  `Main-Content`, `Search-Dialog` and `Site-Navigation`. README headings keep
  the IDs GitHub gives them when another heading's TypeDoc anchor has the same
  spelling, methods named like `"new value"` get TypeDoc's anchors, and members
  moved to category pages keep typeref's old anchors in their parent's index.

## 0.3.0

- Links into sites that TypeDoc built land on the section they pointed to,
  not only on the page: HTML pages carry TypeDoc's anchors for overloads
  (`#findone-1`), type parameters, sections, tags, the export index and README
  headings, next to typeref's own.
- `hierarchy.html` shows how the project's classes and interfaces extend each
  other, as TypeDoc's did.
- Classes that write no constructor and extend no class document their default
  one.

## 0.2.0

- A redesigned HTML theme that works on every screen: the navigation is a
  menu on phones, and "On this page" stays in reach as you read. Signatures
  are larger and wrap with a hanging indent, examples scroll instead of
  breaking words, and parameters sit over their descriptions.
- Small touches of motion and color: pages change in place where browsers
  support it, the member a link lands on glows briefly, and kinds are marked
  in the colors of their names in code. All movement respects reduced motion.
- Search moves between results with the arrow keys.
- Fixes: type parameters' constraints keep their closing `>`
  (`R extends ArrayLike<T>`), summaries no longer gain spaces around inline
  code, and members inherited from dependencies no longer link to
  `node_modules` paths that do not exist in the repository.

## 0.1.0

The first release.

- Documents TypeScript libraries from their declaration files, with the
  sources found through declaration maps.
- Builds HTML sites with TypeDoc's URLs, or Markdown in typedoc-plugin-markdown's
  layout for static site generators.
- From a private npm workspace root, documents its non-private packages with
  declarations.
- Loads the pages into Astro content collections (`typeref/astro`).
- Gives categories of large classes pages of their own (`categoryPages`).
- Links to the docs of dependencies through the indexes their sites publish
  (`symbols.json`), and to MDN, the TypeScript handbook and Node.js's docs.
