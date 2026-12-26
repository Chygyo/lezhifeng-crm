-- =============================================================================
-- 签约合同原件与预览副本归档表（016）
-- 适用环境：本地原生 PostgreSQL 17 & 云端 Supabase (PostgreSQL 15+)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.contract_attachments (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id   uuid NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
    file_name     text NOT NULL,
    original_name text NOT NULL,
    mime_type     text NOT NULL,
    file_size     integer NOT NULL CHECK (file_size > 0),
    storage_path  text NOT NULL,
    preview_path  text,
    page_order    integer NOT NULL DEFAULT 1,
    uploaded_by   uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_contract_attachments_contract_id
    ON public.contract_attachments (contract_id, page_order);

ALTER TABLE public.contract_attachments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "contract_attachments_select" ON public.contract_attachments;
CREATE POLICY "contract_attachments_select" ON public.contract_attachments
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text, 'finance'::text])
        OR EXISTS (
            SELECT 1 FROM public.contracts c
            WHERE c.id = contract_attachments.contract_id
              AND c.owner_id = (SELECT auth.uid())
        )
    );

DROP POLICY IF EXISTS "contract_attachments_insert" ON public.contract_attachments;
CREATE POLICY "contract_attachments_insert" ON public.contract_attachments
    FOR INSERT TO authenticated
    WITH CHECK (
        crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text, 'finance'::text])
        OR EXISTS (
            SELECT 1 FROM public.contracts c
            WHERE c.id = contract_attachments.contract_id
              AND c.owner_id = (SELECT auth.uid())
        )
    );

DROP POLICY IF EXISTS "contract_attachments_delete" ON public.contract_attachments;
CREATE POLICY "contract_attachments_delete" ON public.contract_attachments
    FOR DELETE TO authenticated
    USING (
        crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text, 'finance'::text])
        OR EXISTS (
            SELECT 1 FROM public.contracts c
            WHERE c.id = contract_attachments.contract_id
              AND c.owner_id = (SELECT auth.uid())
              AND c.status = 'draft'
        )
    );
