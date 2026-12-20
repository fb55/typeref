// Search, the `/` shortcut, and the table of contents' current section.
const { base } = document.body.dataset;
/** @type {HTMLDialogElement} */
const dialog = document.querySelector("#Search-Dialog");
const input = dialog.querySelector("input");
const results = dialog.querySelector(".results");
const searchStatus = dialog.querySelector(".search-status");
// Results on the current page only change the fragment.
results.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("a")) {
    dialog.close();
  }
});

/** @type {Promise<{ name: string; kind: string; url: string; parent?: string }[]> | undefined} */
let index;

/**
 * @param {string} query What to search for.
 */
async function search(query) {
  // A failed request is made again on the next search.
  index ??= fetch(`${base}assets/search.json`)
    .then((response) => {
      if (!response.ok) throw new Error(response.statusText);
      return response.json();
    })
    .catch((/** @type {unknown} */ e) => {
      index = undefined;
      const item = document.createElement("li");
      item.textContent = "Search could not be loaded. Try again.";
      results.replaceChildren(item);
      searchStatus.textContent = item.textContent;
      throw e;
    });
  const entries = await index;
  if (input.value !== query) return;
  const term = query.trim();
  const needle = term.toLowerCase();
  const matches = needle
    ? entries.flatMap((entry) => {
        // Members are found by their names, and as `Parent.member`.
        const exact =
          entry.parent === undefined
            ? entry.name
            : `${entry.parent}.${entry.name}`;
        const name = entry.name.toLowerCase();
        const full = exact.toLowerCase();
        if (!full.includes(needle)) return [];
        return [
          {
            entry,
            rank:
              name === needle
                ? Number(entry.name !== term) * 2 +
                  Number(entry.kind === "Property")
                : full === needle || full.endsWith(`.${needle}`)
                  ? exact === term || exact.endsWith(`.${term}`)
                    ? 4
                    : 5
                  : name.startsWith(needle)
                    ? 6
                    : full.startsWith(needle)
                      ? 7
                      : 8,
          },
        ];
      })
    : [];
  matches.sort(
    (left, right) =>
      left.rank - right.rank ||
      left.entry.name.length - right.entry.name.length ||
      (left.entry.parent?.length ?? 0) - (right.entry.parent?.length ?? 0),
  );
  if (needle && matches.length === 0) {
    const item = document.createElement("li");
    item.textContent = "No results";
    searchStatus.textContent = item.textContent;
    results.replaceChildren(item);
    return;
  }
  results.replaceChildren(
    ...matches.slice(0, 20).map(({ entry }) => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      // URLs are relative to the site, or absolute for dependencies.
      link.href = new URL(entry.url, new URL(base, location.href)).href;
      const name = document.createElement("span");
      if (entry.parent !== undefined) {
        const parent = document.createElement("span");
        parent.className = "result-parent";
        for (const part of entry.parent.split(".")) {
          parent.append(`${part}.`, document.createElement("wbr"));
        }
        name.append(parent);
      }
      name.append(entry.name);
      const kind = document.createElement("span");
      kind.className = "result-kind";
      kind.textContent = entry.kind;
      kind.dataset.kind = entry.kind;
      link.append(name, kind);
      item.append(link);
      return item;
    }),
  );
  const count = results.childElementCount;
  searchStatus.textContent =
    count === 0
      ? ""
      : count < matches.length
        ? `${count} of ${matches.length} results`
        : count === 1
          ? "1 result"
          : `${count} results`;
  results.scrollTop = 0;
}

