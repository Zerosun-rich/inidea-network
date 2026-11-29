// Who may do what. Every admin API names the permission it needs; cost fields are removed for roles without cost:view.
export const ROLE_LABEL = { owner: 'เจ้าของ', admin: 'ผู้จัดการ', sales: 'ฝ่ายขาย', stock: 'คลังสินค้า', tech: 'ช่าง' };

const ALL = ['dash:view', 'leads:view', 'leads:edit', 'crm:view', 'crm:edit', 'projects:pick', 'stock:view', 'cost:view', 'price:view',
  'stock:receive', 'products:edit', 'req:create', 'req:approve', 'req:issue', 'req:all', 'quotes:view', 'quotes:edit',
  'portfolio:edit', 'team:view', 'users:manage', 'settings:edit', 'audit:view', 'export:sheet', 'exec:view'];
// 'team:lead' is not a role right: an account gets it while its employee is a หัวหน้า (see auth.js sessionFor)

export const ROLE_PERMS = {
  owner: ALL,
  admin: ALL.filter(p => p !== 'users:manage'),
  // sales: customers, projects, quotations and selling prices — never purchase cost
  sales: ['dash:view', 'leads:view', 'leads:edit', 'crm:view', 'crm:edit', 'projects:pick', 'stock:view', 'price:view', 'quotes:view', 'quotes:edit', 'team:view'],
  // stock keeper: receive goods (with cost), issue approved requisitions, keep the product list
  stock: ['dash:view', 'projects:pick', 'stock:view', 'cost:view', 'stock:receive', 'products:edit', 'req:create', 'req:issue', 'req:all', 'team:view'],
  // technician: ask for materials for a job and see how much is in stock — no prices, no costs
  tech: ['dash:view', 'projects:pick', 'stock:view', 'req:create']
};

export function permsFor(role) { return new Set(ROLE_PERMS[role] || []); }

/** Drop the fields a user may not see (cost, selling price) from a row or list of rows — nested rows (movements, lines) too. */
const COST_FIELDS = ['cost_ref', 'unit_cost', 'stock_value', 'cost_total', 'margin', 'last_cost'];
export function strip(rows, perms) {
  const hideCost = !perms.has('cost:view'), hidePrice = !perms.has('price:view');
  const one = (r, depth = 0) => {
    if (!r || typeof r !== 'object' || depth > 4) return r;
    if (Array.isArray(r)) return r.map(x => one(x, depth + 1));
    const o = {};
    for (const [k, v] of Object.entries(r)) {
      if (hideCost && COST_FIELDS.includes(k)) continue;
      if (hidePrice && k === 'price_ref') continue;
      o[k] = v && typeof v === 'object' ? one(v, depth + 1) : v;
    }
    return o;
  };
  return one(rows);
}
