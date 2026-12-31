# Repo City

Repo City draws a GitHub repo as a wooden model city in 3D and replays its history.

**[Open Repo City](https://ynjg76.github.io/RepoCity/)**, or go straight to [the express repo](https://ynjg76.github.io/RepoCity/#/expressjs/express).

![The express repo as a wooden model city, with a timeline along the bottom](docs/images/express.png)

Folders are districts, and each file is a building. More lines make a taller building, and the color of the roof is the language. Drag the timeline, or press Play, to watch the city change from the first commit to the latest.

## See a repo

Open [the site](https://ynjg76.github.io/RepoCity/) and type the name of a public repo, such as `expressjs/express`.

You see today's city. For a replay, the site needs a history file, which comes from one of these places:

- **The repo's owner**, who has [turned on replay](#turn-on-replay-for-your-repo).
- **The gallery**, a list of well-known repos on the home page.
- **You.** You need Git, Node 22.12 or newer, and a clone of this repo. In a full clone of the repo that you want to see, run the command below. Then drop the `history.json.gz` that it writes on the page. The file is not uploaded anywhere. The clone needs an `origin` on github.com. Without one, add `--repo owner/name` to the command.

```sh
node path/to/RepoCity/action/repo-city.js
```

## Turn on replay for your repo

Add this file to your default branch as `.github/workflows/repo-city.yml`:

```yaml
name: Repo City

on:
  schedule:
    - cron: '23 4 * * 1' # Mondays at 04:23 UTC
  workflow_dispatch:

permissions:
  contents: write

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
      - uses: ynjg76/RepoCity@main
```

For the first run, open the Actions tab of your repo, choose Repo City, and press "Run workflow". After that it runs every week.

**This writes to your repo.** The Repo City action makes a branch named `repo-city` that holds one commit with one file, `history.json.gz`. Each run replaces that branch. The action changes no other branch, and it stops if a `repo-city` branch holds anything else.

- The file holds the path of every file that has been on the main line, its line counts, the hash and date of each commit, the repo's name, and the time the file was made. A file that was added and removed again inside a merged branch was never on the main line. The file holds no code, commit messages, or author names.
- `fetch-depth: 0` fetches the whole history, and `contents: write` allows the push. If a branch protection rule or ruleset covers all of your branches, make an exception for `repo-city`.
- `@main` always runs the newest version of the action. To choose the version yourself, replace `main` with the full hash of a commit in this repo.
- In a public repo, GitHub turns off scheduled workflows after 60 days without activity in the repo. You can turn the workflow on again in the Actions tab.

To remove it, delete the workflow file, then the branch:

```sh
git push origin --delete repo-city
```

## How it works

1. **The extractor** reads a clone with `git log` and writes the history file. It is what the action and the command above run.
2. **The core** reads that file and works out where every building stands, and how tall it is, at any commit.
3. **The site** draws the result with Three.js. It is a set of static files with no server of its own.

For a repo, the site looks in the gallery first, then for a `repo-city` branch. If it finds neither, it asks GitHub for today's list of files.

### Eras

Most files in an old repo are gone. The express repo has had 875 files, and 223 of them exist today. With a permanent plot for every file, most of the city would be empty land.

So the history is split into eras. During an era no building moves, and the plots of deleted files become parks. A new era starts when the plots outnumber the existing files by more than half, and by more than 40. The buildings then glide to new plots. Express has 8 eras, and marks on the timeline show where they begin.

## Speed

Measured in December 2026 on a MacBook with an Apple M3 and 8 GB of memory:

| Repo | Commits | Time to read the history | History file |
|---|---|---|---|
| express | 3,931 | 0.5 s | 147 KB |
| react | 15,132 | 10.6 s | 893 KB |

The time does not include cloning.

For the site, `npm run bench` opens react in Google Chrome and plays its whole history, which takes 20 seconds. It needs the gallery. These are the results of three runs on the same MacBook in Chrome 159, at 1440 by 900 with two pixels per point, on a 60 Hz screen, with a few other apps open:

| | |
|---|---|
| Median frame | 16.7 ms, as fast as a 60 Hz screen can show |
| 95% of frames | 17.6 ms or less |
| Longest frame | 33.4 ms |
| Frames that missed a refresh | 1 to 3 of about 1,190 in each run |
| Time until the city is drawn | 0.9 to 1.6 s |
| JavaScript | 180 KB compressed |

The time until the city is drawn is with an empty cache and a connection slowed down to 25 Mbit/s and 40 ms.

With a search and the whole list of languages open, a single frame of a replay sometimes takes longer, up to 150 ms.

## Limits

- Opening a repo by its name works for public repos only. A history file that you drop on the page can come from any repo.
- The history follows the first parent of each commit, so a merged branch appears as one step: its merge commit.
- A renamed file is taken down and built again.
- Without a history file, line counts are estimated from file sizes, and the site labels them "estimated".
- Without a login, GitHub's API answers 60 requests an hour from one address. Opening today's city takes one. Replays take none.
- A history can hold up to 200,000 files, and an era up to 30,000 plots.
- The site has not been tested in Firefox or Safari, or on a real phone.
- The GitHub Action has been tested on a Mac only, and has not run on GitHub yet.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The license is [MIT](LICENSE).
