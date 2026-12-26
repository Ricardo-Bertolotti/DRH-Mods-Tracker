// Drives an installed Edge or Chrome without a window. Used by the tests, make-pictures.js and make-pdf.js.
// Needs Node 22 or newer and no packages.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PLACES = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

async function openBrowser() {
  const program = PLACES.find(place => place && fs.existsSync(place));
  if (!program) throw new Error('No Edge or Chrome found. Set BROWSER to its full path.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'drh-tracker-'));
  const child = spawn(program, [
    // As on a computer with a mouse, also where there is none, like on GitHub's.
    '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  const address = await new Promise((done, fail) => {
    let text = '';
    const timer = setTimeout(() => fail(new Error('The browser did not start.')), 20000);
    child.once('error', fail);
    child.stderr.on('data', part => {
      text += part;
      const found = /DevTools listening on (ws:\S+)/.exec(text);
      if (found) { clearTimeout(timer); done(found[1]); }
    });
  });

  const socket = new WebSocket(address);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = () => fail(new Error('No connection to the browser.')); });
  const waiting = new Map(), listeners = new Set();
  let last = 0;
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (!message.id) { listeners.forEach(listen => listen(message)); return; }
    const { done, fail } = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) fail(new Error(message.error.message)); else done(message.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((done, fail) => {
    waiting.set(++last, { done, fail });
    socket.send(JSON.stringify({ id: last, method, params, sessionId }));
  });

  // Each page has its own window and storage, so several can work at the same time.
  async function openPage() {
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    const problems = [], requests = [];
    let loaded = () => {};
    listeners.add(({ sessionId: from, method, params }) => {
      if (from !== sessionId) return;
      if (method === 'Page.loadEventFired') loaded();
      if (method === 'Network.requestWillBeSent') requests.push(params.request.url);
      if (method === 'Runtime.exceptionThrown') problems.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
      if (method === 'Runtime.consoleAPICalled' && params.type === 'error') problems.push(params.args.map(a => a.value || a.description).join(' '));
    });
    await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable'].map(method => call(method)));
    await call('Emulation.setFocusEmulationEnabled', { enabled: true });

    const page = {
      call, problems, requests,
      async open(url) {
        await call('Page.navigate', { url: 'about:blank' });
        const ready = new Promise(done => { loaded = done; });
        await ready;
        const next = new Promise(done => { loaded = done; });
        await call('Page.navigate', { url });
        await next;
      },
      // Runs a function inside the page and gives back what it returns.
      async run(work, ...values) {
        const { result, exceptionDetails } = await call('Runtime.evaluate', {
          expression: `(${work})(...${JSON.stringify(values)})`, awaitPromise: true, returnByValue: true, userGesture: true,
        });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
        return result.value;
      },
      size: (width, height, phone = false) => call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: phone ? 2 : 1, mobile: phone }),
      mouse: (x, y) => call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }),
      async click(x, y) {
        await page.mouse(x, y);
        for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      },
      async picture(file) {
        const { data } = await call('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(file, Buffer.from(data, 'base64'));
      },
      async pdf(file, options) {
        const { data } = await call('Page.printToPDF', options);
        fs.writeFileSync(file, Buffer.from(data, 'base64'));
      },
    };
    return page;
  }

  async function close() {
    const ended = new Promise(done => child.once('exit', done));
    send('Browser.close').catch(() => {});
    await Promise.race([ended, new Promise(done => setTimeout(done, 5000))]);
    child.kill();
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the system clears it later */ }
  }
  return { openPage, close };
}

module.exports = { openBrowser };
