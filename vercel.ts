// Keep the protected chat validation deployment near its isolated Neon branch.
export const config = process.env.VERCEL_ENV === 'preview'
  && process.env.VERCEL_GIT_COMMIT_REF === 'feature/chat-v2'
  ? { regions: ['sin1'] }
  : {};
