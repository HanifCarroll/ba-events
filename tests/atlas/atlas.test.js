import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, relative, resolve, sep } from 'node:path';
import { expect, test, vi } from 'vitest';
import { captureStates, requestedStates } from './plan.mjs';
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

function expectPairedImages(state) {
  expect(state.viewport, state.id).toBe('desktop');
  expect(state.image, state.id).toBe(`shots/desktop/${state.id}.png`);
  expect(state.phone?.image, `${state.id} needs a phone image`).toBe(`shots/phone/${state.id}.png`);
}

const pageExclusions = {
  '/register': 'Redirects to /login; it renders no independent screen.',
  '/en/free-events-this-week': 'Uses the same agenda and controls as the English Weekend agenda; home-gratis covers the free selection.',
  '/en/things-to-do-today': 'Uses the same agenda and controls as agenda-english-page and agenda-today-page.',
  '/en/today': 'Redirects permanently to /en/things-to-do-today; it renders no independent screen.',
  '/en/this-week': 'Uses the same agenda and controls as agenda-english-page.',
  '/en/neighborhoods': 'Uses the same neighborhood directory template, mini-map, and controls as agenda-neighborhoods (/agenda/barrios).',
  '/en/palermo': 'Uses the same English neighborhood agenda template and controls as agenda-english-neighborhood-page (/en/san-telmo).',
  '/en/recoleta': 'Uses the same English neighborhood agenda template and controls as agenda-english-neighborhood-page (/en/san-telmo).',
};

function uncoveredPages(pagesDir, states, exclusions = {}) {
  const routes = readdirSync(pagesDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === '+page.svelte')
    .map((entry) => {
      const parts = relative(pagesDir, entry.parentPath).split(sep)
        .filter((part) => part && !/^\([^)]+\)$/.test(part));
      return { route: `/${parts.join('/')}`, parts, parameters: parts.filter((part) => part.startsWith('[')).length };
    })
    // An exact page, e.g. /agenda/barrios, must win over a matching template.
    .sort((a, b) => a.parameters - b.parameters);
  const covered = new Set();
  for (const { route } of states) {
    for (const displayPath of route.split(', ')) {
      const parts = displayPath.replace(/ \(\w+\)$/, '').split('?')[0].split('/').filter(Boolean);
      const match = routes.find((page) => page.parts.length === parts.length &&
        page.parts.every((part, index) => part === parts[index] || /^\[[^\]]+\]$/.test(part)));
      if (match) covered.add(match.route);
    }
  }
  for (const [route, reason] of Object.entries(exclusions)) {
    expect(routes.some((page) => page.route === route), `Stale Atlas route exclusion: ${route}`).toBe(true);
    expect(reason.trim(), `Missing Atlas route exclusion reason: ${route}`).not.toBe('');
    covered.add(route);
  }
  return routes.map(({ route }) => route).filter((route) => !covered.has(route)).sort();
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
    expectPairedImages(state);
    expect(Array.isArray(state.sources), state.id).toBe(true);
    expect(state.sources.length, state.id).toBeGreaterThan(0);
    expect(state.sources.length, state.id).toBeLessThanOrEqual(100);
    for (const path of state.sources) {
      expect(repoPath(path), `${state.id}: ${path}`).toBe(true);
      expect(existsSync(resolve(root, path)), `${state.id}: missing source ${path}`).toBe(true);
    }
  }
});

test('a laptop state without a phone image fails the viewport check', () => {
  const { phone: _phone, ...laptopOnly } = manifest.states.find(({ id }) => id === 'home');
  expect(() => expectPairedImages(laptopOnly)).toThrow('home needs a phone image');
});

test('each user-facing page route has an Atlas state or an explicit reason for exclusion', () => {
  expect(uncoveredPages(resolve(root, 'src/routes'), manifest.states, pageExclusions)).toEqual([]);
});

