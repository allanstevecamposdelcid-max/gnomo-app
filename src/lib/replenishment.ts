/** Read-only restock estimates for actual blank/base stock. Never writes inventory. */
export type BaseProduct = { id: string; name: string; stock: number; cost: number; active: boolean; base_product_id: string | null; sku?: string | null };
export type DemandItem = { id: string; product_id: string | null; stock_product_id: string | null; qty: number };
export type DemandSale = { id: string; status: string; created_at: string; sale_items: DemandItem[] };
export type Settings = { leadDays: number; coverDays: number; reserve: number; incoming: Record<string, number> };
export const DEFAULT_SETTINGS: Settings = { leadDays: 7, coverDays: 30, reserve: 3, incoming: {} };
const DAY = 86_400_000;
const activeStatuses = new Set(['pendiente', 'enviado', 'entregado']);
const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const validNumber = (n: number) => Number.isFinite(Number(n)) ? Number(n) : 0;
const whole = (n: number) => Math.max(0, Math.floor(validNumber(n)));
const bounded = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, whole(n)));

function explicitBlank(name: string) {
  const n = normalize(name);
  return /\b(lis[oa]s?|base|blank|compartid[oa]s?|sin (?:diseno|estampado))\b/.test(n) && /playera|camiseta|manga|oversize|boxy|compresion|sueter|hoodie|pantalon|short|pants|jogger/.test(n);
}

export type RestockRow = { id: string; name: string; sku: string | null; stock: number; cost: number; designs: number; sold30: number; sold14: number; delivered: number; pending: number; rate: number; incoming: number; reorderPoint: number; target: number; suggested: number; coverageDays: number | null; orderInDays: number | null; status: 'pedir' | 'pronto' | 'cubierto' | 'sin_movimiento' };

export function calculateRestock(products: BaseProduct[], sales: DemandSale[], settings: Settings, now = Date.now()) {
  const productMap = new Map(products.map(p => [p.id, p]));
  const linked = new Map<string, number>();
  // All historical links establish which SKU is a base; active links supply the active-design count.
  const knownBases = new Set<string>();
  for (const p of products) if (p.base_product_id) {
    knownBases.add(p.base_product_id);
    if (p.active) linked.set(p.base_product_id, (linked.get(p.base_product_id) ?? 0) + 1);
  }
  for (const s of sales) for (const l of s.sale_items ?? []) {
    if (l.stock_product_id && l.product_id && l.stock_product_id !== l.product_id) knownBases.add(l.stock_product_id);
  }
  const bases = products.filter(p => p.active && !p.base_product_id && (knownBases.has(p.id) || explicitBlank(p.name)));
  const baseIds = new Set(bases.map(p => p.id));
  const demand = new Map<string, { sold30: number; sold14: number; delivered: number; pending: number }>();
  const seen = new Set<string>();
  let unmatched = 0;
  for (const sale of sales) {
    const time = new Date(sale.created_at).getTime();
    if (!activeStatuses.has(sale.status) || !Number.isFinite(time) || time < now - 30 * DAY || time > now) continue;
    for (const item of sale.sale_items ?? []) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const qty = whole(item.qty);
      if (!qty) continue;
      const product = item.product_id ? productMap.get(item.product_id) : undefined;
      // Prefer the actual SKU charged at the moment of sale, even if current links changed.
      const stockId = item.stock_product_id ?? product?.base_product_id ?? item.product_id;
      if (!stockId || !baseIds.has(stockId)) {
        if ((product?.base_product_id && !baseIds.has(product.base_product_id)) || !stockId || !productMap.has(stockId)) unmatched += qty;
        continue;
      }
      const d = demand.get(stockId) ?? { sold30: 0, sold14: 0, delivered: 0, pending: 0 };
      d.sold30 += qty;
      if (time >= now - 14 * DAY) d.sold14 += qty;
      if (sale.status === 'entregado') d.delivered += qty;
      else d.pending += qty;
      demand.set(stockId, d);
    }
  }
  const lead = bounded(settings.leadDays, 1, 60);
  const cover = bounded(settings.coverDays, 7, 90);
  const reserve = bounded(settings.reserve, 0, 30);
  const rows: RestockRow[] = bases.map(p => {
    const d = demand.get(p.id) ?? { sold30: 0, sold14: 0, delivered: 0, pending: 0 };
    const rate = Math.max(d.sold30 / 30, d.sold14 / 14);
    const stock = Math.trunc(validNumber(p.stock));
    const incoming = whole(settings.incoming[p.id] ?? 0);
    const position = stock + incoming;
    // Reserve is safety stock, not a blanket purchase for slow/non-selling variants.
    const reorderPoint = rate > 0 ? Math.ceil(rate * lead) + reserve : reserve;
    const target = rate > 0 ? Math.ceil(rate * (lead + cover)) + reserve : 0;
    const orderInDays = rate > 0 ? Math.max(0, Math.floor((position - reorderPoint) / rate)) : null;
    const suggested = rate > 0 && position <= reorderPoint ? Math.max(0, target - position) : 0;
    const status = !rate ? 'sin_movimiento' : suggested > 0 ? 'pedir' : (orderInDays ?? Infinity) <= 7 ? 'pronto' : 'cubierto';
    return { id: p.id, name: p.name, sku: p.sku ?? null, stock, cost: Math.max(0, validNumber(p.cost)), designs: linked.get(p.id) ?? 0, ...d, rate, incoming, reorderPoint, target, suggested, coverageDays: rate ? Math.floor(Math.max(0, stock) / rate) : null, orderInDays, status };
  });
  const rank = { pedir: 0, pronto: 1, cubierto: 2, sin_movimiento: 3 };
  rows.sort((a, b) => rank[a.status] - rank[b.status] || (a.status === 'sin_movimiento' && b.status === 'sin_movimiento' ? a.stock - b.stock : (a.orderInDays ?? Infinity) - (b.orderInDays ?? Infinity)) || b.suggested - a.suggested || a.name.localeCompare(b.name, 'es'));
  return { rows, unmatched, units: rows.reduce((n,r) => n + r.suggested, 0), budget: rows.reduce((n,r) => n + r.suggested * r.cost, 0), missingCostUnits: rows.reduce((n,r) => n + (r.cost > 0 ? 0 : r.suggested), 0), due: rows.filter(r => r.status === 'pedir').length };
}

