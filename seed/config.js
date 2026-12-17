// The seed's configuration: `WISP_*` environment variables in, a checked object
// out (docs/SEED.md §6). Everything has a default, so `node seed.js` with no
// configuration at all runs an archive seed against the deployed app.
//
// The product is now called The Social, but these variables are still `WISP_*`
// and the data directory is still `~/.wisp-seed`: they are the interface a
// deployed seed is already configured against, and renaming them would stop
// every running seed at its next restart (docs/RENAME.md §7).
//
// The variables normally come from a file — `seed.env` beside this script, or
// `--env <file>` — read with Node's own `process.loadEnvFile`, which lets a
// real environment variable override the file. So a seed is configured by a
// file it owns, and tried differently for one run with
//
//   WISP_MODE=relay node seed.js
//
// No root, no /etc, nothing outside the operator's own directories.
//
// Bad values stop the process here rather than halfway through onboarding:
// a seed is unattended, and a typo in an author id would otherwise show up as
// a follow that silently never happens.

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isAuthorId } from '../src/core/feed.js';

const PROFILE_RE = /^[A-Za-z0-9_-]{1,32}$/; // the app's own (src/bootstrap.js)
const IMAGE_MODES = ['always', 'unmetered', 'never'];
const MODES = ['archive', 'relay'];

const DEFAULT_BIO =
  'An always-on peer. It keeps a copy of what it hears and passes it on, so that ' +
  'someone opening The Social when nobody else is around still finds the network. It never posts.';

/** `seed.env` beside this script: the configuration of a seed that has one. */
const DEFAULT_ENV_FILE = fileURLToPath(new URL('seed.env', import.meta.url));

export const USAGE = `wisp-seed — an always-on peer of The Social (see seed/README.md)

  node seed.js [--env <file>]

  -e, --env <file>  configuration to read, as KEY=value lines (default:
                    seed.env beside this script, if it is there). A variable
                    already set in the environment overrides the file.
  -h, --help        this.

Configuration is the WISP_* variables listed in seed.env.example.`;

export class ConfigError extends Error {}

const fail = (message) => {
  throw new ConfigError(message);
};

/**
 * Read the command line and, if there is one, the environment file.
 * @returns {{ help: boolean, envFile: string|null }} the file read, if any
 */
export function loadEnv(argv = process.argv.slice(2)) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { env: { type: 'string', short: 'e' }, help: { type: 'boolean', short: 'h' } },
      allowPositionals: false,
    }));
  } catch (error) {
    fail(`${error.message}\n\n${USAGE}`);
  }
  if (values.help) return { help: true, envFile: null };
  // Named explicitly: a missing file is a mistake worth stopping for. Found by
  // default: there simply isn't one, and the environment is the configuration.
  const file = values.env ? resolve(values.env) : DEFAULT_ENV_FILE;
  if (!existsSync(file)) {
    if (values.env) fail(`no environment file at ${file}`);
    return { help: false, envFile: null };
  }
  process.loadEnvFile(file);
  return { help: false, envFile: file };
}

function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  if (['1', 'true', 'yes', 'on'].includes(value.toLowerCase())) return true;
  if (['0', 'false', 'no', 'off'].includes(value.toLowerCase())) return false;
  return fail(`not a yes/no value: ${value}`);
}

function number(value, fallback, { min = 0, max = Infinity, name }) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) return fail(`${name} must be a number in [${min}, ${max}]: ${value}`);
  return n;
}

function oneOf(value, allowed, fallback, name) {
  if (value === undefined || value === '') return fallback;
  return allowed.includes(value) ? value : fail(`${name} must be one of ${allowed.join(', ')}: ${value}`);
}

/** @returns {object} the checked configuration. Throws ConfigError on a bad value. */
export function config(env = process.env) {
  const mode = oneOf(env.WISP_MODE, MODES, 'archive', 'WISP_MODE');
  const url = env.WISP_URL || 'https://thesocial.website/';
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) fail(`WISP_URL must be http(s): ${url}`);
  } catch {
    fail(`WISP_URL is not a URL: ${url}`);
  }

  const profile = env.WISP_PROFILE || 'seed';
  if (!PROFILE_RE.test(profile)) fail(`WISP_PROFILE must be 1-32 of A-Z a-z 0-9 _ -: ${profile}`);

  const follow = (env.WISP_FOLLOW ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  for (const id of follow) if (!isAuthorId(id)) fail(`WISP_FOLLOW holds something that is not an author id: ${id}`);

  const trackers = (env.WISP_TRACKERS ?? '').trim(); // development and the smoke test only

  return {
    url,
    profile,
    trackers,
    name: (env.WISP_NAME || 'The Social — Seed').trim().slice(0, 64),
    bio: (env.WISP_BIO ?? DEFAULT_BIO).trim(),
    // `~/.wisp-seed`, and the `WISP_*` names above, keep the old product's name
    // deliberately (docs/RENAME.md §7): they are this seed's contract with its
    // operator. Change the default data directory and a restarted seed finds an
    // empty one, generates a *new identity*, and everybody who followed the old
    // one is following a key that no longer posts.
    dataDir: resolve(env.WISP_DATA_DIR || resolve(homedir(), '.wisp-seed')),
    mode,
    // Archive keeps and serves the images of the people it follows; relay holds
    // text only (docs/SEED.md §4). Overridable either way.
    images: oneOf(env.WISP_IMAGES, IMAGE_MODES, mode === 'archive' ? 'always' : 'never', 'WISP_IMAGES'),
    follow,
    autofollow: bool(env.WISP_AUTOFOLLOW, mode === 'archive'),
    // Past the app's room budget a follow buys no room, only a bigger clock.
    followMax: number(env.WISP_FOLLOW_MAX, 24, { min: 0, max: 1000, name: 'WISP_FOLLOW_MAX' }),
    reloadHours: number(env.WISP_RELOAD_HOURS, 24, { min: 0, max: 24 * 30, name: 'WISP_RELOAD_HOURS' }),
    restartHours: number(env.WISP_RESTART_HOURS, 168, { min: 0, max: 24 * 365, name: 'WISP_RESTART_HOURS' }),
    intervalSeconds: number(env.WISP_INTERVAL_SECONDS, 60, { min: 5, max: 3600, name: 'WISP_INTERVAL_SECONDS' }),
    chrome: env.WISP_CHROME || null,
    noSandbox: bool(env.WISP_NO_SANDBOX, false),
  };
}

/** The page to open: query parameters first, then the route (a hash). */
export function pageUrl(cfg) {
  const url = new URL(cfg.url);
  url.searchParams.set('profile', cfg.profile);
  url.searchParams.set('lang', 'en'); // only so that logs and any error text are readable
  if (cfg.trackers) url.searchParams.set('trackers', cfg.trackers);
  url.hash = '#/home'; // where the onboarding form lives, and the only route that has it
  return url.href;
}
