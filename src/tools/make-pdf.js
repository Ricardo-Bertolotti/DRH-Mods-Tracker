// Makes docs/GUIDE.pdf from docs/GUIDE.md: node src/tools/make-pdf.js
// Knows the Markdown that the guide uses: headings, tables, lists, pictures, links and code.
'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { openBrowser } = require('./browser.js');

const DOCS = path.join(__dirname, '..', '..', 'docs');

const safe = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = text => text.split(/(`[^`]+`)/).map(part => (part.startsWith('`')
  ? `<code>${safe(part.slice(1, -1))}</code>`
  : safe(part).replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>'))).join('');

function toHtml(markdown) {
  return markdown.replace(/\r/g, '').trim().split(/\n{2,}/).map(block => {
    const lines = block.split('\n');
    const heading = /^(#+) (.*)$/.exec(block);
    const picture = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(block);
    if (heading) return `<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`;
    if (picture) return `<figure><img src="${safe(picture[2])}" alt=""><figcaption>${safe(picture[1])}</figcaption></figure>`;
    if (block.startsWith('- ')) return `<ul>${lines.map(line => `<li>${inline(line.slice(2))}</li>`).join('')}</ul>`;
    if (block.startsWith('| ')) {
      const row = (line, cell) => `<tr>${line.slice(1, -1).split('|').map(text => `<${cell}>${inline(text.trim())}</${cell}>`).join('')}</tr>`;
      return `<table><thead>${row(lines[0], 'th')}</thead><tbody>${lines.slice(2).map(line => row(line, 'td')).join('')}</tbody></table>`;
    }
    return `<p>${inline(block)}</p>`;
  }).join('\n');
}

const STYLE = `
  body { font: 10.5pt/1.5 "Segoe UI", Arial, sans-serif; color: #1c1f23; margin: 0; }
  h1 { font-size: 20pt; line-height: 1.25; margin: 0 0 10pt; }
  h1 ~ h1 { margin-top: 22pt; }
  h1 ~ h1 ~ h1 { break-before: page; margin-top: 0; } /* the part for developers starts on its own page */
  h2 { font-size: 13pt; margin: 18pt 0 6pt; break-after: avoid; }
  p, ul { margin: 0 0 8pt; } ul { padding-left: 16pt; } li { margin-bottom: 2pt; }
  a { color: #0b5cad; text-decoration: none; }
  code { font: 9pt Consolas, monospace; background: #f0f2f4; border-radius: 3px; padding: 1px 4px; overflow-wrap: anywhere; }
  table { width: 100%; border-collapse: collapse; margin: 0 0 10pt; font-size: 9.5pt; }
  th, td { border: 1px solid #cfd4da; padding: 4pt 7pt; text-align: left; vertical-align: top; }
  th { background: #eef1f4; } td:first-child { width: 30%; } tr { break-inside: avoid; }
  figure { margin: 10pt 0; text-align: center; break-inside: avoid; }
  img { max-width: 100%; max-height: 100mm; border: 1px solid #cfd4da; } figcaption { font-size: 9pt; color: #5a626b; }
`;

(async () => {
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>DRH Mods Tracker guide</title><style>${STYLE}</style>` +
    toHtml(fs.readFileSync(path.join(DOCS, 'GUIDE.md'), 'utf8')) + '</html>';
  const draft = path.join(DOCS, 'GUIDE.draft.html'); // beside the guide, so its pictures are found
  fs.writeFileSync(draft, html);
  const browser = await openBrowser();
  try {
    const page = await browser.openPage();
    await page.open(pathToFileURL(draft).href);
    await page.pdf(path.join(DOCS, 'GUIDE.pdf'), {
      paperWidth: 8.27, paperHeight: 11.69, marginTop: 0.7, marginBottom: 0.7, marginLeft: 0.7, marginRight: 0.7, printBackground: true,
      displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="width:100%;text-align:center;font:8px Arial;color:#5a626b"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    });
  } finally {
    await browser.close();
    fs.rmSync(draft);
  }
  console.log('docs/GUIDE.pdf is ready.');
})();
