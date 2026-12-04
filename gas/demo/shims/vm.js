// node:vm for the browser: run the Apps Script sources with a context object as their global scope.
// The .gs files become ONE function body (their top-level const/let stay alive in its closure);
// later runInContext(code) calls are direct evals inside that closure, so they see every name.
function createContext(o) { o.globalThis = o; if (!o.Date) o.Date = Date; if (!o.Math) o.Math = Math; return o; }
function runInContext(code, ctx, opts) {
  if (opts && opts.filename === 'gas.js') {
    // eslint-disable-next-line no-new-func
    ctx.__ev = new Function('__ctx', 'with (__ctx) {\n' + code + '\n;return function (__c) { return eval(__c); };\n}')(ctx);
    return;
  }
  if (ctx.__ev) return ctx.__ev(code);
  // before the sources are loaded (the fake clock): a direct eval with the context as scope
  // eslint-disable-next-line no-new-func
  return new Function('__ctx', '__c', 'with (__ctx) { return eval(__c); }')(ctx, code);
}
module.exports = { createContext, runInContext };
