# Repo City: design

Status: approved 2026-12-29. "Repo City" is a working title.

Items marked **(call)** were filled in by Claude and are open to change.

## Intent

A free, open-source website that turns a GitHub repo into a 3D city and lets you scrub through its history. It should look good in ten seconds, be used by real people, and hold up when an engineer reads the code.

## Goals

- Open a link and see a city. No install, no login.
- Scrub a repo's whole history smoothly, including one as large as React.
- Let any repo owner add history replay without asking permission.
- Cost nothing to run.

## Non-goals for the first version

Accounts, git client features, code quality metrics, comparing repos, hosts other than GitHub, and fetching private repos from the site.

## Anti-goals

- A city that is mostly empty land or reshuffles while you scrub.
- A site that breaks when a popular link sends it traffic.
- Showing estimated numbers as if they were exact.

## Approaches

| Approach | Upside | Downside |
|---|---|---|
| **Prebuilt history (chosen)** | Free static hosting, nothing to maintain, scales by itself | Only prepared repos can replay |
| Live server that clones on demand | Any repo replays | Hosting cost, abuse, very large repos |
| Current city only | Simplest | Loses the time scrubbing |

The history format does not depend on who produces it, so a server could be added later without changing the site.

## What people see

1. **Home:** a repo box and a gallery of about 10 well-known repos ready to replay.
2. **City, with history:** the 3D city, a timeline along the bottom, and search.
3. **City, without history:** today's city, with a short note on how the owner can turn on replay.

### City rules

- Folders are districts, nested like the folder tree. Files are buildings on equal-sized plots **(call)**.
- Height follows the square root of line count, with a cap, so one generated file cannot dwarf the city **(call)**. Binary and empty files get a fixed low height.
- Color is language, by file extension, using GitHub's language colors. A legend lists the languages present.
- Clicking a building shows its path, language, line count, date added, date last changed, and a GitHub link.

### Timeline

- Steps through commits on the default branch in order, and displays each commit's date. Order comes from the commits, not the dates, because dates can run backwards (Flask has one that does).
- Play, pause, drag, and arrow keys. A full replay takes about 20 seconds **(call)**.
- Buildings rise when added, resize when edited, and sink when deleted.
- A renamed file is demolished and rebuilt. Tracking renames is left for later **(call)**.

### Eras

Giving every file a permanent plot does not work. Most files ever created are gone:

| Repo | Files today | Files ever |
|---|---|---|
| express | 223 | 875 |
| flask | 236 | 591 |
| react | 7,353 | 15,794 |

So history is split into eras. Within an era, no building moves. A new era starts when the plots reserved exceed 1.5 times the files alive (and by more than 40, so tiny young repos do not trigger it). At a boundary, surviving buildings glide to their new plots.

Measured with that rule: express has 8 eras, flask 3, and react 11, with about 70% of land occupied at the latest commit. Empty plots are drawn as parks **(call)**.

Express and react each have an era under 100 commits. The builder may merge very short eras into a neighbor.

### Sharing

The link holds the repo, commit, and camera position, after a `#` because GitHub Pages has no server-side routing. Opening it restores the same view.

### Look

Basswood, picked from three mockups: an architect's wooden scale model on a dark green table, with matte blocks and long soft shadows. Walls stay plain wood, and language colors appear on the roofs only. It avoids the neon night skyline other git city projects use.

## How it works

Three parts in one TypeScript repo:

1. **Extractor** (Node): reads a local git clone and writes a history file.
2. **Core** (no browser or Node dependencies): history format, era splitting, layout, and "what does the city look like at commit N".
3. **Site** (Three.js, Vite, static, on GitHub Pages).

### Producing history

- **Command:** `npx repo-city` inside a clone writes `history.json.gz`. Dropping that file on the site opens it locally; it is never uploaded.
- **GitHub Action:** runs weekly and on demand **(call)**, then replaces a single-commit branch named `repo-city` in the owner's repo that holds only the history file. It needs full clone depth and write access to repo contents, and the README must say so plainly.
- **Gallery:** the same extractor runs weekly in the Repo City repo.

### Finding history

For `owner/repo`, the site tries in order:

1. the gallery;
2. `raw.githubusercontent.com/owner/repo/repo-city/history.json.gz`, which browsers are allowed to read (checked);
3. the GitHub file tree API, for today's city only.

No registry or approval is needed. An owner can opt out by deleting the branch.

### History file

Gzipped JSON with a format version, repo name, commits (hash, date), paths, and for each path its list of changes: commit number and resulting line count, with deletion marked. Eras and layout are computed in the browser, so they can improve without regenerating files.

A prototype encoding of the changes came to 0.04 MB for express and 0.43 MB for react. Commit hashes and dates add to that.

To draw commit N, find each path's latest change at or before N by binary search. No replay from the start is needed.

### Drawing

All buildings are one instanced mesh, so thousands draw together. Layout runs in a web worker.

## Errors and limits

| Case | What happens |
|---|---|
| Repo missing or private | Says it could not be found or is private |
| GitHub limit reached (60 requests per hour per visitor) | Says when it resets; the gallery and replay still work |
| File tree too large for GitHub to return whole | Shows what arrived, labeled incomplete |
| More than 30,000 plots in an era **(call)** | Explains the limit instead of freezing the tab |
| History file malformed, oversized, or a newer version | Rejected with a reason; falls back to today's city |

The file tree API gives bytes, not lines, so today's city estimates lines from size and labels them "estimated".

History files come from strangers. The site validates their structure, caps the decompressed size, and only ever displays paths as plain text.

## Accessibility and devices

Timeline and search work by keyboard. With reduced motion on, era changes and building growth cut instead of animating. Phones get touch orbit and a working timeline; the 60 fps target is for laptops.

## Done means

- React's history scrubs at 60 fps on an M3 MacBook, and its city appears within 3 seconds on home broadband.
- The extractor's final file list and line counts match a real checkout for every gallery repo. The prototype matched the file list exactly and all 594 sampled line counts across three repos.
- Under 300 KB of compressed JavaScript.
- At least 80% test coverage on the extractor and core, plus browser tests for load, scrub, click, and share link.
- At least one repo not owned by the author turns on replay.

## Build order

1. Extractor and history format, checked against real checkouts
2. Eras and layout, checked with a flat 2D drawing
3. Mockups, then the 3D city for one repo
4. Timeline
5. Repo box, today's city, search, details, and share links
6. Gallery, Action, README, and launch

Each step ends with something that runs.

## Left to the builder

Layout algorithm (it must be deterministic and keep folders together), animation timing, state management, and test tools.

## Still open

- **Name.** "Git City" is taken by several projects. `repo-city`, `repopolis`, and `gitopolis` were unclaimed on npm on 2026-12-29. A name is needed before publishing, not before building.
- **License (call):** MIT.
