// Runs vitest from the project folder's real path.
//
// On Windows, a terminal can open the folder as `c:\...` while Node resolves files to
// `C:\...`. vitest then loads two copies of itself under the two spellings, and every test
// file fails with "Cannot read properties of undefined (reading 'config')". The real path
// always has the drive letter as Windows stores it, so starting there keeps one copy.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync.native(join(dirname(fileURLToPath(import.meta.url)), '..'));
const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs');
const result = spawnSync(process.execPath, [vitest, 'run', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
process.exit(result.status ?? 1);
