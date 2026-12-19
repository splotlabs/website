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

// The generated datasets, in publication order. DS1 to DS3 are complete and have both machines.
// DS4 is partial and has the x86 machine only.
const ALL = indexJson().datasets.map((d: Json) => d.dataset_id) as string[];
const [DS1, DS2, DS3, DS4] = ALL;
const ARM = "fixture-arm-01";
const X86 = "fixture-x86-01";
const s1 = summary(DS1);
const impl = (id: string, s = s1) => s.implementations.find((i: Json) => i.id === id);
const label = (id: string, s = s1) => {
  const i = impl(id, s);
  const short = i.commit.slice(0, 12);
  return i.release
    ? `${i.name} ${i.release.version} (${short})`
    : `${i.name} ${short} (development)`;
};
const caseName = (id: string, s = s1) => s.cases.find((c: Json) => c.id === id).name;
const two = (v: number) => `${v.toFixed(2)}×`;
// The fixtures have no decoder with the id of the lead decoder, so the first decoder leads.
const [lead, ...rivals] = s1.implementations as Json[];
// The summary and the stream table use the largest thread count of the machine.
const THREADS = Math.max(...s1.machines.find((m: Json) => m.machine_id === ARM).threads);
const agg = (rival: string, depth: number, threads = THREADS) =>
  s1.aggregates.find(
    (a: Json) =>
      a.machine_id === ARM &&
      a.threads === threads &&
      a.bit_depth === depth &&
      a.implementation === lead.id &&
      a.baseline === rival,
  );

const status = (page: Page) => page.locator("#bench-status");
const claim = (page: Page) => page.locator("#bench-claim");
const tiles = (page: Page) => page.locator(".tile");
const streams = (page: Page) => page.locator("#streams");
const streamRow = (page: Page, name: string) =>
  streams(page).locator("tbody tr", { hasText: name });
const choice = (page: Page, name: string, value: string | number) =>
  page.locator(`input[name="${name}"][value="${value}"]`);
const rawData = (page: Page) => page.locator("#bench-facts").getByRole("link").last();
const treeOf = (id: string) => `${benchmarks.dataTree}datasets/${id}/`;

test.beforeEach(async ({ page }) => {
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort(),
  );
});

/** Answers one data file with the given body. Register it after withData. */
async function serve(page: Page, rel: string, body: string) {
  await page.route(`${base}${rel}`, (route) =>
    route.fulfill({ body, contentType: "text/plain; charset=utf-8", headers: cors }),
  );
}
/** Serves a changed copy of the generated index that lists the given datasets. */
async function serveIndex(page: Page, change: (i: Json) => void = () => {}, ids = [DS1]) {
  const index = indexJson();
  index.datasets = index.datasets.filter((d: Json) => ids.includes(d.dataset_id));
  change(index);
  await serve(page, "index.json", JSON.stringify(index));
}
/**
 * Answers the data origin from tests/fixtures/<scenario>/. The page shows the newest dataset of
 * each machine, so the index of the main scenario lists DS1 only until a test serves another.
 */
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
  if (scenario === "main") await serveIndex(page);
}
/** Serves a changed copy of a generated summary. */
async function serveSummary(page: Page, change: (s: Json) => void, id = DS1) {
  const s = summary(id);
  change(s);
  await serve(page, `datasets/${id}/summary.json`, JSON.stringify(s));
}

function watchProblems(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("requestfailed", (r) => problems.push(`failed: ${r.url()}`));
  return problems;
}

