// Does the release command actually release? (scripts/release.js, docs/DEPLOY.md)
//
// The one scenario here with no browser in it. It runs the real program — the
// same `npm run release` a person types — against a throwaway checkout, a
// throwaway remote and a throwaway node, and then asks each of them what
// happened: is there a commit, did the remote get it, does the node serve what
// was published, and is there exactly *one* new commit.
//
// It exists because the parts that were only ever tested against fakes are the
// parts that broke on real releases. What a fake could never be asked is what a
// real `git push` does, what a real npm script prints, or whether
// `npm run release:freenet` resolves inside the checkout being released.
//
// `--root` is what makes it possible: the program releases the temporary
// project, so a test release commits, pushes and publishes for real without
// touching this repository, GitHub, or the address that cannot be replaced.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ROOT, freenetUnavailable, markBuild, run, steps, withFreenetNode } from './freenet-node.js';

const WS_PORT = 7535;
const KEY_NAME = 'the-social-e2e-releasecmd';

/** Run the real command the way a person does, and keep everything it said. */
function release(args, { root, env = {} }) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [path.join(ROOT, 'scripts', 'release.js'), '--root', root, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: ROOT,
      env: { ...process.env, ...env, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` },
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.once('error', reject);
    child.once('exit', (code) => resolve({ code, out }));
  });
}

const git = (root, ...args) => run('git', args, { cwd: root });

/**
 * A checkout that behaves like this repository in the ways the release command
 * touches: npm scripts it can run, a git remote it can push to, a dist/ with a
 * build id in it.
 *
 * The scripts are stubs on purpose. What is under test is the release, not the
 * suites — and a stub can be told to fail, to flake once, or to fail the same
 * way twice, which is exactly what the retry rule has to tell apart and what a
 * real suite cannot be asked to do on demand.
 */
async function project(tmp) {
  const root = path.join(tmp, 'checkout');
  const remote = path.join(tmp, 'origin.git');
  await mkdir(root, { recursive: true });
  await mkdir(path.join(root, 'freenet'), { recursive: true });

  await writeFile(
    path.join(root, 'package.json'),
    `${JSON.stringify(
      {
        name: 'release-e2e',
        private: true,
        type: 'module',
        scripts: {
          test: 'node stub-test.js',
          'test:browser': 'node stub-browser.js',
          // The real publisher, releasing this checkout to this scenario's own
          // node: `npm run release:freenet` is what the release command runs,
          // and what it runs has to be the thing under test rather than a
          // stand-in for it.
          'release:freenet': `node ${path.join(ROOT, 'scripts', 'freenet-release.js')} --root . --no-build --port ${WS_PORT} --key ${KEY_NAME}`,
        },
      },
      null,
      2,
    )}\n`,
  );
  // Fails when told to, so "a failing test stops the release" can be asserted
  // rather than assumed.
  // Fails the way node's own runner does, mark and all (`✖`, U+2716, with a
  // float and no space before ms): the release has to read the name out of
  // that, and the version that only knew the browser runner's `✘` reported "a
  // failure that names no step" about a failure printed by name above it.
  await writeFile(
    path.join(root, 'stub-test.js'),
    `console.log('unit tests');
if (process.env.E2E_UNIT === 'fail') {
  console.log('\u2716 a unit test that really is broken (21.463875ms)');
  console.log('\u2716 failing tests:');
  console.log('\u2716 a unit test that really is broken (21.463875ms)');
  process.exit(1);
}
`,
  );
  // Prints what the browser runner prints — `✘ <name>` is what the retry rule
  // reads — and takes its script from the environment, one run per call.
  await writeFile(
    path.join(root, 'stub-browser.js'),
    `import { readFileSync, writeFileSync } from 'node:fs';
const plan = (process.env.E2E_BROWSER ?? '').split(',').filter(Boolean);
let n = 0;
try { n = Number(readFileSync('.browser-runs', 'utf8')); } catch {}
writeFileSync('.browser-runs', String(n + 1));
const failed = plan[n] && plan[n] !== 'pass' ? plan[n] : null;
console.log('✔ something that works (1 ms)');
if (failed) console.log(\`✘ \${failed}\`);
console.log(\`\${failed ? 1 : 2} passed, \${failed ? 1 : 0} failed\`);
process.exit(failed ? 1 : 0);
`,
  );
  // The same build directories this repository ignores (.gitignore): the
  // Freenet half keeps the build it published and the one before it, and a
  // checkout that did not ignore them would be dirty after every release.
  await writeFile(path.join(root, '.gitignore'), 'dist/\ndist-freenet/\ndist-freenet-published/\ndist-freenet-previous/\n.release/\n.browser-runs\n');
  await writeFile(path.join(root, 'README.md'), 'one\n');
  // Tracked, as it is in this repository: the publish edits it, and the point
  // of the step below is what happens to that edit.
  await writeFile(path.join(root, 'freenet', 'releases.json'), '[]\n');

  await git(root, 'init', '-b', 'main');
  await git(root, 'config', 'user.email', 'e2e@example.invalid');
  await git(root, 'config', 'user.name', 'Release e2e');
  await git(root, 'add', '-A');
  await git(root, 'commit', '-m', 'the commit before the release');
  await run('git', ['init', '--bare', remote]);
  await git(root, 'remote', 'add', 'origin', remote);
  await git(root, 'push', '-u', 'origin', 'main');
  return { root, remote };
}

/** What the node serves as the site's index.html, or null. */
async function servedIndex(url) {
  try {
    const response = await fetch(`${url}index.html`, { cache: 'no-store' });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

const buildOf = (html) => html?.match(/<meta name="build" content="([^"]*)"/)?.[1] ?? null;

export async function runRelease({ note = console.log } = {}) {
  const { results, step } = steps();
  const why = await freenetUnavailable();
  if (why) {
    note(`skipped the release command: ${why}`);
    return results;
  }

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'the-social-releasecmd-'));
  try {
    const { root, remote } = await project(tmp);
    const dist = path.join(root, 'dist-freenet');
    await cp(path.join(ROOT, 'dist-freenet'), dist, { recursive: true });
    await markBuild(dist, 'released');

    const base = (extra = []) => ['--port', String(WS_PORT), ...extra];
    const headOf = async (where) => (await run('git', ['--git-dir', where, 'rev-parse', 'main']).catch(() => '')).trim();
    const logOf = () => readFile(path.join(root, '.release', 'last.log'), 'utf8');

    await withFreenetNode({ port: WS_PORT, keyName: KEY_NAME, dist, publish: false }, async ({ url }) => {
      await step('a dirty tree with nothing to call the commit is refused before anything runs', async () => {
        await writeFile(path.join(root, 'README.md'), 'two\n');
        const { code, out } = await release(base(), { root });
        assert.equal(code, 1, out);
        assert.match(out, /no message/);
        assert.ok(!out.includes('unit tests'), 'it should refuse before running the tests');
      });

      await step('a failing unit test stops it at step 1: nothing is committed, pushed or published', async () => {
        const before = await headOf(remote);
        const { code, out } = await release(base(['-m', 'should not happen']), { root, env: { E2E_UNIT: 'fail' } });
        assert.equal(code, 1, out);
        assert.match(out, /STOPPED at test/);
        assert.match(out, /a unit test that really is broken/, 'the failing test is named, once');
        assert.equal(out.match(/· a unit test that really is broken/g).length, 1);
        assert.match(out, /Nothing was committed, pushed or published/);
        assert.equal(await headOf(remote), before, 'the remote must not have moved');
        assert.match(await git(root, 'status', '--porcelain'), /README\.md/, 'the change is still uncommitted');
        assert.equal(await servedIndex(url), null, 'and nothing was published');
      });

      await step('a failing browser step stops it too, is named, and is not retried', async () => {
        const before = await headOf(remote);
        const { code, out } = await release(base(['-m', 'should not happen']), {
          root,
          env: { E2E_BROWSER: 'the step that is really broken' },
        });
        assert.equal(code, 1, out);
        assert.match(out, /STOPPED at test/);
        assert.match(out, /the step that is really broken/);
        // One run of the suite, not two: a failed test is a failed release,
        // and arguing with it is what used to push a build nobody had checked.
        assert.equal((await readFile(path.join(root, '.browser-runs'), 'utf8')).trim(), '1');
        assert.equal(await headOf(remote), before, 'the remote must not have moved');
        assert.equal(await servedIndex(url), null, 'and nothing was published');
      });

      await step('with every test passing it commits, pushes, and publishes — in that order', async () => {
        await rm(path.join(root, '.browser-runs'), { force: true });
        const { code, out } = await release(base(['-m', 'A change worth releasing']), { root });
        assert.equal(code, 0, out);
        const order = ['npm test', 'npm run test:browser', 'git push', 'release:freenet'].map((what) => out.indexOf(what));
        assert.ok(
          order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])),
          `the steps must appear in order, got ${JSON.stringify(order)}`,
        );
      });

      await step('the commit is in the checkout and on the remote', async () => {
        const last = (await git(root, 'log', '-1', '--pretty=%s')).trim();
        assert.equal(last, 'A change worth releasing');
        assert.equal(await headOf(remote), (await git(root, 'rev-parse', 'main')).trim(), 'the remote has it');
      });

      await step('it made exactly one commit: no second one to deploy all over again', async () => {
        // The release used to push a record commit of its own at the end,
        // which was a second Cloudflare deploy of bytes that had not changed.
        // The whole history, because "one more than before" is the claim.
        const history = (await git(root, 'log', '--format=%s')).trim().split('\n');
        assert.deepEqual(history, ['A change worth releasing', 'the commit before the release']);
      });

      await step('the node serves what was published', async () => {
        assert.equal(buildOf(await servedIndex(url)), 'released');
      });

      await step('the record is written, and left for the next commit to carry', async () => {
        const records = JSON.parse(await readFile(path.join(root, 'freenet', 'releases.json'), 'utf8'));
        assert.equal(records.length, 1);
        assert.equal(typeof records[0].version, 'number');
        assert.match(await git(root, 'status', '--porcelain'), /^ M freenet\/releases\.json$/m);
      });

      await step('the log says when every line happened, and what every step cost', async () => {
        const log = await logOf();
        assert.match(log, /^\[\d\d:\d\d:\d\d \+\d\d:\d\d] /m, 'a clock on every line');
        assert.match(log, /test took \d/);
        assert.match(log, /push took \d/);
        assert.match(log, /freenet took \d/);
        assert.match(log, /total \d/);
        // The whole thing, not a summary of it: the output of the commands it
        // ran is the part worth having at four in the morning.
        assert.match(log, /unit tests/);
      });

      await step('a second run has nothing to do, and names the one file it can see', async () => {
        const { code, out } = await release(base(), { root });
        assert.equal(code, 1, out);
        assert.match(out, /Nothing to release/);
        assert.match(out, /releases\.json, which the last publish wrote/);
      });
    });
  } catch (err) {
    results.push({ name: 'the release command scenario', ok: false, error: err.stack ?? err.message });
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }

  return results;
}
