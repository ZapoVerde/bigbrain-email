// Proves the Email package's routes, now that they belong to it.
//
// Before this pass the four /v1/email/classifier endpoints were core while the classifier and the
// five-minute poll loop were the package's. Turning Email off removed six tools and stopped the sync
// and left four routes answering — the Email tab would open and appear to work, reading results the
// package had stopped producing. The checks below are the properties that make the checkbox true.
//
// Run: node scripts/verify-email-routes.mjs   (after `npm run build`)

import { emailRoutes } from '../dist/routes/emailRoutes.js';
import { info, registerRoutes } from '../dist/index.js';
import { CATEGORY_CRITERIA, DEFAULT_EMAIL_CLASSIFIER_PROMPT, EMAIL_CATEGORIES } from '../dist/classifier/index.js';

function assert(cond, message) {
  if (!cond) {
    console.error(`FAIL: ${message}`);
    process.exitCode = 1;
  } else {
    console.log(`ok: ${message}`);
  }
}

const USER = '33333333-3333-3333-3333-333333333333';

function createResponse() {
  const record = { status: 0, body: null };
  return {
    record,
    writeHead(status) { record.status = status; },
    end(payload) { if (payload) record.body = tryJson(payload); },
    json(status, body) { record.status = status; record.body = body; },
  };
}

function tryJson(payload) {
  try { return JSON.parse(payload); } catch { return payload; }
}

function createRequest(method, url, body) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  return {
    method,
    url,
    headers: { authorization: 'Bearer good-key' },
    async *[Symbol.asyncIterator]() { for (const chunk of chunks) yield chunk; },
  };
}

const deps = (overrides = {}) => {
  // Both scopes, because the classifier reads decision models through withSystemScope and its rows
  // through withUserScope. Returning empty is the honest fake for "no models configured, no rows
  // classified yet" — the states these route checks care about.
  const session = { query: async () => [] };
  return {
    db: {
      async withUserScope(_userId, fn) { return fn(session); },
      async withSystemScope(fn) { return fn(session); },
    },
    credentials: { resolve: async () => undefined },
    settings: { get: async () => undefined, set: async () => {} },
    userIntegrationSettings: makeUserSettings(),
    userIntegrations: { gmail: async () => undefined },
    ...overrides,
  };
};

/** A in-memory stand-in for the RLS-scoped per-member store: the user id is part of the key, so a
 *  read scoped to one member cannot see another's row even by accident. */
function makeUserSettings(initial = {}) {
  const rows = new Map(Object.entries(initial));
  return {
    async get(userId, key) { return rows.get(`${userId}:${key}`); },
    async set(userId, key, value) { rows.set(`${userId}:${key}`, value); },
    async delete(userId, key) { rows.delete(`${userId}:${key}`); },
    snapshot() { return Object.fromEntries(rows); },
  };
}

// --- 1. the family is declared and registered ------------------------------------------------
{
  assert(info.surfaces.routeFamilies.includes('email'), "the manifest declares the 'email' route family");

  const routes = await registerRoutes({
    db: {},
    credentials: {},
    settings: {},
    userIntegrationSettings: makeUserSettings(),
    userIntegrations: { gmail: async () => undefined },
  });
  assert(routes.length === 1, `registerRoutes contributes the family (${routes.length} route)`);
  assert(
    routes[0].matches({ method: 'GET', url: '/v1/email/classifier/config' }),
    'and it claims the classifier prefix',
  );
}

// --- 2. every path under the prefix is answered, not just some -------------------------------
{
  // One route with an internal switch, so a typo in a path would fall through to the 404 branch
  // while still "matching". Asserting the handled paths explicitly is what catches that.
  const routes = emailRoutes(deps(), { authn: { resolveUserId: async () => USER } });
  const family = routes[0];

  for (const [method, url] of [
    ['GET', '/v1/email/classifier/config'],
    ['POST', '/v1/email/classifier/config'],
    ['POST', '/v1/email/classifier/run'],
    ['GET', '/v1/email/classifier/results'],
  ]) {
    const res = createResponse();
    await family.run(createRequest(method, url, method === 'POST' ? {} : undefined), res, {});
    assert(res.record.status !== 404, `${method} ${url} is handled by the family (got ${res.record.status})`);
  }

  const res = createResponse();
  await family.run(createRequest('GET', '/v1/email/classifier/nonsense'), res, {});
  assert(res.record.status === 404, 'an unknown path under the prefix is a 404, not a crash');
}

