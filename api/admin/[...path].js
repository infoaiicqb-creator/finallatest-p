import app from '../app.js';

export default function handler(req, res) {
  const matched = req.headers['x-vercel-matched-path'] || req.headers['x-matched-path'] || req.headers['x-forwarded-uri'] || req.headers['x-invoke-path'];
  if (matched && matched.startsWith('/api')) {
    req.url = matched;
  } else if (!req.url.startsWith('/api/admin') && !req.url.startsWith('/admin')) {
    req.url = `/api/admin${req.url.startsWith('/') ? req.url : '/' + req.url}`;
  }
  return app(req, res);
}
