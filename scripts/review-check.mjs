// Regression checks for the five reproduced review findings.
// Run after npm run build: node scripts/review-check.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../packages/mcp/resourcify-mcp/dist/index.js';
import { handle } from '../packages/side/resourcify-gateway/dist/index.js';
import { openContext, FsStore, Kinds, writeJson, openRegistry, currentView, indexEntries, newManifest } from '../packages/libs-core/resourcify/dist/index.js';
import { assertFact, currentValue, kgDoc } from '../packages/side/resourcify-facts/dist/index.js';

const root = mkdtempSync(join(tmpdir(), 'resourcify-review-'));
const kinds = {
  'review-public': { prefix: 'rvp', position: { segments: ['group', 'item'] }, fingerprint: { fields: ['data.text'] } },
  'review-private': { prefix: 'rvs', position: { segments: ['group', 'item'] }, fingerprint: { fields: ['data.text'] } },
};
const client = new Client({ name: 'review', version: '1' });
let server;
try {
  writeJson(join(root, 'kinds.json'), kinds);
  // current-value 属于事实库插件，只在清单声明了它时注册。
  writeJson(join(root, 'resourcify.json'), { ...newManifest({ at: '2026-01-01T00:00:00Z' }), plugins: ['@kedge-agentic/resourcify-facts'] });
  const K = new Kinds(kinds);
  const store = new FsStore(root);
  const secret = { kind: 'review-private', id: K.mintId('review-private'), key: 'secret/01', title: 'PRIVATE_TITLE', fingerprint: 'x' };
  await store.entries(secret.kind).write([secret]);
  await store.index(secret.kind).build([secret]);
  await kgDoc(store).write({ facts: [{ id: 'fact_review', subject: 'private-role', attribute: 'holder', value: 'PRIVATE_VALUE', from: '2026-01-01', to: null, evidence: secret.id, provenance: 'human', status: 'active' }], entities: [] });
  server = await createServer({ root, kinds: ['review-public'] });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  await assert.rejects(client.readResource({ uri: 'index://review-private/secret/01.tsv' }));
  console.log('PASS: MCP rejects an unmounted kind index.');
  const fact = await client.callTool({ name: 'current-value', arguments: { subject: 'private-role', attribute: 'holder' } });
  assert.ok(!fact.content[0].text.includes('PRIVATE_VALUE'));
  let response;
  const reviewCtx = await openContext(root);
  await handle(reviewCtx, await openRegistry(reviewCtx, { kinds: ['review-public'] }), { root, kinds: ['review-public'] }, { url: '/kg/facts', method: 'GET', headers: {} }, { writeHead() {}, end(body) { response = JSON.parse(body); } });
  assert.deepEqual(response.facts, []);
  console.log('PASS: REST and MCP fact reads respect evidence scope.');

  const cli = (...args) => spawnSync(process.execPath, [resolve('packages/libs-core/resourcify/dist/cli/main.js'), '--registry', root, ...args], { encoding: 'utf8' });
  const candidate = join(root, 'candidate.json');
  writeJson(candidate, { kind: 'review-public', records: [{ segments: ['demo', '01'], title: 'Missing source', data: { text: 'demo' }, sources: [{ sourceId: 'src_DOES_NOT_EXIST' }], provenance: { 'data.text': 'printed' } }] });
  assert.equal(cli('ingest', '--kind', 'review-public', '--from', candidate, '--extractor-version', 'review/1').status, 0);
  assert.equal(cli('reconcile', '--kind', 'review-public').status, 0);
  assert.equal(cli('validate', '--kind', 'review-public').status, 1);
  assert.equal(cli('commit', '--kind', 'review-public').status, 2);
  assert.equal((await openRegistry(root)).entries.some(e => e.title === 'Missing source'), false);
  console.log('PASS: commit rejects a nonexistent source.');

  const container = { id: 'rvp_container', kind: 'review-public', key: 'timeline', title: 'Timeline', fingerprint: 'x' };
  const future = { ...container, id: 'rvp_future', key: 'timeline/01', data: { validity: { from: '2027-01-01', to: null } } };
  const view = currentView(container, [container, future], { closure: { superseded: {}, ambiguous: {}, corrected: {}, conflicts: {} }, marks: { status: {}, advisory: [] }, entries: indexEntries([container, future]), containerKinds: (k) => [k], asOf: '2026-09-15' });
  assert.equal(view.items.length, 0);
  assert.equal(view.removed[0].id, future.id);
  console.log('PASS: asOf view excludes a future child.');
  const kg = { facts: [], entities: [] };
  const base = { subject: 'role', attribute: 'holder', evidence: secret.id, provenance: 'human' };
  assertFact(kg, { ...base, value: 'OLD', from: '2026-01-01', to: '2027-01-01' });
  assertFact(kg, { ...base, value: 'NEW', from: '2026-07-01', to: null });
  assert.equal(currentValue(kg, 'role', 'holder', '2026-09-15').value, 'NEW');
  console.log('PASS: supersession truncates a finite old fact interval.');
} finally {
  await client.close();
  await server?.close();
  rmSync(root, { recursive: true, force: true });
}
