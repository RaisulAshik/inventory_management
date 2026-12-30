import { MigrationInterface, QueryRunner } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { PERMISSIONS } from '../../../common/constants/permissions';

/**
 * What each default role was missing for the screens it already opens.
 *
 * Written out here rather than read from ROLE_PERMISSIONS: this must add only
 * these, not hand back older defaults an admin has since taken away, and it
 * must keep meaning the same thing when ROLE_PERMISSIONS next changes.
 */
export const ADDED_GRANTS: Readonly<Record<string, readonly string[]>> = {
  MANAGER: [
    'adjustments.approve',
    'adjustments.read',
    'grn.approve',
    'grn.qc',
    'grn.read',
    'hr.leave-requests.approve',
    'hr.leave-types.read',
    'orders.payment',
    'payment-methods.read',
    'purchase-returns.approve',
    'purchase-returns.read',
    'returns.approve',
    'returns.read',
    'returns.refund',
    'returns.update',
    'sales_orders.create',
    'tax.read',
    'transfers.approve',
    'transfers.read',
    'units.read',
  ],
  SALES: [
    // Granted by default for a while now, but tenants provisioned before that
    // never received it, and recording an order payment needs it.
    'orders.payment',
    'payment-methods.read',
    'sales_orders.create',
    'tax.read',
    'units.read',
    'warehouses.read',
  ],
  PURCHASE: [
    'grn.update',
    'locations.read',
    'purchase-returns.update',
    'tax.read',
    'units.read',
    'warehouses.read',
  ],
  WAREHOUSE: [
    'adjustments.update',
    'brands.read',
    'categories.read',
    'grn.update',
    'purchase-orders.read',
    'transfers.update',
    'units.read',
  ],
};

/** The Accountant role's permissions on the day it was introduced. */
export const ACCOUNTANT_GRANTS: readonly string[] = [
  'accounting.bank-accounts.read',
  'collections.create',
  'collections.read',
  'collections.update',
  'customer_dues.read',
  'customers.read',
  'dashboard.view',
  'orders.read',
  'payment-methods.read',
  'payment_reminders.create',
  'payment_reminders.read',
  'payment_reminders.update',
  'supplier_dues.read',
  'supplier_payments.create',
  'supplier_payments.read',
  'supplier_payments.update',
  'suppliers.read',
];

const ACCOUNTANT = 'ACCOUNTANT';
/** Used where the tenant already has a role of its own called ACCOUNTANT. */
const ACCOUNTANT_FALLBACK = 'ACCOUNTANT_DEFAULT';

/**
 * Gives the default roles the permissions they were missing, and adds an
 * Accountant role for customer collections and supplier payments.
 *
 * Runs once per tenant. The Accountant role is the marker: it is a system
 * role, which RolesService will neither delete nor re-code, so its presence
 * means this has been applied. Without a marker a startup would hand back
 * anything an admin had since removed. Roles a tenant created are untouched.
 */
export class CloseRolePermissionGaps1700000000019
  implements MigrationInterface
{
  name = 'CloseRolePermissionGaps1700000000019';

  /** Whether this tenant already has the default Accountant role. */
  public async isApplied(qr: QueryRunner): Promise<boolean> {
    const rows: unknown[] = await qr.query(
      `SELECT \`id\` FROM \`roles\`
       WHERE \`is_system\` = 1 AND \`role_code\` IN (?, ?)`,
      [ACCOUNTANT, ACCOUNTANT_FALLBACK],
    );
    return rows.length > 0;
  }

  public async up(qr: QueryRunner): Promise<void> {
    if (await this.isApplied(qr)) return;

    // The role goes in first. role_code is unique, so if two instances start
    // together the second fails here and adds nothing.
    const taken: unknown[] = await qr.query(
      `SELECT \`id\` FROM \`roles\` WHERE \`role_code\` = ?`,
      [ACCOUNTANT],
    );
    const accountant = taken.length > 0 ? ACCOUNTANT_FALLBACK : ACCOUNTANT;
    await qr.query(
      `INSERT INTO \`roles\`
         (\`id\`, \`role_code\`, \`role_name\`, \`description\`, \`is_system\`, \`is_active\`)
       VALUES (?, ?, ?, ?, 1, 1)`,
      [
        uuidv4(),
        accountant,
        accountant === ACCOUNTANT ? 'Accountant' : 'Accountant (default)',
        'Customer collections and supplier payments',
      ],
    );

    const grants: Array<[string, readonly string[]]> = [
      ...Object.entries(ADDED_GRANTS),
      [accountant, ACCOUNTANT_GRANTS],
    ];

    // A tenant that never ran 012 may lack some of these codes altogether, and
    // a grant for a missing code would be dropped without a word.
    const needed = [...new Set(grants.flatMap(([, codes]) => codes))];
    for (const code of needed) {
      const perm = PERMISSIONS.find((p) => p.code === code);
      if (!perm) throw new Error(`'${code}' is not in the permission catalogue`);
      await qr.query(
        `INSERT IGNORE INTO \`permissions\`
           (\`id\`, \`permission_code\`, \`permission_name\`, \`module\`, \`description\`)
         VALUES (?, ?, ?, ?, ?)`,
        [uuidv4(), perm.code, perm.name, perm.module, perm.name],
      );
    }
    // ADMIN holds the whole catalogue, so it gets any code just added.
    grants.push(['ADMIN', needed]);

    for (const [roleCode, codes] of grants) {
      await qr.query(
        `INSERT IGNORE INTO \`role_permissions\` (\`id\`, \`role_id\`, \`permission_id\`)
         SELECT UUID(), r.\`id\`, p.\`id\`
         FROM \`roles\` r
         JOIN \`permissions\` p
           ON p.\`permission_code\` IN (${codes.map(() => '?').join(', ')})
         WHERE r.\`role_code\` = ? AND r.\`is_system\` = 1`,
        [...codes, roleCode],
      );
    }
  }

  public async down(): Promise<void> {
    // Deliberately a no-op: by now there is no telling these grants from ones
    // an admin made, and people may hold the Accountant role.
  }
}
