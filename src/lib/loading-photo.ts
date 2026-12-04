/**
 * Rules of the "goods loaded onto the vehicle" photo, shared by the server
 * (src/lib/services/delivery.ts) and the browser components so both enforce
 * and display exactly the same thing. No server-only imports here.
 */
import type { Role } from '@/lib/types';

export const LOADING_PHOTO_TITLE = 'Yuk avtomobilga ortilganini tasdiqlovchi rasm';

/** Shown whenever the order has no valid loading photo. */
export const LOADING_PHOTO_REQUIRED_MESSAGE = 'Yuk avtomobilga ortilganini tasdiqlovchi rasm yuklanmagan. Davom etish uchun rasm joylashtiring.';

/** Delivery statuses that mean the goods are on the vehicle. */
export const LOADED_STATUSES = ['loaded', 'dispatched', 'in_transit'] as const;

export const VERIFICATION_LABELS: Record<string, string> = {
  pending: 'Tekshirilmagan',
  verified: 'Tasdiqlangan',
  rejected: 'Rad etilgan',
};

/** Roles that may remove or replace somebody else's loading photo. */
export const SUPERVISOR_ROLES: readonly Role[] = ['super_admin', 'director', 'sales_manager', 'warehouse_manager'];

export interface LoadingPhotoActor {
  userId: string;
  role: string;
  permissions: string[];
}

/**
 * A loading photo may be replaced or deleted by a supervisor at any time, and
 * by the employee who uploaded it only while it has not been reviewed yet and
 * the goods have not left on the vehicle.
 */
export function canModifyLoadingPhoto(
  row: { uploaded_by: string | null; verification_status: string },
  deliveryStatus: string,
  actor: LoadingPhotoActor,
): boolean {
  const supervisor = SUPERVISOR_ROLES.includes(actor.role as Role) || actor.permissions.includes('evidence.verify');
  if (supervisor) return true;
  const notYetLoaded = !(LOADED_STATUSES as readonly string[]).includes(deliveryStatus) && deliveryStatus !== 'delivered';
  return row.uploaded_by === actor.userId && row.verification_status === 'pending' && notYetLoaded;
}