export type Season = { date: string; name: string; advice: string };
const iso = (d: Date) => d.toISOString().slice(0,10);
function easter(y: number) {
  const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),month=Math.floor((h+l-7*m+114)/31),day=(h+l-7*m+114)%31+1;
  return new Date(Date.UTC(y,month-1,day));
}
export function upcomingSeasons(now = Date.now()): Season[] {
  const local = new Date(now - 6 * 3600_000); // Guatemala UTC−6
  const today = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
  const result: Season[] = [];
  const add = (d: Date, name: string, advice: string) => {
    if (d.getTime() >= today.getTime() && d.getTime() <= today.getTime() + 90*DAY) result.push({ date: iso(d), name, advice });
  };
  for(let y=today.getUTCFullYear();y<=today.getUTCFullYear()+1;y++) {
    const date=(m:number,d:number)=>new Date(Date.UTC(y,m-1,d));
    add(date(1,10), 'Inicio de año · gym y básicos', 'Revisá compresión, playeras lisas y ropa deportiva. Priorizá las tallas con más ventas y no compres a ciegas.');
    add(date(2,14), 'Día del Cariño', 'Prepará básicos negros y blancos para combinaciones o diseños de pareja. Revisá el historial antes de aumentar cantidades.');
    add(date(3,1), 'Verano y temporada de calor', 'Priorizá playeras ligeras, oversize/semi-oversize y ropa deportiva; evitá sobreinventario de suéteres si su rotación baja.');
    add(new Date(easter(y).getTime()-7*DAY), 'Semana Santa', 'Revisá básicos frescos y prendas deportivas. Confirmá con el fabricante sus días de cierre y anticipá el pedido.');
    add(date(5,10), 'Día de la Madre', 'Revisá prendas ligadas a regalos y básicos versátiles, con cantidades moderadas.');
    add(date(6,17), 'Día del Padre', 'Revisá playeras básicas, compresión y diseños que ya se hayan vendido bien.');
    add(date(7,1), 'Temporada de lluvias', 'Revisá manga larga y suéteres solo si las ventas recientes justifican reposición.');
    add(date(9,15), 'Día de la Independencia', 'Prepará diseños y básicos con margen para producción, sin sustituir las ventas reales.');
    const nov=date(11,1); const friday=1+(5-nov.getUTCDay()+7)%7+21;
    add(date(11,friday), 'Black Friday', 'Revisá las prendas más vendidas 4 semanas antes y separá presupuesto de reposición de publicidad.');
    add(date(12,24), 'Navidad y fin de año', 'Revisá básicos, manga larga y hoodies de mayor rotación; coordiná tiempos y cierres del fabricante.');
  }
  return result.sort((a,b)=>a.date.localeCompare(b.date));
}
