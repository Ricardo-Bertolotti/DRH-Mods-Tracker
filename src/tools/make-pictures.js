// Makes the pictures of the README and the guide: node src/tools/make-pictures.js
// They show the mods of one developer only, with nobody else's mods, names or comments.
'use strict';
const path = require('path');
const { openBrowser } = require('./browser.js');
const { serve } = require('./serve.js');
const { readData, quiet, scriptOf } = require('../qa/fake-github.js');

const DEVELOPER = 'Ricardo-Bertolotti';
const PICTURES = path.join(__dirname, '..', '..', 'docs', 'pictures');

// Runs before the page: mods the developer only helped with stay with their owners.
const onlyOwn = `(name => {
  let data;
  Object.defineProperty(window, 'DRH_DATA', { get: () => data, set(all) {
    for (const mod of all.mods) {
      const owner = mod.source.split('/')[3];
      if (owner !== name) mod.prs.forEach(n => { all.prs[n].by = owner; });
    }
    data = all;
  } });
})('${DEVELOPER}')`;

(async () => {
  const server = await serve(path.join(__dirname, '..'), 0);
  const browser = await openBrowser();
  try {
    for (const [name, width, height] of [['profile', 1440, 900], ['phone-profile', 390, 844]]) {
      const page = await browser.openPage();
      await page.size(width, height, width < 500);
      await page.call('Page.addScriptToEvaluateOnNewDocument', { source: onlyOwn });
      await page.call('Page.addScriptToEvaluateOnNewDocument', { source: scriptOf(quiet(readData())) });
      await page.open(`http://127.0.0.1:${server.address().port}/#/${DEVELOPER}`);
      await page.run(() => {
        const menu = document.querySelector('details.menu');
        menu.querySelector('summary').click();
        [...menu.querySelectorAll('li')].find(li => li.innerText.trim().startsWith('Comments')).querySelector('input').click();
        document.querySelector('details.menu').open = false;
        document.activeElement.blur();
        scrollTo(0, 0);
      });
      // Nothing of anybody else may be on a picture. Tutez's guides in the header are the one exception.
      const others = await page.run(me => {
        const shown = document.getElementById('page').innerText;
        const names = window.DRH_DATA.mods.flatMap(m => [m.author, m.source.split('/')[3]]).filter(n => n !== me && n !== 'RB7');
        return [...new Set(names)].filter(n => shown.includes(n));
      }, DEVELOPER);
      if (others.length) throw new Error(`The picture ${name} shows ${others.join(', ')}`);
      await page.picture(path.join(PICTURES, name + '.png'));
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log('The pictures are in docs/pictures.');
})();
