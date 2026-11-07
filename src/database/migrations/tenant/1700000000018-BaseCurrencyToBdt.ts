import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Makes BDT the base currency of a tenant database.
 *
 * Every `currency` column was created with `DEFAULT 'INR'`, inherited from the
 * provisioning script, and several code paths fell back to 'INR' as well.
 * Anything saved without an explicit currency therefore came out in rupees —
 * quotations always, since their form had no currency field, and orders
 * raised while the order forms still defaulted to INR. Some codes were also
 * stored in lower case ('inr'), and documents print the stored code as-is.
 *
 * The owner confirmed (2026-11-05) that nothing in this business has ever
 * really been priced in rupees, so every INR here is a mislabel — on orders,
 * quotations, customers and suppliers, and on the returns, payments and
 * accounting entries raised from them. Only the code changes; amounts are
 * never converted.
 *
 * Three steps:
 *  1. One spelling per code: 'inr' and ' bdt' become 'INR' and 'BDT'.
 *  2. INR becomes BDT, in every `currency` column of the tenant.
 *  3. Repoint the column defaults at BDT.
 *
 * Steps 1–2 run only while some column still defaults to INR, which is what
 * marks a tenant this has not yet run on. Step 3 removes that marker, so a
 * record deliberately priced in rupees afterwards is never rewritten — and
 * so this is safe to run again, which TenantSchemaBootstrap does on every
 * startup.
 */
export class BaseCurrencyToBdt1700000000018 implements MigrationInterface {
  name = 'BaseCurrencyToBdt1700000000018';

  /** Columns named `currency` whose default is still the given code. */
  private async currencyColumnsDefaulting(
    qr: QueryRunner,
    code: string,
  ): Promise<Array<{ table: string; column: string; type: string; nullable: string }>> {
    return qr.query(
      `SELECT TABLE_NAME AS \`table\`,
              COLUMN_NAME AS \`column\`,
              COLUMN_TYPE AS \`type\`,
              IS_NULLABLE AS \`nullable\`
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND COLUMN_NAME = 'currency'
         AND COLUMN_DEFAULT = ?`,
      [code],
    );
  }

  /** Every base table with a `currency` column; views are left out. */
  private async currencyTables(qr: QueryRunner): Promise<string[]> {
    const rows: Array<{ table: string }> = await qr.query(
      `SELECT c.TABLE_NAME AS \`table\`
       FROM information_schema.COLUMNS c
       JOIN information_schema.TABLES t
         ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
       WHERE c.TABLE_SCHEMA = DATABASE()
         AND c.COLUMN_NAME = 'currency'
         AND t.TABLE_TYPE = 'BASE TABLE'`,
    );
    return rows.map((r) => r.table);
  }

  /**
   * MODIFY rewrites the whole column definition, so the existing type and
   * nullability are carried over — dropping either would silently widen or
   * narrow the column.
   */
  private async repointDefault(
    qr: QueryRunner,
    col: { table: string; column: string; type: string; nullable: string },
    to: string,
  ): Promise<void> {
    const nullClause = col.nullable === 'YES' ? 'NULL' : 'NOT NULL';
    await qr.query(
      `ALTER TABLE \`${col.table}\`
         MODIFY COLUMN \`${col.column}\` ${col.type} ${nullClause} DEFAULT ?`,
      [to],
    );
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    const inrDefaults = await this.currencyColumnsDefaulting(queryRunner, 'INR');

    if (inrDefaults.length > 0) {
      // ── 1–2. normalise every code, and relabel INR as BDT ───────────────
      // One statement per table does both; rows already right are skipped.
      for (const table of await this.currencyTables(queryRunner)) {
        await queryRunner.query(
          `UPDATE \`${table}\`
           SET \`currency\` = IF(UPPER(TRIM(\`currency\`)) = 'INR', 'BDT',
                                 UPPER(TRIM(\`currency\`)))
           WHERE \`currency\` IS NOT NULL
             AND (BINARY \`currency\` <> UPPER(TRIM(\`currency\`))
                  OR UPPER(TRIM(\`currency\`)) = 'INR')`,
        );
      }
    }

    // ── 3. the defaults, last: they are what gates the steps above ────────
    for (const col of inrDefaults) {
      await this.repointDefault(queryRunner, col, 'BDT');
    }
  }

  /**
   * Puts the defaults back. The rows are left in BDT: by now they have been
   * read, printed and possibly carried into later documents at that
   * currency, and flipping them back to a price nobody quoted would be worse
   * than leaving them correct.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    const columns = await this.currencyColumnsDefaulting(queryRunner, 'BDT');
    for (const col of columns) {
      await this.repointDefault(queryRunner, col, 'INR');
    }
  }
}