input.addEventListener("input", () => {
  search(input.value).catch(reportError);
});
input.addEventListener("keydown", (event) => {
  // Enter also ends input methods' compositions.
  if (event.key === "Enter" && !event.isComposing) {
    results.querySelector("a")?.click();
  } else if (event.key === "ArrowDown" && !event.isComposing) {
    event.preventDefault();
    results.querySelector("a")?.focus();
  }
});
// Arrow keys move between results, and back to the input from the first.
results.addEventListener("keydown", (/** @type {KeyboardEvent} */ event) => {
  // Typing goes on in the input.
  if (
    (event.key.length === 1 || event.key === "Backspace") &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  ) {
    input.focus();
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const links = [...results.querySelectorAll("a")];
  const position = links.indexOf(
    /** @type {HTMLAnchorElement} */ (event.target),
  );
  if (position === -1) return;
  event.preventDefault();
  const next = position + (event.key === "ArrowDown" ? 1 : -1);
  (next < 0 ? input : links[Math.min(next, links.length - 1)]).focus();
});
dialog.addEventListener("close", () => {
  input.value = "";
  searchStatus.textContent = "";
  results.replaceChildren();
});

// A modified shortcut, which typing and dictation cannot trigger.
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "k" && !dialog.open) {
    event.preventDefault();
    dialog.showModal();
  }
});

// Pages of these docs that a reader points at load ahead, where browsers
// can: only through links typeref made, never through authored ones, which
// may lead to an application on the same origin.
if (HTMLScriptElement.supports?.("speculationrules")) {
  const rules = document.createElement("script");
  rules.type = "speculationrules";
  rules.textContent = JSON.stringify({
    prerender: [
      {
        where: {
          and: [
            // The pages typeref wrote, under these docs' path.
            {
              href_matches: {
                pathname: `${new URL(base, location.href).pathname}*.html`,
              },
            },
            {
              selector_matches:
                ".site a, .toc a, dl.index dt a, code a.n, .results a",
            },
          ],
        },
        eagerness: "moderate",
      },
    ],
  });
  document.head.append(rules);
}

// Apple's keyboards show the shortcut with Command.
if (/Mac|iPhone|iPad/u.test(navigator.platform)) {
  const key = document.querySelector(".search-button kbd");
  if (key) key.textContent = "⌘K";
}

/**
 * @param {HTMLElement} element An element in a scrolling list.
 * @param {HTMLElement} list The list.
 * @returns The element's offset from the top of the list's content.
 */
function offsetIn(element, list) {
  return element.offsetParent === list
    ? element.offsetTop
    : element.offsetTop - list.offsetTop;
}

/**
 * Scrolls a list to an element, if it is not wholly in view.
 *
 * @param {HTMLElement} element An element in the list.
 * @param {HTMLElement} list The list.
 */
function reveal(element, list) {
  const top = offsetIn(element, list);
  if (
    top < list.scrollTop ||
    top + element.offsetHeight > list.scrollTop + list.clientHeight
  ) {
    list.scrollTop = top - list.clientHeight / 2;
  }
}

/**
 * @param {string} query A media query.
 * @param {(matches: boolean) => void} listener Called with whether it
 *   matches, now and when that changes.
 */
function whenMatches(query, listener) {
  const list = matchMedia(query);
  listener(list.matches);
  list.addEventListener("change", () => {
    listener(list.matches);
  });
}

// The navigation is a sidebar, or on narrow screens a drawer.
const site = document.querySelector("#Site-Navigation");
const narrow = matchMedia("(width < 60rem)");
if (site instanceof HTMLElement) {
  /** Scrolls the navigation, not the page, to the current page's link. */
  const showCurrent = () => {
    const current = site.querySelector("[aria-current=page]");
    if (current instanceof HTMLElement) reveal(current, site);
  };
  // The drawer is modal: the page behind it is inert while it is open.
  const page = document.querySelectorAll(
    "body > :not(.layout, dialog), .layout > :not(#Site-Navigation)",
  );
  // Before closing, so focus can return to the button that opened it.
  site.addEventListener("beforetoggle", (event) => {
    const isOpening = event.newState === "open";
    for (const element of page) {
      if (element instanceof HTMLElement) element.inert = isOpening;
    }
  });
  site.addEventListener("toggle", (event) => {
    if (event.newState === "open") {
      showCurrent();
      site.querySelector("button")?.focus();
    }
  });
  whenMatches(narrow.media, (matches) => {
    if (!matches && site.matches(":popover-open")) site.hidePopover();
    if (!matches) showCurrent();
  });
}

