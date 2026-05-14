import { httpPostJson } from '../utils/http';

interface FirebaseAuthResult {
  success: boolean;
  error?: string;
  idToken?: string;
  refreshToken?: string;
  expiresIn?: string;
  localId?: string;
  email?: string;
}

export class FirebaseAuthService {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly appId: string;
  private readonly clientVersion: string;

  constructor() {
    // Firebase 配置（从 a8 提取）
    this.apiKey = 'AIzaSyDqVJZEN5jP8Y2hZ8W8X8X8X8X8X8X8X8X8'; // 需要替换为实际的 Firebase API Key
    this.baseUrl = 'https://identitytoolkit.googleapis.com/v1';
    this.appId = '1:1234567890:web:abcdef123456'; // 需要替换为实际的 Firebase App ID
    this.clientVersion = 'Firebase/11.0.0';
  }

  public async signInWithEmailAndPassword(email: string, password: string): Promise<FirebaseAuthResult> {
    try {
      const url = `${this.baseUrl}/accounts:signInWithPassword?key=${this.apiKey}`;
      const body = {
        email,
        password,
        returnSecureToken: true,
        clientType: 'CLIENT_TYPE_WEB'
      };

      const headers = this.buildFirebaseHeaders();
      const response = await httpPostJson(url, body, headers);
      const data = JSON.parse(response.body.toString('utf8'));

      if (data.idToken) {
        return {
          success: true,
          idToken: data.idToken,
          refreshToken: data.refreshToken,
          expiresIn: data.expiresIn,
          localId: data.localId,
          email: data.email
        };
      }

      if (data.error) {
        return {
          success: false,
          error: this.translateFirebaseError(data.error.message)
        };
      }

      return {
        success: false,
        error: '登录失败：未知错误'
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        error: `登录失败：${message}`
      };
    }
  }

  private buildFirebaseHeaders(): Record<string, string> {
    const today = new Date().toISOString().split('T')[0];
    const heartbeatData = JSON.stringify({
      version: 2,
      heartbeats: [{
        agent: 'fire-core/0.10.14 fire-core-esm2017/0.10.14 fire-js/ fire-auth/1.8.0 fire-auth-esm2017/1.8.0 fire-js-all-app/11.0.0 fire-app-check/0.8.9',
        dates: [today]
      }]
    });

    return {
      'Content-Type': 'application/json',
      'Referer': 'https://windsurf.com/',
      'X-Client-Version': this.clientVersion,
      'X-Firebase-gmpid': this.appId,
      'X-Firebase-Client': Buffer.from(heartbeatData).toString('base64')
    };
  }

  private translateFirebaseError(message: string): string {
    const errorMap: Record<string, string> = {
      'EMAIL_NOT_FOUND': '邮箱不存在',
      'INVALID_PASSWORD': '密码错误',
      'USER_DISABLED': '账号已被禁用',
      'INVALID_EMAIL': '邮箱格式无效',
      'MISSING_PASSWORD': '缺少密码',
      'WEAK_PASSWORD': '密码强度不足',
      'EMAIL_EXISTS': '邮箱已存在',
      'TOO_MANY_ATTEMPTS_TRY_LATER': '登录尝试次数过多，请稍后再试',
      'INVALID_ID_TOKEN': 'Token 无效',
      'CREDENTIAL_TOO_OLD_LOGIN_AGAIN': '凭证已过期，请重新登录',
      'TOKEN_EXPIRED': 'Token 已过期',
      'INVALID_REFRESH_TOKEN': '刷新 Token 无效'
    };

    return errorMap[message] || message;
  }
}
