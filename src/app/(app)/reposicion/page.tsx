"use client";

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Boxes, CalendarDays, Check, Clipboard, RefreshCw, ShoppingBasket, SlidersHorizontal } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { BaseProduct, DemandSale, Settings, RestockRow, DEFAULT_SETTINGS, calculateRestock, upcomingSeasons } from '@/lib/replenishment';

const STORAGE_KEY = 'gnomo-reposicion-v1';
const money = (n: number) => 'Q' + n.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const statusLabels = { pedir: 'Pedir ahora', pronto: 'Pedir pronto', cubierto: 'Suficiente', sin_movimiento: 'Sin ventas recientes' };
const statusColors = { pedir: 'badge-red', pronto: 'badge-orange', cubierto: 'badge-green', sin_movimiento: '' };

async function fetchProducts(): Promise<BaseProduct[]> {
  const result: BaseProduct[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from('products').select('id,name,sku,stock,cost,active,base_product_id').order('id').range(offset, offset+499);
    if (error) throw new Error(error.message);
    result.push(...(data ?? []) as BaseProduct[]);
    if (!data || data.length < 500) return result;
  }
}
async function fetchSales(now: number): Promise<DemandSale[]> {
  const result: DemandSale[] = [];
  const since = new Date(now - 30 * 86_400_000).toISOString();
  for (let offset = 0; ; offset += 250) {
    // Read only fields relevant to stock; no customer data or financial sales details.
    const { data, error } = await supabase.from('sales').select('id,status,created_at,sale_items(id,product_id,stock_product_id,qty)').gte('created_at',since).lte('created_at',new Date(now).toISOString()).order('id').range(offset, offset+249);
    if (error) throw new Error(error.message);
    result.push(...(data ?? []) as DemandSale[]);
    if (!data || data.length < 250) return result;
  }
}

