const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function keyMaterial(): Promise<Uint8Array> {
  const raw = Deno.env.get('ENCRYPTION_KEY');
  if (!raw) throw new Error('The ENCRYPTION_KEY secret is not configured.');
  try {
    const decoded = fromBase64(raw);
    if (decoded.length === 32) return decoded;
  } catch {
    // A passphrase is permitted and will be deterministically derived below.
  }
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(raw)));
}

function arrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function aesKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', arrayBuffer(await keyMaterial()), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: arrayBuffer(iv) }, await aesKey(), arrayBuffer(encoder.encode(value)));
  return JSON.stringify({ v: 1, iv: toBase64(iv), data: toBase64(new Uint8Array(encrypted)) });
}

export async function decryptSecret(payload: string): Promise<string> {
  let parsed: { v: number; iv: string; data: string };
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw new Error('Encrypted secret payload is invalid.');
  }
  if (parsed.v !== 1 || !parsed.iv || !parsed.data) throw new Error('Encrypted secret payload is invalid.');
  const clear = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: arrayBuffer(fromBase64(parsed.iv)) },
    await aesKey(),
    arrayBuffer(fromBase64(parsed.data)),
  );
  return decoder.decode(clear);
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return toBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}
