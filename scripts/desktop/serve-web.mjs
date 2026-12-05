import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..');
const distDir = path.resolve(repoRoot, 'artifacts', 'readwell', 'dist');

function resolvePort() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    } else if (arg === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
  }
  const envPort = Number(process.env.PORT || '8081');
  return Number.isInteger(envPort) && envPort > 0 ? envPort : 8081;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

function isInsideDist(targetPath) {
  return targetPath === distDir || targetPath.startsWith(distDir + path.sep);
}

function isStaticAssetPath(urlPathname) {
  if (urlPathname.startsWith('/_expo/') || urlPathname.startsWith('/assets/')) {
    return true;
  }
  const ext = path.posix.extname(urlPathname).toLowerCase();
  return Boolean(ext && ext !== '.html');
}

function sendFile(res, filePath, urlPathname) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = urlPathname.startsWith('/_expo/static/')
    ? 'public, max-age=31536000, immutable'
    : ext === '.html'
      ? 'no-cache'
      : 'public, max-age=3600';

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
      return;
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      'Content-Length': data.length,
    });
    res.end(data);
  });
}

const port = resolvePort();
const host = '127.0.0.1';

function handleRequest(req, res) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  let decodedPathname;
  try {
    decodedPathname = decodeURIComponent(parsedUrl.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  if (decodedPathname === '/__readwell_desktop_health') {
    const payload = JSON.stringify({
      status: 'ok',
      app: 'readwell-desktop',
      distDir,
    });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Content-Length': Buffer.byteLength(payload),
    });
    res.end(method === 'HEAD' ? undefined : payload);
    return;
  }

  if (decodedPathname.includes('\0')) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const relativeUrlPath = decodedPathname.replace(/^\/+/, '');
  const candidatePath = path.resolve(distDir, relativeUrlPath);

  if (!isInsideDist(candidatePath)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
    sendFile(res, candidatePath, decodedPathname);
    return;
  }

  // Support clean sub-paths exported as <route>.html or <route>/index.html when present
  const htmlCandidates = [
    path.resolve(candidatePath, 'index.html'),
    path.resolve(`${candidatePath}.html`),
  ];
  for (const htmlFile of htmlCandidates) {
    if (isInsideDist(htmlFile) && fs.existsSync(htmlFile) && fs.statSync(htmlFile).isFile()) {
      sendFile(res, htmlFile, '/index.html');
      return;
    }
  }

  if (isStaticAssetPath(decodedPathname)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const indexHtmlPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ReadWell web build not found. Run scripts/desktop/build-desktop.ps1 first.');
    return;
  }

  sendFile(res, indexHtmlPath, '/index.html');
}

const server = http.createServer(handleRequest);
let ipv6Server = null;

server.listen(port, host, () => {
  console.log(`ReadWell desktop web server listening at http://${host}:${port} (dist: ${distDir})`);
});

// Also bind loopback IPv6 (::1) when available so Windows `localhost` resolves with zero timeout
try {
  ipv6Server = http.createServer(handleRequest);
  ipv6Server.on('error', () => {
    ipv6Server = null;
  });
  ipv6Server.listen(port, '::1');
} catch {
  ipv6Server = null;
}

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down ReadWell desktop web server...`);
  if (ipv6Server) {
    try {
      ipv6Server.close();
    } catch {
      // ignore
    }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
