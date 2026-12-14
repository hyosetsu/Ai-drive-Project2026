function validText(value: unknown): value is string {
  return typeof value === 'string' && !/[\u0000\uD800-\uDFFF]/u.test(value);
}

export function parseChatV2Room(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3
    || !Object.hasOwn(value, 'name') || !Object.hasOwn(value, 'password') || !Object.hasOwn(value, 'durationMinutes')) return null;
  const { name, password, durationMinutes } = value as Record<string, unknown>;
  if (!validText(name) || !validText(password) || typeof durationMinutes !== 'number'
    || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 60) return null;
  const trimmed = name.trim();
  const passwordLength = [...password].length;
  if (!trimmed || [...trimmed].length > 50 || !password.trim() || passwordLength < 8 || passwordLength > 64) return null;
  return { name: trimmed, password, durationMinutes };
}
