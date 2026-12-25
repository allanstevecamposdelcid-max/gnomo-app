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
