// The release, as an order — and nothing else.
//
// Three steps, which is the whole design:
//
//   1. test      `npm test`, then `npm run test:browser`
//   2. push      commit the working tree and push it — the push *is* the
//                Cloudflare deploy (.github/workflows/cloudflare.yml)
//   3. freenet   publish the same commit to Freenet
//
// A failing test stops it, and nothing is committed, pushed or published. That
// is the only thing the order is for: once a push has happened the web half is
// live and the Freenet half is not, and that state — one network as two — is
// the one this repository has a section about (docs/FREENET.md §12).
//
// What it deliberately does *not* do:
//
//   - It does not wait for GitHub Actions or for Cloudflare's edge. The push
//     is the deploy; watching it finish is not part of releasing, and the run
//     that watched spent two minutes of every release doing it.
//   - It does not retry a failed test. A step that fails stops the release and
//     is named. The suite loses a step to timing now and then; re-running the
//     command is a person's decision, not this program's.
//   - It does not make a commit of its own. `freenet/releases.json` is written
//     by the Freenet publish and goes in with the next commit, because a second
//     commit pushed at the end of a release is a second Cloudflare deploy of
//     bytes that did not change — which is what it used to do.
//
// Every effect is injected as `io` so that the order, the refusals and the
// timings are tested with no git, no node, no browser and no push
// (test/release.test.js). The program around it is scripts/release.js.

import { RECORDS } from './freenet-release.js';

/** The steps, in the one order the two deployments allow. */
export const PLAN = [
  ['test', 'npm test, then npm run test:browser'],
  ['push', 'commit the working tree and push it — this is the Cloudflare deploy'],
  ['freenet', 'publish the same commit to Freenet'],
];

/**
 * The steps a test run says failed, by name.
 *
 * The two runners do not agree on the mark or on the duration beside it:
 * node's prints `✖ name (21.463875ms)` (U+2716) and the browser one prints
 * `✘ name (335 ms)` (U+2718). Reading only one of them is how a release came
 * to say "failed without naming a step" about a failure printed, by name, four
 * lines above — so both are read, and both shapes of duration.
 *
 * Node's runner also repeats every failure under a `✖ failing tests:` heading,
 * which is neither a test nor a name worth printing twice.
 */
export const failingSteps = (output) => [
  ...new Set(
    [...String(output ?? '').matchAll(/^[\u2718\u2716] (.+?)(?: \(\d+(?:\.\d+)? ?ms\))?$/gm)]
      .map((m) => m[1].trim())
      .filter((name) => name !== 'failing tests:'),
  ),
];

/** A duration a person reads at a glance: seconds under a minute, else m s. */
export const took = (ms) => {
  const whole = Math.round(ms / 1000);
  return whole < 60 ? `${whole}s` : `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, '0')}s`;
};

/** What the checkout is, before anything is run. */
export async function inspect(io) {
  // Not trimmed as a whole: in porcelain output the first two columns are the
  // status and the path starts at the third, so trimming the text eats the
  // column and the path loses a letter. Each line is kept as git wrote it.
  const lines = (await io.git('status', '--porcelain')).split('\n').filter((line) => line.trim());
  const dirty = lines.join('\n');
  // No upstream is not an error here: it means nothing has been pushed yet,
  // which `git push` itself will refuse in its own words if it has to.
  const unpushed = Number((await io.git('rev-list', '--count', '@{upstream}..HEAD').catch(() => '0')).trim()) || 0;
  const paths = lines.map((line) => line.slice(3).trim());
  return {
    dirty,
    paths,
    changes: paths.length,
    // The Freenet publish writes the record and leaves it: it is the one file
    // in a clean checkout that this program put there itself.
    onlyTheRecord: paths.length === 1 && paths[0] === RECORDS,
    unpushed,
    nodeUp: await io.nodeAnswering(),
  };
}

/**
 * Why this release cannot start. Each of these is a half-release prevented:
 * refused now, nothing has happened; found out later, the web half is live and
 * the Freenet half is not.
 */
export function firstRefusal(state, { message }) {
  if (!state.dirty && state.unpushed === 0) {
    return { reason: 'Nothing to release: the tree is clean and everything is pushed.' };
  }
  // Said plainly, because otherwise a release run straight after a release is
  // refused for "1 file(s) changed" and the file is one nobody touched.
  if (state.onlyTheRecord && state.unpushed === 0 && !message) {
    return {
      reason: `Nothing to release: the only change is ${RECORDS}, which the last publish wrote.`,
      remedy: 'It goes in with your next commit — there is nothing to do about it now.',
    };
  }
  if (state.dirty && !message) {
    return { reason: `${state.changes} file(s) changed and no message.`, remedy: 'Pass -m "what changed".' };
  }
  if (!state.nodeUp) {
    return {
      reason: 'The Freenet node is not answering.',
      remedy: 'Start it, or publish the web half alone with git push. Refusing now rather than after the push.',
    };
  }
  return null;
}

/**
 * Do it. Returns `{ done, timings, stopped }` rather than exiting: the program
 * decides what an exit code is, and the tests read what happened.
 */
export async function release(io, { message } = {}) {
  const done = [];
  const timings = [];
  const say = io.say ?? (() => {});
  const state = await inspect(io);

  const refusal = firstRefusal(state, { message });
  if (refusal) return { done, timings, stopped: { step: 'before anything', ...refusal }, state };

  let startedAt = io.now();
  const stop = (step, reason, remedy) => {
    timings.push({ step, ms: io.now() - startedAt });
    return { done, timings, stopped: { step, reason, remedy }, state };
  };

  for (const [n, [id, what]] of PLAN.entries()) {
    startedAt = io.now();
    say(`\n── ${n + 1}/${PLAN.length}  ${id}: ${what}`);
    switch (id) {
      case 'test': {
        for (const args of [['test'], ['run', 'test:browser']]) {
          const run = await io.runLive('npm', args);
          if (run.ok) continue;
          const failed = failingSteps(run.out);
          return stop(
            'test',
            failed.length
              ? `npm ${args.join(' ')} failed:\n  · ${failed.join('\n  · ')}`
              : `npm ${args.join(' ')} failed without naming a step.`,
            'Nothing was committed, pushed or published.',
          );
        }
        break;
      }
      case 'push': {
        if (state.dirty) {
          if (!(await io.runLive('git', ['add', '-A'])).ok) return stop('push', 'git add failed.');
          if (!(await io.runLive('git', ['commit', '-m', message])).ok) return stop('push', 'git commit failed.');
        }
        if (!(await io.runLive('git', ['push'])).ok) {
          return stop('push', 'The push failed.', 'Nothing is published: the web deploy is the push, and Freenet has not been touched.');
        }
        say('pushed: Cloudflare builds and deploys this commit from here (.github/workflows/cloudflare.yml).');
        break;
      }
      case 'freenet': {
        if (!(await io.runLive('npm', ['run', 'release:freenet', '--', '--no-test'])).ok) {
          return stop(
            'freenet',
            'The Freenet publish failed.',
            'The web half is live and this half is not. Fix it and run `npm run release:freenet` — the commit is already pushed.',
          );
        }
        break;
      }
      default:
        return stop(id, `Unknown step: ${id}`);
    }
    done.push(id);
    const ms = io.now() - startedAt;
    timings.push({ step: id, ms });
    say(`   ${id} took ${took(ms)}`);
  }
  return { done, timings, stopped: null, state };
}
