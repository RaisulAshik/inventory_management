// src/app.module.ts
import {
  Module,
  MiddlewareConsumer,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  APP_GUARD,
  APP_FILTER,
  APP_INTERCEPTOR,
  DiscoveryModule,
} from '@nestjs/core';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';

// Configuration
import { configuration } from '@config/configuration';
import { validationSchema } from '@config/validation.schema';

// Database
import { DatabaseModule } from '@database/database.module';
import { getMasterDbConfig } from '@database/master-db.config';

// Common
import { JwtAuthGuard } from '@common/guards/jwt-auth.guard';
import { PermissionsGuard } from '@common/guards/permissions.guard';
import { TenantGuard } from '@common/guards/tenant.guard';
import { HttpExceptionFilter } from '@common/filters/http-exception.filter';
import { TransformInterceptor } from '@common/interceptors/transform.interceptor';
import { LoggingInterceptor } from '@common/interceptors/logging.interceptor';
import { PriceVisibilityInterceptor } from '@common/interceptors/price-visibility.interceptor';
import { TenantMiddleware } from '@common/middleware/tenant.middleware';
import { LoggingMiddleware } from '@common/middleware/logger.middleware';
import { PermissionsCatalogueValidator } from '@common/permissions-catalogue.validator';

// Modules
import { AuthModule } from '@modules/auth/auth.module';
import { UsersModule } from '@modules/users/users.module';
import { InventoryModule } from '@modules/inventory/inventory.module';
import { WarehouseModule } from '@modules/warehouse/warehouse.module';
import { SalesModule } from '@modules/sales/sales.module';
import { PurchasingModule } from '@modules/purchasing/purchasing.module';
import { DashboardModule } from '@modules/dashboard/dashboard.module';
import { MasterModule } from '@modules/master/master.module';
import { AdminAuthModule } from '@modules/admin-auth/admin-auth.module';
import { CustomerGroupsModule } from './modules/customer-group';
import { QuotationsModule } from './modules/quotations/quotations.module';
import { AccountingModule } from '@modules/accounting/accounting.module';
import { FinancialModule } from '@modules/due-management/financial.module';
import { SettingsModule } from '@modules/settings/settings.module';
import { ProfileModule } from '@modules/settings/profile/profile.module';
import { ExpensesModule } from '@modules/expenses/expenses.module';
import { HrModule } from '@modules/hr/hr.module';
import { RolesModule } from '@modules/roles/roles.module';

@Module({
  imports: [
    // Configuration
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validationSchema,
      envFilePath: ['.env.local', '.env'],
    }),

    // Rate limiting
    ThrottlerModule.forRoot([
      {
        name: 'short',
        ttl: 1000,
        limit: 10,
      },
      {
        name: 'medium',
        ttl: 10000,
        limit: 50,
      },
      {
        name: 'long',
        ttl: 60000,
        limit: 200,
      },
    ]),

    // Scheduled tasks
    ScheduleModule.forRoot(),

    // Master database connection
    TypeOrmModule.forRootAsync({
      name: 'master',
      imports: [ConfigModule],
      useFactory: getMasterDbConfig,
      inject: [ConfigService],
    }),

    // Database module for tenant connections
    DatabaseModule,

    // Lets PermissionsCatalogueValidator walk the registered controllers
    DiscoveryModule,

    // Feature modules
    AdminAuthModule, // Master DB - Admin Authentication
    MasterModule, // Master DB - SaaS Admin (Plans, Tenants)
    AuthModule, // Tenant DB - Tenant User Authentication
    UsersModule, // Tenant DB
    InventoryModule, // Tenant DB
    WarehouseModule, // Tenant DB
    SalesModule, // Tenant DB
    PurchasingModule, // Tenant DB
    DashboardModule, // Tenant DB
    CustomerGroupsModule, // Tenant DB
    QuotationsModule, // Tenant DB
    AccountingModule, // Tenant DB
    FinancialModule, // Tenant DB - Due Management
    SettingsModule, // Tenant DB - Tenant Settings
    ProfileModule, // Master DB - Tenant Self-Service Profile
    ExpensesModule, // Tenant DB - Expenses
    HrModule, // Tenant DB - Human Resources
    RolesModule, // Tenant DB - Roles & Permissions Management
  ],
  providers: [
    // Refuses to boot if a route is guarded by an ungrantable permission
    PermissionsCatalogueValidator,

    // Global guards (order matters!)
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: TenantGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
    // Global filters
    {
      provide: APP_FILTER,
      useClass: HttpExceptionFilter,
    },
    // Global interceptors
    {
      provide: APP_INTERCEPTOR,
      useClass: TransformInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: LoggingInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: PriceVisibilityInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(LoggingMiddleware, TenantMiddleware)
      .exclude(
        // ===============================================
        // ADMIN ROUTES (Master DB - No tenant required)
        // ===============================================
        { path: 'admin/(.*)', method: RequestMethod.ALL },
        { path: 'v1/admin/(.*)', method: RequestMethod.ALL },
        { path: 'api/v1/admin/(.*)', method: RequestMethod.ALL },

        // ===============================================
        // MASTER MODULE ROUTES (Master DB - No tenant required)
        // ===============================================
        { path: 'master/(.*)', method: RequestMethod.ALL },
        { path: 'v1/master/(.*)', method: RequestMethod.ALL },
        { path: 'api/v1/master/(.*)', method: RequestMethod.ALL },

        // NOTE: Auth routes (login, register, etc.) are NOT excluded here.
        // They need tenant context to query the correct tenant DB.
        // JWT guard skips them via @Public() decorator.

        // ===============================================
        // UTILITY ROUTES
        // ===============================================
        { path: 'health', method: RequestMethod.GET },
        { path: 'docs', method: RequestMethod.GET },
        { path: 'docs/(.*)', method: RequestMethod.ALL },
        { path: 'api-json', method: RequestMethod.GET },
      )
      .forRoutes('*');
  }
}