test('a new SvelteKit page without a map entry or exclusion is reported', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ba-events-atlas-routes-'));
  try {
    for (const page of ['(app)/new-page', 'agenda/[slug]', 'agenda/barrios']) {
      mkdirSync(join(dir, page), { recursive: true });
      writeFileSync(join(dir, page, '+page.svelte'), '<h1>Fixture</h1>');
    }
    expect(uncoveredPages(dir, [{ route: '/agenda/barrios' }])).toEqual(['/agenda/[slug]', '/new-page']);
    expect(uncoveredPages(dir, [{ route: '/agenda/barrios' }, { route: '/agenda/hoy' }])).toEqual(['/new-page']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Atlas flows have valid shapes, unique IDs, and continuous steps with valid references', () => {
  const states = checkIds(manifest.states);
  const areas = checkIds(manifest.areas);
  checkIds(manifest.flows);
  for (const flow of manifest.flows) {
    const { id, area, steps, branches } = flow;
    expect(Object.keys(flow).sort(), id).toEqual(['area', 'branches', 'goal', 'id', 'name', 'steps']);
    expect(Array.isArray(steps), `${id}: steps`).toBe(true);
    expect(Array.isArray(branches), `${id}: branches`).toBe(true);
    expect(areas.has(area), id).toBe(true);
    expect(steps.length, id).toBeGreaterThan(0);
    for (const [index, step] of steps.entries()) {
      expect(Object.keys(step).sort(), `${id}: steps[${index}]`).toEqual(['action', 'from', 'to']);
      if (index > 0) expect(step.from, id).toBe(steps[index - 1].to);
    }
    for (const [index, branch] of branches.entries()) {
      expect(Object.keys(branch).sort(), `${id}: branches[${index}]`).toEqual(['action', 'from', 'kind', 'to']);
      expect(['alt', 'error', 'empty'], id).toContain(branch.kind);
    }
    for (const { from, to, action } of [...steps, ...branches]) {
      expect(states.has(from), `${id}: ${from}`).toBe(true);
      expect(states.has(to), `${id}: ${to}`).toBe(true);
      expect(action.trim(), id).not.toBe('');
    }
  }
});

test('manifest states and callable capture steps match in both directions without duplicates', () => {
  const entries = scenarios.flatMap(({ steps }) => Object.entries(steps));
  expect(entries.map(([id]) => id).sort()).toEqual(manifest.states.map(({ id }) => id).sort());
  for (const [id, step] of entries) expect(typeof step, id).toBe('function');
});

test('saved-upcoming requires the featured card inside the saved list', async () => {
  const step = scenarios.find(({ steps }) => Object.hasOwn(steps, 'saved-upcoming')).steps['saved-upcoming'];
  const menu = { getByRole: () => ({ click: vi.fn() }) };
  const card = { waitFor: vi.fn() };
  const savedList = { getByRole: vi.fn(() => card) };
  // A matching title outside the list is already visible on the previous event page.
  const outsideTitle = { filter: () => ({ first: () => outsideTitle }) };
  const p = {
    getByRole: () => menu,
    getByText: () => outsideTitle,
    locator: vi.fn(() => savedList),
    waitForURL: vi.fn(),
    waitForFunction: vi.fn(),
  };

  expect(await step({ p, mobile: true })).toBe(card);
  expect(p.waitForURL).toHaveBeenCalledBefore(p.locator);
  expect(p.locator).toHaveBeenCalledWith('.animate-fade-in-up > section');
  expect(savedList.getByRole).toHaveBeenCalledWith('heading', { name: 'Jam de la Esquina', exact: true });
  const [isSavedPage] = p.waitForURL.mock.calls[0];
  expect(isSavedPage(new URL('https://example.test/events/fixture'))).toBe(false);
  expect(isSavedPage(new URL('https://example.test/saved'))).toBe(true);
  expect(card.waitFor).toHaveBeenCalledWith({ state: 'visible' });
  expect(card.waitFor).toHaveBeenCalledBefore(p.waitForFunction);
  expect(p.waitForFunction).toHaveBeenCalledWith(expect.any(Function), '.animate-fade-in-up');

  card.waitFor.mockRejectedValueOnce(new Error('No visible card inside the saved list'));
  await expect(step({ p, mobile: true })).rejects.toThrow('No visible card inside the saved list');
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
