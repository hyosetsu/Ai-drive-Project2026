// Keep the protected chat validation deployment near its isolated Neon branch.
export const config = process.env.CHAT_V2_ENABLED === 'true'
  ? { regions: ['sin1'] }
  : {};
