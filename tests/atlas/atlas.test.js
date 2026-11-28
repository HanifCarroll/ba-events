import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { captureStates, imagesOf, requestedStates } from './plan.mjs';
import { scenarios } from './screens.mjs';

const manifest = JSON.parse(readFileSync(new URL('../../atlas/atlas.json', import.meta.url), 'utf8'));
const root = fileURLToPath(new URL('../../', import.meta.url));
const kebab = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function checkIds(entries) {
  const ids = new Set();
  for (const { id } of entries) {
    expect(id).toMatch(kebab);
    expect(id.length).toBeLessThanOrEqual(80);
    expect(ids.has(id), `Duplicate ID: ${id}`).toBe(false);
    ids.add(id);
  }
  return ids;
}

function noCapture(value) {
  if (!value || typeof value !== 'object') return true;
  return !Object.hasOwn(value, 'capture') && Object.values(value).every(noCapture);
}

function repoPath(path) {
  return typeof path === 'string' && path.length <= 1024 && !path.includes('\\') &&
    path.split('/').every((segment) => segment && !['.', '..'].includes(segment));
}

test('Atlas states have valid image paths and existing source paths', () => {
  expect(manifest.version).toBe(1);
  expect(manifest.app.id).toBe('ba-events');
  expect(manifest.app.name).toBe('BA Eventos');
  expect(noCapture(manifest)).toBe(true);
  const areas = checkIds(manifest.areas);
  checkIds(manifest.states);
  for (const state of manifest.states) {
    expect(areas.has(state.area), state.id).toBe(true);
    expect(['desktop', 'phone']).toContain(state.viewport);
    if (Object.hasOwn(state, 'phone')) {
      expect(state.viewport).toBe('desktop');
      expect(state.phone?.image).toBe(`shots/phone/${state.id}.png`);
    }
    for (const [viewport, image] of imagesOf(state)) {
      expect(image).toBe(`shots/${viewport}/${state.id}.png`);
    }
    expect(Array.isArray(state.sources), state.id).toBe(true);
    expect(state.sources.length, state.id).toBeGreaterThan(0);
    expect(state.sources.length, state.id).toBeLessThanOrEqual(100);
    for (const path of state.sources) {
      expect(repoPath(path), `${state.id}: ${path}`).toBe(true);
      expect(existsSync(resolve(root, path)), `${state.id}: missing source ${path}`).toBe(true);
    }
  }
});

test('Atlas flows have unique IDs and continuous steps with valid state and area references', () => {
  const states = checkIds(manifest.states);
  const areas = checkIds(manifest.areas);
  checkIds(manifest.flows);
  for (const { id, area, steps, branches = [] } of manifest.flows) {
    expect(areas.has(area), id).toBe(true);
    expect(steps.length, id).toBeGreaterThan(0);
    for (const { from, to, action } of [...steps, ...branches]) {
      expect(states.has(from), `${id}: ${from}`).toBe(true);
      expect(states.has(to), `${id}: ${to}`).toBe(true);
      expect(action.trim(), id).not.toBe('');
    }
    for (let i = 1; i < steps.length; i++) expect(steps[i].from, id).toBe(steps[i - 1].to);
    for (const { kind } of branches) expect(['alt', 'error', 'empty']).toContain(kind);
  }
});

test('manifest states and callable capture steps match in both directions without duplicates', () => {
  const entries = scenarios.flatMap(({ steps }) => Object.entries(steps));
  expect(entries.map(([id]) => id).sort()).toEqual(manifest.states.map(({ id }) => id).sort());
  for (const [id, step] of entries) expect(typeof step, id).toBe('function');
});

test('the capture plan selects only requested states and reports unknown IDs', () => {
  const { states, unknown } = requestedStates(manifest, 'home,not-mapped,home,chat-new');
  expect(states.map(({ id }) => id)).toEqual(['home', 'chat-new']);
  expect(unknown).toEqual([{ id: 'not-mapped', reason: 'unknown state' }]);
  expect(requestedStates(manifest).states).toEqual(manifest.states);
});

test('the entry point reports an unknown-only selection without a build or browser', () => {
  const out = mkdtempSync(join(tmpdir(), 'ba-events-atlas-test-'));
  try {
    const run = spawnSync('bash', ['atlas/capture.sh', '--out', out, '--only', 'not-mapped'], {
      cwd: root,
      env: { ...process.env, ATLAS_ENV_DIR: out },
      encoding: 'utf8',
      timeout: 5000,
    });
    expect(run.status, run.stderr).toBe(2);
    expect(run.stdout).toBe('');
    expect(JSON.parse(readFileSync(join(out, 'result.json'), 'utf8'))).toEqual({
      commit: expect.stringMatching(/^[a-f0-9]{40}$/),
      captured: [],
      failed: [{ id: 'not-mapped', reason: 'unknown state' }],
    });
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('a failed viewport is retried once independently without redoing successful images', async () => {
  const { states } = requestedStates(manifest, 'home,home-glossary');
  const calls = [];
  const failures = await captureStates(states, scenarios, async (_scenario, viewport, wanted) => {
    calls.push([viewport, [...wanted.keys()]]);
    if (viewport === 'desktop' && wanted.size === 2) return new Map([['home', 'initial failure']]);
    if (viewport === 'phone') return new Map([['home-glossary', 'test timeout']]);
    return new Map();
  });
  expect(calls).toEqual([
    ['desktop', ['home', 'home-glossary']], ['desktop', ['home']],
    ['phone', ['home', 'home-glossary']], ['phone', ['home-glossary']],
  ]);
  expect([...failures]).toEqual([['home-glossary', 'phone: test timeout']]);
});
