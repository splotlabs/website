import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { studio } from "../src/data/site";

const widths = [320, 390, 768, 1440];

test("home page loads without errors and with the expected head", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("requestfailed", (r) => problems.push(`failed: ${r.url()}`));
  page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()}: ${r.url()}`));

  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page.locator("h1")).toHaveText("Encode, analyze, validate, and compare AV2 video.");
  await expect(page.locator(".studio-identity")).toContainText("Splot Studio");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://splotlabs.io/",
  );
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    "content",
    "https://splotlabs.io/og.png",
  );
  expect(problems).toEqual([]);
});

test("security headers come from _headers", async ({ request }) => {
  const headers = (await request.get("/")).headers();
  expect(headers["content-security-policy"]).toContain("default-src 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  // The production host must stay indexable.
  expect(headers["x-robots-tag"]).toBeUndefined();
});

test("a missing path returns a real 404 page", async ({ page }) => {
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.locator("h1")).toHaveText("This page does not exist.");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
});

test("static files are served", async ({ request }) => {
  for (const path of ["/favicon.svg", "/og.png", "/robots.txt", "/sitemap.xml"]) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
  expect((await request.get("/_headers")).status()).toBe(404);
});

for (const width of widths) {
  test(`no horizontal overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });
}

test("every internal anchor has a target", async ({ page }) => {
  await page.goto("/");
  const missing = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLAnchorElement>('a[href*="#"]')]
      .filter((a) => a.origin === location.origin && a.hash.length > 1)
      .filter((a) => !document.getElementById(a.hash.slice(1)))
      .map((a) => a.getAttribute("href")),
  );
  expect(missing).toEqual([]);
});

test("a copy button copies the command and gives feedback", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  const button = page.getByRole("button", { name: "Copy the validate command", exact: true });
  await button.click();
  await expect(button).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("splot validate clip.ivf");
  await expect(button).toHaveText("Copy");
});

test("the compact menu opens, navigates and closes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".bar-links")).toBeHidden();
  await page.locator(".menu summary").click();
  await page.locator(".menu").getByRole("link", { name: "AV2 toolkit" }).click();
  await expect(page).toHaveURL(/#toolkit$/);
  await expect(page.locator(".menu")).not.toHaveAttribute("open", "");
  await expect(page.locator("#toolkit-h")).toBeInViewport();
});

