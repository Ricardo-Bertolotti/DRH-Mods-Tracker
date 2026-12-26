# DRH Mods Tracker guide

DRH Mods Tracker is a web page where the developers of Dungeon Rampage Haxe (DRH) mods follow their mods in the [DRH Mods Index](https://github.com/Tutez64/DRH-Mods-Index). It needs no account and nothing to install.

The first part is for anybody who uses the page. The second part is for whoever changes it.

# Using the page

## The header

| Part | What it does |
| --- | --- |
| DRH Mods Tracker | Opens all mods, the start page |
| All mods | Opens every mod of every developer. The page starts here |
| All developers | Opens the list of developers, from A to Z |
| Search | Takes a GitHub user or a profile link. It lists every developer from A to Z and puts the matches first |
| Show mods | Opens the profile of the developer in the search |

The button of the page you are on is blue. On a profile or a mod both are gray, and both are ways back. The line below has links to DRH, the API, DRH Launcher, the index, both guides by Tutez and the license, with the newest versions and their dates.

## The pages

| Page | What it shows | Address ending |
| --- | --- | --- |
| All mods | Every mod of every developer | nothing, or `#/` |
| Developers | Everybody with a mod, with their totals and their latest release | `#/all_developers` |
| Profile | The mods of one developer, also those they sent as a collaborator | `#/github-user` |
| Mod | All versions, pull requests and review comments of one mod | `#/github-user/mod_id` |

An address can be saved or sent, and it opens the same page again.

![A profile on a computer, without the comments column](pictures/profile.png)

## The table of mods

| Column | Meaning |
| --- | --- |
| Star | Puts the mod at the top of the list. Favorites shows only these |
| Copy | Copies the link of the mod, ready to paste where DRH Launcher adds a mod from a link |
| Mod | The name, and below it the owner or the collaborators |
| Released | When the newest version came out on GitHub |
| Git | The newest version on GitHub |
| Catalog | The version players get now, with its downloads |
| Previous | The version before that one, with its downloads |
| Total downloads | All versions together |
| API and DRH | What the newest version uses |
| Pull request | The newest pull request in the index and where it stands |
| Comments from reviews | The last comment |

Developer, Best version and Index check start hidden. Turn them on under Columns.

## Colors

| Color | Meaning |
| --- | --- |
| Green | The mod covers the latest API or DRH, or its pull request was approved or merged |
| Yellow | The mod uses an older API or DRH, or its pull request waits for a review |
| Red | The pull request needs changes or was closed |

## Finding and sorting

- The tabs show the mods of one status, with how many there are.
- The search looks for words in the table.
- The lists beside it filter by API and DRH, by catalog, and by developer or role.
- A click on a heading sorts by that column, and a second click turns the order around.
- Clear filters takes away the search, the filters and the sorting in one click.
- Columns hides, shows and moves the columns. Back to default brings the usual ones back.

Favorites and columns are kept in your browser only. Another browser or phone starts without them.

## How new the data is

Each time you open or refresh the page, it asks GitHub what is new. That takes a second or two, and the table changes only when there is something new.

| What | How new it is |
| --- | --- |
| Pull requests, reviews and comments | Read when you open the page |
| Versions in the catalog | Read when you open the page |
| Downloads and releases on a mod | Read when you open the mod |
| Downloads and releases on a profile | Read when you open the profile, at most every half hour |
| Downloads on All mods and Developers | From the last collection of everything, a few times a day |

The bottom of the page says when GitHub was read, and when all downloads were counted.

GitHub answers a visitor without an account 60 times an hour, and DRH Launcher uses the same answers. The page keeps what it has read and always leaves 20 for the launcher. When they run out, the bottom of the page says from what time it can read again, and the page shows what it knew before.

## On a phone

The page follows the width of the screen. A table that does not fit turns into blocks, one for each row, and sorting moves to a list above them.

![A profile on a phone](pictures/phone-profile.png)

To try it on a phone without internet, send the file `mobile/DRH-Mods-Tracker.html` to the phone and open it in a browser. It is the whole page in one file, with the data of the day it was made. With internet it reads the newest too.

# Changing the page

## Folders

| Path | What it holds |
| --- | --- |
| `src/index.html` | The frame of the page |
| `src/style.css` | How it looks |
| `src/app.js` | Everything it does |
| `src/live.js` | Reads what is new from GitHub when the page is opened |
| `src/data.js` | The data, made by a tool and never edited by hand |
| `src/tools/build-data.js` | Collects the data from the catalog and GitHub |
| `src/tools/serve.js` | Shows the page on your computer |
| `src/tools/one-file.js` | Makes the copy for phones |
| `src/tools/make-pictures.js` | Makes the pictures of the README and this guide |
| `src/tools/make-pdf.js` | Makes the PDF of this guide |
| `src/tools/browser.js` | Drives Edge or Chrome for the tests, the pictures and the PDF |
| `src/qa/run.js` | The automatic tests |
| `src/qa/fake-github.js` | Plays GitHub during the tests, so they need no internet |
| `src/qa/results/` | The report and pictures of the last test run |
| `docs/` | This guide, as `GUIDE.md` and `GUIDE.pdf` |
| `mobile/` | The copy for phones |
| `.github/workflows/` | The GitHub Action that refreshes the data and publishes the page |

The page is plain HTML, CSS and JavaScript, with no libraries. The tools need Node 22 or newer and no packages.

## Commands

Run these in the project folder, in PowerShell. Only the first one needs the GitHub CLI.

| Job | Command |
| --- | --- |
| Refresh the data | `$env:GH_TOKEN = gh auth token; node src/tools/build-data.js` |
| Open the page on `http://localhost:8766` | `node src/tools/serve.js` |
| Run the tests | `node src/qa/run.js` |
| Run only some groups of tests | `node src/qa/run.js live safety` |
| Make the copy for phones | `node src/tools/one-file.js` |
| Make the pictures | `node src/tools/make-pictures.js` |
| Make the PDF of this guide | `node src/tools/make-pdf.js` |

After a change, make the copy for phones first and then run the tests.

## Automatic tests

The tests open the page in Edge or Chrome without a window, use it like a person would, and compare what it shows with `data.js`. A run takes less than 20 seconds.

| Group | What is checked |
| --- | --- |
| Data | Every mod has an id of its own and a link the launcher takes, and nothing private is inside |
| Start page and search | All mods first, developers from A to Z, right totals, valid latest releases, the search list |
| Every page | Each profile and each mod opens with the right name, versions and comments, and the header buttons work |
| Sorting and filters | Every column of every table in both directions, Clear filters, tabs, lists and search |
| Buttons | The copy icon on every mod, the star, Columns, and what is kept after a reload |
| Screen sizes | Five pages at 24 widths from 320 to 3840, with nothing cut off, and the centered header |
| Safety | Harmful code in a comment stays plain text, and the page asks nobody but GitHub for anything |
| Live from GitHub | New reviews, mods and downloads show up, nothing is read twice, and the page works when GitHub is away or its answers run out |
| Phone copy | The one-file copy works in a page without storage |

The end of the run says how many checks passed. `src/qa/results/report.md` lists them all, with pictures of the main pages beside it. A failed check ends the run with an error.

## Where the data comes from

`build-data.js` reads the public catalog of the index, its pull requests with their reviews, and the releases of each mod's repository. A developer is on the page when they own a mod or sent a pull request for one. The page shows `data.js` at once.

Then `live.js` asks GitHub what changed since `data.js` was made and puts it on top. It uses GitHub's search, the catalog and raw files first, because these do not count toward the 60 answers an hour. It reads a pull request in full only when it has changed, and keeps the result in the browser. Both files read a pull request by the same rules, which are at the top of `live.js`.

## Publishing

The GitHub Action runs on every push to `main`, by hand from the Actions tab, and on a timer. The timer asks for every half hour, but GitHub often waits several hours. That is fine, as the page reads what is new by itself. It collects the data and publishes the page on GitHub Pages. On a push or a run by hand it also tests the page, and publishes nothing when a check fails.

GitHub pauses timed Actions after 60 days without a commit. If the date of the downloads at the bottom of the page gets old, open the Actions tab and enable the Pages workflow again.
