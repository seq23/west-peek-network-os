// The production build must not publish source maps (23 Dec 2026 security scan, trap T1): a served
// `.js.map` hands every visitor the readable source of the whole app. Vite's default is no maps
// (build.sourcemap: false, docs: vite.dev/config/build-options); 'hidden' still writes the .map files
// next to the bundle, so only a falsy value is accepted. Reads the repo's own vite.config.ts through
// Vite's own loader. A real build is checked separately in the PR.
import assert from 'node:assert/strict';
import { loadConfigFromFile } from 'vite';

const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, 'vite.config.ts');
assert.ok(loaded && loaded.config, 'NO_CONFIG: vite.config.ts could not be loaded, so source maps are unknown, not off');
const sourcemap = loaded.config.build?.sourcemap;
assert.ok(!sourcemap, `SOURCEMAPS_ON: build.sourcemap is ${JSON.stringify(sourcemap)}; the production build would publish .js.map files`);
console.log('ok vite.config.ts: build.sourcemap is off (no .map files are published)');
