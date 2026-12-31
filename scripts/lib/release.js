// What a release of this app is, in order, and what stops it.
//
//   npm run release -- -m "what changed"
//
// The program is scripts/release.js. The order, the refusals and the sequence
// itself live here, so that all three can be tested without a node, a browser,
// a push or a publish (test/release.test.js) — a release command that is only
// exercised when it is needed is broken when it is needed.
//
// # Why the order is the order
//
// The web deploy *is* a push: .github/workflows/cloudflare.yml tests, builds
// and deploys whatever lands on `main` (docs/DEPLOY.md). The Freenet deploy is
// a separate command which refuses to publish anything but the commit the
// remote already has, because the release record names a commit anybody can
// look up (scripts/lib/freenet-release.js). Those two facts fix the order:
//
//   test → build → commit → push → the edge serves it → publish → record it
//
// and they also fix where the checks belong. Everything that can refuse is
// answered **before the tests**, not before the publish. A node that is not
// running is a five-second check; discovering it after the push leaves the web
// half live and the Freenet half behind, which is the one state this
// repository has a whole section about (docs/FREENET.md §12 — one network, not
// two). Nothing here is irreversible until the push, and the push is step five
// of eight on purpose.
//
// # What gets a second chance, and what does not
//
// `npm run test:browser` drives real Chrome through ninety-odd steps and fails
// about one of them per run for timing reasons that are not the app, so it gets
// exactly one retry: a flake passes the second time and a real break fails
// twice.
//
// `npm test` gets none, deliberately. The release that prompted this script was
// stopped by a flaky unit test — two peers whose counts advance on independent
// Ed25519 verifications, asserted on the turn one of them arrived
// (test/freenet-signaling.test.js, fixed by waiting for both). A retry there
// would have published, quietly, and left the race in the suite. Refusing is
// the feature.

import { pushedState, remoteState } from './freenet-release.js';

export const SITE = 'https://thesocial.website';
export const BRANCH = 'main';

/**
 * The build id vite writes into the service worker — a hash of the file list
 * and the worker's source (vite.config.js). It is what makes "is the edge
 * serving this build yet?" a question that can be asked over HTTP.
 */
export function buildIdOf(text) {
  const found = String(text ?? '').match(/^const BUILD = "([0-9a-f]+)"/m);
  return found ? found[1] : null;
}

/**
 * The steps this release will take, given the options: what `--check` prints,
 * and the list the run itself walks.
 */
export function plan(o) {
  const steps = [];
  if (!o.freenetOnly) {
    if (o.test) steps.push(['test', 'npm test']);
    if (o.browserTests) steps.push(['test:browser', 'npm run test:browser']);
    steps.push(['build', 'npm run build']);
    const commit = o.message ? `commit the working tree: ${o.message}` : 'commit the working tree — needs -m "what changed"';
    steps.push(['commit', o.dirty ? commit : 'nothing to commit']);
    steps.push(['push', `git push ${o.remote} ${o.branch} — this is the web deploy`]);
    if (o.waitEdge) steps.push(['edge', `wait until ${o.site} serves this build`]);
  }
  if (!o.webOnly) {
    steps.push(['freenet', 'npm run release:freenet -- --no-test']);
    steps.push(['record', 'commit and push the release record']);
  }
  return steps;
}

/**
 * The first reason not to start, with what to do about it — or null.
 *
 * Pure, and ordered cheapest-to-explain first, because this is the whole of
 * the safety of the thing: past it, a push is going to happen.
 */
