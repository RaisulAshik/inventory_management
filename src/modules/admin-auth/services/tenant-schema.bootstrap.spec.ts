import { DataSource } from 'typeorm';
import { LinkEmployeesToUsers1700000000017 } from '@database/migrations/tenant/1700000000017-LinkEmployeesToUsers';
import { BaseCurrencyToBdt1700000000018 } from '@database/migrations/tenant/1700000000018-BaseCurrencyToBdt';
import { CloseRolePermissionGaps1700000000019 } from '@database/migrations/tenant/1700000000019-CloseRolePermissionGaps';
import { TenantSchemaBootstrap } from './tenant-schema.bootstrap';

// Migrations 017 to 019 run on their own tenant connections; stand those and
// the migrations in, so no test opens a real connection.
jest.mock('typeorm', () => ({
  ...jest.requireActual('typeorm'),
  DataSource: jest.fn(),
}));
jest.mock(
  '@database/migrations/tenant/1700000000017-LinkEmployeesToUsers',
  () => ({ LinkEmployeesToUsers1700000000017: jest.fn() }),
);
jest.mock(
  '@database/migrations/tenant/1700000000018-BaseCurrencyToBdt',
  () => ({ BaseCurrencyToBdt1700000000018: jest.fn() }),
);
jest.mock(
  '@database/migrations/tenant/1700000000019-CloseRolePermissionGaps',
  () => ({ CloseRolePermissionGaps1700000000019: jest.fn() }),
);

const tenantConnections: Array<{ database: string; released: boolean; destroyed: boolean }> = [];
let migrationUp: jest.Mock;
let currencyUp: jest.Mock;
let rolesUp: jest.Mock;
/** Whether tenants already have the role grants of migration 019. */
let rolesApplied = true;
let transactions: string[] = [];
/** How many currency columns a tenant still defaults to INR. */
let inrDefaults = 0;

beforeEach(() => {
  tenantConnections.length = 0;
  inrDefaults = 0;
  rolesApplied = true;
  transactions = [];
  rolesUp = jest.fn().mockResolvedValue(undefined);
  (CloseRolePermissionGaps1700000000019 as unknown as jest.Mock).mockImplementation(
    () => ({ up: rolesUp, isApplied: () => Promise.resolve(rolesApplied) }),
  );
  migrationUp = jest.fn().mockResolvedValue(undefined);
  currencyUp = jest.fn().mockResolvedValue(undefined);
  (LinkEmployeesToUsers1700000000017 as unknown as jest.Mock).mockImplementation(
    () => ({ up: migrationUp }),
  );
  (BaseCurrencyToBdt1700000000018 as unknown as jest.Mock).mockImplementation(
    () => ({ up: currencyUp }),
  );
  (DataSource as unknown as jest.Mock).mockImplementation((options: any) => {
    const record = { database: options.database, released: false, destroyed: false };
    tenantConnections.push(record);
    const runner = {
      hasTable: jest.fn().mockResolvedValue(true),
      startTransaction: () => Promise.resolve(transactions.push('start')),
      commitTransaction: () => Promise.resolve(transactions.push('commit')),
      rollbackTransaction: () => Promise.resolve(transactions.push('rollback')),
      query: jest.fn((sql: string) =>
        Promise.resolve([{ n: sql.includes("COLUMN_DEFAULT = 'INR'") ? inrDefaults : 0 }]),
      ),
      release: jest.fn(() => {
        record.released = true;
        return Promise.resolve();
      }),
    };
    return {
      initialize: jest.fn().mockResolvedValue(undefined),
      createQueryRunner: () => runner,
      destroy: jest.fn(() => {
        record.destroyed = true;
        return Promise.resolve();
      }),
    };
  });
});

/**
 * The startup check must never stop the application starting, and neither
 * one bad tenant nor one failed change may stop the rest being applied.
 */
function makeBootstrap(opts: {
  tenants: Array<{ tenantId: string; databaseName: string }> | Error;
  columnExists?: boolean;
  failUsersFor?: string[];
}) {
  const statements: string[] = [];
  const query = jest.fn((sql: string) => {
    statements.push(sql);
    if (sql.includes('FROM `tenant_databases`')) {
      return opts.tenants instanceof Error
        ? Promise.reject(opts.tenants)
        : Promise.resolve(opts.tenants);
    }
    if (sql.includes('information_schema.COLUMNS')) {
      return Promise.resolve([{ n: opts.columnExists ? 1 : 0 }]);
    }
    if (
      (opts.failUsersFor ?? []).some((db) => sql.includes(`\`${db}\`.\`users\``))
    ) {
      return Promise.reject(new Error('users failed'));
    }
    return Promise.resolve({ affectedRows: 1 });
  });

  const bootstrap = new TenantSchemaBootstrap({
    query,
    options: { database: 'erp_master' },
  } as any);

  return { bootstrap, statements };
}

const tenant = (n: number) => ({
  tenantId: `t-${n}`,
  databaseName: `erp_tenant_${n}`,
});

const has = (statements: string[], ...parts: string[]) =>
  statements.some((s) => parts.every((p) => s.includes(p)));

