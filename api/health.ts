interface ReqLike {
  method?: string;
}

interface ResLike {
  setHeader(name: string, value: string): unknown;
  status(code: number): ResLike;
  json(body: unknown): unknown;
}

export default function handler(req: ReqLike, res: ResLike) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'طريقة الطلب غير مدعومة.' });
  }
  return res.status(200).json({
    ok: true,
    service: 'itqan-api',
    env: process.env.VERCEL_ENV || process.env.NODE_ENV || 'production',
    aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    ts: new Date().toISOString(),
  });
}