const statusLabels: Record<string, string> = {
  ok: "OK",
  incorrect: "Incorrect output",
  unsupported: "Unsupported",
  timeout: "Timeout",
  error: "Error",
  interrupted: "Interrupted",
  "not-run": "Not run",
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

test("each machine shows its newest complete dataset", async ({ page }) => {
  const problems = watchProblems(page);
  const loaded: string[] = [];
  page.on("request", (r) => r.url().endsWith("summary.json") && loaded.push(r.url()));
  await withData(page);
  await serveIndex(page, () => {}, ALL);
  await page.goto("/benchmarks/");
  // DS4 is newer, but it is partial. DS3 is the newest complete dataset of both machines.
  const s3 = summary(DS3);
  await expect(page.locator("#f-machine label")).toHaveText(
    s3.machines.map((m: Json) => m.fingerprint.cpu.model),
  );
  await expect(choice(page, "machine", ARM)).toBeChecked();
  await expect(rawData(page)).toHaveAttribute("href", treeOf(DS3));
  await expect(page.locator('[data-banner="partial"]')).toHaveCount(0);
  await expect(page.locator('[data-banner="origin"]')).toContainText("Synthetic test data.");
  await choice(page, "machine", X86).check();
  await expect(rawData(page)).toHaveAttribute("href", treeOf(DS3));
  expect(loaded).toEqual([`${base}datasets/${DS3}/summary.json`]);
  expect(new URL(page.url()).pathname).toBe("/benchmarks/");
  expect(problems).toEqual([]);
});

test("without a complete dataset, each machine shows its newest dataset", async ({ page }) => {
  await withData(page);
  await serveIndex(page, (i) => i.datasets.forEach((d: Json) => (d.complete = false)), ALL);
  await page.goto("/benchmarks/");
  // DS4 is the newest dataset and has the x86 machine only, so that machine is first.
  await expect(choice(page, "machine", X86)).toBeChecked();
  await expect(rawData(page)).toHaveAttribute("href", treeOf(DS4));
  await expect(page.locator('[data-banner="partial"]')).toBeVisible();
  // The ARM machine has DS3. Its summary says "complete", the changed index does not, so that
  // machine has an error. The other machine stays available.
  await choice(page, "machine", ARM).check();
  await expect(status(page)).toHaveAttribute("data-state", "error");
  await expect(status(page)).toContainText("differs from the index entry");
  await expect(claim(page)).toHaveCount(0);
  await choice(page, "machine", X86).check();
  await expect(status(page)).toBeHidden();
  await expect(claim(page)).toBeVisible();
});

test("official datasets come before datasets of other origins", async ({ page }) => {
  await withData(page);
  await serveIndex(
    page,
    (i) => {
      i.datasets[0].origin = "official";
      i.latest_complete = DS1;
    },
    ALL,
  );
  await serveSummary(page, (s) => (s.origin = "official"));
  await page.goto("/benchmarks/");
  await expect(rawData(page)).toHaveAttribute("href", treeOf(DS1));
  await expect(rawData(page)).toHaveText(s1.name);
  await expect(page.locator('[data-banner="origin"]')).toHaveCount(0);
});

test("a partial dataset names the missing role and the status counts", async ({ page }) => {
  const problems = watchProblems(page);
  await withData(page);
  await serveIndex(page, () => {}, [DS4]);
  await page.goto("/benchmarks/");
  const banner = page.locator('[data-banner="partial"]');
  const cov = summary(DS4).coverage;
  const missing = cov.roles_expected.filter((r: string) => !cov.roles_present.includes(r));
  await expect(banner).toContainText(
    `No results exist for the expected machine roles ${missing.join(", ")}`,
  );
  await expect(banner).toContainText(`Of ${cov.cells_expected} expected results:`);
  for (const [st, n] of Object.entries(cov.status_counts)) {
    if (n) await expect(banner).toContainText(`${n} ${statusLabels[st].toLowerCase()}`);
  }
  await expect(banner).toContainText(`${X86}: run interrupted.`);
  // One machine: the page shows no machine choice.
  await expect(page.locator("#f-machine")).toHaveCount(0);
  await expect(claim(page)).toHaveText(
    `${lead.name} against ${new Intl.ListFormat("en").format(rivals.map((r) => r.name))}.`,
  );
  await expect(tiles(page).first().locator(".st")).toHaveText(
    `No stream has a ratio against ${rivals[0].name}, so there is no average.`,
  );
  await expect(streams(page).locator("td", { hasText: "Interrupted" })).toHaveCount(
    2 * s1.implementations.length,
  );
  expect(problems).toEqual([]);
});

test("machine and bit depth: the choices, the URL and a fresh load", async ({ page }) => {
  const problems = watchProblems(page);
  await withData(page);
  await page.goto("/benchmarks/");
  const scope = page.locator("#bench-scope");
  const cpu = (id: string) =>
    s1.machines.find((m: Json) => m.machine_id === id).fingerprint.cpu.model;
  await expect(scope).toHaveText(`Average decode speed on ${cpu(ARM)} with ${THREADS} threads.`);
  await expect(choice(page, "depth", 8)).toBeChecked();
  expect(page.url()).not.toContain("?");

  await page.locator("#f-machine").getByText(cpu(X86)).click();
  await expect(scope).toContainText(cpu(X86));
  await expect(page).toHaveURL(new RegExp(`machine=${X86}&depth=8$`));
  await streams(page).locator("summary").click();
  await page.locator("#f-depth").getByText("10-bit").click();
  await expect(page).toHaveURL(/depth=10$/);
  // The open table stays open, and it shows the streams of the selected bit depth.
  await expect(streams(page)).toHaveAttribute("open", "");
  await expect(streams(page).locator("summary")).toHaveText("All 10-bit streams (2)");
  await expect(streams(page).locator("tbody th")).toHaveText([
    caseName("example-720p-10bit"),
    caseName("example-1080p-10bit"),
  ]);

  await page.reload();
  await expect(choice(page, "machine", X86)).toBeChecked();
  await expect(choice(page, "depth", 10)).toBeChecked();
  await page.goto("/benchmarks/?machine=no-machine&depth=99&dataset=old&metric=speedup");
  await expect(choice(page, "machine", ARM)).toBeChecked();
  await expect(choice(page, "depth", 8)).toBeChecked();
  expect(problems).toEqual([]);
});

test("the summary uses the published aggregates and identifies excluded streams", async ({
  page,
}) => {
  const problems = watchProblems(page);
  await withData(page);
  await page.goto(`/benchmarks/?machine=${ARM}&depth=10`);
  await expect(tiles(page)).toHaveCount(rivals.length);
  for (const [n, rival] of rivals.entries()) {
    const a = agg(rival.id, 10);
    const tile = tiles(page).nth(n);
    await expect(tile).toHaveAttribute("aria-label", `${lead.name} against ${rival.name}`);
    await expect(tile.locator(".big")).toHaveText(two(a.geomean_ratio));
    await expect(tile.locator(".claim")).toHaveText(`the speed of ${rival.name}`);
    await expect(tile).toContainText(
      `Average of ${a.n_matched} of ${a.n_expected} 10-bit streams.`,
    );
    // One bar for each stream that has a ratio in the dataset.
    const ratios = s1.speedups.filter(
      (r: Json) =>
        r.machine_id === ARM &&
        r.threads === THREADS &&
        r.implementation === lead.id &&
        r.baseline === rival.id &&
        r.case_id.endsWith("10bit"),
    );
    expect(ratios.length).toBe(a.n_matched);
    await expect(tile.locator(".chart rect.fill")).toHaveCount(ratios.length);
  }

  // Every thread count of the machine, with the one of the summary marked.
  const matrix = page.getByRole("region", { name: "Thread counts" });
  const threads = s1.machines.find((m: Json) => m.machine_id === ARM).threads as number[];
  await expect(matrix.locator("thead th")).toHaveText(["Threads", ...threads.map(String)]);
  await expect(matrix.locator("tbody th")).toHaveText(rivals.map((r) => r.name));
  await expect(matrix.locator("tbody td")).toHaveCount(rivals.length * threads.length);
  await expect(matrix.locator("td.now")).toHaveText(
    rivals.map((r) => {
      const a = agg(r.id, 10);
      const part = a.n_matched === a.n_expected ? "" : `${a.n_matched} of ${a.n_expected} streams`;
      return `${two(a.geomean_ratio)}${part}`;
    }),
  );
  const one = agg(rivals[1].id, 10, 1);
  await expect(matrix.locator("tbody tr").nth(1).locator("td").first()).toHaveText(
    `${two(one.geomean_ratio)}${one.n_matched} of ${one.n_expected} streams`,
  );

  const excluded = rivals.find((r) => agg(r.id, 10).excluded.length)!;
  const gone = agg(excluded.id, 10).excluded[0];
  await tiles(page).nth(rivals.indexOf(excluded)).getByRole("link").click();
  await expect(streams(page)).toHaveAttribute("open", "");
  const cells = streamRow(page, caseName(gone.case_id)).locator("td");
  const column = s1.implementations.findIndex((i: Json) => i.id === gone.implementation);
  await expect(cells.nth(column)).toHaveText(statusLabels[gone.status]);
  expect(problems).toEqual([]);
});

test("the headline says faster only when each printed ratio is above 1", async ({ page }) => {
  await withData(page);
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

  await setRatios([1.5, 1.006]);
  await page.goto("/benchmarks/");
  await expect(claim(page)).toHaveText(`${lead.name} is faster than ${names}.`);

  // A stream without a ratio: the mean does not cover the suite, so the headline makes no claim.
  await setRatios([1.5, 1.006], true);
  await page.goto("/benchmarks/");
  await expect(claim(page)).toHaveText(`${lead.name} against ${names}.`);

  // 1.004 prints as 1.00×: that is not faster. Neither is a missing geometric mean.
  for (const values of [
    [1.5, 1.004],
    [1.5, 0.9],
    [1.5, null],
  ]) {
    await setRatios(values);
    await page.goto("/benchmarks/");
    await expect(claim(page)).toHaveText(`${lead.name} against ${names}.`);
  }
  await expect(page.locator(".tile .st")).toHaveText(
    `No stream has a ratio against ${rivals[1].name}, so there is no average.`,
  );
});

test("the decoder with the lead id leads the summary", async ({ page }) => {
  await withData(page);
  // Rename the second decoder of the fixture to the id that the page leads with.
  const renamed = JSON.parse(
    JSON.stringify(summary(DS1)).replaceAll('"fixture-b"', JSON.stringify(benchmarks.lead)),
  );
  await serve(page, `datasets/${DS1}/summary.json`, JSON.stringify(renamed));
  await page.goto("/benchmarks/");
  const names = (s1.implementations as Json[]).map((i) => i.name);
  await expect(tiles(page).nth(0)).toHaveAttribute("aria-label", `${names[1]} against ${names[0]}`);
  await expect(tiles(page).nth(1)).toHaveAttribute("aria-label", `${names[1]} against ${names[2]}`);
  await expect(streams(page).locator("thead th")).toHaveText([
    "Stream",
    names[1],
    names[0],
    names[2],
  ]);
});

test("the stream table shows frames/s, the published ratio and each failure", async ({ page }) => {
  await withData(page);
  await page.goto(`/benchmarks/?machine=${ARM}&depth=8`);
  await expect(streams(page).locator("summary")).toHaveText("All 8-bit streams (2)");
  await expect(streams(page)).toContainText(`Frames per second with ${THREADS} threads.`);
  const cell = (caseId: string, id: string) =>
    s1.cells.find(
      (c: Json) =>
        c.machine_id === ARM &&
        c.threads === THREADS &&
        c.case_id === caseId &&
        c.implementation === id,
    );
  const ratio = (caseId: string, rival: string) =>
    s1.speedups.find(
      (r: Json) =>
        r.machine_id === ARM &&
        r.threads === THREADS &&
        r.case_id === caseId &&
        r.implementation === lead.id &&
        r.baseline === rival,
    ).ratio;
  const ok = streamRow(page, caseName("example-1080p-8bit")).locator("td");
  await expect(ok.nth(0)).toHaveText(cell("example-1080p-8bit", lead.id).fps_median.toFixed(1));
  for (const [n, r] of rivals.entries()) {
    await expect(ok.nth(n + 1)).toHaveText(
      `${cell("example-1080p-8bit", r.id).fps_median.toFixed(1)}${lead.name} ${two(ratio("example-1080p-8bit", r.id))}`,
    );
  }
  // A failed run shows its status, never a number. A stream without a ratio shows no ratio.
  const failed = s1.cells.find(
    (c: Json) => c.machine_id === ARM && c.threads === THREADS && c.status === "timeout",
  );
  const bad = streamRow(page, caseName(failed.case_id)).locator("td");
  await expect(bad.nth(0)).toHaveText("Timeout");
  await expect(bad.nth(1)).toHaveText(cell(failed.case_id, rivals[0].id).fps_median.toFixed(1));
});

test("the page never calculates a ratio that the dataset does not have", async ({ page }) => {
  await withData(page);
  const c = s1.cases[0];
  await serveSummary(page, (s) => {
    s.speedups = s.speedups.filter(
      (r: Json) =>
        !(
          r.machine_id === ARM &&
          r.threads === THREADS &&
          r.case_id === c.id &&
          r.implementation === lead.id &&
          r.baseline === rivals[0].id
        ),
    );
  });
  await page.goto(`/benchmarks/?machine=${ARM}&depth=8`);
  const cells = streamRow(page, c.name).locator("td");
  await expect(cells.nth(1).locator("small")).toHaveCount(0);
  await expect(cells.nth(2).locator("small")).toHaveCount(1);
  await expect(tiles(page).nth(0).locator(".chart rect.fill")).toHaveCount(0);
});

test("the stream table identifies absent, noisy and unmeasured cells", async ({ page }) => {
  await withData(page);
  const c = s1.cases[0];
  const matches = (x: Json) => x.machine_id === ARM && x.threads === THREADS && x.case_id === c.id;
  await serveSummary(page, (s) => {
    s.cells = s.cells.filter((x: Json) => !(matches(x) && x.implementation === "fixture-c"));
    s.cells.find((x: Json) => matches(x) && x.implementation === "fixture-a").noisy = true;
    s.cells.find((x: Json) => matches(x) && x.implementation === "fixture-b").fps_median = null;
  });
  await page.goto(`/benchmarks/?machine=${ARM}&depth=8`);
  const cells = streamRow(page, c.name).locator("td");
  await expect(cells.nth(0)).toContainText("Noisy");
  await expect(cells.nth(1)).toHaveText("Not measured");
  await expect(cells.nth(2)).toHaveText("No result");
});

test("the facts name the machine, the decoders and the raw data", async ({ page }) => {
  await withData(page);
  await serveSummary(page, (s) => (impl("fixture-c", s).repository = "http://example.com/c.git"));
  await page.goto("/benchmarks/");
  const facts = page.locator("#bench-facts");
  const m = s1.machines.find((x: Json) => x.machine_id === ARM).fingerprint;
  await expect(facts.locator("dt")).toHaveText(["Machine", "Decoders", "Published", "Raw data"]);
  await expect(facts.locator("dd").nth(0)).toHaveText(
    `${m.cpu.model}, ${m.os.name} ${m.os.version}, ${m.arch}`,
  );
  // A verified release shows its version. A development build shows its commit.
  for (const id of ["fixture-a", "fixture-b"]) {
    await expect(facts.getByRole("link", { name: label(id) })).toHaveAttribute(
      "href",
      impl(id).repository,
    );
  }
  // A repository that is not https is shown as text.
  await expect(facts.locator("dd").nth(1)).toContainText(label("fixture-c"));
  await expect(facts.locator('a[href^="http:"]')).toHaveCount(0);
  await expect(facts.locator("dd").nth(2)).toHaveText(
    indexJson().datasets[0].published_utc.slice(0, 10),
  );
  await expect(rawData(page)).toHaveAttribute("href", treeOf(DS1));
});

test("two builds of one decoder show their commits", async ({ page }) => {
  await withData(page);
  const a = impl("fixture-a");
  const b = { ...impl("fixture-b"), name: a.name };
  await serveSummary(page, (s) => (impl("fixture-b", s).name = a.name));
  await page.goto("/benchmarks/");
  const full = `${b.name} ${b.release.version} (${b.commit.slice(0, 12)})`;
  await expect(streams(page).locator("thead th")).toHaveText([
    "Stream",
    label("fixture-a"),
    full,
    impl("fixture-c").name,
  ]);
  await expect(tiles(page).first().locator(".claim")).toHaveText(`the speed of ${full}`);
});

test("unsupported data versions and kinds have their own state", async ({ page }) => {
  await withData(page);
  await serveSummary(page, (s) => (s.schema = "splotbench.summary/2"));
  await page.goto("/benchmarks/");
  await expect(status(page)).toHaveAttribute("data-state", "unsupported");
  await expect(status(page)).toContainText("splotbench.summary/2");
  await expect(status(page)).toContainText(
    "This page does not support the data version of this dataset.",
  );
  await expect(status(page).getByRole("link", { name: "Dataset index" })).toHaveAttribute(
    "href",
    `${base}index.json`,
  );
  // No machine has results, so the page shows no machine choice.
  await expect(page.locator("#f-machine")).toHaveCount(0);
  await serveSummary(page, (s) => (s.workload.kind = "encode"));
  await page.goto("/benchmarks/");
  await expect(status(page)).toContainText('the workload kind "encode"');
  await expect(status(page)).toContainText("This page does not support this kind of data.");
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
    await expect(page.locator("#method h3")).toHaveCount(3);
  });
}

