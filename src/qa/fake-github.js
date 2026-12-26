// A stand-in for GitHub, so the tests and the pictures give the same result on any day and use up no reads.
// It is put into the page before anything else runs. scene holds what GitHub should answer:
//   items, reviews, commits, runs, files, talk, code, releases, raw: the answers, nothing new when left out
//   catalog: the entries of the index, core: how many reads are left, down: no connection,
//   wait and slowCatalog: how slow it is
'use strict';
const fs = require('fs');
const path = require('path');

const readData = () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'data.js'), 'utf8');
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
};

// Runs inside the page
function fake(scene) {
  const asked = window.asked = []; // every address the page wanted
  const answer = (body, status = 200, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
  let core = scene.core ?? 60;
  window.fetch = async address => {
    const url = decodeURIComponent(String(address));
    asked.push(url);
    if (scene.slowCatalog && url.includes('/index.json')) await new Promise(done => setTimeout(done, scene.slowCatalog));
    if (scene.wait) await new Promise(done => setTimeout(done, scene.wait));
    if (scene.down) throw new TypeError('Failed to fetch');
    if (url.startsWith('https://tutez64.github.io/DRH-Mods-Index/index.json')) return answer({ entries: scene.catalog });
    if (url.startsWith('https://raw.githubusercontent.com/')) {
      const file = (scene.raw || {})[url.slice('https://raw.githubusercontent.com/'.length)];
      return file ? answer(file) : answer('', 404);
    }
    const path = url.slice('https://api.github.com/'.length);
    if (path === 'rate_limit') return answer({ resources: { core: { remaining: core, reset: scene.reset || 1800000000 } } });
    if (path.startsWith('search/issues')) return answer({ items: scene.items || [] });
    if (core-- <= 0) return answer({}, 403, { 'x-ratelimit-reset': '1800000000' });
    const number = (/\/pulls\/(\d+)\//.exec(path) || [])[1];
    const part = (name, key, none = []) => ((scene[name] || {})[key] || none);
    if (/\/pulls\/\d+\/reviews/.test(path)) return answer(part('reviews', number));
    if (/\/pulls\/\d+\/commits/.test(path)) return answer(part('commits', number));
    if (/\/pulls\/\d+\/files/.test(path)) return answer(part('files', number));
    if (/\/check-runs/.test(path)) return answer({ check_runs: part('runs', /commits\/(\w+)/.exec(path)[1]) });
    if (/\/issues\/comments/.test(path)) return answer(scene.talk || []);
    if (/\/pulls\/comments/.test(path)) return answer(scene.code || []);
    if (/\/releases\/latest/.test(path)) return answer(scene.latest[/repos\/[^/]+\/([^/]+)/.exec(path)[1]]);
    const repo = /^repos\/([^/]+\/[^/]+)\/releases/.exec(path);
    if (repo) return answer(part('releases', repo[1], null), part('releases', repo[1], null) ? 200 : 404);
    throw new Error('The stand-in for GitHub does not know ' + path);
  };
}

// What GitHub answers when nothing changed since data.js was made
function quiet(data) {
  const { drh, launcher } = data.latest;
  const release = (r, before = '') => ({ tag_name: before + r.version, published_at: r.date, html_url: r.url });
  return {
    latest: { 'Dungeon-Rampage-Haxe': release(drh, 'V'), 'DRH-Launcher': release(launcher, 'v') },
    catalog: data.mods.flatMap(m => m.versions.filter(v => v.catalog).map(v => ({
      id: m.id, name: m.name, author: m.author, description: m.description, source: m.source,
      version: v.version, api: v.api, drh: v.drh, published: v.released, downloads: v.downloads, yanked: v.yanked,
    }))),
  };
}

const scriptOf = scene => `(${fake})(${JSON.stringify(scene)})`;
module.exports = { readData, quiet, scriptOf };
