"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {jsPDF} from "jspdf";
import {PackageCheck,RefreshCw,Search,AlertTriangle,LockKeyhole} from "lucide-react";
import {supabase} from "@/lib/supabaseClient";
import type {BoxCheck,PackingLine,PackingSale} from "@/lib/packing";
type Summary={id:string;order:string;client:string;guide:string;status:string;date:string;qty:number;packed:boolean};
type Detail={sale:PackingSale;lines:PackingLine[];fingerprint:string;counts:Record<string,number>;version:string|null;packedAt:string|null;box:BoxCheck|null;reasons:string[]};
export default function Empaque(){
 const [dispatchMode,setDispatchMode]=useState(false);const [testMode,setTestMode]=useState(false);const [connectionNotice,setConnectionNotice]=useState("");const [connectionLoading,setConnectionLoading]=useState(false);const [token,setToken]=useState("");const [email,setEmail]=useState("");const [password,setPassword]=useState("");const [passwordSetup,setPasswordSetup]=useState(false);const [newPassword,setNewPassword]=useState("");const [authReady,setAuthReady]=useState(false);const [notice,setNotice]=useState("");const [busy,setBusy]=useState(false);const [error,setError]=useState("");
 const [sales,setSales]=useState<Summary[]>([]);const [filter,setFilter]=useState<"all"|"pending"|"packed">("pending");const [search,setSearch]=useState("");const [selected,setSelected]=useState("");const [detail,setDetail]=useState<Detail|null>(null);const [label,setLabel]=useState(false);const [lastSync,setLastSync]=useState("");const [stale,setStale]=useState(true);
 const selectedRef=useRef("");const busyRef=useRef(false);const detailRef=useRef<Detail|null>(null);const detailPanel=useRef<HTMLElement>(null);
 useEffect(()=>{supabase.auth.getSession().then(({data})=>{setToken(data.session?.access_token??"");setAuthReady(true)});const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{setToken(session?.access_token??"");if(event==="PASSWORD_RECOVERY")setPasswordSetup(true)});return()=>subscription.unsubscribe()},[]);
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
 async function sendLink(recovery=false){if(!email.trim()||busy)return;setBusy(true);setError("");setNotice("");const redirectTo=window.location.origin+"/empaque";const {error}=recovery?await supabase.auth.resetPasswordForEmail(email.trim(),{redirectTo}):await supabase.auth.signInWithOtp({email:email.trim(),options:{shouldCreateUser:false,emailRedirectTo:redirectTo}});setBusy(false);if(error)setError(error.status===429?"Se alcanzó el límite temporal de correos. Usá el último enlace recibido o esperá antes de solicitar otro.":"No pudimos enviar el enlace. Verificá tu correo autorizado o probá más tarde.");else setNotice("Abrí el enlace más reciente desde tu correo (preferiblemente en Safari o Chrome). Al entrar podrás crear una contraseña personal.");}
 async function savePassword(e:React.FormEvent){e.preventDefault();if(newPassword.length<12||busy)return;setBusy(true);setError("");setNotice("");const {error}=await supabase.auth.updateUser({password:newPassword});setBusy(false);if(error){setNotice("No se pudo guardar la contraseña. Intentá otra vez.");return}setNewPassword("");setPasswordSetup(false);setNotice("Contraseña guardada. Ya podés ingresar con correo y contraseña.");}
 async function signIn(e:React.FormEvent){e.preventDefault();setBusy(true);setError("");const {error}=await supabase.auth.signInWithPassword({email:email.trim(),password});setPassword("");setBusy(false);if(error)setError("No se pudo ingresar. Revisá tu correo y contraseña de trabajo.")}
 async function checkBoxfulConnection(){
  setConnectionLoading(true);setConnectionNotice("");
  try{const r=await request("?connection=boxful");setConnectionNotice(r.message+(r.connected?" · "+r.environment+" · "+r.pickupCount+" direcciones de recolección"+(r.amberes?" · Amberes encontrada":""):""));}
  catch{setConnectionNotice("No se pudo comprobar la conexión.");}
  finally{setConnectionLoading(false);}
 }
 async function change(action:"save"|"finish"|"reopen",counts:Record<string,number>){
  if(!detail||stale||busyRef.current||detail.reasons.length)return;
  busyRef.current=true;setBusy(true);setError("");
  try{const d=await request("",{saleId:detail.sale.id,fingerprint:detail.fingerprint,version:detail.version,action,counts,labelConfirmed:label});update(d);setSales(old=>old.map(s=>s.id===d.sale.id?{...s,packed:!!d.packedAt}:s))}
  catch(e){setError((e as Error).message);setStale(true)}
  finally{busyRef.current=false;setBusy(false)}
 }
 if(!authReady)return <p>Cargando acceso…</p>;
 if(!token)return <form onSubmit={signIn} className="card max-w-md mx-auto p-6 space-y-4"><LockKeyhole/><h1 className="text-2xl font-semibold">Mesa de empaque</h1><p className="text-muted">Ingresá con tu cuenta de trabajo autorizada. Usá tu contraseña personal o pedí un enlace de acceso para crearla.</p><label className="block">Correo<input className="input w-full mt-1" type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></label><label className="block">Contraseña<input className="input w-full mt-1" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>{error&&<p role="alert" className="text-red-500">{error}</p>}{notice&&<p role="status" className="text-emerald-600">{notice}</p>}<button className="btn w-full" disabled={busy||!password}>Ingresar con contraseña</button><div className="border-t pt-4 space-y-3"><button type="button" className="btn w-full" onClick={()=>sendLink()} disabled={busy||!email.trim()}>Enviarme enlace de acceso por correo</button><button type="button" className="btn w-full" onClick={()=>sendLink(true)} disabled={busy||!email.trim()}>Crear o restablecer contraseña por correo</button></div></form>;
 if(dispatchMode)return <DispatchWorkflow token={token} onBack={()=>setDispatchMode(false)}/>;
 if(testMode)return <ShippingWorkflowTest onBack={()=>setTestMode(false)}/>;
 const q=search.trim().toLowerCase();const shown=sales.filter(s=>(!q||[s.guide,s.order,s.client].some(v=>v.toLowerCase().includes(q)))&&(filter==="all"||filter==="pending"&&!s.packed||filter==="packed"&&s.packed));
 const total=detail?.lines.reduce((n,l)=>n+l.qty,0)??0;const done=detail?.lines.reduce((n,l)=>n+(detail.counts[l.id]??0),0)??0;
 const locked=busy||stale||!detail||!!detail.reasons.length||!detail.box?.ok;
 return <div className="max-w-6xl mx-auto space-y-4 pb-8">
 <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-bold">Mesa de empaque</h1><p className="text-muted">Contabilidad + verificación de guía Boxful</p></div><div className="flex flex-wrap gap-2"><button className="btn bg-emerald-700 text-white" onClick={()=>setDispatchMode(true)}>Pedidos sin guía · piloto</button><button className="btn bg-amber-100 text-amber-900" onClick={()=>setTestMode(true)}>Probar guías automáticas</button><button className="btn" disabled={connectionLoading} onClick={checkBoxfulConnection}>{connectionLoading?"Comprobando…":"Verificar conexión Boxful"}</button><button className="btn" onClick={()=>{setPasswordSetup(v=>!v);setNotice("")}}>Crear o cambiar contraseña</button><button className="btn" onClick={()=>supabase.auth.signOut()}>Salir</button></div></div>
 {connectionNotice&&<div role="status" className="card p-3">{connectionNotice}</div>}
 {notice&&<p role="status" className="card p-3 text-emerald-600">{notice}</p>}
 {passwordSetup&&<form onSubmit={savePassword} className="card p-4 space-y-3 max-w-md"><label className="block">Nueva contraseña (12 caracteres mínimo)<input className="input w-full mt-1" type="password" autoComplete="new-password" minLength={12} value={newPassword} onChange={e=>setNewPassword(e.target.value)} required/></label><button type="submit" className="btn" disabled={busy||newPassword.length<12}>Guardar contraseña</button></form>}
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