describe('TenantSchemaBootstrap', () => {
  it('creates and fills the users table in every tenant', async () => {
    const { bootstrap, statements } = makeBootstrap({
      tenants: [tenant(1), tenant(2)],
    });
    await bootstrap.onApplicationBootstrap();

    for (const db of ['erp_tenant_1', 'erp_tenant_2']) {
      expect(
        has(statements, 'CREATE TABLE IF NOT EXISTS', `\`${db}\`.\`users\``),
      ).toBe(true);
      expect(
        has(
          statements,
          `INSERT IGNORE INTO \`${db}\`.\`users\``,
          '`erp_master`.`tenant_users`',
        ),
      ).toBe(true);
    }
  });

  it('adds sales_orders.customer_po_number when it is missing', async () => {
    const { bootstrap, statements } = makeBootstrap({ tenants: [tenant(1)] });
    await bootstrap.onApplicationBootstrap();

    expect(
      has(
        statements,
        'ALTER TABLE `erp_tenant_1`.`sales_orders`',
        'ADD COLUMN `customer_po_number`',
      ),
    ).toBe(true);
  });

  it('leaves the column alone when it is already there', async () => {
    const { bootstrap, statements } = makeBootstrap({
      tenants: [tenant(1)],
      columnExists: true,
    });
    await bootstrap.onApplicationBootstrap();

    expect(has(statements, 'ALTER TABLE')).toBe(false);
  });

  it('carries on past a failure, to the next change and the next tenant', async () => {
    const { bootstrap, statements } = makeBootstrap({
      tenants: [tenant(1), tenant(2)],
      failUsersFor: ['erp_tenant_1'],
    });
    await expect(bootstrap.onApplicationBootstrap()).resolves.toBeUndefined();

    expect(has(statements, 'ALTER TABLE `erp_tenant_1`.`sales_orders`')).toBe(
      true,
    );
    expect(has(statements, 'INSERT IGNORE INTO `erp_tenant_2`')).toBe(true);
  });

  it('runs migration 017 on every tenant, on its own connection', async () => {
    const { bootstrap } = makeBootstrap({ tenants: [tenant(1), tenant(2)] });
    await bootstrap.onApplicationBootstrap();

    expect(migrationUp).toHaveBeenCalledTimes(2);
    // Each tenant's work runs on a connection to that tenant.
    expect(new Set(tenantConnections.map((c) => c.database))).toEqual(
      new Set(['erp_tenant_1', 'erp_tenant_2']),
    );
    // Closed again whatever happened, so startup leaves no pool behind.
    expect(tenantConnections.every((c) => c.released && c.destroyed)).toBe(true);
  });

  it('runs migration 018 while a tenant still has INR defaults', async () => {
    inrDefaults = 3;
    const { bootstrap } = makeBootstrap({ tenants: [tenant(1)] });
    await bootstrap.onApplicationBootstrap();

    expect(currencyUp).toHaveBeenCalledTimes(1);
  });

  // Once the defaults are BDT, rerunning would rewrite records someone
  // deliberately priced in rupees since.
  it('leaves currencies alone once the defaults are BDT', async () => {
    inrDefaults = 0;
    const { bootstrap } = makeBootstrap({ tenants: [tenant(1)] });
    await bootstrap.onApplicationBootstrap();

    expect(currencyUp).not.toHaveBeenCalled();
    expect(tenantConnections.every((c) => c.released && c.destroyed)).toBe(true);
  });

  it('updates the default roles once, in a transaction', async () => {
    rolesApplied = false;
    const { bootstrap } = makeBootstrap({ tenants: [tenant(1)] });
    await bootstrap.onApplicationBootstrap();

    expect(rolesUp).toHaveBeenCalledTimes(1);
    expect(transactions).toEqual(['start', 'commit']);
  });

  // Rerunning would hand back whatever an admin has since taken away.
  it('leaves the roles alone once they have been updated', async () => {
    const { bootstrap } = makeBootstrap({ tenants: [tenant(1)] });
    await bootstrap.onApplicationBootstrap();

    expect(rolesUp).not.toHaveBeenCalled();
  });

  it('undoes a role update that fails, and still starts', async () => {
    rolesApplied = false;
    rolesUp.mockRejectedValue(new Error('insert failed'));
    const { bootstrap } = makeBootstrap({ tenants: [tenant(1)] });

    await expect(bootstrap.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(transactions).toEqual(['start', 'rollback']);
  });

  it('carries on to the next tenant when migration 017 fails on one', async () => {
    migrationUp
      .mockRejectedValueOnce(new Error('fk failed'))
      .mockResolvedValueOnce(undefined);
    const { bootstrap } = makeBootstrap({ tenants: [tenant(1), tenant(2)] });

    await expect(bootstrap.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(migrationUp).toHaveBeenCalledTimes(2);
    expect(tenantConnections[0]).toMatchObject({ released: true, destroyed: true });
  });

  it('does not throw when the tenant list cannot be read', async () => {
    const { bootstrap } = makeBootstrap({
      tenants: new Error('master unreachable'),
    });
    await expect(bootstrap.onApplicationBootstrap()).resolves.toBeUndefined();
  });
});