export default function ReposicionPage() {
  const [products, setProducts] = useState<BaseProduct[]>([]);
  const [sales,setSales] = useState<DemandSale[]>([]);
  const [settings,setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [ready,setReady] = useState(false);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [updated,setUpdated] = useState<number>(0);
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState<'todas'|'urgentes'>('todas');
  const [config,setConfig] = useState(false);
  const [copied,setCopied] = useState(false);
  const load = useCallback(async () => {
    const now = Date.now();
    setLoading(true); setError('');
    try {
      const [p,s] = await Promise.all([fetchProducts(),fetchSales(now)]);
      setProducts(p);setSales(s);setUpdated(now);
    } catch (err) { setError(err instanceof Error ? err.message : 'No se pudo consultar el inventario.'); }
    finally {setLoading(false);}
  },[]);
  useEffect(()=>{
    try {
      const raw=localStorage.getItem(STORAGE_KEY);
      if(raw){const next=JSON.parse(raw);setSettings({ ...DEFAULT_SETTINGS,...next,incoming:typeof next.incoming==='object'&&next.incoming ? next.incoming : {} });}
    } catch { /* Defaults if browser storage is not available. */ }
    setReady(true);void load();
  },[load]);
  useEffect(()=>{if(ready)try{localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));}catch{}},[ready,settings]);
  // Recalculate with real stock as sales are registered, including when the employee returns to this tab.
  useEffect(()=>{const focus=()=>{void load();};window.addEventListener('focus',focus);const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void load();},60_000);return()=>{window.removeEventListener('focus',focus);window.clearInterval(timer);};},[load]);
  const forecast=useMemo(()=>calculateRestock(products,sales,settings,updated||Date.now()),[products,sales,settings,updated]);
  const seasons=useMemo(()=>upcomingSeasons(updated||Date.now()),[updated]);
  const visible=forecast.rows.filter(r=>(filter==='todas'||r.status==='pedir'||r.status==='pronto')&&`${r.name} ${r.sku??''}`.toLowerCase().includes(query.toLowerCase()));
  const near=forecast.rows.filter(r=>r.status==='pronto').length;
  const safe=updated>0&&!loading&&!error;
  function updateIncoming(id:string,value:string){const n=Math.max(0, Math.floor(Number(value)||0));setSettings(prev=>({...prev,incoming:{...prev.incoming,[id]:n}}));}
  async function copyOrder(){if(!safe||!forecast.units)return;const text=['PIEZAS A PEDIR · EL GNOMO',...forecast.rows.filter(r=>r.suggested>0).map(r=>`${r.name}: ${r.suggested} piezas`),`Total: ${forecast.units} piezas`,`${forecast.missingCostUnits?'Costo parcial':'Costo estimado'}: ${money(forecast.budget)}`].join('\n');try{await navigator.clipboard.writeText(text);setCopied(true);window.setTimeout(()=>setCopied(false),2000);}catch{setCopied(false);}}

  return <div className="max-w-6xl mx-auto space-y-5">
    <header className="flex justify-between gap-3 flex-wrap items-start">
      <div><p className="text-xs uppercase tracking-widest text-muted font-semibold">Inventario · Plan de compra</p><h1 className="text-2xl sm:text-3xl font-semibold">Piezas a pedir</h1><p className="text-sm text-muted mt-1">Cuánto pedir al fabricante, por prenda lisa y talla. Basado en las ventas registradas.</p></div>
      <div className="flex gap-2 shrink-0"><button type="button" className="btn btn-ghost border border-[rgb(var(--border))]" onClick={()=>setConfig(v=>!v)} aria-expanded={config}><SlidersHorizontal size={16}/> Ajustes</button><button type="button" className="btn btn-ghost border border-[rgb(var(--border))]" onClick={load} disabled={loading} title="Actualizar"><RefreshCw className={loading?'animate-spin':''} size={16}/><span className="hidden sm:inline">Actualizar</span></button></div>
    </header>
    {config&&<section className="card p-4 space-y-2"><h2 className="font-semibold">Plan de reposición</h2><div className="grid grid-cols-1 sm:grid-cols-3 gap-3">{([{key:'leadDays',label:'Días que tarda el fabricante',min:1,max:60},{key:'coverDays',label:'Días de stock después de recibir',min:7,max:90},{key:'reserve',label:'Piezas de reserva por talla',min:0,max:30}] as const).map(f=><label key={f.key} className="text-sm text-muted">{f.label}<input className="mt-1" type="number" min={f.min} max={f.max} value={settings[f.key]} onChange={e=>setSettings(p=>({...p,[f.key]:Math.min(f.max,Math.max(f.min,Number(e.target.value)||f.min))}))}/></label>)}</div><p className="text-xs text-muted">Se guardan en este dispositivo. Ajustá los días a los plazos reales de tu fabricante; no se envían órdenes automáticamente.</p></section>}
    {error&&<div className="card p-4 border-red-500 text-red-600" role="alert"><p className="font-semibold">No se pudo actualizar la información.</p><p className="text-sm">{error} No uses los cálculos anteriores para pedir sin actualizar.</p><button onClick={load} className="btn btn-ghost mt-2">Intentar de nuevo</button></div>}
    {loading&&!updated?<div className="card p-8 text-center text-muted">Calculando a partir de tus ventas e inventario…</div>:updated>0&&<>
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3" aria-label="Resumen">
        <div className="card p-4"><p className="text-xs text-muted flex gap-1.5 items-center"><ShoppingBasket size={14}/> Piezas a pedir ahora</p><p className="text-3xl font-semibold mt-2">{safe?forecast.units:'—'}</p><span className="text-xs text-muted">{forecast.due} referencias en el pedido</span></div>
        <div className="card p-4"><p className="text-xs text-muted">{forecast.missingCostUnits?'Costo parcial estimado':'Presupuesto estimado'}</p><p className="text-2xl font-semibold mt-2 break-words">{safe?money(forecast.budget):'—'}</p><span title="Costo registrado de la prenda base; no incluye estampado" className="text-xs text-muted">{forecast.missingCostUnits?`${forecast.missingCostUnits} piezas sin costo`:'Solo prendas lisas'}</span></div>
        <div className="card p-4"><p className="text-xs text-muted flex gap-1.5 items-center"><CalendarDays size={14}/> Próximos 7 días</p><p className="text-3xl font-semibold mt-2">{safe?near:'—'}</p><span className="text-xs text-muted">Referencias a revisar</span></div>
        <div className="card p-4"><p className="text-xs text-muted flex gap-1.5 items-center"><Boxes size={14}/> Prendas base</p><p className="text-3xl font-semibold mt-2">{forecast.rows.length}</p><span className="text-xs text-muted">Stock sin contar diseños dos veces</span></div>
      </section>
      <section className="card p-4 space-y-2"><div className="flex items-start justify-between flex-wrap gap-2"><div><h2 className="font-semibold">Recomendación del pedido</h2><p className="text-xs text-muted">{forecast.units?'Copiá las piezas sugeridas y confirmá con tu fabricante.':'No hay piezas que pedir ahora según las ventas y el stock registrado.'}</p></div><button onClick={copyOrder} disabled={!safe||!forecast.units} className="btn btn-primary">{copied?<Check size={15}/>:<Clipboard size={15}/>} {copied?'Copiado':'Copiar pedido'}</button></div><p className="text-xs text-muted">Última actualización: {new Date(updated).toLocaleString('es-GT',{timeZone:'America/Guatemala',dateStyle:'medium',timeStyle:'short'})} {loading&&' (actualizando…)'}.</p></section>
      {forecast.unmatched>0&&<p className="card p-3 text-sm text-amber-600">{forecast.unmatched} piezas de ventas sin referencia de stock comprobable no se incluyeron. Revisá esos registros antes de comprar.</p>}
      <section className="space-y-3"><div className="flex gap-2 flex-wrap items-center"><input className="flex-1 min-w-40" placeholder="Buscar prenda, talla o SKU" aria-label="Buscar prenda" value={query} onChange={e=>setQuery(e.target.value)}/><select className="w-auto" aria-label="Filtrar prioridad" value={filter} onChange={e=>setFilter(e.target.value as 'todas'|'urgentes')}><option value="todas">Todas las bases</option><option value="urgentes">Pedir ahora / pronto</option></select></div>
        {!visible.length?<div className="card p-7 text-center text-muted">No hay prendas base para este filtro.</div>:<>
        <div className="card hidden md:block overflow-x-auto"><table className="text-sm w-full"><thead className="text-muted text-xs uppercase"><tr className="border-b border-[rgb(var(--border))]"><th className="p-3 text-left">Prenda lisa / talla</th><th className="p-3 text-center">Stock</th><th className="p-3 text-center">Ventas 30d / 14d</th><th className="p-3 text-center">Pedir en</th><th className="p-3 text-center">Ya pedidas</th><th className="p-3 text-center">Sugeridas</th><th className="p-3 text-right">Costo</th></tr></thead><tbody>{visible.map(r=><tr key={r.id} className="border-t border-[rgb(var(--border))]"><td className="p-3 min-w-48"><RowHeading row={r}/></td><td className="p-3 text-center"><Stock row={r}/></td><td className="p-3 text-center">{r.sold30} / {r.sold14}<div className="text-xs text-muted">{r.delivered} entregadas · {r.pending} abiertas</div></td><td className="p-3 text-center"><When row={r}/></td><td className="p-3 text-center"><input type="number" aria-label={`Ya pedidas ${r.name}`} min="0" className="w-18 text-center" value={r.incoming||''} placeholder="0" onChange={e=>updateIncoming(r.id,e.target.value)}/></td><td className="p-3 text-center font-bold text-lg">{safe?r.suggested:'—'}</td><td className="p-3 text-right">{r.suggested&&safe?(r.cost?money(r.suggested*r.cost):'Sin costo'):'—'}</td></tr>)}</tbody></table></div>
        <div className="md:hidden grid gap-3">{visible.map(r=><article key={r.id} className="card p-4 space-y-3"><div className="flex gap-3 justify-between items-start"><RowHeading row={r}/><Stock row={r}/></div><div className="grid grid-cols-2 gap-2 text-sm"><div className="card-soft p-3"><p className="text-xs text-muted">Ventas 30d / 14d</p><p className="font-semibold">{r.sold30} / {r.sold14}</p><p className="text-xs text-muted">{r.delivered} entregadas · {r.pending} abiertas</p></div><div className="card-soft p-3"><p className="text-xs text-muted">Cuándo pedir</p><When row={r}/></div></div><div className="flex items-end justify-between gap-3"><label className="text-xs text-muted w-28">Ya pedidas<input type="number" min="0" aria-label={`Ya pedidas ${r.name}`} value={r.incoming||''} placeholder="0" onChange={e=>updateIncoming(r.id,e.target.value)}/></label><div className="text-right"><p className="text-xs text-muted">Pedir ahora</p><p className="font-bold text-xl">{safe?r.suggested:'—'} piezas</p><p className="text-xs text-muted">{safe&&r.suggested?(r.cost?money(r.suggested*r.cost):'Costo pendiente'):'—'}</p></div></div></article>)}</div>
        </>}
        <p className="text-xs text-muted">«Ya pedidas» son piezas aún no recibidas; se guardan solo en este dispositivo. Quitalas de esa columna cuando entren al inventario. Si no hay ventas recientes, revisá el stock manualmente.</p>
      </section>
      <section className="space-y-3"><h2 className="font-semibold text-lg">Fechas especiales y temporadas</h2><p className="text-sm text-muted">Ideas para anticiparte a los próximos 90 días en Guatemala; no alteran el cálculo de ventas ni crean compras.</p><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{seasons.map(s=><article key={s.date+s.name} className="card p-4"><p className="text-xs text-muted font-semibold flex gap-2 items-center"><CalendarDays size={14}/>{new Date(s.date+'T12:00:00-06:00').toLocaleDateString('es-GT',{timeZone:'America/Guatemala',day:'numeric',month:'long'})}</p><h3 className="font-semibold mt-2">{s.name}</h3><p className="text-sm text-muted mt-1">{s.advice}</p></article>)}</div></section>
      <details className="card p-4 text-sm"><summary className="font-semibold cursor-pointer">¿Cómo se calcula?</summary><div className="text-muted mt-2 space-y-2"><p>Cuenta cada pieza de ventas pendientes, enviadas y entregadas de los últimos 30 días; excluye no recibidas y devoluciones. El stock ya se descontó al registrar la venta, por eso no se resta de nuevo. Si varios diseños usan la misma prenda lisa, se agrupan por su identificador de stock y talla.</p><p>Tomamos el mayor ritmo diario entre los últimos 30 y 14 días, para reaccionar a aumentos recientes. El punto de pedido es consumo durante {settings.leadDays} días de entrega + {settings.reserve} de reserva. Si el stock más las piezas ya pedidas está en ese punto o por debajo, sugerimos cubrir esos días más {settings.coverDays} días después de recibir. No pedimos automáticamente referencias sin ventas recientes.</p><p>Es una estimación, no una orden de compra. Confirmá stock físico y ventas pendientes de registrar. Los días de cobertura no incluyen piezas en camino hasta que lleguen.</p></div></details>
    </>}
  </div>;
}
function RowHeading({row:r}:{row:RestockRow}) {return <div className="min-w-0"><p className="font-semibold break-words">{r.name}</p><p className="text-xs text-muted">{r.designs ? `${r.designs} diseños compartidos`:'Prenda lisa'}{r.sku?` · ${r.sku}`:''}</p><span className={`badge text-xs mt-1 ${statusColors[r.status]}`}>{statusLabels[r.status]}</span></div>}
function Stock({row:r}:{row:RestockRow}){return <div className="shrink-0"><span className={`badge ${r.stock<=0?'badge-red':r.stock<=r.reorderPoint?'badge-orange':'badge-green'}`}>{r.stock} u.</span><p className="text-xs text-muted mt-1">{r.coverageDays!==null?`${r.coverageDays} días`:'Sin ritmo'}</p></div>}
function When({row:r}:{row:RestockRow}){return <div className="font-semibold">{r.orderInDays===null?'Revisar':r.orderInDays===0?'Hoy':`En ${r.orderInDays} días`}<p className="text-xs font-normal text-muted">Punto: {r.reorderPoint} u.</p></div>}
