// Automatic tests of the whole page: node src/qa/run.js
// Words behind it run only the groups that hold one of them: node src/qa/run.js live safety
// Opens the page in a real browser without a window, uses it like a person would, and compares
// what it shows with data.js. Results and pictures go to src/qa/results. GitHub is played by fake-github.js.
// A failed check ends the run with an error, so the GitHub Action publishes nothing then.
'use strict';
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const { openBrowser } = require('../tools/browser.js');
const { serve } = require('../tools/serve.js');
const oneFile = require('../tools/one-file.js');
const { readData, quiet, scriptOf } = require('./fake-github.js');

const SOURCE = path.join(__dirname, '..');
const RESULTS = path.join(__dirname, 'results');
const text = fs.readFileSync(path.join(SOURCE, 'data.js'), 'utf8');
const data = readData();
const QUIET = quiet(data);

// ---- What the page should show, worked out here on its own ----

const ownerOf = mod => (/github\.com\/([^/]+)/.exec(mod.source) || [])[1] || '';
const expected = new Map(); // developer in small letters -> { name, mods }
for (const mod of data.mods) {
  const senders = mod.prs.map(n => data.prs[n].by);
  for (const name of new Set([ownerOf(mod), ...senders].filter(Boolean))) {
    const key = name.toLowerCase();
    if (!expected.has(key)) expected.set(key, { name, mods: new Set() });
    expected.get(key).mods.add(mod.id);
  }
}
const downloads = data.mods.reduce((all, mod) => all + mod.versions.reduce((sum, v) => sum + (v.downloads || 0), 0), 0);
const longest = [...data.mods].sort((a, b) => b.versions.length - a.versions.length)[0];
const talked = [...data.mods].sort((a, b) => comments(b) - comments(a))[0];
function comments(mod) { return mod.prs.reduce((sum, n) => sum + data.prs[n].comments.length, 0); }
const busiest = [...expected.values()].sort((a, b) => b.mods.size - a.mods.size)[0];
const addressOf = mod => `#/${ownerOf(mod)}/${mod.id}`;

// ---- The checks ----

const results = [];
const working = new AsyncLocalStorage(); // the group a check belongs to, as all groups run at the same time
function check(name, good, detail) {
  results.push({ group: working.getStore(), name, good: Boolean(good), detail: good || detail === undefined ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail) });
  if (!good) console.log(`FAILED  ${working.getStore()}, ${name}  ${results.at(-1).detail}`);
}
const same = (name, real, wanted) => check(name, JSON.stringify(real) === JSON.stringify(wanted), `shows ${JSON.stringify(real)}, expected ${JSON.stringify(wanted)}`);

// Small helpers that live inside the page during the tests
const HELPERS = `
  window.all = (what, from = document) => [...from.querySelectorAll(what)];
  window.one = (what, from = document) => from.querySelector(what);
  window.wait = ms => new Promise(done => setTimeout(done, ms));
  window.seen = node => Boolean(node && node.offsetWidth);
  window.go = async hash => {
    if (location.hash === hash) return;
    const changed = new Promise(done => addEventListener('hashchange', done, { once: true }));
    location.hash = hash;
    await changed;
    await wait(0);
  };
  window.settled = async () => {
    const until = Date.now() + 5000;
    do await wait(10); while (one('#foot').textContent.includes('Reading the newest') && Date.now() < until);
    if (Date.now() >= until) throw new Error('The page never finished reading from GitHub');
  };
  window.rowsOf = css => all(css + ' tbody tr').map(row => row.textContent).join('~');
`;

async function checkData() {
  check('has mods and pull requests', data.mods.length > 0 && Object.keys(data.prs).length > 0);
  check('every mod id is there once', new Set(data.mods.map(m => m.id)).size === data.mods.length);
  same('every mod has a link that DRH Launcher takes', data.mods.filter(m => !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(m.source)).map(m => m.id), []);
  same('every pull request of a mod is there', data.mods.flatMap(m => m.prs).filter(n => !data.prs[n]), []);
  check('every date can be read', data.mods.every(m => m.versions.every(v => !v.released || !Number.isNaN(Date.parse(v.released)))));
  check('no passwords or private links', !/gh[opsu]_\w{20}|github_pat_|[?&]jwt=/.test(text));
}

