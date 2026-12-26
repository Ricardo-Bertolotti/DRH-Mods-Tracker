// Collects everything the page shows into src/data.js.
// Run by the GitHub Action, or by hand: GH_TOKEN=<token> node src/tools/build-data.js
// Reads public data only and needs no packages (Node 22 or newer).
'use strict';
const fs = require('fs');
const path = require('path');

const TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const INDEX_OWNER = 'Tutez64';
const INDEX_REPO = 'DRH-Mods-Index';
const CATALOG_URL = 'https://tutez64.github.io/DRH-Mods-Index/index.json';

if (!TOKEN) {
  console.error('Set GH_TOKEN first.');
  process.exit(1);
}

const sleep = ms => new Promise(done => setTimeout(done, ms));

async function graphql(query, variables = {}) {
  for (let attempt = 1; ; attempt++) {
    let problem;
    try {
      const res = await fetch('https://api.github.com/graphql', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + TOKEN, 'User-Agent': 'drh-mods-tracker' },
        body: JSON.stringify({ query, variables }),
      });
      const json = await res.json();
      // A deleted repository gives NOT_FOUND beside the data of the others.
      const errors = (json.errors || []).filter(e => e.type !== 'NOT_FOUND');
      if (res.ok && json.data && !errors.length) return json.data;
      problem = res.status + ' ' + JSON.stringify(errors.length ? errors : json).slice(0, 400);
    } catch (e) {
      problem = e.message;
    }
    if (attempt === 4) throw new Error('GitHub: ' + problem);
    await sleep(attempt * 3000);
  }
}

function chunks(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// Six requests at a time: quick, and well inside GitHub's limits.
async function inParallel(groups, work) {
  const queue = [...groups];
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) await work(queue.shift());
  }));
}

const parse = text => {
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return null; }
};

