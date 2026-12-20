import assert from 'node:assert/strict';
import { ApiError } from './api.ts';
import { stateAfterError, type FetchState } from './useFetch.ts';

const ready: FetchState<string> = { status: 'ready', data: 'doc', loadedAt: 1 };

// A failed reload keeps what is on screen (a blip, the server restarting)…
assert.equal(stateAfterError(ready, new Error('Failed to fetch')), ready);
assert.equal(stateAfterError(ready, new ApiError(500, 'mobile api failed')), ready);
// …unless the thing is gone, as when the project was deleted elsewhere.
assert.deepEqual(stateAfterError(ready, new ApiError(404, 'project not found')), { status: 'error', message: 'project not found' });
// With nothing on screen yet, any failure is shown.
assert.deepEqual(stateAfterError({ status: 'loading' }, new Error('Failed to fetch')), { status: 'error', message: 'Failed to fetch' });
assert.deepEqual(stateAfterError({ status: 'loading' }, 'odd'), { status: 'error', message: 'odd' });

console.log('useFetch.test: failed loads keep data unless gone passed');
