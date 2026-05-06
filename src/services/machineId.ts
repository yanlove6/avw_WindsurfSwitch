export interface MachineIdResult {
  success: boolean;
  error?: string;
}

export class MachineIdService {
  public async reset(): Promise<MachineIdResult> {
    return {
      success: false,
      error: 'VSIX 内机器 ID 重置暂未启用。该操作需要处理 Windsurf 运行时 storage.json 占用与覆盖风险。',
    };
  }
}
