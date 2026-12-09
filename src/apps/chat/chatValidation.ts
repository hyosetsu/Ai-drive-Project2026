const invalidText = /[\u0000\uD800-\uDFFF]/u;
const visibleContent = /[^\s\u200B\u200C\u200D\u2060\uFEFF]/u;
const nameLineBreak = /[\n\r\v\f\u0085\u2028\u2029]/u;

function normalizeText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string' || invalidText.test(value)) return;

  const text = value.trim();
  if (visibleContent.test(text) && Array.from(text).length <= maxLength) return text;
}

export function normalizeChatMessage(userName: unknown, comment: unknown) {
  const name = normalizeText(userName, 30);
  const body = normalizeText(comment, 1000);
  if (name === undefined || body === undefined || nameLineBreak.test(name)) return;

  return { userName: name, comment: body };
}
