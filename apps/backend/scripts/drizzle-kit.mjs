import { registerHooks } from 'node:module';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const backendDir = path.resolve(import.meta.dirname, '..');

// In npm workspaces, drizzle-kit may be hoisted to the monorepo root while
// drizzle-orm remains nested inside apps/backend/node_modules. Redirect
// `drizzle-orm` specifiers so drizzle-kit resolves the workspace's drizzle-orm.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'drizzle-orm' || specifier.startsWith('drizzle-orm/')) {
      try {
        return nextResolve(specifier, context);
      } catch {
        const resolved = require.resolve(specifier, { paths: [backendDir] });
        return {
          url: pathToFileURL(resolved).href,
          shortCircuit: true,
        };
      }
    }
    return nextResolve(specifier, context);
  },
});

// Forward CLI args (e.g. generate, migrate, push, studio) to drizzle-kit binary
const kitEntry = require.resolve('drizzle-kit', { paths: [backendDir] });
const binPath = path.join(path.dirname(kitEntry), 'bin.cjs');
await import(pathToFileURL(binPath).href);
