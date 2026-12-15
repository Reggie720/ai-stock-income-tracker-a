import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {canonical} from './engine-store.js';
import {createLearningStore} from './learning-store.js';
import {emptyLab} from './learning-lab.js';

test('integrity recovery preserves the complete learning memory and advances version', async () => {
  const secret = 'test-only-learning-integrity-secret-0123456789';
  const original = {
    ...emptyLab(),
    reports: [{ day: '2026-12-15', symbols: ['ETN'], aiStatus: 'unavailable', evidence: [{ id: 'kept-evidence' }] }],
    observations: [{ id: 'kept-observation', symbol: 'O', status: 'pending' }],
    stockMemory: { O: { scored: 3, up: 2, sumChange: 1.25 } }
  };
  const version = 41;
  let saved = { ...original, integrity: '0'.repeat(64) };
  const request = async (url, options = {}) => {
    if (String(url).includes('stock_tracker_learning_lab?')) {
      return new Response(JSON.stringify([{ version, data: saved }]), { status: 200 });
    }
    assert.match(String(url), /rpc\/stock_tracker_learning_cas$/);
    assert.equal(options.method, 'POST');
    const body = JSON.parse(options.body);
    assert.equal(body.expected, version);
    const { integrity, ...data } = body.next_data;
    assert.equal(integrity, createHmac('sha256', secret).update('learning-lab\\n' + (version + 1) + '\\n' + canonical(data)).digest('hex'));
    saved = body.next_data;
    return new Response('true', { status: 200 });
  };
  const store = createLearningStore(
    () => ({ url: 'https://example.supabase.co/rest/v1/stock_tracker_state', key: 'test' }),
    { key: () => secret, request }
  );
  const result = await store.repairIntegrity();
  assert.deepEqual(result, { repaired: true, previousVersion: 41, version: 42, previousIntegrityPresent: true });
  const { integrity, ...recovered } = saved;
  assert.deepEqual(recovered, original);
  assert.equal(typeof integrity, 'string');
  assert.equal(integrity.length, 64);
});
