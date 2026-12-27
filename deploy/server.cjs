'use strict';
// Servidor de La Galera para Azure App Service Linux (Node 24).
// - /api/*  → API REST (Express) conectada a Azure SQL (ver api.cjs / db.cjs)
// - resto   → PWA estática desde ./dist con fallback SPA, headers de cache
//             para Service Worker / manifest / assets con hash y gzip al vuelo.
// Azure inyecta PORT; localmente usa 8080. Variables SQL_* desde App Settings o .env.

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

try {
  // En producción las variables vienen de los App Settings (process.env); en local, de .env
  // (raíz del repo o junto al server). dotenv nunca pisa variables ya definidas.
  const dotenv = require('dotenv');
  for (const file of [path.resolve(__dirname, '..', '.env'), path.resolve(__dirname, '.env')]) {
    if (fs.existsSync(file)) dotenv.config({ path: file, quiet: true });
  }
} catch {
  // dotenv es opcional
}

const express = require('express');
const api = require('./api.cjs');
const { closePool } = require('./db.cjs');

const PORT = Number(process.env.PORT) || 8080;
const ROOT = path.resolve(__dirname, 'dist');
const INDEX = path.join(ROOT, 'index.html');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.map']);

// Nunca cachear: el navegador debe revalidar siempre para que las actualizaciones de la PWA lleguen.
const NO_CACHE = new Set(['/index.html', '/sw.js', '/registerSW.js', '/manifest.webmanifest']);

function cacheControlFor(urlPath) {
  if (NO_CACHE.has(urlPath)) return 'no-cache, no-store, must-revalidate';
  if (urlPath.startsWith('/assets/') || /^\/workbox-[\w-]+\.js$/.test(urlPath)) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=3600';
}

function send(req, res, filePath, urlPath, status = 200) {
  const ext = path.extname(filePath).toLowerCase();
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': cacheControlFor(urlPath),
    'X-Content-Type-Options': 'nosniff',
  };
  if (urlPath === '/sw.js') headers['Service-Worker-Allowed'] = '/';

  const acceptsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Internal Server Error');
  });

  if (acceptsGzip && COMPRESSIBLE.has(ext)) {
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
    res.writeHead(status, headers);
    if (req.method === 'HEAD') return res.end();
    stream.pipe(zlib.createGzip()).pipe(res);
  } else {
    res.writeHead(status, headers);
    if (req.method === 'HEAD') return res.end();
    stream.pipe(res);
  }
}

function serveStatic(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    return res.end();
  }

  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400);
    return res.end('Bad Request');
  }
  if (urlPath === '/') urlPath = '/index.html';

  // Anti path-traversal: resolver y verificar que quede dentro de ROOT
  const filePath = path.resolve(ROOT, '.' + urlPath);
  if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.stat(filePath, (err, stat) => {
    if (!err && stat.isFile()) return send(req, res, filePath, urlPath);

    // Fallback SPA: rutas de la app (sin extensión) → index.html
    if (!path.extname(urlPath)) return send(req, res, INDEX, '/index.html');

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end('Not Found');
  });
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use('/api', api);
app.use(serveStatic);

const server = http.createServer(app);

server.listen(PORT, () => {
  console.log(`La Galera: API /api + estáticos ${ROOT} en puerto ${PORT}`);
});

// Cierre limpio cuando App Service reinicia el contenedor
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => server.close(() => closePool().finally(() => process.exit(0))));
}
