import { randomBytes, scrypt } from 'node:crypto';

let active = 0;

export async function hashChatV2Password(password: string): Promise<string | null> {
  if (active >= 2) return null;
  active++;
  try {
    const salt = randomBytes(16);
    const key = await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
        (error, derived) => error ? reject(error) : resolve(derived));
    });
    return `scrypt$32768$8$3$${salt.toString('base64url')}$${key.toString('base64url')}`;
  } finally {
    active--;
  }
}
