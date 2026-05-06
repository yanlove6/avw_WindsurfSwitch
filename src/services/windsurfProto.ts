export type ProtoJson = Record<string, unknown>;

export function encodeVarint(value: number): Buffer {
  const bytes: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  bytes.push(v);
  return Buffer.from(bytes);
}

export function encodeStringField(fieldNumber: number, value: string): Buffer {
  const data = Buffer.from(value, 'utf8');
  return Buffer.concat([
    Buffer.from([(fieldNumber << 3) | 2]),
    encodeVarint(data.length),
    data,
  ]);
}

export function encodeBoolField(fieldNumber: number, value: boolean): Buffer {
  return Buffer.from([(fieldNumber << 3) | 0, value ? 1 : 0]);
}

export function decodeVarint(bytes: Buffer, start: number): { value: number; next: number } | undefined {
  let value = 0;
  let shift = 0;
  let pos = start;
  while (pos < bytes.length) {
    const b = bytes[pos++];
    value |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) {
      return { value, next: pos };
    }
    shift += 7;
    if (shift > 35) {
      return undefined;
    }
  }
  return undefined;
}

export function stripGrpcWebEnvelope(bytes: Buffer): Buffer {
  if (bytes.length <= 5) {
    return bytes;
  }
  const declared = bytes.readUInt32BE(1);
  if ((bytes[0] & 0x7e) === 0 && declared > 0 && declared + 5 === bytes.length) {
    return bytes.subarray(5);
  }
  return bytes;
}

export function parseProtoMessage(bytes: Buffer): ProtoJson {
  const result: ProtoJson = {};
  const repeated: Record<string, unknown[]> = {};
  let pos = 0;

  while (pos < bytes.length) {
    const tag = decodeVarint(bytes, pos);
    if (!tag) {
      break;
    }
    pos = tag.next;
    const fieldNo = tag.value >> 3;
    const wireType = tag.value & 0x07;
    const keyPrefix = wireType === 2 ? 'string' : wireType === 0 ? 'int' : 'field';
    const key = `${keyPrefix}_${fieldNo}`;

    if (wireType === 2) {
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
      const nested = looksLikeProtoMessage(payload) ? parseProtoMessage(payload) : {};
      const nestedKeys = Object.keys(nested);
      let value: unknown;
      let finalKey: string;
      if (nestedKeys.length > 0) {
        value = nested;
        finalKey = `subMessage_${fieldNo}`;
      } else {
        const text = payload.toString('utf8');
        value = isMostlyPrintable(text) ? text : payload.toString('hex');
        finalKey = key;
      }
      assignMaybeRepeated(result, repeated, finalKey, value);
      pos = end;
      continue;
    }

    if (wireType === 0) {
      const v = decodeVarint(bytes, pos);
      if (!v) {
        break;
      }
      pos = v.next;
      assignMaybeRepeated(result, repeated, key, v.value);
      continue;
    }

    if (wireType === 1) {
      pos += 8;
      continue;
    }

    if (wireType === 5) {
      pos += 4;
      continue;
    }

    break;
  }

  return result;
}

function assignMaybeRepeated(target: ProtoJson, repeated: Record<string, unknown[]>, key: string, value: unknown): void {
  if (Object.prototype.hasOwnProperty.call(target, key)) {
    if (!repeated[key]) {
      repeated[key] = [target[key]];
      target[key] = repeated[key];
    }
    repeated[key].push(value);
  } else {
    target[key] = value;
  }
}

function isMostlyPrintable(value: string): boolean {
  if (!value) {
    return true;
  }
  let printable = 0;
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code < 127) || code > 127) {
      printable += 1;
    }
  }
  return printable / value.length > 0.85 && !value.includes('\u0000');
}

function looksLikeProtoMessage(payload: Buffer): boolean {
  if (payload.length < 2) {
    return false;
  }
  const first = payload[0];
  const fieldNo = first >> 3;
  const wireType = first & 0x07;
  return fieldNo > 0 && (wireType === 0 || wireType === 1 || wireType === 2 || wireType === 5);
}

export function getString(obj: unknown, key: string): string {
  if (!obj || typeof obj !== 'object') {
    return '';
  }
  const value = (obj as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : '';
}
