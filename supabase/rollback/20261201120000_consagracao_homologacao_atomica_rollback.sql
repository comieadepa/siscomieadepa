-- ROLLBACK da migration 20261201120000_consagracao_homologacao_atomica.sql
-- Não remove nem altera nenhum dado de members, consagracao_registros ou member_history.
-- Remove apenas objetos criados pela migration (trigger, funções, índices).
-- Mantidos de propósito (aditivos e inofensivos): colunas drive_folder_id/homologado_* e
-- alargamento de members.procedencia para VARCHAR(255).
-- ATENÇÃO: após o rollback, o código novo deixa de homologar (RPC ausente => 503 MIGRATION_PENDENTE);
-- reverta também o deploy (Vercel: Promote do deployment anterior) para restaurar o comportamento antigo.

BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER IF EXISTS trg_members_defaults_and_integrity ON public.members;
DROP FUNCTION IF EXISTS public.trg_members_defaults_and_integrity();
DROP FUNCTION IF EXISTS public.homologar_consagracao_atomica(UUID, UUID, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.gerar_proxima_matricula_ministro();
DROP FUNCTION IF EXISTS public.nomes_identidade_compativel(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.cargo_ministerial_rank(TEXT);

DROP INDEX IF EXISTS public.idx_members_cpf_digits;
DROP INDEX IF EXISTS public.idx_consagracao_registros_cpf_digits;
DROP INDEX IF EXISTS public.idx_members_consagracao_processo_id;
DROP INDEX IF EXISTS public.idx_members_matricula_trimmed;

-- Só depois dos índices (dependem de normalizar_cpf_digitos)
DROP FUNCTION IF EXISTS public.normalizar_nome_comparacao(TEXT);
DROP FUNCTION IF EXISTS public.normalizar_cpf_digitos(TEXT);

-- uq_member_history_dedup já existia (migration 20260518000000) e NÃO é removido.

NOTIFY pgrst, 'reload schema';
COMMIT;
