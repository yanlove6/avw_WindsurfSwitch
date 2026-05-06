import * as vscode from 'vscode';
import { AvwPanelProvider } from './panel/AvwPanelProvider';

let panelProvider: AvwPanelProvider | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const outputChannel = vscode.window.createOutputChannel('Windsurf Switch');
  outputChannel.appendLine('[AVW] extension activated');

  panelProvider = new AvwPanelProvider(context, outputChannel);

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
    })
  );
}

export function deactivate(): void {
  panelProvider = undefined;
}