// Opens the page. scene is what GitHub answers, nothing new when left out.
async function start(page, url, scene = QUIET, settle = true) {
  if (page.scene) await page.call('Page.removeScriptToEvaluateOnNewDocument', { identifier: page.scene });
  page.scene = (await page.call('Page.addScriptToEvaluateOnNewDocument', { source: scriptOf(scene) })).identifier;
  await page.open(url);
  await page.call('Runtime.evaluate', { expression: HELPERS });
  if (settle) await page.run(() => settled());
}

async function checkStart(page, home) {
  await start(page, home);
  const buttons = `() => all('.controls .button').filter(seen).map(b => b.textContent + (b.getAttribute('aria-current') === 'page' ? ' lit' : ''))`;
  same('opens on All mods', [await page.run(() => one('h1').textContent), await page.run(buttons)], ['All mods', ['All mods lit', 'All developers']]);
  await page.run(() => go('#/all_developers'));
  same('All developers has its own page', await page.run(buttons), ['All mods', 'All developers lit']);
  const shown = await page.run(() => ({
    names: all('.devs .main a').map(a => a.textContent),
    mods: all('.devs tbody tr').map(row => Number(row.cells[2].textContent)),
    total: one('.summary').innerText.match(/Total downloads\s+([\d,]+)/)[1],
    links: all('.devs tbody tr').map(row => one('td:last-child a', row)?.hash || ''),
  }));
  const az = [...expected.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  same('lists every developer from A to Z', shown.names, az.map(d => d.name));
  same('counts the mods of each', shown.mods, az.map(d => d.mods.size));
  same('adds up all downloads', shown.total, downloads.toLocaleString('en-US'));
  check('links each latest release to a mod', shown.links.every(l => data.mods.some(m => l.endsWith('/' + m.id))), shown.links);

  const picker = await page.run(async () => {
    const box = one('#user');
    box.focus(); box.onfocus();
    const names = () => all('#users li > :first-child').map(n => n.firstChild.textContent);
    const everybody = names();
    box.value = 'ric'; box.oninput();
    const typed = names();
    box.value = 'https://github.com/' + everybody[1];
    one('#pick').requestSubmit();
    await wait(50);
    return { everybody, typed: typed.length, first: typed[0], opened: one('h1').firstChild.textContent };
  });
  same('the search list is A to Z', picker.everybody, az.map(d => d.name));
  same('the search list keeps everybody while typing', picker.typed, az.length);
  check('what matches comes first', /ric/i.test(picker.first), picker.first);
  same('takes a GitHub profile link', picker.opened, az[1].name);

  const nobody = await page.run(async () => { await go('#/nobody-has-this-name'); return one('.top .warn')?.textContent || ''; });
  check('says when a developer has no mods', nobody.includes('nobody-has-this-name'), nobody);
}

async function checkEveryPage(page, home) {
  await start(page, home);
  const people = [...expected.values()].map(d => [d.name, d.mods.size]);
  same('every profile opens with all its mods', await page.run(async list => {
    const wrong = [];
    for (const [name, mods] of list) {
      await go('#/' + name);
      const rows = all('.mods tbody tr').length;
      if (one('h1').firstChild.textContent !== name || rows !== mods) wrong.push([name, rows, mods]);
    }
    return wrong;
  }, people), []);
  same('every mod opens with all its versions and comments', await page.run(async list => {
    const wrong = [];
    for (const [address, name, versions, said] of list) {
      await go(address);
      const rows = all('.versions tbody tr').length, words = all('.comments tbody tr:not(.more)').length;
      if (one('h1').firstChild.textContent !== name || rows !== versions || words !== said) wrong.push([address, rows, versions, words, said]);
    }
    return wrong;
  }, data.mods.map(m => [addressOf(m), m.name, m.versions.length, comments(m)])), []);

  const header = await page.run(async (profile, mod) => {
    const buttons = () => all('.controls .button').filter(seen).map(b => b.textContent + (b.getAttribute('aria-current') === 'page' ? ' lit' : ''));
    await go('#/' + profile);
    const onProfile = buttons();
    await go(mod);
    const back = one('.top .button').textContent;
    one('.top .button').click();
    await wait(50);
    const afterBack = one('h1').firstChild.textContent;
    one('#all-developers').click();
    await wait(50);
    const home = one('h1').textContent;
    one('#all-mods').click();
    await wait(50);
    const onAll = [one('h1').textContent, all('.mods tbody tr').length, ...buttons()];
    one('.mods .main a').click();
    await wait(50);
    const backToAll = one('.top .button').textContent;
    one('.top .button').click();
    await wait(50);
    return { onProfile, back, afterBack, home, onAll, backToAll, again: one('h1').textContent };
  }, ownerOf(longest), addressOf(longest));
  same('a profile keeps both buttons, and none is lit', header.onProfile, ['All mods', 'All developers']);
  same('a mod has the button back to the profile', [header.back, header.afterBack], ['← Back to profile mods', ownerOf(longest)]);
  same('All developers opens the developers', header.home, 'Developers');
  same('All mods lists every mod', header.onAll, ['All mods', data.mods.length, 'All mods lit', 'All developers']);
  same('a mod opened from All mods goes back there', [header.backToAll, header.again], ['← Back to all mods', 'All mods']);
}

async function checkTables(page, home) {
  await start(page, home);
  const places = [
    ['Developers', '#/all_developers', '.devs'], ['All mods', '#/', '.mods'], ['a profile', '#/' + busiest.name, '.mods'],
    ['Versions', addressOf(longest), '.versions'], ['Comments', addressOf(talked), '.comments'],
  ];
  for (const [name, address, css] of places) {
    const { columns, wrong } = await page.run(async (hash, table) => {
      await go(hash);
      const usual = rowsOf(table), wrong = [], reset = one(table + ' .reset');
      const heads = () => all(table + ' thead th button');
      const read = cell => {
        const date = one('time', cell);
        if (date) return Date.parse(date.getAttribute('datetime'));
        const plain = cell.textContent.trim();
        return /^#?[\d,]+$/.test(plain) ? Number(plain.replace(/[#,]/g, '')) : undefined;
      };
      for (let i = 0; i < heads().length; i++) {
        for (const clicks of [1, 2]) {
          for (let k = 0; k < clicks; k++) heads()[i].click();
          const head = heads()[i].closest('th'), sorted = head.getAttribute('aria-sort');
          if (!sorted.endsWith('ending')) wrong.push([head.innerText, 'not marked as sorted']);
          // Numbers and dates can be read back from the cells of that column.
          const x = head.getBoundingClientRect().left;
          const values = all(table + ' tbody tr').map(row => [...row.cells].find(c => Math.abs(c.getBoundingClientRect().left - x) < 2)).filter(Boolean).map(read);
          if (values.length && !values.includes(undefined)) {
            const order = [...values].sort((a, b) => (sorted === 'ascending' ? a - b : b - a));
            if (String(order) !== String(values)) wrong.push([head.innerText, sorted, 'wrong order']);
          }
          if (reset.disabled && rowsOf(table) !== usual) wrong.push([head.innerText, 'Clear filters is off']);
          reset.click();
          if (rowsOf(table) !== usual || !reset.disabled) wrong.push([head.innerText, 'Clear filters did not bring back the usual order']);
        }
      }
      return { columns: heads().length, wrong };
    }, address, css);
    check(`${name}: all ${columns} columns sort both ways and clear`, columns > 4 && !wrong.length, wrong);
  }

  const filters = await page.run(async () => {
    await go('#/');
    const rows = () => all('.mods tbody tr:not(.more)').length, reset = one('.mods .reset'), wrong = [];
    const total = rows(), tabs = all('.mods .tabs button');
    let sum = 0;
    for (const tab of tabs) {
      tab.click();
      const said = Number(one('.count', tab).textContent);
      if (rows() !== said) wrong.push([tab.textContent, rows()]);
      if (tab !== tabs[0]) sum += said;
    }
    reset.click();
    let tried = 0;
    for (const list of all('.mods .pick select')) {
      for (let i = 1; i < list.options.length; i++) {
        list.selectedIndex = i; list.onchange(); tried++;
        if (!one('.mods .shown').textContent.startsWith(rows() + ' of ' + total)) wrong.push([list.options[i].text, rows()]);
      }
      reset.click();
      if (rows() !== total) wrong.push('Clear filters left ' + rows());
    }
    const name = all('.mods .main a')[5].textContent, box = one('.mods .box input');
    box.value = name.toUpperCase(); box.oninput();
    const found = all('.mods tbody .main > a').map(a => a.textContent);
    one('.mods .clear').click();
    const cleared = rows();
    box.value = 'zzzz no such mod'; box.oninput();
    const nothing = one('.mods .empty')?.textContent;
    reset.click();
    return { total, sum, tried, wrong, finds: found.includes(name), cleared, nothing };
  });
  same('the status tabs add up to all mods', filters.sum, filters.total);
  check(`all ${filters.tried} filter choices count right`, filters.tried > 10 && !filters.wrong.length, filters.wrong);
  check('the search finds a mod by name', filters.finds);
  same('the X brings all mods back', filters.cleared, filters.total);
  same('says when nothing matches', filters.nothing, 'Nothing matches these filters.');
}

async function checkButtons(page, home) {
  await start(page, home);
  // The real clipboard of this computer stays as it is: the page only gets a stand-in.
  const copied = await page.run(async () => {
    await go('#/');
    const texts = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { texts.push(t); } } });
    for (const button of all('.mods .copy')) button.click();
    await wait(50);
    const first = one('.mods .copy');
    const told = first.getAttribute('data-tip');
    navigator.clipboard.writeText = async () => { throw new Error('not allowed'); };
    let other = '';
    document.execCommand = () => { other = document.activeElement.value; return true; };
    first.click();
    await wait(50);
    delete document.execCommand;
    return { texts, told, other, address: location.hash };
  });
  const wanted = data.mods.map(m => m.source).sort();
  same('every copy icon copies the link of its mod', [...copied.texts].sort(), wanted);
  same('says that the link is copied', copied.told, 'Link copied');
  same('copies also where the browser blocks the usual way', copied.other, copied.texts[0]);
  same('a click on the icon does not open the mod', copied.address, '#/');

  await page.size(1440, 900);
  await start(page, home + '#/' + busiest.name);
  const at = await page.run(() => ['.mods .copy', '#clear-user'].map(what => {
    const r = one(what).getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }));
  await page.mouse(...at[0]);
  same('the copy icon says what it does', await page.run(() => {
    const note = getComputedStyle(one('.mods .copy'), '::after');
    return [note.display, note.content];
  }), ['block', '"Click here to copy the mod link"']);
  await page.mouse(...at[1]);
  check('the X stays when the mouse is over it', await page.run(() => one('#clear-user').matches(':hover') && getComputedStyle(one('#clear-user')).backgroundImage.startsWith('url')));

  const kept = await page.run(async () => {
    const third = all('.mods tbody tr')[2], name = one('.main a', third).textContent;
    one('.star', third).click();
    const top = one('.mods .main a').textContent;
    one('details.menu summary').click();
    all('details.menu li').find(li => li.innerText.trim().startsWith('Previous')).querySelector('input').click();
    return { name, top };
  });
  same('a star moves the mod to the top', kept.top, kept.name);
  await start(page, home + '#/' + busiest.name);
  const later = await page.run(async () => {
    const heads = () => all('.mods thead th').map(th => th.innerText.replace(/\s+/g, ' ').trim());
    const top = one('.mods .main a').textContent, without = heads();
    one('details.menu summary').click();
    one('details.menu .panel > button').click();
    const back = heads();
    one('.star').click();
    return { top, hidden: !without.includes('Previous'), back: back.includes('Previous') };
  });
  same('favorites and columns are kept after a reload', [later.top, later.hidden], [kept.name, true]);
  check('Back to default brings the column back', later.back);
}

