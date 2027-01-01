/**
 * Where declarations come from: declaration maps lead from a `.d.ts` line to
 * the source file and line, and the repository to a link to that line.
 *
 * @module
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  decodedMappings,
  TraceMap,
  type SourceMapSegment,
} from "@jridgewell/trace-mapping";

/** A repository on GitHub or GitLab, and the commit to link to. */
interface Repository {
  root: string;
  url: string;
  revision: string;
}

/** A source file, and where its lines start. */
interface SourceText {
  text: string;
  lineStarts: number[];
}

/** Line breaks, as JavaScript and source maps count them. */
const lineBreak = /\r\n?|[\n\u2028\u2029]/gu;

/**
 * @param source - A source file.
 * @param line - The line of a block comment's start, starting at 0.
 * @param column - The column of its start.
 * @returns The line of the code after the comment, past whitespace and
 *   other comments, starting at 0; `undefined` without a block comment there,
 *   or code after it.
 */
function afterComment(
  source: SourceText,
  line: number,
  column: number,
): number | undefined {
  const { text, lineStarts } = source;
  const start = lineStarts[line];
  if (start === undefined) return undefined;
  const comment = /\/\*[\s\S]*?\*\/(?:\s|\/\/.*|\/\*[\s\S]*?\*\/)*/uy;
  comment.lastIndex = start + column;
  const skipped = comment.exec(text)?.[0];
  if (skipped === undefined || comment.lastIndex === text.length) {
    return undefined;
  }
  return line + (skipped.match(lineBreak)?.length ?? 0);
}

/** Roots of repositories without links, warned about once per process. */
const unlinked = new Set<string>();

/** Finds sources through declaration maps, and links to them. */
export class Sources {
  private readonly maps = new Map<string, TraceMap | undefined>();
  private readonly repositories = new Map<string, Repository | undefined>();
  // By map, as maps can carry their own content for a source.
  private readonly texts = new WeakMap<
    TraceMap,
    Map<number, SourceText | undefined>
  >();

  /**
   * @param declarationFile - The `.d.ts` file.
   * @returns Its declaration map, if it has one.
   */
  private getMap(declarationFile: string): TraceMap | undefined {
    if (this.maps.has(declarationFile)) return this.maps.get(declarationFile);
    const path = `${declarationFile}.map`;
    // Sources resolve against the map's URL, and are file URLs then.
    const map = existsSync(path)
      ? new TraceMap(readFileSync(path, "utf8"), pathToFileURL(path).href)
      : undefined;
    this.maps.set(declarationFile, map);
    return map;
  }

  /**
   * @param map - A declaration map.
   * @param index - One of its sources.
   * @returns The source's text, from the map or else the file, and where its
   *   lines start; `undefined` if it cannot be read.
   */
  private getText(map: TraceMap, index: number): SourceText | undefined {
    let texts = this.texts.get(map);
    if (texts === undefined) {
      texts = new Map();
      this.texts.set(map, texts);
    }
    if (texts.has(index)) return texts.get(index);
    let text = map.sourcesContent?.[index] ?? undefined;
    try {
      text ??= readFileSync(fileURLToPath(map.resolvedSources[index]), "utf8");
    } catch {
      // Unreadable sources leave the declaration's place.
    }
    const source =
      text === undefined
        ? undefined
        : {
            text,
            lineStarts: [
              0,
              ...Array.from(
                text.matchAll(lineBreak),
                (match) => match.index + match[0].length,
              ),
            ],
          };
    texts.set(index, source);
    return source;
  }

