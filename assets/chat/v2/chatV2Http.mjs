async function request(path, options) {
  try {
    const response = await fetch('/api/chat/v2/' + path, {
      cache: 'no-store', signal: AbortSignal.timeout(10000), ...options,
    });
    const reply = await response.json();
    if (response.ok && reply.success === true || reply.success === false && typeof reply.error?.code === 'string') return reply;
  } catch { /* The response could have been lost after the operation committed. */ }
  return { success: false, error: { code: 'RESULT_UNKNOWN' } };
}

export const chatHttp = {
  status: () => request('status'),
  rooms: () => request('rooms'),
  create: body => request('rooms', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }),
};
