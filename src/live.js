// Reads from GitHub what changed since data.js was made, each time the page is opened.
// The visitor needs no account. GitHub gives them 60 reads an hour then, shared with DRH Launcher on the
// same connection. Its search, the catalog and raw files do not count, so those carry most of the work,
// and what was read once is kept in the browser.
// build-data.js uses the rules at the top too, so both read a pull request the same way.
// The copy for phones holds this file inside its HTML, so closing tags are written with a \ here.
'use strict';
(() => {
  const INDEX = 'Tutez64/DRH-Mods-Index';
  const CATALOG = 'https://tutez64.github.io/DRH-Mods-Index/index.json';
  const API = 'https://api.github.com/';
  const RAW = 'https://raw.githubusercontent.com/';
  const SPARE = 20; // reads that are always left for DRH Launcher
  const MOST = 12; // pull requests read in full at once, the newest first
  const MINUTE = 60e3;

  // ---- Rules for reading a pull request ----

  const parse = text => {
    try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return null; }
  };

  // Pictures pasted in a comment have links that expire in minutes, so they become a note.
  const cleanHtml = html => (html || '')
    .replace(/<a [^>]*>\s*<img [^>]*>\s*<\/a>/g, '<em>[picture, see it on GitHub]<\/em>')
    .replace(/<img [^>]*>/g, '<em>[picture, see it on GitHub]<\/em>')
    .replace(/https:\/\/private-user-images[^"'\s<]*/g, '')
    .trim();

  // The bot's report also holds the whole source diff. Only the notes above it are kept.
  const notesOf = body => {
    const report = /## mods\/[^\n]*\n+```\n([\s\S]*?)\n```/.exec(body);
    return report && body.includes('<\!-- index-check -->') ? report[1] : '';
  };

  const versionsIn = paths => paths
    .map(p => /^mods\/([^/]+)\/([^/]+)\.json$/.exec(p)).filter(Boolean).map(m => ({ id: m[1], version: m[2] }));

  // state is open, closed or merged. decision is what the reviews ask for now.
  function statusOf({ state, approved, decision, resent }) {
    if (state === 'merged') return approved ? 'approved' : 'merged';
    if (state === 'closed') return 'closed';
    if (decision === 'APPROVED') return 'accepted';
    if (decision === 'CHANGES_REQUESTED') return resent ? 'resent' : 'changes';
    return 'waiting';
  }

  // What an entry or a mod.json says. Anybody can send one, so only plain texts and GitHub links are taken.
  const entryOf = json => {
    const entry = {};
    for (const key of ['name', 'author', 'description', 'source', 'api', 'drh']) if (json && typeof json[key] === 'string') entry[key] = json[key];
    if (!repoOf(entry.source)) delete entry.source;
    return entry;
  };
  const describe = (mod, entry) => {
    for (const key of ['name', 'author', 'description', 'source']) if (entry[key]) mod[key] = entry[key];
  };

  const isRelease = tag => /^v?\d+\.\d+\.\d+/.test(tag);
  const repoOf = url => {
    const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url || '');
    return m && { owner: m[1], name: m[2] };
  };

  // ---- What was read before, kept in the browser ----

  let memory = null; // for browsers that do not allow storage
  function load(base) {
    let kept = memory;
    try { kept = JSON.parse(localStorage.getItem('drh-tracker-live')) || memory; } catch { /* starts fresh */ }
    return kept && kept.base === base.generated ? kept : { base: base.generated, pulls: {}, repos: {} };
  }
  function save(kept) {
    memory = kept;
    try { localStorage.setItem('drh-tracker-live', JSON.stringify(kept)); } catch { /* memory has it */ }
  }

  // ---- Reading ----

  class Limited extends Error { constructor(until) { super('GitHub limit'); this.until = until; } }
  let left = 0, reset = 0; // reads left, and when GitHub gives new ones

  async function get(url, options) {
    const res = await fetch(url, options);
    if (res.status === 403 || res.status === 429) throw new Limited(res.headers.get('x-ratelimit-reset') * 1000 || reset);
    if (res.status === 404) return null; // deleted since
    if (!res.ok) throw new Error(res.status + ' ' + url);
    return res.json();
  }
  async function counted(path) {
    if (left <= SPARE) throw new Limited(reset);
    left--;
    return get(API + path, { headers: { Accept: 'application/vnd.github.full+json' } });
  }
  // Waits for all of them, so nothing that did arrive is lost, and only then says what went wrong.
  async function together(jobs) {
    const failed = (await Promise.allSettled(jobs)).find(job => job.status === 'rejected');
    if (failed) throw failed.reason;
  }
  // A small file of a repository, or nothing when it is not there
  const rawJson = async path => {
    try {
      const res = await fetch(RAW + path);
      return res.ok ? parse(await res.text()) : null;
    } catch { return null; }
  };

  async function readCatalog(kept) {
    const { entries } = await get(CATALOG, { cache: 'no-cache' });
    kept.catalog = entries.map(e => ({ ...entryOf(e), id: e.id, version: e.version, published: e.published, downloads: e.downloads, yanked: e.yanked }));
  }

  async function readLatest(kept) {
    if (kept.latest && Date.now() - kept.latest.at < 60 * MINUTE) return;
    const [drh, launcher] = await Promise.all(['Dungeon-Rampage-Haxe', 'DRH-Launcher']
      .map(name => counted(`repos/Tutez64/${name}/releases/latest`)));
    const trim = r => ({ version: r.tag_name.replace(/^v/i, ''), date: r.published_at, url: r.html_url });
    kept.latest = { at: Date.now(), drh: trim(drh), launcher: trim(launcher) };
  }

  const loginOf = user => (user ? user.login.replace(/\[bot\]$/, '') : 'ghost');
  const spoken = (kind, c) => ({ by: loginOf(c.user), at: c.submitted_at || c.created_at, url: c.html_url, kind, html: cleanHtml(c.body_html) });
  const WRITERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

  async function readPull(item, known, talk, code) {
    const at = `repos/${INDEX}/pulls/${item.number}`, open = item.state === 'open';
    // Only an open pull request can still get other files or commits.
    const [reviews, commits, files] = await Promise.all([
      counted(at + '/reviews?per_page=100'),
      open && counted(at + '/commits?per_page=100'),
      (open || !known) && counted(at + '/files?per_page=100'),
    ]);
    const more = { comments: [] };

    // The last word of each reviewer counts, as on GitHub.
    const words = new Map();
    let lastRequest = '';
    for (const r of reviews) {
      if (r.state === 'CHANGES_REQUESTED') lastRequest = r.submitted_at;
      if (r.state !== 'COMMENTED' && WRITERS.has(r.author_association)) words.set(loginOf(r.user), r.state);
      if (r.body_html || r.state !== 'COMMENTED') more.comments.push(spoken(r.state.toLowerCase(), r));
    }
    const asked = [...words.values()];
    more.approved = reviews.some(r => r.state === 'APPROVED');
    more.decision = ['CHANGES_REQUESTED', 'APPROVED'].find(state => asked.includes(state));

    if (open) {
      const last = commits.at(-1);
      more.resent = last.commit.committer.date > lastRequest;
      const runs = (await counted(`repos/${INDEX}/commits/${last.sha}/check-runs?per_page=100`)).check_runs;
      more.check = !runs.length ? '' : runs.some(r => r.status !== 'completed') ? 'pending'
        : runs.every(r => ['success', 'neutral', 'skipped'].includes(r.conclusion)) ? 'success' : 'failure';
    }
    if (files) {
      more.versions = versionsIn(files.filter(f => f.status !== 'removed').map(f => f.filename));
      await Promise.all(more.versions.map(async v => {
        const json = await rawJson(`${INDEX}/refs/pull/${item.number}/head/mods/${encodeURIComponent(v.id)}/${encodeURIComponent(v.version)}.json`);
        if (json) v.entry = entryOf(json);
      }));
    }
    const mine = (list, key) => list.filter(c => c[key].endsWith('/' + item.number));
    for (const c of mine(talk, 'issue_url')) {
      if (loginOf(c.user) !== 'github-actions') more.comments.push(spoken('comment', c));
      else if (notesOf(c.body)) more.checkNotes = notesOf(c.body);
    }
    for (const c of mine(code, 'pull_request_url')) {
      more.comments.push({ ...spoken('code', c), where: c.path + (c.line ? ', line ' + c.line : '') });
    }
    return more;
  }

  async function readPulls(base, kept) {
    // A little earlier than data.js, as making that takes a moment.
    const since = new Date(Date.parse(base.generated) - 10 * MINUTE).toISOString().slice(0, 19) + 'Z';
    const words = encodeURIComponent(`repo:${INDEX} is:pr updated:>=${since}`);
    const { items } = await get(`${API}search/issues?q=${words}&sort=updated&order=desc&per_page=100`);
    kept.at = new Date().toISOString();

    const changed = [];
    for (const i of items) {
      const before = kept.pulls[i.number];
      if (before && before.updated === i.updated_at && !before.old) continue;
      kept.pulls[i.number] = {
        updated: i.updated_at, number: i.number, title: i.title, url: i.html_url, by: loginOf(i.user), created: i.created_at,
        merged: i.pull_request.merged_at, closed: i.closed_at, more: before && before.more, old: true,
      };
      changed.push(i);
    }
    if (!changed.length) return;
    const ask = `?since=${since}&sort=updated&direction=desc&per_page=100`;
    const [talk, code] = await Promise.all([counted(`repos/${INDEX}/issues/comments${ask}`), counted(`repos/${INDEX}/pulls/comments${ask}`)]);
    await together(changed.slice(0, MOST).map(async item => {
      const more = await readPull(item, base.prs[item.number], [...talk].reverse(), code);
      Object.assign(kept.pulls[item.number], { more, old: undefined });
    }));
  }

  // The releases of one mod, with their downloads right now
  async function readRepo(mod, kept, age) {
    const repo = repoOf(mod.source), before = kept.repos[mod.id];
    if (!repo || (before && Date.now() - before.at < age)) return;
    const place = `${repo.owner}/${repo.name}`;
    const [list, head] = await Promise.all([counted(`repos/${place}/releases?per_page=100`), rawJson(place + '/HEAD/mod.json')]);
    const releases = await Promise.all((list || []).filter(r => !r.draft && isRelease(r.tag_name)).map(async r => {
      const version = r.tag_name.replace(/^v/, ''), old = mod.versions.find(v => v.version === version);
      const own = old && old.known ? null : await rawJson(`${place}/${encodeURIComponent(r.tag_name)}/mod.json`);
      return {
        version, preview: r.prerelease || undefined, released: r.published_at, url: r.html_url, notes: cleanHtml(r.body_html) || undefined,
        downloads: r.assets.filter(a => a.name.endsWith('.zip')).reduce((all, a) => all + a.download_count, 0),
        ...(own && { api: entryOf(own).api, drh: entryOf(own).drh, known: true }),
      };
    }));
    kept.repos[mod.id] = { at: Date.now(), releases, head: head && head.id === mod.id ? head.version : undefined };
  }

  // ---- Putting it together ----

  // data.js with everything on top that was read since. data.js itself stays as it is.
  function merge(base, kept) {
    const data = structuredClone(base);
    const mods = new Map(data.mods.map(m => [m.id, m]));
    const modOf = id => {
      if (!mods.has(id)) mods.set(id, { id, name: id, author: '', description: '', source: '', versions: [], prs: [] });
      return mods.get(id);
    };
    const versionOf = (mod, version) => {
      // The index takes only what is released on GitHub, so a version that is new here has a release.
      if (!mod.versions.some(v => v.version === version)) mod.versions.push({ version, git: true });
      return mod.versions.find(v => v.version === version);
    };

    for (const pull of Object.values(kept.pulls)) {
      const before = data.prs[pull.number], more = pull.more || {};
      const versions = more.versions ? more.versions.map(v => v.id + '/' + v.version) : before ? before.versions : [];
      if (!versions.length) continue; // not about a mod, or not read yet
      const state = pull.merged ? 'merged' : pull.closed ? 'closed' : 'open';
      // Without the reviews, what was known before still stands for as long as it is open.
      const status = pull.more ? statusOf({ state, ...more })
        : state === 'open' && before && !before.closed ? before.status
          : statusOf({ state, approved: before && ['accepted', 'approved'].includes(before.status) });
      const comments = new Map([...(before ? before.comments : []), ...(more.comments || [])].map(c => [c.url, c]));
      data.prs[pull.number] = {
        check: '', checkNotes: '', ...before,
        number: pull.number, title: pull.title, url: pull.url, by: pull.by, created: pull.created, merged: pull.merged, closed: pull.closed,
        status, versions, comments: [...comments.values()].sort((a, b) => a.at.localeCompare(b.at)),
        ...(more.check && { check: more.check }), ...(more.checkNotes && { checkNotes: more.checkNotes }),
      };
      for (const v of versions) versionOf(modOf(v.split('/')[0]), v.split('/')[1]);
      for (const { id, version, entry } of (more.versions || []).filter(v => v.entry)) {
        describe(modOf(id), entry);
        Object.assign(versionOf(modOf(id), version), { api: entry.api, drh: entry.drh, known: true });
      }
    }

    if (kept.catalog) {
      for (const mod of mods.values()) for (const v of mod.versions) v.catalog = v.yanked = undefined;
      for (const e of kept.catalog) {
        const mod = modOf(e.id), v = versionOf(mod, e.version);
        describe(mod, e);
        Object.assign(v, {
          api: e.api, drh: e.drh, known: true, catalog: true, yanked: e.yanked || undefined,
          released: v.released || e.published, downloads: Math.max(v.downloads || 0, e.downloads || 0), // they only ever grow
        });
      }
      const own = kept.catalog.filter(e => e.id === 'api' && !e.yanked && e.published > data.latest.api.date)
        .sort((a, b) => a.published.localeCompare(b.published)).at(-1);
      if (own) data.latest.api = { ...data.latest.api, version: own.version, date: own.published };
    }
    if (kept.latest) Object.assign(data.latest, { drh: kept.latest.drh, launcher: kept.latest.launcher });

    for (const [id, repo] of Object.entries(kept.repos)) {
      const mod = modOf(id);
      for (const r of repo.releases) {
        const v = versionOf(mod, r.version);
        Object.assign(v, r, { git: true, downloads: Math.max(v.downloads || 0, r.downloads), ...(v.known && { api: v.api, drh: v.drh }) });
      }
      if (repo.head) mod.head = repo.head;
    }

    // A pull request can drop a version for a newer one, which then belongs nowhere any more.
    const proposed = new Set(Object.values(data.prs).flatMap(p => p.versions));
    for (const mod of mods.values()) {
      mod.versions = mod.versions.filter(v => v.git || v.catalog || proposed.has(mod.id + '/' + v.version));
      mod.prs = Object.values(data.prs).filter(p => p.versions.some(v => v.startsWith(mod.id + '/'))).map(p => p.number);
    }
    data.mods = [...mods.values()].filter(m => m.versions.length);
    return data;
  }

  // Data as last seen in this browser, at once and without asking GitHub
  const known = base => merge(base, load(base));

  // Asks GitHub. wanted are the mods whose downloads are read too. Gives the data and how it went:
  // at is when GitHub last answered, limited is when it will answer again, failed says it could not be reached.
  let indexRead = 0;
  async function read(base, wanted) {
    const kept = load(base);
    let limited, failed = false;
    try {
      const { resources } = await get(API + 'rate_limit', { cache: 'no-store' });
      left = resources.core.remaining;
      reset = resources.core.reset * 1000;
      // One mod is always asked again. A whole profile costs a read for each mod, so it is kept for half an hour.
      const age = wanted.length === 1 ? MINUTE : 30 * MINUTE;
      // Opening or refreshing the page always asks for the index. Moving around in it does so once a minute.
      const index = async () => {
        if (Date.now() - indexRead < MINUTE) return;
        await together([readPulls(base, kept), readCatalog(kept)]);
        indexRead = Date.now();
      };
      const jobs = [index(), readLatest(kept), ...wanted.map(mod => readRepo(mod, kept, age))];
      for (const job of await Promise.allSettled(jobs)) {
        if (job.status !== 'rejected') continue;
        if (job.reason instanceof Limited) limited = new Date(job.reason.until || Date.now() + MINUTE).toISOString();
        else failed = true;
      }
      save(kept);
    } catch {
      failed = true;
    }
    return { data: merge(base, kept), at: kept.at, limited, failed };
  }

  const parts = { parse, cleanHtml, notesOf, versionsIn, statusOf, entryOf, describe, isRelease, repoOf, merge, known, read };
  if (typeof module === 'undefined') window.DRH_LIVE = parts;
  else module.exports = parts;
})();