  /**
   * Maps a position in a declaration file to its source.
   *
   * @param file - The declaration file.
   * @param line - The line, starting at 0.
   * @param column - The column, starting at 0.
   * @param lastLine - The declaration's last line, to look for a mapping until.
   * @param commentLine - The first line of the declaration's comment, if it has
   *   one, to place declarations by when they have no mappings.
   * @returns The source file and line (starting at 1); the declaration file's
   *   when it has no map.
   */
  locate(
    file: string,
    line: number,
    column: number,
    lastLine: number = line,
    commentLine?: number,
  ): { file: string; line: number } {
    const map = this.getMap(file);
    function segmentsOf(
      index: number,
    ): Exclude<SourceMapSegment, [number]>[] | undefined {
      return decodedMappings(map!)[index]?.filter(
        (segment) => segment.length !== 1,
      );
    }
    // Some names, such as `constructor`, are not mapped: the next mapped line.
    if (map !== undefined) {
      for (let index = line; index <= lastLine; index++) {
        const segments = segmentsOf(index);
        if (segments === undefined || segments.length === 0) continue;
        let best = segments[0];
        for (const segment of segments) {
          if (index === line && segment[0] > column) break;
          best = segment;
          if (index !== line) break;
        }
        // Sources not on disk (`https:` roots) leave the declaration's place.
        const source = map.resolvedSources[best[1]];
        if (!source.startsWith("file:")) return { file, line: line + 1 };
        return { file: fileURLToPath(source), line: best[2] + 1 };
      }
      // TypeScript 6 leaves some declarations unmapped, such as constructors
      // after property initializers: their comments are mapped, and the
      // declarations follow them in the source.
      if (commentLine !== undefined) {
        const [comment] = segmentsOf(commentLine) ?? [];
        const source =
          comment === undefined ? undefined : map.resolvedSources[comment[1]];
        if (comment !== undefined && source?.startsWith("file:") === true) {
          const path = fileURLToPath(source);
          const text = this.getText(map, comment[1]);
          const after =
            text === undefined
              ? undefined
              : afterComment(text, comment[2], comment[3]);
          if (after !== undefined) return { file: path, line: after + 1 };
        }
      }
    }
    return { file, line: line + 1 };
  }

  /**
   * @param file - A source file.
   * @param line - Its line, starting at 1.
   * @returns A link to the line in the file's repository, at the checked-out
   *   commit; `undefined` outside of repositories on GitHub or GitLab.
   */
  url(file: string, line: number): string | undefined {
    const url = this.fileUrl(file);
    return url === undefined ? undefined : `${url}#L${line}`;
  }

  /**
   * @param file - A file.
   * @returns A link to the file in its repository, at the checked-out
   *   commit; `undefined` outside of repositories on GitHub or GitLab, and
   *   for installed dependencies.
   */
  fileUrl(file: string): string | undefined {
    // Installed dependencies are not in their dependents' repositories.
    if (file.split(/[/\\]/u).includes("node_modules")) return undefined;
    const repository = this.getRepository(dirname(file));
    if (!repository) return undefined;
    const path = relative(repository.root, file)
      .split(/[/\\]/u)
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    const blob = repository.url.startsWith("https://gitlab.com/")
      ? "-/blob"
      : "blob";
    return `${repository.url}/${blob}/${repository.revision}/${path}`;
  }

  private getRepository(directory: string): Repository | undefined {
    if (this.repositories.has(directory)) {
      return this.repositories.get(directory);
    }
    function git(...args: string[]): string {
      return (
        spawnSync("git", args, {
          cwd: directory,
          encoding: "utf8",
        }).stdout?.trim() ?? ""
      );
    }
    const root = git("rev-parse", "--show-toplevel");
    let repository: Repository | undefined;
    const remote = root && git("remote", "get-url", "origin");
    // `git@github.com:user/repo.git` and `https://github.com/user/repo.git`.
    const groups =
      /(?<host>github\.com|gitlab\.com)[:/](?<path>.+?)(?:\.git)?$/u.exec(
        remote,
      )?.groups;
    if (groups) {
      repository = {
        root,
        url: `https://${groups["host"]}/${groups["path"]}`,
        revision: git("rev-parse", "HEAD"),
      };
    } else if (root !== "" && !unlinked.has(root)) {
      unlinked.add(root);
      process.emitWarning(
        `No links to the sources in ${root}: its origin remote is not on ` +
          "GitHub or GitLab.",
        { code: "TYPEREF_NO_SOURCE_LINKS" },
      );
    }
    this.repositories.set(directory, repository);
    return repository;
  }
}
