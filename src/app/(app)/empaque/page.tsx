"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {PackageCheck,RefreshCw,Search,AlertTriangle,LockKeyhole} from "lucide-react";
import {supabase} from "@/lib/supabaseClient";
import type {BoxCheck,PackingLine,PackingSale} from "@/lib/packing";
type Summary={id:string;order:string;client:string;guide:string;status:string;date:string;qty:number;packed:boolean};
type Detail={sale:PackingSale;lines:PackingLine[];fingerprint:string;counts:Record<string,number>;version:string|null;packedAt:string|null;box:BoxCheck|null;reasons:string[]};
export default function Empaque(){
 const [token,setToken]=useState("");const [email,setEmail]=useState("");const [password,setPassword]=useState("");const [authReady,setAuthReady]=useState(false);const [notice,setNotice]=useState("");const [busy,setBusy]=useState(false);const [error,setError]=useState("");
 const [sales,setSales]=useState<Summary[]>([]);const [filter,setFilter]=useState<"all"|"pending"|"packed">("pending");const [search,setSearch]=useState("");const [selected,setSelected]=useState("");const [detail,setDetail]=useState<Detail|null>(null);const [label,setLabel]=useState(false);const [lastSync,setLastSync]=useState("");const [stale,setStale]=useState(true);
 const selectedRef=useRef("");const busyRef=useRef(false);const detailRef=useRef<Detail|null>(null);const detailPanel=useRef<HTMLElement>(null);
 useEffect(()=>{supabase.auth.getSession().then(({data})=>{setToken(data.session?.access_token??"");setAuthReady(true)});const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>setToken(session?.access_token??""));return()=>subscription.unsubscribe()},[]);
 const request=useCallback(async(path="",body?:unknown)=>{const res=await fetch("/api/empaque"+path,{method:body?"POST":"GET",headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined,cache:"no-store"});const data=await res.json();if(!res.ok)throw Error(data.error??"No se pudo conectar.");return data},[token]);
 const update=useCallback((d:Detail)=>{const prev=detailRef.current;if(!prev||prev.fingerprint!==d.fingerprint||prev.sale.id!==d.sale.id||prev.version!==d.version)setLabel(false);detailRef.current=d;setDetail(d);setStale(false)},[]);
 const sync=useCallback(async()=>{
  if(!token||busyRef.current)return;
  try{
   const data=await request();setSales(data.sales);setLastSync(data.checkedAt);
   const id=selectedRef.current;if(id&&!busyRef.current){const d=await request("?sale="+encodeURIComponent(id));if(selectedRef.current===id&&!busyRef.current)update(d)}
   setError("");
  }catch(e){setStale(true);setError((e as Error).message)}
 },[token,request,update]);
 useEffect(()=>{if(!token){setSales([]);setDetail(null);setStale(true);selectedRef.current="";setSelected("");return}void sync();const t=setInterval(()=>{if(document.visibilityState==="visible")void sync()},15000);return()=>clearInterval(t)},[token,sync]);
 function select(id:string){if(busyRef.current)return;selectedRef.current=id;setSelected(id);setDetail(null);detailRef.current=null;setLabel(false);setStale(true);void sync();if(window.innerWidth<768)setTimeout(()=>detailPanel.current?.scrollIntoView({behavior:"smooth",block:"start"}),100)}
 async function sendLink(){if(!email.trim()||busy)return;setBusy(true);setError("");setNotice("");const {error}=await supabase.auth.signInWithOtp({email:email.trim(),options:{shouldCreateUser:false,emailRedirectTo:window.location.origin+"/empaque"}});setBusy(false);if(error)setError("No pudimos enviar el enlace. Verificá tu correo autorizado o probá más tarde.");else setNotice("Revisá tu correo y abrí el enlace de acceso.");}
 async function signIn(e:React.FormEvent){e.preventDefault();setBusy(true);setError("");const {error}=await supabase.auth.signInWithPassword({email:email.trim(),password});setPassword("");setBusy(false);if(error)setError("No se pudo ingresar. Revisá tu correo y contraseña de trabajo.")}
 async function change(action:"save"|"finish"|"reopen",counts:Record<string,number>){
  if(!detail||stale||busyRef.current||detail.reasons.length)return;
  busyRef.current=true;setBusy(true);setError("");
  try{const d=await request("",{saleId:detail.sale.id,fingerprint:detail.fingerprint,version:detail.version,action,counts,labelConfirmed:label});update(d);setSales(old=>old.map(s=>s.id===d.sale.id?{...s,packed:!!d.packedAt}:s))}
  catch(e){setError((e as Error).message);setStale(true)}
  finally{busyRef.current=false;setBusy(false)}
 }
 if(!authReady)return <p>Cargando acceso…</p>;
 if(!token)return <form onSubmit={signIn} className="card max-w-md mx-auto p-6 space-y-4"><LockKeyhole/><h1 className="text-2xl font-semibold">Mesa de empaque</h1><p className="text-muted">Ingresá con tu cuenta de trabajo autorizada.</p><label className="block">Correo<input className="input w-full mt-1" type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></label><label className="block">Contraseña<input className="input w-full mt-1" type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/></label>{error&&<p role="alert" className="text-red-500">{error}</p>}{notice&&<p role="status" className="text-emerald-600">{notice}</p>}<button className="btn w-full" disabled={busy}>Ingresar</button><button type="button" className="btn w-full" onClick={sendLink} disabled={busy||!email.trim()}>Enviarme enlace de acceso por correo</button></form>;
 const q=search.trim().toLowerCase();const shown=sales.filter(s=>(!q||[s.guide,s.order,s.client].some(v=>v.toLowerCase().includes(q)))&&(filter==="all"||filter==="pending"&&!s.packed||filter==="packed"&&s.packed));
 const total=detail?.lines.reduce((n,l)=>n+l.qty,0)??0;const done=detail?.lines.reduce((n,l)=>n+(detail.counts[l.id]??0),0)??0;
 const locked=busy||stale||!detail||!!detail.reasons.length||!detail.box?.ok;
 return <div className="max-w-6xl mx-auto space-y-4 pb-8">
 <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-bold">Mesa de empaque</h1><p className="text-muted">Contabilidad + verificación de guía Boxful</p></div><button className="btn" onClick={()=>supabase.auth.signOut()}>Salir</button></div>
 <div className="card p-4 flex flex-wrap gap-4 items-center justify-between"><div><b>{sales.filter(s=>s.status==="pendiente"&&!s.packed).length} por empacar · {sales.filter(s=>s.packed).length} empacados</b><p className="text-sm text-muted">{lastSync?"Última consulta: "+new Date(lastSync).toLocaleTimeString("es-GT"):"Sin sincronizar"} · actualización cada 15 segundos</p></div><button className="btn" onClick={sync} disabled={busy}><RefreshCw size={16}/> Actualizar</button></div>
 {error&&<div role="alert" className="card p-4 border-red-500 text-red-500"><AlertTriangle size={18}/><p>{error}</p></div>}
 <label className="flex items-center gap-2 card p-3"><Search size={20}/><input className="input w-full" placeholder="Buscar o escanear guía, cliente o pedido" value={search} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){const match=sales.filter(s=>s.guide.trim().toUpperCase()===search.trim().toUpperCase());if(match.length===1)select(match[0].id);else setError("La guía no corresponde a una sola venta pendiente.")}}}/></label>
 <div className="flex flex-wrap gap-2" aria-label="Filtrar pedidos">{([["pending","Por empacar"],["packed","Empacados"],["all","Todos"]] as const).map(([v,title])=><button key={v} className={"btn "+(filter===v?"bg-emerald-700 text-white":"")} onClick={()=>setFilter(v)}>{title}</button>)}</div>
 <div className="grid md:grid-cols-[minmax(240px,330px)_1fr] gap-4 items-start">
 <div className="space-y-2 max-h-[40vh] md:max-h-[70vh] overflow-y-auto">{shown.map(s=><button key={s.id} type="button" onClick={()=>select(s.id)} disabled={busy} className={"card p-4 block w-full text-left "+(selected===s.id?"ring-2 ring-emerald-600":"")}><div className="font-semibold">{s.client}</div><div className="font-mono text-sm">{s.guide||"Sin guía"}</div><p className="text-sm text-muted">{s.order} · {s.qty} unidades · {s.packed?"Empacado":s.status}</p></button>)}{!shown.length&&<p className="text-muted p-4">No hay pedidos registrados que coincidan.</p>}</div>
 <section ref={detailPanel} className="card p-4 sm:p-6 space-y-4">
 {!detail?<p className="text-muted">Seleccioná una guía para comprobarla y preparar el paquete.</p>:<>
 <div><p className="text-xs text-muted font-bold">{detail.sale.order_number}</p><h2 className="text-xl font-bold">{detail.sale.customer_name}</h2><div className="font-mono font-bold text-lg">{detail.sale.tracking_number}</div><p className="text-sm text-muted">{detail.box?.courier??"Courier sin confirmar"} · {detail.box?.amount!==undefined?"Q"+detail.box.amount.toFixed(2):"Cobro sin confirmar"}</p>{detail.box?.destination&&<p className="text-sm">{detail.box.destination}</p>}</div>
 {stale&&<p className="text-amber-500 font-semibold">Datos sin actualizar. Presioná Actualizar.</p>}
 {detail.reasons.length>0?<div className="bg-amber-100 text-amber-900 rounded-xl p-3"><b>No empacar todavía</b><ul className="list-disc pl-5">{detail.reasons.map(r=><li key={r}>{r}</li>)}</ul></div>:<p className="text-emerald-600 font-semibold">✓ {detail.box?.reason}</p>}
 <p className="text-sm text-muted">Contenido tomado del Libro de ventas. Compará las prendas con el pedido original; la consulta pública de Boxful no devuelve las líneas de producto.</p>
 <div className="flex justify-between items-baseline"><b>{done} de {total} verificadas</b>{detail.packedAt&&<span className="text-emerald-600 font-bold">Empacado</span>}</div><div className="h-2 rounded bg-gray-200 overflow-hidden"><div className="bg-emerald-600 h-full" style={{width:total?100*done/total+"%":"0%"}}/></div>
 {detail.lines.map(l=>{const n=detail.counts[l.id]??0;return <div key={l.id} className="flex justify-between gap-3 border-b border-[rgb(var(--border))] pb-3 items-center"><div className="min-w-0"><h3 className="font-semibold break-words">{l.name}</h3><p className={l.size?"text-emerald-600 font-bold":"text-amber-500 font-bold"}>Talla {l.size??"POR CONFIRMAR"} · {l.qty} ud.</p>{l.base&&<p className="text-sm text-muted">Base: {l.base}</p>}</div><div className="flex gap-2 items-center shrink-0"><button aria-label="Quitar unidad" className="btn min-h-11 min-w-11" disabled={locked||!!detail.packedAt||n===0} onClick={()=>change("save",{...detail.counts,[l.id]:n-1})}>−</button><b>{n}/{l.qty}</b><button aria-label="Verificar unidad" className="btn min-h-11 min-w-11" disabled={locked||!!detail.packedAt||n===l.qty} onClick={()=>change("save",{...detail.counts,[l.id]:n+1})}>{n===l.qty?"✓":"+"}</button></div></div>})}
 {detail.packedAt?<><p className="text-sm text-muted">Empacado el {new Date(detail.packedAt).toLocaleString("es-GT")}. No equivale a entregado.</p><button className="btn w-full" disabled={locked} onClick={()=>change("reopen",{})}>Reabrir y revisar desde cero</button></>:<>
 <label className="flex items-start gap-3 p-3 rounded-xl border border-[rgb(var(--border))]"><input type="checkbox" checked={label} onChange={e=>setLabel(e.target.checked)} disabled={locked} className="size-5 mt-0.5"/><span>Comprobé que la etiqueta física tiene el número <b>{detail.sale.tracking_number}</b> y pertenece a este cliente.</span></label>
 <button className="btn w-full min-h-12 bg-emerald-700 text-white justify-center" disabled={locked||total===0||done!==total||!label} onClick={()=>change("finish",detail.counts)}><PackageCheck size={20}/> Confirmar empaque</button></>}
 </>}
 </section></div></div>
}
