-- Owner-authorized pilot: creates separate tables and scoped RPCs; no existing sale is changed.
BEGIN;
CREATE TABLE IF NOT EXISTS public.packing_dispatch_owners (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS public.packing_dispatches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES auth.users(id),
 reference text NOT NULL,
 sale_id uuid UNIQUE NOT NULL REFERENCES public.sales(id),
 payload jsonb NOT NULL,
 quote_price numeric(12,2) NOT NULL,
 counts jsonb NOT NULL DEFAULT '{}',
 state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','creating','created','uncertain')),
 guide text UNIQUE,
 boxful_id text UNIQUE,
 label_url text,
 last_error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,reference)
);
ALTER TABLE public.packing_dispatch_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.packing_dispatches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.packing_dispatch_owners,public.packing_dispatches FROM anon,authenticated;
GRANT SELECT ON public.packing_dispatches TO authenticated;
DROP POLICY IF EXISTS dispatch_rows_owner ON public.packing_dispatches;
CREATE POLICY dispatch_rows_owner ON public.packing_dispatches FOR SELECT TO authenticated USING(owner_id=auth.uid());
-- Only these narrow functions can write dispatch state. The app never gets a service-role key.
CREATE OR REPLACE FUNCTION public.packing_dispatch_register(p_reference text,p_payload jsonb,p_quote_price numeric)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE who uuid:=auth.uid(); job_id uuid:=gen_random_uuid(); prior public.packing_dispatches%ROWTYPE;
 payload_item jsonb; p public.products%ROWTYPE; sale_items jsonb:='[]'; total numeric:=0; sale_id uuid;
BEGIN
 IF who IS NULL OR NOT EXISTS(SELECT 1 FROM public.packing_dispatch_owners WHERE user_id=who) THEN RAISE EXCEPTION 'No autorizado'; END IF;
 IF p_reference !~ '^[A-Z0-9_-]{3,80}$' OR p_payload->>'reference'<>p_reference OR p_quote_price<=0 OR p_quote_price>1000 OR jsonb_typeof(p_payload->'items')<>'array' OR jsonb_array_length(p_payload->'items')<1 THEN RAISE EXCEPTION 'Datos inválidos'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(who::text||':'||p_reference,0));
 SELECT * INTO prior FROM public.packing_dispatches WHERE owner_id=who AND reference=p_reference;
 IF FOUND THEN
  IF prior.payload<>p_payload THEN RAISE EXCEPTION 'La referencia ya existe con otros datos'; END IF;
  RETURN prior.id;
 END IF;
 FOR payload_item IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
  IF (payload_item->>'qty')::integer<1 OR (payload_item->>'price')::numeric<=0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(sale_items) a WHERE a->>'product_id'=payload_item->>'id') THEN RAISE EXCEPTION 'Producto, cantidad o precio inválido'; END IF;
  SELECT * INTO p FROM public.products WHERE id=(payload_item->>'id')::uuid AND active=true;
  IF NOT FOUND OR p.name<>payload_item->>'name' THEN RAISE EXCEPTION 'Producto cambió o no está activo'; END IF;
  sale_items:=sale_items||jsonb_build_array(jsonb_build_object('product_id',p.id,'product_name',p.name,'qty',(payload_item->>'qty')::integer,'unit_price',(payload_item->>'price')::numeric,'unit_cost',p.cost));
  total:=total+(payload_item->>'qty')::integer*(payload_item->>'price')::numeric;
 END LOOP;
 sale_id:=public.create_sale_multi(
  trim(p_payload->>'firstName')||' '||trim(p_payload->>'lastName'),p_payload->>'phone','PENDIENTE-'||job_id::text,p_payload->>'payment',
  'Mesa de empaque · '||p_reference,sale_items,0,p_quote_price,CASE WHEN total>=300 THEN p_quote_price ELSE 0 END);
 INSERT INTO public.packing_dispatches(id,owner_id,reference,sale_id,payload,quote_price) VALUES(job_id,who,p_reference,sale_id,p_payload,p_quote_price);
 RETURN job_id;
END $$;
CREATE OR REPLACE FUNCTION public.packing_dispatch_counts(p_id uuid,p_counts jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE who uuid:=auth.uid(); job public.packing_dispatches%ROWTYPE; i jsonb; qty integer;
BEGIN
 SELECT * INTO job FROM public.packing_dispatches WHERE id=p_id AND owner_id=who FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.packing_dispatch_owners WHERE user_id=who) OR job.state<>'draft' THEN RAISE EXCEPTION 'Pedido bloqueado o no autorizado'; END IF;
 IF jsonb_typeof(p_counts)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_counts) k WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(job.payload->'items') x WHERE x->>'id'=k)) THEN RAISE EXCEPTION 'Checklist inválido'; END IF;
 FOR i IN SELECT value FROM jsonb_array_elements(job.payload->'items') LOOP
  qty:=COALESCE((p_counts->>(i->>'id'))::integer,0);
  IF qty<0 OR qty>(i->>'qty')::integer THEN RAISE EXCEPTION 'Cantidad inválida'; END IF;
 END LOOP;
 UPDATE public.packing_dispatches SET counts=p_counts,updated_at=now() WHERE id=p_id;
