import { DataSource } from 'typeorm';
import { TenantConnectionManager } from './tenant-connection.manager';

const config = { get: (_key: string, fallback?: unknown) => fallback } as never;

describe('TenantConnectionManager.connect', () => {
  const pool = (TenantConnectionManager as any).connectionPool as Map<
    string,
    unknown
  >;
  let initialize: jest.SpyInstance;

  beforeEach(() => {
    pool.clear();
    initialize = jest
      .spyOn(DataSource.prototype, 'initialize')
      .mockImplementation(async function (this: DataSource) {
        await new Promise((resolve) => setImmediate(resolve));
        Object.defineProperty(this, 'isInitialized', { value: true });
        return this;
      });
  });
  afterEach(() => {
    pool.clear();
    jest.restoreAllMocks();
  });

  it('opens one connection for callers that arrive together', async () => {
    const [a, b] = await Promise.all([
      TenantConnectionManager.connect('db_a', config),
      TenantConnectionManager.connect('db_a', config),
    ]);
    expect(a).toBe(b);
    expect(await TenantConnectionManager.connect('db_a', config)).toBe(a);
    expect(initialize).toHaveBeenCalledTimes(1);
  });

  it('keeps tenants apart', async () => {
    const [a, b] = await Promise.all([
      TenantConnectionManager.connect('db_a', config),
      TenantConnectionManager.connect('db_b', config),
    ]);
    expect(a.options.database).toBe('db_a');
    expect(b.options.database).toBe('db_b');
  });

  it('tries again after a failure', async () => {
    initialize.mockRejectedValueOnce(new Error('down'));
    await expect(
      TenantConnectionManager.connect('db_a', config),
    ).rejects.toThrow('down');
    await expect(
      TenantConnectionManager.connect('db_a', config),
    ).resolves.toBeInstanceOf(DataSource);
  });
});
