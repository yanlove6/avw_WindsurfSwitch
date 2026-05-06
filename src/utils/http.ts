import * as https from 'https';

export interface HttpResponseBuffer {
  statusCode: number;
  statusMessage: string;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

export function httpPostBuffer(url: string, body: Buffer, headers: Record<string, string> = {}, timeoutMs = 30000): Promise<HttpResponseBuffer> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port ? Number(u.port) : 443,
      path: `${u.pathname}${u.search}`,
      method: 'POST',
      timeout: timeoutMs,
      headers: {
        'content-length': String(body.length),
        ...headers,
      },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode || 0,
          statusMessage: res.statusMessage || '',
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('request timeout'));
    });
    req.write(body);
    req.end();
  });
}

export function httpPostJson(url: string, payload: unknown, headers: Record<string, string> = {}, timeoutMs = 30000): Promise<HttpResponseBuffer> {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  return httpPostBuffer(url, body, {
    'content-type': 'application/json',
    ...headers,
  }, timeoutMs);
}

export function requireSuccess(resp: HttpResponseBuffer, label: string): Buffer {
  if (resp.statusCode < 200 || resp.statusCode >= 300) {
    const text = resp.body.toString('utf8').slice(0, 500);
    throw new Error(`${label} HTTP ${resp.statusCode}: ${text}`);
  }
  return resp.body;
}
