'use strict';
(() => {
  const REVIEWER = 'Tutez64';
  const HEX = 'https://github.com/Tutez64/';
  const base = window.DRH_DATA; // from data.js
  let data; // the same with what GitHub said since
  const page = document.getElementById('page');
  const userInput = document.getElementById('user');

  // ---- Small helpers ----

  // Builds an element. Children are strings or elements, so no text is ever read as HTML.
  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === undefined || value === false) continue;
      if (key.startsWith('on')) node[key] = value;
      else node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...children.flat(3).filter(c => c || c === 0));
    return node;
  }

  const link = (href, ...children) => el('a', { href, target: '_blank', rel: 'noopener' }, children);
  const tinted = (tone, text) => el('span', { class: tone }, text);
  const none = (text = 'None') => tinted('soft', text);

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const two = n => String(n).padStart(2, '0');
  const day = iso => {
    const d = new Date(iso);
    return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  };
  const time = iso => {
    const d = new Date(iso);
    return el('time', { datetime: iso }, el('span', null, day(iso)), ' ', `${two(d.getHours())}:${two(d.getMinutes())}`);
  };
  const count = n => n.toLocaleString('en-US');
  const plural = (n, word) => `${count(n)} ${word}${n === 1 ? '' : 's'}`;
  const sum = (list, of) => list.reduce((total, item) => total + (of(item) || 0), 0);

  // Below 0 when a is the older version. A missing part counts as 0, so 1.8 equals 1.8.0.
  function compareVersions(a, b) {
    const x = a.split(/[.-]/), y = b.split(/[.-]/);
    for (let i = 0; i < 3; i++) {
      const diff = (parseInt(x[i], 10) || 0) - (parseInt(y[i], 10) || 0);
      if (diff) return diff;
    }
    return 0;
  }

  // Where the browser does not allow storage, choices last until the page is closed.
  const memory = new Map();
  const store = {
    get(key) { try { return localStorage.getItem('drh-tracker-' + key); } catch { return memory.get(key) || null; } },
    set(key, value) { try { localStorage.setItem('drh-tracker-' + key, value); } catch { memory.set(key, value); } },
  };

  // Comments come from GitHub already cleaned. Only plain text tags are kept here all the same.
  const KEEP = new Set(('P BR UL OL LI CODE PRE STRONG B EM I DEL BLOCKQUOTE H1 H2 H3 H4 H5 H6 HR ' +
    'TABLE THEAD TBODY TR TH TD DETAILS SUMMARY SUB SUP').split(' '));
  const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'SVG', 'MATH']);
  function richText(html) {
    const copy = (from, to) => {
      for (const node of from.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) to.append(node.data);
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const tag = node.tagName.toUpperCase();
        if (DROP.has(tag)) continue;
        let target = to;
        if (tag === 'A' && /^https?:\/\//i.test(node.getAttribute('href') || '')) {
          target = link(node.getAttribute('href'));
          to.append(target);
        } else if (KEEP.has(tag)) {
          target = document.createElement(tag);
          to.append(target);
        }
        copy(node, target);
      }
    };
    const box = el('div', { class: 'text' });
    copy(new DOMParser().parseFromString(html, 'text/html').body, box);
    return box;
  }

  // ---- What the data says about a mod ----

  // In the order they sort: what needs work first.
  const STATUS = {
    changes: ['Changes requested', 'bad'],
    unsent: ['Not submitted', 'warn'],
    resent: ['Changes sent', 'warn'],
    waiting: ['Pending review', 'warn'],
    accepted: ['Approved, not merged yet', 'good'],
    approved: ['Approved', 'good'],
    merged: ['Merged', 'good'],
    closed: ['Closed', 'bad'],
    none: ['No pull request', ''],
  };
  const OPEN = new Set(['accepted', 'waiting', 'resent', 'changes']);
  const rankOf = status => Object.keys(STATUS).indexOf(status);
  const badge = status => el('span', { class: 'badge ' + STATUS[status][1] }, STATUS[status][0]);

  const minor = version => version.split('.').slice(0, 2).join('.');

  // "18-21", "19,20" or "21"
  const drhRanges = drh => String(drh).split(',').map(part => {
    const [low, high = low] = part.split('-').map(n => parseInt(n, 10));
    return [low, high];
  });

  function apiOf(mod, v) {
    if (mod.id === 'api' || !v.known || !v.api) return { text: '–', value: '', tone: 'soft' };
    const behind = compareVersions(minor(v.api), minor(data.latest.api.version)) < 0;
    return { text: v.api, value: v.api, behind, tone: behind ? 'warn' : 'good' };
  }

  function drhOf(v) {
    if (!v.known) return { text: '–', value: '', tone: 'soft' };
    if (!v.drh) return { text: 'Any', value: Infinity, tone: 'good' };
    const ranges = drhRanges(v.drh), latest = parseInt(data.latest.drh.version, 10);
    const behind = !ranges.some(([low, high]) => latest >= low && latest <= high);
    return { text: v.drh, value: Math.max(...ranges.map(r => r[1])), behind, tone: behind ? 'warn' : 'good' };
  }

  const pullsOf = (mod, version) => mod.pulls.filter(p => p.versions.includes(mod.id + '/' + version));
  const versionsOf = (mod, pull) => pull.versions.filter(v => v.startsWith(mod.id + '/')).map(v => v.split('/')[1]);
  const inReview = mod => OPEN.has(mod.status);
  const behind = mod => Boolean(mod.api.behind || mod.drh.behind);
  const used = item => el('span', { class: item.tone, title: item.behind ? 'Not the latest' : undefined }, item.text);

  function prepare(mod) {
    mod.owner = (/github\.com\/([^/]+)/.exec(mod.source) || [])[1] || '';
    mod.pulls = mod.prs.map(n => data.prs[n]).sort((a, b) => b.number - a.number);
    mod.collaborators = [...new Set(mod.pulls.map(p => p.by))].filter(by => by.toLowerCase() !== mod.owner.toLowerCase());
    mod.versions.sort((a, b) => compareVersions(b.version, a.version));
    mod.git = mod.versions.find(v => v.git);
    [mod.current, mod.previous] = mod.versions.filter(v => v.catalog && !v.yanked);
    mod.newest = mod.git || mod.current || mod.versions[0];
    mod.downloads = sum(mod.versions, v => v.downloads);
    mod.best = mod.versions.reduce((a, b) => ((b.downloads || 0) > ((a && a.downloads) || 0) ? b : a), undefined);

    // The pull request that tells where the newest version stands.
    mod.pull = mod.pulls.find(p => OPEN.has(p.status)) || pullsOf(mod, mod.newest.version)[0];
    mod.status = mod.pull ? mod.pull.status : mod.newest.catalog ? 'none' : 'unsent';
    mod.said = mod.pull ? mod.pull.comments.filter(c => c.by === REVIEWER && c.html) : [];

    mod.api = apiOf(mod, mod.newest);
    mod.drh = drhOf(mod.newest);
    mod.date = mod.newest.released || (mod.pull && mod.pull.created) || '';
  }

  const developers = new Map();
  function gatherDevelopers() {
    developers.clear();
    const add = (name, mod) => {
      const key = name.toLowerCase();
      if (!developers.has(key)) developers.set(key, { name, nicks: new Set(), mods: new Set() });
      developers.get(key).mods.add(mod);
      return developers.get(key);
    };
    for (const mod of data.mods) {
      if (mod.owner) add(mod.owner, mod).nicks.add(mod.author);
      mod.collaborators.forEach(name => add(name, mod));
    }
    for (const dev of developers.values()) {
      dev.nick = [...dev.nicks].filter(n => n && n !== dev.name).join(', ');
      dev.mods = [...dev.mods];
    }
  }
  const byName = () => [...developers.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

  // Accepts a user name, @name, a profile or repository link, or the nick used in mod.json.
  const nameIn = typed => {
    const fromLink = /github\.com\/([^/?#\s]+)/i.exec(typed);
    return fromLink ? fromLink[1] : typed.trim().replace(/^@/, '');
  };
  function findDeveloper(typed) {
    const name = nameIn(typed).toLowerCase();
    return developers.get(name) ||
      [...developers.values()].find(d => [...d.nicks].some(nick => nick.toLowerCase() === name));
  }

  const pathTo = (user, mod) => '#/' + encodeURIComponent(user) + (mod ? '/' + mod.id : '');
  const DEVELOPERS = 'all_developers'; // GitHub allows no _ in user names, so this is never one of them
  const homeOf = mod => mod.owner || mod.collaborators[0] || mod.author; // whose profile a mod opens in
  const person = name => el('a', { href: pathTo(name) }, name);
  const people = names => names.map((name, i) => [i ? ', ' : '', person(name)]);

  // ---- The table every page uses ----

  const COMPARE = {
    text: (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }),
    date: (a, b) => (a < b ? -1 : a > b ? 1 : 0),
    number: (a, b) => (a === b ? 0 : a - b),
    rank: (a, b) => a - b,
    version: compareVersions,
  };
  const ORDER = {
    text: ['A to Z', 'Z to A'],
    date: ['Oldest first', 'Newest first'],
    number: ['Lowest first', 'Highest first'],
    rank: ['Open work first', 'Finished first'],
    version: ['Oldest first', 'Newest first'],
  };
  // The first click on a heading starts at A or at open work, else at the highest or newest.
  const startsDown = kind => kind !== 'text' && kind !== 'rank';
  const looks = new Map(); // how each table was last sorted, searched and filtered

  // Tables turn into blocks when their columns no longer fit, at any window size or zoom.
  const ruler = document.querySelector('.bar'); // as wide as the page
  let fits = []; // one for each table on the page

  function searchBox(label, text, onchange) {
    const input = el('input', {
      type: 'text', placeholder: label, 'aria-label': label, autocomplete: 'off', spellcheck: 'false',
      oninput: () => onchange(input.value),
    });
    input.value = text;
    return el('div', { class: 'box' }, input, el('button', {
      type: 'button', class: 'clear', 'aria-label': 'Clear', title: 'Clear',
      onclick() { input.value = ''; onchange(''); input.focus(); },
    }));
  }

  // The player's own choice of columns: which ones show, and in what order.
  // A unit is one column, or the columns that share a group.
  const unitOf = c => c.group || c.name || c.title;
  function columnChoice(columns, key) {
    const units = [...new Set(columns.filter(c => !c.fixed).map(unitOf))];
    let saved = [];
    try { saved = JSON.parse(store.get(key)) || []; } catch { /* starts fresh */ }
    const kept = saved.filter(s => units.includes(s.name));
    return [...kept, ...units.filter(u => !kept.some(s => s.name === u)).map(name => ({ name, on: !columns.find(c => unitOf(c) === name).off }))];
  }

  function columnMenu(columns, key, rebuild) {
    const list = el('ul');
    const fill = () => {
      const choice = columnChoice(columns, key);
      const save = () => { store.set(key, JSON.stringify(choice)); fill(); rebuild(); };
      const move = (i, step, label) => el('button', {
        type: 'button', class: 'plain', 'aria-label': `Move ${choice[i].name} ${label}`, title: 'Move ' + label,
        disabled: !choice[i + step],
        onclick() {
          const [item] = choice.splice(i, 1);
          choice.splice(i + step, 0, item);
          save();
          const again = list.children[i + step].querySelectorAll('button');
          const same = again[step < 0 ? 0 : 1];
          (same.disabled ? again[step < 0 ? 1 : 0] : same).focus();
        },
      }, step < 0 ? '↑' : '↓');
      list.replaceChildren(...choice.map((item, i) => {
        const check = el('input', { type: 'checkbox', onchange() { item.on = check.checked; save(); list.children[i].querySelector('input').focus(); } });
        check.checked = item.on;
        return el('li', null, el('label', null, check, item.name), move(i, -1, 'up'), move(i, 1, 'down'));
      }));
    };
    fill();
    return el('details', { class: 'menu' }, el('summary', null, 'Columns'),
      el('div', { class: 'panel' }, list,
        el('button', { type: 'button', onclick() { store.set(key, ''); fill(); rebuild(); } }, 'Back to default')));
  }

  // columns: title, kind and value(row) to sort by, cell(row) to show. Optional: group, a heading
  // over neighbours; name, the full name used on phones; css, with left for text that is not centered;
  // fixed, always shown in its place; off, hidden until the player asks for it; extra, left out on phones.
  // size is the least width a column needs. Spare width is shared by size, times grow where a column has it.
  // sort: [column title or name, down]. open(row) gives the address a click on the row goes to.
  // tabs: [name, test] shown as tabs with counts. picks: [name, [[option, test], ...]] shown as lists.
  // toggle: [name, test], one button. more(row) gives content that a button shows under the row.
  // arrange: where the player's choice of columns is stored.
  function dataTable({ key, css, rows, columns: all, sort, word, search, tabs, picks = [], toggle, first, open, more, empty, arrange }) {
    const nameOf = c => c.name || c.title;
    if (more && rows.some(more)) all = [...all, { title: 'Notes', size: 76, fixed: 'end', cell: row => more(row) && moreButton(row) }];
    if (!looks.has(key)) looks.set(key, { by: sort[0], down: sort[1], text: '', tab: 0, picks: {}, toggle: false });
    const look = looks.get(key);
    const opened = new Set();
    const lines = new Map(); // row -> its <tr>, made once
    const root = el('div', { class: 'list ' + css });
    const widthOf = list => sum(list, c => c.size);
    let columns = all, table, body;

    function moreButton(row) {
      const button = el('button', {
        type: 'button', class: 'plain', 'aria-expanded': 'false',
        onclick() {
          if (!opened.delete(row)) opened.add(row);
          button.textContent = opened.has(row) ? 'Hide' : 'Show';
          button.setAttribute('aria-expanded', String(opened.has(row)));
          draw();
        },
      }, 'Show');
      return button;
    }

    // A line between columns, a clearer one where a group starts and ends. The star belongs to the name beside it.
    const cssOf = (c, i, more) => [
      i && columns[i - 1].css !== 'fav' ? (c.group !== columns[i - 1].group ? 'edge' : 'line') : '',
      /\bleft\b/.test(c.css) && !more ? 'left' : '', c.extra ? 'extra' : '', more || (c.css === 'fav' && 'fav'),
    ].filter(Boolean).join(' ') || undefined;

    const lineOf = row => {
      if (!lines.has(row)) {
        lines.set(row, el('tr', {
          class: open ? 'opens' : undefined,
          // The whole row opens the page. Links and buttons inside it keep their own job.
          onclick: open && (event => {
            if (!event.target.closest('a, button') && !String(getSelection())) location.hash = open(row);
          }),
        }, columns.map((c, i) => el('td', { 'data-name': nameOf(c), class: cssOf(c, i, c.css) }, c.cell(row, draw)))));
      }
      return lines.get(row);
    };
    const words = row => [...lineOf(row).cells].map(cell => cell.textContent).join(' ').toLowerCase();

    const sortBy = (column, down) => {
      look.by = nameOf(column);
      look.down = down;
      draw();
    };

    // ---- Heading, with a second line when some columns share a group

    const headCell = (c, i, tall) => {
      const props = { rowspan: tall ? 2 : undefined, scope: 'col', class: cssOf(c, i) };
      if (!c.kind) return c.head = el('th', props, c.title || el('span', { class: 'hidden' }, nameOf(c)));
      return c.head = el('th', props, el('button', {
        type: 'button', title: 'Sort by ' + nameOf(c).toLowerCase(),
        onclick: () => sortBy(c, look.by === nameOf(c) ? !look.down : startsDown(c.kind)),
      }, c.title, el('span', { class: 'arrows', 'aria-hidden': 'true' }, el('i', null, '▲'), el('i', null, '▼'))));
    };

    const frame = el('div', { class: 'frame' });
    const sortList = el('select', {
      'aria-label': 'Sort by',
      onchange() { const c = columns.filter(o => o.kind)[sortList.selectedIndex]; sortBy(c, startsDown(c.kind)); },
    });
    const turn = el('button', { type: 'button', onclick() { look.down = !look.down; draw(); } });

    function build() {
      if (arrange) {
        const choice = columnChoice(all, arrange).filter(c => c.on);
        columns = [
          ...all.filter(c => c.fixed && c.fixed !== 'end'),
          ...choice.flatMap(item => all.filter(c => !c.fixed && unitOf(c) === item.name)),
          ...all.filter(c => c.fixed === 'end'),
        ];
      }
      const grouped = columns.some(c => c.group);
      const top = [], under = [];
      columns.forEach((c, i) => {
        if (!c.group) top.push(headCell(c, i, grouped));
        else {
          if (!i || columns[i - 1].group !== c.group) {
            top.push(el('th', { colspan: columns.filter(o => o.group === c.group).length, scope: 'colgroup', class: 'group edge' }, c.group));
          }
          under.push(headCell(c, i));
        }
      });
      lines.clear();
      body = el('tbody');
      sortList.replaceChildren(...columns.filter(c => c.kind).map(c => el('option', null, 'Sort by ' + nameOf(c).toLowerCase())));
      table = el('table', null,
        el('colgroup', null, columns.map(c => c.col = el('col', { class: c.extra && 'extra' }))),
        el('thead', null, el('tr', null, top), under.length ? el('tr', null, under) : ''), body);
      frame.replaceChildren(table);
      fit();
      draw();
    }

    // More columns than usual may not fit either. Then the table scrolls inside its panel.
    function fit() {
      const room = ruler.clientWidth - 2, needed = widthOf(columns);
      const stacked = room < Math.min(needed, widthOf(all.filter(c => !c.off)));
      root.classList.toggle('stacked', stacked);
      frame.classList.toggle('scrolls', !stacked && room < needed);
      table.style.minWidth = stacked ? '' : needed + 'px';
      const share = c => c.size * (c.grow || 1), shares = sum(columns, share), spare = Math.max(0, room - needed);
      for (const c of columns) {
        c.col.style.width = stacked ? '' : c.size + spare * share(c) / shares + 'px';
      }
    }

    // ---- Search and filters

    const box = search ? searchBox(search, look.text, text => { look.text = text; draw(); }) : '';
    const tabButtons = (tabs || []).map((t, i) => el('button', { type: 'button', onclick() { look.tab = i; draw(); } },
      t[0], el('span', { class: 'count' })));
    const pickLists = picks.map(([name, options]) => {
      const list = el('select', { onchange() { look.picks[name] = list.selectedIndex; draw(); } },
        options.map(([label]) => el('option', null, label)));
      return { name, options, list };
    });
    const toggleButton = toggle && el('button', { type: 'button', class: 'toggle', onclick() { look.toggle = !look.toggle; draw(); } }, toggle[0]);
    const shownText = el('span', { class: 'soft shown', role: 'status' });
    const reset = el('button', {
      type: 'button', class: 'reset', title: 'Shows everything again, in the usual order', onclick() {
        Object.assign(look, { by: sort[0], down: sort[1], text: '', tab: 0, picks: {}, toggle: false });
        if (box) box.querySelector('input').value = '';
        draw();
      },
    }, 'Clear filters');

    function draw() {
      const by = all.find(c => c.kind && nameOf(c) === look.by);
      const wanted = look.text.toLowerCase().split(/\s+/).filter(Boolean);
      const base = rows.filter(row =>
        (!look.toggle || toggle[1](row)) &&
        pickLists.every(p => p.options[look.picks[p.name] || 0][1](row)) &&
        wanted.every(w => words(row).includes(w)));
      const shown = (tabs ? base.filter(tabs[look.tab][1]) : base)
        .map(row => ({ row, value: by.value(row), first: first && first(row) ? 1 : 0 }))
        .sort((a, b) => {
          if (a.first !== b.first) return b.first - a.first;
          // Rows with nothing to sort by stay last both ways.
          const noA = a.value === '' || a.value === undefined, noB = b.value === '' || b.value === undefined;
          if (noA || noB) return noA - noB;
          return COMPARE[by.kind](a.value, b.value) * (look.down ? -1 : 1);
        });

      const sortable = columns.filter(c => c.kind);
      for (const c of sortable) c.head.setAttribute('aria-sort', c !== by ? 'none' : look.down ? 'descending' : 'ascending');
      sortList.selectedIndex = sortable.indexOf(by);
      turn.textContent = ORDER[by.kind][look.down ? 1 : 0];
      tabButtons.forEach((button, i) => {
        const n = base.filter(tabs[i][1]).length;
        button.lastChild.textContent = count(n);
        button.classList.toggle('zero', !n);
        button.setAttribute('aria-pressed', String(i === look.tab));
      });
      pickLists.forEach(p => {
        p.list.selectedIndex = look.picks[p.name] || 0;
        p.list.classList.toggle('on', p.list.selectedIndex > 0);
      });
      if (toggle) toggleButton.setAttribute('aria-pressed', String(look.toggle));
      const filtered = look.text || look.tab || look.toggle || Object.values(look.picks).some(Boolean);
      reset.disabled = !filtered && look.by === sort[0] && look.down === sort[1];
      shownText.textContent = word ? (filtered ? `${count(shown.length)} of ${plural(rows.length, word)}` : plural(rows.length, word)) : '';

      const focused = document.activeElement;
      body.replaceChildren(...shown.flatMap(({ row }) => opened.has(row)
        ? [lineOf(row), el('tr', { class: 'more' }, el('td', { colspan: columns.length }, more(row)))]
        : [lineOf(row)]));
      if (!shown.length) body.append(el('tr', { class: 'more' }, el('td', { colspan: columns.length, class: 'soft empty' }, rows.length ? 'Nothing matches these filters.' : empty)));
      if (focused && focused !== document.activeElement && body.contains(focused)) focused.focus({ preventScroll: true });
    }
    build();
    fits.push(fit);

    const sorter = el('div', { class: 'sorter' }, sortList, turn);
    const menu = arrange ? columnMenu(all, arrange, build) : '';
    root.append(...[
      tabs ? el('div', { class: 'tabs', role: 'group', 'aria-label': 'Filter by status' }, tabButtons) : '',
      (rows.length > 1 || menu) && el('div', { class: 'tools' },
        box,
        pickLists.map(p => el('label', { class: 'pick' }, el('span', null, p.name), p.list)),
        toggleButton, reset, sorter,
        el('div', { class: 'right' }, shownText, menu)),
      frame].filter(Boolean));
    return root;
  }

  // Closes an open Columns menu on a click elsewhere or Escape
  addEventListener('click', event => {
    for (const menu of document.querySelectorAll('details.menu[open]')) if (!event.composedPath().includes(menu)) menu.open = false;
  });
  addEventListener('keydown', event => {
    const menu = event.key === 'Escape' && document.querySelector('details.menu[open]');
    if (menu) { menu.open = false; menu.firstChild.focus(); }
  });

  // Names with their values, and a smaller line under each
  const tiles = (css, items) => el('dl', { class: 'tiles ' + css }, items.filter(Boolean).map(([name, value, under]) =>
    el('div', null, el('dt', null, name), el('dd', null, value), under ? el('dd', { class: 'under' }, under) : '')));

  // dev is the developer whose page it is. Mods of others say whose they are.
  function summary(mods, firstTiles, dev) {
    const modLink = (mod, ...text) => el('a', { href: pathTo(dev ? dev.name : homeOf(mod), mod) }, text);
    const by = mod => (mod.owner && !(dev && dev.name === mod.owner) ? [' by ', person(mod.owner)] : '');
    const listed = mods.filter(m => m.current).length;
    const current = mods.filter(m => !behind(m)).length;
    const reviews = mods.filter(inReview);
    const changes = reviews.filter(m => m.status === 'changes').length;
    const last = mods.reduce((a, b) => (b.date > a.date ? b : a));
    const top = mods.reduce((a, b) => (b.downloads > a.downloads ? b : a));
    return tiles('summary', [
      ...firstTiles,
      ['In catalog', count(listed), `${count(mods.length - listed)} not in catalog`],
      ['In review', count(reviews.length), changes ? tinted('bad', changes === 1 ? '1 needs changes' : `${changes} need changes`) : 'None need changes'],
      ['Up to date', count(current), `${count(mods.length - current)} on an old API or DRH`],
      ['Total downloads', count(sum(mods, m => m.downloads)), `${count(sum(mods, m => m.current && m.current.downloads))} on catalog versions`],
      mods.length > 1 && ['Most downloaded', modLink(top, top.name), [plural(top.downloads, 'download'), by(top)]],
      last.date && ['Latest release', day(last.date), [modLink(last, last.name, ' ', last.newest.version), by(last)]],
    ]);
  }

  // ---- Developers ----

  function showDevelopers(message) {
    const latest = dev => dev.mods.reduce((a, b) => (b.date > a.date ? b : a));
    const address = dev => pathTo(dev.name);
    const reviews = dev => dev.mods.filter(inReview).length;
    const downloads = dev => sum(dev.mods, m => m.downloads);
    page.replaceChildren(
      el('div', { class: 'top' },
        el('h1', null, 'Developers'),
        el('p', { class: message ? 'warn' : 'soft' }, message || 'Pick one, or type a GitHub user at the top.')),
      summary(data.mods, [['Mods', count(data.mods.length), `by ${plural(developers.size, 'developer')}`]]),
      dataTable({
        key: 'developers', css: 'devs', rows: byName(), sort: ['GitHub user', false], word: 'developer', search: 'Search developers', open: address,
        columns: [
          { title: 'GitHub user', size: 190, kind: 'text', css: 'main left', value: d => d.name, cell: d => el('a', { href: address(d) }, d.name) },
          { title: 'Nick', size: 130, kind: 'text', css: 'left', extra: true, value: d => d.nick, cell: d => d.nick || none('–') },
          { title: 'Mods', size: 76, kind: 'number', value: d => d.mods.length, cell: d => count(d.mods.length) },
          { title: 'In catalog', size: 100, kind: 'number', extra: true, value: d => d.mods.filter(m => m.current).length, cell: d => count(d.mods.filter(m => m.current).length) },
          { title: 'In review', size: 100, kind: 'number', extra: true, value: reviews, cell: d => (reviews(d) ? count(reviews(d)) : none('0')) },
          { title: 'Total downloads', size: 140, kind: 'number', value: downloads, cell: d => count(downloads(d)) },
          {
            title: 'Latest release', size: 170, grow: 1.6, kind: 'date', value: d => latest(d).date,
            cell: d => (latest(d).date ? [time(latest(d).date), el('div', null, el('a', { href: pathTo(d.name, latest(d)) }, latest(d).name))] : none()),
          },
        ],
      }));
  }

  // ---- Mods of one developer ----

  const favorites = () => new Set((store.get('favorites') || '').split(',').filter(Boolean));

  function star(mod, redraw) {
    const button = el('button', {
      class: 'star', type: 'button',
      onclick() {
        const set = favorites();
        if (!set.delete(mod.id)) set.add(mod.id);
        store.set('favorites', [...set].join(','));
        show();
        redraw();
      },
    });
    const show = () => {
      const on = favorites().has(mod.id);
      button.title = on ? 'Remove from favorites' : 'Add to favorites';
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-pressed', String(on));
    };
    show();
    return button;
  }

  // The link that DRH Launcher takes to add a mod
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { // some browsers allow it on websites only, not for a page opened from a file
      const before = document.activeElement;
      const box = el('textarea', { class: 'hidden', readonly: true });
      box.value = text;
      document.body.append(box);
      box.select();
      const done = document.execCommand('copy');
      box.remove();
      before.focus({ preventScroll: true });
      return done;
    }
  }

  function copyButton(mod) {
    if (!mod.source) return '';
    const tell = text => button.setAttribute('data-tip', text);
    let timer;
    const button = el('button', {
      class: 'copy', type: 'button', 'aria-label': 'Copy the link of ' + mod.name,
      async onclick() {
        const done = await copyText(mod.source);
        tell(done ? 'Link copied' : 'Could not copy');
        button.classList.add('told');
        button.classList.toggle('done', done);
        clearTimeout(timer);
        timer = setTimeout(() => { button.classList.remove('told', 'done'); tell(TIP); }, 1800);
      },
    });
    const TIP = 'Click here to copy the mod link';
    tell(TIP);
    return button;
  }

  // The line under a mod's name. dev is the developer whose page it is, or nobody on All mods.
  function role(dev, mod) {
    const helpers = mod.collaborators.length ? [' with ', people(mod.collaborators)] : '';
    if (!dev) return el('div', { class: 'soft' }, 'By ', person(homeOf(mod)), mod.owner ? helpers : '');
    if (mod.owner !== dev.name) return el('div', { class: 'soft' }, 'Collaborator, mod by ', mod.owner ? person(mod.owner) : mod.author);
    return helpers ? el('div', { class: 'soft' }, 'With ', people(mod.collaborators)) : '';
  }

  function lastComment(mod, href) {
    const last = mod.said[mod.said.length - 1];
    if (!last) return none('No comment');
    return [
      el('div', { class: 'cut' }, richText(last.html).textContent.replace(/\s+/g, ' ').trim()),
      mod.said.length > 1 ? el('a', { href }, `All ${mod.said.length} comments`) : '',
    ];
  }

  const versionColumn = (title, of, more) => ({
    title, size: 76, kind: 'version', value: m => (of(m) ? of(m).version : ''), cell: m => (of(m) ? of(m).version : none()), ...more,
  });
  const downloadColumn = (name, of, more) => ({
    title: 'Downloads', name, size: 90, kind: 'number', value: m => (of(m) ? of(m).downloads || 0 : ''),
    cell: m => (of(m) ? count(of(m).downloads || 0) : none('–')), ...more,
  });

  // A thin bar that compares a number with the biggest one of the table
  const share = part => el('div', { class: 'share', 'aria-hidden': 'true' }, el('i', { style: `width: ${(part * 100).toFixed(1)}%` }));

  // The usual statuses always have a tab, the rare ones only when a mod has them.
  const USUAL = new Set(['changes', 'waiting', 'approved', 'closed']);
  const statusTabs = mods => [['All', () => true], ...Object.keys(STATUS)
    .filter(s => USUAL.has(s) || mods.some(m => m.status === s))
    .map(s => [STATUS[s][0], m => m.status === s])];

  const helpedBy = dev => dev.mods.filter(m => m.owner !== dev.name).length;

  function showDeveloper(dev) {
    const helped = helpedBy(dev);
    page.replaceChildren(
      el('div', { class: 'top' },
        el('h1', null, dev.name, dev.nick ? el('span', { class: 'soft' }, ' ' + dev.nick) : ''),
        el('p', null, link('https://github.com/' + dev.name, 'GitHub profile'))),
      summary(dev.mods, [['Mods', count(dev.mods.length), helped ? `${helped} as collaborator` : 'All as owner']], dev),
      modsTable(dev.mods, dev));
  }

  function showAllMods() {
    page.replaceChildren(
      el('div', { class: 'top' },
        el('h1', null, 'All mods'),
        el('p', { class: 'soft' }, 'Every mod of every developer.')),
      summary(data.mods, [['Mods', count(data.mods.length), `by ${plural(developers.size, 'developer')}`]]),
      modsTable(data.mods));
  }

  // The mods of one developer, or of all when dev is left out
  function modsTable(mods, dev) {
    const helped = dev && helpedBy(dev);
    const address = mod => pathTo(dev ? dev.name : homeOf(mod), mod);
    const most = Math.max(1, ...mods.map(m => m.downloads));
    return dataTable({
      key: 'mods of ' + (dev ? dev.name : 'all'), css: 'mods cards', rows: mods, sort: ['Released', true], word: 'mod', search: 'Search mods',
      arrange: 'columns', first: mod => favorites().has(mod.id), open: address,
      tabs: statusTabs(mods),
      toggle: ['Favorites', mod => favorites().has(mod.id)],
      picks: [
        ['API and DRH', [['All', () => true], ['Latest', m => !behind(m)], ['Old API', m => m.api.behind], ['Old DRH', m => m.drh.behind], ['Old API or DRH', behind]]],
        ['Catalog', [['All', () => true], ['In catalog', m => m.current], ['Not in catalog', m => !m.current]]],
        ...(dev ? [] : [['Developer', [['All', () => true], ...byName().map(d => [d.name, m => d.mods.includes(m)])]]]),
        ...(helped && helped < mods.length
          ? [['Role', [['All', () => true], ['Owner', m => m.owner === dev.name], ['Collaborator', m => m.owner !== dev.name]]]] : []),
      ],
      columns: [
        { title: '', name: 'Favorite', size: 66, css: 'fav', fixed: 'start', cell: (m, redraw) => [star(m, redraw), copyButton(m)] },
        { title: 'Mod', size: 140, grow: 1.6, kind: 'text', css: 'main left', fixed: 'start', value: m => m.name, cell: m => [el('a', { href: address(m) }, m.name), role(dev, m)] },
        { title: 'Developer', size: 120, kind: 'text', off: true, value: homeOf, cell: m => person(homeOf(m)) },
        { title: 'Released', size: 96, kind: 'date', value: m => m.date, cell: m => (m.date ? time(m.date) : none()) },
        versionColumn('Git', m => m.git, { size: 64 }),
        versionColumn('Version', m => m.current, { group: 'Catalog', name: 'Catalog' }),
        downloadColumn('Catalog downloads', m => m.current, { group: 'Catalog' }),
        versionColumn('Version', m => m.previous, { group: 'Previous', name: 'Previous' }),
        downloadColumn('Previous downloads', m => m.previous, { group: 'Previous' }),
        { title: 'Total downloads', size: 90, kind: 'number', css: 'strong', value: m => m.downloads, cell: m => [count(m.downloads), share(m.downloads / most)] },
        versionColumn('Version', m => m.best, { group: 'Best version', name: 'Best version', off: true }),
        downloadColumn('Best version downloads', m => m.best, { group: 'Best version', off: true }),
        { title: 'API', size: 54, kind: 'version', value: m => m.api.value, cell: m => used(m.api) },
        { title: 'DRH', size: 58, kind: 'number', value: m => m.drh.value, cell: m => used(m.drh) },
        {
          title: 'ID', name: 'Pull request', group: 'Pull request', size: 56, kind: 'number',
          value: m => (m.pull ? m.pull.number : ''), cell: m => (m.pull ? link(m.pull.url, '#' + m.pull.number) : none('–')),
        },
        {
          title: 'Status', group: 'Pull request', size: 112, kind: 'rank', value: m => rankOf(m.status),
          cell: m => {
            const versions = m.pull ? versionsOf(m, m.pull) : [];
            return [badge(m.status), !m.pull || versions.includes(m.newest.version) ? '' : el('div', { class: 'soft' }, 'for ' + versions.join(', '))];
          },
        },
        {
          title: 'Index check', size: 90, kind: 'text', off: true,
          value: m => (m.pull ? checkOf(m.pull)[0] : ''), cell: m => (m.pull ? tinted(checkOf(m.pull)[1], checkOf(m.pull)[0]) : none('–')),
        },
        {
          title: 'Comments from reviews', size: 146, grow: 4, kind: 'date', css: 'said left',
          value: m => (m.said.length ? m.said[m.said.length - 1].at : ''), cell: m => lastComment(m, address(m)),
        },
      ],
    });
  }

  // ---- One mod ----

  const KIND = {
    approved: ['Approved', 'good'],
    changes_requested: ['Changes requested', 'bad'],
    commented: ['Review', ''],
    dismissed: ['Dismissed review', ''],
    comment: ['Comment', ''],
    code: ['Code comment', ''],
  };
  const kindOf = comment => KIND[comment.kind] || KIND.comment;

  function place(mod, v) {
    if (v.yanked) return ['Withdrawn', 'bad'];
    if (v === mod.current) return ['Current', 'good'];
    if (v === mod.previous) return ['Previous', ''];
    if (v.catalog) return ['Older', 'soft'];
    return [pullsOf(mod, v.version).length ? 'Not in catalog' : 'Not submitted', 'soft'];
  }

  const CHECK = { success: ['Passed', 'good'], pending: ['Running', 'warn'], expected: ['Running', 'warn'] };
  const checkOf = pull => (pull.check ? CHECK[pull.check] || ['Failed', 'bad'] : ['–', 'soft']);

  function versionsTable(mod) {
    const pulls = v => pullsOf(mod, v.version);
    // A version can have several pull requests, one line each.
    const each = (v, cell) => (pulls(v).length ? pulls(v).map(p => el('div', null, cell(p))) : none('–'));
    const firstPull = (v, value) => (pulls(v).length ? value(pulls(v)[0]) : '');
    const ended = p => p.merged || p.closed || '';
    const tone = (v, t) => (v === mod.newest ? used(t) : t.text);
    return dataTable({
      key: 'versions of ' + mod.id, css: 'versions cards', rows: mod.versions, sort: ['Version', true], word: 'version',
      more: v => (v.notes || typeof v.yanked === 'string' || pulls(v).some(p => p.checkNotes)) && [
        typeof v.yanked === 'string' ? [el('h3', null, 'Withdrawn'), el('p', null, v.yanked)] : '',
        v.notes ? [el('h3', null, 'Release notes'), richText(v.notes)] : '',
        pulls(v).filter(p => p.checkNotes).map(p => [
          el('h3', null, 'Index check of #' + p.number), el('div', { class: 'text' }, el('pre', null, p.checkNotes)),
        ]),
      ],
      columns: [
        { title: 'Version', size: 80, kind: 'version', css: 'main', value: v => v.version, cell: v => (v.url ? link(v.url, v.version) : v.version) },
        { title: 'Catalog', size: 110, kind: 'text', value: v => place(mod, v)[0], cell: v => tinted(place(mod, v)[1], place(mod, v)[0]) },
        { title: 'Released', size: 136, kind: 'date', value: v => v.released || '', cell: v => (v.released ? time(v.released) : none('No release')) },
        { title: 'Downloads', size: 92, kind: 'number', value: v => (v.released ? v.downloads || 0 : ''), cell: v => (v.released ? count(v.downloads || 0) : none('–')) },
        { title: 'API', size: 58, kind: 'version', value: v => apiOf(mod, v).value, cell: v => tone(v, apiOf(mod, v)) },
        { title: 'DRH', size: 60, kind: 'number', value: v => drhOf(v).value, cell: v => tone(v, drhOf(v)) },
        {
          title: 'ID', name: 'Pull request', group: 'Pull request', size: 62, kind: 'number',
          value: v => firstPull(v, p => p.number), cell: v => each(v, p => link(p.url, '#' + p.number)),
        },
        { title: 'Status', group: 'Pull request', size: 140, kind: 'rank', value: v => firstPull(v, p => rankOf(p.status)), cell: v => each(v, p => badge(p.status)) },
        { title: 'Opened', group: 'Pull request', size: 136, kind: 'date', value: v => firstPull(v, p => p.created), cell: v => each(v, p => time(p.created)) },
        { title: 'Merged or closed', group: 'Pull request', size: 136, kind: 'date', value: v => firstPull(v, ended), cell: v => each(v, p => (ended(p) ? time(ended(p)) : none('–'))) },
        { title: 'Index check', group: 'Pull request', size: 84, kind: 'text', value: v => firstPull(v, p => checkOf(p)[0]), cell: v => each(v, p => tinted(checkOf(p)[1], checkOf(p)[0])) },
      ],
    });
  }

  function commentsTable(mod) {
    const rows = mod.pulls.flatMap(pull => pull.comments.map(c => ({ ...c, pull, version: versionsOf(mod, pull).join(', ') })));
    // One list for each value the comments have, when there is a choice to make
    const pick = (name, of) => {
      const values = [...new Set(rows.map(of))];
      return values.length > 1 ? [[name, [['All', () => true], ...values.map(v => [v, c => of(c) === v])]]] : [];
    };
    return dataTable({
      key: 'comments of ' + mod.id, css: 'comments cards', rows, sort: ['Date', true], word: 'comment', empty: 'No comments yet.',
      search: 'Search comments',
      picks: [...pick('Type', c => kindOf(c)[0]), ...pick('By', c => c.by), ...pick('Version', c => c.version)],
      columns: [
        { title: 'Date', size: 144, kind: 'date', value: c => c.at, cell: c => link(c.url, time(c.at)) },
        { title: 'Version', size: 82, kind: 'version', value: c => c.version, cell: c => c.version },
        { title: 'Pull request', size: 82, kind: 'number', value: c => c.pull.number, cell: c => link(c.pull.url, '#' + c.pull.number) },
        { title: 'By', size: 146, kind: 'text', value: c => c.by, cell: c => c.by },
        { title: 'Type', size: 146, kind: 'text', value: c => kindOf(c)[0], cell: c => el('span', { class: 'badge ' + kindOf(c)[1] }, kindOf(c)[0]) },
        {
          title: 'Comment', size: 320, grow: 9, css: 'words left',
          cell: c => [c.where ? el('div', { class: 'soft' }, c.where) : '', c.html ? richText(c.html) : none('No text')],
        },
      ],
    });
  }

  function showMod(dev, mod) {
    const ahead = mod.head && (!mod.git || compareVersions(mod.head, mod.git.version) > 0);
    const versionTile = (name, v) => [name, v ? v.version : none(), v ? plural(v.downloads || 0, 'download') : ''];
    const { api, drh } = data.latest;
    page.replaceChildren(
      el('div', { class: 'top' },
        cameFromAll
          ? el('a', { class: 'button', href: '#/' }, '← Back to all mods')
          : el('a', { class: 'button', href: pathTo(dev.name) }, '← Back to profile mods'),
        el('h1', null, mod.name, ' ', badge(mod.status)),
        el('p', { class: 'about' }, mod.description),
        el('p', { class: 'people soft' }, 'By ', mod.owner ? person(mod.owner) : mod.author,
          mod.collaborators.length ? [' with ', people(mod.collaborators)] : '',
          mod.source ? [' in ', link(mod.source, mod.source.split('/')[4])] : '')),
      tiles('summary', [
        ['Git', mod.git ? mod.git.version : none(), ahead ? tinted('warn', `${mod.head} not released yet`) : mod.git ? day(mod.git.released) : ''],
        versionTile('Catalog', mod.current),
        versionTile('Previous', mod.previous),
        ['Total downloads', count(mod.downloads), plural(mod.versions.length, 'version')],
        ['API', tinted(mod.api.tone, mod.api.text), 'Latest is ' + api.version],
        ['DRH', tinted(mod.drh.tone, mod.drh.text), 'Latest is ' + drh.version],
      ]),
      el('h2', null, 'Versions'), versionsTable(mod),
      el('h2', null, 'Comments from reviews'), commentsTable(mod));
  }

  // ---- The box that picks a developer ----

  // The list always holds everybody. What matches the typed text only comes first.
  function setUpPicker() {
    const list = document.getElementById('users');
    let options = [], active = -1;

    const go = name => {
      close();
      const next = pathTo(name);
      if (location.hash === next) route();
      else location.hash = next;
    };
    const mark = i => {
      active = i;
      options.forEach((o, n) => o.setAttribute('aria-selected', String(n === i)));
      if (i < 0) userInput.removeAttribute('aria-activedescendant');
      else {
        userInput.setAttribute('aria-activedescendant', options[i].id);
        options[i].scrollIntoView({ block: 'nearest' });
      }
    };
    const open = () => {
      const all = byName();
      const typed = nameIn(userInput.value).toLowerCase();
      const isName = developers.has(typed);
      const match = d => !isName && typed && (d.name + ' ' + d.nick).toLowerCase().includes(typed);
      const found = all.filter(match), others = all.filter(d => !match(d));
      options = [...found, ...others].map((d, i) => el('li', {
        role: 'option', id: 'user-' + i, 'aria-selected': 'false',
        class: [found.length && i >= found.length ? 'soft' : '', d.name.toLowerCase() === typed ? 'now' : ''].join(' ').trim() || undefined,
        onclick: () => { userInput.blur(); go(d.name); },
      }, el('span', null, d.name, d.nick ? el('span', { class: 'soft' }, ` (${d.nick})`) : ''), el('span', { class: 'soft' }, plural(d.mods.length, 'mod'))));
      list.replaceChildren(...options);
      list.hidden = false;
      list.scrollTop = 0;
      userInput.setAttribute('aria-expanded', 'true');
      mark(-1);
    };
    const close = () => {
      list.hidden = true;
      userInput.setAttribute('aria-expanded', 'false');
      mark(-1);
    };

    list.onmousedown = event => event.preventDefault(); // keeps the box focused until the click
    userInput.onfocus = () => { userInput.select(); open(); };
    userInput.onclick = () => { if (list.hidden) open(); };
    userInput.onblur = close;
    userInput.oninput = open;
    userInput.onkeydown = event => {
      if (event.key === 'Escape') close();
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      if (list.hidden) open();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      mark(active < 0 && step < 0 ? options.length - 1 : (active + step + options.length) % options.length);
    };
    document.getElementById('clear-user').onclick = () => {
      userInput.value = '';
      if (document.activeElement === userInput) open();
      else userInput.focus();
    };
    document.getElementById('pick').onsubmit = event => {
      event.preventDefault();
      if (active >= 0) options[active].click();
      else if (userInput.value.trim()) {
        const dev = findDeveloper(userInput.value);
        userInput.blur();
        go(dev ? dev.name : nameIn(userInput.value));
      } else userInput.focus();
    };
  }

  // The line under the header
  function showLinks() {
    const { drh, api, launcher } = data.latest;
    const release = (name, text, item) => [link(HEX + name, text), item.version, day(item.date)];
    document.getElementById('links').replaceChildren(tiles('wrap', [
      release('Dungeon-Rampage-Haxe', 'DRH', { version: 'V' + drh.version, date: drh.date }),
      release('DRH-Mod-API', 'API', api),
      release('DRH-Launcher', 'DRH Launcher', launcher),
      [link(HEX + 'DRH-Mods-Index', 'HEX Mods Index'), plural(data.mods.filter(m => m.current).length, 'mod'), 'in catalog'],
      [link(HEX + 'Dungeon-Rampage-Haxe/blob/master/docs/making-a-mod.md', 'Making a mod'), 'Guide', 'by Tutez'],
      [link(HEX + 'DRH-Mod-API/blob/master/docs/api.md', 'API reference'), 'Guide', 'by Tutez'],
      [link('https://www.gnu.org/licenses/gpl-3.0.html', 'License'), 'GPL 3.0', 'for DRH mods'],
    ]));
  }

  // ---- Addresses: #/ every mod, #/all_developers, #/user their mods, #/user/mod_id one mod ----

  const scrolls = new Map(); // where each page was left, for going back
  let here = '', cameFromAll = false;
  function route() {
    if (here) scrolls.set(here, scrollY);
    here = location.hash || '#/';
    const shown = draw();
    scrollTo(0, shown.mod ? 0 : scrolls.get(here) || 0);
    refresh(shown);
  }

  // Shows the page of the address and says which developer and mod it is about.
  function draw() {
    const [, user, modId] = here.split('/').map(part => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    const dev = user && findDeveloper(user);
    const mod = dev && modId && dev.mods.find(m => m.id === modId);
    if (!mod) cameFromAll = !user;
    if (document.activeElement !== userInput) userInput.value = dev ? dev.name : !user || user === DEVELOPERS ? '' : user;
    fits = [];
    if (mod) showMod(dev, mod);
    else if (dev) showDeveloper(dev);
    else if (!user) showAllMods();
    else showDevelopers(user === DEVELOPERS ? '' : `No mods in the index for "${user}".`);
    // The button of the page you are on is lit.
    const light = (id, on) => document.getElementById(id).setAttribute('aria-current', on ? 'page' : 'false');
    light('all-mods', !user);
    light('all-developers', user && !dev);
    const title = mod ? mod.name : dev ? dev.name : user ? 'Developers' : '';
    document.title = (title ? title + ' - ' : '') + 'DRH Mods Tracker';
    return { dev, mod };
  }

  // ---- What GitHub says right now ----

  let said = ''; // the data on the page as text, to see whether an answer brings anything new
  function use(next) {
    said = JSON.stringify(next);
    data = next;
    data.mods.forEach(prepare);
    gatherDevelopers();
    showLinks();
  }

  // Asks GitHub each time a page is opened. The table is drawn again only when something is new.
  let asked = 0;
  async function refresh({ dev, mod }) {
    const turn = ++asked;
    foot('Reading the newest from GitHub.');
    const answer = await window.DRH_LIVE.read(base, mod ? [mod] : dev ? dev.mods : []);
    if (turn !== asked) return; // another page was opened meanwhile
    if (JSON.stringify(answer.data) !== said) {
      use(answer.data);
      const place = scrollY, typing = document.activeElement;
      const field = page.contains(typing) && typing.matches('.box input') && [typing.selectionStart, typing.selectionEnd];
      draw();
      if (field) {
        const input = page.querySelector('.box input');
        input.focus({ preventScroll: true });
        input.setSelectionRange(...field);
      }
      scrollTo(0, place);
    }
    const until = answer.limited && new Date(answer.limited);
    foot(until ? `GitHub answers a visitor only so often, so some of this is older. Try again after ${two(until.getHours())}:${two(until.getMinutes())}.`
      : answer.failed ? 'GitHub could not be reached, so this can be older.' : '', answer.at);
  }

  function foot(note, at) {
    document.getElementById('foot').replaceChildren(...[
      note ? tinted('warn', note + ' ') : '',
      at ? ['Read from GitHub ', time(at), '. '] : '',
      'All downloads together were counted ', time(base.generated), ', and a profile or a mod counts its own again when you open it. ',
      'Times are in your time zone. Catalog data from the ',
      link(HEX + 'DRH-Mods-Index', 'DRH Mods Index'), ', ',
      link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0'), '.'].flat().filter(Boolean));
  }

  // ---- Start ----

  if (!base) {
    page.replaceChildren(el('p', { class: 'warn' }, 'data.js is missing. Make it with build-data.js, see README.md.'));
    return;
  }
  use(window.DRH_LIVE.known(base));
  setUpPicker();

  new ResizeObserver(() => fits.forEach(fit => fit())).observe(ruler);
  history.scrollRestoration = 'manual';
  addEventListener('hashchange', route);
  route();
})();
