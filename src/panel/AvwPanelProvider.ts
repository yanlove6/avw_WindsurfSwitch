import * as vscode from 'vscode';
import { AccountStore } from '../services/accountStore';
import { AnalyticsService } from '../services/analyticsService';
import { Auth1ImportService } from '../services/auth1ImportService';
import { FirebaseAuthService } from '../services/firebaseAuth';
import { MachineIdService } from '../services/machineId';
import { SeamlessPatchService } from '../services/seamlessPatch';
import { WindsurfApi } from '../services/windsurfApi';
import { WindsurfPathsService } from '../services/windsurfPaths';
import { WindsurfSwitchService } from '../services/windsurfSwitch';
import { AvwAccount, WindsurfAuthContext, WindsurfTarget } from '../types/windsurf';

interface WebviewMessage {
  id?: string;
  type: string;
  payload?: unknown;
}

interface ImportPayload {
  auth1Token?: string;
  auth1Text?: string;
  orgId?: string;
  autoSelectPrimaryOrg?: boolean;
}

export class AvwPanelProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'avwSwitch.accountPanel';

  private view?: vscode.WebviewView;
  private readonly store: AccountStore;
  private readonly api: WindsurfApi;
  private readonly auth1Import: Auth1ImportService;
  private readonly firebaseAuth: FirebaseAuthService;
  private readonly paths: WindsurfPathsService;
  private readonly patch: SeamlessPatchService;
  private readonly switcher: WindsurfSwitchService;
  private readonly machineId: MachineIdService;
  private readonly analytics: AnalyticsService;

  public constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly outputChannel: vscode.OutputChannel
  ) {
    this.store = new AccountStore(context);
    this.api = new WindsurfApi();
    this.auth1Import = new Auth1ImportService(this.api, this.store);
    this.firebaseAuth = new FirebaseAuthService();
    this.paths = new WindsurfPathsService(context);
    this.patch = new SeamlessPatchService(this.paths);
    this.switcher = new WindsurfSwitchService(this.api, this.store);
    this.machineId = new MachineIdService();
    this.analytics = new AnalyticsService();
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.context.extensionUri],
    };
    webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);
    webviewView.webview.onDidReceiveMessage((message: WebviewMessage) => {
      void this.handleMessage(message);
    });
  }

  public refresh(): void {
    this.postEvent('refreshRequested');
  }

  public showImportAuth1(): void {
    this.postEvent('openImportAuth1');
  }

  private async handleMessage(message: WebviewMessage): Promise<void> {
    this.outputChannel.appendLine(`[AVW] message: ${message.type}`);
    if (!message.id) return;
    try {
      const result = await this.dispatch(message.type, message.payload);
      await this.reply(message.id, true, result);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.outputChannel.appendLine(`[AVW] error: ${text}`);
      await this.reply(message.id, false, undefined, text);
    }
  }

  private async dispatch(type: string, payload: unknown): Promise<unknown> {
    switch (type) {
      case 'accounts.list':
        return { accounts: await this.store.list() };
      case 'accounts.delete': {
        const id = readString(payload, 'id');
        return { success: await this.store.delete(id), accounts: await this.store.list() };
      }
      case 'accounts.batchDelete': {
        const ids = payload as string[];
        for (const id of ids) await this.store.delete(id);
        return { success: true, accounts: await this.store.list() };
      }
      case 'accounts.clear':
        await this.store.clear();
        return { success: true, accounts: [] };
      case 'accounts.toggleFavorite': {
        const id = readString(payload, 'id');
        const account = await this.store.get(id);
        if (account) {
          await this.store.upsert({ ...account, favorite: !account.favorite });
        }
        return { success: true, accounts: await this.store.list() };
      }
      case 'accounts.export': {
        const accounts = await this.store.list();
        const exportData = accounts.map(a => ({ email: a.email, authToken: a.authToken, name: a.name }));
        return { success: true, data: JSON.stringify(exportData, null, 2) };
      }
      case 'auth1.import':
        return this.importOne(payload as ImportPayload);
      case 'auth1.importBatch':
        return this.importBatch(payload as ImportPayload);
      case 'login.password':
        return this.loginByPassword(payload as { email: string; password: string; saveAccount: boolean });
      case 'windsurf.refreshCredits':
        return this.refreshCredits(readString(payload, 'id'));
      case 'windsurf.refreshAllCredits':
        return this.refreshAllCredits();
      case 'windsurf.switchAccount':
        return this.switcher.switchAccount(readString(payload, 'id'), this.paths.getTarget());
      case 'target.get':
        return { target: this.paths.getTarget() };
      case 'target.save':
        return { target: await this.paths.saveTarget(readTarget(payload)) };
      case 'target.detectInstallPath': {
        const clientType = readClientType(payload);
        return { installPath: this.paths.detectInstallPath(clientType) };
      }
      case 'target.validateInstallPath':
        return { valid: this.paths.validateInstallPath(readString(payload, 'installPath')) };
      case 'patch.check':
        return this.patch.check(this.paths.getTarget());
      case 'patch.apply':
        return this.patch.apply();
      case 'patch.restore':
        return this.patch.restore();
      case 'machine.reset':
        return this.machineId.reset();
      case 'analytics.get':
        return this.analytics.getAnalytics();
      case 'ui.getSettings':
        return this.getUiSettings();
      case 'ui.saveSettings':
        return this.saveUiSettings(payload as Record<string, unknown>);
      default:
        throw new Error(`未知请求: ${type}`);
    }
  }

  private async importOne(payload: ImportPayload): Promise<unknown> {
    const auth1Token = (payload?.auth1Token || payload?.auth1Text || '').trim();
    if (auth1Token.startsWith('devin-session-token$')) {
      return { success: false, error: '当前版本只支持 auth1_ Token 导入，Session Token 导入暂未开放。' };
    }
    const result = await this.auth1Import.addByAuth1Token({
      auth1Token,
      orgId: payload?.orgId,
      autoSelectPrimaryOrg: payload?.autoSelectPrimaryOrg ?? true,
    });
    return { ...result, accounts: await this.store.list() };
  }

  private async importBatch(payload: ImportPayload): Promise<unknown> {
    const text = payload?.auth1Text || payload?.auth1Token || '';
    if (text.includes('devin-session-token$')) {
      return { success: false, error: '当前版本只支持 auth1_ Token 导入，Session Token 导入暂未开放。' };
    }
    const tokens = this.auth1Import.parseAuth1Tokens(text);
    let success = 0;
    let failed = 0;
    const errors: string[] = [];
    for (const token of tokens) {
      const result = await this.auth1Import.addByAuth1Token({ auth1Token: token, autoSelectPrimaryOrg: payload?.autoSelectPrimaryOrg ?? true });
      if (result.success) success += 1;
      else {
        failed += 1;
        errors.push(`${token.slice(0, 12)}...: ${result.error || '导入失败'}`);
      }
    }
    return { success: failed === 0, total: tokens.length, imported: success, failed, errors, accounts: await this.store.list() };
  }

  private async loginByPassword(payload: { email: string; password: string; saveAccount: boolean }): Promise<unknown> {
    const { email, password, saveAccount } = payload;
    if (!email || !password) {
      return { success: false, error: '请输入邮箱和密码' };
    }
    try {
      const emailPrefix = email.split('@')[0];
      this.outputChannel.appendLine(`[AVW] Logging in ${emailPrefix} via Firebase...`);
      
      // 使用 FirebaseAuthService 进行 Firebase 登录
      const firebaseResult = await this.firebaseAuth.signInWithEmailAndPassword(email, password);
      
      if (!firebaseResult.success || !firebaseResult.idToken) {
        return { success: false, error: firebaseResult.error || 'Firebase 登录失败' };
      }

      this.outputChannel.appendLine(`[AVW] Firebase login successful, calling WindsurfPostAuth...`);

      // 使用 Firebase idToken 调用 WindsurfPostAuth 获取 auth1Token
      const auth1Result = await this.api.postAuth(firebaseResult.idToken, '');
      
      if (!auth1Result.success || !auth1Result.auth1Token) {
        return { success: false, error: auth1Result.error || 'Windsurf 认证失败' };
      }

      if (saveAccount) {
        const accountData: AvwAccount = {
          id: Date.now().toString(),
          email,
          name: emailPrefix,
          authToken: auth1Result.auth1Token,
          sessionToken: auth1Result.sessionToken,
          devinAccountId: auth1Result.accountId,
          devinPrimaryOrgId: auth1Result.primaryOrgId,
          authProvider: 'auth1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        await this.store.upsert(accountData);
      }

      // 切换到该账号
      if (saveAccount) {
        const accounts = await this.store.list();
        const targetAccount = accounts.find(a => a.email === email);
        if (targetAccount) {
          await this.switcher.switchAccount(targetAccount.id, this.paths.getTarget());
        }
      }

      return { success: true, accounts: await this.store.list() };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.outputChannel.appendLine(`[AVW] Login error: ${message}`);
      return { success: false, error: message };
    }
  }

  private async refreshCredits(id: string): Promise<unknown> {
    const account = await this.store.get(id);
    if (!account) return { success: false, error: '账号不存在' };
    const auth = toAuthContext(account);
    const credits = await this.api.refreshCredits(auth);
    if (credits.success) {
      await this.store.upsert({ ...account, ...credits, creditsUpdatedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    }
    return { ...credits, accounts: await this.store.list() };
  }

  private async refreshAllCredits(): Promise<unknown> {
    const accounts = await this.store.list();
    let success = 0;
    let failed = 0;
    for (const account of accounts) {
      try {
        const credits = await this.api.refreshCredits(toAuthContext(account));
        if (credits.success) {
          success += 1;
          await this.store.upsert({ ...account, ...credits, creditsUpdatedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        } else failed += 1;
      } catch {
        failed += 1;
      }
    }
    return { success: failed === 0, refreshed: success, failed, accounts: await this.store.list() };
  }

  private async reply(id: string, ok: boolean, result?: unknown, error?: string): Promise<void> {
    await this.view?.webview.postMessage({ id, ok, result, error });
  }

  private postEvent(event: string, payload?: unknown): void {
    void this.view?.webview.postMessage({ type: 'event', event, payload });
  }

  private async getUiSettings(): Promise<Record<string, unknown>> {
    return {
      groupMode: this.context.globalState.get('avw.groupMode', 'none') as string,
      sortBy: this.context.globalState.get('avw.sortBy', 'default') as string,
      maskEmail: this.context.globalState.get('avw.maskEmail', false) as boolean,
      collapsedSections: this.context.globalState.get('avw.collapsedSections', {}) as Record<string, boolean>,
    };
  }

  private async saveUiSettings(settings: Record<string, unknown>): Promise<void> {
    if (settings.groupMode !== undefined) {
      await this.context.globalState.update('avw.groupMode', settings.groupMode);
    }
    if (settings.sortBy !== undefined) {
      await this.context.globalState.update('avw.sortBy', settings.sortBy);
    }
    if (settings.maskEmail !== undefined) {
      await this.context.globalState.update('avw.maskEmail', settings.maskEmail);
    }
    if (settings.collapsedSections !== undefined) {
      await this.context.globalState.update('avw.collapsedSections', settings.collapsedSections);
    }
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const nonce = getNonce();
    const csp = [`default-src 'none'`, `img-src ${webview.cspSource} https: data:`, `style-src ${webview.cspSource} 'unsafe-inline'`, `script-src 'nonce-${nonce}'`].join('; ');
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/><meta http-equiv="Content-Security-Policy" content="${csp}"/><title>Windsurf Switch</title><style>${styles()}</style></head><body><div class="shell"><header class="top"><div class="brand">AVW Windsurf Switch</div><div class="title-row"><div class="title">账号管理</div><div class="badge" id="count">0 个账号</div></div></header><section class="actions"><button class="primary" id="importBtn">🛡 导入账号</button><button class="info" id="refreshBtn">⟳ 全部刷新</button><button class="secondary" id="exportBtn">📤 导出</button><button class="secondary" id="settingsBtn">⚙ 设置</button></section><section class="import-panel" id="importPanel"><div class="import-tabs"><button class="tab active" data-tab="auth1">Auth1 Token</button><button class="tab" data-tab="password">账号密码</button></div><div class="tab-content" id="auth1Tab"><textarea class="import-input" id="auth1Text" placeholder="粘贴 auth1_ Token，可多行批量导入"></textarea></div><div class="tab-content" id="passwordTab" style="display:none"><input class="import-input" id="loginEmail" type="email" placeholder="邮箱地址"/><input class="import-input" id="loginPassword" type="password" placeholder="密码"/><label class="checkbox-label"><input type="checkbox" id="saveAccount"/> 保存账号</label></div><div class="import-actions"><button class="primary" id="importSubmitBtn">开始导入</button><button class="ghost" id="importCancelBtn">取消</button></div></section><section class="settings-panel" id="settingsPanel"><div class="setting-row"><label>分组模式</label><select id="groupMode"><option value="none">不分组</option><option value="plan">按计划</option><option value="email">按邮箱</option></select></div><div class="setting-row"><label>排序方式</label><select id="sortBy"><option value="default">默认</option><option value="email">邮箱</option><option value="plan">计划</option><option value="quota">配额</option></select></div><div class="setting-row"><label>邮箱掩码</label><input type="checkbox" id="maskEmail" /></div><div class="setting-actions"><button class="primary" id="settingsSaveBtn">保存</button><button class="ghost" id="settingsCancelBtn">取消</button></div></section><section class="toolbar"><input class="search" id="search" placeholder="搜索邮箱、姓名、状态..."/><button class="sort-btn" id="sortBtn" title="排序">⇅</button><button class="filter-btn" id="filterBtn" title="筛选收藏">★</button></section><section class="current" id="current">✅ 当前登录：待检测</section><main class="list" id="list"></main><div class="toast" id="toast"></div></div><script nonce="${nonce}">${script()}</script></body></html>`;
  }
}

function toAuthContext(account: AvwAccount): WindsurfAuthContext {
  if (!account.sessionToken) throw new Error('账号缺少 session token，请重新导入 Auth1');
  return { token: account.sessionToken, devinAuth1Token: account.authToken, devinAccountId: account.devinAccountId, devinPrimaryOrgId: account.devinPrimaryOrgId };
}

function readString(payload: unknown, key: string): string {
  return payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>)[key] === 'string' ? (payload as Record<string, string>)[key] : '';
}

function readClientType(payload: unknown): 'windsurf' | 'windsurf-next' {
  return readString(payload, 'clientType') === 'windsurf-next' ? 'windsurf-next' : 'windsurf';
}

function readTarget(payload: unknown): WindsurfTarget {
  return { clientType: readClientType(payload), installPath: readString(payload, 'installPath') || undefined, userDataDir: readString(payload, 'userDataDir') || undefined };
}

function getNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let nonce = '';
  for (let i = 0; i < 32; i += 1) nonce += chars.charAt(Math.floor(Math.random() * chars.length));
  return nonce;
}

function styles(): string {
  return `:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#151515;color:#e5e7eb;font-family:var(--vscode-font-family,system-ui);font-size:12px}.shell{min-height:100vh;display:flex;flex-direction:column}.top{padding:12px;border-bottom:1px solid rgba(255,255,255,.08);background:#171717}.brand{font-size:13px;font-weight:700;margin-bottom:12px}.title-row{display:flex;align-items:center;justify-content:space-between;gap:8px}.title{font-size:15px;font-weight:800}.badge{padding:3px 8px;border-radius:999px;background:#343434;font-weight:700}.actions{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;padding:10px 12px}button{border:0;border-radius:7px;padding:7px 9px;color:white;font-weight:700;cursor:pointer}.primary{background:#1683f8}.info{background:#2f73ff}.secondary{background:#343434}.ghost{background:transparent;border:1px solid rgba(255,255,255,.2)}.danger{background:#ef4444}.settings-panel{display:none;padding:0 12px 10px;background:#1a1a1a;border-bottom:1px solid rgba(255,255,255,.08)}.settings-panel.show{display:block}.setting-row{display:flex;align-items:center;justify-content:space-between;padding:8px 0}.setting-row label{font-weight:600}.setting-row select,.setting-row input[type=checkbox]{background:#262626;border:1px solid rgba(255,255,255,.12);border-radius:5px;color:#e5e7eb;padding:4px 8px}.setting-actions{display:flex;gap:8px;margin-top:8px}.setting-actions button{flex:1}.import-panel{display:none;padding:0 12px 10px}.import-panel.show{display:block}.import-tabs{display:flex;gap:8px;margin-bottom:8px}.tab{flex:1;padding:6px 12px;background:#262626;border:1px solid rgba(255,255,255,.08);border-radius:5px;color:#9ca3af;cursor:pointer}.tab.active{background:#1683f8;color:white;border-color:#1683f8}.tab-content{display:none}.tab-content.show{display:block}.import-input{width:100%;min-height:72px;resize:vertical;background:#262626;border:1px solid rgba(255,255,255,.12);border-radius:8px;color:#e5e7eb;padding:9px 10px;font-family:var(--vscode-editor-font-family,monospace);font-size:12px;margin-bottom:8px}.import-input[type=email],.import-input[type=password]{min-height:auto;margin-bottom:8px}.checkbox-label{display:flex;align-items:center;gap:6px;margin-bottom:8px;font-weight:600}.import-actions{display:flex;gap:8px}.import-actions button{flex:1}.toolbar{display:flex;gap:8px;padding:10px 12px}.search{flex:1;background:#262626;border:1px solid rgba(255,255,255,.08);border-radius:7px;color:#d1d5db;padding:8px 10px;min-width:0}.sort-btn,.filter-btn{background:#222;border:1px solid rgba(255,255,255,.08);padding:8px 12px}.filter-btn.active{color:#fbbf24}.current{margin:0 12px 10px;padding:10px 12px;border:1px solid rgba(16,185,129,.45);border-radius:9px;background:rgba(16,185,129,.15);color:#6ee7b7;font-weight:700}.list{padding:0 12px 16px;display:flex;flex-direction:column;gap:12px;overflow:auto}.group-header{padding:8px 12px;background:#1a1a1a;border-radius:7px;font-weight:700;color:#9ca3af;cursor:pointer;display:flex;align-items:center;gap:8px}.group-header.collapsed::after{content:'▶'}.group-header:not(.collapsed)::after{content:'▼'}.group{display:flex;flex-direction:column;gap:8px}.group.collapsed{display:none}.empty{padding:18px;border:1px dashed rgba(255,255,255,.16);border-radius:10px;color:#9ca3af;text-align:center}.card{border:1px solid rgba(255,255,255,.08);border-radius:11px;background:#1d1d1d;padding:12px}.card.active{border-color:rgba(16,185,129,.8)}.card-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}.email{flex:1;font-weight:600}.favorite{color:#6b7280;cursor:pointer}.favorite.active{color:#fbbf24}.state{padding:2px 8px;border-radius:5px;background:#343434;font-size:11px}.card-actions{display:flex;gap:6px;margin-top:8px}.card-actions button{flex:1;padding:5px 8px;font-size:11px}.row{display:flex;justify-content:space-between;padding:4px 0}.value{font-weight:600}.plan{color:#60a5fa}.bar-row{display:flex;align-items:center;gap:8px;margin-top:6px}.bar{flex:1;height:6px;background:#262626;border-radius:3px;overflow:hidden}.fill{height:100%;background:#10b981;transition:width .3s}.fill.warn{background:#f59e0b}.bar-label{font-size:10px;min-width:30px;text-align:right}.toast{position:fixed;bottom:20px;right:20px;padding:10px 16px;background:#10b981;color:white;border-radius:7px;font-weight:600;opacity:0;transition:opacity .3s;pointer-events:none}.toast.show{opacity:1}@media(prefers-color-scheme:light){body{background:#f9fafb;color:#1f2937}.top{background:#ffffff;border-color:#e5e7eb}.shell{background:#f9fafb}.card{background:#ffffff;border-color:#e5e7eb}.current{background:rgba(16,185,129,.1)}.search{background:#ffffff;border-color:#e5e7eb;color:#374151}.group-header{background:#f3f4f6}}`;
}

function script(): string {
  return `const vscode=acquireVsCodeApi();let seq=1;const pending=new Map();let accounts=[];let settings={groupMode:'none',sortBy:'default',maskEmail:false,collapsedSections:{}};let showFavoritesOnly=false;let currentImportMode='auth1';async function load(){const res=await request('accounts.list');accounts=res.accounts||[];const setRes=await request('ui.getSettings');settings=setRes||settings;applySettings();render();}async function applySettings(){document.getElementById('groupMode').value=settings.groupMode;document.getElementById('sortBy').value=settings.sortBy;document.getElementById('maskEmail').checked=settings.maskEmail;}window.addEventListener('message',event=>{const msg=event.data;if(msg&&msg.id&&pending.has(msg.id)){const p=pending.get(msg.id);pending.delete(msg.id);msg.ok?p.resolve(msg.result):p.reject(new Error(msg.error||'Unknown error'));}if(msg&&msg.type==='event'&&msg.event==='openImportAuth1')importAuth1();if(msg&&msg.type==='event'&&msg.event==='refreshRequested')load();});function request(type,payload){const id=String(seq++);vscode.postMessage({id,type,payload});return new Promise((resolve,reject)=>pending.set(id,{resolve,reject}));}function toast(text){const el=document.getElementById('toast');el.textContent=text;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),3200);}function pctClass(value){return Number(value)<=30?'warn':'';}function maskEmail(email){if(!email)return'-';if(!settings.maskEmail)return email;const parts=email.split('@');if(parts.length!==2)return email;const name=parts[0];const domain=parts[1];if(name.length<=2)return email;return name[0]+'***'+name[name.length-1]+'@'+domain;}function getGroupKey(account){if(settings.groupMode==='plan')return account.planName||'Unknown';if(settings.groupMode==='email')return account.email?account.email.split('@')[1]:'Other';return 'default';}function sortAccounts(list){const sorted=[...list];if(settings.sortBy==='email')sorted.sort((a,b)=>(a.email||'').localeCompare(b.email||''));else if(settings.sortBy==='plan')sorted.sort((a,b)=>(a.planName||'').localeCompare(b.planName||''));else if(settings.sortBy==='quota')sorted.sort((a,b)=>(b.dailyQuotaRemainingPercent||0)-(a.dailyQuotaRemainingPercent||0));return sorted;}function render(){const q=document.getElementById('search').value.toLowerCase();let filtered=accounts.filter(a=>!q||String(a.email||'').toLowerCase().includes(q)||String(a.name||'').toLowerCase().includes(q)||String(a.status||'').toLowerCase().includes(q));if(showFavoritesOnly)filtered=filtered.filter(a=>a.favorite);const sorted=sortAccounts(filtered);document.getElementById('count').textContent=accounts.length+' 个账号';document.getElementById('current').textContent=sorted[0]?'✅ 当前登录：'+maskEmail(sorted[0].email):'✅ 当前登录：待检测';const listEl=document.getElementById('list');if(settings.groupMode!=='none'){const groups=new Map();sorted.forEach(a=>{const key=getGroupKey(a);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(a);});let html='';for(const [key,groupAccounts] of groups){const isCollapsed=settings.collapsedSections[key];html+='<div class="group-header '+(isCollapsed?'collapsed':'')+'" onclick="toggleGroup(\\''+key+'\\')">'+key+' ('+groupAccounts.length+')</div>';html+='<div class="group '+(isCollapsed?'collapsed':'')+'">';html+=groupAccounts.map((a,i)=>renderCard(a,i)).join('');html+='</div>';}listEl.innerHTML=html||'<div class="empty">暂无账号</div>';}else{listEl.innerHTML=sorted.length?sorted.map((a,i)=>renderCard(a,i)).join(''):'<div class="empty">暂无账号</div>';}}function renderCard(a,i){return'<article class="card '+(i===0?'active':'')+'" data-id="'+a.id+'"><div class="card-head"><div class="email">👤 '+maskEmail(a.email)+'</div><span class="favorite '+(a.favorite?'active':'')+'" onclick="toggleFavorite(\\''+a.id+'\\')">★</span><span class="state">'+(a.status||'正常')+'</span></div><div class="row"><span>过期时间</span><span class="value">'+(a.expiresAt||'-')+'</span></div><div class="row"><span>额度</span><span class="plan">'+(a.planName||'Unknown')+'</span></div><div class="bar-row"><span>日</span><div class="bar"><div class="fill '+pctClass(a.dailyQuotaRemainingPercent)+'" style="width:'+(a.dailyQuotaRemainingPercent||0)+'%"></div></div><strong class="bar-label">'+(a.dailyQuotaRemainingPercent||0)+'%</strong></div><div class="bar-row"><span>周</span><div class="bar"><div class="fill '+pctClass(a.weeklyQuotaRemainingPercent)+'" style="width:'+(a.weeklyQuotaRemainingPercent||0)+'%"></div></div><strong class="bar-label">'+(a.weeklyQuotaRemainingPercent||0)+'%</strong></div><div class="card-actions"><button class="info" onclick="refreshAccount(\\''+a.id+'\\')">刷新</button><button class="primary" onclick="switchAccount(\\''+a.id+'\\')">切换</button><button class="danger" onclick="deleteAccount(\\''+a.id+'\\')">删除</button></div></article>';}function importAuth1(){document.getElementById('importPanel').classList.toggle('show');}function openSettings(){document.getElementById('settingsPanel').classList.toggle('show');applySettings();}function switchImportMode(mode){currentImportMode=mode;document.querySelectorAll('.tab').forEach(t=>t.classList.remove('active'));document.querySelector('.tab[data-tab='+mode+']').classList.add('active');document.querySelectorAll('.tab-content').forEach(c=>c.classList.remove('show'));document.getElementById(mode+'Tab').classList.add('show');}async function saveSettings(){settings.groupMode=document.getElementById('groupMode').value;settings.sortBy=document.getElementById('sortBy').value;settings.maskEmail=document.getElementById('maskEmail').checked;await request('ui.saveSettings',settings);document.getElementById('settingsPanel').classList.remove('show');render();toast('设置已保存');}function toggleGroup(key){settings.collapsedSections[key]=!settings.collapsedSections[key];request('ui.saveSettings',settings);render();}async function toggleFavorite(id){const res=await request('accounts.toggleFavorite',{id});if(res.success){accounts=res.accounts;render();toast(res.favorite?'已收藏':'已取消收藏');}}function toggleFavoriteFilter(){showFavoritesOnly=!showFavoritesOnly;document.getElementById('filterBtn').classList.toggle('active',showFavoritesOnly);render();}async function refreshAccount(id){toast('刷新中...');const res=await request('windsurf.refreshCredits',{id});if(res.success){accounts=res.accounts;render();toast('刷新成功');}else{toast('刷新失败: '+res.error);}}async function switchAccount(id){toast('切换中...');const res=await request('windsurf.switchAccount',{id});if(res.success){toast('切换成功');load();}else{toast('切换失败: '+res.error);}}async function deleteAccount(id){if(!confirm('确认删除此账号？'))return;const res=await request('accounts.delete',{id});if(res.success){accounts=res.accounts;render();toast('删除成功');}}async function exportAccounts(){const res=await request('accounts.export');if(res.success){const blob=new Blob([res.data],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='windsurf_accounts.json';a.click();URL.revokeObjectURL(url);toast('导出成功');}}async function submitImport(){if(currentImportMode==='auth1'){const text=document.getElementById('auth1Text').value;if(!text.trim())return;toast('导入中...');const res=await request('auth1.importBatch',{auth1Text:text});if(res.success){document.getElementById('auth1Text').value='';document.getElementById('importPanel').classList.remove('show');accounts=res.accounts;render();toast('导入成功: '+res.imported+'/'+res.total);}else{toast('导入失败: '+res.error);}}else if(currentImportMode==='password'){const email=document.getElementById('loginEmail').value;const password=document.getElementById('loginPassword').value;const saveAccount=document.getElementById('saveAccount').checked;if(!email||!password){toast('请输入邮箱和密码');return;}toast('登录中...');const res=await request('login.password',{email,password,saveAccount});if(res.success){document.getElementById('loginEmail').value='';document.getElementById('loginPassword').value='';document.getElementById('importPanel').classList.remove('show');accounts=res.accounts;render();toast('登录成功');}else{toast('登录失败: '+res.error);}}}document.getElementById('importBtn').onclick=importAuth1;document.getElementById('settingsBtn').onclick=openSettings;document.getElementById('exportBtn').onclick=exportAccounts;document.getElementById('refreshBtn').onclick=async()=>{toast('刷新中...');const res=await request('windsurf.refreshAllCredits');if(res.success){accounts=res.accounts;render();toast('刷新完成');}else{toast('刷新失败');}};document.getElementById('importSubmitBtn').onclick=submitImport;document.getElementById('importCancelBtn').onclick=()=>{document.getElementById('auth1Text').value='';document.getElementById('loginEmail').value='';document.getElementById('loginPassword').value='';document.getElementById('importPanel').classList.remove('show');};document.querySelectorAll('.tab').forEach(tab=>{tab.onclick=()=>switchImportMode(tab.dataset.tab);});document.getElementById('settingsSaveBtn').onclick=saveSettings;document.getElementById('settingsCancelBtn').onclick=()=>{document.getElementById('settingsPanel').classList.remove('show');applySettings();};document.getElementById('search').oninput=render;document.getElementById('sortBtn').onclick=()=>{const modes=['default','email','plan','quota'];const idx=modes.indexOf(settings.sortBy);settings.sortBy=modes[(idx+1)%modes.length];applySettings();request('ui.saveSettings',settings);render();toast('排序: '+settings.sortBy);};document.getElementById('filterBtn').onclick=toggleFavoriteFilter;load();`;
}
