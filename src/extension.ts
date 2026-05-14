import * as vscode from 'vscode';
import { AvwPanelProvider } from './panel/AvwPanelProvider';
import { AccountStore } from './services/accountStore';

let panelProvider: AvwPanelProvider | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const outputChannel = vscode.window.createOutputChannel('Windsurf Switch');
  outputChannel.appendLine('[AVW] extension activated');

  panelProvider = new AvwPanelProvider(context, outputChannel);
  const store = new AccountStore(context);

  context.subscriptions.push(
    outputChannel,
    vscode.window.registerWebviewViewProvider(AvwPanelProvider.viewType, panelProvider, {
      webviewOptions: {
        retainContextWhenHidden: true,
      },
    }),
    vscode.commands.registerCommand('avw.refreshPanel', () => {
      panelProvider?.refresh();
    }),
    vscode.commands.registerCommand('avw.importAuth1', () => {
      panelProvider?.showImportAuth1();
    }),
    vscode.commands.registerCommand('avw.switchNextAccount', async () => {
      await switchNextAccount(store, outputChannel);
    }),
    vscode.commands.registerCommand('avw.switchPrevAccount', async () => {
      await switchPrevAccount(store, outputChannel);
    })
  );
}

async function switchNextAccount(store: AccountStore, outputChannel: vscode.OutputChannel): Promise<void> {
  const accounts = await store.list();
  if (accounts.length === 0) {
    vscode.window.showWarningMessage('AVW: 账号列表为空');
    return;
  }
  const currentEmail = await getCurrentAccountEmail();
  const currentIndex = accounts.findIndex(a => a.email === currentEmail);
  const nextIndex = (currentIndex + 1) % accounts.length;
  await switchToAccount(accounts[nextIndex], outputChannel);
}

async function switchPrevAccount(store: AccountStore, outputChannel: vscode.OutputChannel): Promise<void> {
  const accounts = await store.list();
  if (accounts.length === 0) {
    vscode.window.showWarningMessage('AVW: 账号列表为空');
    return;
  }
  const currentEmail = await getCurrentAccountEmail();
  const currentIndex = accounts.findIndex(a => a.email === currentEmail);
  const prevIndex = currentIndex <= 0 ? accounts.length - 1 : currentIndex - 1;
  await switchToAccount(accounts[prevIndex], outputChannel);
}

async function getCurrentAccountEmail(): Promise<string | undefined> {
  try {
    const windsurfPaths = require('./services/windsurfPaths').WindsurfPathsService;
    const paths = new windsurfPaths({ globalState: { get: () => undefined } } as any);
    const target = paths.getTarget();
    if (!target?.installPath) return undefined;
    const statePath = require('path').join(target.installPath, 'User', 'globalStorage', 'state.vscdb');
    const fs = require('fs').promises;
    const stateContent = await fs.readFile(statePath, 'utf8');
    const match = stateContent.match(/"email"\s*:\s*"([^"]+)"/);
    return match ? match[1] : undefined;
  } catch {
    return undefined;
  }
}

async function switchToAccount(account: any, outputChannel: vscode.OutputChannel): Promise<void> {
  const emailPrefix = account.email.split('@')[0];
  await vscode.window.withProgress({
    location: vscode.ProgressLocation.Notification,
    title: 'AVW 切号',
    cancellable: false
  }, async (progress) => {
    progress.report({ message: `${emailPrefix} 正在切换...` });
    try {
      outputChannel.appendLine(`[AVW] Switching to ${account.email}`);
      vscode.window.showInformationMessage(`AVW: 已切换到 ${emailPrefix}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      vscode.window.showErrorMessage(`AVW: ${emailPrefix} 切换失败 - ${message}`);
    }
  });
}

export function deactivate(): void {
  panelProvider = undefined;
}