// Isolated preview: no call to Boxful or Supabase, no real guide, sale or stock mutation.
// The production adapter will require authenticated quote/create APIs and a durable idempotency ledger.
type DemoItem={id:number;name:string;size:string;qty:number;price:number};
type DemoInput={reference:string;customer:string;phone:string;department:string;municipality:string;zone:string;address:string;weight:number;payment:"contra_entrega"|"pagado";items:DemoItem[]};
type DemoOrder={input:DemoInput;guide:string;subtotal:number;shipping:number;collect:number;counts:Record<number,number>;confirmed:boolean};
function demoQuote(input:DemoInput){
 const money=(v:number)=>Math.round(v*100)/100;
 const total=money(input.items.reduce((n,l)=>n+money(l.qty*l.price),0));
 const shipping=total>=300?0:35;
 return {subtotal:total,shipping,collect:input.payment==="contra_entrega"?money(total+shipping):0};
}
function demoValidate(input:DemoInput){
 if(!input.reference.trim()||!input.customer.trim()||!/^\d{8}$/.test(input.phone.replace(/\s/g,""))||!input.department.trim()||!input.municipality.trim()||!input.zone.trim()||!input.address.trim())return "Completá la referencia, nombre, teléfono de 8 dígitos, departamento, municipio, zona y dirección.";
 if(!Number.isFinite(input.weight)||input.weight<=0)return "Indicá el peso del paquete en libras.";
 if(!input.items.length||input.items.some(l=>!l.name.trim()||!l.size.trim()||!Number.isInteger(l.qty)||l.qty<=0||!Number.isFinite(l.price)||l.price<=0))return "Cada producto debe tener diseño, talla (o N/A si no aplica), cantidad y precio válidos.";
 return "";
}
function demoCreate(input:DemoInput,existing:DemoOrder[]):DemoOrder{
 const error=demoValidate(input);if(error)throw Error(error);
 const normalized={...input,reference:input.reference.trim().toUpperCase(),items:input.items.map(i=>({...i}))};
 const prior=existing.find(o=>o.input.reference===normalized.reference);
 if(prior){if(JSON.stringify(prior.input)!==JSON.stringify(normalized))throw Error("Esta referencia ya existe con datos distintos. No se crea otra guía.");return prior;}
 return {input:normalized,guide:"", ...demoQuote(normalized),counts:{},confirmed:false};
}
function demoConfirm(o:DemoOrder,review:boolean){if(!review||!o.input.items.length||!o.input.items.every(l=>o.counts[l.id]===l.qty))throw Error("Verificá todas las unidades antes de crear la guía.");return o.confirmed?o:{...o,confirmed:true,guide:"PRUEBA-"+o.input.reference};}
function demoCanPrint(o:DemoOrder){return !!o.guide&&o.confirmed&&o.input.items.length>0&&o.input.items.every(l=>o.counts[l.id]===l.qty);}
function demoPdf(o:DemoOrder){
 const doc=new jsPDF({format:"a6",unit:"mm"});
 const width=105, margin=8; let y=12;
 function add(text:string,size=10,bold=false){
  doc.setFont("helvetica",bold?"bold":"normal");doc.setFontSize(size);
  for(const row of doc.splitTextToSize(text,width-2*margin) as string[]){
   if(y>137){doc.addPage();y=12;doc.setFont("helvetica","bold");doc.setFontSize(10);doc.setTextColor(165,28,28);doc.text("PRUEBA - NO VÁLIDA PARA ENVÍO",margin,y);y+=8;doc.setTextColor(0);doc.setFont("helvetica",bold?"bold":"normal");doc.setFontSize(size);}
   doc.text(row,margin,y);y+=size*0.43+1;
  }
 }
 doc.setTextColor(165,28,28);add("PRUEBA - NO VÁLIDA PARA ENVÍO",12,true);doc.setTextColor(0);
 add(o.guide,16,true);add("El Gnomo | Forza simulada",10);y+=3;
 add("Cliente: "+o.input.customer,11,true);add("Teléfono: "+o.input.phone);
 add(o.input.address+", "+o.input.zone+", "+o.input.municipality+", "+o.input.department);
 add("Peso: "+o.input.weight+" lb | Cobro Q"+o.collect.toFixed(2),11,true);y+=3;
 add("CONTENIDO VERIFICADO",10,true);
 for(const l of o.input.items)add(l.qty+" x "+l.name+" / Talla "+l.size);
 y+=3;doc.setTextColor(165,28,28);add("SIMULACIÓN. NO ES UNA GUÍA DE BOXFUL NI FORZA.",10,true);
 return doc;
}
function demoInitial():DemoInput{return {reference:"001",customer:"Cliente ficticio",phone:"00000000",department:"Santa Rosa",municipality:"Santa Rosa de Lima",zone:"Aldea Amberes",address:"Dirección de prueba, no enviar",weight:1,payment:"contra_entrega",items:[{id:1,name:"Playera manga larga (ejemplo)",size:"M",qty:1,price:165},{id:2,name:"Playera doble manga (ejemplo)",size:"S",qty:1,price:150}]}}

