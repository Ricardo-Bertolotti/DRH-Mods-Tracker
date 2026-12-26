// Packs the whole page into mobile/DRH-Mods-Tracker.html, one file that a phone
// can open without internet: node src/tools/one-file.js
'use strict';
const fs = require('fs');
const path = require('path');

const source = path.join(__dirname, '..');
const target = path.join(source, '..', 'mobile', 'DRH-Mods-Tracker.html');

function pack() {
  const read = name => fs.readFileSync(path.join(source, name), 'utf8');
  let page = read('index.html');
  const put = (old, text) => {
    if (page.split(old).length !== 2) throw new Error('index.html must hold this once: ' + old);
    page = page.replace(old, () => text);
  };
  put('<link rel="stylesheet" href="style.css">', `<style>\n${read('style.css')}</style>`);
  // In data.js a < only stands inside texts, so it can be written as a code there.
  put('<script src="data.js"></script>', `<script>\n${read('data.js').replaceAll('<', '\\u003c')}</script>`);
  for (const name of ['live.js', 'app.js']) {
    const code = read(name);
    if (code.includes('</') || code.includes('<!--')) throw new Error(name + ' must not hold </ or <!--');
    put(`<script src="${name}"></script>`, `<script>\n${code}</script>`);
  }
  return page;
}

module.exports = { pack, target };

if (require.main === module) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, pack());
  console.log(`${target}, ${Math.round(fs.statSync(target).size / 1024)} KB`);
}
