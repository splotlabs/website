# Content sources

Toolkit claims and commands on the website come from the product repository
[splotlabs/splot](https://github.com/splotlabs/splot) at commit
`5ea5d95deb492aa632a39aecb81ce6be2b6c3f9c` (2026-12-03).

The website does not fetch upstream content at build time. At runtime, only the benchmarks page
fetches content: the published datasets in the `published/` directory of
[splotlabs/benchmarks](https://github.com/splotlabs/benchmarks), read through
`raw.githubusercontent.com` (`benchmarks.dataBase` in `src/data/site.ts`). When the README changes, update the copy by hand and
update the commit above.

Status values:

- **Documented**: the upstream file says it. The website team did not test it.
- **Checked**: the website team ran it and saw the result.

| Website content                                                                                                                               | Upstream file and section                                   | Status                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------- |
| Wordmark `splot`, gradient `#5ee7ff` 0 → `#a78bfa` 0.45 → `#ff7ab6` 1 (left to right)                                                         | `docs/assets/hero.svg`, `#word`                             | Checked against the SVG markup                                  |
| Background `#05050a`, text `#f5f5f7`, muted text `#a1a1aa`                                                                                    | `docs/assets/hero.svg`                                      | Checked against the SVG markup                                  |
| Glow colors `#6d5dfc`, `#ff5fa2`, `#22d3ee`; drift 14 s / 18 s / 16 s; no motion with reduced-motion                                          | `docs/assets/hero.svg`                                      | Checked against the SVG markup                                  |
| System font stack                                                                                                                             | `docs/assets/hero.svg`, `<style>`                           | Checked against the SVG markup                                  |
| "AV2. Encode it. Decode it. Trust it."                                                                                                        | `docs/assets/hero.svg`; `README.md` image alt text          | Documented                                                      |
| "An encoder, a decoder and a validator for the next-generation video codec. One binary. Safe Rust. Built from the spec."                      | `README.md`, introduction                                   | Documented                                                      |
| "AV2 spec v1.0.0"                                                                                                                             | `README.md`, badges                                         | Documented                                                      |
| "Pre-alpha"                                                                                                                                   | `README.md`, "Where it stands."                             | Documented                                                      |
| The three commands (`encode`, `validate`, `decode … \| ffplay -`) and "That is the whole loop…"                                               | `README.md`, "Three commands. Your first AV2 video."        | Documented                                                      |
| License: PolyForm Noncommercial 1.0.0, holder Bartosz Tomczyk                                                                                 | `LICENSE.md`, required notice                               | Documented                                                      |
| Encode text, the six options, and the `ffmpeg … \| splot encode` command                                                                      | `README.md`, "Encode. Beautifully."                         | Documented                                                      |
| Decode text and the `mpv` and Y4M commands                                                                                                    | `README.md`, "Watch. Instantly." and "Decode. Every frame." | Documented                                                      |
| Validate text, `--json`, `splot explain …`, stable exit codes                                                                                 | `README.md`, "Validate. With proof."                        | Documented                                                      |
| C declarations and layouts may change in pre-1.0 minor releases, zero-copy views, Rust crates, C calls, `cargo build --release -p splot-capi` | `README.md`, "Embed. In a few lines."                       | Documented                                                      |
| Install commands, rustup, the CPU requirements note                                                                                           | `README.md`, "Install. From source."                        | Documented                                                      |
| Toolkit archive aliases, contents and CPU requirements                                                                                        | `README.md`; `docs/README.md`                               | Documented                                                      |
| "The project reports that the encoder, decoder and validator work end to end…"                                                                | `README.md`, "Where it stands."                             | Documented. The website states it as a report from the project. |
| "Uses outside its permissions, including typical commercial deployments, require a separate agreement…"                                       | `LICENSE.md`, license body; `README.md`, "License."         | Documented. README wording as revised in splot PR 1791          |
| `public/favicon.svg`, `src/brand/og.svg`, `public/og.png`                                                                                     | Adapted from `docs/assets/hero.svg`                         | Checked against the SVG markup                                  |

## Toolkit downloads

The upstream README describes archive contents and CPU requirements under “Install. From source.”
“Release Splot” in the developer guide defines the exact archive aliases.
The toolkit links use GitHub's `releases/latest/download/` paths for Windows x86_64 (MSVC),
macOS on Apple silicon and Linux x86_64 (GNU). Each archive contains the splot command-line tool
and the C SDK. The Windows and Linux builds require x86-64-v3 processors.
The “All toolkit releases” link gives readers access to the release notes and checksums.

The [Splot v0.2.0 release](https://github.com/splotlabs/splot/releases/tag/v0.2.0) uses the source
commit above. The [release workflow](https://github.com/splotlabs/splot/actions/runs/47085880208)
tested the CLI and both C link modes from each archive. The packaged build metadata records the
test systems as Windows Server 2022 x64, macOS 15.8.2 on Apple silicon, and Ubuntu 24.04.5 LTS with
glibc 2.39.

The [public verification job](https://github.com/splotlabs/splot/actions/runs/47085880208/job/144199962708)
checked the stable release. Anonymous requests for all three archive aliases and their SHA-256
files resolved to v0.2.0. The archive checksums matched the SHA-256 files, and the archive metadata
matched the source commit.

## Splot Studio

The [Studio README](https://github.com/splotlabs/splot-studio/blob/108d0b85d9b8b7186f5f75aa91222c0d7c5dc8b7/README.md)
describes the desktop application. The
[release notes](https://github.com/splotlabs/splot-studio/blob/108d0b85d9b8b7186f5f75aa91222c0d7c5dc8b7/docs/release/RELEASE-NOTES-0.1.0.md)
document the platform requirements at that commit. The published Linux build metadata
records a measured glibc minimum of 2.35. The macOS build metadata records a minimum
system version of 15.0. Both files are assets in the
[stable v0.1.0 release](https://github.com/splotlabs/splot-studio/releases/tag/v0.1.0).

The [Studio download contract](https://github.com/splotlabs/splot-studio/issues/28)
defines exact installer names for Windows x86_64, macOS Apple Silicon and Linux x86_64.
The links use GitHub's `releases/latest/download/` paths. The
[Studio release workflow specification](https://github.com/splotlabs/splot-studio/issues/107)
requires the same aliases for every complete stable release. The page also links to All
releases for release details and checksums.

The [public delivery job](https://github.com/splotlabs/splot-studio/actions/runs/47058257957)
verified the immutable v0.1.0 release and its public installers before website activation.

### Studio walkthrough

The homepage copy follows the **Encode**, **Analyze**, **Compare**, and **Experiment**
sections of the Studio README at the revision above. Validation runs inside Analyze.
The README also documents the persistent Jobs queue and batch encoding.

**Checked with the release.** The images in `public/studio/` are crops of the macOS
arm64 Studio v0.1.0 application. The executable reported commit
`108d0b85d9b8b7186f5f75aa91222c0d7c5dc8b7`. The source clip, _Dusk Ridges_,
is an original procedural animation made for this page. Its 36 frames show a sun and five
moving mountain ridges at 640 × 360 and 18 frames per second. It contains no third-party media.

Studio encoded the clip at High quality and Balanced priority. The two Encode captures show
the controls before conversion and the live preview at frame 9. Analyze shows the first
decoded frame and its timeline selection. The detail capture shows partition boundaries.
The byte view shows the sequence header length prefix at file offset 46.
The Findings view reported zero errors, warnings, and informational findings across
90 OBUs in the completed checks. This result covers the syntax and stream checks
that Studio ran. Compare with Source showed the first aligned pair at a 50% wipe.
The website crops the captures and converts them to WebP for display.

| Media             | SHA-256                                                            |
| ----------------- | ------------------------------------------------------------------ |
| Source MP4        | `7a731cee4eab269204aa2da39208a30d9a022c511b58f90461fc02d61494e932` |
| Studio IVF output | `0c8c762aeb52b87bc3a18fa76be5a4f8acf3ddbb4db45a9985942a2c08a3dd7f` |

## Benchmarks page

The benchmarks page (`src/pages/benchmarks.astro`) shows numbers only from a published dataset,
without change, and it computes no statistics. Its summary compares one decoder (`benchmarks.lead`
in `src/data/site.ts`, else the first decoder of the dataset) with each other decoder. Each ratio
there is a geometric mean or a per-stream speedup that the harness wrote into the dataset. The
headline says that the lead decoder "is faster than" the others only when each of those geometric
means, as the page prints it, is above 1 and covers every stream of the bit depth, for the
selected machine, bit depth and thread budget.
In every other case the headline names the decoders and makes no claim. The owner approved this
wording on 2026-11-28. While the
published index lists no dataset, the page shows "Results are not published yet." The test fixtures
in `tests/fixtures/` are synthetic data that the benchmarks harness generated at commit
`206eb6294206218a639137f1422eadf72647c39b` (`tests/make_viewer_fixtures.py`). They are not in the
build output.

The stream comparison reads median throughput and timing from `cells`, ratios from `speedups`,
and one-thread factors from `cells[].scaling_vs_1t`. Missing values and failed runs retain
their published status. The comparison was checked against the
[M2 Max summary at benchmark revision `8de7d9d`](https://github.com/splotlabs/benchmarks/blob/8de7d9d709aa96d42673d5dbd74d768e0645fc39/published/datasets/ds-dbc0ca594fd85adc/summary.json).
The 88-stream pagination test expands a synthetic fixture in memory.

Sources: the Epic [splotlabs/splot#2046](https://github.com/splotlabs/splot/issues/2046) and
the task [splotlabs/website#7](https://github.com/splotlabs/website/issues/7), read on
2026-11-27, and the data contract `splotbench.index/1` and `splotbench.summary/1` for the
[splotlabs/benchmarks](https://github.com/splotlabs/benchmarks) harness (task
[splotlabs/splot#2049](https://github.com/splotlabs/splot/issues/2049)), as the harness at commit
`206eb6294206218a639137f1422eadf72647c39b` writes it. When the contract changes, regenerate the
test fixtures (see `tests/fixtures/README.md`) and record the new commit here.

| Website content                                                                                                                                                                                                                                                                                                                              | Source                                                                                                                                                  | Status                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| "Results are not published yet."                                                                                                                                                                                                                                                                                                             | Epic #2046, "Measurement and presentation contract"; shown when `published/index.json` lists no dataset                                                 | Checked with a mocked empty index                                            |
| One wall-clock timing boundary: from immediately before process creation to process exit; it includes process start, reading the file, demuxing, decoding and film grain, and excludes writing and hashing output (`output_policy: decode-discard`); output checked in a separate untimed pass; measured cases one at a time on each machine | splotlabs/benchmarks `docs/METHODOLOGY.md` on `main`, "Timing boundary `process-wall`"; Epic #2046, "Measurement and presentation contract"             | Documented                                                                   |
| One physical machine per result; ARM and x86 never combined; 8-bit and 10-bit never mixed in one aggregate; speedups only from matched correct streams, with coverage; no zero bars                                                                                                                                                          | Epic #2046, "Measurement and presentation contract"; task #7, "Interaction and comparison views"                                                        | Documented. The page code follows it; tested with fixtures                   |
| Source repository and full commit; release only when verified; build origin, configuration, binary SHA-256 and machine; a local build of release source is not an official binary                                                                                                                                                            | Epic #2046, "Exact provenance contract"; data contract, `implementations` and `builds`                                                                  | Documented                                                                   |
| Harness, methodology and repeat steps in the benchmarks repository; links "Benchmark harness", "Methodology" (`docs/METHODOLOGY.md`) and "Reproduce a run" (`docs/REPRODUCE.md`) on `main` of splotlabs/benchmarks; raw bundles, CSV, campaign lock, manifest and checksums for each dataset                                                 | Epic #2046, "Owner decisions and scope"; splotlabs/benchmarks `docs/METHODOLOGY.md` and `docs/REPRODUCE.md`; data contract, `downloads` and `reproduce` | Documented                                                                   |
| Labels, statuses, banners, units and field names in the interactive views; "requested threads" is the value given to the thread option of each decoder                                                                                                                                                                                       | Data contract `splotbench.index/1` and `splotbench.summary/1`                                                                                           | Documented. Checked with synthetic fixtures and the published M2 Max dataset |

The website does not show the licensing email address. It links to the license section of the
README, which contains the address.
