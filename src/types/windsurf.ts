export interface AvwAccount {
  id: string;
  email: string;
  name?: string;
  status?: string;
  authProvider?: 'auth1';
  authToken?: string;
  sessionToken?: string;
  devinAccountId?: string;
  devinPrimaryOrgId?: string;
  apiKey?: string;
  userId?: string;
  teamId?: string;
  planName?: string;
  usedCredits?: number | null;
  totalCredits?: number | null;
  usedPromptCredits?: number | null;
  availablePromptCredits?: number | null;
  usedFlowCredits?: number | null;
  availableFlowCredits?: number | null;
  usedFlexCredits?: number | null;
  availableFlexCredits?: number | null;
  monthlyPromptCredits?: number | null;
  monthlyFlowCredits?: number | null;
  dailyQuotaRemainingPercent?: number | null;
  weeklyQuotaRemainingPercent?: number | null;
  dailyQuotaResetAtUnix?: number | null;
  weeklyQuotaResetAtUnix?: number | null;
  expiresAt?: string | null;
  planStart?: string | null;
  planStartUnix?: number | null;
  planEndUnix?: number | null;
  creditsUpdatedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  favorite?: boolean;
}

export interface WindsurfOrg {
  id: string;
  name?: string;
}

export interface WindsurfPostAuthResponse {
  success: boolean;
  error?: string;
  sessionToken?: string;
  auth1Token?: string;
  accountId?: string;
  orgs: WindsurfOrg[];
  primaryOrgId?: string;
}

export interface AddAuth1Result {
  success: boolean;
  error?: string;
  requiresOrgSelection?: boolean;
  orgs?: WindsurfOrg[];
  auth1Token?: string;
  account?: AvwAccount;
}

export interface WindsurfAuthContext {
  token: string;
  devinAuth1Token?: string;
  devinAccountId?: string;
  devinPrimaryOrgId?: string;
}

export interface WindsurfTarget {
  clientType: 'windsurf' | 'windsurf-next';
  installPath?: string;
  userDataDir?: string;
}

export interface CreditsResult {
  success: boolean;
  error?: string;
  planName?: string;
  teamsTier?: number | null;
  teamsTierName?: string | null;
  usedCredits?: number | null;
  totalCredits?: number | null;
  usedPromptCredits?: number | null;
  availablePromptCredits?: number | null;
  usedFlowCredits?: number | null;
  availableFlowCredits?: number | null;
  usedFlexCredits?: number | null;
  availableFlexCredits?: number | null;
  monthlyPromptCredits?: number | null;
  monthlyFlowCredits?: number | null;
  dailyQuotaRemainingPercent?: number | null;
  weeklyQuotaRemainingPercent?: number | null;
  dailyQuotaResetAtUnix?: number | null;
  weeklyQuotaResetAtUnix?: number | null;
  expiresAt?: string | null;
  planStart?: string | null;
  planStartUnix?: number | null;
  planEndUnix?: number | null;
}