export function firstRefusal(state, o) {
  if (o.webOnly && o.freenetOnly) {
    return { reason: '--web-only and --freenet-only ask for opposite halves of the same release.' };
  }
  if (!state.branch) {
    return { reason: 'This is not a git checkout with a branch checked out.', remedy: 'A release is a push, so it needs a branch.' };
  }
  if (state.branch !== o.branch) {
    return {
      reason: `On branch ${state.branch}, and a release publishes ${o.branch}.`,
      remedy: `Switch to ${o.branch}, or pass --branch ${state.branch} if that really is the branch the site is deployed from.`,
    };
  }
  if (state.inProgress) {
    return { reason: `A ${state.inProgress} is in progress.`, remedy: 'Finish or abort it; a half-merged tree is not a version.' };
  }
  if (state.remote && (state.remote.state === 'behind' || state.remote.state === 'diverged')) {
    return {
      reason: `${state.remote.upstream} has ${state.remote.behind} commit(s) this checkout does not.`,
      remedy: 'Pull first. Releasing from here would deploy a tree that is missing them.',
    };
  }
  if (o.freenetOnly && state.dirty) {
    return {
      reason: 'The working tree has changes, and --freenet-only publishes the commit the remote has.',
      remedy: 'Commit and push them, or run the whole release.',
    };
  }
  if (state.dirty && !o.message && !o.check) {
    return {
      reason: 'The working tree has changes and there is nothing to call the commit.',
      remedy: 'Say what changed: npm run release -- -m "what changed"',
    };
  }
  if (!state.dirty && state.remote?.state === 'same' && !state.freenetBehind && !o.webOnly && !o.check) {
    return {
      reason: 'Nothing to release: the tree is clean, the commit is pushed, and Freenet is serving it.',
      remedy: 'npm run release:freenet -- --check says what is live there.',
    };
  }
  // The Freenet half's own prerequisites, asked here rather than where they are
  // used: each one is cheap, and the point of asking now is that the push has
  // not happened yet.
  if (!o.webOnly && state.freenet) {
    const { onPath, nodeAnswering, keyCopies, port } = state.freenet;
    const missing = onPath.filter(([, there]) => !there).map(([cmd]) => cmd);
    if (missing.length) {
      return {
        reason: `${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not on PATH, so the Freenet half cannot run.`,
        remedy: 'Install Freenet 1.0.2 or later (https://freenet.org/), or release the web half alone with --web-only.',
      };
    }
    if (!nodeAnswering) {
      return {
        reason: `Nothing is answering on port ${port}, so there is no node to publish through.`,
        remedy: 'Start the node and wait for it to be connected, or release the web half alone with --web-only.',
      };
    }
    if (keyCopies.length) {
      return {
        reason: `A signing key is where git can see it:\n  · ${keyCopies.join('\n  · ')}`,
        remedy: 'Move it out of the checkout. There is no revoking a Freenet address and no moving it (docs/FREENET.md §8).',
      };
    }
  }
  return null;
}

/**
 * Everything the refusals are decided from. `io` is the only thing that
 * touches the machine, which is what makes the sequence below testable.
 */
export async function inspect(io, o) {
  const branch = (await io.git('rev-parse', '--abbrev-ref', 'HEAD')).trim();
  const dirty = (await io.git('status', '--porcelain')).trim();
  const inProgress = (await io.inProgress?.()) ?? null;
  const remote = await remoteState((...args) => io.git(...args), { fetch: o.fetch });
  const freenet = o.webOnly
    ? null
    : {
        port: o.port,
        onPath: [
          ['freenet', await io.onPath('freenet')],
          ['fdev', await io.onPath('fdev')],
        ],
        nodeAnswering: await io.nodeAnswering(o.port),
        keyCopies: await io.keyCopies(),
      };
  return {
    branch,
    dirty: Boolean(dirty),
    changes: dirty ? dirty.split('\n') : [],
    inProgress,
    remote,
    freenet,
    freenetBehind: await io.freenetBehind(),
    liveBuild: buildIdOf(await io.fetchText(`${o.site}/sw.js`)),
  };
}

/** The options a bare `npm run release` runs with. */
export const DEFAULTS = {
  site: SITE,
  branch: BRANCH,
  remote: 'origin',
  port: 7509,
  key: null,
  message: null,
  test: true,
  browserTests: true,
  retry: true,
  waitEdge: true,
  webOnly: false,
  freenetOnly: false,
  check: false,
  fetch: true,
  edgeTries: 120,
  edgeEveryMs: 5_000,
};

/**
 * Do it: the whole release, stopping at the first step that fails.
 *
 * Returns `{ done, stopped, state }` rather than exiting, so that the program
 * decides what an exit code is and the tests can read what happened. `stopped`
 * is null on success and `{ step, reason, remedy }` otherwise; `done` is the
 * steps that completed, in order, which is what the tests assert on — a run
 * that stopped at the tests must have `done` without 'commit' or 'push' in it.
 */
