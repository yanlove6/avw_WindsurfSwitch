import * as https from 'https';

interface DevinAuthResult {
  success: boolean;
  error?: string;
  auth1Token?: string;
  userId?: string;
  email?: string;
}

export class FirebaseAuthService {
  private readonly devinAuthUrl: string;

  constructor() {
    this.devinAuthUrl = 'windsurf.com';
  }

  public async signInWithEmailAndPassword(email: string, password: string): Promise<DevinAuthResult> {
    return this.devinAuthLogin(email, password);
  }

  private devinAuthLogin(email: string, password: string): Promise<DevinAuthResult> {
    return new Promise((resolve) => {
      const body = JSON.stringify({
        email,
        password
      });

      const options = {
        hostname: this.devinAuthUrl,
        port: 443,
        path: '/_devin-auth/password/login',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        }
      };

      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk: Buffer) => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            const result = JSON.parse(data);
            if (result.token) {
              resolve({
                success: true,
                auth1Token: result.token,
                userId: result.user_id,
                email: result.email
              });
            } else {
              resolve({
                success: false,
                error: result.error || result.message || '凭据无效'
              });
            }
          } catch (error) {
            resolve({
              success: false,
              error: '响应解析失败'
            });
          }
        });
      });

      req.on('error', (error) => {
        resolve({
          success: false,
          error: error.message || '网络错误'
        });
      });

      req.write(body);
      req.end();
    });
  }
}
