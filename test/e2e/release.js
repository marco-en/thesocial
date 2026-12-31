// Does the release command actually release? (scripts/release.js, docs/DEPLOY.md)
//
// The other scenario here with no browser in it. It runs the real program —
// the same `npm run release` a person types — against a throwaway checkout, a
// throwaway remote, a throwaway edge and a throwaway node, and then asks each
// of them what happened: is there a commit, did the remote get it, did the
// node serve what was published, is the record written.
//
// It exists because the parts that were only ever tested against fakes are the
// parts that broke, twice, on real releases:
//
//   · a retry that could not tell "the suite failed twice" from "the same step
//     failed twice", which stopped a release over two unrelated flakes;
//   · a deploy check that compared the build id made here with the one the
//     workflow's runner made — not the same bytes, so never equal, so it
//     waited ten minutes for an id that was never coming while the site was
//     already live and correct.
//
// Both were in `release()`'s own logic and both passed their unit tests. What
// neither could be told by a fake is what a real git push does, or what a real
// npm script prints, or that `node scripts/freenet-release.js` is resolved
// against the checkout being released rather than this repository.
//
// `--root` is what makes it possible: the program releases the temporary
// project, so a test release commits, pushes and publishes for real without
// touching this repository, GitHub, or the address that cannot be replaced.
//
// The one branch not exercised here is asking GitHub's API about the deploy
// run: this scenario's remote is a directory, so the program takes its
// fallback and watches the edge. The API branch is unit-tested
// (test/release.test.js) against a scripted answer.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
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
          build: 'node stub-build.js',
        },
      },
      null,
      2,
    )}\n`,
  );
  // Fails when told to, so "a failing test stops the release" can be asserted
  // rather than assumed.
  await writeFile(path.join(root, 'stub-test.js'), `console.log('unit tests');\nif (process.env.E2E_UNIT === 'fail') process.exit(1);\n`);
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
  // Writes a build id, as vite does. A different one each time, because the
  // runner's build is not this build — the thing the old deploy check got
  // wrong.
  await writeFile(
    path.join(root, 'stub-build.js'),
    `import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('dist', { recursive: true });
writeFileSync('dist/sw.js', \`const BUILD = "\${Date.now().toString(16)}";\\n\`);
console.log('built');
`,
  );
  // The same build directories this repository ignores (.gitignore): the
  // Freenet half keeps the build it published and the one before it, and a
  // checkout that did not ignore them would be dirty after every release.
  await writeFile(path.join(root, '.gitignore'), 'dist/\ndist-freenet/\ndist-freenet-published/\ndist-freenet-previous/\n.release/\n.browser-runs\n');
  await writeFile(path.join(root, 'README.md'), 'one\n');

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

/**
 * Something to stand in for the edge: it serves a build id, and changes it
 * once the remote has the commit — which is what a deploy is, seen from
 * outside, and the only signal the command can have without a token.
 */
