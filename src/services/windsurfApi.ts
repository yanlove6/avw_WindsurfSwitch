import { CreditsResult, WindsurfAuthContext, WindsurfOrg, WindsurfPostAuthResponse } from '../types/windsurf';
import { httpPostBuffer, requireSuccess } from '../utils/http';
import { decodeVarint, encodeBoolField, encodeStringField, getString, parseProtoMessage, ProtoJson, stripGrpcWebEnvelope } from './windsurfProto';

const WINDSURF_POST_AUTH_API = 'https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/WindsurfPostAuth';
const WINDSURF_GET_CURRENT_USER_API = 'https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/GetCurrentUser';
const WINDSURF_GET_ONE_TIME_AUTH_TOKEN_API = 'https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/GetOneTimeAuthToken';
const WINDSURF_PLAN_STATUS_API = 'https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/GetPlanStatus';

const COMMON_HEADERS: Record<string, string> = {
  accept: '*/*',
  'accept-language': 'zh-CN,zh;q=0.9',
  'connect-protocol-version': '1',
  'content-type': 'application/proto',
  origin: 'https://windsurf.com',
  referer: 'https://windsurf.com/',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
};

export class WindsurfApi {
  public async postAuth(auth1Token: string, orgId = ''): Promise<WindsurfPostAuthResponse> {
    const token = auth1Token.trim();
    if (!token.startsWith('auth1_')) {
      return { success: false, error: 'auth1_token 必须以 auth1_ 开头', orgs: [] };
    }

    const body = encodeStringField(1, orgId.trim());
    const resp = await httpPostBuffer(WINDSURF_POST_AUTH_API, body, {
      ...COMMON_HEADERS,
      referer: 'https://windsurf.com/account/login',
      'x-devin-auth1-token': token,
    });
    const bytes = stripGrpcWebEnvelope(requireSuccess(resp, 'WindsurfPostAuth'));
    const parsed = parsePostAuthResponse(bytes);
    return { success: true, ...parsed };
  }

  public async getCurrentUser(auth: WindsurfAuthContext): Promise<ProtoJson> {
    const body = Buffer.concat([
      encodeStringField(1, auth.token),
      encodeBoolField(2, true),
      encodeBoolField(3, true),
      encodeBoolField(4, true),
    ]);
    const resp = await httpPostBuffer(WINDSURF_GET_CURRENT_USER_API, body, this.authHeaders(auth));
    const bytes = stripGrpcWebEnvelope(requireSuccess(resp, 'GetCurrentUser'));
    return parseProtoMessage(bytes);
  }

  public async getOneTimeAuthToken(auth: WindsurfAuthContext): Promise<string> {
    const body = encodeStringField(1, auth.token);
    const resp = await httpPostBuffer(WINDSURF_GET_ONE_TIME_AUTH_TOKEN_API, body, this.authHeaders(auth));
    const bytes = stripGrpcWebEnvelope(requireSuccess(resp, 'GetOneTimeAuthToken'));
    const parsed = parseProtoMessage(bytes);
    const token = getString(parsed, 'string_1');
    if (!token) {
      throw new Error('GetOneTimeAuthToken 响应缺少 auth_token 字段');
    }
    return token;
  }

  public async refreshCredits(auth: WindsurfAuthContext): Promise<CreditsResult> {
    const body = encodeStringField(1, auth.token);
    const resp = await httpPostBuffer(WINDSURF_PLAN_STATUS_API, body, this.authHeaders(auth));
    const bytes = stripGrpcWebEnvelope(requireSuccess(resp, 'GetPlanStatus'));
    const parsed = parseProtoMessage(bytes);
    return normalizeCredits(parsed);
  }

  private authHeaders(auth: WindsurfAuthContext): Record<string, string> {
    const headers: Record<string, string> = {
      ...COMMON_HEADERS,
      'x-auth-token': auth.token,
    };
    if (auth.token.startsWith('devin-session-token$') || auth.devinAuth1Token || auth.devinAccountId || auth.devinPrimaryOrgId) {
      headers['x-devin-session-token'] = auth.token;
      if (auth.devinAuth1Token) {
        headers['x-devin-auth1-token'] = auth.devinAuth1Token;
      }
      if (auth.devinAccountId) {
        headers['x-devin-account-id'] = auth.devinAccountId;
      }
      if (auth.devinPrimaryOrgId) {
        headers['x-devin-primary-org-id'] = auth.devinPrimaryOrgId;
      }
    }
    return headers;
  }
}

function parsePostAuthResponse(bytes: Buffer): Omit<WindsurfPostAuthResponse, 'success' | 'error'> {
  let pos = 0;
  const orgs: WindsurfOrg[] = [];
  let sessionToken = '';
  let auth1Token: string | undefined;
  let accountId: string | undefined;
  let primaryOrgId: string | undefined;

  while (pos < bytes.length) {
    const tag = decodeVarint(bytes, pos);
    if (!tag) {
      break;
    }
    pos = tag.next;
    const fieldNo = tag.value >> 3;
    const wireType = tag.value & 0x07;
    if (wireType !== 2) {
      const skipped = skipUnknown(bytes, pos, wireType);
      if (skipped < 0) {
        break;
      }
      pos = skipped;
      continue;
    }
    const len = decodeVarint(bytes, pos);
    if (!len) {
      break;
    }
    pos = len.next;
    const end = pos + len.value;
    if (end > bytes.length) {
      break;
    }
    const payload = bytes.subarray(pos, end);
    if (fieldNo === 1) {
      sessionToken = payload.toString('utf8');
    } else if (fieldNo === 2) {
      const org = parseOrg(payload);
      if (org) {
        orgs.push(org);
      }
    } else if (fieldNo === 3) {
      auth1Token = payload.toString('utf8');
    } else if (fieldNo === 4) {
      accountId = payload.toString('utf8');
    } else if (fieldNo === 5) {
      primaryOrgId = payload.toString('utf8');
    }
    pos = end;
  }

  if (!sessionToken) {
    throw new Error('WindsurfPostAuth 响应缺少 session_token 字段');
  }

  return { sessionToken, auth1Token, accountId, primaryOrgId, orgs };
}