async function checkSizes(page, home, pictures) {
  const addresses = ['#/', '#/all_developers', '#/' + busiest.name, addressOf(longest), addressOf(talked)];
  const widths = [320, 344, 360, 375, 390, 412, 480, 600, 700, 701, 768, 820, 912, 1024, 1100, 1180, 1280, 1366, 1440, 1536, 1720, 1920, 2560, 3840];
  const wrong = [];
  await start(page, home);
  for (const width of widths) {
    await page.size(width, 900, width < 500);
    wrong.push(...await page.run(async (list, w) => {
      const bad = [];
      for (const address of list) {
        await go(address);
        await wait(30);
        const root = document.documentElement;
        if (root.scrollWidth > root.clientWidth) bad.push([w, address, 'page', root.scrollWidth - root.clientWidth]);
        for (const cell of all('td, th')) {
          if (seen(cell) && cell.scrollWidth - cell.clientWidth > 2) { bad.push([w, address, cell.innerText.slice(0, 30), cell.scrollWidth - cell.clientWidth]); break; }
        }
      }
      return bad;
    }, addresses, width));
  }
  check(`nothing is cut off at ${widths.length} widths from ${widths[0]} to ${widths.at(-1)}`, !wrong.length, wrong.slice(0, 6));

  const middle = [];
  for (const width of [960, 1100, 1280, 1440, 1920]) {
    await page.size(width, 900);
    middle.push(...await page.run(async list => {
      const off = [];
      for (const address of list) {
        await go(address);
        const r = one('.controls').getBoundingClientRect(), space = document.documentElement.clientWidth;
        if (Math.abs(r.left + r.width / 2 - space / 2) > 2) off.push([space, address, r.left + r.width / 2]);
      }
      return off;
    }, ['#/', '#/' + busiest.name]));
  }
  same('the search stands in the middle of the header', middle, []);

  const live = await page.run(async () => { await go('#/'); return one('.mods').classList.contains('stacked'); });
  await page.size(800, 900);
  await new Promise(done => setTimeout(done, 100));
  const small = await page.run(() => one('.mods').classList.contains('stacked'));
  same('tables turn into blocks while the window gets smaller', [live, small], [false, true]);

  for (const [name, width, height, address] of pictures) {
    await page.size(width, height, width < 500);
    await start(page, home + address);
    await page.picture(path.join(RESULTS, name + '.png'));
  }
}