// --- 3. identity comes from the host seam, and nothing is reached without it ----------------
{
  let storeReached = false;
  const guarded = deps({
    db: new Proxy({}, {
      get() {
        return async () => { storeReached = true; return []; };
      },
    }),
  });
  const routes = emailRoutes(guarded, { authn: { resolveUserId: async () => undefined } });
  const res = createResponse();
  await routes[0].run(createRequest('GET', '/v1/email/classifier/config'), res, {});
  assert(res.record.status === 401, 'an unauthenticated call answers 401');
  assert(!storeReached, 'and never touches the stores');

  // No auth seam at all (a fixture without an auth stack): the same 401, not a throw.
  const noSeam = emailRoutes(deps());
  const res2 = createResponse();
  await noSeam[0].run(createRequest('GET', '/v1/email/classifier/config'), res2, {});
  assert(res2.record.status === 401, 'a host with no auth seam answers 401 rather than crashing');
}

// --- 4. config validates before it writes ----------------------------------------------------
{
  const routes = emailRoutes(deps(), { authn: { resolveUserId: async () => USER } });
  const family = routes[0];

  const badPrompt = createResponse();
  await family.run(createRequest('POST', '/v1/email/classifier/config', { prompt: 42 }), badPrompt, {});
  assert(badPrompt.record.status === 400, 'a non-string prompt is a 400');

  const badModel = createResponse();
  await family.run(createRequest('POST', '/v1/email/classifier/config', { modelId: '' }), badModel, {});
  assert(badModel.record.status === 400, 'an empty modelId is a 400 — it names a model that cannot exist');

  const badCategory = createResponse();
  await family.run(createRequest('GET', '/v1/email/classifier/results?category=not_a_bucket'), badCategory, {});
  assert(badCategory.record.status === 400, 'an unknown results category is a 400 rather than a silent empty list');

  const badDay = createResponse();
  await family.run(createRequest('GET', '/v1/email/classifier/results?day=yesterday'), badDay, {});
  assert(badDay.record.status === 400, 'a malformed day is a 400');
}

// --- 5. configuration is per member, with the workspace default as the fallback -------------
{
  const WORKSPACE_PROMPT = 'the workspace default prompt';
  const OTHER = '44444444-4444-4444-4444-444444444444';
  const MODEL_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const MODEL_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const model = (id, name) => ({
    id, name, provider: 'openrouter-decisions', connection_id: null,
    connection_name: null, connection_model: null, model: `model-${name}`,
    updated_at: '2026-01-01T00:00:00Z',
  });
  const MODELS = [model(MODEL_A, 'A'), model(MODEL_B, 'B')];
  const userSettings = makeUserSettings();
  const familyDeps = deps({
    db: {
      async withUserScope(_userId, fn) { return fn({ query: async () => [] }); },
      async withSystemScope(fn) {
        return fn({ query: async (sql) => (sql.includes('from decision_models') ? MODELS : []) });
      },
    },
    settings: {
      async get(key) {
        if (key === 'email_classifier_default_prompt') return WORKSPACE_PROMPT;
        if (key === 'default_decision_model_id') return MODEL_A;
        return undefined;
      },
      async set() {},
    },
    userIntegrationSettings: userSettings,
  });
  const routes = emailRoutes(familyDeps, { authn: { resolveUserId: async () => USER } });
  const family = routes[0];

  const initial = createResponse();
  await family.run(createRequest('GET', '/v1/email/classifier/config'), initial, {});
  assert(initial.record.body.prompt === WORKSPACE_PROMPT, 'a member with no row reads the workspace default prompt');
  assert(initial.record.body.promptIsCustom === false, 'and is told the prompt is inherited');
  assert(initial.record.body.modelId === MODEL_A, 'a member with no row reads the workspace default model');
  assert(initial.record.body.modelIsCustom === false, 'and is told the model is inherited');

  const saved = createResponse();
  await family.run(createRequest('POST', '/v1/email/classifier/config', { prompt: 'my own prompt' }), saved, {});
  assert(saved.record.body.prompt === 'my own prompt', 'saving a prompt returns the member’s own value');
  assert(saved.record.body.promptIsCustom === true, 'and marks it as an override');
  assert(
    userSettings.snapshot()[`${USER}:email_classifier_prompt`] === 'my own prompt',
    'the row is written against this member, not the workspace',
  );

  const savedModel = createResponse();
  await family.run(createRequest('POST', '/v1/email/classifier/config', { modelId: MODEL_B }), savedModel, {});
  assert(savedModel.record.body.modelId === MODEL_B, 'saving a model returns the member’s own choice');
  assert(savedModel.record.body.modelIsCustom === true, 'and marks the model as an override');
  assert(
    userSettings.snapshot()[`${USER}:email_classifier_decision_model_id`] === MODEL_B,
    'the model row is also written against this member',
  );

  const otherDeps = emailRoutes(familyDeps, { authn: { resolveUserId: async () => OTHER } });
  const other = createResponse();
  await otherDeps[0].run(createRequest('GET', '/v1/email/classifier/config'), other, {});
  assert(other.record.body.prompt === WORKSPACE_PROMPT, 'another member still sees the workspace default prompt');
  assert(other.record.body.promptIsCustom === false, 'so one member’s prompt never becomes another’s');
  assert(other.record.body.modelId === MODEL_A, 'and another member still sees the workspace default model');
  assert(other.record.body.modelIsCustom === false, 'so one member’s model never becomes another’s');

  const reset = createResponse();
  await family.run(createRequest('POST', '/v1/email/classifier/config', { resetPrompt: true, resetModel: true }), reset, {});
  assert(reset.record.body.prompt === WORKSPACE_PROMPT, 'reset returns the member to the workspace default prompt');
  assert(reset.record.body.promptIsCustom === false, 'and records that it is inherited again');
  assert(reset.record.body.modelId === MODEL_A, 'reset returns the member to the workspace default model');
  assert(reset.record.body.modelIsCustom === false, 'and records that it is inherited again');
  assert(
    userSettings.snapshot()[`${USER}:email_classifier_prompt`] === undefined,
    'the prompt override row is deleted rather than left equal to the default, so later default edits still reach the member',
  );
  assert(
    userSettings.snapshot()[`${USER}:email_classifier_decision_model_id`] === undefined,
    'and the model override is deleted too',
  );
}

