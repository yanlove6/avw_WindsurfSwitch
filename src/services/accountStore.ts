import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { AvwAccount } from '../types/windsurf';

const ACCOUNTS_KEY = 'avw.accounts';
const SECRET_PREFIX = 'avw.secret.';

export class AccountStore {
  public constructor(private readonly context: vscode.ExtensionContext) {}

  public async list(): Promise<AvwAccount[]> {
    const stored = this.context.globalState.get<AvwAccount[]>(ACCOUNTS_KEY, []);
    const accounts: AvwAccount[] = [];
    for (const item of stored) {
      accounts.push(await this.hydrate(item));
    }
    return accounts;
  }

  public async get(id: string): Promise<AvwAccount | undefined> {
    const accounts = await this.list();
    return accounts.find((account) => account.id === id);
  }

  public async upsert(account: AvwAccount): Promise<AvwAccount> {
    const now = new Date().toISOString();
    const accounts = this.context.globalState.get<AvwAccount[]>(ACCOUNTS_KEY, []);
    const existingIndex = accounts.findIndex((item) => item.id === account.id || item.email === account.email || (!!account.authToken && item.authToken === account.authToken));
    const existing = existingIndex >= 0 ? accounts[existingIndex] : undefined;
    const full: AvwAccount = {
      ...existing,
      ...account,
      id: existing?.id || account.id || createId(),
      createdAt: existing?.createdAt || account.createdAt || now,
      updatedAt: now,
    };

    await this.storeSecrets(full);
    const safe = this.stripSecrets(full);
    if (existingIndex >= 0) {
      accounts[existingIndex] = safe;
    } else {
      accounts.push(safe);
    }
    await this.context.globalState.update(ACCOUNTS_KEY, accounts);
    return full;
  }

  public async delete(id: string): Promise<boolean> {
    const accounts = this.context.globalState.get<AvwAccount[]>(ACCOUNTS_KEY, []);
    const next = accounts.filter((account) => account.id !== id);
    if (next.length === accounts.length) {
      return false;
    }
    await this.context.secrets.delete(`${SECRET_PREFIX}${id}.authToken`);
    await this.context.secrets.delete(`${SECRET_PREFIX}${id}.sessionToken`);
    await this.context.secrets.delete(`${SECRET_PREFIX}${id}.apiKey`);
    await this.context.globalState.update(ACCOUNTS_KEY, next);
    return true;
  }

  public async clear(): Promise<void> {
    const accounts = this.context.globalState.get<AvwAccount[]>(ACCOUNTS_KEY, []);
    for (const account of accounts) {
      await this.context.secrets.delete(`${SECRET_PREFIX}${account.id}.authToken`);
      await this.context.secrets.delete(`${SECRET_PREFIX}${account.id}.sessionToken`);
      await this.context.secrets.delete(`${SECRET_PREFIX}${account.id}.apiKey`);
    }
    await this.context.globalState.update(ACCOUNTS_KEY, []);
  }

  private async hydrate(account: AvwAccount): Promise<AvwAccount> {
    return {
      ...account,
      authToken: await this.context.secrets.get(`${SECRET_PREFIX}${account.id}.authToken`) || account.authToken,
      sessionToken: await this.context.secrets.get(`${SECRET_PREFIX}${account.id}.sessionToken`) || account.sessionToken,
      apiKey: await this.context.secrets.get(`${SECRET_PREFIX}${account.id}.apiKey`) || account.apiKey,
    };
  }

  private async storeSecrets(account: AvwAccount): Promise<void> {
    if (account.authToken) {
      await this.context.secrets.store(`${SECRET_PREFIX}${account.id}.authToken`, account.authToken);
    }
    if (account.sessionToken) {
      await this.context.secrets.store(`${SECRET_PREFIX}${account.id}.sessionToken`, account.sessionToken);
    }
    if (account.apiKey) {
      await this.context.secrets.store(`${SECRET_PREFIX}${account.id}.apiKey`, account.apiKey);
    }
  }

  private stripSecrets(account: AvwAccount): AvwAccount {
    const safe = { ...account };
    delete safe.authToken;
    delete safe.sessionToken;
    delete safe.apiKey;
    return safe;
  }
}

function createId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return crypto.randomBytes(16).toString('hex');
}
