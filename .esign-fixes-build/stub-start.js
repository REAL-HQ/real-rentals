
export const createServerOnlyFn = (fn) => fn; export const createMiddleware = () => { const m = { server: () => m, client: () => m, middleware: () => m }; return m; }; export const createServerFn = () => {
  const api = { middleware: () => api, inputValidator: (v) => (api._v = v, api), handler: (fn) => Object.assign(fn, { _validate: api._v }) };
  return api;
};
export const createMiddleware = () => ({ server: () => ({}), client: () => ({}) });
