// The results of the built-in examples stay as they are unless changed on purpose (validation/examples-baseline.ts,
// `--update` after a deliberate change). Part of `npm test`, so a change shows before anything is pushed.
import { spawnSync } from 'node:child_process';
const r = spawnSync('npx', ['tsx', 'validation/examples-baseline.ts'], { encoding: 'utf8', shell: process.platform === 'win32' }), out = (r.stdout ?? '') + (r.stderr ?? '');
const ok = r.status === 0 && /baseline values unchanged/.test(out);
console.log(`${ok ? 'PASS' : 'FAIL'} the examples give the values kept for them (${out.trim().split('\n').pop()})`);
if (!ok) console.log(out.split('\n').filter((l) => /CHANGED|NEW/.test(l)).slice(0, 30).join('\n'));
console.log(`\n${ok ? 1 : 0} passed, ${ok ? 0 : 1} failed`);
process.exit(ok ? 0 : 1);