test("a missing file shows the error state", async ({ page }) => {
  await withData(page, "missing");
  await page.goto("/benchmarks/");
  await expect(status(page)).toHaveAttribute("data-state", "error");
  await expect(status(page)).toContainText("HTTP 404");
});

test("every generated dataset loads without console errors or CSP violations", async ({ page }) => {
  const problems = watchProblems(page);
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) =>
      console.error(`CSP: ${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  await withData(page);
  for (const id of ALL) {
    await serveIndex(page, () => {}, [id]);
    await page.goto("/benchmarks/");
    await expect(rawData(page)).toHaveAttribute("href", treeOf(id));
    await expect(tiles(page).first()).toBeVisible();
    await streams(page).locator("summary").click();
    await expect(streams(page).locator("tbody tr").first()).toBeVisible();
  }
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(streams(page).locator("tbody tr").first()).toBeVisible();
  expect(problems).toEqual([]);
});

test("the benchmarks page is usable without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/benchmarks/");
  await expect(page.locator("h1")).toHaveText("AV2 decoder benchmarks.");
  await expect(page.locator(".bench-state")).toHaveText("The results need JavaScript.");
  await expect(page.getByRole("link", { name: "the dataset index" })).toHaveAttribute(
    "href",
    `${base}index.json`,
  );
  await expect(page.locator("#method h3")).toHaveCount(3);
  await expect(page.getByRole("link", { name: "Benchmark harness" })).toBeVisible();
  await context.close();
});

test("latest_complete must name a complete official dataset", async ({ page }) => {
  await withData(page);
  await serveIndex(page, (i) => (i.latest_complete = DS1)); // synthetic
  await page.goto("/benchmarks/");
  await expect(status(page)).toHaveAttribute("data-state", "error");
  await expect(status(page)).toContainText("does not name a complete official dataset");
});

test('origin "local" shows the "Not official data" banner', async ({ page }) => {
  await withData(page);
  await serveIndex(page, (i) => (i.datasets[0].origin = "local"));
  await serveSummary(page, (s) => (s.origin = "local"));
  await page.goto("/benchmarks/");
  const banner = page.locator('[data-banner="origin"]');
  await expect(banner).toContainText("Not official data.");
  await expect(banner).toContainText('"local"');
  // The banner is above the results.
  expect(
    await banner.evaluate(
      (b) => !!(b.compareDocumentPosition(document.querySelector("#bench-claim")!) & 4),
    ),
  ).toBe(true);
});

test("a summary that differs from its index entry is invalid data", async ({ page }) => {
  await withData(page);
  await serveSummary(page, (s) => (s.origin = "local"));
  await page.goto("/benchmarks/");
  await expect(status(page)).toHaveAttribute("data-state", "error");
  await expect(status(page)).toContainText("differs from the index entry");
});

test("a dataset without the machine that its index entry names is invalid data", async ({
  page,
}) => {
  await withData(page);
  await serveIndex(page, (i) => (i.datasets[0].series[0].machine_id = "other-machine"));
  await page.goto("/benchmarks/");
  await expect(status(page)).toHaveAttribute("data-state", "error");
  await expect(status(page)).toContainText(`The dataset ${DS1} has no machine "other-machine".`);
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
  ...["%2e%2e/%2e%2e/x", "https://example.com/x", "/x", "a/../../x"].map(
    (path): [string, (s: Json) => void, string] => [
      `the path ${path} that leaves the dataset`,
      (s) => (s.machines[0].bundle.path = path),
      "bundle.path",
    ],
  ),
];
for (const [name, change, message] of invalid) {
  test(`invalid data: ${name}`, async ({ page }) => {
    await withData(page);
    await serveSummary(page, change);
    await page.goto("/benchmarks/");
    await expect(status(page)).toHaveAttribute("data-state", "error");
    await expect(status(page)).toContainText(message);
    await expect(claim(page)).toHaveCount(0);
  });
}

test("a real CPU feature list loads; an absurd one is refused", async ({ page }) => {
  // A current x86-64 CPU reports well over 100 feature flags (the first published dataset has 138).
  const problems = watchProblems(page);
  await withData(page);
  await serveSummary(page, (s) => {
    s.machines[0].fingerprint.cpu.isa = Array.from({ length: 300 }, (_, i) => `flag${i}`);
  });
  await page.goto("/benchmarks/");
  await expect(claim(page)).toBeVisible();
  await expect(status(page)).not.toContainText("could not be loaded");
  expect(problems).toEqual([]);

  await serveSummary(page, (s) => {
    s.machines[0].fingerprint.cpu.isa = Array.from({ length: 2000 }, (_, i) => `flag${i}`);
  });
  await page.goto("/benchmarks/");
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

  await serveIndex(page);
  await serve(page, `datasets/${DS1}/summary.json`, `{${" ".repeat(5_000_001)}}`);
  await page.goto("/benchmarks/");
  await expect(status(page)).toContainText("is larger than 5 MB.");
});

test("the choices and the stream table work with the keyboard", async ({ page }) => {
  await withData(page);
  await page.goto("/benchmarks/");
  // Each choice is a radio group: an arrow key changes it and the focus stays in the group.
  await choice(page, "machine", ARM).focus();
  await page.keyboard.press("ArrowRight");
  await expect(choice(page, "machine", X86)).toBeChecked();
  await expect(choice(page, "machine", X86)).toBeFocused();
  await choice(page, "depth", 8).focus();
  await page.keyboard.press("ArrowRight");
  await expect(choice(page, "depth", 10)).toBeChecked();
  await expect(choice(page, "depth", 10)).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`machine=${X86}&depth=10$`));
  await streams(page).locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(streams(page)).toHaveAttribute("open", "");
  const region = page.getByRole("region", { name: "Stream table" });
  await region.focus();
  await expect(region).toBeFocused();
});

for (const loaded of [false, true]) {
  const name = loaded ? "loaded" : "production";
  const open = async (page: Page) => {
    await withData(page, loaded ? "main" : "empty");
    await page.goto(loaded ? `/benchmarks/?machine=${X86}` : "/benchmarks/");
    if (!loaded) {
      await expect(status(page)).toHaveAttribute("data-state", "empty");
      return;
    }
    await streams(page).locator("summary").click();
    await expect(streams(page).locator("tbody tr").first()).toBeVisible();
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

for (const id of ALL) {
  test(`every schema-nullable field may be null: ${id}`, async ({ page }) => {
    const problems = watchProblems(page);
    await withData(page);
    let body = "";
    await page.route(`${base}datasets/${id}/summary.json`, (route) =>
      route.fulfill({ body, contentType: "text/plain; charset=utf-8", headers: cors }),
    );
    await serveIndex(
      page,
      (index) => nullableIndex.forEach((path) => setNull(index, path.split("."))),
      [id],
    );
    for (const path of nullable) {
      const s = summary(id);
      setNull(s, path.split("."));
      body = JSON.stringify(s);
      await page.goto("/benchmarks/");
      await expect(claim(page), path).toBeVisible();
      const text = await page.locator("#bench-app").evaluate((app) => app.textContent);
      expect(text, path).not.toMatch(/\b(null|undefined|NaN)\b/);
    }
    // Fast navigation cancels requests for the page's own assets (for example the favicon).
    // A failed request to the data origin still counts.
    expect(problems.filter((p) => !p.startsWith(`failed: ${origin}/`))).toEqual([]);
  });
}

test("a CPU model or OS version that is not known is shown as not known", async ({ page }) => {
  await withData(page);
  await serveSummary(page, (s) => {
    for (const m of s.machines) {
      m.fingerprint.cpu.model = null;
      m.fingerprint.os.version = null;
    }
  });
  await page.goto("/benchmarks/");
  // Two machines without a CPU model: the machine id tells them apart.
  await expect(page.locator("#f-machine label")).toHaveText([
    `CPU model not known (${ARM})`,
    `CPU model not known (${X86})`,
  ]);
  await expect(page.locator("#bench-facts dd").first()).toHaveText(
    "CPU model not known, FixtureOS (version not known), aarch64",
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
  await page.goto("/benchmarks/");
  await expect(page.locator('[data-banner="partial"]')).toContainText(`${ARM}: run in-progress.`);
  await expect(page.locator("#f-depth label")).toHaveText(["8-bit", "10-bit", "12-bit"]);
  await page.locator("#f-depth").getByText("12-bit").click();
  await expect(streams(page).locator("summary")).toHaveText("All 12-bit streams (1)");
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
    await page.goto("/benchmarks/");
    await expect(status(page)).toHaveAttribute("data-state", "unsupported");
    await expect(status(page)).toContainText(message);
  });
}

test("an index entry with another workload is not loaded", async ({ page }) => {
  await withData(page);
  const loaded: string[] = [];
  page.on("request", (r) => r.url().endsWith("summary.json") && loaded.push(r.url()));
  // DS3 has another workload, so each machine shows DS2.
  await serveIndex(page, (i) => (i.datasets[2].workload = "encode"), [DS1, DS2, DS3]);
  await page.goto("/benchmarks/");
  await expect(rawData(page)).toHaveAttribute("href", treeOf(DS2));
  expect(loaded).toEqual([`${base}datasets/${DS2}/summary.json`]);

  await serveIndex(page, (i) => i.datasets.forEach((d: Json) => (d.workload = "encode")), ALL);
  await page.goto("/benchmarks/");
  await expect(status(page)).toHaveAttribute("data-state", "unsupported");
  await expect(status(page)).toContainText('the workload "encode"');
  await expect(status(page)).toContainText("This page does not support this kind of data.");
  expect(loaded).toHaveLength(1);
});
