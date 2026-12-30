import {
  Controller,
  Get,
  INestApplication,
  MiddlewareConsumer,
  Module,
  NestModule,
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Permissions } from '@common/decorators/permissions.decorator';
import { canSelfApprove } from '@common/utils/authorization.util';
import { TenantConnectionManager } from '@database/tenant-connection.manager';
import { AdminAuthService } from '@modules/admin-auth/admin-auth.service';
import { JwtStrategy } from '@modules/auth/strategies/jwt.strategy';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PermissionsGuard } from './permissions.guard';

const PLATFORM_ID = '6f1c2d3e-0000-4000-8000-00000000000a';
let platformId: string | undefined;

const config = {
  get: (key: string, fallback?: unknown) => {
    if (key === 'jwt.secret') return 'test-secret';
    if (key === 'PLATFORM_ADMIN_USER_ID') return platformId;
    return fallback;
  },
};

@Controller()
class ProbeController {
  @Get('open')
  open() {
    return { ok: true };
  }

  @Get('orders')
  @Permissions('orders.read')
  orders() {
    return { ok: true };
  }

  @Get('orders/approve')
  @Permissions('orders.read', 'orders.approve')
  approve(@Req() req: { user: never }) {
    return { selfApprove: canSelfApprove(req.user) };
  }

  @Get('master/tenants')
  @Permissions('master.tenants.read')
  tenants() {
    return { ok: true };
  }
}

@Module({
  imports: [PassportModule, JwtModule.register({ secret: 'test-secret' })],
  controllers: [ProbeController],
  providers: [
    { provide: ConfigService, useValue: config },
    JwtStrategy,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
class ProbeModule implements NestModule {
  // Stands in for TenantMiddleware, which sets no tenant on /master routes.
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply((req: any, _res: unknown, next: () => void) => {
        if (!req.originalUrl.startsWith('/master')) req.tenantDatabase = 'db_a';
        next();
      })
      .forRoutes('*');
  }
}

describe('PermissionsGuard', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let query: jest.Mock;
  let connect: jest.SpyInstance;

  const grant = (roleCode: string, ...codes: string[]) =>
    query.mockResolvedValue(
      (codes.length ? codes : [null]).map((permissionCode) => ({
        roleCode,
        permissionCode,
      })),
    );

  /** A token exactly as /admin/auth/login, the app's only login, issues it. */
  const loginToken = async (isAdmin: boolean, id = 'u1') => {
    const service = new AdminAuthService(
      null as never,
      null as never,
      null as never,
      jwt,
      config as never,
      null as never,
    );
    const { accessToken } = await service.generateTokens(
      { id, email: 'u@example.com', isAdmin } as never,
      { id: 't1', tenantCode: 'A' } as never,
      { databaseName: 'db_a' } as never,
    );
    return accessToken;
  };

  const get = (path: string, token: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [ProbeModule],
    }).compile();
    app = module.createNestApplication();
    app.useLogger(false);
    await app.init();
    jwt = module.get(JwtService);
  });
  afterAll(() => app.close());

  beforeEach(() => {
    platformId = PLATFORM_ID;
    query = jest.fn().mockResolvedValue([]);
    connect = jest
      .spyOn(TenantConnectionManager, 'connect')
      .mockResolvedValue({ query } as never);
  });
  afterEach(() => jest.restoreAllMocks());

  it('refuses a user whose role lacks the permission', async () => {
    grant('SALES', 'customers.read');
    const res = await get('/orders', await loginToken(false)).expect(403);
    expect(res.body.message).toBe(
      'Access denied: Missing permissions: orders.read',
    );
  });

  it('admits a user whose role has it, looking only at their own tenant', async () => {
    grant('SALES', 'orders.read');
    await get('/orders', await loginToken(false)).expect(200);
    expect(connect).toHaveBeenCalledWith('db_a', expect.anything());
    expect(query).toHaveBeenCalledWith(expect.any(String), ['u1']);
  });

  it('needs every listed permission, not just one', async () => {
    grant('SALES', 'orders.read');
    await get('/orders/approve', await loginToken(false)).expect(403);
  });

  it.each([
    ['no role', () => undefined],
    ['a role with no permissions', () => grant('EMPTY')],
  ])('refuses a user with %s', async (_name, arrange) => {
    arrange();
    await get('/orders', await loginToken(false)).expect(403);
    await get('/open', await loginToken(false)).expect(200);
  });

  it('applies a role change to a token already issued', async () => {
    const token = await loginToken(false);
    grant('SALES', 'orders.read');
    await get('/orders', token).expect(200);
    grant('SALES', 'customers.read');
    await get('/orders', token).expect(403);
  });

  it('ignores permissions written in the token', async () => {
    // As /auth/login issues them.
    const token = jwt.sign({
      sub: 'u1',
      email: 'u@example.com',
      tenantId: 't1',
      roles: ['ADMIN'],
      permissions: ['orders.read'],
    });
    await get('/orders', token).expect(403);
  });

  it('lets an admin through without a lookup', async () => {
    await get('/orders', await loginToken(true)).expect(200);
    expect(connect).not.toHaveBeenCalled();
  });

  describe('/master routes, which manage every company', () => {
    it('admit the one configured account', async () => {
      const token = await loginToken(true, PLATFORM_ID);
      await get('/master/tenants', token).expect(200);
      expect(jwt.decode(token)).toMatchObject({ isPlatformAdmin: true });
    });

    it("refuse a company's own admin", async () => {
      const token = await loginToken(true);
      await get('/master/tenants', token).expect(403);
      expect(jwt.decode(token)).not.toHaveProperty('isPlatformAdmin');
    });

    it('refuse everyone else, whatever their role', async () => {
      grant('ADMIN', 'orders.read', 'master.tenants.read');
      await get('/master/tenants', await loginToken(false)).expect(403);
    });

    it('go by the user id, not by what the token claims', async () => {
      const token = jwt.sign({
        sub: 'u1',
        email: 'u@example.com',
        tenantId: 't1',
        isAdmin: true,
        type: 'admin',
        isPlatformAdmin: true,
      });
      await get('/master/tenants', token).expect(403);
    });

    it.each([undefined, ''])(
      'refuse everyone while no account is configured (%p)',
      async (unset) => {
        platformId = unset;
        await get(
          '/master/tenants',
          await loginToken(true, PLATFORM_ID),
        ).expect(403);
      },
    );
  });

  it.each([
    ['opening the connection', () => connect.mockRejectedValue(new Error('x'))],
    ['the query', () => query.mockRejectedValue(new Error('x'))],
  ])('refuses when %s fails', async (_name, arrange) => {
    arrange();
    await get('/orders', await loginToken(false)).expect(503);
  });

  it('lets only an ADMIN approve their own documents', async () => {
    const codes = ['orders.read', 'orders.approve', 'approvals.self'];
    const url = '/orders/approve';

    grant('MANAGER', ...codes);
    let res = await get(url, await loginToken(false)).expect(200);
    expect(res.body.selfApprove).toBe(false);

    grant('ADMIN', ...codes);
    res = await get(url, await loginToken(false)).expect(200);
    expect(res.body.selfApprove).toBe(true);

    res = await get(url, await loginToken(true)).expect(200);
    expect(res.body.selfApprove).toBe(true);
  });
});
