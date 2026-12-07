/**
 * Seed-pipeline parity guard.
 *
 * Each production seed lives in THREE hand-maintained places that must agree:
 *   1. apps/api/migrate.sh   — `run_seed "label" ./prisma/<x>.js` (what prod RUNS)
 *   2. apps/api/Dockerfile   — `npx tsc … prisma/<x>.ts …`        (what gets COMPILED into the image)
 *   3. the .ts source on disk
 *
 * When a new seed is added to migrate.sh but missed in the Dockerfile compile
 * list, the .js never exists in the --prod image, migrate.sh's `[ -f ]` guard
 * prints a NON-fatal warning, and the deploy proceeds green — a silent prod data
 * gap. This recurred across #246 / #296 / 0eea4fb1 / 1392ebf0.
 *
 * This guard asserts the load-bearing direction: every seed migrate.sh runs has a
 * matching .ts in the Dockerfile compile list AND on disk. Pure static text
 * parsing — zero deploy/DB risk, fully local. See docs/DEPLOY_CONFIG.md.
 *
 * Usage: tsx scripts/check-seed-pipeline-parity.ts
 */

import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const API = path.join(ROOT, 'apps/api');
const MIGRATE_SH = path.join(API, 'migrate.sh');
const DOCKERFILE = path.join(API, 'Dockerfile');

/** `run_seed "label" ./prisma/<x>.js` → "prisma/<x>" (extension-less, ./-stripped). */
function migrateSeedStems(): { stem: string; raw: string }[] {
  const text = fs.readFileSync(MIGRATE_SH, 'utf8');
  const out: { stem: string; raw: string }[] = [];
  for (const m of text.matchAll(/run_seed\s+"[^"]*"\s+(\.?\/?\S+\.js)\b/g)) {
    const raw = m[1];
    const stem = raw.replace(/^\.\//, '').replace(/\.js$/, '');
    out.push({ stem, raw });
  }
  return out;
}

/**
 * `run_seed` invocations the parser above could NOT read.
 *
 * Without this the parser's blind spots are silent, and the only drift guard is
 * "zero seeds parsed" — which says nothing when 17 of 18 parse. Two shapes slip
 * straight through, found by probing on 2026-08-06:
 *
 *   run_seed "global-events" ./prisma/seeds/upsert-global-events.ts   ← .ts, not .js
 *   run_seed 'global-events' ./prisma/seeds/upsert-global-events.js   ← single quotes
 *
 * The first is the worse of the two, because it also fails at RUNTIME in a way
 * designed not to be noticed: `COPY prisma ./prisma` puts the .ts in the image,
 * so migrate.sh's `[ -f "$script" ]` passes, `node` chokes on TypeScript, and
 * the `|| echo WARNING` fail-soft turns it into one line in a deploy log. A
 * seed that never ran and a seed that ran fine look the same from outside.
 *
 * So an unreadable invocation is an error, not a skip. That is the whole point
 * of this file: the failure it guards is already silent at runtime.
 */
function unparsableSeedLines(): string[] {
  const lines = fs.readFileSync(MIGRATE_SH, 'utf8').split('\n');
  return lines
    .map((l) => l.trim())
    .filter(
      (l) =>
        l.startsWith('run_seed') &&
        !l.startsWith('run_seed()') &&
        !/^run_seed\s+"[^"]*"\s+\.?\/?\S+\.js\b/.test(l)
    );
}

/** Every `prisma/<x>.ts` argument across the Dockerfile's `npx tsc …` passes → "prisma/<x>". */
function dockerfileCompiledStems(): Set<string> {
  const text = fs.readFileSync(DOCKERFILE, 'utf8');
  const set = new Set<string>();
  for (const m of text.matchAll(/\b(prisma\/[^\s\\]+)\.ts\b/g)) {
    set.add(m[1]);
  }
  return set;
}

function checkFailHardLabels(): void {
  const migrate = fs.readFileSync(MIGRATE_SH, 'utf8');
  const required = [
    'testing-policy',
    'global-events',
    'competitions',
    'competition-data',
    'match-pools',
    'forum-communities',
    'verified-fall-2027-deadlines',
  ];
  const errors: string[] = [];
  if (!migrate.includes('SEED_FAIL_HARD_LABELS=')) {
    errors.push(
      'migrate.sh has no SEED_FAIL_HARD_LABELS — user-visible seeds can fail-soft again.'
    );
  }
  for (const label of required) {
    if (!migrate.includes(` ${label} `)) {
      errors.push(
        `migrate.sh SEED_FAIL_HARD_LABELS does not contain "${label}". A throw would print WARNING and leave deploy green.`
      );
    }
    // A one-line `run_seed "label" … || echo WARNING` wrapping a fail-hard label.
    const wrapped = migrate
      .split('\n')
      .some((l) => l.includes(`run_seed "${label}"`) && l.includes('|| echo WARNING'));
    if (wrapped) {
      errors.push(
        `migrate.sh still fail-softs ${label} with \`|| echo WARNING\` on the run_seed line.`
      );
    }
  }
  if (errors.length > 0) {
    console.error('\n❌ Seed fail-hard wiring drifted:\n');
    for (const e of errors) console.error('   ' + e);
    process.exit(1);
  }
  console.log(`✅ Fail-hard seeds stay loud: ${required.join(', ')}`);
}

