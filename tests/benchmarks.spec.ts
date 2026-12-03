import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { benchmarks } from "../src/data/site";

// The tests never use the real network. Every request outside the local server is aborted,
// and the configured data origin is answered from tests/fixtures/, which the benchmarks harness
// generated (see tests/fixtures/README.md). Like the raw file host, the mock serves JSON as
// text/plain with an open CORS header. States that the harness cannot produce (official data,
// other origins, invalid data) are in-memory changes of the generated files.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

const fixtures = new URL("./fixtures/", import.meta.url);
const origin = "http://127.0.0.1:8787";
const base = benchmarks.dataBase;
const cors = { "access-control-allow-origin": "*" };
const read = (rel: string): Json => JSON.parse(readFileSync(new URL(rel, fixtures), "utf8"));
const indexJson = () => read("main/index.json");
const summary = (id: string) => read(`main/datasets/${id}/summary.json`);

// The generated datasets, in publication order.
const [DS1, DS2, DS3, DS4] = indexJson().datasets.map((d: Json) => d.dataset_id) as string[];
const ARM = "fixture-arm-01";
const X86 = "fixture-x86-01";
const datasetUrl = `/benchmarks/?dataset=${DS1}`;
const table = (page: Page) => page.locator("#comparison-table");
const streamRows = (page: Page) => table(page).locator(":scope > tbody > tr:has(.stream-toggle)");
const streamButton = (page: Page, name: string) =>
  table(page).getByRole("button", { name, exact: true });
const metric = (page: Page, value: string) =>
  page.locator(`input[name="metric"][value="${value}"]`);
const detail = (page: Page) => page.locator("#stream-detail");
const s1 = summary(DS1);
const impl = (id: string, s = s1) => s.implementations.find((i: Json) => i.id === id);
const short = (id: string, s = s1) => impl(id, s).commit.slice(0, 12);
const label = (id: string, s = s1) => {
  const i = impl(id, s);
  return i.release
    ? `${i.name} ${i.release.version} (${short(id, s)})`
    : `${i.name} ${short(id, s)} (development)`;
};
const caseName = (id: string, s = s1) => s.cases.find((c: Json) => c.id === id).name;
const two = (v: number) => `${v.toFixed(2)}×`;

test.beforeEach(async ({ page }) => {
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort(),
  );
});

/** Answers the data origin from tests/fixtures/<scenario>/. */
async function withData(page: Page, scenario = "main") {
  await page.route(`${base}**`, async (route) => {
    const rel = route.request().url().slice(base.length);
    const file = fileURLToPath(new URL(`${scenario}/${rel}`, fixtures));
    if (!rel.includes("..") && existsSync(file) && statSync(file).isFile()) {
      await route.fulfill({ path: file, contentType: "text/plain; charset=utf-8", headers: cors });
    } else {
      await route.fulfill({ status: 404, body: "404: Not Found", headers: cors });
    }
  });
}
/** Answers one data file with the given body. Register it after withData. */
async function serve(page: Page, rel: string, body: string) {
  await page.route(`${base}${rel}`, (route) =>
    route.fulfill({ body, contentType: "text/plain; charset=utf-8", headers: cors }),
  );
}
/** Serves a changed copy of a generated summary. */
async function serveSummary(page: Page, change: (s: Json) => void, id = DS1) {
  const s = summary(id);
  change(s);
  await serve(page, `datasets/${id}/summary.json`, JSON.stringify(s));
}
/** Repeat one valid input at different rates. Ratios stay equal at every rate. */
async function serveLargeSuite(page: Page) {
  await serveSummary(page, (s) => {
    const source = s.cases.find((c: Json) => c.id === "example-1080p-8bit");
    const cells = s.cells.filter((c: Json) => c.case_id === source.id);
    const speedups = s.speedups.filter((r: Json) => r.case_id === source.id);
    s.cases = Array.from({ length: 88 }, (_, i) => {
      const id = `stream-${String(i + 1).padStart(3, "0")}`;
      return { ...source, id, name: `${id}.obu` };
    });
    s.cells = s.cases.flatMap((c: Json, i: number) =>
      cells.map((cell: Json) => ({
        ...cell,
        case_id: c.id,
        fps_median: cell.fps_median * (i + 1),
        fps_min: cell.fps_min * (i + 1),
        fps_max: cell.fps_max * (i + 1),
        wall_ns_median: Math.round(cell.wall_ns_median / (i + 1)),
        cpu_ns_median:
          cell.cpu_ns_median === null ? null : Math.round(cell.cpu_ns_median / (i + 1)),
      })),
    );
    s.speedups = s.cases.flatMap((c: Json) => speedups.map((r: Json) => ({ ...r, case_id: c.id })));
    s.aggregates = speedups.map((r: Json) => ({
      machine_id: r.machine_id,
      threads: r.threads,
      bit_depth: source.bit_depth,
      implementation: r.implementation,
      baseline: r.baseline,
      geomean_ratio: r.ratio,
      n_matched: s.cases.length,
      n_expected: s.cases.length,
      excluded: [],
    }));
    s.suite.cases_expected = s.cases.length;
    s.coverage.cells_expected = s.cells.length;
    s.coverage.cells_ok = s.cells.length;
    for (const status of Object.keys(s.coverage.status_counts)) {
      s.coverage.status_counts[status] = status === "ok" ? s.cells.length : 0;
    }
  });
}
/** Serves a changed copy of the generated index. */
async function serveIndex(page: Page, change: (i: Json) => void) {
  const index = indexJson();
  change(index);
  await serve(page, "index.json", JSON.stringify(index));
}
/** The official path: DS1 becomes official and the promoted complete dataset. */
async function promoteDs1(page: Page) {
  await serveIndex(page, (i) => {
    i.datasets[0].origin = "official";
    i.latest_complete = DS1;
  });
  await serveSummary(page, (s) => (s.origin = "official"));
}

/** Open the saved URL from a fresh document, including links with a fragment. */
async function reopenLink(page: Page) {
  const url = page.url();
  await page.goto("about:blank");
  const response = await page.goto(url);
  expect(response?.status()).toBe(200);
}

function watchProblems(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("requestfailed", (r) => problems.push(`failed: ${r.url()}`));
  return problems;
}

const status = (page: Page) => page.locator("#bench-status");
const statusLabels: Record<string, string> = {
  ok: "OK",
  incorrect: "Incorrect output",
  unsupported: "Unsupported",
  timeout: "Timeout",
  error: "Error",
  interrupted: "Interrupted",
  "not-run": "Not run",
};
const statusWords: Record<string, string> = {
  ok: "ok",
  incorrect: "incorrect output",
  unsupported: "unsupported",
  timeout: "timeout",
  error: "error",
  interrupted: "interrupted",
  "not-run": "not run",
};

test("production: an empty index shows that results are not published", async ({ page }) => {
  const problems = watchProblems(page);
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await withData(page, "empty");
  const response = await page.goto("/benchmarks/");
  expect(response?.status()).toBe(200);
  await expect(status(page).locator(".bench-state")).toHaveText("Results are not published yet.");
  await expect(page.locator("#bench-app")).toBeHidden();
  await expect(page.locator(".pill")).toContainText("Pre-alpha");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://splotlabs.io/benchmarks/",
  );
  await expect(page.getByRole("link", { name: "Benchmark harness" })).toHaveAttribute(
    "href",
    benchmarks.repo,
  );
  await expect(page.getByRole("link", { name: /^Methodology/ })).toHaveAttribute(
    "href",
    "https://github.com/splotlabs/benchmarks/blob/main/docs/METHODOLOGY.md",
  );
  await expect(page.getByRole("link", { name: "Reproduce a run" })).toHaveAttribute(
    "href",
    "https://github.com/splotlabs/benchmarks/blob/main/docs/REPRODUCE.md",
  );
  await page.waitForLoadState("networkidle");
  for (const url of requests.map((u) => new URL(u)).filter((u) => u.origin === origin)) {
    expect(url.pathname).toMatch(/^\/(benchmarks\/|_astro\/[^/]+|favicon\.svg)$/);
  }
  expect(requests.filter((u) => !u.startsWith(origin))).toEqual([`${base}index.json`]);
  expect(problems).toEqual([]);
});