async function checkSafety(page, home) {
  await start(page, home);
  const harm = await page.run(async (address, number) => {
    const bad = '<p onclick="window.harm=1">hello<script>window.harm=1</scr' + 'ipt><img src=x onerror="window.harm=1">' +
      '<a href="javascript:window.harm=1">link</a><svg onload="window.harm=1"></svg><iframe srcdoc="x"></iframe></p>';
    window.DRH_DATA.prs[number].comments[0].html = bad;
    await go(address);
    await settled();
    const words = all('.comments .text').map(n => n.innerHTML).find(html => html.includes('hello'));
    return { words, harmed: Boolean(window.harm) };
  }, addressOf(talked), talked.prs.find(n => data.prs[n].comments.length));
  same('harmful comments are shown as plain text', harm, { words: '<p>hellolink</p>', harmed: false });
  same('links to other sites open in a new tab', await page.run(async list => {
    const wrong = new Set();
    for (const address of list) {
      await go(address);
      for (const a of all('a')) if (a.origin !== location.origin && (a.target !== '_blank' || a.rel !== 'noopener')) wrong.add(a.href);
    }
    return [...wrong];
  }, ['#/', '#/all_developers', addressOf(longest)]), []);
  same('asks nobody but GitHub for anything', [...page.requests, ...await page.run(() => window.asked)].filter(url =>
    !/^(http:\/\/127\.0\.0\.1:|data:|about:|blob:|https:\/\/(api\.github\.com|raw\.githubusercontent\.com|tutez64\.github\.io)\/)/.test(url)), []);
}

