ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_stage_check;
ALTER TABLE public.customers ADD CONSTRAINT customers_stage_check
  CHECK (stage = ANY (ARRAY['lead'::text, 'demo'::text, 'trial'::text, 'negotiation'::text, 'won'::text, 'lost'::text]));
