import * as vscode from 'vscode';
import { AccountStore } from '../services/accountStore';
import { AnalyticsService } from '../services/analyticsService';
import { Auth1ImportService } from '../services/auth1ImportService';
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
      case 'accounts.clear':
        await this.store.clear();
        return { success: true, accounts: [] };
      case 'auth1.import':
        return this.importOne(payload as ImportPayload);
      case 'auth1.importBatch':
        return this.importBatch(payload as ImportPayload);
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

  private getHtmlForWebview(webview: vscode.Webview): string {
    const nonce = getNonce();
    const csp = [`default-src 'none'`, `img-src ${webview.cspSource} https: data:`, `style-src ${webview.cspSource} 'unsafe-inline'`, `script-src 'nonce-${nonce}'`].join('; ');
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/><meta http-equiv="Content-Security-Policy" content="${csp}"/><title>Windsurf Switch</title><style>${styles()}</style></head><body><div class="shell"><header class="top"><div class="brand">Windsurf Switch</div><div class="title-row"><div class="title">Windsurf 账号管理</div><div class="badge" id="count">0 个账号</div></div></header><section class="actions"><button class="primary" id="importBtn">🛡 导入 Auth1</button><button class="info" id="refreshBtn">⟳ 全部刷新</button></section><section class="import-panel" id="importPanel"><textarea class="import-input" id="auth1Text" placeholder="粘贴 auth1_ Token，可多行批量导入"></textarea><div class="import-actions"><button class="primary" id="importSubmitBtn">开始导入</button><button class="ghost" id="importCancelBtn">取消</button></div></section><section class="toolbar"><input class="search" id="search" placeholder="搜索邮箱、姓名、状态..."/></section><section class="current" id="current">✅ 当前登录：待检测</section><main class="list" id="list"></main><div class="toast" id="toast"></div></div><script nonce="${nonce}">${script()}</script></body></html>`;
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
  return `:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#151515;color:#e5e7eb;font-family:var(--vscode-font-family,system-ui);font-size:12px}.shell{min-height:100vh;display:flex;flex-direction:column}.top{padding:12px;border-bottom:1px solid rgba(255,255,255,.08);background:#171717}.brand{font-size:13px;font-weight:700;margin-bottom:12px}.title-row{display:flex;align-items:center;justify-content:space-between;gap:8px}.title{font-size:15px;font-weight:800}.badge{padding:3px 8px;border-radius:999px;background:#343434;font-weight:700}.actions{display:grid;grid-template-columns:1fr 1fr;gap:7px;padding:10px 12px}button{border:0;border-radius:7px;padding:7px 9px;color:white;font-weight:700;cursor:pointer}.primary{background:#1683f8}.info{background:#2f73ff}.danger{background:#ef4444}.import-panel{display:none;padding:0 12px 10px}.import-panel.show{display:block}.import-input{width:100%;min-height:72px;resize:vertical;background:#262626;border:1px solid rgba(255,255,255,.12);border-radius:8px;color:#e5e7eb;padding:9px 10px;font-family:var(--vscode-editor-font-family,monospace);font-size:12px}.import-actions{display:flex;gap:8px;margin-top:8px}.import-actions button{flex:1}.toolbar{display:flex;gap:8px;padding:10px 12px}.search{flex:1;background:#262626;border:1px solid rgba(255,255,255,.08);border-radius:7px;color:#d1d5db;padding:8px 10px;min-width:0}.sort{background:#222;border:1px solid rgba(255,255,255,.08)}.current{margin:0 12px 10px;padding:10px 12px;border:1px solid rgba(16,185,129,.45);border-radius:9px;background:rgba(16,185,129,.15);color:#6ee7b7;font-weight:700}.list{padding:0 12px 16px;display:flex;flex-direction:column;gap:12px;overflow:auto}.empty{padding:18px;border:1px dashed rgba(255,255,255,.16);border-radius:10px;color:#9ca3af;text-align:center}.card{border:1px solid rgba(255,255,255,.08);border-radius:11px;background:#1d1d1d;padding:12px}.card.active{border-color:rgba(16,185,129,.8)}.card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px}.email{font-weight:800;color:#f9fafb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.state{padding:3px 7px;border-radius:999px;background:rgba(16,185,129,.18);color:#34d399;font-weight:800}.row{display:flex;justify-content:space-between;color:#9ca3af;margin:8px 0;gap:8px}.value{color:#f3f4f6;font-weight:800}.plan{color:#a5b4fc;background:rgba(59,130,246,.25);padding:2px 8px;border-radius:999px}.bar-row{display:grid;grid-template-columns:18px 1fr 36px;align-items:center;gap:8px;margin:9px 0;color:#9ca3af}.bar{height:6px;border-radius:999px;background:#303030;overflow:hidden}.fill{height:100%;border-radius:999px;background:#10b981}.fill.warn{background:#f59e0b}.footer{display:flex;gap:7px;margin-top:12px}.footer button{flex:1;padding:6px 7px}.secondary{background:#2563eb}.success{background:#10b981}.ghost{background:#242424;border:1px solid rgba(255,255,255,.1)}.toast{position:fixed;left:12px;right:12px;bottom:12px;padding:9px 10px;border-radius:8px;background:#111827;color:#fff;display:none;box-shadow:0 8px 24px rgba(0,0,0,.35)}.toast.show{display:block}`;
}

