import { isControlPlanePermission } from '@common/constants/permissions';
import { PERMISSIONS_KEY } from '@common/decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '@common/decorators/public.decorator';
import { PlansController } from './plans/plans.controller';
import { SubscriptionsController } from './subcriptions/subscriptions.controller';
import { SystemSettingsController } from './system-settings/system-settings.controller';
import { TenantsController } from './tenants/tenants.controller';

/**
 * A 'master.*' code is what makes PermissionsGuard ask for the platform admin.
 * A route here without one would be open to every signed-in user.
 */
describe('master routes', () => {
  const routes = [
    PlansController,
    SubscriptionsController,
    SystemSettingsController,
    TenantsController,
  ].flatMap((controller) =>
    Object.entries(Object.getOwnPropertyDescriptors(controller.prototype))
      .filter(([name]) => name !== 'constructor')
      .filter(([, d]) => Reflect.hasMetadata('path', d.value ?? {}))
      .map(([name, d]) => [`${controller.name}.${name}`, d.value] as const),
  );

  it('finds them', () => expect(routes.length).toBeGreaterThan(30));

  it.each(routes)('%s is public or for the platform admin', (_name, route) => {
    const codes: string[] = Reflect.getMetadata(PERMISSIONS_KEY, route) ?? [];
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, route) === true ||
        codes.some(isControlPlanePermission),
    ).toBe(true);
  });
});