// What the page reads from GitHub each time it is opened
async function checkLive(page, home) {
  // A mod whose newest version has a pull request that is done
  const parts = v => v.split('.').map(Number);
  const newer = (a, b) => parts(b.version).reduce((diff, n, i) => diff || n - (parts(a.version)[i] || 0), 0);
  const newest = mod => mod.versions.filter(v => v.git).sort(newer)[0];
  const pullOf = mod => mod.prs.map(n => data.prs[n]).find(p => newest(mod) && p.versions.includes(mod.id + '/' + newest(mod).version));
  const done = p => p && ['approved', 'merged'].includes(p.status);
  const mod = data.mods.find(m => done(pullOf(m)) && m.prs.every(n => !/waiting|changes|resent|accepted/.test(data.prs[n].status)));
  const pull = pullOf(mod), NOW = '2030-01-02T03:04:05Z', before = mod.versions.reduce((all, v) => all + (v.downloads || 0), 0);
  const tutez = { user: { login: 'Tutez64' }, author_association: 'OWNER' };
  const item = (number, more) => ({
    number, title: 'QA', html_url: 'https://github.com/Tutez64/DRH-Mods-Index/pull/' + number, user: { login: 'Qa-New-Dev' },
    state: 'open', created_at: NOW, updated_at: NOW, closed_at: null, pull_request: { merged_at: null }, ...more,
  });
  const commit = sha => [{ sha, commit: { committer: { date: '2030-01-01T00:00:00Z' } } }];
  const file = (id, version) => [{ status: 'added', filename: `mods/${id}/${version}.json` }];
  const place = (number, id, version) => `Tutez64/DRH-Mods-Index/refs/pull/${number}/head/mods/${id}/${version}.json`;
  const repo = mod.source.split('/').slice(3).join('/');
  const news = {
    ...QUIET,
    items: [item(99999), item(99998), item(pull.number, { user: { login: pull.by } })],
    reviews: { [pull.number]: [{ ...tutez, state: 'CHANGES_REQUESTED', submitted_at: NOW, html_url: pull.url + '#pullrequestreview-1', body_html: '<p>QA asks for this<script>window.harm=1</script></p>' }] },
    commits: { 99999: commit('aaa'), 99998: commit('bbb'), [pull.number]: commit('ccc') },
    runs: { aaa: [{ status: 'completed', conclusion: 'success' }], bbb: [{ status: 'completed', conclusion: 'failure' }] },
    files: { 99999: file('qa_new_mod', '1.0.0'), 99998: file('qa_odd_mod', '1.0.0'), [pull.number]: file(mod.id, newest(mod).version) },
    raw: {
      [place(99999, 'qa_new_mod', '1.0.0')]: { name: 'QA New Mod', author: 'QA', description: 'New', source: 'https://github.com/Qa-New-Dev/QA', api: '1.8.0', drh: '21' },
      [place(99998, 'qa_odd_mod', '1.0.0')]: { name: { odd: 1 }, author: 5, source: 'javascript:window.harm=1', api: 3, drh: [] },
    },
    talk: [{ ...tutez, issue_url: 'https://api.github.com/x/issues/99999', html_url: 'https://github.com/x#1', created_at: NOW, body: '', body_html: '<p>QA says hello</p>' }],
    releases: { [repo]: [
      { tag_name: 'v99.0.0', published_at: NOW, html_url: mod.source + '/releases/tag/v99.0.0', body_html: '', assets: [{ name: 'a.zip', download_count: 1000 }] },
    ] },
  };
  const read = () => page.run(id => ({
    mods: all('.mods tbody tr').map(row => [one('.main a', row).textContent, one('.badge', row).textContent, (one('.cut', row) || one('td:last-child', row)).textContent]),
    counted: window.asked.filter(url => url.startsWith('https://api.github.com/repos/')).length,
    harm: Boolean(window.harm) || all('a').some(a => a.protocol === 'javascript:'),
    foot: one('#foot').textContent,
  }));
  const rowOf = (seen, name) => (seen.mods.find(r => r[0] === name) || []).slice(1);

  await start(page, home, { ...QUIET, wait: 150 }, false);
  same('is there at once and stays as it is when nothing is new', await page.run(async () => {
    const table = one('.mods table'), rows = all('.mods tbody tr').length;
    await settled();
    return [rows, table === one('.mods table'), one('#foot .warn') === null];
  }), [data.mods.length, true, true]);

  await start(page, home, news);
  const first = await read();
  same('shows a new review with its comment', rowOf(first, mod.name), ['Changes requested', 'QA asks for this']);
  same('shows a mod that was just sent', rowOf(first, 'QA New Mod'), ['Pending review', 'QA says hello']);
  await page.run(() => go('#/Qa-New-Dev/qa_odd_mod'));
  await page.run(() => settled());
  const odd = await page.run(() => [one('h1').firstChild.textContent, Boolean(window.harm) || all('a').some(a => a.protocol === 'javascript:')]);
  same('an odd mod.json does no harm', [rowOf(first, 'qa_odd_mod')[0], first.harm, ...odd, first.mods.length], ['Pending review', false, 'qa_odd_mod', false, data.mods.length + 2]);
  same('its developer has a profile', await page.run(async () => { await go('#/Qa-New-Dev'); return [one('h1').firstChild.textContent, all('.mods tbody tr').length]; }), ['Qa-New-Dev', 2]);
  const own = await page.run(async address => {
    await go(address);
    await settled();
    return one('.summary').innerText.replace(/\s+/g, ' ');
  }, addressOf(mod));
  same('asks for the index once while moving around', await page.run(() => window.asked.filter(url => url.includes('/search/')).length), 1);
  check('a mod counts its downloads and finds a new release', own.includes('Git 99.0.0') && own.includes(`Total downloads ${(before + 1000).toLocaleString('en-US')}`), own);

  await start(page, home, news);
  const again = await read();
  check('reads only once what stays the same', first.counted > 5 && again.counted === 0, [first.counted, again.counted]);
  await start(page, home, { ...QUIET, down: true });
  const away = await read();
  same('keeps the last answer when GitHub is away', [away.mods.length, rowOf(away, mod.name)[0], away.foot.includes('could not be reached')], [data.mods.length + 2, 'Changes requested', true]);

  const fresh = async scene => { await page.run(() => localStorage.clear()); await start(page, home, scene); return read(); };
  const closed = item(pull.number, { state: 'closed', closed_at: NOW });
  const late = { ...QUIET.catalog.find(e => e.id === mod.id), id: 'qa_late_mod', name: 'QA Late Mod' };
  const poor = await fresh({ ...news, items: [closed], catalog: [...QUIET.catalog, late], slowCatalog: 150, core: 20, reset: Date.parse('2030-01-01T10:20:00') / 1000 });
  same('leaves 20 reads for DRH Launcher and still shows the status', [poor.counted, rowOf(poor, mod.name)[0], poor.foot.includes('Try again after 10:20.')], [0, 'Closed', true]);
  const few = await fresh({ ...news, core: 24 });
  same('a slow catalog still arrives then', poor.mods.length, data.mods.length + 1);
  same('stops in the middle when the reads run out', [few.counted, few.mods.length >= data.mods.length], [4, true]);
  const nothing = await fresh({ ...QUIET, down: true });
  same('works without any connection', nothing.mods.length, data.mods.length);

  await page.run(() => localStorage.clear());
  await start(page, home, { ...news, wait: 100 }, false);
  same('an answer does not disturb who is typing', await page.run(async name => {
    const box = one('.mods .box input');
    box.focus(); box.value = name; box.oninput(); box.setSelectionRange(1, 2);
    await settled();
    const now = one('.mods .box input');
    return [now !== box, document.activeElement === now, now.value, now.selectionStart, all('.mods tbody .main > a').map(a => a.textContent).includes(name)];
  }, mod.name), [true, true, mod.name, 1, true]);
}

