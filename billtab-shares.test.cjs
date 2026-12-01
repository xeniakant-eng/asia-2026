const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
function loadTs(file, imports = {}) {
  const output = ts.transpileModule(fs.readFileSync(path.join(__dirname, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', output)((name) => imports[name] ?? require(name), module, module.exports);
  return module.exports;
}
const shares = loadTs('lib/billtab-shares.ts');
test('equal split remains compatible with existing expenses', () => {
  assert.equal(shares.validatePartyShares(undefined, []), null);
  assert.deepEqual(shares.allocatePartyShares(100, ['A', 'B', 'C']), { A: 100 / 3, B: 100 / 3, C: 100 / 3 });
});
test('relative and fractional shares, including a zero portion', () => {
  assert.deepEqual(shares.allocatePartyShares(120, ['A', 'B', 'C'], { A: 2, B: 1, C: 0 }), { A: 80, B: 40, C: 0 });
  assert.deepEqual(shares.allocatePartyShares(90, ['A', 'B', 'C'], { A: 1, B: 0.5, C: 1.5 }), { A: 30, B: 15, C: 45 });
  assert.deepEqual(shares.allocatePartyShares(0.01, ['A', 'B', 'C'], { A: 0, B: 1, C: 1 }), { A: 0, B: 0.01, C: 0 });
});
test('custom allocations conserve cents across many amounts and weights', () => {
  for (let cents = 1; cents < 10000; cents += 37) {
    const result = shares.allocatePartyShares(cents / 100, ['A', 'B', 'C'], { A: 0.3, B: 7, C: 1.25 });
    assert.equal(Object.values(result).reduce((sum, value) => sum + Math.round(value * 100), 0), cents);
    assert.ok(Object.values(result).every((value) => value >= 0));
  }
});
test('invalid weights and mismatched party names are rejected', () => {
  for (const input of [{ A: -1, B: 2 }, { A: 0, B: 0 }, { A: NaN, B: 1 }, { A: Infinity, B: 1 }, { A: '2', B: 1 }, { A: 1 }, { A: 1, B: 1, C: 1 }, [], { A: 1000001, B: 1 }]) {
    assert.throws(() => shares.validatePartyShares(input, ['A', 'B']));
  }
});
test('expense API saves, reloads and edits shares; old clients reset to equal; invalid data never writes', async () => {
  const originalFetch = global.fetch;
  const originalEnv = { SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY, ADMIN_ACTION_PASSWORD: process.env.ADMIN_ACTION_PASSWORD };
  Object.assign(process.env, { SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test', ADMIN_ACTION_PASSWORD: 'test-password' });
  let row;
  let writes = 0;
  global.fetch = async (_url, init = {}) => {
    if (init.method === 'POST' || init.method === 'PATCH') {
      writes++;
      row = { id: 'test-id', created_at: '2026-12-01T00:00:00Z', ...row, ...JSON.parse(init.body) };
      return { ok: true };
    }
    return { ok: true, json: async () => row ? [row] : [] };
  };
  try {
    const route = loadTs('app/api/trip-expenses/route.ts', {
      '@/lib/billtab-shares': shares,
      'next/server': { NextResponse: { json: (data, options = {}) => ({ data, status: options.status ?? 200 }) } },
    });
    const input = { trip: 'okinawaJapan', description: 'Dinner', amount: 90, currency: 'CAD', paidBy: 'A', paidFor: 'A, B', partyShares: { A: 2, B: 1 } };
    const req = (body) => ({ json: async () => body });
    const saved = await route.POST(req(input));
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.data.expenses[0].partyShares, { A: 2, B: 1 });
    const reloaded = await route.GET({ nextUrl: new URL('http://localhost/api/trip-expenses?trip=okinawaJapan') });
    assert.deepEqual(reloaded.data.expenses[0].partyShares, { A: 2, B: 1 });
    assert.equal((await route.PATCH(req({ ...input, id: 'test-id', password: 'wrong' }))).status, 401);
    const edited = await route.PATCH(req({ ...input, id: 'test-id', password: 'test-password', partyShares: { A: 0.5, B: 1 } }));
    assert.deepEqual(edited.data.expenses[0].partyShares, { A: 0.5, B: 1 });
    const before = writes;
    assert.equal((await route.POST(req({ ...input, partyShares: { A: -1, B: 2 } }))).status, 400);
    assert.equal(writes, before);
    const { partyShares: _, ...legacy } = input;
    assert.equal((await route.PATCH(req({ ...legacy, id: 'test-id', password: 'test-password' }))).data.expenses[0].partyShares, null);
  } finally {
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
