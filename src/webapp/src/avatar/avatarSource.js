import { MAX_BYTES } from './avatarGeometry.js';
import { parseAvatar, sanitizeLook } from './avatarModel.js';

// The only cached data is a set of known style IDs, never model bytes or paths.
const KEY = 'vantage.avatar.look.v1';

export function restoreLook(model) {
  try {
    return sanitizeLook(model, JSON.parse(localStorage.getItem(KEY)));
  } catch {
    return sanitizeLook(model);
  }
}

export function rememberLook(model, look) {
  try {
    localStorage.setItem(KEY, JSON.stringify(sanitizeLook(model, look)));
    return true;
  } catch {
    return false;
  }
}

export async function loadAvatar(readDefault, file) {
  if (file && (file.size > MAX_BYTES || file.size < 32)) return { status: 'invalid' };
  let response;
  try {
    response = file ? { status: 'ok', bytes: await file.arrayBuffer() } : await readDefault();
  } catch {
    return { status: 'unavailable' };
  }
  if (response?.status === 'missing' || response?.status === 'invalid') return { status: response.status };
  if (response?.status !== 'ok') return { status: 'unavailable' };
  try {
    return { status: 'ready', model: parseAvatar(response.bytes) };
  } catch {
    return { status: 'invalid' };
  }
}
