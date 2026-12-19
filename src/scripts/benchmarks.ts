// The benchmarks page shows the newest published results of each machine: one summary, the
// thread counts and one table of all streams.
// Every string from the data is set as text. Links from the data must be https.
import { benchmarks } from "../data/site";
import {
  DataError,
  httpsUrl,
  implLabel,
  MAX_BYTES,
  parseIndex,
  parseSummary,
  UnsupportedError,
  type Case,
  type Cell,
  type Implementation,
  type IndexEntry,
  type Machine,
  type Status,
  type Summary,
} from "./bench-data";

/** One machine, the dataset with its newest results, and that dataset or why it did not load. */
interface Source {
  machine: string;
  entry: IndexEntry;
  summary?: Summary;
  error?: unknown;
}

const statusEl = document.getElementById("bench-status");
const app = document.getElementById("bench-app");
let base: URL;
const sources: Source[] = [];
const view = { machine: "", depth: 0 };
/** Chart draw functions. A draw function removes itself when its chart left the page. */
const charts = new Set<() => void>();
const redraw = () => charts.forEach((draw) => draw());
type Opt = [string, string];

// ---------- Small DOM helpers. They never parse HTML. ----------

type Kid = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | undefined> | null = null,
  ...kids: Kid[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v !== undefined && v !== false) el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}
function svg(tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}
/** A link for an https URL from the data. Any other value is shown as text. */
function ext(url: string, text: string): HTMLElement {
  const safe = httpsUrl(url);
  return safe ? h("a", { href: safe }, text) : h("span", null, text);
}
function tableWrap(label: string, table: HTMLTableElement): HTMLElement {
  return h("div", { class: "table-wrap", role: "region", "aria-label": label, tabindex: 0 }, table);
}
const thead = (cols: string[]) =>
  h("thead", null, h("tr", null, ...cols.map((c) => h("th", { scope: "col" }, c))));

// ---------- Formats. They change units only; they compute no statistics. ----------

