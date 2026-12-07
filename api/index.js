import app from './app.js';

export default function handler(req, res) {
  try {
    const rawUrl = req.url || '/';
    const parsed = new URL(rawUrl, 'http://localhost');
    const rewrittenApiPath = parsed.searchParams.get('__apiPath');

    if (rewrittenApiPath && rewrittenApiPath.startsWith('/api')) {
      parsed.searchParams.delete('__apiPath');
      const remainingQs = parsed.searchParams.toString();
      req.url = `${rewrittenApiPath}${remainingQs ? `?${remainingQs}` : ''}`;
    } else {
      const matched =
        req.headers['x-forwarded-uri'] ||
        req.headers['x-invoke-path'] ||
        req.headers['x-vercel-matched-path'] ||
        req.headers['x-matched-path'];
      if (
        matched &&
        typeof matched === 'string' &&
        matched.startsWith('/api') &&
        !matched.startsWith('/api/index')
      ) {
        req.url = matched;
      }
    }
  } catch (_) {}

  return app(req, res);
}
