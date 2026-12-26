import { expect, test } from 'vitest';
import { supabaseLogin } from '../src/server/supabase.js';
import { createApi } from '../src/server/api.js';
import { database } from '../src/server/db.js';
import { token } from '../src/server/auth.js';
import { route } from '../api/index.js';

test('serverless handler and actual Supabase SDK with injected offline transport, no auth fallback', async () => {
  const requests: string[] = [];
  const email = 'organizer@example.invalid';
  const fake: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    requests.push(path);
    const request = JSON.parse(String(init?.body));
    expect(request.email).toBe(email);
    if (path.endsWith('/otp')) return Response.json({});
    expect(request.type).toBe('email');
    return Response.json({
      access_token: 'fixture-access',
      refresh_token: 'fixture-refresh',
      token_type: 'bearer',
      expires_in: 3600,
      user: { id: 'organizer', email: request.token === '123456' ? email : 'different@example.invalid' },
    });
  };
  const db = await database();
  try {
    expect(supabaseLogin('https://project.example.invalid', 'test-publishable', fake, email)).toBeUndefined();
    expect(requests).toHaveLength(0);
    const api = createApi(db, {
      secret: token(),
      login: supabaseLogin('https://project.example.invalid', 'test-publishable', fake),
    });
    const post = (path: string, body: object) =>
      route(
        new Request('https://preview.example.invalid/api/index?route=' + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
        api,
      );
    const start = await post('auth/start', { email });
    expect(start.status).toBe(200);
    expect((await post('auth/confirm', { email, code: '654321' })).status).toBe(403);
    const confirmed = await post('auth/confirm', { email, code: '123456' });
    expect(confirmed.status).toBe(200);
    const session = await confirmed.json();
    expect(session.token).toHaveLength(43);
    expect(JSON.stringify(session)).not.toContain('fixture-');
    const list = await route(
      new Request('https://preview.example.invalid/api/plans', {
        headers: { authorization: 'Bearer ' + session.token },
      }),
      api,
    );
    expect(list.headers.get('cache-control')).toBe('no-store');
    expect(await list.json()).toEqual([]);
    expect(requests).toEqual(['/auth/v1/otp', '/auth/v1/verify', '/auth/v1/verify']);
    const demo = await post('demos', {});
    expect((await demo.json()).demo).toBe(true);
    expect((await post('plans', { title: 'test' })).status).toBe(401);
  } finally {
    await db.close();
  }
}, 30000);