function ShippingWorkflowTest({onBack}:{onBack:()=>void}){
 const [input,setInput]=useState<DemoInput>(demoInitial);
 const [orders,setOrders]=useState<DemoOrder[]>([]);
 const [selected,setSelected]=useState("");
 const [review,setReview]=useState(false);
 const [message,setMessage]=useState("");
 const [err,setErr]=useState("");
 const current=orders.find(o=>o.input.reference===selected);
 const quote=demoQuote(input);
 const verified=current?.input.items.reduce((n,l)=>n+(current.counts[l.id]||0),0)??0;
 const units=current?.input.items.reduce((n,l)=>n+l.qty,0)??0;
 const canPrint=current?demoCanPrint(current):false;
 const [pdf,setPdf]=useState<{guide:string;url:string}|null>(null);
 const [pdfError,setPdfError]=useState("");
 useEffect(()=>{
  setPdf(null);setPdfError("");
  if(!current||!demoCanPrint(current))return;
  try{
   const url=URL.createObjectURL(demoPdf(current).output("blob"));
   setPdf({guide:current.guide,url});
   return ()=>URL.revokeObjectURL(url);
  }catch{setPdfError("No se pudo preparar el PDF. Volvé a seleccionar el pedido.")}
 },[current]);
 const readyPdf=canPrint&&pdf?.guide===current?.guide?pdf:null;
 function field<K extends keyof DemoInput>(key:K,value:DemoInput[K]){setInput(p=>({...p,[key]:value}));setErr("");}
 function line(id:number,patch:Partial<DemoItem>){setInput(p=>({...p,items:p.items.map(l=>l.id===id?{...l,...patch}:l)}));setErr("");}
 function choose(ref:string){setSelected(ref);setReview(false);setMessage("");setErr("");}
 function save(e:React.FormEvent){e.preventDefault();setErr("");setMessage("");try{
  const o=demoCreate(input,orders);
  if(orders.includes(o))setMessage(o.guide?"Reintento protegido: se conserva la misma guía "+o.guide+".":"Reintento protegido: el pedido ya está en la cola de empaque.");
  else {setOrders(p=>[o,...p]);setMessage("Venta simulada registrada. La guía se generará al confirmar el empaque.");}
  setSelected(o.input.reference);setReview(false);
 }catch(e){setErr((e as Error).message)}}
 function count(id:number,delta:number){if(!current||current.confirmed)return;setReview(false);setOrders(p=>p.map(o=>{if(o.input.reference!==selected||o.confirmed)return o;const item=o.input.items.find(i=>i.id===id);return item?{...o,counts:{...o.counts,[id]:Math.max(0,Math.min(item.qty,(o.counts[id]??0)+delta))}}:o}));}
 function confirm(){if(!current||!review||units===0||verified!==units)return;setOrders(p=>p.map(o=>o.input.reference===selected?demoConfirm(o,review):o));setMessage("Empaque confirmado; guía simulada generada una sola vez.");}
 return <div className="max-w-4xl mx-auto space-y-4 pb-10">
 <style>{`@media print{body *{visibility:hidden!important}.packing-test-label,.packing-test-label *{visibility:visible!important}.packing-test-label{display:block!important;position:absolute;top:0;left:0;width:100%;padding:15mm;background:white!important;color:black!important}} @media screen{.packing-test-label{display:none}}`}</style>
 <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold text-amber-600 uppercase tracking-wider">Modo de prueba</p><h1 className="text-2xl font-bold">Guías automáticas y empaque</h1></div><button className="btn" onClick={onBack}>Volver a pedidos reales</button></div>
 <p className="rounded-xl bg-amber-100 text-amber-950 p-3 font-medium">Usá únicamente datos ficticios. Esta prueba no registra ventas reales, no modifica stock y no crea envíos en Boxful. Las guías de prueba no son válidas para despachar.</p>
 <div className="grid md:grid-cols-2 gap-4 items-start">
 <form onSubmit={save} className="card p-4 space-y-4">
 <h2 className="font-bold text-lg">1. Nueva venta (prueba)</h2>
 <label className="block text-sm">Referencia única del pedido<input className="input w-full mt-1" value={input.reference} onChange={e=>field("reference",e.target.value)}/></label>
 <label className="block text-sm">Cliente<input className="input w-full mt-1" value={input.customer} onChange={e=>field("customer",e.target.value)}/></label>
 <label className="block text-sm">Teléfono<input className="input w-full mt-1" inputMode="tel" value={input.phone} onChange={e=>field("phone",e.target.value)}/></label>
 <div className="grid grid-cols-2 gap-2">
 <label className="block text-sm">Departamento<input className="input w-full mt-1" value={input.department} onChange={e=>field("department",e.target.value)}/></label>
 <label className="block text-sm">Municipio<input className="input w-full mt-1" value={input.municipality} onChange={e=>field("municipality",e.target.value)}/></label>
 </div>
 <label className="block text-sm">Zona / aldea / sector<input className="input w-full mt-1" value={input.zone} onChange={e=>field("zone",e.target.value)}/></label>
 <label className="block text-sm">Dirección y referencia<input className="input w-full mt-1" value={input.address} onChange={e=>field("address",e.target.value)}/></label>
 <div className="grid grid-cols-2 gap-2"><label className="block text-sm">Peso (lb)<input className="input w-full mt-1" type="number" min="0.1" step="0.1" value={input.weight} onChange={e=>field("weight",Number(e.target.value))}/></label><label className="block text-sm">Pago<select className="input w-full mt-1" value={input.payment} onChange={e=>field("payment",e.target.value as DemoInput["payment"])}><option value="contra_entrega">Contra entrega</option><option value="pagado">Ya pagado</option></select></label></div>
 <h3 className="font-semibold">Productos del pedido</h3>
 {input.items.map(l=><div key={l.id} className="rounded-xl border p-3 space-y-2">
 <label className="block text-sm">Diseño<input className="input w-full mt-1" value={l.name} onChange={e=>line(l.id,{name:e.target.value})}/></label>
 <div className="grid grid-cols-3 gap-2"><label className="block text-sm">Talla<input className="input w-full" value={l.size} onChange={e=>line(l.id,{size:e.target.value})}/></label><label className="block text-sm">Cantidad<input className="input w-full" type="number" min={1} value={l.qty} onChange={e=>line(l.id,{qty:Number(e.target.value)})}/></label><label className="block text-sm">Precio Q<input className="input w-full" type="number" min="0.01" step="0.01" value={l.price} onChange={e=>line(l.id,{price:Number(e.target.value)})}/></label></div>
 <button type="button" className="text-sm text-red-600" onClick={()=>field("items",input.items.filter(i=>i.id!==l.id))}>Quitar producto</button></div>)}
 <button type="button" className="btn w-full" onClick={()=>field("items",[...input.items,{id:Math.max(0,...input.items.map(i=>i.id))+1,name:"",size:"",qty:1,price:0}])}>+ Agregar producto</button>
 <div className="rounded-xl bg-[rgb(var(--card-soft))] p-3 space-y-1"><p>Mercadería (contabilidad): Q{quote.subtotal.toFixed(2)}</p><p>Envío al cliente: Q{quote.shipping.toFixed(2)}</p><p className="font-bold">Cobro en guía: Q{quote.collect.toFixed(2)}</p></div>
 {err&&<p role="alert" className="text-red-600">{err}</p>}
 <button className="btn bg-emerald-700 text-white w-full min-h-12 justify-center" type="submit">Registrar venta de prueba</button>
 </form>
 <section className="card p-4 space-y-4">
 <h2 className="font-bold text-lg">2. Mesa de empaque (prueba)</h2>
 {message&&<p role="status" className="text-emerald-600 font-semibold">{message}</p>}
 {orders.map(o=><button type="button" className={"card block p-3 w-full text-left "+(selected===o.input.reference?"ring-2 ring-emerald-600":"")} key={o.input.reference} onClick={()=>choose(o.input.reference)}><b>{o.input.customer}</b><p className="font-mono text-sm">{o.guide||"Pedido "+o.input.reference+" · Sin guía"} · {o.confirmed?"Empacado":"Por empacar"}</p></button>)}
 {!current?<p className="text-muted">Al registrar una venta aparecerá aquí sin volver a escribirla.</p>:<>
 <div className="border-t pt-3"><p className="font-semibold">{current.input.customer}</p><p>{current.input.municipality}, {current.input.department}</p><p className="font-mono">{current.guide||"Guía pendiente de confirmación"} · Forza simulada</p><p>Cobro Q{current.collect.toFixed(2)}</p></div>
 <p className="font-bold">{verified} / {units} prendas verificadas</p>
 <div className="h-2 rounded bg-gray-200 overflow-hidden"><div className="bg-emerald-600 h-full" style={{width:units?100*verified/units+"%":"0%"}}/></div>
 {current.input.items.map(l=><div key={l.id} className="flex items-center justify-between gap-2 border-b pb-3"><div className="min-w-0"><b className="break-words">{l.name}</b><p>Talla {l.size} · {l.qty} ud.</p></div><div className="flex items-center gap-2 shrink-0"><button className="btn min-h-11 min-w-11" aria-label={"Quitar unidad "+l.name} disabled={current.confirmed||!(current.counts[l.id]||0)} onClick={()=>count(l.id,-1)}>−</button><b>{current.counts[l.id]||0}/{l.qty}</b><button className="btn min-h-11 min-w-11" aria-label={"Verificar "+l.name} disabled={current.confirmed||current.counts[l.id]===l.qty} onClick={()=>count(l.id,1)}>+</button></div></div>)}
 {!current.confirmed&&<><label className="flex gap-2 items-start"><input type="checkbox" className="size-5" disabled={verified!==units} checked={review} onChange={e=>setReview(e.target.checked)}/>Revisé todos los diseños, tallas y cantidades para el cliente correcto.</label><button type="button" className="btn w-full min-h-12" disabled={verified!==units||!review} onClick={confirm}>Confirmar empaque y generar guía de prueba</button></>}
 <h2 className="font-bold text-lg">3. Imprimir guía</h2>
 <p className={canPrint?"text-emerald-600 font-medium":"text-amber-600 font-medium"}>{canPrint?"Empaque confirmado. Etiqueta de prueba habilitada.":"🔒 Bloqueado hasta verificar y confirmar todas las prendas."}</p>
 {readyPdf?<div className="space-y-2">
 <a href={readyPdf.url} target="_blank" rel="noopener" className="btn w-full min-h-12 bg-emerald-700 text-white justify-center">Abrir guía PDF para imprimir</a>
 <a href={readyPdf.url} download={readyPdf.guide+".pdf"} className="btn w-full min-h-12 justify-center">Descargar guía PDF</a>
 <p className="text-sm text-muted">En iPhone, abrí el PDF y tocá Compartir → Imprimir. Si la ventana integrada no lo abre, abrí esta página en Safari.</p>
 </div>:<button type="button" className="btn w-full min-h-12 bg-emerald-700 text-white justify-center" disabled>{canPrint?"Preparando PDF…":"Imprimir guía de prueba"}</button>}
 {pdfError&&<p role="alert" className="text-red-600">{pdfError}</p>}
 {canPrint&&<div className="packing-test-label"><h1>PRUEBA — NO VÁLIDA PARA ENVÍO</h1><p>{current.guide}</p><p>{current.input.customer} · {current.input.phone}</p><p>{current.input.address}, {current.input.zone}, {current.input.municipality}, {current.input.department}</p><p>{current.input.weight} lb · cobro Q{current.collect.toFixed(2)}</p>{current.input.items.map(l=><p key={l.id}>{l.qty} × {l.name} / {l.size}</p>)}<p>SIMULACIÓN. NO ES UNA GUÍA BOXFUL NI FORZA.</p></div>}
 </>}
 </section></div>
 <p className="text-sm text-muted">Esta cola es temporal en este navegador. La integración real requerirá guardar una única referencia y guía por venta y consultar Boxful antes de reintentar.</p>
 </div>
}

