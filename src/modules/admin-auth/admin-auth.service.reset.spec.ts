import { BadRequestException, Logger } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import * as crypto from 'node:crypto';
import { AdminAuthService } from './admin-auth.service';

jest.mock('node:crypto', () => ({
  ...jest.requireActual<typeof crypto>('node:crypto'),
  randomBytes: jest.fn(),
}));

// What forgotPassword will email. Nothing exposes it, so the test supplies it.
const TOKEN = 'ab'.repeat(32);

describe('AdminAuthService password reset', () => {
  const reset = (token: string, email = 'a@example.com') =>
    service.resetPassword(email, token, 'NewPassword1');
  let users: Record<string, any>;
  let service: AdminAuthService;

  beforeEach(() => {
    (crypto.randomBytes as jest.Mock).mockReturnValue(
      Buffer.from(TOKEN, 'hex'),
    );
    users = {
      'a@example.com': { id: 'a', passwordHash: 'old' },
      'b@example.com': { id: 'b', passwordHash: 'old' },
    };
    const repo = {
      findOne: ({ where }: any) => Promise.resolve(users[where.email] ?? null),
      save: (u: unknown) => Promise.resolve(u),
    };
    service = new AdminAuthService(
      repo as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
    );
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('sets the password with the right token, once', async () => {
    await service.forgotPassword('a@example.com');
    await reset(TOKEN);
    const { passwordHash } = users['a@example.com'];
    expect(await bcrypt.compare('NewPassword1', passwordHash)).toBe(true);

    await expect(reset(TOKEN)).rejects.toThrow(BadRequestException);
  });

  it('refuses a wrong token and leaves the password alone', async () => {
    await service.forgotPassword('a@example.com');
    await expect(reset('guess')).rejects.toThrow(BadRequestException);
    // Nor is the stored value itself a token.
    const stored = users['a@example.com'].passwordResetToken;
    expect(stored).not.toBe(TOKEN);
    await expect(reset(stored)).rejects.toThrow(BadRequestException);
    expect(users['a@example.com'].passwordHash).toBe('old');
  });

  it("refuses one account's token for another", async () => {
    await service.forgotPassword('a@example.com');
    await expect(reset(TOKEN, 'b@example.com')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('refuses a token after an hour', async () => {
    await service.forgotPassword('a@example.com');
    jest.useFakeTimers({ now: Date.now() + 61 * 60 * 1000 });
    await expect(reset(TOKEN)).rejects.toThrow(BadRequestException);
  });

  it('says the same thing whether or not the account exists', async () => {
    await service.forgotPassword('a@example.com');
    const message = (p: Promise<void>) => p.catch((e: Error) => e.message);
    expect(await message(reset('guess'))).toBe(
      await message(reset('guess', 'nobody@example.com')),
    );
  });

  it('never logs or returns the token', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    expect(await service.forgotPassword('a@example.com')).toBeUndefined();
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
  });
});
