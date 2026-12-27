import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { MIN_PASSWORD, PEOPLE, cleanCode, loginEmail, tooEasy } from './login.ts';

/*
 * Makes a login, or sets a new password, for someone who has a family code.
 * No e-mail is involved. The code itself is the proof, so callers are not signed in yet.
 */

/** Browsers only let this website read the answers. */
const SITE = 'https://msimangorg.github.io';

function secretKey(): string {
  try {
    const key = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;
    if (key) return key;
  } catch { /* use the older variable */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
}

const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', secretKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');

async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Known problems, by name. The app turns them into plain words. */
class Refusal extends Error {
  constructor(readonly reason: string, readonly status = 400) {
    super(reason);
  }
}

async function handle(body: Record<string, unknown>): Promise<unknown> {
  const hash = await sha256(cleanCode(text(body.code, 40)));
  const { data: family, error } = await db.rpc('family_for_code', { p_hash: hash });
  if (error) throw error;
  if (!family) {
    await new Promise((done) => setTimeout(done, 400));
    throw new Refusal('code_not_valid', 403);
  }
  if (body.action === 'check') {
    return { name: family.name, taken: family.taken };
  }

  const account = text(body.account, 40);
  const name = PEOPLE.get(account);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!name) throw new Refusal('account_not_known');
  // The login service counts the 72 in bytes, and some letters take more than one.
  if (password.length < MIN_PASSWORD || new TextEncoder().encode(password).length > 72) throw new Refusal('password_length');
  if (tooEasy(password, family.name)) throw new Refusal('password_weak');

  if (body.action === 'join') {
    if (family.taken.includes(account)) throw new Refusal('account_taken', 409);
    // The database refuses every new login that was not announced with a family code.
    const expected = await db.rpc('expect_login', { p_hash: hash, p_email: loginEmail(account) });
    if (expected.error) throw expected.error;
    if (!expected.data) throw new Refusal('code_not_valid', 403);
    const made = await db.auth.admin.createUser({ id: expected.data, email: loginEmail(account), password, email_confirm: true });
    if (made.error) {
      if (made.error.code === 'email_exists') throw new Refusal('account_taken', 409);
      if (made.error.code === 'weak_password') throw new Refusal('password_weak');
      throw made.error;
    }
    const joined = await db.rpc('join_family', {
      p_hash: hash, p_user: made.data.user.id, p_name: name, p_account: account,
    });
    if (joined.error) {
      await db.auth.admin.deleteUser(made.data.user.id);
      const known = /code_not_valid|family_full|account_not_known|account_taken/.exec(joined.error.message)?.[0];
      if (known) throw new Refusal(known, 409);
      throw joined.error;
    }
    return { ok: true };
  }

  if (body.action === 'reset') {
    const found = await db.rpc('member_for_code', { p_hash: hash, p_email: loginEmail(account) });
    if (found.error) throw found.error;
    if (!found.data) throw new Refusal('not_joined', 404);
    const changed = await db.auth.admin.updateUserById(found.data, { password });
    if (changed.error) {
      if (changed.error.code === 'weak_password') throw new Refusal('password_weak');
      throw changed.error;
    }
    const finished = await db.rpc('finish_reset', { p_hash: hash, p_user: found.data });
    if (finished.error) throw finished.error;
    return { ok: true };
  }
  throw new Refusal('not_understood');
}

Deno.serve(async (req) => {
  const headers = {
    'Access-Control-Allow-Origin': SITE,
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
  };
  const reply = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return reply(405, { error: 'not_understood' });
  try {
    const raw = await req.text();
    if (raw.length > 2000) throw new Refusal('not_understood', 413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new Refusal('not_understood');
    }
    if (!body || typeof body !== 'object') throw new Refusal('not_understood');
    return reply(200, await handle(body as Record<string, unknown>));
  } catch (error) {
    if (error instanceof Refusal) return reply(error.status, { error: error.reason });
    // Details go to the project's own log, never to the caller.
    console.error('family function failed:', error instanceof Error ? error.message : error);
    return reply(500, { error: 'server' });
  }
});