// --- 6. one definition of each bucket, and a default prompt that does not restate them --------
//
// The bug this prevents: the bucket definitions used to exist twice — as CATEGORY_CRITERIA and
// again, worded differently, inside DEFAULT_EMAIL_CLASSIFIER_PROMPT. Both went to the model on every
// call (one as `criteria`, one as `instructions`), so it was asked to reconcile two descriptions of
// the same bucket; and a deployment could edit its prompt until it contradicted the table outright,
// silently. Keeping the prompt about *judgement* and the table about *meaning* is the fix, so both
// halves are asserted here.
{
  assert(
    EMAIL_CATEGORIES.length === 6,
    `the vocabulary is six buckets (got ${EMAIL_CATEGORIES.length})`,
  );
  assert(
    EMAIL_CATEGORIES.every((category) => typeof CATEGORY_CRITERIA[category] === 'string' && CATEGORY_CRITERIA[category].length > 0),
    'every bucket in the vocabulary has a criterion, so the question cannot ask about an undefined answer',
  );
  assert(
    Object.keys(CATEGORY_CRITERIA).length === EMAIL_CATEGORIES.length,
    'and the criteria table defines no bucket the vocabulary does not, so nothing is offered that cannot be stored',
  );

  // The prompt must not restate a definition. A bucket name appearing in it is fine only as part of
  // a tie-break instruction; naming one alongside " is " or " means " is the duplication returning.
  const redefines = EMAIL_CATEGORIES.filter((category) =>
    new RegExp(`\\b${category}\\b\\s*(is|are|means)\\b`, 'i').test(DEFAULT_EMAIL_CLASSIFIER_PROMPT),
  );
  assert(
    redefines.length === 0,
    redefines.length === 0
      ? 'the default prompt does not redefine any bucket — CATEGORY_CRITERIA is the only definition'
      : `the default prompt redefines ${redefines.join(', ')}, which is the duplication returning`,
  );

  // The retired vocabulary. `updates_junk` survives only in the event trail's checks so historical
  // rows stay readable; no current bucket may be named `updates`, because the CHECK constraints on
  // both tables reject it and a correction suggesting it cannot be stored.
  assert(
    !/\bupdates\b(?!_junk)/.test(DEFAULT_EMAIL_CLASSIFIER_PROMPT),
    'the default prompt names no retired bucket — "updates" was split into notifications and promotions and is not storable',
  );

  // Genericity. One organisation's world in a universal default is what made this package read as
  // somebody's personal configuration; a deployment that wants that vocabulary sets its own prompt.
  const ORGANISATION_SPECIFIC = ['pastoral', 'excursion', 'school', 'classroom', 'church', 'parish'];
  const leaked = ORGANISATION_SPECIFIC.filter((word) => new RegExp(`\\b${word}`, 'i').test(DEFAULT_EMAIL_CLASSIFIER_PROMPT));
  assert(
    leaked.length === 0,
    leaked.length === 0
      ? 'the default prompt is generic — no school or organisation vocabulary'
      : `the default prompt assumes one organisation's mail: ${leaked.join(', ')}`,
  );
}

console.log(process.exitCode === 1 ? '\nemail routes FAILED' : '\nemail routes: all checks passed');