test("connect-src names exactly the data base", async ({ request }) => {
  const csp = (await request.get("/benchmarks/")).headers()["content-security-policy"];
  const connect = csp
    .split(";")
    .map((d) => d.trim().split(/\s+/))
    .find((d) => d[0] === "connect-src")!
    .slice(1);
  const url = new URL(base);
  expect(url.protocol).toBe("https:");
  expect(url.pathname.endsWith("/")).toBe(true);
  expect(connect).toEqual(["'self'", base]);
});

test("the CSP allows the data base and blocks other paths of the host", async ({ page }) => {
  await withData(page, "empty");
  await page.goto("/benchmarks/");
  await expect(status(page).locator(".bench-state")).toHaveText("Results are not published yet.");
  const result = await page.evaluate(async (dataBase) => {
    const blocked: string[] = [];
    document.addEventListener("securitypolicyviolation", (e) => blocked.push(e.blockedURI));
    const allowed = (await fetch(`${dataBase}index.json`)).ok;
    const sibling = new URL("../other/index.json", dataBase).href;
    const rejected = await fetch(sibling).then(
      () => false,
      () => true,
    );
    await new Promise((r) => setTimeout(r, 100));
    return { allowed, rejected, blocked, sibling };
  }, base);
  expect(result.allowed).toBe(true);
  expect(result.rejected).toBe(true);
  expect(result.blocked).toContain(result.sibling);
});

test("without latest_complete, the newest complete dataset is the default", async ({ page }) => {
  await withData(page);
  await page.goto("/benchmarks/");
  // The generated index has no promoted dataset. DS4 is newer, but it is partial.
  await expect(page.locator("#f-dataset")).toHaveValue(DS3);
  await expect(page.locator('[data-banner="note"]')).toContainText(
    "No complete official dataset is marked as current. The default is the newest complete dataset.",
  );
  await expect(page.locator('[data-banner="partial"]')).toHaveCount(0);
});

test("without any complete dataset, the newest dataset is the default", async ({ page }) => {
  await withData(page);
  await serveIndex(page, (i) => i.datasets.forEach((d: Json) => (d.complete = false)));
  await page.goto("/benchmarks/");
  await expect(page.locator("#f-dataset")).toHaveValue(DS4);
  await expect(page.locator('[data-banner="note"]')).toContainText(
    "The default is the newest dataset.",
  );
});

test("a partial dataset names the missing role and the status counts", async ({ page }) => {
  const problems = watchProblems(page);
  await withData(page);
  await page.goto(`/benchmarks/?dataset=${DS4}`);
  const banner = page.locator('[data-banner="partial"]');
  const cov = summary(DS4).coverage;
  const missing = cov.roles_expected.filter((r: string) => !cov.roles_present.includes(r));
  await expect(banner).toContainText(
    `No results exist for the expected machine roles ${missing.join(", ")}`,
  );
  await expect(banner).toContainText(`Of ${cov.cells_expected} expected results:`);
  for (const [st, n] of Object.entries(cov.status_counts)) {
    if (n) await expect(banner).toContainText(`${n} ${statusWords[st]}`);
  }
  await expect(banner).toContainText(`${X86}: run interrupted.`);
  await expect(page.locator("#f-machine option")).toHaveCount(1);
  await expect(
    page.locator("#comparison-table > tbody > tr > td", { hasText: "Interrupted" }).first(),
  ).toBeVisible();
  expect(problems).toEqual([]);
});

test("official data: the promoted dataset is the default, without a banner", async ({ page }) => {
  await withData(page);
  await promoteDs1(page);
  await page.goto("/benchmarks/");
  await expect(page.locator("#f-dataset")).toHaveValue(DS1);
  await expect(page.locator("#view-comparison")).toBeVisible();
  await expect(page.locator('[data-banner="origin"]')).toHaveCount(0);
  await expect(page.locator('[data-banner="note"]')).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`dataset=${DS1}`));
  await page.locator("#f-dataset").selectOption(DS2);
  await expect(page.locator('[data-banner="origin"]')).toContainText("Synthetic test data.");
});

test("loaded view: filters and URL state", async ({ page }) => {
  const problems = watchProblems(page);
  await withData(page);
  await page.goto(datasetUrl);
  await expect(page.locator("#f-dataset")).toHaveValue(DS1);
  await expect(page.locator('[data-banner="origin"]')).toContainText("Synthetic test data.");
  await expect(page.locator("#f-machine option")).toHaveText(
    s1.machines.map(
      (m: Json) =>
        `${m.fingerprint.cpu.model} · ${m.fingerprint.os.name} ${m.fingerprint.os.version} · ${m.fingerprint.arch} (${m.machine_id})`,
    ),
  );
  await page.locator("#f-machine").selectOption(X86);
  await page.locator("#f-depth").getByLabel("10-bit").check();
  await page.locator("#f-threads").getByLabel("4", { exact: true }).check();
  await page.locator("#f-q").fill("720");
  await expect(page.locator("#f-q")).toBeFocused();
  const groups = page.locator("#comparison-table > tbody > tr > th");
  await expect(groups).toHaveCount(1);
  await expect(groups.first()).toContainText(caseName("example-720p-10bit"));
  await expect(page).toHaveURL(/q=720/);
  const query = Object.fromEntries(new URL(page.url()).searchParams);
  expect(query).toMatchObject({ dataset: DS1, machine: X86, depth: "10", threads: "4", q: "720" });

  // The same link reproduces the view.
  await reopenLink(page);
  await expect(page.locator("#f-machine")).toHaveValue(X86);
  await expect(page.locator("#f-depth input:checked")).toHaveValue("10");
  await expect(page.locator("#f-threads input:checked")).toHaveValue("4");
  await expect(page.locator("#f-q")).toHaveValue("720");
  await expect(groups).toHaveCount(1);

  await page.getByRole("checkbox", { name: label("fixture-c") }).uncheck();
  await expect(page).toHaveURL(/decoders=fixture-a%2Cfixture-b/);
  await expect(streamRows(page)).toHaveCount(1);
  await expect(table(page).locator("thead")).not.toContainText(impl("fixture-c").name);
  expect(problems).toEqual([]);
});

test("all 88 filtered streams can be reached in pages of ten", async ({ page }) => {
  await withData(page);
  await serveLargeSuite(page);
  await page.goto(`${datasetUrl}&sort=stream&dir=asc`);
  const previous = page.getByRole("button", { name: "Previous", exact: true });
  const next = page.getByRole("button", { name: "Next", exact: true });
  const streamNames = streamRows(page).getByRole("button");
  const names: string[] = [];
  await expect(previous).toBeDisabled();
  for (let n = 1; n <= 9; n++) {
    await expect(streamNames).toHaveCount(n === 9 ? 8 : 10);
    await expect(page.locator("#comparison-count")).toContainText("88");
    names.push(...(await streamNames.allTextContents()));
    if (n < 9) await next.click();
  }
  expect(names).toEqual(
    Array.from({ length: 88 }, (_, i) => `stream-${String(i + 1).padStart(3, "0")}.obu`),
  );
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(streamNames.first()).toHaveText("stream-071.obu");
  await page.locator("#f-q").fill("stream-08");
  await expect(streamNames).toHaveCount(9);
  await expect(previous).toHaveCount(0);
  await expect(next).toHaveCount(0);
  await page.locator("#f-q").fill("no input matches");
  await expect(streamNames).toHaveCount(0);
  await expect(page.locator("#view-comparison")).toContainText(/no stream/i);
});

