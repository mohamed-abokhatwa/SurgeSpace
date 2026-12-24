// npx tsx validation/attack/run.ts [first seed] [count]
import { attack, type Hit } from './rules';
const [a, n] = [Number(process.argv[2] ?? 1), Number(process.argv[3] ?? 100)], all: Hit[] = [], t0 = Date.now(); let ran = 0, skipped = 0, wild = 0;
for (let s = a; s < a + n; s++) { const r = attack(s); if (r.skipped) skipped++; else ran++; if (r.wild) wild++; all.push(...r.hits); for (const h of r.hits) console.log(JSON.stringify(h)); }
const by = new Map<string, number>(); for (const h of all) by.set(h.rule, (by.get(h.rule) ?? 0) + 1);
console.log(`\n${ran} systems (${wild} with cavities or slams, ${skipped} skipped), ${all.length} breaches in ${((Date.now() - t0) / 1000).toFixed(0)} s`); for (const [k, v] of [...by].sort((x, y) => y[1] - x[1])) console.log(`${String(v).padStart(5)}  ${k}`);
