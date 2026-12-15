function validText(value: unknown): value is string {
  return typeof value === 'string' && !/[\u0000\uD800-\uDFFF]/u.test(value);
}

function validPassword(value: unknown): value is string {
  return validText(value) && !!value.trim() && [...value].length >= 8 && [...value].length <= 64;
}

export function hasChatV2Fields(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

export function parseChatV2Message(value: unknown): string | null {
  if (!hasChatV2Fields(value, ['body']) || !validText(value.body)) return null;
  const body = value.body.trim();
  return body && [...body].length <= 2000 ? body : null;
}

export function isChatV2RoomId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
}

export function parseChatV2Admission(value: unknown, action: 'join' | 'resume') {
  if (!hasChatV2Fields(value, action === 'join' ? ['roomId', 'token', 'password'] : ['roomId', 'token'])) return null;
  const { roomId, token, password } = value;
  if (!isChatV2RoomId(roomId)
    || typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const bytes = Buffer.from(token, 'base64url');
  if (bytes.length !== 32 || bytes.toString('base64url') !== token) return null;
  if (action === 'resume') return { roomId, token: bytes };
  return validPassword(password) ? { roomId, token: bytes, password } : null;
}

export function parseChatV2Room(value: unknown) {
  if (!hasChatV2Fields(value, ['name', 'password', 'durationMinutes'])) return null;
  const { name, password, durationMinutes } = value;
  if (!validText(name) || !validPassword(password) || typeof durationMinutes !== 'number'
    || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 60) return null;
  const trimmed = name.trim();
  if (!trimmed || [...trimmed].length > 50) return null;
  return { name: trimmed, password, durationMinutes };
}
