'use strict';

const configuredOrigin = String(process.env.DHAARI_API_ORIGIN || '').trim();
let apiOrigin = '';

if (configuredOrigin) {
  let parsed;
  try {
    parsed = new URL(configuredOrigin);
  } catch {
    throw new Error('DHAARI_API_ORIGIN must be a valid HTTPS origin, such as https://dhaari-api.onrender.com.');
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('DHAARI_API_ORIGIN must be only an HTTPS origin, without credentials, a path, query, or fragment.');
  }
  apiOrigin = parsed.origin;
}

module.exports = {
  config: {
    framework: null,
    outputDirectory: 'public',
    rewrites: apiOrigin
      ? [{ source: '/api/:path*', destination: `${apiOrigin}/api/:path*` }]
      : [],
  },
};
