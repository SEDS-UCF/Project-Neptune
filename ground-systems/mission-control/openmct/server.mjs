import http from 'node:http';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import httpProxy from 'http-proxy';
import {missionObjects} from './neptune.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'node_modules', 'openmct', 'dist');
const leafletDist = path.join(root, 'node_modules', 'leaflet', 'dist');
const port = 8092;
const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
const proxy = httpProxy.createProxyServer({target: 'http://127.0.0.1:8091', ws: true, proxyTimeout: 5000});
const types = {'.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf'};

function allowed(request) {
  return allowedHosts.has(request.headers.host) && (!request.headers.origin || [...allowedHosts].some(host => request.headers.origin === `http://${host}`));
}

function send(response, status, text, kind = 'text/plain; charset=utf-8') {
  response.writeHead(status, {'Content-Type': kind, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
  response.end(text);
}

const server = http.createServer(async (request, response) => {
  if (!allowed(request)) return send(response, 403, 'Only the local Neptune origin is allowed.');
  let route;
  try { route = decodeURIComponent(new URL(request.url, 'http://127.0.0.1:8092').pathname); } catch { return send(response, 400, 'Invalid request path.'); }
  if (route.startsWith('/yamcs/api/')) {
    const batchRead = route === '/yamcs/api/processors/neptune/realtime/parameters:batchGet';
    if (request.method !== 'GET' && !(request.method === 'POST' && batchRead)) return send(response, 405, 'Monitoring only: control writes are disabled.');
    if (Number(request.headers['content-length'] || 0) > 65536) return send(response, 413, 'Request is too large.');
    request.url = request.url.slice('/yamcs'.length);
    return proxy.web(request, response);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return send(response, 405, 'Only GET and HEAD assets are supported.');
  if (route === '/mission.json') return send(response, 200, JSON.stringify(missionObjects()), 'application/json');
  let file = {'/': path.join(root, 'index.html'), '/neptune.mjs': path.join(root, 'neptune.mjs'), '/neptune.css': path.join(root, 'neptune.css'), '/vendor/yamcs-adapter.js': path.join(root, '.cache', 'yamcs-adapter.js')}[route];
  if (route.startsWith('/vendor/openmct/')) {
    const candidate = path.resolve(dist, route.slice('/vendor/openmct/'.length));
    if (candidate.startsWith(dist + path.sep)) file = candidate;
  }
  if (route.startsWith('/vendor/leaflet/')) {
    const candidate = path.resolve(leafletDist, route.slice('/vendor/leaflet/'.length));
    if (candidate.startsWith(leafletDist + path.sep)) file = candidate;
  }
  if (!file) return send(response, 404, 'Not found.');
  try {
    const info = await stat(file);
    if (!info.isFile()) return send(response, 404, 'Not found.');
    response.writeHead(200, {'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Content-Length': info.size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
    if (request.method === 'HEAD') return response.end();
    createReadStream(file).on('error', () => response.destroy()).pipe(response);
  } catch { send(response, 404, 'Not found.'); }
});

server.on('upgrade', (request, socket, head) => {
  if (!allowed(request) || request.url !== '/yamcs/api/websocket') return socket.destroy();
  request.url = '/api/websocket';
  proxy.ws(request, socket, head);
});
proxy.on('error', (error, request, response) => {
  if (response && typeof response.writeHead === 'function' && !response.headersSent) send(response, 503, 'Yamcs unavailable. Reconnect after the backend returns.');
  else response?.destroy();
  console.error(`Yamcs proxy: ${error.code || error.message}`);
});
server.on('error', error => {console.error(`Open MCT host: ${error.message}`); process.exitCode = 1;});
server.requestTimeout = 15000; server.headersTimeout = 15000;
server.listen(port, '127.0.0.1', () => console.log(`Neptune Open MCT: http://127.0.0.1:${port}/ - simulated data, monitoring only`));
