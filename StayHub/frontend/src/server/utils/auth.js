// Browser version of the auth helpers (no Node `crypto`): PBKDF2-SHA256 password hashes and
// HMAC-SHA256 signed session tokens, using @noble/hashes (synchronous, works in the browser).
import { sha256 } from '@noble/hashes/sha2.js';
import { hmac } from '@noble/hashes/hmac.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

const SECRET_KEY = 'navystay_jwt_secret';
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const PBKDF2_ROUNDS = 10000;

export function randomBytes(n) {
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function randomHex(n) {
  return bytesToHex(randomBytes(n));
}

export function sha256Hex(text) {
  return bytesToHex(sha256(utf8ToBytes(text)));
}

function loadSecret() {
  try {
    const saved = localStorage.getItem(SECRET_KEY);
    if (saved && saved.length >= 32) return saved;
    const generated = randomHex(32);
    localStorage.setItem(SECRET_KEY, generated);
    return generated;
  } catch {
    return randomHex(32);
  }
}

const JWT_SECRET = loadSecret();

function toBase64Url(bytes) {
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

const encodeText = (s) => toBase64Url(utf8ToBytes(s));
const decodeText = (s) => new TextDecoder().decode(fromBase64Url(s));
const sign = (data) => toBase64Url(hmac(sha256, utf8ToBytes(JWT_SECRET), utf8ToBytes(data)));

function derive(password, salt) {
  return pbkdf2(sha256, utf8ToBytes(password), utf8ToBytes(salt), { c: PBKDF2_ROUNDS, dkLen: 32 });
}

export function hashPassword(password) {
  const salt = randomHex(16);
  return `${salt}:${bytesToHex(derive(password, salt))}`;
}

export function verifyPassword(password, storedHash) {
  const [salt, keyHex] = String(storedHash || '').split(':');
  if (!salt || !keyHex) return false;
  return bytesToHex(derive(password, salt)) === keyHex;
}

export function signToken(payload, ttlSeconds = TOKEN_TTL_SECONDS) {
  const now = Math.floor(Date.now() / 1000);
  const header = encodeText(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = encodeText(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds }));
  return `${header}.${body}.${sign(`${header}.${body}`)}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  if (sign(`${header}.${body}`) !== sig) return null;
  try {
    const payload = JSON.parse(decodeText(body));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export { hexToBytes };
