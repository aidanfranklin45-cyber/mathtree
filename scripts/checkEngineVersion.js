/**
 * CI guard: a pull request that changes the engine's computed numbers must bump ENGINE_VERSION, and a bump must come with changed numbers.
 *
 * Usage: node scripts/checkEngineVersion.js <base-ref>     (PR_BODY holds the pull request description)
 *
 * "Changed numbers" means a line of the golden snapshot was changed or removed. A snapshot that only gains lines is a new test case.
 */
import { execFileSync } from 'child_process';

const VERSION_FILE = 'src/lib/engine/version.ts';
const SNAPSHOT_DIR = 'src/lib/engine/__snapshots__/';
const NOTE = '[no-number-change]';

const base = process.argv[2];
if (!base) {
  console.error('Usage: node scripts/checkEngineVersion.js <base-ref>');
  process.exit(2);
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });

function readVersion(ref) {
  const source = git('show', `${ref}:${VERSION_FILE}`);
  const version = source.match(/^export const ENGINE_VERSION = '([^']+)'/m)?.[1];
  if (!version) throw new Error(`No ENGINE_VERSION found in ${VERSION_FILE} at ${ref}`);
  return { version, source };
}

function fail(message) {
  console.error(`::error file=${VERSION_FILE}::${message}`);
  process.exit(1);
}

const before = readVersion(base);
const after = readVersion('HEAD');
const bumped = before.version !== after.version;

// numstat lines are "<added>\t<removed>\t<path>"; --no-renames so a renamed snapshot counts as removed
const snapshotRows = git('diff', '--numstat', '--no-renames', base, 'HEAD', '--', SNAPSHOT_DIR).split('\n').filter(Boolean);
const snapshotTouched = snapshotRows.length > 0;
const numbersChanged = snapshotRows.some((row) => row.split('\t')[1] !== '0');

console.log(`ENGINE_VERSION ${before.version} -> ${after.version}; snapshot ${numbersChanged ? 'numbers changed' : snapshotTouched ? 'gained cases only' : 'unchanged'}`);

if (numbersChanged && !bumped) fail('Computed numbers changed: bump ENGINE_VERSION and add a changelog line.');

if (bumped) {
  // The version also has to appear in the changelog comment, as " *  <version>  what changed"
  const logged = after.source.split('\n').some((line) => /^\s*\*/.test(line) && line.includes(` ${after.version} `));
  if (!logged) fail(`ENGINE_VERSION is now ${after.version} but the changelog in ${VERSION_FILE} has no line for it.`);
  if (!snapshotTouched && !(process.env.PR_BODY ?? '').includes(NOTE)) {
    fail(`ENGINE_VERSION was bumped but the golden snapshot did not change. Update the snapshot, or put ${NOTE} in the pull request description and say why.`);
  }
}

console.log('Engine version check passed.');
