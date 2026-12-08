import {AsyncLocalStorage} from 'node:async_hooks';

const scopeContext = new AsyncLocalStorage();

export function runInLocalScope(scope, callback) {
  if (!/^[a-f0-9]{40}$/u.test(scope || '')) throw Error('Invalid local owner scope');
  return scopeContext.run(scope, callback);
}

export function readLocalScope() {
  return scopeContext.getStore() || null;
}
