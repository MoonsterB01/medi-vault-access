export function isPurchasablePlan(plan: { is_active?: boolean } | null): boolean {
  return plan?.is_active === true;
}