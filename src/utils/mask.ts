export function maskSecret(value: string | undefined | null, head = 10, tail = 4): string {
  if (!value) {
    return '';
  }
  if (value.length <= head + tail) {
    return `${value.slice(0, 2)}***`;
  }
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

export function safeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