// The table of contents is a column on wide screens, and above the page,
// collapsed, on others.
const contents = document.querySelector(".toc details");
if (contents instanceof HTMLDetailsElement) {
  const summary = contents.querySelector("summary");
  const wide = matchMedia("(width >= 80rem)");
  whenMatches(wide.media, (matches) => {
    contents.open = matches;
    // As a column, its summary is a heading, not a control.
    if (summary) summary.tabIndex = matches ? -1 : 0;
  });
  summary?.addEventListener("click", (event) => {
    if (wide.matches) event.preventDefault();
  });
  contents.addEventListener("toggle", () => {
    if (contents.open && !wide.matches) syncCurrent();
  });
  // Above the page, it closes once a section is chosen, or on leaving it.
  contents.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest("a");
    if (!link) return;
    if (!wide.matches) contents.open = false;
    // Following the same fragment again doesn't fire hashchange.
    if (
      link.hash === location.hash &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !event.altKey
    ) {
      setTimeout(followHash, 0);
    }
  });
  document.addEventListener("click", (event) => {
    if (
      !wide.matches &&
      contents.open &&
      event.target instanceof Node &&
      !contents.contains(event.target)
    ) {
      contents.open = false;
    }
  });
  // Keyboards leaving it close it too, so it covers nothing they reach.
  // Clicks within it, on headings or its scrollbar, focus nothing.
  contents.addEventListener("focusout", (event) => {
    if (
      !wide.matches &&
      contents.open &&
      event.relatedTarget instanceof Node &&
      !contents.contains(event.relatedTarget)
    ) {
      contents.open = false;
    }
  });
  contents.addEventListener("keydown", (event) => {
    if (!wide.matches && event.key === "Escape") {
      contents.open = false;
      summary?.focus();
    }
  });
}

const tracksSections = CSS.supports("scroll-target-group: auto");

// Undefined until the initial jump, null once the reader scrolls away.
/** @type {number | null | undefined} */
let linkedAt;

function syncCurrent() {
  const links = document.querySelectorAll(".toc a");
  const target =
    linkedAt !== null && location.hash
      ? [...links].find(
          (link) =>
            link instanceof HTMLAnchorElement && link.hash === location.hash,
        )
      : null;
  const current =
    target ??
    (tracksSections ? document.querySelector(".toc a:target-current") : null);
  if (tracksSections) {
    for (const link of links) {
      link.setAttribute("aria-current", String(link === current));
    }
  }
  const list = current?.closest(".toc-list");
  if (
    current instanceof HTMLElement &&
    list instanceof HTMLElement &&
    list.clientHeight > 0
  ) {
    reveal(current, list);
  }
}

function followHash() {
  linkedAt = scrollY;
  syncCurrent();
}

function hashInView() {
  const top = document.querySelector(":target")?.getBoundingClientRect().top;
  return top !== undefined && top >= 0 && top < innerHeight;
}

// Reloads and history restore the reader's place without a scrollend.
addEventListener("load", () => {
  if (linkedAt === undefined && !hashInView()) linkedAt = null;
  if (linkedAt !== null) followHash();
  else if (tracksSections) syncCurrent();
});
addEventListener("hashchange", followHash);
document.addEventListener("scrollend", () => {
  // The browser updates :target-current after scrolling ends. The initial
  // fragment jump can finish before images have loaded.
  setTimeout(() => {
    if (linkedAt === undefined && hashInView()) followHash();
    if (scrollY !== linkedAt) {
      linkedAt = null;
      if (tracksSections) syncCurrent();
    }
  }, 0);
});

export {};
