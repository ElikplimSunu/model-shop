// What the roles are, for the pages as well as the server. Who has which: lib/people.ts.
export type Role = 'view' | 'edit' | 'admin';
export const ROLES: Record<Role, string> = { view: 'View', edit: 'Edit', admin: 'Admin' };
const RANK = { none: 0, view: 1, edit: 2, admin: 3 };
export const isRole = (r: unknown): r is Role => typeof r === 'string' && Object.hasOwn(ROLES, r);
export const atLeast = (has: Role | 'none' | null | undefined, need: Role) => RANK[has ?? 'none'] >= RANK[need];
