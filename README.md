# DRH Mods Tracker

**[Open the tracker](https://ricardo-bertolotti.github.io/DRH-Mods-Tracker/)**

A web page where Dungeon Rampage Haxe mod developers follow their mods in the [DRH Mods Index](https://github.com/Tutez64/DRH-Mods-Index). It opens with every mod, and a click on a developer shows only theirs. It is not a mod, so there is nothing to install.

![The mods of one developer](docs/pictures/profile.png)

For each mod it shows

- the newest version on GitHub, the one in the catalog and the one before it
- the API and DRH it uses, green when it covers the latest release and yellow when it does not
- downloads of the catalog version, of the one before it and of all versions together
- where its pull request stands, red when it was closed or needs changes, and the last comment from its reviews
- a star for your favorites and an icon that copies the mod's link, ready to paste in DRH Launcher

Click a mod for all its versions and all comments from its reviews. The page works on phones and computers, and reads the newest from GitHub each time you open or refresh it.

## Guide

The full guide is in [docs/GUIDE.md](docs/GUIDE.md), and as a [PDF](docs/GUIDE.pdf).

## Folders

| Folder | What it holds |
| --- | --- |
| `src` | The page itself |
| `src/tools` | Collects the data, shows the page on your computer, makes the phone copy, the pictures and the PDF |
| `src/qa` | Automatic tests of every page, table and button |
| `docs` | The guide |
| `mobile` | The whole page in one file, to open on a phone. Made by a tool, not kept on GitHub |

## On your computer

Needs Node 22 or newer, and the GitHub CLI for the data. In PowerShell

```powershell
$env:GH_TOKEN = gh auth token; node src/tools/build-data.js
node src/tools/serve.js
```

Then open `http://localhost:8766`. The tests run with `node src/qa/run.js`.

## License and credits

The code is under the [GPL 3.0](LICENSE).

Catalog data comes from the [DRH Mods Index](https://github.com/Tutez64/DRH-Mods-Index), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Mod names and texts belong to their authors, comments to the people who wrote them.
