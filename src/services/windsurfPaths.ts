import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { WindsurfTarget } from '../types/windsurf';

const TARGET_KEY = 'avw.target';

export class WindsurfPathsService {
  public constructor(private readonly context: vscode.ExtensionContext) {}

  public getTarget(): WindsurfTarget {
    return this.context.globalState.get<WindsurfTarget>(TARGET_KEY, { clientType: 'windsurf' });
  }

  public async saveTarget(target: WindsurfTarget): Promise<WindsurfTarget> {
    const normalized: WindsurfTarget = {
      clientType: target.clientType === 'windsurf-next' ? 'windsurf-next' : 'windsurf',
      installPath: target.installPath?.trim() || undefined,
      userDataDir: target.userDataDir?.trim() || undefined,
    };
    await this.context.globalState.update(TARGET_KEY, normalized);
    return normalized;
  }

  public detectInstallPath(clientType: 'windsurf' | 'windsurf-next' = 'windsurf'): string | undefined {
    const candidates = this.installCandidates(clientType);
    return candidates.find((candidate) => this.validateInstallPath(candidate));
  }

  public validateInstallPath(installPath: string | undefined): boolean {
    if (!installPath) {
      return false;
    }
    return fs.existsSync(path.join(installPath, extensionRelativePath()));
  }

  public extensionFile(installPath: string): string {
    return path.join(installPath, extensionRelativePath());
  }

  private installCandidates(clientType: 'windsurf' | 'windsurf-next'): string[] {
    const home = os.homedir();
    const suffix = clientType === 'windsurf-next' ? 'Windsurf - Next' : 'Windsurf';
    if (process.platform === 'win32') {
      const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
      const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
      return [
        path.join(local, 'Programs', suffix),
        path.join(programFiles, suffix),
      ];
    }
    if (process.platform === 'darwin') {
      return [`/Applications/${suffix}.app/Contents/Resources/app`];
    }
    return [
      `/usr/share/${clientType === 'windsurf-next' ? 'windsurf-next' : 'windsurf'}`,
      path.join(home, '.local', 'share', clientType === 'windsurf-next' ? 'windsurf-next' : 'windsurf'),
    ];
  }
}

export function extensionRelativePath(): string {
  return path.join('resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js');
}
