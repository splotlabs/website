// See docs/CONTENT-SOURCES.md before you change them.
export const repo = "https://github.com/splotlabs/splot";
export const websiteRepo = "https://github.com/splotlabs/website";

export const links = {
  readme: `${repo}#readme`,
  embed: `${repo}#embed-in-a-few-lines`,
  developers: `${repo}/blob/main/docs/README.md`,
  issues: `${repo}/issues`,
  license: `${repo}/blob/main/LICENSE.md`,
  licensing: `${repo}#license`,
  websiteLicense: `${websiteRepo}/blob/main/LICENSE.md`,
  spec: "https://av2.aomedia.org/v1.0.0/index.html",
  rustup: "https://rustup.rs",
};

const toolkitReleases = `${repo}/releases`;

export const toolkit = {
  releases: toolkitReleases,
  downloads: [
    {
      platform: "Windows x86_64 (MSVC)",
      requirements: "Requires an x86-64-v3 processor.",
      label: "Download Windows archive (.zip)",
      url: `${toolkitReleases}/latest/download/splot-x86_64-pc-windows-msvc.zip`,
    },
    {
      platform: "macOS Apple silicon",
      requirements: "Requires an Apple silicon processor.",
      label: "Download macOS archive (.tar.gz)",
      url: `${toolkitReleases}/latest/download/splot-aarch64-apple-darwin.tar.gz`,
    },
    {
      platform: "Linux x86_64 (GNU)",
      requirements:
        "Requires an x86-64-v3 processor. Native tests used Ubuntu 24.04 with glibc 2.39.",
      label: "Download Linux archive (.tar.gz)",
      url: `${toolkitReleases}/latest/download/splot-x86_64-unknown-linux-gnu.tar.gz`,
    },
  ],
};

const studioRepo = "https://github.com/splotlabs/splot-studio";
const studioReleases = `${studioRepo}/releases`;

export const studio = {
  repo: studioRepo,
  experimentGuide: `${studioRepo}#experiment-and-keep-notes`,
  jobsGuide: `${studioRepo}#encode-simply-or-deeply`,
  headline: "Encode, analyze, validate, and compare AV2 video.",
  introduction:
    "Turn a source clip into an AV2 stream. Inspect its frames and bytes, check it for conformance, and compare the decoded picture with the original.",
  // Enable after the first complete stable release passes public download checks.
  downloadsPublished: true,
  releases: studioReleases,
  downloads: [
    {
      platform: "Windows x86_64",
      requirements: "64-bit Windows 10 or 11 and an x86-64-v3 processor with AVX2.",
      label: "Download Windows Setup (.exe)",
      url: `${studioReleases}/latest/download/splot-studio-windows-x86_64-setup.exe`,
    },
    {
      platform: "macOS Apple Silicon",
      requirements: "macOS 15 or later and an Apple silicon processor.",
      label: "Download macOS installer (.pkg)",
      url: `${studioReleases}/latest/download/splot-studio-macos-arm64.pkg`,
    },
    {
      platform: "Linux x86_64",
      requirements:
        "An x86-64-v3 processor with AVX2, glibc 2.35 or later, fontconfig, and a Wayland or X11 desktop.",
      label: "Download Linux AppImage",
      url: `${studioReleases}/latest/download/splot-studio-linux-x86_64.AppImage`,
    },
  ],
};

export const nav = [
  { href: "/#studio-overview", label: "Studio" },
  { href: "/#toolkit", label: "AV2 toolkit" },
  { href: "/benchmarks/", label: "Benchmarks" },
];

export const workflow = [
  { name: "Encode", note: "make it", cmd: "splot encode clip.y4m -o clip.ivf" },
  { name: "Validate", note: "prove it", cmd: "splot validate clip.ivf" },
  { name: "Decode", note: "watch it", cmd: "splot decode clip.ivf -o - | ffplay -" },
];

export const install = [
  { cmd: "git clone https://github.com/splotlabs/splot && cd splot" },
  { cmd: "cargo install --path crates/splot-cli --locked" },
  { cmd: "splot --help" },
];

export const encodeOptions = [
  { want: "Constant quality", use: "--crf 20" },
  { want: "A target bitrate", use: "--bitrate 2000" },
  { want: "More speed", use: "--preset 10" },
  { want: "Low latency", use: "--low-delay" },
  { want: "Natural film look", use: "--film-grain" },
  { want: "More cores in parallel", use: "--tiles 2x2 --threads 8" },
];

export const cApi = [
  "splot_open",
  "splot_send_data",
  "splot_get_picture",
  "splot_wait_picture",
  "splot_flush",
  "splot_drain",
  "splot_close",
];

// The benchmarks page reads the published datasets of the benchmarks harness.
// See "Benchmark data origin" in docs/DEPLOYMENT.md before you change dataBase:
// connect-src in public/_headers must name the same URL.
export const benchmarks = {
  // The directory that contains index.json, with a final "/".
  dataBase: "https://raw.githubusercontent.com/splotlabs/benchmarks/main/published/",
  // The same directory as a page that a reader can browse. The "Raw data" link uses it.
  dataTree: "https://github.com/splotlabs/benchmarks/tree/main/published/",
  repo: "https://github.com/splotlabs/benchmarks",
  methodology: "https://github.com/splotlabs/benchmarks/blob/main/docs/METHODOLOGY.md",
  reproduce: "https://github.com/splotlabs/benchmarks/blob/main/docs/REPRODUCE.md",
  // The decoder id that the summary compares with each other decoder. A dataset without this
  // decoder uses its first decoder.
  lead: "splot",
};
