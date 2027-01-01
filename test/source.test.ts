import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { Sources } from "../src/source.ts";

describe("Sources", () => {
  it.each([
    ["git@github.com:o/r.git", "https://github.com/o/r/blob"],
    ["https://gitlab.com/o/r", "https://gitlab.com/o/r/-/blob"],
    ["https://example.com/o/r.git", undefined],
  ])("links files in repositories at %s", (remote, blob) => {
    const warn = vi.spyOn(process, "emitWarning").mockReturnValue();
    const root = mkdtempSync(join(tmpdir(), "typeref-"));
    function git(...args: string[]): string {
      return spawnSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
        {
          cwd: root,
          encoding: "utf8",
        },
      ).stdout.trim();
    }
    git("init", "--quiet");
    git("remote", "add", "origin", remote);
    git("commit", "--quiet", "--allow-empty", "--message", "Start");
    mkdirSync(join(root, "src"));
    const url = new Sources().url(join(root, "src", "a b.ts"), 3);
    new Sources().url(join(root, "b.ts"), 1);
    const revision = git("rev-parse", "HEAD");
    const codes = warn.mock.calls.map(([, options]) => options);
    rmSync(root, { recursive: true });
    warn.mockRestore();

    expect(url).toBe(
      blob === undefined ? undefined : `${blob}/${revision}/src/a%20b.ts#L3`,
    );
    // Once per repository, not per directory or instance.
    expect(codes).toStrictEqual(
      blob === undefined ? [{ code: "TYPEREF_NO_SOURCE_LINKS" }] : [],
    );
  });

  it("places unmapped declarations by their comments in each map's sources", () => {
    const root = mkdtempSync(join(tmpdir(), "typeref-"));
    const sources = new Sources();
    // Two maps of the same missing source, the second with its content.
    const located = [undefined, "/** c */\n\nx = 1;\n"].map(
      (content, index) => {
        const file = join(root, `${index}.d.ts`);
        writeFileSync(file, "/** c */\nx;\n");
        writeFileSync(
          `${file}.map`,
          JSON.stringify({
            version: 3,
            sources: ["missing.ts"],
            sourcesContent: content === undefined ? undefined : [content],
            names: [],
            mappings: "AAAA;",
          }),
        );
        const { file: path, line } = sources.locate(file, 1, 0, 1, 0);
        return { file: path.slice(root.length + 1), line };
      },
    );
    rmSync(root, { recursive: true });

    expect(located).toStrictEqual([
      { file: "0.d.ts", line: 2 },
      { file: "missing.ts", line: 3 },
    ]);
  });

  it("links no installed dependencies", () => {
    expect(
      new Sources().url(
        join(import.meta.dirname, "..", "node_modules", "dep", "index.d.ts"),
        1,
      ),
    ).toBeUndefined();
  });
});
