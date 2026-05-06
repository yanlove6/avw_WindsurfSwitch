import * as fs from 'fs';
import { WindsurfPathsService } from './windsurfPaths';
import { WindsurfTarget } from '../types/windsurf';

export interface PatchStatus {
  installed: boolean;
  currentVersion: boolean;
  oauthHandler: boolean;
  timeoutRemoved: boolean;
  promptBypass: boolean;
  extensionFile?: string;
  error?: string;
}

export class SeamlessPatchService {
  public constructor(private readonly paths: WindsurfPathsService) {}

  public check(target?: WindsurfTarget): PatchStatus {
    const effective = target || this.paths.getTarget();
    const installPath = effective.installPath || this.paths.detectInstallPath(effective.clientType);
    if (!installPath) {
      return { installed: false, currentVersion: false, oauthHandler: false, timeoutRemoved: false, promptBypass: false, error: '未找到 Windsurf 安装路径' };
    }
    const extensionFile = this.paths.extensionFile(installPath);
    if (!fs.existsSync(extensionFile)) {
      return { installed: false, currentVersion: false, oauthHandler: false, timeoutRemoved: false, promptBypass: false, extensionFile, error: 'extension.js 不存在' };
    }
    const content = fs.readFileSync(extensionFile, 'utf8');
    const oauthHandler = content.includes('Failed to handle OAuth callback') || content.includes('access_token');
    const timeoutRemoved = !content.includes('180000');
    const promptBypass = content.includes('if(true)') || !content.includes('showInformationMessage');
    const currentVersion = oauthHandler && timeoutRemoved && promptBypass;
    return { installed: currentVersion, currentVersion, oauthHandler, timeoutRemoved, promptBypass, extensionFile };
  }

  public apply(): { success: false; error: string } {
    return {
      success: false,
      error: '安全起见，VSIX 内的 seamless patch 写入功能暂未启用。请先完成 check/backup 测试后再开放 apply。',
    };
  }

  public restore(): { success: false; error: string } {
    return {
      success: false,
      error: '安全起见，VSIX 内的 seamless patch restore 暂未启用。',
    };
  }
}
