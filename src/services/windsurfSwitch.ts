import * as vscode from 'vscode';
import { AccountStore } from './accountStore';
import { WindsurfApi } from './windsurfApi';
import { AvwAccount, WindsurfAuthContext, WindsurfTarget } from '../types/windsurf';

export interface SwitchResult {
  success: boolean;
  error?: string;
  callbackUrl?: string;
}

export class WindsurfSwitchService {
  public constructor(
    private readonly api: WindsurfApi,
    private readonly store: AccountStore
  ) {}

  public async switchAccount(accountId: string, target: WindsurfTarget = { clientType: 'windsurf' }): Promise<SwitchResult> {
    const account = await this.store.get(accountId);
    if (!account) {
      return { success: false, error: '账号不存在' };
    }
    if (!account.authToken || !account.authToken.startsWith('auth1_')) {
      return { success: false, error: '当前版本只支持 Auth1 账号切换' };
    }

    const refreshed = await this.ensureSession(account);
    const auth = this.toAuthContext(refreshed);
    try {
      const oneTimeToken = await this.api.getOneTimeAuthToken(auth);
      const callbackUrl = buildCallbackUrl(oneTimeToken, target);
      await vscode.env.openExternal(vscode.Uri.parse(callbackUrl));
      await this.store.upsert(refreshed);
      return { success: true, callbackUrl };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  private async ensureSession(account: AvwAccount): Promise<AvwAccount> {
    if (account.sessionToken) {
      return account;
    }
    if (!account.authToken) {
      throw new Error('账号缺少 Auth1 Token');
    }
    const postAuth = await this.api.postAuth(account.authToken, account.devinPrimaryOrgId || '');
    return {
      ...account,
      sessionToken: postAuth.sessionToken,
      authToken: postAuth.auth1Token || account.authToken,
      devinAccountId: postAuth.accountId || account.devinAccountId,
      devinPrimaryOrgId: postAuth.primaryOrgId || account.devinPrimaryOrgId || postAuth.orgs[0]?.id,
      updatedAt: new Date().toISOString(),
    };
  }

  private toAuthContext(account: AvwAccount): WindsurfAuthContext {
    if (!account.sessionToken) {
      throw new Error('账号缺少 session token');
    }
    return {
      token: account.sessionToken,
      devinAuth1Token: account.authToken,
      devinAccountId: account.devinAccountId,
      devinPrimaryOrgId: account.devinPrimaryOrgId,
    };
  }
}

function buildCallbackUrl(oneTimeToken: string, target: WindsurfTarget): string {
  const scheme = target.clientType === 'windsurf-next' ? 'windsurf-next' : 'windsurf';
  const state = randomState();
  const fragment = `access_token=${encodeURIComponent(oneTimeToken)}&state=${encodeURIComponent(state)}&token_type=Bearer`;
  return `${scheme}://codeium.windsurf#${fragment}`;
}

function randomState(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