test("numeric sort, page, metric and selected stream survive a fresh load", async ({ page }) => {
  await withData(page);
  await serveLargeSuite(page);
  await page.goto(
    `${datasetUrl}&machine=${ARM}&depth=8&threads=1&metric=throughput&sort=stream&dir=asc`,
  );
  const sort = page.locator("#f-sort");
  const column = "fixture-a";
  await sort.selectOption(column);
  const names = streamRows(page).getByRole("button");
  const dir = page.locator("#sort-direction");
  await expect(names.first()).toHaveText("stream-088.obu");
  await dir.click();
  await expect(names.first()).toHaveText("stream-001.obu");
  await dir.click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  const button = streamButton(page, "stream-076.obu");
  await button.click();
  const openRow = streamRows(page).filter({ hasText: "stream-076.obu" });
  await expect(
    openRow.locator("xpath=following-sibling::tr[1]").locator("#stream-detail"),
  ).toBeVisible();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
    metric: "throughput",
    sort: column,
    dir: "desc",
    page: "2",
    stream: "stream-076",
  });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toBe(`${page.url()}#stream-detail`);
  await page.goto("about:blank");
  await page.goto(link);
  await expect(detail(page).getByRole("heading", { level: 4 })).toBeInViewport();
  await expect(sort).toHaveValue(column);
  await expect(names.first()).toHaveText("stream-078.obu");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(detail(page)).toBeVisible();
  await dir.click();
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#comparison-count")).toHaveText("71–80 of 88 streams");
  await streamButton(page, "stream-075.obu").click();
  await expect(detail(page)).toHaveCount(1);
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await detail(page).getByRole("button", { name: "Close details" }).click();
  await expect(detail(page)).toHaveCount(0);
  await expect(streamButton(page, "stream-075.obu")).toBeFocused();
  expect(new URL(page.url()).searchParams.get("stream")).toBeFalsy();
  const anchor = await names.first().textContent();
  await metric(page, "speedup").check();
  await expect(streamButton(page, anchor!)).toBeVisible();
  await reopenLink(page);
  await expect(metric(page, "speedup")).toBeChecked();
});

test("a failed measurement stays after measured streams in both sort directions", async ({
  page,
}) => {
  await withData(page);
  await page.goto(`${datasetUrl}&machine=${ARM}&depth=10&threads=1`);
  const sort = page.locator("#f-sort");
  await sort.selectOption("fixture-c");
  for (let i = 0; i < 2; i++) {
    await expect(streamRows(page).last()).toContainText("Unsupported");
    await expect(streamRows(page).first()).not.toContainText("Unsupported");
    await page.locator("#sort-direction").click();
  }
});

test("unknown stream and sort values leave the comparison usable", async ({ page }) => {
  await withData(page);
  await page.goto(`${datasetUrl}&sort=absent&dir=invalid&metric=invalid&page=9999&stream=absent`);
  await expect(metric(page, "throughput")).toBeChecked();
  await expect(page.locator("#f-sort")).toHaveValue("stream");
  await expect(streamRows(page)).toHaveCount(2);
  await expect(detail(page)).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("stream")).toBeFalsy();
});

test("the summary uses the published aggregates and identifies excluded streams", async ({
  page,
}) => {
  const problems = watchProblems(page);
  await withData(page);
  await page.goto(`${datasetUrl}&machine=${ARM}&threads=1&depth=10`);
  // The fixtures have no decoder with the id of the lead decoder, so the first decoder leads.
  const [lead, ...rivals] = s1.implementations as Json[];
  expect(lead.id).not.toBe(benchmarks.lead);
  const agg = (rival: string, threads: number, depth: number) =>
    s1.aggregates.find(
      (a: Json) =>
        a.machine_id === ARM &&
        a.threads === threads &&
        a.bit_depth === depth &&
        a.implementation === lead.id &&
        a.baseline === rival,
    );
  const sum = page.locator("#view-summary");
  const tiles = sum.locator(".tile");
  await expect(tiles).toHaveCount(rivals.length);
  for (const [n, rival] of rivals.entries()) {
    const a = agg(rival.id, 1, 10);
    const tile = tiles.nth(n);
    await expect(tile.locator(".eyebrow")).toHaveText(`${lead.name} vs ${rival.name}`);
    await expect(tile.locator(".big")).toHaveText(two(a.geomean_ratio));
    await expect(tile.locator(".claim")).toHaveText(`the speed of ${rival.name}`);
    await expect(tile).toContainText(`${a.n_matched} of ${a.n_expected} 10-bit streams matched.`);
    await expect(tile).toContainText(`8-bit streams: ${two(agg(rival.id, 1, 8).geomean_ratio)}.`);
    // One bar for each stream that has a ratio in the dataset.
    const ratios = s1.speedups.filter(
      (r: Json) =>
        r.machine_id === ARM &&
        r.threads === 1 &&
        r.implementation === lead.id &&
        r.baseline === rival.id &&
        r.case_id.endsWith("10bit"),
    );
    expect(ratios.length).toBe(a.n_matched);
    await expect(tile.locator(".spread rect.fill")).toHaveCount(ratios.length);
  }

  // Every thread budget and bit depth of the machine, with the selected one marked.
  const matrix = page.getByRole("region", { name: "Summary table" });
  const threads = s1.machines.find((m: Json) => m.machine_id === ARM).threads as number[];
  await expect(matrix.locator("tbody tr")).toHaveCount(rivals.length * 2);
  await expect(matrix.locator("tbody td")).toHaveCount(rivals.length * 2 * threads.length);
  await expect(matrix.locator("td.now")).toHaveText(
    rivals.map((r) => {
      const a = agg(r.id, 1, 10);
      return `${two(a.geomean_ratio)}${a.n_matched} of ${a.n_expected} streams`;
    }),
  );

  const excluded = rivals.find((r) => agg(r.id, 1, 10).excluded.length)!;
  const gone = agg(excluded.id, 1, 10).excluded[0];
  const excludedTile = tiles.nth(rivals.indexOf(excluded));
  await excludedTile.getByRole("link").click();
  await expect(page.locator("#summary-streams")).toHaveAttribute("open", "");
  await expect(
    page.locator("#summary-streams tbody tr", { hasText: caseName(gone.case_id) }),
  ).toContainText(`Not comparable: ${label(gone.implementation)}: ${statusLabels[gone.status]}`);
  expect(problems).toEqual([]);
});

test("the headline says faster only when each printed ratio is above 1", async ({ page }) => {
  await withData(page);
  const [lead, ...rivals] = s1.implementations as Json[];
  const names = new Intl.ListFormat("en").format(rivals.map((r) => r.name));
  // Each pair covers every stream, unless `short` takes one stream from the first pair.
  const setRatios = (values: (number | null)[], short = false) =>
    serveSummary(page, (s) => {
      const mine = s.aggregates.filter(
        (a: Json) => a.implementation === lead.id && rivals.some((r) => r.id === a.baseline),
      );
      for (const a of mine) {
        a.geomean_ratio = values[rivals.findIndex((r) => r.id === a.baseline) % values.length];
        a.n_matched = a.n_expected;
        a.excluded = [];
      }
      if (short)
        for (const a of mine.filter((x: Json) => x.baseline === rivals[0].id)) a.n_matched -= 1;
    });
  const headline = page.locator("#view-summary h3");

  await setRatios([1.5, 1.006]);
  await page.goto(datasetUrl);
  await expect(headline).toHaveText(`${lead.name} is faster than ${names}.`);

  // A stream without a ratio: the mean does not cover the suite, so the headline makes no claim.
  await setRatios([1.5, 1.006], true);
  await page.goto(datasetUrl);
  await expect(headline).toHaveText(`${lead.name} against ${names}.`);

  // 1.004 prints as 1.00×: that is not faster. Neither is a missing geometric mean.
  for (const values of [
    [1.5, 1.004],
    [1.5, 0.9],
    [1.5, null],
  ]) {
    await setRatios(values);
    await page.goto(datasetUrl);
    await expect(headline).toHaveText(`${lead.name} against ${names}.`);
  }
  await expect(page.locator("#view-summary .tile .st")).toHaveText(
    "No stream matched, so there is no geometric mean.",
  );
});

test("the decoder with the lead id leads the summary", async ({ page }) => {
  await withData(page);
  // Rename the second decoder of the fixture to the id that the page leads with.
  const renamed = JSON.parse(
    JSON.stringify(summary(DS1)).replaceAll('"fixture-b"', JSON.stringify(benchmarks.lead)),
  );
  await serve(page, `datasets/${DS1}/summary.json`, JSON.stringify(renamed));
  await page.goto(datasetUrl);
  const names = (s1.implementations as Json[]).map((i) => i.name);
  await expect(page.locator("#view-summary .tile .eyebrow")).toHaveText([
    `${names[1]} vs ${names[0]}`,
    `${names[1]} vs ${names[2]}`,
  ]);
});

