import {NextRequest,NextResponse} from "next/server";
import {createClient} from "@supabase/supabase-js";
import {createHash,randomUUID} from "node:crypto";
import {guideValid,packingLines,validateBox,validateCounts,type PackingSale,type ProductRef,type PackingState,type ShipmentInfo} from "@/lib/packing";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store, private"};
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers});
class Problem extends Error {constructor(message:string,public code=400){super(message)}}
function sessionDb(token:string){
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
 if(!url||!key||!process.env.PACKING_ALLOWED_EMAILS)throw new Problem("La mesa de empaque todavía no está configurada.",503);
 return createClient(url,key,{auth:{autoRefreshToken:false,persistSession:false},global:{headers:{Authorization:"Bearer "+token}}});
}
type Db=ReturnType<typeof sessionDb>;
async function authorize(req:NextRequest){
 const token=req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
 if(!token)throw new Problem("Ingresá con tu cuenta de trabajo.",401);
 const db=sessionDb(token);
 const {data,error}=await db.auth.getUser(token);
 const emails=(process.env.PACKING_ALLOWED_EMAILS??"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
 if(error||!data.user?.email||!emails.includes(data.user.email.toLowerCase()))throw new Problem("Cuenta no autorizada para empaque.",403);
 return {db,userId:data.user.id};
}
// Credentials live only in encrypted server environment variables. This preview
// checks access and reads addresses; it never creates an actual shipment.
async function boxfulConnectionStatus(){
 const email=process.env.BOXFUL_EMAIL,password=process.env.BOXFUL_PASSWORD;
 if(!email||!password)return {connected:false,message:"Falta configurar la conexión privada de Boxful."};
 const base=process.env.BOXFUL_ENV==="development"?"https://devapi.goboxful.com":"https://api.goboxful.com";
 const opts={cache:"no-store" as const,signal:AbortSignal.timeout(12000)};
 try{
  const auth=await fetch(base+"/auth/v2/client",{...opts,method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({email,password})});
  if(!auth.ok)return {connected:false,message:"Boxful rechazó la conexión. Revisá las credenciales autorizadas."};
  const session=await auth.json() as {accessToken?:unknown};
  if(typeof session.accessToken!=="string")return {connected:false,message:"Boxful no devolvió una sesión válida."};
  const res=await fetch(base+"/addresses",{...opts,headers:{"Accept":"application/json","Authorization":"Bearer "+session.accessToken}});
  if(!res.ok)return {connected:false,message:"No pudimos consultar las direcciones de recolección."};
  const data=await res.json() as {addresses?:Array<{address?:string;referencePoint?:string}>};
  if(!Array.isArray(data.addresses))return {connected:false,message:"Boxful no devolvió las direcciones en el formato esperado."};
  const amberes=data.addresses.some(a=>/amberes/i.test((a.address??"")+" "+(a.referencePoint??"")));
  return {connected:true,environment:process.env.BOXFUL_ENV==="development"?"Desarrollo":"Producción (solo consulta)",pickupCount:data.addresses.length,amberes,message:"Conexión verificada. No se creó ningún envío."};
 }catch{return {connected:false,message:"Boxful no respondió. No se creó ningún envío."}}
}
const selection="id,order_number,customer_name,tracking_number,payment_type,total,status,created_at,sale_items(id,product_id,stock_product_id,product_name,qty)";
async function getSales(db:Db){
 let sales:PackingSale[]=[];
 for(let start=0;;start+=200){
  const {data,error}=await db.from("sales").select(selection).in("status",["pendiente","enviado"]).order("created_at",{ascending:false}).order("id").range(start,start+199);
  if(error)throw new Problem("No se pudo consultar contabilidad.",502);
  sales=sales.concat((data??[]) as PackingSale[]);if(!data||data.length<200)break;
 }
 return sales;
}
async function getLines(db:Db,s: PackingSale){
 const ids=[...new Set(s.sale_items.flatMap(i=>[i.product_id,i.stock_product_id]).filter((x):x is string=>!!x))];
 let products:ProductRef[]=[];
 if(ids.length){const {data,error}=await db.from("products").select("id,name").in("id",ids);if(error)throw new Problem("No se pudo comprobar las tallas.",502);products=data as ProductRef[]}
 return packingLines(s,products);
}
function fingerprint(s:PackingSale,lines:ReturnType<typeof packingLines>){
 return createHash("sha256").update(JSON.stringify([s.id,s.tracking_number,s.customer_name,s.payment_type,s.total,s.status,[...lines].sort((a,b)=>a.id.localeCompare(b.id))])).digest("hex");
}
async function detail(db:Db,id:string,check=true){
 if(!/^[a-f0-9-]{36}$/i.test(id))throw new Problem("Venta no válida.");
 const {data,error}=await db.from("sales").select(selection).eq("id",id).maybeSingle();
 if(error||!data)throw new Problem("Venta no encontrada.",404);
 const s=data as PackingSale;
 const lines=await getLines(db,s);
 const fp=fingerprint(s,lines);
 const {data:rec,error:stateError}=await db.from("packing_checks").select("sale_id,fingerprint,version,counts,packed_at,updated_at").eq("sale_id",id).maybeSingle();
 if(stateError)throw new Problem("Falta configurar la tabla de empaque.",503);
 const state=rec as PackingState|null;
 const counts=state?.fingerprint===fp?state.counts:{};
 const reasons:string[]=[];
 if(s.status!=="pendiente")reasons.push("La venta no está pendiente en contabilidad.");
 if(!guideValid(s.tracking_number))reasons.push("La guía falta o no tiene el formato esperado.");
 if(!lines.length||lines.some(i=>!i.size||!i.name||!Number.isInteger(i.qty)||i.qty<1))reasons.push("Falta confirmar el diseño o la talla en contabilidad.");
 // Look through all ledger records, not just the selected status. Do not match by name alone.
 if(guideValid(s.tracking_number)){
   const {data:matches,error:matchError}=await db.from("sales").select("id").ilike("tracking_number",s.tracking_number.trim());
   if(matchError||matches?.length!==1||matches[0].id!==id)reasons.push("La guía es duplicada o no coincide de forma única.");
 }
 let box=null;
 if(check&&guideValid(s.tracking_number)){
   try{
    const response=await fetch("https://api.goboxful.com/tracking/"+encodeURIComponent(s.tracking_number.trim().toUpperCase()),{cache:"no-store",signal:AbortSignal.timeout(9000)});
    if(!response.ok)throw Error("tracking");
    const result=await response.json() as {shipment?:ShipmentInfo};
    box=validateBox(s,result.shipment??null);
   }catch{box={ok:false,reason:"Boxful no respondió. No se puede confirmar el empaque.",checkedAt:new Date().toISOString()};}
   if(!box.ok)reasons.push(box.reason);
 }
 return {sale:s,lines,fingerprint:fp,counts,version:state?.version??null,packedAt:state?.fingerprint===fp?state.packed_at:null,box,reasons};
}
function errorReply(e:unknown){return e instanceof Problem?reply({error:e.message},e.code):reply({error:"No se pudo completar la operación. Volvé a intentar."},500);}
export async function GET(req:NextRequest){
 if(req.nextUrl.searchParams.get("dispatch")==="1")return getDispatch(req);
 try{
  const {db}=await authorize(req);
  if(req.nextUrl.searchParams.get("connection")==="boxful")return reply(await boxfulConnectionStatus());
  const id=req.nextUrl.searchParams.get("sale");
  if(id)return reply(await detail(db,id));
  const sales=await getSales(db);
  // Mark packed only for a saved checklist matching the current sale and product names.
  const checks=new Map<string,PackingState>();
  for(let start=0;start<sales.length;start+=100){
   const {data,error}=await db.from("packing_checks").select("sale_id,fingerprint,version,counts,packed_at,updated_at").in("sale_id",sales.slice(start,start+100).map(s=>s.id));
   if(error)throw new Problem("Falta configurar la tabla de empaque.",503);
   for(const record of (data??[]) as PackingState[])checks.set(record.sale_id,record);
  }
  const packedSales=sales.filter(s=>checks.get(s.id)?.packed_at);
  const productIds=[...new Set(packedSales.flatMap(s=>s.sale_items.flatMap(i=>[i.product_id,i.stock_product_id])).filter((x):x is string=>!!x))];
  let productRefs:ProductRef[]=[];
  for(let start=0;start<productIds.length;start+=100){
   const {data,error}=await db.from("products").select("id,name").in("id",productIds.slice(start,start+100));
   if(error)throw new Problem("No se pudo comprobar las tallas.",502);
   productRefs=productRefs.concat((data??[]) as ProductRef[]);
  }
  // Only operational information; no unit costs, profits or financial history.
  return reply({sales:sales.map(s=>{
   const record=checks.get(s.id);const packed=!!record?.packed_at&&record.fingerprint===fingerprint(s,packingLines(s,productRefs));
   return {id:s.id,order:s.order_number,client:s.customer_name,guide:s.tracking_number,status:s.status,date:s.created_at,qty:s.sale_items.reduce((n,i)=>n+i.qty,0),packed};
  }),checkedAt:new Date().toISOString()});
 }catch(e){return errorReply(e)}
}
export async function POST(req:NextRequest){
 if(req.nextUrl.searchParams.get("dispatch")==="1")return postDispatch(req);
 try{
  const {db,userId}=await authorize(req);
  const body=await req.json() as {saleId?:string;fingerprint?:string;version?:string|null;counts?:Record<string,number>;action?:string;labelConfirmed?:boolean};
  if(!body.saleId||!["save","finish","reopen"].includes(body.action??"")||!body.counts||typeof body.counts!=="object"||Array.isArray(body.counts))throw new Problem("Solicitud inválida.");
  const d=await detail(db,body.saleId);
  if(d.reasons.length||!d.box?.ok)throw new Problem(d.reasons.join(" ")||"Verificá la guía.",409);
  if(body.fingerprint!==d.fingerprint||body.version!==d.version)throw new Problem("El pedido cambió o alguien más lo actualizó. Recargá.",409);
  if(d.packedAt&&body.action!=="reopen")throw new Problem("El paquete ya está empacado.",409);
  if(body.action==="finish"&&body.labelConfirmed!==true)throw new Problem("Confirmá que la etiqueta física corresponde a esta guía.");
  if(body.action==="reopen"&&!d.packedAt)throw new Problem("El paquete todavía no está cerrado.");
  const counts=body.action==="reopen"?{}:body.counts;
  try{validateCounts(d.lines,counts,body.action==="finish")}catch(e){throw new Problem((e as Error).message)}
  const row={sale_id:d.sale.id,fingerprint:d.fingerprint,counts,version:randomUUID(),packed_at:body.action==="finish"?new Date().toISOString():null,updated_at:new Date().toISOString(),updated_by:userId};
  if(d.version){
   const {data,error}=await db.from("packing_checks").update(row).eq("sale_id",d.sale.id).eq("version",d.version).select("version");
   if(error||data.length!==1)throw new Problem("El empaque cambió en otro dispositivo. Recargá.",409);
  } else {
   const {error}=await db.from("packing_checks").insert(row);
   if(error)throw new Problem("No se pudo guardar o ya existe un empaque. Recargá.",409);
  }
  return reply(await detail(db,d.sale.id));
 }catch(e){return errorReply(e)}
}

// Server-only Boxful adapter. Never expose tokens or pass credentials to the browser.
// The create endpoint must be called only after durable dispatch state has been claimed.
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
type ShipmentResult = {id:string;shipmentNumber:string;labelUrl:string;courierName:string};

const exact = (s:unknown)=>typeof s==="string"&&s.trim().length>0;
const positive=(x:unknown)=>typeof x==="number"&&Number.isFinite(x)&&x>0;
const money=(x:number)=>Math.round(x*100)/100;
const normal=(s:string)=>s.trim().toLowerCase();
function calcAmounts(o:ShipmentOrder){
 const subtotal=money(o.items.reduce((n,i)=>n+i.qty*i.price,0));
 const shipping=subtotal>=300?0:35;
 return {subtotal,shipping,cod:o.payment==="contra_entrega",codAmount:o.payment==="contra_entrega"?money(subtotal+shipping):0};
}
function validateOrder(o:ShipmentOrder,ctx:Context,now=Date.now()){
 if(!o||!/^[-A-Z0-9_]{3,80}$/i.test(o.reference)||![o.firstName,o.lastName,o.address,o.referencePoint].every(exact))throw Error("Faltan datos o referencia única del pedido.");
 if(!/^[0-9]{8}$/.test(o.phone)||!/^\S+@\S+\.\S+$/.test(o.email))throw Error("Completá el teléfono de Guatemala y el correo del cliente.");
 if(![o.width,o.height,o.length,o.weight].every(positive))throw Error("Confirmá peso y dimensiones reales del paquete.");
 if(!Number.isFinite(o.latitude)||!Number.isFinite(o.longitude)||o.latitude<13||o.latitude>19||o.longitude< -93||o.longitude> -87)throw Error("Confirmá ubicación válida en Guatemala.");
 if(!["contra_entrega","pagado"].includes(o.payment)||!Array.isArray(o.items)||o.items.length===0||o.items.some(i=>!exact(i.id)||!exact(i.name)||!exact(i.size)||!Number.isInteger(i.qty)||i.qty<1||!positive(i.price)))throw Error("El pedido requiere productos, tallas, cantidades y precio válidos.");
 if(new Set(o.items.map(i=>i.id)).size!==o.items.length)throw Error("Hay productos repetidos: consolidá sus cantidades.");
 const date=Date.parse(o.pickupDate);if(!Number.isFinite(date)||date<=now||date>now+30*86400000)throw Error("Elegí una fecha futura de recolección.");
 const city=ctx.regions.find(r=>r.id===o.stateId)?.Cities.find(c=>c.id===o.cityId);
 const area=ctx.areas.find(a=>a.id===o.areaId&&a.parentId===o.cityId&&a.levelKey==="poblados_gt");
 if(!city||!area)throw Error("Elegí departamento, municipio y poblado exactos de Boxful.");
 if(!ctx.pickup.id||!ctx.pickup.clientId)throw Error("No se encontró la dirección de recolección de Amberes.");
 return {city,area};
}
function makePayloads(o:ShipmentOrder,ctx:Context,now=Date.now()){
 const {area}=validateOrder(o,ctx,now),amounts=calcAmounts(o);
 const packageData={content:o.items.map(i=>i.qty+"x "+i.name+" / "+i.size).join("; "),width:o.width,height:o.height,length:o.length,weight:o.weight,price:amounts.subtotal};
 const extra=[{levelKey:area.levelKey,valueId:area.id}];
 const quote={clientId:ctx.pickup.clientId,recolectionDateTime:new Date(o.pickupDate).toISOString(),packages:[packageData],cod:amounts.cod,codAmount:amounts.codAmount,recolectionAddressId:ctx.pickup.id,customerAddress:{latitude:o.latitude,longitude:o.longitude,stateId:o.stateId,cityId:o.cityId,extraLevels:extra}};
 const shipment={recolectionDate:new Date(o.pickupDate).toISOString(),recolectionAddressId:ctx.pickup.id,parcels:[{...packageData,isFragile:false}],cod:amounts.cod,codAmount:amounts.codAmount,customerPhone:o.phone,customerPhoneAreaCode:"+502",customerName:o.firstName.trim(),customerLastname:o.lastName.trim(),customerEmail:o.email,customerAddress:o.address.trim(),customerState:o.stateId,customerCity:o.cityId,customerAddressReferencePoint:o.referencePoint.trim(),instructions:"Pedido GNOMO "+o.reference+"; "+packageData.content,customerAddressLatitude:o.latitude,customerAddressLongitude:o.longitude,customerExtraLevels:extra};
 return {quote,shipment,amounts};
}
function chooseForza(list:unknown):ForzaQuote{
 if(!Array.isArray(list))throw Error("Boxful no devolvió una cotización válida.");
 const matches=list.filter(x=>x&&normal(String(x.name??""))==="forza"&&exact(x.id)&&positive(x.price)&&Number.isFinite(x.codCommissionPercentage));
 if(matches.length!==1)throw Error("Forza no aparece como opción única para este destino. No se genera guía.");
 const {id,name,price,codCommissionPercentage,estimatedDelivery}=matches[0];
 return {id,name,price,codCommissionPercentage,estimatedDelivery};
}
function validateShipmentResult(out:unknown):ShipmentResult{
 const x=(out as {shipmentData?:ShipmentResult})?.shipmentData;
 if(!x||!exact(x.id)||!/^FD\d+$/i.test(x.shipmentNumber)||normal(x.courierName??"")!=="forza"||!exact(x.labelUrl))throw Error("Respuesta no concluyente: revisar Boxful antes de volver a intentar.");
 let url:URL;try{url=new URL(x.labelUrl)}catch{throw Error("Boxful devolvió un enlace no válido.")}
 if(url.protocol!=="https:"||url.hostname!=="boxful.sfo3.digitaloceanspaces.com"||!url.pathname.toLowerCase().endsWith(".pdf"))throw Error("La guía no trae un PDF original reconocido; revisar Boxful.");
 return {id:x.id,shipmentNumber:x.shipmentNumber,labelUrl:x.labelUrl,courierName:x.courierName};
}
function countsComplete(o:ShipmentOrder,counts:Record<string,number>){
 return !!counts&&Object.keys(counts).length===o.items.length&&o.items.every(i=>counts[i.id]===i.qty);
}
const boxfulBase=()=>process.env.BOXFUL_ENV==="development"?"https://devapi.goboxful.com":"https://api.goboxful.com";
async function boxfulRequest(path:string,token?:string,body?:unknown){
 const r=await fetch(boxfulBase()+path,{cache:"no-store",signal:AbortSignal.timeout(12000),method:body===undefined?"GET":"POST",headers:{"Accept":"application/json",...(body===undefined?{}:{"Content-Type":"application/json"}),...(token?{"Authorization":"Bearer "+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 if(!r.ok)throw Error("Boxful respondió HTTP "+r.status+".");
 return r.json();
}
async function boxfulToken(){
 if(!process.env.BOXFUL_EMAIL||!process.env.BOXFUL_PASSWORD)throw Error("Boxful aún no está configurado.");
 const auth=await boxfulRequest("/auth/v2/client",undefined,{email:process.env.BOXFUL_EMAIL,password:process.env.BOXFUL_PASSWORD});
 if(!exact(auth.accessToken))throw Error("Boxful no devolvió una sesión válida.");
 return auth.accessToken as string;
}
async function boxfulContext(token:string):Promise<Context>{
 const [a,r,z]=await Promise.all([boxfulRequest("/addresses",token),boxfulRequest("/states",token),boxfulRequest("/states/extra-address-levels",token)]);
 const pickups=(a.addresses??[]).filter((v:Pickup)=>/amberes/i.test([v.alias,v.address,v.referencePoint].join(" ")));
 if(pickups.length!==1||!Array.isArray(r.states)||!Array.isArray(z.extraAddressLevels))throw Error("No se pudo confirmar una única recolección en Amberes o los destinos de Guatemala.");
 return {pickup:pickups[0],regions:r.states,areas:z.extraAddressLevels};
}

type Job={id:string;reference:string;sale_id:string;payload:ShipmentOrder;state:string;quote_price:number;counts:Record<string,number>;guide:string|null;label_url:string|null};
const columns="id,reference,sale_id,payload,state,quote_price,counts,guide,label_url";
function pilotAllowed(reference:string){return process.env.VERCEL_ENV==="preview"&&process.env.BOXFUL_PILOT_REFERENCE===reference&&process.env.BOXFUL_PILOT_REFERENCE.length>0;}
async function getJob(db:Db,id:string){
 const {data,error}=await db.from("packing_dispatches").select(columns).eq("id",id).maybeSingle();
 if(error||!data)throw new Problem("No se encontró el pedido.",404);
 return data as Job;
}
async function canonicalItems(db:Db,items:Item[]){
 if(!Array.isArray(items)||!items.length||items.length>50)throw new Problem("Agregá productos.");
 const ids=[...new Set(items.map(i=>i.id))];if(ids.length!==items.length)throw new Problem("Consolidá cantidades repetidas.");
 if(ids.some(i=>typeof i!=="string"||!/^[a-f0-9-]{36}$/i.test(i)))throw new Problem("Producto no válido.");
 const {data,error}=await db.from("products").select("id,name,price,active,base:base_product_id(name)").in("id",ids).eq("active",true);
 if(error||data?.length!==ids.length)throw new Problem("Hay productos no disponibles.");
 return items.map(i=>{const p=data!.find(v=>v.id===i.id)!;if(i.name!==p.name)throw new Problem("El catálogo cambió. Volvé a elegir el producto.");
 const size=String(i.size??"").trim().toUpperCase();if(!/^(XXXL|XXL|XL|XS|S|M|L|[3-4][0-9]|ÚNICA|UNICA)$/.test(size))throw new Problem("Verificá la talla de cada producto.");
 const sizeOf=(n:string)=>n.match(/(?:^|[\s(/-])(XXXL|XXL|XL|XS|S|M|L)\)?\s*$/i)?.[1]?.toUpperCase()||n.match(/^\s*(XXXL|XXL|XL|XS|S|M|L)\s+/i)?.[1]?.toUpperCase();
 const base=p.base as unknown as {name:string}|null;
 const expected=[sizeOf(p.name),base?.name&&sizeOf(base.name)].filter(Boolean);
 if(expected.some(v=>v!==size))throw new Problem("La talla no coincide con el producto de contabilidad.");
 return {id:p.id,name:p.name,size,qty:i.qty,price:i.price};});
}
function fail(e:unknown){return e instanceof Problem?reply({error:e.message},e.code):reply({error:e instanceof Error?e.message:"No se pudo completar."},400);}
async function getDispatch(req:NextRequest){
 try{
  const {db}=await authorize(req);
  const {data:jobs,error}=await db.from("packing_dispatches").select(columns).order("created_at",{ascending:false}).limit(50);
  if(error)throw new Problem("La estructura de pedidos aún no está disponible.",503);
  if(req.nextUrl.searchParams.get("catalog")!=="1")return reply({jobs});
  const {data:products,error:pe}=await db.from("products").select("id,name,price,stock,base:base_product_id(name,stock)").eq("active",true).order("name");
  if(pe)throw new Problem("No se pudo consultar catálogo.",502);
  const token=await boxfulToken(),ctx=await boxfulContext(token);
  return reply({jobs,products,regions:ctx.regions,areas:ctx.areas,pilot:!!process.env.BOXFUL_PILOT_REFERENCE&&process.env.VERCEL_ENV==="preview"});
 }catch(e){return fail(e)}
}
async function postDispatch(req:NextRequest){
 try{
  const {db}=await authorize(req),b=await req.json() as {action?:string;order?:ShipmentOrder;jobId?:string;counts?:Record<string,number>;reviewed?:boolean;quotePrice?:number};
  if(b.action==="quote"||b.action==="register"){
   if(!b.order)throw new Problem("Faltan datos.");
   const o={...b.order,reference:String(b.order.reference??"").trim().toUpperCase(),items:await canonicalItems(db,b.order.items)};
   if(b.action==="register"&&!pilotAllowed(o.reference))throw new Problem("Registro real desactivado. Esperá la referencia autorizada del piloto.",403);
   const token=await boxfulToken(),ctx=await boxfulContext(token),payload=makePayloads(o,ctx),quote=chooseForza(await boxfulRequest("/courier/available",token,payload.quote));
   if(b.action==="quote")return reply({quote,amounts:payload.amounts});
   if(b.quotePrice!==quote.price)throw new Problem("La tarifa cambió; cotizá otra vez.",409);
   const {data,error}=await db.rpc("packing_dispatch_register",{p_reference:o.reference,p_payload:o,p_quote_price:quote.price});
   if(error)throw new Problem("No se registró el pedido: "+error.message,409);
   return reply({job:await getJob(db,data)});
  }
  if(!b.jobId||!/^[a-f0-9-]{36}$/i.test(b.jobId)||!b.counts)throw new Problem("Solicitud incompleta.");
  const job=await getJob(db,b.jobId);
  if(b.action==="counts"){
   if(!pilotAllowed(job.reference))throw new Problem("Piloto no habilitado.",403);
   const {error}=await db.rpc("packing_dispatch_counts",{p_id:job.id,p_counts:b.counts});
   if(error)throw new Problem("El pedido cambió o está bloqueado.",409);
   return reply({job:await getJob(db,job.id)});
  }
  if(b.action!=="issue")throw new Problem("Acción no válida.");
  if(job.state==="created")return reply({job}); // Reprint the same PDF, never create again.
  if(job.state!=="draft")throw new Problem("Guía en proceso o respuesta incierta. Revisá Boxful antes de volver a intentar.",409);
  if(!pilotAllowed(job.reference)||!b.reviewed||!countsComplete(job.payload,b.counts))throw new Problem("Falta autorización del piloto o verificar todas las prendas.",403);
  const token=await boxfulToken(),ctx=await boxfulContext(token),payload=makePayloads(job.payload,ctx);
  const quote=chooseForza(await boxfulRequest("/courier/available",token,payload.quote));
  if(quote.price!==Number(job.quote_price))throw new Problem("La tarifa de Forza cambió. No se creó una guía.",409);
  const {data:claimed,error:ce}=await db.rpc("packing_dispatch_claim",{p_id:job.id,p_counts:b.counts});
  if(ce||claimed!==true)throw new Problem("No se obtuvo un bloqueo único del pedido. No se emitió otra guía.",409);
  // The only shipment-creation call is below, after the database claim.
  try{
   const x=validateShipmentResult(await boxfulRequest("/shipment",token,{...payload.shipment,courierId:quote.id}));
   const {error}=await db.rpc("packing_dispatch_finish",{p_id:job.id,p_guide:x.shipmentNumber,p_boxful_id:x.id,p_label_url:x.labelUrl});
   if(error)throw Error("La guía se creó pero no se pudo asociar; conciliar.");
   return reply({job:await getJob(db,job.id)});
  }catch{
   await db.rpc("packing_dispatch_uncertain",{p_id:job.id});
   throw new Problem("La respuesta de Boxful no fue concluyente. El pedido queda bloqueado; revisá el historial antes de volver a crear.",409);
  }
 }catch(e){return fail(e)}
}
