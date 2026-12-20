// Search, the keyboard shortcut, and the current section.
const base = new URL(document.body.dataset.base, location.href);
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

/** @typedef {{name:string,kind:string,url:string,parent?:string}} Entry */
/** @type {Promise<Entry[]> | undefined} */
let index;

/** @param {string} text Message for the list and screen readers. */
function message(text) {
  const item = document.createElement("li");
  item.textContent = text;
  results.replaceChildren(item);
  searchStatus.textContent = text;
}

/** @param {Entry} entry A matching symbol.
 * @returns A search result. */
function result(entry) {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.href = new URL(entry.url, base).href;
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
}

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
      message("Search could not be loaded. Try again.");
      throw e;
    });
  const entries = await index;
  if (input.value !== query) return;
  const term = query.trim();
  const needle = term.toLowerCase();
  const matches = [];
  for (const entry of entries) {
    if (!needle) break;
    const { name, parent, kind } = entry;
    const exact = parent === undefined ? name : `${parent}.${name}`;
    const full = exact.toLowerCase();
    if (!full.includes(needle)) continue;
    const local = name.toLowerCase();
    // Exact names before qualified suffixes, then prefixes and substrings.
    let rank = 8;
    if (local === needle) {
      rank = Number(name !== term) * 2 + Number(kind === "Property");
    } else if (full === needle || full.endsWith(`.${needle}`)) {
      rank = exact === term || exact.endsWith(`.${term}`) ? 4 : 5;
    } else if (local.startsWith(needle)) rank = 6;
    else if (full.startsWith(needle)) rank = 7;
    matches.push({
      entry,
      rank,
      length: name.length,
      owner: parent?.length ?? 0,
    });
  }
  matches.sort(
    (left, right) =>
      left.rank - right.rank ||
      left.length - right.length ||
      left.owner - right.owner,
  );
  if (needle && matches.length === 0) {
    message("No results");
    return;
  }
  results.replaceChildren(
    ...matches.slice(0, 20).map(({ entry }) => result(entry)),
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
// Arrow keys traverse the input and results as one list.
dialog.addEventListener("keydown", (event) => {
  const { target, key, isComposing, ctrlKey, metaKey, altKey } = event;
  if (isComposing) return;
  if (target === input && key === "Enter") {
    results.querySelector("a")?.click();
    return;
  }
  if (
    target instanceof HTMLAnchorElement &&
    (key.length === 1 || key === "Backspace") &&
    !ctrlKey &&
    !metaKey &&
    !altKey
  ) {
    input.focus();
    return;
  }
  if (key !== "ArrowDown" && key !== "ArrowUp") return;
  const items = [input, ...results.querySelectorAll("a")];
  const position = items.indexOf(
    /** @type {HTMLAnchorElement|HTMLInputElement} */ (target),
  );
  if (position === -1 || (position === 0 && key === "ArrowUp")) return;
  event.preventDefault();
  items[position + (key === "ArrowDown" ? 1 : -1)]?.focus();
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
                pathname: `${base.pathname}*.html`,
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
 * Scrolls a list to an element, if it is not wholly in view.
 *
 * @param {HTMLElement} element An element in the list.
 * @param {HTMLElement} list The list.
 */
function reveal(element, list) {
  // Keep the document stationary when revealing a link in a nested list.
  const top =
    element.offsetTop - (element.offsetParent === list ? 0 : list.offsetTop);
  if (
    top < list.scrollTop ||
    top + element.offsetHeight > list.scrollTop + list.clientHeight
  ) {
    list.scrollTop = top - list.clientHeight / 2;
  }
}

/**
 * @param {string} query Media query.
 * @param {(matches:boolean)=>void} listener Called now and on changes.
 * @returns The live query.
 */
function whenMatches(query, listener) {
  const list = matchMedia(query);
  listener(list.matches);
  list.addEventListener("change", (event) => listener(event.matches));
  return list;
}

// The navigation is a sidebar, or on narrow screens a drawer.
const site = document.querySelector("#Site-Navigation");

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
  whenMatches("(width < 60rem)", (matches) => {
    if (!matches && site.matches(":popover-open")) site.hidePopover();
    if (!matches) showCurrent();
  });
}

// The table of contents is a column on wide screens, and above the page,
// collapsed, on others.
const contents = document.querySelector(".toc details");
if (contents instanceof HTMLDetailsElement) {
  const summary = contents.querySelector("summary");
  const wide = whenMatches("(width >= 80rem)", (matches) => {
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
  // Ignore focus loss to a scrollbar or a non-focusable heading inside.
  /** @param {EventTarget|null} target Destination of a click or focus change. */
  const dismiss = (target) => {
    if (!wide.matches && target instanceof Node && !contents.contains(target)) {
      contents.open = false;
    }
  };
  document.addEventListener("click", (event) => dismiss(event.target));
  contents.addEventListener("focusout", (event) =>
    dismiss(event.relatedTarget),
  );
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

const links = [...document.querySelectorAll(".toc a")];
const list = document.querySelector(".toc-list");
function syncCurrent() {
  const target =
    linkedAt !== null && location.hash
      ? links.find(
          (link) =>
            link instanceof HTMLAnchorElement && link.hash === location.hash,
        )
      : undefined;
  const current =
    target ??
    (tracksSections ? document.querySelector(".toc a:target-current") : null);
  if (tracksSections) {
    for (const link of links) {
      link.setAttribute("aria-current", String(link === current));
    }
  }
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
  else if (tracksSections) {
    // The first layout after load can still change :target-current.
    requestAnimationFrame(() => {
      requestAnimationFrame(syncCurrent);
    });
  }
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