test("baseline change uses the speedups and aggregates of the dataset", async ({ page }) => {
  await withData(page);
  await page.goto(`${datasetUrl}&machine=${ARM}&threads=1&depth=10&baseline=fixture-a`);
  await metric(page, "speedup").check();
  const speedup = page.locator("#view-comparison");
  await expect(table(page).locator("thead")).toContainText(impl("fixture-b").name);
  await expect(table(page).locator("thead")).toContainText(impl("fixture-c").name);
  await page.locator("#f-baseline").selectOption("fixture-c");
  await expect(page).toHaveURL(/baseline=fixture-c/);
  await expect(table(page).locator("thead")).toContainText(impl("fixture-a").name);
  await expect(table(page).locator("thead")).toContainText(impl("fixture-b").name);
  const agg = s1.aggregates.find(
    (a: Json) =>
      a.machine_id === ARM &&
      a.threads === 1 &&
      a.bit_depth === 10 &&
      a.implementation === "fixture-a" &&
      a.baseline === "fixture-c",
  );
  await page.locator("#speedup-coverage summary").click();
  const aggregate = page.locator("#speedup-coverage .aggregates > li").first();
  await expect(aggregate).toContainText(
    `geometric mean ${two(agg.geomean_ratio)}, ${agg.n_matched} of ${agg.n_expected} streams matched.`,
  );
  for (const x of agg.excluded) {
    await expect(aggregate).toContainText(
      `Excluded: ${caseName(x.case_id)} (${label(x.implementation)}: ${statusLabels[x.status]})`,
    );
  }
  const failed = s1.cells.find(
    (c: Json) => c.machine_id === ARM && c.threads === 1 && c.status === "unsupported",
  );
  const row = speedup.locator("tbody tr", { hasText: caseName(failed.case_id) });
  await expect(row).toContainText("Unsupported");
  const ratio = s1.speedups.find(
    (r: Json) =>
      r.machine_id === ARM &&
      r.threads === 1 &&
      r.case_id === "example-1080p-10bit" &&
      r.implementation === "fixture-a" &&
      r.baseline === "fixture-c",
  ).ratio;
  await expect(
    speedup.locator("tbody tr", { hasText: caseName("example-1080p-10bit") }),
  ).toContainText(two(ratio));
});

test("speedup never substitutes a calculated ratio for a missing published ratio", async ({
  page,
}) => {
  await withData(page);
  const c = s1.cases[0];
  await serveSummary(page, (s) => {
    s.speedups = s.speedups.filter(
      (r: Json) =>
        !(
          r.machine_id === ARM &&
          r.threads === 1 &&
          r.case_id === c.id &&
          r.implementation === "fixture-b" &&
          r.baseline === "fixture-a"
        ),
    );
  });
  await page.goto(
    `${datasetUrl}&machine=${ARM}&depth=8&threads=1&metric=speedup&baseline=fixture-a`,
  );
  const row = streamRows(page).filter({ hasText: c.name });
  await expect(row).toContainText(/no ratio|not comparable/i);
  await expect(row).not.toContainText("0.50×");
});

test("failed cells show their status and missing measurements", async ({ page }) => {
  await withData(page);
  await page.goto(`${datasetUrl}&machine=${ARM}&threads=1&depth=10`);
  const failed = s1.cells.find(
    (c: Json) => c.machine_id === ARM && c.threads === 1 && c.status === "unsupported",
  );
  const button = streamButton(page, caseName(failed.case_id));
  const row = streamRows(page).filter({ hasText: caseName(failed.case_id) });
  await expect(row).toContainText("Unsupported");
  await button.click();
  const result = detail(page).locator(".measurement", { hasText: label(failed.implementation) });
  await expect(result).toContainText("Unsupported");
  await expect(result).not.toContainText("frames/s");
  await expect(detail(page).locator(".chart text.st")).toHaveText("Unsupported");
  await expect(detail(page).locator(".chart rect.fill")).toHaveCount(2);
  const ok = s1.cells.find(
    (c: Json) =>
      c.machine_id === ARM && c.threads === 1 && c.case_id === failed.case_id && c.status === "ok",
  );
  const measured = detail(page).locator(".measurement", { hasText: label(ok.implementation) });
  await expect(measured).toContainText(
    `${(ok.peak_rss_bytes_median / 2 ** 20).toFixed(1)} MiB (${ok.peak_rss_bytes_median} bytes)`,
  );
  await expect(detail(page)).not.toContainText("First-frame latency");
  await page.locator("#f-threads").getByLabel("4", { exact: true }).check();
  await expect(table(page)).toContainText("Incorrect output");
});

test("the comparison identifies absent, noisy and unmeasured cells", async ({ page }) => {
  await withData(page);
  const c = s1.cases[0];
  const matches = (x: Json) => x.machine_id === ARM && x.threads === 1 && x.case_id === c.id;
  await serveSummary(page, (s) => {
    s.cells = s.cells.filter((x: Json) => !(matches(x) && x.implementation === "fixture-c"));
    s.cells.find((x: Json) => matches(x) && x.implementation === "fixture-a").noisy = true;
    s.cells.find((x: Json) => matches(x) && x.implementation === "fixture-b").fps_median = null;
  });
  await page.goto(`${datasetUrl}&machine=${ARM}&depth=8&threads=1`);
  const cells = streamRows(page).filter({ hasText: c.name }).locator(":scope > td");
  await expect(cells.nth(0)).toContainText(/noisy/i);
  await expect(cells.nth(1)).toHaveText(/not measured/i);
  await expect(cells.nth(2)).toHaveText(/no result/i);
});

test("stream measurements preserve the published units and null values", async ({ page }) => {
  await withData(page);
  const c = s1.cells.find(
    (x: Json) => x.machine_id === X86 && x.threads === 1 && x.status === "ok",
  );
  const ns = 12_500_000;
  await serveSummary(page, (s) => {
    s.cells.find(
      (x: Json) =>
        x.machine_id === X86 &&
        x.case_id === c.case_id &&
        x.threads === 1 &&
        x.implementation === c.implementation,
    ).first_frame_latency_ns = ns;
  });
  await page.goto(`${datasetUrl}&machine=${X86}&threads=1&depth=8&stream=${c.case_id}`);
  const measurements = detail(page);
  const result = measurements.locator(".measurement", { hasText: label(c.implementation) });
  await expect(measurements).toContainText("First-frame latency");
  await expect(result).toContainText("12.5 ms (12500000 ns)");
  await expect(result).toContainText(`${c.fps_min}–${c.fps_max} frames/s`);
  await expect(result).toContainText(`${c.n_valid} of ${c.n_measured}`);
  await expect(result).toContainText(
    `${(c.wall_ns_median / 1e9).toFixed(3)} s (${c.wall_ns_median} ns)`,
  );
  expect(c.peak_rss_bytes_median).toBeNull();
  await expect(
    result.getByText("Peak memory", { exact: true }).locator("xpath=following-sibling::dd"),
  ).toHaveText("not measured");
  expect(c.cpu_ns_median).toBeNull();
  await expect(
    result.getByText("CPU time", { exact: true }).locator("xpath=following-sibling::dd"),
  ).toHaveText("not measured");
});

test("thread scaling shows each requested thread budget and the published factor", async ({
  page,
}) => {
  await withData(page);
  await page.goto(`${datasetUrl}&machine=${ARM}&depth=8&metric=scaling&scale=fixture-a`);
  const view = table(page);
  const cell = s1.cells.find(
    (c: Json) =>
      c.machine_id === ARM &&
      c.case_id === "example-1080p-8bit" &&
      c.threads === 4 &&
      c.implementation === "fixture-a",
  );
  await expect(view.locator("thead")).toContainText(/1.*thread/i);
  await expect(view.locator("thead")).toContainText(/4.*thread/i);
  const row = streamRows(page).filter({ hasText: caseName(cell.case_id) });
  await expect(row).toContainText(cell.fps_median.toFixed(1));
  await row.getByRole("button").click();
  const result = detail(page).locator(".measurement", {
    has: page.getByRole("heading", { name: "4 requested threads", exact: true }),
  });
  await expect(result).toContainText("Factor against 1 thread");
  await expect(result).toContainText(`${cell.scaling_vs_1t}×`);
});

