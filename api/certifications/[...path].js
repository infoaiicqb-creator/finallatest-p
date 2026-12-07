import app from '../app.js';

export default function handler(req, res) {
  const matched = req.headers['x-vercel-matched-path'] || req.headers['x-matched-path'] || req.headers['x-forwarded-uri'] || req.headers['x-invoke-path'];
  if (matched && matched.startsWith('/api')) {
    req.url = matched;
  } else if (!req.url.startsWith('/api/certifications') && !req.url.startsWith('/certifications')) {
    req.url = `/api/certifications${req.url.startsWith('/') ? req.url : '/' + req.url}`;
  }
  return app(req, res);
}