function main() {
  const errors: string[] = [];
  for (const f of [MIGRATE_SH, DOCKERFILE]) {
    if (!fs.existsSync(f)) {
      console.error(`❌ Missing ${path.relative(ROOT, f)} — has the deploy pipeline moved?`);
      process.exit(1);
    }
  }

  const seeds = migrateSeedStems();
  if (seeds.length === 0) {
    console.error('❌ No `run_seed … .js` lines found in migrate.sh — parser drift?');
    process.exit(1);
  }
  for (const line of unparsableSeedLines()) {
    errors.push(
      `migrate.sh line is a run_seed invocation this check cannot read, so none of its ` +
        `parity is verified: \`${line}\`. Expected \`run_seed "label" ./prisma/<x>.js\` — ` +
        `a double-quoted label and a .js path. A .ts path also fails at deploy time as a ` +
        `single WARNING line, which is exactly the silent skip this file exists to prevent.`
    );
  }
  const compiled = dockerfileCompiledStems();

  for (const { stem, raw } of seeds) {
    // 1. The .ts source must exist on disk.
    const tsAbs = path.join(API, `${stem}.ts`);
    if (!fs.existsSync(tsAbs)) {
      errors.push(`migrate.sh runs ${raw} but apps/api/${stem}.ts does not exist on disk.`);
    }
    // 2. It must be in the Dockerfile compile list, or its .js won't exist in the prod image.
    if (!compiled.has(stem)) {
      errors.push(
        `migrate.sh runs ${raw} but apps/api/${stem}.ts is NOT in the Dockerfile tsc compile list — ` +
          `the .js will be missing in the --prod image (silent seed skip). Add it to the Dockerfile.`
      );
    }
  }

  if (errors.length > 0) {
    console.error('\n❌ Seed-pipeline parity broken:\n');
    for (const e of errors) console.error('   ' + e);
    console.error(
      '\nEvery seed migrate.sh runs must be compiled into the image (Dockerfile) and exist on disk.\n'
    );
    process.exit(1);
  }

  checkFailHardLabels();

  console.log(
    `✅ Seed pipeline in parity: all ${seeds.length} migrate.sh seeds are compiled in the Dockerfile + present on disk.`
  );

  checkFixtureRegenRebuildsShared();
}

/**
 * Second guard, same family: a workflow that regenerates a package's SOURCE
 * must rebuild that package before anything consumes it.
 *
 * `gold:fixtures` rewrites
 * packages/shared/src/fixtures/application-analysis-render.data.ts. The two
 * consumers resolve @study-abroad/shared differently — the web app takes the
 * `import` condition and gets the fresh .ts, the Playwright specs run under
 * Node and get dist. Without a rebuild in between they disagree: the page
 * renders the new data while the spec asserts against the old
 * expectedSchoolOrder, and the failure reads as a product bug with nothing
 * behind it.
 *
 * ci.yml's governance job always rebuilt; the nightly did not, and the drift
 * sat there until the first change to the analysis output exposed it.
 */
function checkFixtureRegenRebuildsShared(): void {
  const dir = path.join(ROOT, '.github/workflows');
  const errors: string[] = [];
  let checked = 0;

  for (const file of fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))) {
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!/gold:fixtures/.test(lines[i])) continue;
      checked++;
      const after = lines.slice(i + 1).join('\n');
      if (!/@study-abroad\/shared\s+build/.test(after)) {
        errors.push(
          `${file}:${i + 1} runs \`gold:fixtures\` but never rebuilds @study-abroad/shared afterwards — ` +
            `shared/dist keeps the committed fixture while the .ts source is regenerated, so the web app ` +
            `and the Playwright specs read different data.`
        );
      }
    }
  }

  if (errors.length > 0) {
    console.error('\n❌ Fixture-regen parity broken:\n');
    for (const e of errors) console.error('   ' + e);
    console.error(
      '\nAdd a `pnpm --filter @study-abroad/shared build` step after the gold:fixtures step.\n'
    );
    process.exit(1);
  }
  console.log(
    `✅ Fixture regen in parity: all ${checked} gold:fixtures step(s) rebuild @study-abroad/shared afterwards.`
  );
}

main();
