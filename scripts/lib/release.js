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
  // Not when the Freenet half was asked for by name: publishing the same
  // commit again with different bytes is what a rollback is (FREENET.md §7.4),
  // and "nothing to release" would refuse exactly the person who knows better.
  if (!state.dirty && state.remote?.state === 'same' && !state.freenetBehind && !o.webOnly && !o.check && !o.freenetOnly) {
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
  root: null,
  freenetBuild: true,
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

/** A duration a person reads at a glance: seconds under a minute, else m s. */
export const took = (ms) => {
  const whole = Math.round(ms / 1000);
  return whole < 60 ? `${whole}s` : `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, '0')}s`;
};

/**
 * Do it: the whole release, stopping at the first step that fails.
 *
 * Returns `{ done, timings, stopped, state }` rather than exiting, so that the program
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
  if (refusal) return { done, timings: [], stopped: { step: 'preflight', ...refusal }, state };

  const steps = plan(o);
  if (o.check) {
    say(`On ${state.branch}, ${state.dirty ? `${state.changes.length} file(s) changed` : 'clean'}, ${describeRemote(state.remote)}.`);
    say(state.freenetBehind ? `Freenet: ${state.freenetBehind}` : 'Freenet: serving this commit.');
    say('');
    for (const [id, what] of steps) say(`  ${id.padEnd(12)} ${what}`);
    return { done, timings: [], stopped: null, state, checked: true };
  }

  // How long each step took, in the order they ran. A release that somebody
  // calls slow is otherwise a log with no clock in it: every step prints what
  // it did and none of them print what it cost.
  const timings = [];
  const now = () => io.now();
  let startedAt = now();
  const stop = (step, reason, remedy) => {
    timings.push({ step, ms: now() - startedAt });
    return { done, timings, stopped: { step, reason, remedy }, state };
  };

  for (const [id, what] of steps) {
    say(`\n── ${id}: ${what}`);
    startedAt = now();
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
        o.liveBefore = state.liveBuild;
        say(`this build here: ${o.buildId} (the runner builds its own; what is watched for is a change from ${state.liveBuild ?? 'none'})`);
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
        // Did the push become a deploy? Nothing goes to Freenet until it did:
        // publishing a version the web does not have is the one thing the
        // order of these steps exists to prevent.
        //
        // What this must NOT do is compare the build id of the `npm run build`
        // above with the one the edge serves. That was the first version of
        // this step and it could never pass: the deploy is built by the
        // workflow on its own runner, and the build is not byte-reproducible
        // across machines — measured, 179f9ac3209f here against d208fab36d2f
        // from CI for the same commit, with a different `index-*.js` hash. It
        // sat waiting for an id that was never coming while the site was
        // already live and correct.
        //
        // So the question is put to the authority on it: the workflow run for
        // this exact commit. The repository is public, so this needs no token
        // (the one credential this release must never carry is a token, and
        // the key — FREENET.md §8.1).
        const sha = (await io.git('rev-parse', 'HEAD')).trim();
        const repo = githubRepo(state.remote?.url);
        const run = repo ? await waitForRun(io, o, repo, sha, say) : 'unknown';
        if (run === 'failed') {
          return stop(
            'edge',
            `The deploy workflow for ${sha.slice(0, 7)} did not succeed.`,
            'The commit is pushed but the site was not deployed from it. Fix what the Actions run says, push, and then: npm run release -- --freenet-only',
          );
        }
        if (run === 'ok') {
          // The edge is watched too, but only to say what it is doing: a
          // change that ships no new bytes keeps its id, so a wait here can
          // time out on a perfectly good deploy, and failing on that would be
          // the same mistake in a new place.
          const moved = await waitForEdge(io, o, say);
          say(moved ? 'The edge is serving a new build.' : `The edge still serves ${state.liveBuild ?? 'an unreadable build'}; the workflow succeeded, so either it ships no new bytes or Cloudflare is still propagating.`);
          break;
        }
        say('Could not ask GitHub about the deploy, so watching the edge instead.');
        if (!(await waitForEdge(io, o, say))) {
          return stop(
            'edge',
            `After ${Math.round((o.edgeTries * o.edgeEveryMs) / 1000)}s ${o.site} was still serving ${state.liveBuild ?? 'an unreadable build'}.`,
            'The commit is pushed. Nothing was published to Freenet, deliberately: it would put a version there that the web does not have. Check the Actions run, then: npm run release -- --freenet-only',
          );
        }
        break;
      }
      case 'freenet': {
        // Its own tests are skipped because this script has just run them, on
        // this exact commit, and nothing has touched the tree since.
        const args = [io.freenetRelease ?? 'scripts/freenet-release.js', '--no-test'];
        if (o.port !== DEFAULTS.port) args.push('--port', String(o.port));
        if (o.key) args.push('--key', o.key);
        // The other program keeps its own idea of which checkout it is
        // releasing, so a test release has to tell it the same one.
        if (o.root) args.push('--root', o.root);
        if (!o.freenetBuild) args.push('--no-build');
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
    const ms = now() - startedAt;
    timings.push({ step: id, ms });
    say(`   took ${took(ms)}`);
  }
  return { done, timings, stopped: null, state };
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

/**
 * Watch the site's own service worker until the build it names is not the one
 * that was there before the push.
 *
 * A change, not a particular id: what this build id will be on the runner is
 * not knowable from here (see the step above).
 */
async function waitForEdge(io, o, say) {
  const before = o.liveBefore;
  const started = io.now();
  for (let attempt = 1; attempt <= o.edgeTries; attempt += 1) {
    const live = buildIdOf(await io.fetchText(`${o.site}/sw.js`));
    const seconds = Math.round((io.now() - started) / 1000);
    say(`  ${seconds}s  attempt ${attempt}  live=${live ?? 'unreadable'}`);
    if (live && live !== before) {
      say(`The edge changed build ${seconds}s after the push: ${before ?? 'none'} → ${live}.`);
      return true;
    }
    if (attempt < o.edgeTries) await io.sleep(o.edgeEveryMs);
  }
  return false;
}

/** `owner/name` for a GitHub remote, in either URL shape; null for anywhere else. */
export function githubRepo(remoteUrl) {
  const found = String(remoteUrl ?? '').match(/github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/);
  return found ? `${found[1]}/${found[2]}` : null;
}

/**
 * Wait for the workflow run of this commit to finish: 'ok', 'failed', or
 * 'unknown' when GitHub cannot be asked at all.
 *
 * 'unknown' is not 'failed' on purpose — an unreachable API is not a broken
 * deploy, and the caller falls back to watching the edge.
 */
export async function waitForRun(io, o, repo, sha, say = () => {}) {
  if (!io.fetchJson) return 'unknown';
  let asked = false;
  for (let attempt = 1; attempt <= o.edgeTries; attempt += 1) {
    const answer = await io.fetchJson(`https://api.github.com/repos/${repo}/actions/runs?per_page=20`);
    const runs = Array.isArray(answer?.workflow_runs) ? answer.workflow_runs : null;
    if (runs) {
      asked = true;
      const mine = runs.find((r) => r.head_sha === sha);
      if (mine?.status === 'completed') {
        say(`The ${mine.name ?? 'deploy'} run for ${sha.slice(0, 7)}: ${mine.conclusion}. ${mine.html_url ?? ''}`);
        return mine.conclusion === 'success' ? 'ok' : 'failed';
      }
      say(`  waiting for the deploy run of ${sha.slice(0, 7)}: ${mine?.status ?? 'not started yet'}`);
    } else if (!asked) {
      return 'unknown'; // not reachable at all, rather than merely not finished
    }
    if (attempt < o.edgeTries) await io.sleep(o.edgeEveryMs);
  }
  return 'unknown';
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
