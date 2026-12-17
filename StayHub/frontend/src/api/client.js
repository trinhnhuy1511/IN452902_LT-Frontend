import { handleRequest } from '../server/index.js';

const TOKEN_KEY = 'navystay_token';

export function getStoredToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

// There is no HTTP backend any more: requests are answered by the in-browser server (src/server).
export async function apiRequest(path, { method = 'GET', body, token } = {}) {
  const authToken = token !== undefined ? token : getStoredToken();
  const { status, data } = await handleRequest({
    method,
    url: path,
    headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
    body: body !== undefined ? JSON.parse(JSON.stringify(body)) : undefined,
  });

  if (status >= 400) {
    const err = new Error((data && data.error) || `Lỗi (${status})`);
    err.status = status;
    err.data = data;
    throw err;
  }
  return data ?? {};
}
