// Shows the page on this computer only: node src/tools/serve.js [port]
// Browsers are told to keep no copies, so a reload always shows the newest files.
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

// more: extra headers. Port 0 takes any free port. Gives the server once it listens.
function serve(folder, port, more = {}) {
  const root = path.resolve(folder);
  const server = http.createServer((request, response) => {
    let name = '/';
    try { name = decodeURIComponent(new URL(request.url, 'http://localhost').pathname); } catch { /* stays / */ }
    const file = path.join(root, name.endsWith('/') ? name + 'index.html' : name);
    const type = TYPES[path.extname(file)];
    if (!file.startsWith(root + path.sep) || !type || !fs.existsSync(file)) {
      response.writeHead(404).end('Not found');
      return;
    }
    response.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', ...more });
    response.end(fs.readFileSync(file));
  });
  return new Promise((done, fail) => server.once('error', fail).listen(port, '127.0.0.1', () => done(server)));
}

module.exports = { serve };

if (require.main === module) {
  const port = Number(process.argv[2]) || 8766;
  serve(path.join(__dirname, '..'), port).then(
    () => console.log(`Open http://localhost:${port}/`),
    error => { console.error(error.message); process.exit(1); });
}