function script(): string {
  return `const vscode=acquireVsCodeApi();let seq=1;const pending=new Map();let accounts=[];window.addEventListener('message',event=>{const msg=event.data;if(msg&&msg.id&&pending.has(msg.id)){const p=pending.get(msg.id);pending.delete(msg.id);msg.ok?p.resolve(msg.result):p.reject(new Error(msg.error||'Unknown error'));}if(msg&&msg.type==='event'&&msg.event==='openImportAuth1')importAuth1();if(msg&&msg.type==='event'&&msg.event==='refreshRequested')load();});function request(type,payload){const id=String(seq++);vscode.postMessage({id,type,payload});return new Promise((resolve,reject)=>pending.set(id,{resolve,reject}));}function toast(text){const el=document.getElementById('toast');el.textContent=text;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),3200);}function pctClass(value){return Number(value)<=30?'warn':'';}function maskEmail(email){return email||'-';}function render(){const q=document.getElementById('search').value.toLowerCase();const list=accounts.filter(a=>!q||String(a.email||'').toLowerCase().includes(q)||String(a.name||'').toLowerCase().includes(q)||String(a.status||'').toLowerCase().includes(q));document.getElementById('count').textContent=accounts.length+' 个账号';document.getElementById('current').textContent=list[0]?'✅ 当前登录：'+maskEmail(list[0].email):'✅ 当前登录：待检测';document.getElementById('list').innerHTML=list.length?list.map((a,i)=>'<article class="card '+(i===0?'active':'')+'"><div class="card-head"><div class="email">👤 '+maskEmail(a.email)+'</div><span class="state">'+(a.status||'正常')+'</span></div><div class="row"><span>过期时间</span><span class="value">'+(a.expiresAt||'-')+'</span></div><div class="row"><span>额度</span><span class="plan">'+(a.planName||'Unknown')+'</span></div><div class="bar-row"><span>日</span><div class="bar"><div class="fill '+pctClass(a.dailyQuotaRemainingPercent)+'" style="width:'+(a.dailyQuotaRemainingPercent||0)+'%"></div></div><strong>'+(a.dailyQuotaRemainingPercent||0)+'%</strong></div><div class="bar-row"><span>周</span><div class="bar"><div class="fill '+pctClass(a.weeklyQuotaRemainingPercent)+'" style="width:'+(a.weeklyQuotaRemainingPercent||0)+'%"></div></div><strong>'+(a.weeklyQuotaRemainingPercent||0)+'%</strong></div><div class="row"><span>更新时间</span><span>'+(a.creditsUpdatedAt?new Date(a.creditsUpdatedAt).toLocaleString():'-')+'</span></div><div class="footer"><button class="secondary" data-act="refresh" data-id="'+a.id+'">刷新</button><button class="success" data-act="switch" data-id="'+a.id+'">登录</button><button class="secondary" data-act="analytics" data-id="'+a.id+'">分析</button><button class="ghost" data-act="delete" data-id="'+a.id+'">删除</button></div></article>').join(''):'<div class="empty">暂无账号，点击“导入 Auth1”开始。</div>';}async function load(){try{const r=await request('accounts.list');accounts=r.accounts||[];render();}catch(e){toast('加载失败：'+e.message);}}function showImportPanel(){const panel=document.getElementById('importPanel');panel.classList.toggle('show');if(panel.classList.contains('show'))document.getElementById('auth1Text').focus();}async function importAuth1(){const input=document.getElementById('auth1Text');const text=(input.value||document.getElementById('search').value||'').trim();if(!text){showImportPanel();toast('请先粘贴 auth1_ Token');return;}try{const type=text.match(/auth1_/g)?.length>1?'auth1.importBatch':'auth1.import';const r=await request(type,{auth1Text:text,auth1Token:text,autoSelectPrimaryOrg:true});if(r.accounts)accounts=r.accounts;render();if(r.success){input.value='';document.getElementById('importPanel').classList.remove('show');toast('导入完成');}else toast('导入失败：'+(r.error||r.errors?.[0]||''));}catch(e){toast('导入失败：'+e.message);}}document.getElementById('importBtn').addEventListener('click',()=>{const text=(document.getElementById('search').value||'').trim();if(text.includes('auth1_'))importAuth1();else showImportPanel();});document.getElementById('importSubmitBtn').addEventListener('click',importAuth1);document.getElementById('importCancelBtn').addEventListener('click',()=>document.getElementById('importPanel').classList.remove('show'));document.getElementById('refreshBtn').addEventListener('click',async()=>{try{const r=await request('windsurf.refreshAllCredits');accounts=r.accounts||accounts;render();toast('刷新完成：成功 '+(r.refreshed||0)+'，失败 '+(r.failed||0));}catch(e){toast('刷新失败：'+e.message);}});document.getElementById('search').addEventListener('input',render);document.getElementById('list').addEventListener('click',async e=>{const btn=e.target.closest('button[data-act]');if(!btn)return;const id=btn.dataset.id;const act=btn.dataset.act;try{if(act==='delete'){await request('accounts.delete',{id});accounts=accounts.filter(a=>a.id!==id);render();toast('已删除');}if(act==='refresh'){const r=await request('windsurf.refreshCredits',{id});accounts=r.accounts||accounts;render();toast(r.success?'刷新成功':'刷新失败：'+(r.error||''));}if(act==='switch'){const r=await request('windsurf.switchAccount',{id});toast(r.success?'已打开 Windsurf 切号回调，请按 Windsurf 提示完成':'切号失败：'+(r.error||''));}if(act==='analytics'){const r=await request('analytics.get',{id});toast(r.error||'Analytics 尚未实现');}}catch(err){toast('操作失败：'+err.message);}});load();`;
}