// Pictures pasted in a comment have links that expire in minutes, so they become a note.
const cleanHtml = html => html
  .replace(/<a [^>]*>\s*<img [^>]*>\s*<\/a>/g, '<em>[picture, see it on GitHub]</em>')
  .replace(/<img [^>]*>/g, '<em>[picture, see it on GitHub]</em>')
  .replace(/https:\/\/private-user-images[^"'\s<]*/g, '')
  .trim();

async function pullRequests() {
  const numbers = [];
  let after = null;
  do {
    const page = (await graphql(`query($after: String) {
      repository(owner: "${INDEX_OWNER}", name: "${INDEX_REPO}") {
        pullRequests(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { number } }
      }
    }`, { after })).repository.pullRequests;
    numbers.push(...page.nodes.map(n => n.number));
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);

  const fields = `{
    number title url state createdAt mergedAt closedAt headRefOid reviewDecision
    author { login }
    files(first: 30) { nodes { path } }
    commits(last: 1) { nodes { commit { committedDate statusCheckRollup { state } } } }
    reviews(first: 50) { nodes {
      state submittedAt url bodyHTML author { login }
      comments(first: 50) { nodes { path line createdAt url bodyHTML author { login } } }
    } }
    comments(first: 60) { nodes { createdAt url body bodyHTML author { login } } }
  }`;
  const all = [];
  await inParallel(chunks(numbers, 10), async group => {
    const data = await graphql(`{ repository(owner: "${INDEX_OWNER}", name: "${INDEX_REPO}") {
      ${group.map(n => `p${n}: pullRequest(number: ${n}) ${fields}`).join('\n')}
    } }`);
    all.push(...Object.values(data.repository));
  });
  return all.sort((a, b) => b.number - a.number);
}

const login = node => (node.author ? node.author.login : 'ghost');

function trimPullRequest(pr) {
  const versions = pr.files.nodes
    .map(f => /^mods\/([^/]+)\/([^/]+)\.json$/.exec(f.path))
    .filter(Boolean)
    .map(m => ({ id: m[1], version: m[2] }));

  const comments = [];
  let checkNotes = '';
  for (const c of pr.comments.nodes) {
    if (login(c) === 'github-actions') {
      // The bot's report also holds the whole source diff. Only the notes above it are kept.
      const report = /## mods\/[^\n]*\n+```\n([\s\S]*?)\n```/.exec(c.body);
      if (report && c.body.includes('<!-- index-check -->')) checkNotes = report[1];
      continue;
    }
    comments.push({ by: login(c), at: c.createdAt, url: c.url, kind: 'comment', html: cleanHtml(c.bodyHTML) });
  }
  let lastRequest = '';
  for (const r of pr.reviews.nodes) {
    if (r.state === 'PENDING') continue;
    if (r.state === 'CHANGES_REQUESTED') lastRequest = r.submittedAt;
    const html = cleanHtml(r.bodyHTML);
    if (html || r.state !== 'COMMENTED') {
      comments.push({ by: login(r), at: r.submittedAt, url: r.url, kind: r.state.toLowerCase(), html });
    }
    for (const c of r.comments.nodes) {
      comments.push({
        by: login(c), at: c.createdAt, url: c.url, kind: 'code',
        where: c.path + (c.line ? ', line ' + c.line : ''), html: cleanHtml(c.bodyHTML),
      });
    }
  }
  comments.sort((a, b) => a.at.localeCompare(b.at));

  const last = pr.commits.nodes[0] && pr.commits.nodes[0].commit;
  const approved = pr.reviews.nodes.some(r => r.state === 'APPROVED');
  let status = 'waiting';
  if (pr.state === 'MERGED') status = approved ? 'approved' : 'merged';
  else if (pr.state === 'CLOSED') status = 'closed';
  else if (pr.reviewDecision === 'APPROVED') status = 'accepted';
  else if (pr.reviewDecision === 'CHANGES_REQUESTED') {
    status = last && last.committedDate > lastRequest ? 'resent' : 'changes';
  }

  return {
    number: pr.number, title: pr.title, url: pr.url, by: login(pr), status,
    created: pr.createdAt, merged: pr.mergedAt, closed: pr.closedAt, oid: pr.headRefOid,
    check: last && last.statusCheckRollup ? last.statusCheckRollup.state.toLowerCase() : '',
    checkNotes, versions, comments,
  };
}

// The entries of versions that are not in the catalog, read from their pull requests.
async function readEntries(wanted) {
  const found = new Map();
  await inParallel(chunks(wanted, 40), async group => {
    const fields = group.map((w, i) =>
      `e${i}: object(expression: ${JSON.stringify(`${w.oid}:mods/${w.id}/${w.version}.json`)}) { ... on Blob { text } }`);
    const data = await graphql(`{ repository(owner: "${INDEX_OWNER}", name: "${INDEX_REPO}") { ${fields.join('\n')} } }`);
    group.forEach((w, i) => {
      const blob = data.repository['e' + i];
      const entry = blob && blob.text && parse(blob.text);
      if (entry) found.set(w.id + '/' + w.version, entry);
    });
  });
  return found;
}

const repoOf = url => {
  const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url || '');
  return m && { owner: m[1], name: m[2] };
};

async function readRepositories(sources) {
  const out = {};
  await inParallel(chunks(sources.filter(repoOf), 5), async group => {
    const fields = group.map((url, i) => {
      const r = repoOf(url);
      return `r${i}: repository(owner: ${JSON.stringify(r.owner)}, name: ${JSON.stringify(r.name)}) {
        modJson: object(expression: "HEAD:mod.json") { ... on Blob { text } }
        releases(first: 100, orderBy: {field: CREATED_AT, direction: DESC}) { nodes {
          tagName isDraft isPrerelease publishedAt url descriptionHTML
          releaseAssets(first: 10) { nodes { name downloadCount } }
          tagCommit { file(path: "mod.json") { object { ... on Blob { text } } } }
        } }
      }`;
    });
    const data = await graphql(`{ ${fields.join('\n')} }`);
    group.forEach((url, i) => { out[url] = data['r' + i]; });
  });
  return out;
}

async function platform() {
  const repo = (key, name) => `${key}: repository(owner: "${INDEX_OWNER}", name: "${name}") { latestRelease { tagName publishedAt url } }`;
  const data = await graphql(`{
    ${repo('drh', 'Dungeon-Rampage-Haxe')}
    ${repo('api', 'DRH-Mod-API')}
    ${repo('launcher', 'DRH-Launcher')}
  }`);
  const out = {};
  for (const key of Object.keys(data)) {
    const r = data[key].latestRelease;
    out[key] = { version: r.tagName.replace(/^v/i, ''), date: r.publishedAt, url: r.url };
  }
  return out;
}

async function main() {
  const res = await fetch(CATALOG_URL);
  if (!res.ok) throw new Error('Catalog: ' + res.status);
  const catalog = await res.json();

  const latestAsked = platform();
  const prs = (await pullRequests()).map(trimPullRequest).filter(pr => pr.versions.length);
  const inCatalog = new Set(catalog.entries.map(e => e.id + '/' + e.version));
  const proposed = new Map();
  for (const pr of prs) {
    for (const v of pr.versions) {
      const key = v.id + '/' + v.version;
      if (!inCatalog.has(key) && !proposed.has(key)) proposed.set(key, { ...v, oid: pr.oid });
    }
  }
  const proposedEntries = await readEntries([...proposed.values()]);

  const mods = new Map();
  const modOf = id => {
    if (!mods.has(id)) mods.set(id, { id, name: id, author: '', description: '', source: '', versions: new Map(), prs: [] });
    return mods.get(id);
  };
  const versionOf = (mod, version) => {
    if (!mod.versions.has(version)) mod.versions.set(version, { version });
    return mod.versions.get(version);
  };
  const describe = (mod, entry) => {
    for (const key of ['name', 'author', 'description', 'source']) if (entry[key]) mod[key] = entry[key];
  };

  // Proposed entries first, so what the catalog says wins.
  for (const [key, entry] of proposedEntries) {
    const mod = modOf(key.split('/')[0]);
    describe(mod, entry);
    Object.assign(versionOf(mod, entry.version), { api: entry.api, drh: entry.drh, known: true });
  }
  for (const e of catalog.entries) {
    const mod = modOf(e.id);
    describe(mod, e);
    Object.assign(versionOf(mod, e.version), {
      api: e.api, drh: e.drh, known: true, catalog: true, released: e.published, downloads: e.downloads,
      yanked: e.yanked || undefined,
    });
  }
  for (const pr of prs) {
    for (const v of pr.versions) {
      const mod = modOf(v.id);
      versionOf(mod, v.version);
      if (!mod.prs.includes(pr.number)) mod.prs.push(pr.number);
    }
  }

  const repos = await readRepositories([...new Set([...mods.values()].map(m => m.source))]);
  for (const mod of mods.values()) {
    const repo = repos[mod.source];
    if (!repo) continue;
    for (const r of repo.releases.nodes) {
      if (r.isDraft || !/^v?\d+\.\d+\.\d+/.test(r.tagName)) continue;
      const v = versionOf(mod, r.tagName.replace(/^v/, ''));
      const zips = r.releaseAssets.nodes.filter(a => a.name.endsWith('.zip'));
      v.git = true;
      v.preview = r.isPrerelease || undefined;
      v.released = r.publishedAt;
      v.url = r.url;
      v.downloads = zips.reduce((sum, a) => sum + a.downloadCount, 0);
      v.notes = cleanHtml(r.descriptionHTML || '') || undefined;
      if (!v.catalog) {
        const file = r.tagCommit && r.tagCommit.file;
        const own = file && file.object && file.object.text && parse(file.object.text);
        if (own) Object.assign(v, { api: own.api, drh: own.drh, known: true });
      }
    }
    const head = repo.modJson && repo.modJson.text && parse(repo.modJson.text);
    if (head && head.id === mod.id) mod.head = head.version;
  }

  const data = {
    generated: new Date().toISOString(),
    latest: await latestAsked,
    mods: [...mods.values()].map(m => ({ ...m, versions: [...m.versions.values()] })),
    prs: Object.fromEntries(prs.map(({ oid, versions, ...pr }) => [pr.number, { ...pr, versions: versions.map(v => v.id + '/' + v.version) }])),
  };
  // "<" is escaped so no text can end the script early.
  const js = 'window.DRH_DATA = ' + JSON.stringify(data).replace(/</g, '\\u003c') + ';\n';
  fs.writeFileSync(path.join(__dirname, '..', 'data.js'), js);
  console.log(`data.js: ${data.mods.length} mods, ${prs.length} pull requests, ${Math.round(js.length / 1024)} KB`);
}

main().catch(e => {
  console.error(e.message);
  process.exit(1);
});
