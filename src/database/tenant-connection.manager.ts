import { Injectable, Scope, Inject, OnModuleDestroy } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DataSource, Repository, EntityTarget, ObjectLiteral } from 'typeorm';
import { Request } from 'express';

// Import all tenant entities
import * as TenantEntities from '@entities/tenant';

interface TenantRequest extends Request {
  tenantId?: string;
  tenantDatabase?: string;
}

@Injectable({ scope: Scope.REQUEST })
export class TenantConnectionManager implements OnModuleDestroy {
  private static connectionPool: Map<string, DataSource> = new Map();
  private static opening: Map<string, Promise<DataSource>> = new Map();
  private currentDataSource: DataSource | null = null;

  constructor(
    @Inject(REQUEST) private readonly request: TenantRequest,
    private readonly configService: ConfigService,
  ) {}

  async onModuleDestroy() {
    // Connection cleanup is handled at the pool level
  }

  /**
   * Get or create a DataSource for the current tenant
   */
  async getDataSource(): Promise<DataSource> {
    if (this.currentDataSource?.isInitialized) {
      return this.currentDataSource;
    }

    const tenantDatabase = this.request.tenantDatabase;

    if (!tenantDatabase) {
      throw new Error('Tenant database not set in request context');
    }

    this.currentDataSource = await TenantConnectionManager.connect(
      tenantDatabase,
      this.configService,
    );
    return this.currentDataSource;
  }

  /**
   * Get the pooled DataSource for a tenant database, opening it if needed.
   * Static so singleton guards can use it.
   *
   * Callers that arrive while it is still opening share the one attempt.
   * Each opening its own would leave all but the last connected but unused.
   */
  static async connect(
    databaseName: string,
    config: ConfigService,
  ): Promise<DataSource> {
    const pooled = TenantConnectionManager.getPooledDataSource(databaseName);
    if (pooled) return pooled;

    let opening = TenantConnectionManager.opening.get(databaseName);
    if (!opening) {
      opening = TenantConnectionManager.open(databaseName, config).finally(() =>
        TenantConnectionManager.opening.delete(databaseName),
      );
      TenantConnectionManager.opening.set(databaseName, opening);
    }
    return opening;
  }

  private static async open(
    databaseName: string,
    config: ConfigService,
  ): Promise<DataSource> {
    const dataSource = new DataSource({
      type: 'mysql',
      host: config.get<string>('TENANT_DB_HOST', 'localhost'),
      port: config.get<number>('TENANT_DB_PORT', 3306),
      username: config.get<string>('TENANT_DB_USERNAME', 'root'),
      password: config.get<string>('TENANT_DB_PASSWORD', ''),
      database: databaseName,
      entities: Object.values(TenantEntities).filter(
        (entity) => typeof entity === 'function',
      ),
      synchronize: false,
      logging: config.get<string>('NODE_ENV') === 'development',
      timezone: '+06:00',
      charset: 'utf8mb4',
      connectTimeout: 20000,
      extra: {
        connectionLimit: 5,
        connectTimeout: 20000,
        waitForConnections: true,
        queueLimit: 0,
      },
    });

    await dataSource.initialize();
    TenantConnectionManager.connectionPool.set(databaseName, dataSource);
    return dataSource;
  }

  /**
   * Get a repository for an entity
   */
  async getRepository<T extends ObjectLiteral>(
    entity: EntityTarget<T>,
  ): Promise<Repository<T>> {
    const dataSource = await this.getDataSource();
    return dataSource.getRepository<T>(entity);
  }

  /**
   * Get the current tenant ID
   */
  getTenantId(): string | undefined {
    return this.request.tenantId;
  }

  /**
   * Get the current tenant database name
   */
  getTenantDatabase(): string | undefined {
    return this.request.tenantDatabase;
  }

  /**
   * Look up an initialized DataSource from the pool by database name.
   * Returns null if no live connection exists yet (caller should fail-open).
   * Used by singleton guards that cannot inject request-scoped services.
   */
  static getPooledDataSource(databaseName: string): DataSource | null {
    const ds = TenantConnectionManager.connectionPool.get(databaseName);
    return ds?.isInitialized ? ds : null;
  }

  /**
   * Close a specific tenant connection
   */
  static async closeConnection(databaseName: string): Promise<void> {
    const connection = TenantConnectionManager.connectionPool.get(databaseName);
    if (connection?.isInitialized) {
      await connection.destroy();
      TenantConnectionManager.connectionPool.delete(databaseName);
    }
  }

  /**
   * Close all tenant connections
   */
  static async closeAllConnections(): Promise<void> {
    for (const [, connection] of TenantConnectionManager.connectionPool) {
      if (connection.isInitialized) {
        await connection.destroy();
      }
    }
    TenantConnectionManager.connectionPool.clear();
  }

  /**
   * Get connection pool statistics
   */
  static getPoolStats(): { totalConnections: number; databases: string[] } {
    return {
      totalConnections: TenantConnectionManager.connectionPool.size,
      databases: Array.from(TenantConnectionManager.connectionPool.keys()),
    };
  }
}
