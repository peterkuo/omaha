// Gate 4: Targeted Mutation Testing (12 P0/P1 Mutants on omaha-core.js)
// Runs inside an isolated temp copy so the repository is never modified.
import { readFileSync, writeFileSync, mkdtempSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve('.');
const baseSrc = readFileSync(join(root, 'omaha-core.js'), 'utf8');

const mutants = [
  { id: 'M01-wheel-disabled', from: 'if ((mask & 0x403c) === 0x403c) return 5;', to: 'if (false) return 5;' },
  { id: 'M02-flush-broken', from: 'const isFlush = s0 === s1 && s1 === s2 && s2 === s3 && s3 === s4;', to: 'const isFlush = false;' },
  { id: 'M03-2plus3-board-combo-skip', from: 'for (let j = 0; j < bCombos.length; j++) {', to: 'for (let j = 0; j < Math.min(1, bCombos.length); j++) {' },
  { id: 'M04-low-rank-cap-9', from: 'if (r0 > 8 || r1 > 8 || r2 > 8 || r3 > 8 || r4 > 8) return 0;', to: 'if (r0 > 9 || r1 > 9 || r2 > 9 || r3 > 9 || r4 > 9) return 0;' },
  { id: 'M05-low-pair-allowed', from: 'if (r0 === r1 || r0 === r2 || r0 === r3 || r0 === r4 ||', to: 'if (false && (r0 === r1 || r0 === r2 || r0 === r3 || r0 === r4 ||' },
  { id: 'M06-hilo-odd-chip-to-low', from: 'const highAmt = lowWinners.length > 0 ? Math.ceil(pot.amount / 2) : pot.amount;\n      const lowAmt = lowWinners.length > 0 ? Math.floor(pot.amount / 2) : 0;', to: 'const highAmt = lowWinners.length > 0 ? Math.floor(pot.amount / 2) : pot.amount;\n      const lowAmt = lowWinners.length > 0 ? Math.ceil(pot.amount / 2) : 0;' },
  { id: 'M07-pot-limit-max-broken', from: 'maxTo = Math.min(allInTo, potRaiseToRaw);', to: 'maxTo = allInTo;' },
  { id: 'M08-sidepot-folded-contrib', from: 'if (players[i].totalContrib >= lvl) {', to: 'if (!players[i].folded && players[i].totalContrib >= lvl) {' },
  { id: 'M09-incomplete-raise-reopen', from: 'const raiseReopened = p.actedRaiseId !== state.raiseId;', to: 'const raiseReopened = true;' },
  { id: 'M10-headsup-sb-bb-swap', from: 'const sbSeat = n === 2 ? dealer : (dealer + 1) % n;', to: 'const sbSeat = (dealer + 1) % n;' },
  { id: 'M11-zero-peek-hole-leak', from: 'hole: canSee ? holeArr.slice() : [],', to: 'hole: holeArr.slice(),' },
  { id: 'M12-terminal-lock-off', from: 'if (state.ended) throw new Error(\'Hand already ended\');', to: 'if (false) throw new Error(\'Hand already ended\');' }
];
// Fix M05 closing paren so mutant compiles cleanly as valid JS
mutants[4].from = 'if (r0 === r1 || r0 === r2 || r0 === r3 || r0 === r4 ||\n        r1 === r2 || r1 === r3 || r1 === r4 ||\n        r2 === r3 || r2 === r4 || r3 === r4) return 0;';
mutants[4].to = 'if (false) return 0;';

let killed = 0;
const survivors = [];
const tmp = mkdtempSync(join(tmpdir(), 'omh-mut-'));
try {
  cpSync(join(root, 'omaha-ai.js'), join(tmp, 'omaha-ai.js'));
  cpSync(join(root, 'tools', 'test-differential.mjs'), join(tmp, 'test-differential.mjs'));
  cpSync(join(root, 'tools', 'test-properties.mjs'), join(tmp, 'test-properties.mjs'));
  for (const tf of ['test-differential.mjs', 'test-properties.mjs']) {
    const p = join(tmp, tf);
    writeFileSync(p, readFileSync(p, 'utf8').replaceAll("'../omaha-core.js'", "'./omaha-core.js'").replaceAll("'../omaha-ai.js'", "'./omaha-ai.js'"));
  }

  for (const m of mutants) {
    if (!baseSrc.includes(m.from)) {
      survivors.push(m.id + ' (pattern not found)');
      continue;
    }
    writeFileSync(join(tmp, 'omaha-core.js'), baseSrc.replace(m.from, m.to));
    let died = false;
    for (const testFile of ['test-differential.mjs', 'test-properties.mjs']) {
      try {
        execFileSync(process.execPath, [join(tmp, testFile)], { stdio: 'ignore', timeout: 20000 });
      } catch {
        died = true;
        break;
      }
    }
    if (died) killed++;
    else survivors.push(m.id);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (survivors.length) {
  console.error(`FAIL mutation: ${killed}/${mutants.length} killed; survivors=${survivors.join(', ')}`);
  process.exit(1);
}
console.log(`PASS mutation: ${killed}/${mutants.length} killed (100%)`);
