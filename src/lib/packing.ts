export type SaleLine = {id:string; product_id:string|null; stock_product_id:string|null; product_name:string; qty:number};
export type PackingSale = {id:string;order_number:string;customer_name:string;tracking_number:string;payment_type:string;total:number;status:string;created_at:string;sale_items:SaleLine[]};
export type ProductRef = {id:string;name:string};
export type PackingLine = {id:string;name:string;size:string|null;base:string|null;qty:number};
export type PackingState = {sale_id:string;fingerprint:string;version:string;counts:Record<string,number>;packed_at:string|null;updated_at:string};
export type ShipmentInfo = {shipmentNumber?:string;status?:number;customerName?:string;customerAddress?:string;courier?:string;cod?:boolean;codAmount?:number;statusHistory?:{status?:number;statusDescription?:string}[]};
export type BoxCheck = {ok:boolean;reason:string;courier?:string;destination?:string;amount?:number;checkedAt:string};
export const normalized=(x:string)=>x.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim().replace(/ +/g," ");
export const guideValid=(x:string)=>/^(FD\d{6,14}|B\d{6,14}(?:-\d{1,4})?)$/i.test(x.trim());
function sizeToken(s:string):string|null {
  const explicit=s.match(/\btalla\s*[:=-]?\s*(XXXL|XXL|XL|XS|S|M|L|[3-4]\d)\b/i);
  const last=s.match(/(?:^|[\s(/-])(XXXL|XXL|XL|XS|S|M|L)\)?\s*$/i);
  const first=s.match(/^(XXXL|XXL|XL|XS|S|M|L)\s+/i);
  const sizes=[explicit,last,first].filter(Boolean).map(m=>m![1].toUpperCase());
  return sizes.length && sizes.every(i=>i===sizes[0])?sizes[0]:null;
}
export function packingLines(s: PackingSale,products:ProductRef[]):PackingLine[]{
  const lookup=new Map(products.map(p=>[p.id,p.name]));
  return s.sale_items.map(i=>{
    const base=lookup.get(i.stock_product_id??"")??null;
    const product=lookup.get(i.product_id??"")??null;
    const sizes=[sizeToken(i.product_name),product&&sizeToken(product),base&&sizeToken(base)].filter(Boolean);
    const accessory=/\b(billetera|collar|brazalete|pulsera|llavero)\b/i.test(i.product_name);
    return {id:i.id,name:i.product_name.trim(),size:sizes.length?(sizes.every(x=>x===sizes[0])?sizes[0]:null):accessory?"Única":null,base:base!==product?base:null,qty:i.qty};
  });
}
export function validateBox(s:PackingSale,info:ShipmentInfo|null):BoxCheck {
  const checkedAt=new Date().toISOString();
  if(!info || info.shipmentNumber?.trim().toUpperCase()!==s.tracking_number.trim().toUpperCase())return {ok:false,reason:"No se encontró la guía exacta en Boxful.",checkedAt};
  const details={checkedAt,courier:info.courier,destination:info.customerAddress,amount:info.codAmount};
  if(!info.customerName||normalized(info.customerName)!==normalized(s.customer_name))return {ok:false,reason:"El nombre de Boxful no coincide exactamente con contabilidad.",...details};
  if(info.status!==-1&&info.status!==1)return {ok:false,reason:"La guía no está en estado de creación/registro. Verificá el envío antes de empacar.",...details};
  if(info.statusHistory?.some(h=>typeof h.status==="number"&&h.status!==-1&&h.status!==1))return {ok:false,reason:"La guía tiene movimientos posteriores al registro.",...details};
  if(s.payment_type==="contra_entrega") {
    const expected=Number(s.total)+(Number(s.total)<300?35:0);
    if(info.cod!==true||typeof info.codAmount!=="number"||Math.abs(info.codAmount-expected)>0.01)return {ok:false,reason:"El cobro no coincide con la venta más envío (Q35 si es menor a Q300).",...details};
  } else if(info.cod===true&&Number(info.codAmount??0)>0)return {ok:false,reason:"La venta aparece pagada, pero la guía tiene cobro contra entrega.",...details};
  return {ok:true,reason:"Guía, cliente y cobro coinciden; pendiente de recolección.",...details};
}
export function validateCounts(lines:PackingLine[],counts:Record<string,number>,finish:boolean){
  if(!lines.length||lines.some(i=>!i.size||!i.name||!Number.isInteger(i.qty)||i.qty<1))throw Error("Hay productos o tallas sin confirmar.");
  if(Object.keys(counts).some(k=>!lines.some(i=>i.id===k)))throw Error("El contenido cambió.");
  for(const i of lines){const n=counts[i.id]??0;if(!Number.isInteger(n)||n<0||n>i.qty||(finish&&n!==i.qty))throw Error("Verificá todas las cantidades antes de cerrar.");}
}
