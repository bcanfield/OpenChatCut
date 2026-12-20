import assert from 'node:assert/strict';
import { formatDuration, formatEdited, matchesQuery } from './format.ts';
import { parseRoute, projectHref } from './route.ts';

assert.equal(formatDuration(17.5), '17.5 s');
assert.equal(formatDuration(17.59), '17.5 s', 'rounds down, like the design');
assert.equal(formatDuration(6), '6 s');
assert.equal(formatDuration(64.9), '1:04');
assert.equal(formatDuration(null), '');

const now = new Date(2026, 11, 19, 15, 0).getTime();
assert.equal(formatEdited(now - 20_000, now), 'just now');
assert.equal(formatEdited(now - 12 * 60_000, now), '12 min ago');
assert.equal(formatEdited(now - 3 * 3_600_000, now), '3 h ago');
assert.equal(formatEdited(new Date(2026, 11, 18, 23).getTime(), now), 'yesterday');
assert.equal(formatEdited(new Date(2026, 11, 16, 9).getTime(), now), 'Dec 16');
assert.equal(formatEdited(new Date(2025, 0, 2).getTime(), now), 'Jan 2, 2025');

assert.ok(matchesQuery({ name: 'Moonbase' }, ' moon '));
assert.ok(matchesQuery({ name: 'x', description: 'Elon plan' }, 'elon'));
assert.ok(!matchesQuery({ name: 'x' }, 'y'));
assert.ok(matchesQuery({ name: 'x' }, ''));

assert.deepEqual(parseRoute(''), { name: 'projects' });
assert.deepEqual(parseRoute('#/'), { name: 'projects' });
assert.deepEqual(parseRoute(projectHref('5f5e-a')), { name: 'project', id: '5f5e-a' });

console.log('format.verify: durations, edit times, search and routes passed');