type Area = {id:string;name:string;levelKey:string;parentId:string};
type City = {id:string;name:string;latitude:number;longitude:number};
type Region = {id:string;name:string;Cities:City[]};
type Pickup = {id:string;address:string;referencePoint?:string;alias?:string;clientId:string;latitude:number;longitude:number;stateId:string;cityId:string};
type Item = {id:string;name:string;size:string;qty:number;price:number};
type ShipmentOrder = {
 reference:string;firstName:string;lastName:string;email:string;phone:string;stateId:string;cityId:string;areaId:string;address:string;referencePoint:string;
 latitude:number;longitude:number;pickupDate:string;width:number;height:number;length:number;weight:number;payment:"contra_entrega"|"pagado";items:Item[];
};
type ForzaQuote = {id:string;name:string;price:number;codCommissionPercentage:number;estimatedDelivery?:string};
type Context = {pickup:Pickup;regions:Region[];areas:Area[]};

type DispatchProduct={id:string;name:string;price:number;stock:number;base:{name:string;stock:number}|null};
type DispatchJob={id:string;reference:string;sale_id:string;payload:ShipmentOrder;state:string;counts:Record<string,number>;quote_price:number;guide:string|null;label_url:string|null};
function emptyDispatch():ShipmentOrder{return {reference:"",firstName:"",lastName:"",email:"",phone:"",stateId:"",cityId:"",areaId:"",address:"",referencePoint:"",latitude:0,longitude:0,pickupDate:"",width:0,height:0,length:0,weight:0,payment:"contra_entrega",items:[]}}
function DispatchWorkflow({token,onBack}:{token:string;onBack:()=>void}){
 const [order,setOrder]=useState<ShipmentOrder>(emptyDispatch);const [regions,setRegions]=useState<Region[]>([]);const [areas,setAreas]=useState<Area[]>([]);const [products,setProducts]=useState<DispatchProduct[]>([]);const [jobs,setJobs]=useState<DispatchJob[]>([]);
 const [pilot,setPilot]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [search,setSearch]=useState("");const [active,setActive]=useState("");const [review,setReview]=useState(false);const [quote,setQuote]=useState<{quote:ForzaQuote;amounts:{subtotal:number;shipping:number;codAmount:number}}|null>(null);
 const [positionConfirmed,setPositionConfirmed]=useState(false);
 const request=useCallback(async(body?:unknown,catalog=false)=>{const r=await fetch("/api/empaque?dispatch=1"+(catalog?"&catalog=1":""),{method:body?"POST":"GET",headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined,cache:"no-store"});const d=await r.json();if(!r.ok)throw Error(d.error??"No se pudo conectar");return d},[token]);
 const load=useCallback(async()=>{setBusy(true);try{const d=await request(undefined,true);setJobs(d.jobs);setRegions(d.regions);setAreas(d.areas);setProducts(d.products);setPilot(d.pilot);setError("")}catch(e){setError((e as Error).message)}finally{setBusy(false)}},[request]);
 useEffect(()=>{void load()},[load]);
 function field<K extends keyof ShipmentOrder>(k:K,v:ShipmentOrder[K]){setOrder(p=>({...p,[k]:v}));setQuote(null)}
 function line(id:string,patch:Partial<Item>){field("items",order.items.map(i=>i.id===id?{...i,...patch}:i))}
 const areaChoices=areas.filter(a=>a.parentId===order.cityId);
 const cityChoices=regions.find(r=>r.id===order.stateId)?.Cities??[];
 const current=jobs.find(j=>j.id===active);const total=current?.payload.items.reduce((n,l)=>n+l.qty,0)??0;const done=current?.payload.items.reduce((n,l)=>n+(current.counts[l.id]??0),0)??0;
 function product(p:DispatchProduct){const prior=order.items.find(i=>i.id===p.id);const size=(p.name.match(/(?:^|[\s(/-])(XXXL|XXL|XL|XS|S|M|L)\)?\s*$/i)?.[1]||p.base?.name.match(/(?:^|[\s(/-])(XXXL|XXL|XL|XS|S|M|L)\)?\s*$/i)?.[1]||"").toUpperCase();if(prior){line(p.id,{qty:prior.qty+1});return}field("items",[...order.items,{id:p.id,name:p.name,size,qty:1,price:Number(p.price)}]);setSearch("")}
 async function run(action:"quote"|"register"|"counts"|"issue",counts?:Record<string,number>){
 if(busy)return;setBusy(true);setError("");
 try{
 if(action==="quote"||action==="register"){
  if(!positionConfirmed)throw Error("Confirmá que la ubicación y dirección son correctas.");
  const d=await request({action,order,quotePrice:quote?.quote.price});
  if(action==="quote")setQuote(d);else{setJobs(p=>[d.job,...p.filter(j=>j.id!==d.job.id)]);setActive(d.job.id);setReview(false);setOrder(emptyDispatch());setQuote(null);setPositionConfirmed(false);}
 }else{
  if(!current)throw Error("Seleccioná un pedido.");
  const d=await request({action,jobId:current.id,counts:counts??current.counts,reviewed:review});
  setJobs(p=>p.map(j=>j.id===d.job.id?d.job:j));if(action==="counts")setReview(false);
 }
 }catch(e){setError((e as Error).message);if(action==="issue"){try{const d=await request();setJobs(d.jobs)}catch{}}}finally{setBusy(false)}
 }
 return <div className="max-w-6xl mx-auto space-y-4 pb-12">
 <div className="flex justify-between items-center gap-2"><div><h1 className="text-2xl font-bold">Pedidos sin guía</h1><p className="text-muted">Piloto de Forza · una sola venta, una sola guía</p></div><button className="btn" onClick={onBack}>Volver a empaque</button></div>
 {!pilot&&<p className="p-3 rounded-xl bg-amber-100 text-amber-950 font-medium">Podés consultar catálogo, destinos y cotizar. El registro y la emisión real permanecen desactivados hasta autorizar el primer pedido real.</p>}
 {error&&<p role="alert" className="p-3 border border-red-500 text-red-600 rounded-xl">{error}</p>}
 <button className="btn" onClick={load} disabled={busy}>Actualizar pedidos</button>
 <div className="grid md:grid-cols-2 gap-4 items-start">
 <form className="card p-4 space-y-3" onSubmit={e=>{e.preventDefault();void run("quote")}}>
 <h2 className="text-lg font-bold">1. Nueva venta pendiente de guía</h2>
 <label className="block">Referencia única (pedido WhatsApp)<input className="input w-full" placeholder="WA-001" value={order.reference} onChange={e=>field("reference",e.target.value)} required/></label>
 <div className="grid grid-cols-2 gap-2"><label>Nombre<input className="input w-full" value={order.firstName} onChange={e=>field("firstName",e.target.value)} required/></label><label>Apellido<input className="input w-full" value={order.lastName} onChange={e=>field("lastName",e.target.value)} required/></label></div>
 <div className="grid grid-cols-2 gap-2"><label>Teléfono<input className="input w-full" inputMode="tel" value={order.phone} onChange={e=>field("phone",e.target.value.replace(/\s/g,""))} required/></label><label>Correo cliente<input className="input w-full" type="email" value={order.email} onChange={e=>field("email",e.target.value)} required/></label></div>
 <label className="block">Departamento<select className="input w-full" value={order.stateId} onChange={e=>{setOrder(p=>({...p,stateId:e.target.value,cityId:"",areaId:"",latitude:0,longitude:0}));setQuote(null);setPositionConfirmed(false)}} required><option value="">Elegir</option>{regions.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
 <label className="block">Municipio<select className="input w-full" value={order.cityId} onChange={e=>{const c=cityChoices.find(v=>v.id===e.target.value);setOrder(p=>({...p,cityId:e.target.value,areaId:"",latitude:c?.latitude??0,longitude:c?.longitude??0}));setQuote(null);setPositionConfirmed(false)}} required><option value="">Elegir</option>{cityChoices.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 <label className="block">Poblado / zona<select className="input w-full" value={order.areaId} onChange={e=>{field("areaId",e.target.value);setPositionConfirmed(false)}} required><option value="">Elegir opción de Boxful</option>{areaChoices.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
 <label className="block">Dirección completa<input className="input w-full" value={order.address} onChange={e=>{field("address",e.target.value);setPositionConfirmed(false)}} required/></label>
 <label className="block">Referencia de entrega<input className="input w-full" value={order.referencePoint} onChange={e=>{field("referencePoint",e.target.value);setPositionConfirmed(false)}} required/></label>
 <details className="card p-2"><summary>Ubicación del destino (coordenadas)</summary><p className="text-sm text-muted">Se cargan las coordenadas de referencia del municipio; revisalas y reemplazalas por el pin correcto si es necesario.</p><div className="grid grid-cols-2 gap-2"><label>Latitud<input className="input w-full" type="number" step="any" value={order.latitude||""} onChange={e=>{field("latitude",Number(e.target.value));setPositionConfirmed(false)}} required/></label><label>Longitud<input className="input w-full" type="number" step="any" value={order.longitude||""} onChange={e=>{field("longitude",Number(e.target.value));setPositionConfirmed(false)}} required/></label></div></details>
 <label className="flex gap-2"><input type="checkbox" checked={positionConfirmed} onChange={e=>{setPositionConfirmed(e.target.checked);setQuote(null)}}/>Confirmo la ubicación y dirección de entrega del cliente.</label>
 <label className="block">Fecha y hora de recolección (Guatemala)<input className="input w-full" type="datetime-local" value={order.pickupDate.slice(0,16)} onChange={e=>field("pickupDate",e.target.value?e.target.value+":00-06:00":"")} required/></label>
 <div className="grid grid-cols-2 gap-2">{(["weight","width","height","length"] as const).map((k,i)=><label key={k}>{["Peso (lb)","Ancho (cm)","Alto (cm)","Largo (cm)"][i]}<input className="input w-full" type="number" step="0.1" min="0.1" value={order[k]||""} onChange={e=>field(k,Number(e.target.value))} required/></label>)}</div>
 <label className="block">Pago<select className="input w-full" value={order.payment} onChange={e=>field("payment",e.target.value as ShipmentOrder["payment"])}><option value="contra_entrega">Contra entrega</option><option value="pagado">Ya pagado</option></select></label>
 <h3 className="font-semibold">Productos del inventario</h3>
 <input className="input w-full" placeholder="Buscar producto" value={search} onChange={e=>setSearch(e.target.value)}/>
 {search.trim()&&<div className="max-h-40 overflow-y-auto space-y-1">{products.filter(p=>p.name.toLowerCase().includes(search.trim().toLowerCase())).slice(0,20).map(p=><button className="btn w-full justify-start text-left" key={p.id} type="button" onClick={()=>product(p)}>{p.name} · Q{p.price} · {p.base?.stock??p.stock} disponibles</button>)}</div>}
 {order.items.map(i=><div className="card p-2" key={i.id}><b>{i.name}</b><div className="grid grid-cols-3 gap-2"><label>Talla<input className="input w-full" value={i.size} onChange={e=>line(i.id,{size:e.target.value})} required/></label><label>Unidades<input className="input w-full" type="number" min="1" value={i.qty} onChange={e=>line(i.id,{qty:Number(e.target.value)})} required/></label><label>Precio Q<input className="input w-full" type="number" min="0.01" step="0.01" value={i.price} onChange={e=>line(i.id,{price:Number(e.target.value)})} required/></label></div><button type="button" className="text-red-600 text-sm" onClick={()=>field("items",order.items.filter(j=>j.id!==i.id))}>Quitar</button></div>)}
 <button className="btn w-full justify-center" disabled={busy||!order.items.length}>Cotizar en Forza (no crea guía)</button>
 {quote&&<div className="card p-3"><b>Forza · costo de courier Q{quote.quote.price}</b><p>Mercadería Q{quote.amounts.subtotal.toFixed(2)} · envío cliente Q{quote.amounts.shipping.toFixed(2)} · cobro guía Q{quote.amounts.codAmount.toFixed(2)}</p><button type="button" className="btn w-full mt-2 bg-emerald-700 text-white justify-center" disabled={!pilot||busy} onClick={()=>run("register")}>Registrar venta y enviar a empaque</button></div>}
 </form>
 <section className="card p-4 space-y-3"><h2 className="text-lg font-bold">2. Empacar y emitir guía</h2>
 {jobs.map(j=><button type="button" className={"card p-3 text-left block w-full "+(active===j.id?"ring-2 ring-emerald-600":"")} key={j.id} onClick={()=>{setActive(j.id);setReview(false)}}><b>{j.payload.firstName} {j.payload.lastName}</b><p>{j.reference} · {j.guide||({draft:"Pendiente de empaque",creating:"Emisión en proceso",uncertain:"Revisar Boxful",created:"Emitida"}[j.state]??j.state)}</p></button>)}
 {!jobs.length&&<p className="text-muted">Sin pedidos del nuevo flujo. Las ventas anteriores no aparecen aquí ni se modificarán.</p>}
 {current&&<div className="space-y-3 border-t pt-3"><h3 className="font-bold">{current.reference} · {current.payload.firstName} {current.payload.lastName}</h3><p>{current.payload.address} · {current.payload.referencePoint}</p><b>{done}/{total} prendas verificadas</b>
 {current.payload.items.map(i=><div key={i.id} className="flex justify-between items-center gap-2 border-b py-3"><div><b>{i.name}</b><p>Talla {i.size} · {i.qty} ud.</p></div><div className="flex items-center gap-2"><button className="btn min-h-11" disabled={busy||current.state!=="draft"||!(current.counts[i.id]||0)} onClick={()=>run("counts",{...current.counts,[i.id]:(current.counts[i.id]??0)-1})}>−</button><b>{current.counts[i.id]??0}/{i.qty}</b><button className="btn min-h-11" disabled={busy||current.state!=="draft"||current.counts[i.id]===i.qty} onClick={()=>run("counts",{...current.counts,[i.id]:(current.counts[i.id]??0)+1})}>+</button></div></div>)}
 {current.state==="draft"&&<><label className="flex gap-2"><input type="checkbox" disabled={done!==total} checked={review} onChange={e=>setReview(e.target.checked)}/>Confirmo prendas, tallas, dirección y cobro.</label><button className="btn w-full min-h-12 bg-emerald-700 text-white justify-center" disabled={!pilot||busy||!review||done!==total||total===0} onClick={()=>run("issue")}>Confirmar empaque y crear guía real</button></>}
 {current.state==="created"&&current.label_url&&<a className="btn w-full bg-emerald-700 text-white justify-center" href={current.label_url} target="_blank" rel="noopener">Abrir guía original de Forza · {current.guide}</a>}
 {(current.state==="uncertain"||current.state==="creating")&&<p className="bg-amber-100 text-amber-950 p-3 rounded">Emisión bloqueada hasta verificar el historial de Boxful. No se reintenta automáticamente.</p>}
 </div>}
 </section></div></div>
}