async function edge(remote) {
  const head = async () => (await run('git', ['--git-dir', remote, 'rev-parse', 'main']).catch(() => '')).trim();
  const first = await head();
  const server = createServer(async (request, response) => {
    const moved = (await head()) !== first;
    response.setHeader('content-type', 'application/javascript');
    response.end(`const BUILD = "${moved ? 'deadbeef0002' : 'deadbeef0001'}";\n`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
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
    const site = await edge(remote);
    const dist = path.join(root, 'dist-freenet');
    await cp(path.join(ROOT, 'dist-freenet'), dist, { recursive: true });
    await markBuild(dist, 'released');

    const base = (extra = []) => [
      '--site',
      site.url,
      '--port',
      String(WS_PORT),
      '--key',
      KEY_NAME,
      '--no-freenet-build',
      '--edge-tries',
      '20',
      ...extra,
    ];
    const headOf = async (where) => (await run('git', ['--git-dir', where, 'rev-parse', 'main']).catch(() => '')).trim();

    try {
      await withFreenetNode({ port: WS_PORT, keyName: KEY_NAME, dist, publish: false }, async ({ url }) => {
        await step('--check says what it would do, and does none of it', async () => {
          const before = await headOf(remote);
          const { code, out } = await release(base(['--check']), { root });
          assert.equal(code, 0, out);
          assert.match(out, /npm test/);
          assert.match(out, /this is the web deploy/);
          assert.equal(await headOf(remote), before, '--check must not push');
          assert.equal(await servedIndex(url), null, '--check must not publish');
        });

        await step('a dirty tree with nothing to call the commit is refused before anything runs', async () => {
          await writeFile(path.join(root, 'README.md'), 'two\n');
          const { code, out } = await release(base(), { root });
          assert.equal(code, 1, out);
          assert.match(out, /nothing to call the commit/);
          assert.ok(!out.includes('unit tests'), 'it should refuse before running the tests');
        });

        await step('a failing test stops it, and nothing is committed or pushed', async () => {
          const before = await headOf(remote);
          const { code, out } = await release(base(['-m', 'should not happen']), { root, env: { E2E_UNIT: 'fail' } });
          assert.equal(code, 1, out);
          assert.match(out, /The tests fail/);
          assert.match(out, /Nothing was committed, pushed or published/);
          assert.equal(await headOf(remote), before, 'the remote must not have moved');
          assert.match(await git(root, 'status', '--porcelain'), /README\.md/, 'the change is still uncommitted');
        });

        await step('the same browser step failing twice stops it, and is named', async () => {
          const { code, out } = await release(base(['-m', 'should not happen']), {
            root,
            env: { E2E_BROWSER: 'the step that is really broken,the step that is really broken' },
          });
          assert.equal(code, 1, out);
          assert.match(out, /same step failed both times/);
          assert.match(out, /the step that is really broken/);
        });

        await step('two different browser flakes are not a break, and the release goes on', async () => {
          await rm(path.join(root, '.browser-runs'), { force: true });
          const { code, out } = await release(base(['-m', 'Fixes, with two flakes on the way']), {
            root,
            env: { E2E_BROWSER: 'one flaky step,a different flaky step' },
          });
          assert.equal(code, 0, out);
          assert.match(out, /different step/);
          assert.match(out, /No step failed in both runs/);
        });

        await step('it committed the working tree and pushed it', async () => {
          assert.equal(await git(root, 'status', '--porcelain'), '', 'the tree should be clean after the commit');
          // Not HEAD: the release's own record commit comes after it.
          const recent = (await git(root, 'log', '-3', '--pretty=%s')).split('\n').map((line) => line.trim());
          assert.ok(recent.includes('Fixes, with two flakes on the way'), `the release commit should be here: ${recent.join(' | ')}`);
          assert.equal(await headOf(remote), (await git(root, 'rev-parse', 'main')).trim(), 'the remote has the commit');
        });

        await step('it waited for the edge to change build, rather than for an id of its own', async () => {
          const log = await readFile(path.join(root, '.release', 'last.log'), 'utf8');
          assert.match(log, /deadbeef0001 → deadbeef0002/, 'the edge changed, and that is what was watched for');
          assert.ok(!/waiting for an id/.test(log));
        });

        await step('it published to the node, and the node serves it', async () => {
          assert.equal(buildOf(await servedIndex(url)), 'released');
        });

        await step('it recorded the release and pushed the record', async () => {
          const records = JSON.parse(await readFile(path.join(root, 'freenet', 'releases.json'), 'utf8'));
          assert.equal(records.length, 1);
          assert.equal(typeof records[0].version, 'number');
          const last = (await git(root, 'log', '-1', '--pretty=%s')).trim();
          assert.match(last, /^freenet: release [0-9a-f]+$/);
          assert.equal(await headOf(remote), (await git(root, 'rev-parse', 'main')).trim(), 'the record is pushed too');
        });

        await step('a second run has nothing to do, and says so', async () => {
          const { code, out } = await release(base(), { root });
          assert.equal(code, 1, out);
          assert.match(out, /Nothing to release/);
        });

        await step('--freenet-only publishes again without touching the tests or the remote', async () => {
          await markBuild(dist, 'again');
          await rm(path.join(root, '.browser-runs'), { force: true });
          const { code, out } = await release(base(['--freenet-only']), { root, env: { E2E_UNIT: 'fail' } });
          assert.equal(code, 0, out);
          assert.ok(!out.includes('unit tests'), '--freenet-only runs no tests of its own');
          assert.equal(buildOf(await servedIndex(url)), 'again');
        });
      });
    } finally {
      site.close();
    }
  } catch (err) {
    results.push({ name: 'the release command scenario', ok: false, error: err.stack ?? err.message });
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }

  return results;
}
