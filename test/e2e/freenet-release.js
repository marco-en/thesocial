// Does the release actually release? (scripts/freenet-release.js, docs/FREENET.md §7.5)
//
// This is the one scenario here with no browser in it. It runs the real
// program — the same `npm run release:freenet` a person types, not a rehearsal
// of its parts — against a throwaway node, a throwaway key and a throwaway
// checkout, and then asks the node what it is serving.
//
// It is worth a scenario because of what a release command is: it is run a
// handful of times a year, by hand, and it publishes to an address that cannot
// be replaced and cannot be unpublished (§7.1). A publishing tool that is only
// exercised when it is needed is a publishing tool that is broken when it is
// needed. The checks inside it are unit-tested (test/freenet-release.test.js);
// what is left for here is everything that needs `fdev`, a node and files on
// disk: that the first publish and the update are both reached, that the
// command waits for the files rather than the contract (§7.2's 26 seconds),
// that it rolls back, that it refuses the web build, and that `--node-url` —
// the route to a node on another machine — reaches a node at all.
//
// `--root` points it at a temporary checkout, so a test release writes its
// record and keeps its rollback copies there instead of in the repository.
// Running it against the repository would publish nothing anywhere real, but it
// would edit tracked files, and a release nobody dares test is the thing this
// scenario exists to prevent.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ROOT, freenetUnavailable, markBuild, steps, withFreenetNode } from './freenet-node.js';

const WS_PORT = 7533;
const KEY_NAME = 'the-social-e2e-release';

/** Run the release command the way a person does, and keep everything it said. */
function release(args, { root }) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [path.join(ROOT, 'scripts', 'freenet-release.js'), '--root', root, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: ROOT,
      env: { ...process.env, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` },
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.once('error', reject);
    child.once('exit', (code) => resolve({ code, out }));
  });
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

/** Which build that document came from, by the mark the publish put in it. */
const buildOf = (html) => html?.match(/<meta name="build" content="([^"]*)"/)?.[1] ?? null;

export async function runFreenetRelease({ note = console.log } = {}) {
  const { results, step } = steps();
  const why = await freenetUnavailable();
  if (why) {
    note(`skipped the Freenet release: ${why}`);
    return results;
  }

  // A checkout of its own and a build of its own: publishing is editing, and
  // the other scenarios are reading dist-freenet/.
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'the-social-release-'));
  const root = path.join(tmp, 'checkout');
  const dist = path.join(root, 'dist-freenet');
  /**
   * The arguments a test release always passes: its own key, its own node, its
   * own build, and neither of the two steps that belong to a real release —
   * the tests (which are what is running this) and the build (which the
   * scenario before this one has already made).
   */
  const args = ({ publishing = dist, nodeUrl = null, check = false } = {}) => [
    ...(check ? ['--check'] : []),
    '--key',
    KEY_NAME,
    ...(nodeUrl ? ['--node-url', nodeUrl] : ['--port', String(WS_PORT)]),
    '--dist',
    publishing,
    '--no-build',
    '--no-test',
  ];

  try {
    await cp(path.join(ROOT, 'dist-freenet'), dist, { recursive: true });
    await markBuild(dist, 'one');

    await withFreenetNode({ port: WS_PORT, keyName: KEY_NAME, dist, publish: false }, async ({ url, address }) => {
      await step('--check says what is live, and nothing is', async () => {
        const { code, out } = await release(args({ check: true }), { root });
        assert.equal(code, 0, out);
        assert.match(out, new RegExp(address), 'it should name the address a publish would go to');
        assert.match(out, /published  nothing there yet/);
        assert.match(out, /nothing in freenet\/releases\.json yet/);
        assert.equal(await servedIndex(url), null, '--check must not publish anything');
      });

      await step('a release publishes, and waits until the node serves what it published', async () => {
        const { code, out } = await release(args(), { root });
        assert.equal(code, 0, out);
        assert.match(out, /published as version \d+/);
        assert.match(out, /served after \d+s/);
        // The claim the whole command rests on: when it says it is live, it is
        // being served — not merely accepted by the contract (§7.2).
        assert.equal(buildOf(await servedIndex(url)), 'one');
      });

      await step('it records what it published, where anybody can read it', async () => {
        const records = JSON.parse(await readFile(path.join(root, 'freenet', 'releases.json'), 'utf8'));
        assert.equal(records.length, 1);
        assert.equal(records[0].address, address);
        assert.equal(typeof records[0].version, 'number');
        assert.match(records[0].rendezvous, /^[0-9a-f]{12}$/, 'the rendezvous contract a release went out with');
        assert.match(records[0].index, /^[0-9a-f]{12}$/);
        assert.ok(records[0].servedAfterMs >= 0);
      });

      await step('--check now answers which version is on Freenet', async () => {
        const { code, out } = await release(args({ check: true }), { root });
        assert.equal(code, 0, out);
        assert.match(out, /→ the node is serving this build/);
        assert.match(out, /recorded   version \d+/);
      });

      await step('it refuses to publish a build that could not run there', async () => {
        // dist/ is the web build: its own Content-Security-Policy refuses the
        // scripts the node injects, so the page would never reach its node
        // (docs/FREENET.md §10). Published happily by fdev, broken for ever.
        const web = path.join(root, 'web-build');
        await cp(path.join(ROOT, 'dist'), web, { recursive: true });
        const { code, out } = await release(args({ publishing: web }), { root });
        assert.equal(code, 1, out);
        assert.match(out, /not a Freenet build/);
        assert.match(out, /Nothing was published/);
        assert.equal(buildOf(await servedIndex(url)), 'one', 'the site must still be the build before it');
      });

      await step('a second release updates the site, through a node URL rather than a port', async () => {
        await markBuild(dist, 'two');
        const nodeUrl = `ws://127.0.0.1:${WS_PORT}/v1/contract/command?encodingProtocol=native`;
        const { code, out } = await release(args({ nodeUrl }), { root });
        assert.equal(code, 0, out);
        assert.match(out, /updated as version \d+/);
        assert.equal(buildOf(await servedIndex(url)), 'two');
      });

      await step('the build it replaced is kept, and publishing it again is the rollback', async () => {
        // §7.4: the version cannot go backwards but the content can. The
        // directory being published is also one of the two the command
        // rotates, which is the case a rollback is always in.
        const previous = path.join(root, 'dist-freenet-previous');
        assert.equal(buildOf(await readFile(path.join(previous, 'index.html'), 'utf8')), 'one');
        const { code, out } = await release(args({ publishing: previous }), { root });
        assert.equal(code, 0, out);
        assert.equal(buildOf(await servedIndex(url)), 'one', 'the rollback must be the build that is served');

        const records = JSON.parse(await readFile(path.join(root, 'freenet', 'releases.json'), 'utf8'));
        assert.equal(records.length, 3, 'a rollback is a release and is recorded as one');
        assert.ok(records[2].version > records[1].version, 'with a version above the one it replaces');
      });
    });
  } catch (err) {
    results.push({ name: 'the Freenet release scenario', ok: false, error: err.message });
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }

  return results;
}
