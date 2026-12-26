import type { AppRole } from './types';

export const ALL_APP_ROLES: readonly AppRole[] = [
  'boss',
  'admin',
  'sales_manager',
  'sales',
  'cs',
  'finance',
] as const;

export type WorkspacePanel = 'boss' | 'admin' | 'sales';

export function isTopAdmin(role: AppRole | null | undefined): boolean {
  return role === 'boss' || role === 'admin';
}

export function isManager(role: AppRole | null | undefined): boolean {
  return role === 'boss' || role === 'admin' || role === 'sales_manager';
}

export function canClaimPool(role: AppRole | null | undefined): boolean {
  return role === 'boss' || role === 'admin' || role === 'sales_manager' || role === 'sales';
}

export function canDeletePool(role: AppRole | null | undefined): boolean {
  return isManager(role);
}

export function canDeletePoolCustomer(role: AppRole | null | undefined): boolean {
  return isManager(role);
}

export function canFinanceAccess(role: AppRole | null | undefined): boolean {
  return role === 'boss' || role === 'admin' || role === 'sales_manager' || role === 'finance';
}

export function canGroupOps(role: AppRole | null | undefined): boolean {
  return role === 'boss' || role === 'admin' || role === 'sales_manager' || role === 'cs';
}

export function getWorkspacePanel(role: AppRole | null | undefined): WorkspacePanel {
  if (role === 'boss') return 'boss';
  if (role === 'admin') return 'admin';
  return 'sales';
}