test("unsupported data versions and kinds have their own state", async ({ page }) => {
  await withData(page);
  await serveSummary(page, (s) => (s.schema = "splotbench.summary/2"), DS2);
  await serveSummary(page, (s) => (s.workload.kind = "encode"), DS3);
  await page.goto(`/benchmarks/?dataset=${DS2}`);
  await expect(status(page)).toHaveAttribute("data-state", "unsupported");
  await expect(status(page)).toContainText("splotbench.summary/2");
  await expect(status(page)).toContainText(
    "This page does not support the data version of this dataset.",
  );
  await page.locator("#f-dataset").selectOption(DS3);
  await expect(status(page)).toContainText('the workload kind "encode"');
  await expect(status(page)).toContainText("This page does not support this kind of data.");
  await expect(status(page).getByRole("link", { name: "Dataset index" })).toHaveAttribute(
    "href",
    `${base}index.json`,
  );
  await expect(status(page)).not.toContainText("downloads");
  await page.locator("#f-dataset").selectOption(DS1);
  await expect(status(page)).toBeHidden();
  await expect(page.locator("#view-comparison")).toBeVisible();
});

test("an unsupported index version has its own state", async ({ page }) => {
  await withData(page);
  await serveIndex(page, (i) => (i.schema = "splotbench.index/2"));
  await page.goto("/benchmarks/");
  await expect(status(page)).toHaveAttribute("data-state", "unsupported");
  await expect(status(page)).toContainText("splotbench.index/2");
});

for (const [name, reply, message] of [
  ["HTTP 500", { status: 500, body: "Server error" }, "HTTP 500"],
  ["invalid JSON", { status: 200, body: "{ not json" }, "is not valid JSON"],
] as const) {
  test(`a failed index fetch (${name}) shows the error state and the method`, async ({ page }) => {
    await page.route(`${base}index.json`, (route) => route.fulfill({ ...reply, headers: cors }));
    await page.goto("/benchmarks/");
    await expect(status(page)).toHaveAttribute("data-state", "error");
    await expect(status(page)).toContainText("The results could not be loaded.");
    await expect(status(page)).toContainText(message);
    await expect(page.locator("#method h3")).toHaveCount(4);
  });
}

test("a missing file shows the error state", async ({ page }) => {
  await withData(page, "missing");
  await page.goto("/benchmarks/");
  await expect(status(page)).toHaveAttribute("data-state", "error");
  await expect(status(page)).toContainText("HTTP 404");
});

