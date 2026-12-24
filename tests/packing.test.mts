import test from "node:test";
import assert from "node:assert/strict";
import {guideValid,packingLines,validateBox,validateCounts,type PackingSale,type ShipmentInfo} from "../src/lib/packing.ts";
const sale:PackingSale={id:"test",order_number:"GN-DEMO",customer_name:"Cliente Ejemplo",tracking_number:"FD12345678",payment_type:"contra_entrega",total:150,status:"pendiente",created_at:"2026-12-24",sale_items:[{id:"1",product_id:"a",stock_product_id:"b",product_name:"Seraph Tee manga larga M",qty:2}]};
const guide:ShipmentInfo={shipmentNumber:sale.tracking_number,customerName:sale.customer_name,cod:true,codAmount:185,status:-1,statusHistory:[]};
test("guía exacta, estado de creación y cobro",()=>{
 assert(guideValid(sale.tracking_number));assert(guideValid("B264327937-1"));assert(!guideValid("FD123%"));
 assert(validateBox(sale,guide).ok);
 assert(!validateBox(sale,{...guide,shipmentNumber:"FD12345679"}).ok);
 assert(!validateBox(sale,{...guide,customerName:"Otra persona"}).ok);
 assert(!validateBox(sale,{...guide,status:4}).ok);
 assert(!validateBox(sale,{...guide,codAmount:150}).ok);
 assert(validateBox({...sale,total:300},{...guide,codAmount:300}).ok);
 assert(!validateBox(sale,{...guide,statusHistory:[{status:2}]}).ok);
});
test("tallas coherentes y cantidades por unidad",()=>{
 const lines=packingLines(sale,[{id:"a",name:"Seraph Tee manga larga M"},{id:"b",name:"Manga larga lisa M"}]);
 assert.equal(lines[0].size,"M");assert.doesNotThrow(()=>validateCounts(lines,{"1":1},false));
 assert.throws(()=>validateCounts(lines,{"1":1},true));assert.throws(()=>validateCounts(lines,{"1":3},false));
 assert.doesNotThrow(()=>validateCounts(lines,{"1":2},true));
 assert.throws(()=>validateCounts(lines,{"1":2,"fake":1},true));
 const mismatch=packingLines(sale,[{id:"b",name:"Manga larga lisa L"}]);assert.equal(mismatch[0].size,null);
 assert.throws(()=>validateCounts(mismatch,{"1":2},true));
});
