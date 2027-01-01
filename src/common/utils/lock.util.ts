import { BadRequestException } from '@nestjs/common';
import { EntityManager, EntityTarget, FindOptionsWhere } from 'typeorm';

/**
 * Lock a document inside a transaction and check its status again.
 *
 * The status check made before the transaction lets two simultaneous requests
 * (a double click) both through, and both would then move the stock. The
 * second one waits here, sees the new status and is refused.
 */
export async function lockInStatus<T extends { id: string; status: string }>(
  manager: EntityManager,
  entity: EntityTarget<T>,
  id: string,
  allowed: T['status'][],
  message: string,
): Promise<void> {
  const locked = await manager.getRepository(entity).findOne({
    where: { id } as FindOptionsWhere<T>,
    lock: { mode: 'pessimistic_write' },
  });
  if (!locked || !allowed.includes(locked.status)) {
    throw new BadRequestException(message);
  }
}
