# Contributing

## Setup

You need Git and Node 22.12 or newer.

```sh
npm ci
npm run dev
```

## Tests

```sh
npm run typecheck
npm test            # unit tests
npm run coverage    # unit tests; src/core and src/extractor must stay at 80% or more
npm run build
npm run e2e         # browser tests
```

The browser tests need Playwright's Chromium, which `npx playwright install chromium` downloads. If they time out on a busy machine, run `npm run e2e -- --workers=2`.

## The action

The GitHub Action runs `action/repo-city.js`, which is built from `src/extractor` and `src/core` and committed. After a change there, or to the version of Vite, build it again and commit the result:

```sh
npm run build:cli
```

A unit test fails while the file is out of date. Do not edit it by hand.

`action/publish.sh` puts the history file on the `repo-city` branch. It has to work with Bash 3.2, which macOS ships.

## Add a repo to the gallery

1. Add its `owner/name` to `gallery.json`.
2. Run `npm run verify -- owner/name`. It clones the repo and compares the extracted history with what git holds. There should be 0 mismatches.
3. Run `npm run gallery`, then `npm run dev`, and look at the city. The first command clones every repo in the list. The files that it builds in `public/gallery` are not committed.

## Publish the site

GitHub Pages serves the `gh-pages` branch, which holds a copy of `dist` and an empty `.nojekyll` file. Nothing updates it by itself: run `npm run gallery` and `npm run build`, then replace what is on that branch.

## Commit messages

`<type>: <description>`, such as `fix: keep focus in the language list on resize`. The types are feat, fix, refactor, docs, test, chore, perf, and ci.
