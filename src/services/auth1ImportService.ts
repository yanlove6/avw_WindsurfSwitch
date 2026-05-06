import { AccountStore } from './accountStore';
import { getString, ProtoJson } from './windsurfProto';
import { WindsurfApi } from './windsurfApi';
import { AddAuth1Result, AvwAccount, WindsurfAuthContext } from '../types/windsurf';

export class Auth1ImportService {
  public constructor(
    private readonly api: WindsurfApi,
    private readonly store: AccountStore
  ) {}

  public async addByAuth1Token(input: { auth1Token: string; orgId?: string | null; autoSelectPrimaryOrg?: boolean }): Promise<AddAuth1Result> {
    const auth1Token = input.auth1Token.trim();
    if (!auth1Token.startsWith('auth1_')) {
      return { success: false, error: '当前只支持 auth1_ Token 导入' };
    }
    if (auth1Token.length < 20) {
      return { success: false, error: `auth1_token 长度异常（${auth1Token.length} 字符）` };
    }

    const orgId = (input.orgId || '').trim();
    let postAuth;
    try {
      postAuth = await this.api.postAuth(auth1Token, orgId);
    } catch (error) {
      return { success: false, error: `auth1_token 无效或已过期: ${error instanceof Error ? error.message : String(error)}` };
    }

    const effectiveAuth1Token = postAuth.auth1Token || auth1Token;
    if (!orgId && !input.autoSelectPrimaryOrg && postAuth.orgs.length > 1) {
      return {
        success: false,
        requiresOrgSelection: true,
        orgs: postAuth.orgs,
        auth1Token: effectiveAuth1Token,
        error: '检测到多个组织，请选择后重试',
      };
    }

    const auth: WindsurfAuthContext = {
      token: postAuth.sessionToken || '',
      devinAuth1Token: effectiveAuth1Token,
      devinAccountId: postAuth.accountId,
      devinPrimaryOrgId: postAuth.primaryOrgId || orgId || postAuth.orgs[0]?.id,
    };

    let userInfo: ProtoJson;
    try {
      userInfo = await this.api.getCurrentUser(auth);
    } catch (error) {
      return { success: false, error: `反查账号信息失败: ${error instanceof Error ? error.message : String(error)}` };
    }

    const account = this.mapAccount(userInfo, {
      auth1Token: effectiveAuth1Token,
      sessionToken: postAuth.sessionToken || '',
      devinAccountId: postAuth.accountId,
      devinPrimaryOrgId: auth.devinPrimaryOrgId,
    });

    if (!account.email) {
      return { success: false, error: 'GetCurrentUser 响应未找到 email 字段' };
    }

    const saved = await this.store.upsert(account);
    return { success: true, account: saved, auth1Token: effectiveAuth1Token, orgs: postAuth.orgs };
  }

  public parseAuth1Tokens(text: string): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    const regex = /auth1_[A-Za-z0-9_\-]+/g;
    for (const match of text.matchAll(regex)) {
      const token = match[0];
      if (!seen.has(token)) {
        seen.add(token);
        result.push(token);
      }
    }
    return result;
  }

  private mapAccount(userInfo: ProtoJson, tokens: { auth1Token: string; sessionToken: string; devinAccountId?: string; devinPrimaryOrgId?: string }): AvwAccount {
    const userObj = asObject(userInfo.subMessage_1);
    const teamObj = asObject(userInfo.subMessage_2);
    const email = getString(userObj, 'string_3');
    const apiKey = getString(userObj, 'string_1');
    const name = getString(userObj, 'string_2') || email.split('@')[0] || 'Unknown';
    const userId = getString(userObj, 'string_6');
    const teamId = getString(teamObj, 'string_1') || getString(userObj, 'string_7');
    const planName = ['string_2', 'string_3', 'string_4', 'string_5', 'string_6', 'string_7']
      .map((key) => getString(teamObj, key))
      .find((value) => value && !value.includes('@')) || '';
    const now = new Date().toISOString();
    return {
      id: '',
      email,
      name,
      status: 'active',
      authProvider: 'auth1',
      authToken: tokens.auth1Token,
      sessionToken: tokens.sessionToken,
      apiKey,
      userId,
      teamId,
      planName,
      devinAccountId: tokens.devinAccountId,
      devinPrimaryOrgId: tokens.devinPrimaryOrgId,
      createdAt: now,
      updatedAt: now,
    };
  }
}

function asObject(value: unknown): ProtoJson {
  if (Array.isArray(value)) {
    const firstObject = value.find((item) => item && typeof item === 'object');
    return firstObject && typeof firstObject === 'object' ? firstObject as ProtoJson : {};
  }
  return value && typeof value === 'object' ? value as ProtoJson : {};
}