// The one-file copy, in a page without storage and without a site, like on a phone
async function checkPhoneFile(page) {
  if (fs.existsSync(oneFile.target)) {
    check('the copy in the mobile folder is the newest', fs.readFileSync(oneFile.target, 'utf8') === oneFile.pack(), 'Run node src/tools/one-file.js');
  }
  const folder = fs.mkdtempSync(path.join(RESULTS, 'phone-'));
  fs.writeFileSync(path.join(folder, 'index.html'), oneFile.pack());
  const server = await serve(folder, 0, { 'Content-Security-Policy': 'sandbox allow-scripts allow-popups' });
  await page.size(390, 844, true);
  await start(page, `http://127.0.0.1:${server.address().port}/`);
  const used = await page.run(async profile => {
    let storage = true;
    try { localStorage.length; } catch { storage = false; }
    await go('#/' + profile);
    const star = all('.star')[1];
    star.click();
    return { storage, mods: all('.mods tbody tr').length, stars: all('.star[aria-pressed="true"]').length, wide: document.documentElement.scrollWidth - innerWidth };
  }, busiest.name);
  same('the one-file copy works without storage', used, { storage: false, mods: busiest.mods.size, stars: 1, wide: 0 });
  server.close();
  fs.rmSync(folder, { recursive: true });
}

