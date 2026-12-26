import { beforeEach, expect, test, vi } from 'vitest';
import { smtp } from '../src/server/auth.js';
import { supabaseLogin } from '../src/server/supabase.js';

// No network or credentials. A rejected recipient must not reach sendMail.
const mail = vi.hoisted(() => {
  const sendMail = vi.fn();
  return { createTransport: vi.fn(() => ({ sendMail })), sendMail };
});
vi.mock('nodemailer', () => ({ createTransport: mail.createTransport }));

const inbox = 'owner@example.invalid';
const settings = {
  API_TEST_INBOX: inbox,
  SMTP_HOST: 'smtp.example.invalid',
  SMTP_USER: inbox,
  SMTP_PASSWORD: 'unused',
  SMTP_FROM: inbox,
};
beforeEach(() => vi.clearAllMocks());

test.each(['SMTP_USER', 'SMTP_FROM'] as const)('a different %s disables the pinned transport', (field) => {
  expect(smtp({ env: { ...settings, [field]: 'different@example.invalid' } })).toBeUndefined();
  expect(mail.createTransport).not.toHaveBeenCalled();
});

test.each(['', 'owner', 'owner@example.invalid,second@example.invalid'])(
  'an invalid mailbox pin fails closed for SMTP and managed login (%s)',
  (pin) => {
    expect(() => smtp({ env: { ...settings, API_TEST_INBOX: pin } })).toThrow();
    expect(mail.createTransport).not.toHaveBeenCalled();
    const request = vi.fn();
    expect(supabaseLogin('https://auth.example.invalid', 'test', request, pin)).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  },
);

test('only the exact self-address can reach the mail adapter, without a cc or bcc', async () => {
  const sender = smtp({ env: settings })!;
  for (const destination of [
    'other@example.invalid',
    'owner+test@example.invalid',
    'o.wner@example.invalid',
    'owner@example.invalid.evil.invalid',
    'owner@example.invalid,other@example.invalid',
    'Owner <owner@example.invalid>',
    'owner@example.invalid\r\nBcc: other@example.invalid',
  ]) {
    await expect(sender(destination, '123456')).rejects.toThrow('delivery_unavailable');
  }
  expect(mail.sendMail).not.toHaveBeenCalled();

  mail.sendMail.mockResolvedValueOnce({ accepted: [inbox] });
  await sender(inbox, '123456');
  expect(mail.sendMail).toHaveBeenCalledTimes(1);
  expect(mail.sendMail.mock.calls[0]![0]).toEqual({
    from: inbox,
    to: inbox,
    subject: expect.any(String),
    text: expect.stringContaining('123456'),
  });
});