export async function release(io, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const say = io.say ?? (() => {});
  const done = [];
  const state = await inspect(io, o);
  o.dirty = state.dirty;

  const refusal = firstRefusal(state, o);
  if (refusal) return { done, stopped: { step: 'preflight', ...refusal }, state };

  const steps = plan(o);
  if (o.check) {
    say(`On ${state.branch}, ${state.dirty ? `${state.changes.length} file(s) changed` : 'clean'}, ${describeRemote(state.remote)}.`);
    say(state.freenetBehind ? `Freenet: ${state.freenetBehind}` : 'Freenet: serving this commit.');
    say('');
    for (const [id, what] of steps) say(`  ${id.padEnd(12)} ${what}`);
    return { done, stopped: null, state, checked: true };
  }

  const stop = (step, reason, remedy) => ({ done, stopped: { step, reason, remedy }, state });

  for (const [id, what] of steps) {
    say(`\n── ${id}: ${what}`);
    switch (id) {
      case 'test': {
        if (!(await io.runLive('npm', ['test'])).ok) {
          return stop('test', 'The tests fail.', 'Nothing was committed, pushed or published. Fix them and run this again.');
        }
        break;
      }
      case 'test:browser': {
        const first = await io.runLive('npm', ['run', 'test:browser']);
        if (!first.ok) {
          if (!o.retry) return stop('test:browser', 'The browser suite failed.', 'Nothing was committed, pushed or published.');
          const firstFailed = failingSteps(first.out);
          say(`\nThe browser suite failed: ${describeFailures(firstFailed)}`);
          say('It loses about one step a run to timing that is not the app, so it gets one more go. What decides is whether the *same* step fails again.');
          const again = await io.runLive('npm', ['run', 'test:browser']);
          if (!again.ok) {
            const againFailed = failingSteps(again.out);
            const both = firstFailed.filter((name) => againFailed.includes(name));
            if (both.length || firstFailed.length === 0 || againFailed.length === 0) {
              // The same step twice is a defect. So is a failure this cannot
              // name: if the run died without printing a step, the suite did
              // not merely lose one of them, and guessing is not allowed here.
              return stop(
                'test:browser',
                both.length
                  ? `The same step failed both times, so this is a defect and not the usual flake:\n  · ${both.join('\n  · ')}`
                  : 'The browser suite failed twice without naming a step, so what went wrong is not a flaky step.',
                'Nothing was committed, pushed or published.',
              );
            }
            say(`\nIt failed again, but at a different step: ${describeFailures(againFailed)}`);
            say('No step failed in both runs, so nothing here is reproducible. Going on, with both failures in the log above.');
          }
        }
        break;
      }
      case 'build': {
        if (!(await io.runLive('npm', ['run', 'build'])).ok) {
          return stop('build', 'The build failed.', 'Nothing was committed, pushed or published.');
        }
        o.buildId = buildIdOf(await io.readFile('dist/sw.js'));
        if (!o.buildId) {
          return stop('build', 'There is no build id in dist/sw.js.', 'vite.config.js no longer writes one, so the wait for the edge cannot work. Pass --no-wait-edge to release without it.');
        }
        say(`this build: ${o.buildId}${o.buildId === state.liveBuild ? '  (the id the edge already serves: this build changes no shipped bytes)' : ''}`);
        break;
      }
      case 'commit': {
        if (!state.dirty) break;
        if (!(await io.runLive('git', ['add', '-A'])).ok) return stop('commit', 'git add failed.');
        if (!(await io.runLive('git', ['commit', '-m', o.message])).ok) return stop('commit', 'git commit failed.');
        break;
      }
      case 'push': {
        if (!(await io.runLive('git', ['push', o.remote, o.branch])).ok) {
          return stop('push', 'The push failed.', 'Nothing is published: the web deploy is the push, and the Freenet half has not been reached.');
        }
        break;
      }
      case 'edge': {
        // Proof the push became a deploy — which is also how this notices that
        // CI went red, without needing a GitHub token to ask.
        //
        // One honest exception: when the change ships no new bytes (a test or
        // a document), vite computes the same build id and the edge is already
        // serving it. Waiting would pass instantly and prove nothing, so it
        // says so instead of taking the credit.
        if (o.buildId === state.liveBuild) {
          say('Already served, because the id did not change. This step proves nothing about this push; the Actions run is where to look.');
          break;
        }
        const served = await waitForEdge(io, o, say);
        if (!served) {
          return stop(
            'edge',
            `After ${Math.round((o.edgeTries * o.edgeEveryMs) / 1000)}s ${o.site} was still not serving ${o.buildId}.`,
            'The commit is pushed. Either the Actions run failed — look there first — or Cloudflare is still propagating. Nothing was published to Freenet, deliberately: it would put a version there that the web does not have. Resume with: npm run release -- --freenet-only',
          );
        }
        break;
      }
      case 'freenet': {
        // Its own tests are skipped because this script has just run them, on
        // this exact commit, and nothing has touched the tree since.
        const args = ['scripts/freenet-release.js', '--no-test'];
        if (o.port !== DEFAULTS.port) args.push('--port', String(o.port));
        if (o.key) args.push('--key', o.key);
        if (!(await io.runLive('node', args)).ok) {
          return stop('freenet', 'The Freenet release refused or failed; it says why above.', 'The web half is live. A refused publish changes nothing on Freenet, so this is safe to run again once the reason is gone: npm run release -- --freenet-only');
        }
        break;
      }
      case 'record': {
        if (!(await io.git('status', '--porcelain', 'freenet/releases.json')).trim()) {
          say('No new record to commit.');
          break;
        }
        if (!(await io.runLive('git', ['add', 'freenet/releases.json'])).ok) return stop('record', 'git add failed.');
        const message = `freenet: release ${(await io.git('rev-parse', '--short', 'HEAD')).trim()}`;
        if (!(await io.runLive('git', ['commit', '-m', message])).ok) return stop('record', 'git commit failed.');
        if (!(await io.runLive('git', ['push', o.remote, o.branch])).ok) {
          return stop('record', 'The record is committed but not pushed.', 'Push it by hand: the release happened, and the ledger of what is live should be in the history.');
        }
        break;
      }
      default:
        return stop(id, `Unknown step: ${id}`);
    }
    done.push(id);
  }
  return { done, stopped: null, state };
}