// ---- Run ----

(async () => {
  const began = Date.now();
  fs.rmSync(RESULTS, { recursive: true, force: true });
  fs.mkdirSync(RESULTS, { recursive: true });
  const server = await serve(SOURCE, 0);
  const home = `http://127.0.0.1:${server.address().port}/`;
  const browser = await openBrowser();
  const pictures = [
    ['all-mods', 1440, 900, '#/'], ['developers', 1440, 900, '#/all_developers'], ['profile', 1440, 900, '#/' + busiest.name], ['mod', 1440, 900, addressOf(longest)],
    ['phone-all-mods', 390, 844, '#/'], ['phone-developers', 390, 844, '#/all_developers'], ['phone-profile', 390, 844, '#/' + busiest.name], ['phone-mod', 390, 844, addressOf(longest)],
  ];
  const steps = [
    ['Data', checkData], ['Start page and search', checkStart], ['Every page', checkEveryPage], ['Sorting and filters', checkTables],
    ['Buttons', checkButtons], ['Screen sizes', (page, url) => checkSizes(page, url, pictures)], ['Safety', checkSafety], ['Live from GitHub', checkLive], ['Phone copy', checkPhoneFile],
  ].filter(([name]) => process.argv.length < 3 || process.argv.slice(2).some(word => name.toLowerCase().includes(word.toLowerCase())));
  await Promise.all(steps.map(([name, work]) => working.run(name, async () => {
    const page = await browser.openPage();
    try {
      await page.size(1440, 900);
      await work(page, home);
    } catch (error) {
      check('runs to its end', false, error.message);
    }
    same('no errors in the browser', page.problems, []);
    console.log('Done    ' + name);
  })));
  await browser.close();
  server.close();

  const failed = results.filter(r => !r.good);
  const seconds = Math.round((Date.now() - began) / 1000);
  const lines = ['# Test results', '', `${results.length - failed.length} of ${results.length} checks passed in ${seconds} seconds.`, ''];
  for (const [name] of steps) {
    lines.push('## ' + name, '', '| Check | Result |', '| --- | --- |');
    for (const r of results.filter(o => o.group === name)) lines.push(`| ${r.name} | ${r.good ? 'Passed' : 'FAILED ' + r.detail.replaceAll('|', '/')} |`);
    lines.push('');
  }
  fs.writeFileSync(path.join(RESULTS, 'report.md'), lines.join('\n'));
  console.log(`${results.length - failed.length} of ${results.length} checks passed in ${seconds} seconds. Report in src/qa/results/report.md`);
  process.exitCode = failed.length ? 1 : 0;
})();