test("downloads resolve from the dataset metadata", async ({ page }) => {
  await withData(page);
  await serveSummary(page, (s) => (s.corpus.source = "file:///fixtures/corpus"));
  await page.goto(datasetUrl);
  const dir = `${base}datasets/${DS1}/`;
  const files = page.locator("#view-downloads");
  const expected: [string, string][] = [
    ...s1.machines.map((m: Json): [string, string] => [
      `Raw bundle: ${m.machine_id} (${m.role})`,
      `${dir}${m.bundle.path}`,
    ]),
    ["Summary as CSV", `${dir}${s1.downloads.csv}`],
    ["Campaign lock", `${dir}${s1.downloads.lock}`],
    ["Manifest", `${dir}${s1.downloads.manifest}`],
    ["Checksums (SHA-256)", `${dir}${s1.downloads.checksums}`],
    ["Reproduction instructions", s1.reproduce.instructions],
  ];
  for (const [name, href] of expected) {
    await expect(files.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
  }
  // A link that is not https is shown as text, not as a link.
  await expect(page.locator('#view-provenance a[href^="file:"]')).toHaveCount(0);
  await expect(page.locator("#settings-details")).toContainText("file:///fixtures/corpus");
});

test("provenance: labels, details and copy", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await withData(page);
  // The generator builds every decoder from source. An upstream release asset is an edit.
  await serveSummary(page, (s) => (impl("fixture-c", s).build_origin = "upstream-release-asset"));
  await page.goto(`${datasetUrl}&machine=${ARM}&threads=1&depth=8`);
  const a = label("fixture-a");
  const b = label("fixture-b");
  const checks = page.locator(".checks label");
  await expect(checks).toHaveText(s1.implementations.map((i: Json) => i.name));
  for (const [index, identity] of [a, b, label("fixture-c")].entries()) {
    await expect(checks.nth(index)).toHaveAttribute("title", identity);
    await expect(checks.nth(index).getByRole("checkbox")).toHaveAccessibleName(identity);
  }
  const buildA = s1.builds.find((x: Json) => x.implementation === "fixture-a");
  await expect(checks.first()).not.toContainText(buildA.version_output);

  await streamRows(page).first().getByRole("button").click();
  await detail(page).getByRole("link", { name: b, exact: true }).click();
  const details = page.locator("details.prov[open]", {
    has: page.locator("summary", { hasText: b }),
  });
  await expect(details).toBeVisible();
  await expect(details).toContainText(impl("fixture-b").commit);
  await expect(details).toContainText(
    "Built by the harness from the release source. Not an upstream binary.",
  );
  await expect(details.getByRole("link", { name: impl("fixture-b").release.url })).toBeVisible();
  const sha = s1.builds.find(
    (x: Json) => x.implementation === "fixture-b" && x.machine_id === ARM,
  ).binary_sha256;
  await expect(details).toContainText(sha);
  await details.getByRole("button", { name: `Copy the provenance of ${b}` }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain(`Commit: ${impl("fixture-b").commit}`);
  expect(copied).toContain(`Binary SHA-256: ${sha}`);
  expect(copied).toContain("Machine: Fixture ARM CPU");

  const c = page.locator("details.prov", {
    has: page.locator("summary", { hasText: label("fixture-c") }),
  });
  await c.locator("summary").click();
  await expect(c).toContainText("Official binary from the upstream release.");
  const dev = page.locator("details.prov", { has: page.locator("summary", { hasText: a }) });
  await dev.locator("summary").click();
  await expect(dev).toContainText("Development commit");
  await expect(dev).toContainText(buildA.version_output);
  await page.locator("#machine-details summary").click();
  await expect(page.locator("#machine-details")).toContainText("neon");
  await page.locator("#settings-details summary").click();
  await expect(page.locator("#settings-details")).toContainText("decode-discard");
});

test("history connects only datasets with the same series", async ({ page }) => {
  await withData(page);
  const loaded: string[] = [];
  page.on("request", (r) => r.url().includes("summary.json") && loaded.push(r.url()));
  await page.goto(`${datasetUrl}&machine=${X86}&threads=1&depth=8`);
  await expect(page.locator("#view-comparison")).toBeVisible();
  expect(loaded).toHaveLength(1);
  await page.locator("#bench-history summary").click();
  const rows = page.locator("#bench-history tbody tr");
  // DS3 measured the x86 machine with another fingerprint: another series.
  const x86 = indexJson()
    .datasets.filter((d: Json) =>
      d.series.some((x: Json) => x.machine_id === X86 && x.series_id === s1.machines[1].series_id),
    )
    .map((d: Json) => d.dataset_id);
  expect(x86).toEqual([DS1, DS2, DS4]);
  await expect(rows).toHaveCount(x86.length);
  for (const id of x86) await expect(rows.filter({ hasText: id })).toHaveCount(1);
  await expect(rows.filter({ hasText: DS3 })).toHaveCount(0);
  const s2 = summary(DS2);
  await expect(rows.filter({ hasText: DS2 })).toContainText(label("fixture-b", s2));
  expect(loaded.length).toBeGreaterThan(1);

  // The ARM machine kept its fingerprint, so DS3 is in its series.
  await page.locator("#f-machine").selectOption(ARM);
  await page.locator("#bench-history summary").click();
  await expect(rows.filter({ hasText: DS3 })).toHaveCount(1);
});

test("every generated dataset loads without console errors or CSP violations", async ({ page }) => {
  const problems = watchProblems(page);
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) =>
      console.error(`CSP: ${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  await withData(page);
  for (const id of [DS1, DS2, DS3, DS4]) {
    await page.goto(`/benchmarks/?dataset=${id}`);
    await expect(page.locator("#view-summary .tile").first()).toBeVisible();
    await expect(streamRows(page).first()).toBeVisible();
    await page.locator("#bench-history summary").click();
    await expect(page.locator("#bench-history tbody tr").first()).toBeVisible();
    await page.evaluate(() =>
      document.querySelectorAll("details.prov").forEach((d) => d.setAttribute("open", "")),
    );
  }
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(streamRows(page).first()).toBeVisible();
  expect(problems).toEqual([]);
});

test("the benchmarks page is usable without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/benchmarks/");
  await expect(page.locator("h1")).toHaveText("AV2 decoder benchmarks.");
  await expect(page.locator(".bench-state")).toHaveText("The interactive results need JavaScript.");
  await expect(page.getByRole("link", { name: "the dataset index" })).toHaveAttribute(
    "href",
    `${base}index.json`,
  );
  await expect(page.locator("#method h3")).toHaveCount(4);
  await expect(page.getByRole("link", { name: "Benchmark harness" })).toBeVisible();
  await context.close();
});

test("latest_complete must name a complete official dataset", async ({ page }) => {
  await withData(page);
  await serveIndex(page, (i) => (i.latest_complete = DS2)); // synthetic
  await page.goto("/benchmarks/");
  await expect(status(page)).toHaveAttribute("data-state", "error");
  await expect(status(page)).toContainText("does not name a complete official dataset");
});

test('origin "local" shows the "Not official data" banner', async ({ page }) => {
  await withData(page);
  await serveIndex(page, (i) => (i.datasets[0].origin = "local"));
  await serveSummary(page, (s) => (s.origin = "local"));
  await page.goto(datasetUrl);
  const banner = page.locator('[data-banner="origin"]');
  await expect(banner).toContainText("Not official data.");
  await expect(banner).toContainText('"local"');
  // The banner is above the filter panel.
  expect(
    await banner.evaluate(
      (b) => !!(b.compareDocumentPosition(document.querySelector(".filters")!) & 4),
    ),
  ).toBe(true);
});

test("a summary that differs from its index entry is invalid data", async ({ page }) => {
  await withData(page);
  await serveSummary(page, (s) => (s.origin = "local"));
  await page.goto(datasetUrl);
  await expect(status(page)).toHaveAttribute("data-state", "error");
  await expect(status(page)).toContainText("differs from the index entry");
});

const invalid: [string, (s: Json) => void, string][] = [
  [
    "a failed cell with a frame rate",
    (s) => (s.cells.find((c: Json) => c.status !== "ok").fps_median = 100),
    "and the metric fps_median",
  ],
  ["an unknown cell status", (s) => (s.cells[0].status = "fast"), 'the unknown value "fast"'],
  [
    "a release identity without a release",
    (s) => (impl("fixture-b", s).release = null),
    'release must be set exactly when the identity is "release"',
  ],
  [
    "a development identity with a release build origin",
    (s) => (impl("fixture-a", s).build_origin = "source-release"),
    "does not match the identity",
  ],
  [
    "a release identity built from development source",
    (s) => (impl("fixture-b", s).build_origin = "source-development"),
    "does not match the identity",
  ],
  ["a cell with an unknown build", (s) => (s.cells[0].build_id = "bld-0000000000000000"), "build"],
  [
    "a cell with an unknown case",
    (s) => (s.cells[0].case_id = "no-case"),
    'unknown case "no-case"',
  ],
  [
    "a cell with an unknown machine",
    (s) => (s.cells[0].machine_id = "no-machine"),
    'unknown machine "no-machine"',
  ],
  [
    "a cell with an unknown implementation",
    (s) => (s.cells[0].implementation = "no-decoder"),
    'unknown implementation "no-decoder"',
  ],
  [
    "a duplicate case id",
    (s) => (s.cases[1].id = s.cases[0].id),
    "summary.cases has the duplicate entry",
  ],
  [
    "a cell with a thread budget its machine does not list",
    (s) => (s.cells[0].threads = 3),
    "thread budget that its machine does not list",
  ],
  [
    "an exclusion that names an unknown implementation",
    (s) => (s.aggregates.find((a: Json) => a.excluded.length).excluded[0].implementation = "x"),
    'unknown implementation "x"',
  ],
  [
    "status counts without one status",
    (s) => delete s.coverage.status_counts.error,
    "summary.coverage.status_counts.error is not a number.",
  ],
  [
    "an oversized list",
    (s) => (s.machines[0].threads = Array.from({ length: 17 }, (_, i) => i + 1)),
    "has more than 16 entries",
  ],
];
for (const [name, change, message] of invalid) {
  test(`invalid data: ${name}`, async ({ page }) => {
    await withData(page);
    await serveSummary(page, change);
    await page.goto(datasetUrl);
    await expect(status(page)).toHaveAttribute("data-state", "error");
    await expect(status(page)).toContainText(message);
    await expect(page.locator("#view-comparison")).toHaveCount(0);
  });
}

test("a real CPU feature list loads; an absurd one is refused", async ({ page }) => {
  // A current x86-64 CPU reports well over 100 feature flags (the first published dataset has 138).
  const problems = watchProblems(page);
  await withData(page);
  await serveSummary(page, (s) => {
    s.machines[0].fingerprint.cpu.isa = Array.from({ length: 300 }, (_, i) => `flag${i}`);
  });
  await page.goto(datasetUrl);
  await expect(page.locator("#view-comparison")).toBeVisible();
  await expect(status(page)).not.toContainText("could not be loaded");
  expect(problems).toEqual([]);

  await serveSummary(page, (s) => {
    s.machines[0].fingerprint.cpu.isa = Array.from({ length: 2000 }, (_, i) => `flag${i}`);
  });
  await page.goto(datasetUrl);
  await expect(status(page)).toContainText("fingerprint.cpu.isa has more than 1024 entries.");
});

test("oversized index list and oversized file are refused", async ({ page }) => {
  await withData(page);
  await serveIndex(page, (i) => {
    i.datasets = Array.from({ length: 1001 }, (_, n) => ({
      ...i.datasets[0],
      dataset_id: `ds-${String(n).padStart(16, "0")}`,
    }));
  });
  await page.goto("/benchmarks/");
  await expect(status(page)).toContainText("index.datasets has more than 1000 entries.");

  await withData(page);
  await serve(page, `datasets/${DS1}/summary.json`, `{${" ".repeat(5_000_001)}}`);
  await page.goto(datasetUrl);
  await expect(status(page)).toContainText("is larger than 5 MB.");
});

test("a release URL that is not https is shown as text", async ({ page }) => {
  await withData(page);
  await serveSummary(page, (s) => (impl("fixture-b", s).release.url = "http://example.com/v1"));
  await page.goto(`${datasetUrl}&machine=${ARM}`);
  const b = page.locator("details.prov", {
    has: page.locator("summary", { hasText: label("fixture-b") }),
  });
  await b.locator("summary").click();
  await expect(b).toContainText("http://example.com/v1");
  await expect(b.locator('a[href^="http:"]')).toHaveCount(0);
});

test("stream details show the input identity", async ({ page }) => {
  await withData(page);
  await page.goto(`${datasetUrl}&depth=8&q=720`);
  const d = page.locator("#streams-details");
  await d.locator("summary").click();
  const c = s1.cases.find((x: Json) => x.id === "example-720p-8bit");
  await expect(d).toContainText(c.input_sha256);
  await expect(d).toContainText(`${c.frames} frames`);
  await expect(d.getByRole("link", { name: c.url })).toHaveAttribute("href", c.url);
});

for (const width of [320, 390, 1440]) {
  test(`changing metrics keeps the control in place at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await withData(page);
    await page.goto(`${datasetUrl}&machine=${ARM}&depth=8`);
    const scope = page.locator("#f-metric");
    await page.locator("#summary-streams summary").click();
    await expect(page.locator("#summary-streams table")).toBeVisible();
    await page.locator("#bench-history summary").click();
    const historyCase = page.locator("#f-history-case");
    await historyCase.selectOption({ index: 1 });
    const selected = await historyCase.inputValue();
    await scope.evaluate((el) =>
      scrollBy({ top: el.getBoundingClientRect().top - 190, behavior: "instant" }),
    );
    const top = () => scope.evaluate((el) => el.getBoundingClientRect().top);
    const start = await top();
    await metric(page, "speedup").click();
    await expect(metric(page, "speedup")).toBeFocused();
    expect(Math.abs((await top()) - start)).toBeLessThan(2);
    for (const next of ["scaling", "throughput"]) {
      await page.keyboard.press("ArrowRight");
      await expect(metric(page, next)).toBeChecked();
      await expect(metric(page, next)).toBeFocused();
      expect(Math.abs((await top()) - start)).toBeLessThan(2);
    }
    await expect(page.locator("#summary-streams")).toHaveAttribute("open", "");
    await expect(historyCase).toHaveValue(selected);
    await page.locator("#f-machine").selectOption(X86);
    await expect(historyCase).toHaveValue(selected);
  });
}

