// Minimal Express-compatible router that runs in the browser.
// Supports: Router(), get/post/put/patch/delete/use, route params, req.body/query/params/headers,
// res.status().json(), middleware chains (next) and async handlers.

function compilePath(path) {
  const keys = [];
  const pattern = path
    .replace(/\/+$/, '')
    .replace(/[.*+?^${}()|[\]\\]/g, (m) => (m === ':' ? m : '\\' + m))
    .replace(/:([A-Za-z_]\w*)/g, (_m, key) => {
      keys.push(key);
      return '([^/]+)';
    });
  return { keys, regex: new RegExp('^' + pattern + '/?$') };
}

class Router {
  constructor() {
    this.stack = [];
  }

  _add(method, path, handlers) {
    this.stack.push({ method, path, ...compilePath(path), handlers: handlers.flat() });
    return this;
  }

  get(path, ...h) { return this._add('GET', path, h); }
  post(path, ...h) { return this._add('POST', path, h); }
  put(path, ...h) { return this._add('PUT', path, h); }
  patch(path, ...h) { return this._add('PATCH', path, h); }
  delete(path, ...h) { return this._add('DELETE', path, h); }

  use(path, ...h) {
    if (typeof path === 'function' || path instanceof Router) {
      h.unshift(path);
      path = '';
    }
    this.stack.push({ method: null, prefix: path.replace(/\/+$/, ''), handlers: h.flat() });
    return this;
  }

  // Runs the stack. Resolves true when a handler finished the response.
  async dispatch(req, res, urlPath) {
    for (const layer of this.stack) {
      if (layer.method === null) {
        if (layer.prefix && urlPath !== layer.prefix && !urlPath.startsWith(layer.prefix + '/')) continue;
        const rest = urlPath.slice(layer.prefix.length) || '/';
        const handled = await runChain(layer.handlers, req, res, rest);
        if (handled) return true;
        continue;
      }
      if (layer.method !== req.method) continue;
      const match = layer.regex.exec(urlPath);
      if (!match) continue;
      const params = {};
      layer.keys.forEach((k, i) => {
        params[k] = decodeURIComponent(match[i + 1]);
      });
      req.params = params;
      const handled = await runChain(layer.handlers, req, res, urlPath);
      if (handled) return true;
    }
    return false;
  }
}

async function runChain(handlers, req, res, urlPath) {
  for (const h of handlers) {
    if (h instanceof Router) {
      if (await h.dispatch(req, res, urlPath)) return true;
      continue;
    }
    let nextCalled = false;
    await h(req, res, (err) => {
      if (err) throw err;
      nextCalled = true;
    });
    if (res.finished) return true;
    if (!nextCalled) return true; // handler neither responded nor called next: treat as done
  }
  return false;
}

function createResponse() {
  const res = {
    statusCode: 200,
    body: undefined,
    finished: false,
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(data) {
      res.body = data;
      res.finished = true;
      return res;
    },
  };
  return res;
}

function parseQuery(search) {
  const query = {};
  for (const [k, v] of new URLSearchParams(search)) {
    if (k in query) query[k] = [].concat(query[k], v);
    else query[k] = v;
  }
  return query;
}

export function createApp() {
  const root = new Router();
  root.handle = async function handle({ method = 'GET', url, headers = {}, body }) {
    const [pathname, search = ''] = String(url).split('?');
    const req = {
      method: method.toUpperCase(),
      path: pathname,
      headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
      body: body ?? {},
      query: parseQuery(search),
      params: {},
    };
    const res = createResponse();
    try {
      const handled = await root.dispatch(req, res, pathname);
      if (!handled) return { status: 404, data: { error: 'Không tìm thấy chức năng yêu cầu.' } };
      return { status: res.statusCode, data: res.body };
    } catch (err) {
      console.error('Unhandled API Error:', err);
      return { status: 500, data: { error: 'Đã xảy ra lỗi hệ thống. Vui lòng thử lại.' } };
    }
  };
  return root;
}

const express = { Router: () => new Router() };
export default express;