const f1 = new Intl.NumberFormat("en", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f2 = new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fps = (v: number) => f1.format(v);
const ratio = (v: number) => `${f2.format(v)}×`;
const names = new Intl.ListFormat("en");
const streamOrder = new Intl.Collator("en", { numeric: true });
const statusText: Record<Status, string> = {
  ok: "OK",
  incorrect: "Incorrect output",
  unsupported: "Unsupported",
  timeout: "Timeout",
  error: "Error",
  interrupted: "Interrupted",
  "not-run": "Not run",
};
// The thread count is the value given to the thread option of each decoder.
const threadText = (t: number) => `${t} ${t === 1 ? "thread" : "threads"}`;
const cpuText = (m: Machine) => m.fingerprint.cpu.model || "CPU model not known";
const osText = (m: Machine) =>
  [m.fingerprint.os.name || "OS not known", m.fingerprint.os.version ?? "(version not known)"].join(
    " ",
  );
const depthsOf = (s: Summary) =>
  [...new Set(s.cases.map((c) => c.bit_depth))].sort((a, b) => a - b);
const largest = (xs: number[]) => xs.reduce((a, b) => (b > a ? b : a), 0);

/** The name of a decoder. Two builds with one name also show their commit. */
function decoderName(s: Summary, i: Implementation) {
  const name = i.name || i.id;
  if (!s.implementations.some((other) => other !== i && (other.name || other.id) === name))
    return name;
  const full = implLabel(i);
  return s.implementations.some((other) => other !== i && implLabel(other) === full)
    ? `${full} · ${i.id}`
    : full;
}

// ---------- Data loading ----------

class HttpError extends Error {}

/** Fetches and parses JSON. The raw file host sends text/plain, so the type is not checked. */
async function getJson(url: URL, maxBytes: number): Promise<unknown> {
  const res = await fetch(url, { credentials: "omit" });
  if (!res.ok) throw new HttpError(`The server answered HTTP ${res.status} for ${url.pathname}.`);
  const text = await res.text();
  // The string length counts UTF-16 units. That is a lower bound of the size in bytes.
  if (text.length > maxBytes) {
    throw new HttpError(`The file ${url.pathname} is larger than ${maxBytes / 1e6} MB.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(`The file ${url.pathname} is not valid JSON.`);
  }
}

const cellMaps = new WeakMap<Summary, Map<string, Cell>>();
/** The cell of one machine, stream, thread count and decoder. The map is built once. */
function cellOf(s: Summary, machine: string, caseId: string, threads: number, impl: string) {
  let map = cellMaps.get(s);
  if (!map) {
    map = new Map(
      s.cells.map((c) => [`${c.machine_id}|${c.case_id}|${c.threads}|${c.implementation}`, c]),
    );
    cellMaps.set(s, map);
  }
  return map.get(`${machine}|${caseId}|${threads}|${impl}`);
}

// ---------- States ----------

function state(kind: string, title: string, detail = "", link = false) {
  if (!statusEl) return;
  statusEl.dataset.state = kind;
  statusEl.hidden = kind === "loaded";
  statusEl.replaceChildren(
    h("p", { class: "bench-state" }, title),
    detail ? h("p", null, detail) : "",
    link ? h("p", null, h("a", { href: new URL("index.json", base).href }, "Dataset index")) : "",
  );
}

function fail(e: unknown) {
  if (e instanceof UnsupportedError) {
    state(
      "unsupported",
      e.cause === "workload"
        ? "This page does not support this kind of data."
        : "This page does not support the data version of this dataset.",
      e.message,
      true,
    );
  } else if (e instanceof DataError || e instanceof HttpError) {
    state("error", "The results could not be loaded.", e.message, true);
  } else {
    state("error", "The results could not be loaded.", "The data request failed.");
  }
}

// ---------- Start ----------

async function start() {
  if (!app || !statusEl) return;
  base = new URL(benchmarks.dataBase);
  state("loading", "Loading the results…");
  let datasets: IndexEntry[];
  try {
    datasets = parseIndex(await getJson(new URL("index.json", base), MAX_BYTES.index)).datasets;
  } catch (e) {
    fail(e);
    return;
  }
  if (!datasets.length) {
    state("empty", "Results are not published yet.", "The data index lists no dataset.");
    return;
  }
  // The index schema allows only decode. Another workload is not loaded as decode data.
  const decode = datasets.filter((d) => d.workload === "decode");
  if (!decode.length) {
    fail(
      new UnsupportedError(`The datasets have the workload "${datasets[0].workload}".`, "workload"),
    );
    return;
  }
  // Complete datasets come before partial datasets, then official datasets before other origins.
  const prefer = (ds: IndexEntry[], test: (d: IndexEntry) => boolean) =>
    ds.some(test) ? ds.filter(test) : ds;
  const pool = prefer(
    prefer(decode, (d) => d.complete),
    (d) => d.origin === "official",
  ).sort((a, b) => b.published_utc.localeCompare(a.published_utc));
  // shortcut: a machine that left the campaigns keeps its last results here. Filter the
  // machines by age when that occurs.
  for (const entry of pool) {
    for (const { machine_id } of entry.series) {
      if (!sources.some((x) => x.machine === machine_id))
        sources.push({ machine: machine_id, entry });
    }
  }
  if (!sources.length) {
    state("empty", "Results are not published yet.", "The data index lists no machine.");
    return;
  }
  const loads = new Map<string, Promise<Summary>>();
  await Promise.all(
    sources.map(async (src) => {
      const e = src.entry;
      const dir = new URL(e.path.endsWith("/") ? e.path : `${e.path}/`, base);
      let load = loads.get(e.dataset_id);
      if (!load) {
        load = getJson(new URL("summary.json", dir), MAX_BYTES.summary).then((raw) =>
          parseSummary(raw, e),
        );
        loads.set(e.dataset_id, load);
      }
      try {
        const s = await load;
        if (!s.machines.some((m) => m.machine_id === src.machine)) {
          throw new DataError(`The dataset ${e.dataset_id} has no machine "${src.machine}".`);
        }
        src.summary = s;
      } catch (err) {
        src.error = err;
      }
    }),
  );
  const params = new URLSearchParams(location.search);
  view.machine = (sources.find((x) => x.machine === params.get("machine")) ?? sources[0]).machine;
  view.depth = Number(params.get("depth"));
  app.addEventListener("click", openTarget);
  let width = 0;
  new ResizeObserver(() => {
    if (app.clientWidth === width) return;
    width = app.clientWidth;
    redraw();
  }).observe(app);
  app.hidden = false;
  render();
}

/** A link to a closed details element opens it. */
function openTarget(event: Event) {
  const a = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
  const target = a && document.getElementById(a.hash.slice(1));
  if (target instanceof HTMLDetailsElement) target.open = true;
}

// ---------- Rendering ----------

/** Draws the page for the selected machine and bit depth. A failure ends in the error state. */
function render() {
  if (!app) return;
  const focused = document.activeElement?.getAttribute("name");
  const streamsOpen = document.getElementById("streams")?.hasAttribute("open");
  const src = sources.find((x) => x.machine === view.machine)!;
  try {
    const s = src.summary;
    if (!s) throw src.error;
    const m = s.machines.find((x) => x.machine_id === src.machine)!;
    const depths = depthsOf(s);
    if (!depths.includes(view.depth)) view.depth = depths[0];
    app.replaceChildren(...banners(s), ...results(src, s, m));
    if (streamsOpen) document.getElementById("streams")?.setAttribute("open", "");
    state("loaded", "");
  } catch (e) {
    // The reader can select another machine when the dataset of one machine did not load.
    app.replaceChildren((sources.some((x) => x.summary) && scopeForm()) || "");
    fail(e);
  }
  if (focused) {
    app
      .querySelector<HTMLElement>(`[name="${CSS.escape(focused)}"]:checked`)
      ?.focus({ preventScroll: true });
  }
  redraw();
}

/** One choice of a few values, shown as a row of buttons. */
function choice(name: string, label: string, options: Opt[], value: string) {
  return h(
    "fieldset",
    { class: "seg", id: `f-${name}` },
    h("legend", { class: "sr-only" }, label),
    h(
      "div",
      null,
      ...options.map(([v, t]) =>
        h("label", null, h("input", { type: "radio", name, value: v, checked: v === value }), t),
      ),
    ),
  );
}

/** The CPU of the machine. Two machines with one CPU also show their id. */
function machineName(src: Source) {
  const cpu = (x: Source) => {
    const m = x.summary?.machines.find((y) => y.machine_id === x.machine);
    return m ? cpuText(m) : x.machine;
  };
  const name = cpu(src);
  return sources.some((x) => x !== src && cpu(x) === name) ? `${name} (${src.machine})` : name;
}

/** The machine and the bit depth. A choice with one value is not shown. */
function scopeForm(s?: Summary): HTMLFormElement | null {
  const f = h("form", { class: "scope", "aria-label": "Machine and bit depth" });
  if (sources.length > 1) {
    f.append(
      choice(
        "machine",
        "Machine",
        sources.map((x): Opt => [x.machine, machineName(x)]),
        view.machine,
      ),
    );
  }
  const depths = s ? depthsOf(s) : [];
  if (depths.length > 1) {
    f.append(
      choice(
        "depth",
        "Bit depth",
        depths.map((d): Opt => [String(d), `${d}-bit`]),
        String(view.depth),
      ),
    );
  }
  if (!f.children.length) return null;
  f.addEventListener("submit", (e) => e.preventDefault());
  f.addEventListener("input", (e) => {
    const input = e.target as HTMLInputElement;
    if (input.name === "machine") view.machine = input.value;
    else view.depth = Number(input.value);
    const url = new URL(location.href);
    url.search = new URLSearchParams({
      machine: view.machine,
      depth: String(view.depth),
    }).toString();
    history.replaceState(null, "", url);
    render();
  });
  return f;
}

function banners(s: Summary): HTMLElement[] {
  const out: HTMLElement[] = [];
  if (s.origin === "synthetic") {
    out.push(
      h(
        "p",
        { class: "banner warn", "data-banner": "origin" },
        h("strong", null, "Synthetic test data. "),
        "These numbers are not measurements of real decoders. Do not use them.",
      ),
    );
  } else if (s.origin !== "official") {
    out.push(
      h(
        "p",
        { class: "banner warn", "data-banner": "origin" },
        h("strong", null, "Not official data. "),
        `The origin of this dataset is "${s.origin}". It is not an official published measurement.`,
      ),
    );
  }
  const cov = s.coverage;
  const unfinished = s.machines.filter((m) => m.run_state !== "complete");
  const missing = cov.roles_expected.filter((r) => !cov.roles_present.includes(r));
  if (!s.complete || unfinished.length || missing.length) {
    const counts = cov.status_counts
      .filter(([, n]) => n > 0)
      .map(([st, n]) => `${n} ${statusText[st].toLowerCase()}`)
      .join(", ");
    out.push(
      h(
        "p",
        { class: "banner", "data-banner": "partial" },
        h("strong", null, "Incomplete dataset. "),
        missing.length
          ? `No results exist for the expected machine roles ${missing.join(", ")}: the dataset has no machine and no cell for them. `
          : "",
        unfinished.map((m) => `${m.machine_id}: run ${m.run_state}. `).join(""),
        `Of ${cov.cells_expected} expected results: ${counts || "none"}. Each missing result shows its status.`,
      ),
    );
  }
  return out;
}

/**
 * The results of one machine at one bit depth. Every number is a cell, a speedup or an aggregate
 * of the dataset. The summary uses the largest thread count of the machine.
 */
function results(src: Source, s: Summary, m: Machine): HTMLElement[] {
  const threads = largest(m.threads);
  const depth = view.depth;
  const lead = s.implementations.find((i) => i.id === benchmarks.lead) ?? s.implementations[0];
  const rivals = s.implementations.filter((i) => i !== lead);
  const name = (i: Implementation) => decoderName(s, i);
  const cases = s.cases
    .filter((c) => c.bit_depth === depth)
    .sort((a, b) => streamOrder.compare(a.name, b.name) || streamOrder.compare(a.id, b.id));
  const aggregate = (rival: Implementation, t = threads) =>
    s.aggregates.find(
      (x) =>
        x.machine_id === m.machine_id &&
        x.threads === t &&
        x.bit_depth === depth &&
        x.implementation === lead.id &&
        x.baseline === rival.id,
    );
  /** The ratio of the lead decoder for each stream and rival. */
  const ratios = new Map(
    s.speedups
      .filter(
        (x) =>
          x.machine_id === m.machine_id && x.threads === threads && x.implementation === lead.id,
      )
      .map((x) => [`${x.case_id}|${x.baseline}`, x.ratio]),
  );
  // The headline says "faster" only when, for each rival, every stream of the bit depth has a
  // ratio and the geometric mean, as the page prints it, is above 1.
  const ahead = rivals.every((r) => {
    const a = aggregate(r);
    return (
      a !== undefined &&
      a.geomean_ratio !== null &&
      a.n_matched === a.n_expected &&
      Number(a.geomean_ratio.toFixed(2)) > 1
    );
  });
  const rivalNames = names.format(rivals.map(name));
  const out: HTMLElement[] = [
    h(
      "h2",
      { id: "bench-claim" },
      !rivals.length
        ? `${name(lead)}.`
        : ahead
          ? `${name(lead)} is faster than ${rivalNames}.`
          : `${name(lead)} against ${rivalNames}.`,
    ),
    h(
      "p",
      { class: "note", id: "bench-scope" },
      rivals.length
        ? `Average decode speed on ${cpuText(m)} with ${threadText(threads)}.`
        : "This dataset has one decoder, so it has no comparison.",
    ),
  ];
  const form = scopeForm(s);
  if (form) out.push(form);

  const tiles = h("div", { class: "tiles" });
  for (const r of rivals) {
    const a = aggregate(r);
    const tile = h("article", { class: "tile", "aria-label": `${name(lead)} against ${name(r)}` });
    if (!a) {
      tile.append(h("p", { class: "st" }, `The dataset has no average against ${name(r)}.`));
    } else if (a.geomean_ratio === null) {
      tile.append(
        h(
          "p",
          { class: "st" },
          `No stream has a ratio against ${name(r)}, so there is no average.`,
        ),
      );
    } else {
      tile.append(
        h("p", { class: "big" }, ratio(a.geomean_ratio)),
        h("p", { class: "claim" }, `the speed of ${name(r)}`),
      );
    }
    const points = cases.flatMap((c) => {
      const v = ratios.get(`${c.id}|${r.id}`);
      return v === undefined ? [] : [{ name: c.name, value: v }];
    });
    if (points.length) tile.append(spreadChart(points));
    if (a) {
      tile.append(
        h(
          "p",
          { class: "note small" },
          `Average of ${a.n_matched} of ${a.n_expected} ${depth}-bit streams. `,
          a.n_matched !== a.n_expected &&
            h("a", { href: "#streams" }, "See the streams without a ratio."),
          points.length
            ? ` Each bar is one stream. A bar above the 1.00× line means that ${name(lead)} is faster.`
            : "",
        ),
      );
    }
    tiles.append(tile);
  }
  if (rivals.length) out.push(tiles);

  if (rivals.length && m.threads.length > 1) {
    out.push(
      tableWrap(
        "Thread counts",
        h(
          "table",
          null,
          h(
            "caption",
            null,
            `Average speed of ${name(lead)} against each decoder at each thread count. ${depth}-bit streams.`,
          ),
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", { scope: "col" }, "Threads"),
              ...m.threads.map((t) =>
                h("th", { scope: "col", "aria-label": threadText(t) }, String(t)),
              ),
            ),
          ),
          h(
            "tbody",
            null,
            ...rivals.map((r) =>
              h(
                "tr",
                null,
                h("th", { scope: "row" }, name(r)),
                ...m.threads.map((t) => {
                  const a = aggregate(r, t);
                  const now = t === threads ? " now" : "";
                  if (!a || a.geomean_ratio === null) {
                    return h(
                      "td",
                      { class: `num${now}` },
                      h("span", { class: "st" }, a ? "No stream has a ratio" : "No average"),
                    );
                  }
                  return h(
                    "td",
                    { class: `num${now}` },
                    ratio(a.geomean_ratio),
                    a.n_matched !== a.n_expected &&
                      h("small", null, `${a.n_matched} of ${a.n_expected} streams`),
                  );
                }),
              ),
            ),
          ),
        ),
      ),
    );
  }

  const decoders = [lead, ...rivals];
  /** The frames/s of one stream and decoder, or why it has no value. A failure is never zero. */
  const streamCell = (c: Case, i: Implementation): Kid[] => {
    const x = cellOf(s, m.machine_id, c.id, threads, i.id);
    if (!x) return [h("span", { class: "st" }, "No result")];
    if (x.status !== "ok") return [h("span", { class: "st" }, statusText[x.status])];
    if (x.fps_median === null) return [h("span", { class: "st" }, "Not measured")];
    const v = ratios.get(`${c.id}|${i.id}`);
    return [
      fps(x.fps_median),
      v !== undefined && h("small", null, `${name(lead)} ${ratio(v)}`),
      x.noisy && h("small", null, "Noisy"),
    ];
  };
  out.push(
    h(
      "details",
      { class: "prov", id: "streams" },
      h("summary", null, `All ${depth}-bit streams (${cases.length})`),
      h(
        "p",
        { class: "note" },
        `Frames per second with ${threadText(threads)}. Higher is faster.`,
        rivals.length
          ? ` The small number is the speed of ${name(lead)} against that decoder.`
          : "",
      ),
      tableWrap(
        "Stream table",
        h(
          "table",
          null,
          thead(["Stream", ...decoders.map(name)]),
          h(
            "tbody",
            null,
            ...cases.map((c) =>
              h(
                "tr",
                null,
                h("th", { scope: "row" }, c.name),
                ...decoders.map((i) => h("td", { class: "num" }, ...streamCell(c, i))),
              ),
            ),
          ),
        ),
      ),
    ),
    h(
      "dl",
      { class: "kv", id: "bench-facts" },
      ...(
        [
          ["Machine", `${cpuText(m)}, ${osText(m)}, ${m.fingerprint.arch}`],
          [
            "Decoders",
            h("ul", null, ...decoders.map((i) => h("li", null, ext(i.repository, implLabel(i))))),
          ],
          ["Published", src.entry.published_utc.slice(0, 10)],
          ["Raw data", h("a", { href: new URL(src.entry.path, benchmarks.dataTree).href }, s.name)],
        ] as [string, Kid][]
      ).map(([k, v]) => h("div", null, h("dt", null, k), h("dd", null, v))),
    ),
  );
  return out;
}

// ---------- SVG chart. The stream table carries the same data. ----------

/** One bar for each stream, sorted by ratio, around the line of ratio 1. */
function spreadChart(points: { name: string; value: number }[]): HTMLElement {
  const box = h("div", { class: "chart" });
  const sorted = [...points].sort((a, b) => a.value - b.value);
  let drawnWidth = 0;
  const draw = () => {
    if (!box.isConnected) {
      charts.delete(draw);
      return;
    }
    const w = Math.floor(box.clientWidth);
    if (!w || w === drawnWidth) return;
    drawnWidth = w;
    const labelW = 52;
    const top = 10;
    const plotH = 120;
    const lo = Math.min(1, sorted[0].value);
    const hi = Math.max(1, sorted[sorted.length - 1].value);
    const y = (v: number) => top + ((hi - v) / (hi - lo || 1)) * plotH;
    const step = Math.min(34, (w - labelW) / sorted.length);
    const root = svg("svg", {
      viewBox: `0 0 ${w} ${top + plotH + 10}`,
      width: w,
      height: top + plotH + 10,
      "aria-hidden": "true",
      focusable: "false",
    });
    sorted.forEach((p, i) => {
      const g = svg("g", { class: p.value >= 1 ? "above" : "below" });
      g.append(svg("title", {}, `${p.name}: ${ratio(p.value)}`));
      g.append(
        svg("rect", {
          x: labelW + i * step,
          y: Math.min(y(1), y(p.value)),
          width: Math.max(1, step - (step > 4 ? 2 : 0)),
          height: Math.max(2, Math.abs(y(p.value) - y(1))),
          rx: 2,
          class: "fill",
        }),
      );
      root.append(g);
    });
    root.append(
      svg("line", {
        x1: labelW,
        x2: labelW + sorted.length * step,
        y1: y(1),
        y2: y(1),
        class: "ref",
      }),
    );
    // The line of ratio 1, and the two ends of the range when they have room for a label.
    for (const v of new Set([1, hi, lo])) {
      if (v === 1 || Math.abs(y(v) - y(1)) >= 14) {
        root.append(
          svg("text", { x: labelW - 8, y: y(v) + 4, class: "lbl", "text-anchor": "end" }, ratio(v)),
        );
      }
    }
    box.replaceChildren(root);
  };
  charts.add(draw);
  return box;
}

void start();