test("legacy fragment selects the linked metric unless an explicit metric takes priority", async ({
  page,
}) => {
  await withData(page);
  for (const [query, expected] of [
    ["open=throughput,speedup", "speedup"],
    ["metric=throughput&open=speedup", "throughput"],
  ]) {
    await page.goto(`${datasetUrl}&${query}#view-speedup`);
    await expect(metric(page, expected)).toBeChecked();
    await expect(page).toHaveURL(/#view-comparison$/);
  }
});

test("comparison identifies decoder builds with the same name", async ({ page }) => {
  await withData(page);
  const a = impl("fixture-a");
  const b = { ...impl("fixture-b"), name: a.name };
  await serveSummary(page, (s) => {
    impl("fixture-b", s).name = a.name;
  });
  await page.goto(`${datasetUrl}&metric=speedup&baseline=fixture-a`);
  const displayed = `${b.name} ${b.release.version} (${b.commit.slice(0, 12)}) / ${label("fixture-a")} · ×`;
  await expect(table(page).getByRole("columnheader", { name: displayed })).toBeVisible();
  await expect(page.locator('#f-sort option[value="fixture-b"]')).toHaveText(displayed);
});

test("the filters work with the keyboard", async ({ page }) => {
  await withData(page);
  await page.goto(`${datasetUrl}&machine=${ARM}&depth=8`);
  const rows = streamRows(page);
  await expect(rows).toHaveCount(2);
  await page.locator("#f-q").focus();
  await page.keyboard.type("720");
  await expect(rows).toHaveCount(1);
  await expect(page.locator("#f-q")).toBeFocused();
  const box = page.getByRole("checkbox", { name: label("fixture-c") });
  await box.focus();
  await page.keyboard.press("Space");
  await expect(box).not.toBeChecked();
  await expect(rows).toHaveCount(1);
  const button = rows.first().getByRole("button");
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(button).toBeFocused();
  await expect(detail(page)).toBeVisible();
  await page.keyboard.press("Space");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(detail(page)).toHaveCount(0);
  await page.locator("#machine-details summary").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#machine-details")).toHaveAttribute("open", "");
  await metric(page, "throughput").focus();
  await page.keyboard.press("ArrowRight");
  await expect(metric(page, "speedup")).toBeChecked();
  await expect(metric(page, "speedup")).toBeFocused();
  const region = page.getByRole("region", { name: "Speedup comparison" });
  await region.focus();
  await expect(region).toBeFocused();
  // Bit depth is a radio group: an arrow key changes it and the focus stays in the group.
  const depth = page.locator("#f-depth input:checked");
  await depth.focus();
  await page.keyboard.press("ArrowRight");
  await expect(depth).toHaveValue("10");
  await expect(depth).toBeFocused();
  await expect(page).toHaveURL(/depth=10/);
});

test("mobile rows keep stream and result labels visible at 390 pixels", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await withData(page);
  await page.goto(`${datasetUrl}&machine=${ARM}&depth=8&threads=1`);
  const row = streamRows(page).first();
  const stream = row.getByRole("button");
  const button = await stream.boundingBox();
  expect(button!.height).toBeGreaterThanOrEqual(44);
  const visibleCells = await row.locator(":scope > td").evaluateAll((cells) =>
    cells.map((cell) => {
      const box = cell.getBoundingClientRect();
      return {
        label: cell.getAttribute("data-label"),
        renderedLabel: getComputedStyle(cell, "::before").content,
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
      };
    }),
  );
  expect(visibleCells.length).toBeGreaterThan(1);
  for (const [i, cell] of visibleCells.entries()) {
    const decoder = s1.implementations[i].name;
    expect(cell.label).toBe(`${decoder} · frames/s`);
    expect(cell.renderedLabel).toContain(cell.label);
    expect(cell.left).toBeGreaterThanOrEqual(0);
    expect(cell.right).toBeLessThanOrEqual(390);
    if (i > 0) expect(cell.top).toBeGreaterThanOrEqual(visibleCells[i - 1].bottom - 1);
  }
  await stream.click();
  await expect(detail(page)).toBeVisible();
  await expect(detail(page).getByRole("heading", { level: 4 })).toHaveText(
    await stream.innerText(),
  );
});

for (const loaded of [false, true]) {
  const name = loaded ? "loaded" : "production";
  const open = async (page: Page) => {
    await withData(page, loaded ? "main" : "empty");
    await page.goto(loaded ? `${datasetUrl}&machine=${X86}` : "/benchmarks/");
    if (!loaded) {
      await expect(status(page)).toHaveAttribute("data-state", "empty");
      return;
    }
    await expect(streamRows(page).first()).toBeVisible();
    await streamRows(page).first().getByRole("button").click();
    for (const s of await page.locator("details.prov summary").all()) await s.click();
    await expect(page.locator("#bench-history tbody tr").first()).toBeVisible();
  };
  for (const width of [320, 390, 768, 1440]) {
    test(`benchmarks ${name}: no horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
    });
  }
  for (const width of [390, 1440]) {
    test(`benchmarks ${name}: axe finds no violations at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
        .analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    });
  }
}

// Fields that splotlabs/benchmarks allows as null: schemas/summary.schema.json and the
// definitions it uses in schemas/common.schema.json. "*" is every element of a list. The
// release object itself is nullable too, but only together with a development identity, so it
// is covered by the identity tests.
const nullable = [
  "machines.*.measured_utc.first",
  "machines.*.measured_utc.last",
  "machines.*.fingerprint.os.version",
  "machines.*.fingerprint.os.kernel",
  "machines.*.fingerprint.cpu.model",
  "machines.*.fingerprint.cpu.physical_cores",
  "machines.*.fingerprint.cpu.logical_cores",
  "machines.*.fingerprint.cpu.performance_cores",
  "machines.*.fingerprint.cpu.efficiency_cores",
  "machines.*.fingerprint.memory_bytes",
  "machines.*.fingerprint.python",
  "machines.*.fingerprint.power",
  "machines.*.fingerprint.affinity",
  "implementations.*.release.url",
  "builds.*.version_output",
  "cases.*.film_grain",
  "cells.*.build_id",
  "cells.*.frames",
  "cells.*.wall_ns_median",
  "cells.*.fps_median",
  "cells.*.fps_min",
  "cells.*.fps_max",
  "cells.*.fps_mad",
  "cells.*.cpu_ns_median",
  "cells.*.peak_rss_bytes_median",
  "cells.*.first_frame_latency_ns",
  "cells.*.scaling_vs_1t",
  "aggregates.*.geomean_ratio",
  "aggregation.harness.commit",
];
// The same for schemas/index.schema.json, which the page reads but does not show.
const nullableIndex = ["datasets.*.measured_utc.first", "datasets.*.measured_utc.last"];

function setNull(node: Json, path: string[]) {
  const [key, ...rest] = path;
  if (node === null || typeof node !== "object") return;
  if (key === "*") return node.forEach((x: Json) => setNull(x, rest));
  if (!rest.length) node[key] = null;
  else setNull(node[key], rest);
}