test("keyboard users can dismiss or tab out of the compact menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const menu = page.locator(".menu");
  const toggle = menu.locator("summary");
  await toggle.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("link", { name: "Studio", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(menu).not.toHaveAttribute("open", "");
  await page.keyboard.press("Enter");
  await menu.getByRole("link", { name: "Benchmarks" }).focus();
  await page.keyboard.press("Tab");
  await expect(menu).not.toHaveAttribute("open", "");
});

for (const width of [320, 390, 1440]) {
  test(`Studio and toolkit actions fit the first screen at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await page.goto("/");
    const hero = page.getByRole("region", { name: studio.headline });
    for (const element of [
      hero.getByRole("heading"),
      hero.getByRole("link", { name: "Get Splot Studio" }),
      hero.getByRole("link", { name: "Explore the AV2 toolkit" }),
    ]) {
      await expect(element).toBeInViewport({ ratio: 1 });
    }
  });
}

test("keyboard: the skip link is the first stop and is visible", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.locator(".skip");
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
});

test("reduced motion stops the background drift", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const name = await page
    .locator(".glow i")
    .first()
    .evaluate((el) => getComputedStyle(el).animationName);
  expect(name).toBe("none");
});

test("the page is usable without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.locator("h1")).toBeVisible();
  await expect(page.locator("#install code").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Install from source" })).toBeVisible();
  await expect(page.locator("button[data-copy]").first()).toBeHidden();
  await context.close();
});

test("the four Studio steps and captures work without JavaScript", async ({ browser }) => {
  const page = await browser.newPage({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
  });
  await page.goto("/");
  const tour = page.getByRole("region", { name: "Follow one clip through Studio." });
  await expect(tour.getByRole("heading", { level: 3 })).toHaveText([
    "Encode the source.",
    "Analyze a frame.",
    "Validate the stream.",
    "Compare the pictures.",
  ]);
  const images = tour.getByRole("img");
  expect(await images.first().getAttribute("src")).toBe("/studio/encode.webp");
  for (const image of await images.all()) {
    await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
  }
  await page.close();
});

test("toolkit download links work at 320px without JavaScript", async ({ browser }) => {
  const releases = "https://github.com/splotlabs/splot/releases";
  const downloads = [
    {
      label: "Download Windows archive (.zip)",
      platform: "Windows x86_64 (MSVC)",
      requirements: "Requires an x86-64-v3 processor.",
      file: "splot-x86_64-pc-windows-msvc.zip",
    },
    {
      label: "Download macOS archive (.tar.gz)",
      platform: "macOS Apple silicon",
      requirements: "Requires an Apple silicon processor.",
      file: "splot-aarch64-apple-darwin.tar.gz",
    },
    {
      label: "Download Linux archive (.tar.gz)",
      platform: "Linux x86_64 (GNU)",
      requirements:
        "Requires an x86-64-v3 processor. Native tests used Ubuntu 24.04 with glibc 2.39.",
      file: "splot-x86_64-unknown-linux-gnu.tar.gz",
    },
  ];

  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 320, height: 900 },
  });
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("link", { name: "Explore the AV2 toolkit", exact: true }).click();
  await expect(page).toHaveURL(/#toolkit$/);
  const section = page.getByRole("region", { name: "Splot AV2 toolkit" });
  await expect(
    section.getByText("Each archive contains the splot command-line tool and the C SDK."),
  ).toBeVisible();
  const allReleases = section.getByRole("link", { name: "All toolkit releases" });
  await expect(allReleases).toHaveAttribute("href", releases);
  await expect(section.getByRole("link")).toHaveCount(downloads.length + 2);
  await allReleases.focus();
  for (const download of [...downloads].reverse()) {
    const link = page.getByRole("link", { name: download.label, exact: true });
    const card = section.getByRole("article").filter({ has: link });
    await expect(card).toBeVisible();
    await expect(card.getByRole("heading")).toHaveText(download.platform);
    await expect(link).toHaveAttribute("href", `${releases}/latest/download/${download.file}`);
    await expect(card.getByRole("paragraph")).toHaveText(download.requirements);
    await page.keyboard.press("Shift+Tab");
    await expect(link).toBeFocused();
  }
  await expect(page.locator("#install code").first()).toBeVisible();
  await context.close();
});

test("Studio downloads use the stable aliases and work at 320px without JavaScript", async ({
  browser,
}) => {
  const releases = "https://github.com/splotlabs/splot-studio/releases";
  const downloads = [
    {
      platform: "Windows x86_64",
      label: "Download Windows Setup (.exe)",
      url: `${releases}/latest/download/splot-studio-windows-x86_64-setup.exe`,
    },
    {
      platform: "macOS Apple Silicon",
      label: "Download macOS installer (.pkg)",
      url: `${releases}/latest/download/splot-studio-macos-arm64.pkg`,
    },
    {
      platform: "Linux x86_64",
      label: "Download Linux AppImage",
      url: `${releases}/latest/download/splot-studio-linux-x86_64.AppImage`,
    },
  ];
  expect(studio.downloads).toMatchObject(downloads);

  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 320, height: 900 },
  });
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("link", { name: "Get Splot Studio", exact: true }).click();
  await expect(page).toHaveURL(/#studio$/);
  const section = page.getByRole("region", { name: "Get Splot Studio" });
  const fallback = section.getByRole("link", { name: "All Studio releases" });
  await expect(fallback).toBeVisible();
  await expect(fallback).toHaveAttribute("href", releases);

  if (studio.downloadsPublished) {
    for (const [index, download] of downloads.entries()) {
      const card = section.getByRole("article").nth(index);
      await expect(card.getByRole("heading")).toHaveText(download.platform);
      await expect(card.getByRole("paragraph")).toHaveText(studio.downloads[index].requirements);
      const link = card.getByRole("link", { name: download.label, exact: true });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href", download.url);
    }
    await fallback.focus();
    for (const download of [...downloads].reverse()) {
      await page.keyboard.press("Shift+Tab");
      await expect(section.getByRole("link", { name: download.label })).toBeFocused();
    }
  } else {
    await expect(section.getByText("Stable installers are not available yet.")).toBeVisible();
    await expect(section.getByRole("link")).toHaveCount(1);
    await fallback.focus();
    await expect(fallback).toBeFocused();
  }
  await expect(page.locator("#install code").first()).toBeVisible();
  await context.close();
});

for (const path of ["/", "/no-such-page"]) {
  for (const width of [390, 1440]) {
    test(`axe finds no violations on ${path} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
        .analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    });
  }
}
