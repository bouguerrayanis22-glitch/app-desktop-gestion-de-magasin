import type { UserRole } from './auth'

export type Permission =
  | 'sales:write'
  | 'products:read'
  | 'products:write'
  | 'products:cost:read'
  | 'purchases:write'
  | 'purchases:cancel'
  | 'cash:close'
  | 'stock:write'
  | 'finance:read'
  | 'employees:write'
  | 'contacts:write'
  | 'expenses:write'
  | 'settings:write'

const rolePermissions: Record<UserRole, ReadonlySet<Permission>> = {
  ADMIN: new Set([
    'sales:write',
    'products:read',
    'products:write',
    'products:cost:read',
    'purchases:write',
    'purchases:cancel',
    'cash:close',
    'stock:write',
    'finance:read',
    'employees:write',
    'contacts:write',
    'expenses:write',
    'settings:write',
  ]),
  CASHIER: new Set(['sales:write', 'products:read', 'cash:close']),
  STOCK_MANAGER: new Set([
    'products:read',
    'products:write',
    'products:cost:read',
    'purchases:write',
    'stock:write',
  ]),
}

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return rolePermissions[role].has(permission)
}

export function requirePermission(role: UserRole, permission: Permission): void {
  if (!hasPermission(role, permission)) {
    throw new Error('Accès refusé : autorisation insuffisante.')
  }
}