for (const id of [DS1, DS2, DS3, DS4]) {
  test(`every schema-nullable field may be null: ${id}`, async ({ page }) => {
    const problems = watchProblems(page);
    await withData(page);
    let body = "";
    await page.route(`${base}datasets/${id}/summary.json`, (route) =>
      route.fulfill({ body, contentType: "text/plain; charset=utf-8", headers: cors }),
    );
    const index = indexJson();
    for (const path of nullableIndex) setNull(index, path.split("."));
    await serve(page, "index.json", JSON.stringify(index));
    for (const path of nullable) {
      const s = summary(id);
      setNull(s, path.split("."));
      body = JSON.stringify(s);
      await page.goto(`/benchmarks/?dataset=${id}`);
      await expect(page.locator("#view-comparison"), path).toBeVisible();
      // Provenance details only: the history would start requests that the next page load cancels.
      await page.evaluate(() =>
        document
          .querySelectorAll("details.prov:not(#bench-history)")
          .forEach((d) => d.setAttribute("open", "")),
      );
      const text = await page.locator("#bench-app").innerText();
      expect(text, path).not.toMatch(/\b(null|undefined|NaN)\b/);
    }
    // Fast navigation cancels requests for the page's own assets (for example the favicon).
    // A failed request to the data origin still counts.
    expect(problems.filter((p) => !p.startsWith(`failed: ${origin}/`))).toEqual([]);
  });
}

test("null facts are shown as not known or not recorded", async ({ page }) => {
  await withData(page);
  await serveSummary(page, (s) => {
    for (const m of s.machines) {
      m.fingerprint.cpu.model = null;
      m.fingerprint.os.version = null;
      m.measured_utc = { first: null, last: null };
    }
    impl("fixture-b", s).release.url = null;
    s.aggregation.harness.commit = null;
  });
  await page.goto(`${datasetUrl}&machine=${ARM}`);
  await expect(page.locator("#f-machine option").first()).toHaveText(
    `CPU model not known · FixtureOS (version not known) · aarch64 (${ARM})`,
  );
  await page.evaluate(() =>
    document.querySelectorAll("details.prov").forEach((d) => d.setAttribute("open", "")),
  );
  const row = (box: string, key: string) =>
    page.locator(`${box} .kv div`, {
      has: page.locator("dt", { hasText: new RegExp(`^${key}$`) }),
    });
  await expect(row("#machine-details", "CPU").locator("dd")).toHaveText("not recorded");
  await expect(row("#machine-details", "Measured \\(UTC\\)").locator("dd")).toHaveText(
    "not measured",
  );
  await expect(row("#settings-details", "Harness commit").locator("dd")).toHaveText("not recorded");
  const b = page.locator("details.prov", {
    has: page.locator("summary", { hasText: label("fixture-b") }),
  });
  await expect(row(`#${await b.getAttribute("id")}`, "Release page").locator("dd")).toHaveText(
    "not recorded",
  );
});

test("other enum values of the schema are shown", async ({ page }) => {
  const problems = watchProblems(page);
  await withData(page);
  await serveSummary(page, (s) => {
    s.machines[0].run_state = "in-progress";
    s.machines[0].class = "verified";
    s.builds[0].class = "development";
    s.cases[0].chroma = "4:0:0";
    s.cases[0].bit_depth = 12;
  });
  await page.goto(`${datasetUrl}&machine=${ARM}`);
  await expect(page.locator('[data-banner="partial"]')).toContainText(`${ARM}: run in-progress.`);
  await expect(page.locator("#f-depth label")).toHaveText(["8-bit", "10-bit", "12-bit"]);
  await page.locator("#f-depth").getByLabel("12-bit").check();
  await streamRows(page).first().getByRole("button").click();
  await expect(detail(page)).toContainText("4:0:0");
  expect(problems).toEqual([]);
});

const unsupported: [string, (s: Json) => void, string][] = [
  ["another methodology", (s) => (s.methodology.id = "decode-cli-wall/2"), "decode-cli-wall/2"],
  ["another output policy", (s) => (s.methodology.output_policy = "raw"), "output_policy"],
  ["another aggregation", (s) => (s.aggregation.version = "summary/2"), "summary/2"],
  ["another metric unit", (s) => (s.metrics.peak_rss.unit = "KiB"), "peak_rss is not bytes"],
];
for (const [name, change, message] of unsupported) {
  test(`unsupported data: ${name}`, async ({ page }) => {
    await withData(page);
    await serveSummary(page, change);
    await page.goto(datasetUrl);
    await expect(status(page)).toHaveAttribute("data-state", "unsupported");
    await expect(status(page)).toContainText(message);
  });
}

test("an index entry with another workload is not loaded", async ({ page }) => {
  await withData(page);
  await serveIndex(page, (i) => (i.datasets[1].workload = "encode"));
  const loaded: string[] = [];
  page.on("request", (r) => r.url().includes(`${DS2}/summary.json`) && loaded.push(r.url()));
  await page.goto(`/benchmarks/?dataset=${DS2}`);
  await expect(status(page)).toHaveAttribute("data-state", "unsupported");
  await expect(status(page)).toContainText('the workload "encode"');
  await expect(status(page)).toContainText("This page does not support this kind of data.");
  expect(loaded).toEqual([]);
});

test("relative paths follow the schema and stay inside the dataset", async ({ page }) => {
  await withData(page);
  await serveSummary(page, (s) => (s.machines[0].bundle.path = "bundles/run+1.tar.gz"));
  await page.goto(datasetUrl);
  await expect(
    page.locator("#view-downloads").getByRole("link", { name: `Raw bundle: ${ARM} (arm64)` }),
  ).toHaveAttribute("href", `${base}datasets/${DS1}/bundles/run+1.tar.gz`);
  for (const path of ["%2e%2e/%2e%2e/x", "https://example.com/x", "/x", "a/../../x"]) {
    await serveSummary(page, (s) => (s.machines[0].bundle.path = path));
    await page.goto(datasetUrl);
    await expect(status(page), path).toHaveAttribute("data-state", "error");
  }
});

test("stream details show film grain", async ({ page }) => {
  await withData(page);
  await page.goto(`${datasetUrl}&depth=8&q=720`);
  const c = s1.cases.find((x: Json) => x.id === "example-720p-8bit");
  const expected = c.film_grain === null ? "not known" : c.film_grain ? "yes" : "no";
  await page.locator("#streams-details summary").click();
  await expect(
    page.locator("#streams-details .kv div", { hasText: `${c.name}: film grain` }).locator("dd"),
  ).toHaveText(expected);
});

test("each decoder and thread budget has a named column", async ({ page }) => {
  await withData(page);
  await serveSummary(page, (s) => {
    // Four copies of fixture-a: seven decoders in all.
    const builds = s.builds.filter((b: Json) => b.implementation === "fixture-a");
    const cells = s.cells.filter((x: Json) => x.implementation === "fixture-a");
    for (const x of ["d", "e", "f", "g"]) {
      const id = (b: string) => `${b.slice(0, -4)}${x.repeat(4).replace(/[^a-f]/g, "0")}`;
      const decoder = `fixture-${x}`;
      s.implementations.push({ ...impl("fixture-a", s), id: decoder, name: `Fixture ${x}` });
      for (const b of builds)
        s.builds.push({ ...b, implementation: decoder, build_id: id(b.build_id) });
      for (const c of cells)
        s.cells.push({ ...c, implementation: decoder, build_id: id(c.build_id) });
    }
  });
  await page.goto(`${datasetUrl}&machine=${ARM}&depth=8`);
  for (const name of [
    ...s1.implementations.map((i: Json) => i.name),
    "Fixture d",
    "Fixture e",
    "Fixture f",
    "Fixture g",
  ]) {
    await expect(table(page).locator("thead")).toContainText(name);
  }
  await streamRows(page).first().getByRole("button").click();
  await expect(detail(page).locator(".chart g.row.s0.alt").first()).toBeVisible();
  await expect(detail(page).locator(".chart text.lbl", { hasText: "Fixture d" })).toBeVisible();
  await metric(page, "scaling").check();
  await expect(table(page).locator("thead")).toContainText(/1.*thread/i);
  await expect(table(page).locator("thead")).toContainText(/4.*thread/i);
  await expect(detail(page)).toBeVisible();
  await expect(detail(page).locator(".chart g.row.sn")).toHaveCount(2);
  await expect(
    detail(page).locator(".chart g.row.s0, .chart g.row.s1, .chart g.row.s2"),
  ).toHaveCount(0);
});

test("the history header names the decoders", async ({ page }) => {
  await withData(page);
  await page.goto(`${datasetUrl}&machine=${X86}`);
  await page.locator("#bench-history summary").click();
  await expect(page.locator("#bench-history thead th")).toHaveText([
    "Dataset",
    ...["fixture-a", "fixture-b", "fixture-c"].map((x) => impl(x).name),
  ]);
});