function parseOrg(bytes: Buffer): WindsurfOrg | undefined {
  let pos = 0;
  let id = '';
  let name = '';
  while (pos < bytes.length) {
    const tag = decodeVarint(bytes, pos);
    if (!tag) {
      break;
    }
    pos = tag.next;
    const fieldNo = tag.value >> 3;
    const wireType = tag.value & 0x07;
    if (wireType !== 2) {
      const skipped = skipUnknown(bytes, pos, wireType);
      if (skipped < 0) {
        break;
      }
      pos = skipped;
      continue;
    }
    const len = decodeVarint(bytes, pos);
    if (!len) {
      break;
    }
    pos = len.next;
    const end = pos + len.value;
    const value = bytes.subarray(pos, end).toString('utf8');
    if (fieldNo === 1) {
      id = value;
    } else if (fieldNo === 2) {
      name = value;
    }
    pos = end;
  }
  return id ? { id, name } : undefined;
}

function skipUnknown(bytes: Buffer, pos: number, wireType: number): number {
  if (wireType === 0) {
    const v = decodeVarint(bytes, pos);
    return v ? v.next : -1;
  }
  if (wireType === 1) {
    return pos + 8 <= bytes.length ? pos + 8 : -1;
  }
  if (wireType === 5) {
    return pos + 4 <= bytes.length ? pos + 4 : -1;
  }
  return -1;
}

function normalizeCredits(parsed: ProtoJson): CreditsResult {
  const planStatus = asObject(parsed.subMessage_1);
  const planInfo = asObject(planStatus.subMessage_1);
  const teamsTier = readNumber(planInfo, 'int_1');
  const teamsTierName = teamsTier === null ? null : teamsTierToName(teamsTier);
  const planName = getString(planInfo, 'string_2') || 'Free';
  const monthlyPromptCredits = readNumber(planInfo, 'int_12');
  const monthlyFlowCredits = readNumber(planInfo, 'int_13');
  const availableFlexCredits = readNumber(planStatus, 'int_4');
  const usedFlowCredits = readNumber(planStatus, 'int_5');
  const usedPromptCredits = readNumber(planStatus, 'int_6');
  const usedFlexCredits = readNumber(planStatus, 'int_7');
  const availablePromptCredits = readNumber(planStatus, 'int_8');
  const availableFlowCredits = readNumber(planStatus, 'int_9');
  const dailyQuotaRemainingPercent = readNumber(planStatus, 'int_14');
  const weeklyQuotaRemainingPercent = readNumber(planStatus, 'int_15');
  const dailyQuotaResetAtUnix = readNumber(planStatus, 'int_17');
  const weeklyQuotaResetAtUnix = readNumber(planStatus, 'int_18');
  const planStartUnix = readNestedNumber(planStatus, 'subMessage_2', 'int_1');
  const planEndUnix = readNestedNumber(planStatus, 'subMessage_3', 'int_1');
  const usedCredits = usedPromptCredits === null ? null : Math.floor(usedPromptCredits / 100);
  const totalCredits = availablePromptCredits === null ? null : Math.floor(availablePromptCredits / 100);

  return {
    success: true,
    planName,
    teamsTier,
    teamsTierName,
    usedCredits,
    totalCredits,
    usedPromptCredits,
    availablePromptCredits,
    usedFlowCredits,
    availableFlowCredits,
    usedFlexCredits,
    availableFlexCredits,
    monthlyPromptCredits,
    monthlyFlowCredits,
    dailyQuotaRemainingPercent,
    weeklyQuotaRemainingPercent,
    dailyQuotaResetAtUnix,
    weeklyQuotaResetAtUnix,
    expiresAt: unixToIso(planEndUnix),
    planStart: unixToIso(planStartUnix),
    planStartUnix,
    planEndUnix,
  };
}

function asObject(value: unknown): ProtoJson {
  if (Array.isArray(value)) {
    const firstObject = value.find((item) => item && typeof item === 'object');
    return firstObject && typeof firstObject === 'object' ? firstObject as ProtoJson : {};
  }
  return value && typeof value === 'object' ? value as ProtoJson : {};
}

function readNumber(node: ProtoJson, key: string): number | null {
  const value = node[key];
  return typeof value === 'number' ? value : null;
}

function readNestedNumber(node: ProtoJson, subKey: string, innerKey: string): number | null {
  const sub = asObject(node[subKey]);
  return readNumber(sub, innerKey);
}

function unixToIso(value: number | null): string | null {
  if (value === null) {
    return null;
  }
  return new Date(value * 1000).toISOString();
}

function teamsTierToName(value: number): string {
  switch (value) {
    case 0:
      return 'UNSPECIFIED';
    case 1:
      return 'TEAMS';
    case 2:
      return 'PRO';
    case 3:
      return 'ENTERPRISE_SAAS';
    case 4:
      return 'HYBRID';
    case 5:
      return 'ENTERPRISE_SELF_HOSTED';
    case 6:
      return 'WAITLIST_PRO';
    case 7:
      return 'TEAMS_ULTIMATE';
    case 8:
      return 'PRO_ULTIMATE';
    case 9:
      return 'TRIAL';
    case 10:
      return 'ENTERPRISE_SELF_SERVE';
    default:
      return 'UNKNOWN';
  }
}
