'use strict';

const fs = require('node:fs');
const path = require('node:path');

const backendValue = String(process.env.DHAARI_API_ORIGIN || '').trim();
let backendOrigin = '';
if (backendValue) {
  let backend;
  try {
    backend = new URL(backendValue);
  } catch {
    throw new Error('DHAARI_API_ORIGIN must be a valid HTTPS origin, such as https://dhaari-api.example.com.');
  }

  if (backend.protocol !== 'https:' || backend.username || backend.password || backend.pathname !== '/' || backend.search || backend.hash) {
    throw new Error('DHAARI_API_ORIGIN must contain only an HTTPS origin, without credentials, a path, query, or fragment.');
  }
  backendOrigin = backend.origin;
}

const root = path.resolve(__dirname, '..');
const publishDir = path.join(root, 'dist');
fs.rmSync(publishDir, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), publishDir, { recursive: true });
const redirectsPath = path.join(publishDir, '_redirects');
const configJsPath = path.join(publishDir, 'config.js');
fs.writeFileSync(configJsPath, `window.DHAARI_API_ORIGIN = ${JSON.stringify(backendOrigin)};\n`, 'utf8');
if (backendOrigin) {
  fs.writeFileSync(redirectsPath, `/api/* ${backendOrigin}/api/:splat 200!\n`, 'utf8');
  console.log(`API requests will be proxied/routed to ${backendOrigin}`);
} else {
  fs.rmSync(redirectsPath, { force: true });
  console.warn('DHAARI_API_ORIGIN is unset. The static site can deploy, but API features need a separately hosted backend.');
}

console.log(`Netlify publish directory prepared at ${publishDir}`);
