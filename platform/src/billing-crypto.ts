import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function encryptionKey(): Buffer {
  const key = process.env.BILLING_ENCRYPTION_KEY ?? '';
  if (!/^[a-f\d]{64}$/i.test(key)) throw new Error('Invalid billing encryption key');
  return Buffer.from(key, 'hex');
}

export function seal(plaintext: string): Buffer<ArrayBuffer> {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), nonce, cipher.getAuthTag(), ciphertext]);
}

export function open(envelope: Uint8Array): string {
  const bytes = Buffer.from(envelope);
  if (bytes.length < 29 || bytes[0] !== 1) throw new Error('Invalid billing envelope');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), bytes.subarray(1,13));
  decipher.setAuthTag(bytes.subarray(13,29));
  return Buffer.concat([decipher.update(bytes.subarray(29)), decipher.final()]).toString('utf8');
}
