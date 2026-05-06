export interface AnalyticsResult {
  success: boolean;
  error?: string;
  data?: unknown;
}

export class AnalyticsService {
  public async getAnalytics(): Promise<AnalyticsResult> {
    return {
      success: false,
      error: 'Analytics 独立 WebviewPanel 暂未实现。',
    };
  }
}