/**
 * The steps a browser run says failed. The runner prints `✘ <name>` for each
 * (scripts/test-browser.js), and the name is what makes a retry mean anything:
 * "it failed twice" says nothing, because this suite loses about one step a
 * run to timing — what matters is whether it lost the *same* one.
 *
 * Measured on the release this came from: attempt one lost "alice's next post
 * from the new device continues her log at bob, at once" and attempt two lost
 * "the held-back build is taken by the next load" — two unrelated steps, 113
 * of 114 passing, which the old rule reported as "not the usual flake".
 */
export function failingSteps(output) {
  return [...String(output ?? '').matchAll(/^\u2718 (.+?)(?: \(\d+ ms\))?$/gm)].map((m) => m[1].trim());
}

const describeFailures = (names) => (names.length ? names.map((n) => `"${n}"`).join(', ') : 'no step it could name');

/** Poll the site's own service worker until it is this build's. */
async function waitForEdge(io, o, say) {
  const started = io.now();
  for (let attempt = 1; attempt <= o.edgeTries; attempt += 1) {
    const live = buildIdOf(await io.fetchText(`${o.site}/sw.js`));
    const seconds = Math.round((io.now() - started) / 1000);
    say(`  ${seconds}s  attempt ${attempt}  live=${live ?? 'unreadable'}`);
    if (live === o.buildId) {
      say(`The edge served this build ${seconds}s after the push.`);
      return true;
    }
    if (attempt < o.edgeTries) await io.sleep(o.edgeEveryMs);
  }
  return false;
}

const describeRemote = (remote) => {
  if (!remote) return 'tracking nothing';
  const states = {
    same: `level with ${remote.upstream}`,
    unpushed: `${remote.ahead} commit(s) ahead of ${remote.upstream}`,
    behind: `${remote.behind} commit(s) behind ${remote.upstream}`,
    diverged: `diverged from ${remote.upstream}`,
  };
  return states[remote.state] ?? pushedState(remote);
};