END $$;
CREATE OR REPLACE FUNCTION public.packing_dispatch_claim(p_id uuid,p_counts jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE who uuid:=auth.uid(); job public.packing_dispatches%ROWTYPE; s public.sales%ROWTYPE; i jsonb;
BEGIN
 SELECT * INTO job FROM public.packing_dispatches WHERE id=p_id AND owner_id=who FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.packing_dispatch_owners WHERE user_id=who) THEN RAISE EXCEPTION 'No autorizado'; END IF;
 IF job.state<>'draft' THEN RETURN false; END IF;
 IF job.counts<>p_counts OR jsonb_typeof(p_counts)<>'object' THEN RAISE EXCEPTION 'Checklist cambió'; END IF;
 SELECT * INTO s FROM public.sales WHERE id=job.sale_id FOR UPDATE;
 IF NOT FOUND OR s.status<>'pendiente' OR s.tracking_number<>('PENDIENTE-'||job.id::text) OR s.customer_name<>(trim(job.payload->>'firstName')||' '||trim(job.payload->>'lastName')) OR s.customer_phone<>job.payload->>'phone' OR s.payment_type<>job.payload->>'payment' THEN RAISE EXCEPTION 'Venta cambió; no emitir'; END IF;
 IF (SELECT count(*) FROM public.sale_items WHERE sale_id=job.sale_id)<>jsonb_array_length(job.payload->'items') THEN RAISE EXCEPTION 'Contenido de la venta cambió'; END IF;
 FOR i IN SELECT value FROM jsonb_array_elements(job.payload->'items') LOOP
  IF COALESCE((p_counts->>(i->>'id'))::int,0)<>(i->>'qty')::int OR NOT EXISTS(SELECT 1 FROM public.sale_items a WHERE a.sale_id=job.sale_id AND a.product_id=(i->>'id')::uuid AND a.product_name=i->>'name' AND a.qty=(i->>'qty')::int AND a.unit_price=(i->>'price')::numeric) THEN RAISE EXCEPTION 'Checklist o venta incompleta'; END IF;
 END LOOP;
 UPDATE public.packing_dispatches SET state='creating',updated_at=now() WHERE id=p_id;
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION public.packing_dispatch_finish(p_id uuid,p_guide text,p_boxful_id text,p_label_url text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE who uuid:=auth.uid(); job public.packing_dispatches%ROWTYPE;
BEGIN
 SELECT * INTO job FROM public.packing_dispatches WHERE id=p_id AND owner_id=who FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.packing_dispatch_owners WHERE user_id=who) OR job.state<>'creating' THEN RAISE EXCEPTION 'Emisión no reclamada'; END IF;
 IF p_guide !~ '^FD[0-9]+$' OR p_label_url !~ '^https://boxful[.]sfo3[.]digitaloceanspaces[.]com/.*[.]pdf$' OR p_boxful_id IS NULL OR EXISTS(SELECT 1 FROM public.sales WHERE id<>job.sale_id AND upper(tracking_number)=upper(p_guide)) THEN RAISE EXCEPTION 'Respuesta o guía no válida'; END IF;
 UPDATE public.sales SET tracking_number=p_guide WHERE id=job.sale_id AND tracking_number=('PENDIENTE-'||job.id::text) AND status='pendiente';
 IF NOT FOUND THEN RAISE EXCEPTION 'Venta modificada; conciliar guía manualmente'; END IF;
 UPDATE public.packing_dispatches SET state='created',guide=p_guide,boxful_id=p_boxful_id,label_url=p_label_url,updated_at=now() WHERE id=p_id;
END $$;
CREATE OR REPLACE FUNCTION public.packing_dispatch_uncertain(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 UPDATE public.packing_dispatches SET state='uncertain',last_error='Respuesta de Boxful no concluyente. Revisar antes de volver a crear.',updated_at=now()
 WHERE owner_id=auth.uid() AND id=p_id AND state='creating' AND EXISTS(SELECT 1 FROM public.packing_dispatch_owners WHERE user_id=auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.packing_dispatch_register(text,jsonb,numeric), public.packing_dispatch_counts(uuid,jsonb), public.packing_dispatch_claim(uuid,jsonb), public.packing_dispatch_finish(uuid,text,text,text), public.packing_dispatch_uncertain(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.packing_dispatch_register(text,jsonb,numeric), public.packing_dispatch_counts(uuid,jsonb), public.packing_dispatch_claim(uuid,jsonb), public.packing_dispatch_finish(uuid,text,text,text), public.packing_dispatch_uncertain(uuid) TO authenticated;
COMMIT;
