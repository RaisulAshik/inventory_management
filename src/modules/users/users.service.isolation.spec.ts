import { NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from '@modules/auth/auth.service';
import { UsersService } from './users.service';

/** The master table holds the users of every company. */
describe('one company cannot reach the users of another', () => {
  let current: string;
  let theirs: any;
  let save: jest.Mock;
  let users: UsersService;
  const connection = { getTenantId: () => current };

  beforeEach(() => {
    theirs = {
      id: 'u-b',
      tenantId: 'company-b',
      email: 'b@example.com',
      passwordHash: bcrypt.hashSync('Passw0rd', 4),
      isActive: true,
    };
    save = jest.fn((u) => Promise.resolve(u));
    const repo = {
      save,
      findOne: ({ where }: any) =>
        Promise.resolve(
          Object.entries(where).every(([k, v]) => theirs[k] === v)
            ? theirs
            : null,
        ),
    };
    users = new UsersService(connection as never, repo as never);
    jest.spyOn(users as any, 'syncTenantUser').mockResolvedValue(undefined);
  });

  it.each([
    ['view', () => users.findById('u-b')],
    ['edit', () => users.update('u-b', { email: 'mine@example.com' })],
    ['deactivate', () => users.deactivate('u-b')],
    ['delete', () => users.remove('u-b')],
    ['give roles to', () => users.assignRoles('u-b', [])],
  ])('cannot %s one', async (_name, act) => {
    current = 'company-a';
    await expect(act()).rejects.toThrow(NotFoundException);
    expect(save).not.toHaveBeenCalled();
  });

  it('can still manage its own', async () => {
    current = 'company-b';
    await users.deactivate('u-b');
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u-b', isActive: false }),
    );
  });

  it('cannot be signed in to by naming it in the request', async () => {
    const auth = new AuthService(
      null as never,
      null as never,
      users,
      connection as never,
    );
    current = 'company-b';
    expect(await auth.validateUser('b@example.com', 'Passw0rd')).toBe(theirs);
    current = 'company-a';
    expect(await auth.validateUser('b@example.com', 'Passw0rd')).toBeNull();
  });
});
