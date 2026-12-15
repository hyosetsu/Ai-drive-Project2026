import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

let active = 0;

async function deriveKey(password: string, salt: Buffer): Promise<Buffer | null> {
  if (active >= 2) return null;
  active++;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
        (error, derived) => error ? reject(error) : resolve(derived));
    });
  } finally {
    active--;
  }
}

export async function hashChatV2Password(password: string): Promise<string | null> {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt);
  return key && `scrypt$32768$8$3$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyChatV2Password(password: string, hash: string): Promise<boolean | null> {
  const match = /^scrypt\$32768\$8\$3\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/.exec(hash);
  if (!match) throw new Error('Invalid stored password hash');
  const key = await deriveKey(password, Buffer.from(match[1], 'base64url'));
  return key && timingSafeEqual(key, Buffer.from(match[2], 'base64url'));
}

export function hashChatV2Token(token: Buffer): Buffer {
  return createHash('sha256').update(token).digest();
}

export function hashChatV2Source(key: Buffer, address: string | undefined): Buffer {
  let source = 'unknown';
  if (address && isIP(address) === 4) source = address;
  if (address && isIP(address) === 6 && !address.includes('%')) {
    const ipv6 = new URL(`http://[${address}]`).hostname.slice(1, -1);
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ipv6);
    source = mapped
      ? mapped.slice(1).flatMap(part => [parseInt(part, 16) >> 8, parseInt(part, 16) & 255]).join('.')
      : ipv6;
  }
  return createHmac('sha256', key).update(source).digest();
}
