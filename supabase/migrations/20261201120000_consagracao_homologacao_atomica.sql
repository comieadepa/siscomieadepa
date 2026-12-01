-- ==============================================================================
-- MIGRATION: Homologação Atômica de Consagração + Geração Atômica de Matrícula
--            + Normalização e Proteção de CPF em public.members
-- Arquivo:   supabase/migrations/20261201120000_consagracao_homologacao_atomica.sql
--
-- Compatibilidade retroativa:
-- - NÃO cria UNIQUE INDEX rígido em cpf ou matricula (preserva registros legados
--   existentes em produção sem quebrar a migration).
-- - Protege novos cadastros e alterações de CPF via trigger com pg_advisory_xact_lock.
-- - Garante geração atômica de matrícula e unique_id para TODOS os fluxos de criação
--   em public.members (Consagração, Secretaria > Ministros e Importações).
-- - Executa toda a efetivação ministerial (members + consagracao_registros +
--   member_history) dentro de uma única transação PL/pgSQL com bloqueio pessimista.
-- ==============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ------------------------------------------------------------------------------
-- 1. Garantir colunas de rastreio em consagracao_registros e candidato_documentos
-- ------------------------------------------------------------------------------
ALTER TABLE public.consagracao_registros
  ADD COLUMN IF NOT EXISTS drive_folder_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS homologado_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS homologado_por UUID REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.candidato_documentos
  ADD COLUMN IF NOT EXISTS member_id UUID REFERENCES public.members(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS drive_folder_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS homologado_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS homologado_por UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- Alinhar procedencia em members ao tamanho de origem_instituicao (VARCHAR(255))
-- Operação somente de metadados no PostgreSQL (retrocompatível e sem rewrite de tabela)
ALTER TABLE public.members
  ALTER COLUMN procedencia TYPE VARCHAR(255);

-- ------------------------------------------------------------------------------
-- 2. Funções puras (IMMUTABLE) de normalização de CPF e Nome
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalizar_cpf_digitos(p_cpf TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_digits TEXT;
BEGIN
  v_digits := regexp_replace(COALESCE(p_cpf, ''), '\D', '', 'g');
  IF v_digits = '' THEN
    RETURN NULL;
  END IF;
  IF length(v_digits) < 11 THEN
    RETURN lpad(v_digits, 11, '0');
  END IF;
  IF length(v_digits) > 11 THEN
    RETURN left(v_digits, 11);
  END IF;
  RETURN v_digits;
END;
$$;

CREATE OR REPLACE FUNCTION public.normalizar_nome_comparacao(p_nome TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT NULLIF(
    btrim(
      regexp_replace(
        translate(
          upper(COALESCE(p_nome, '')),
          'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑÝ',
          'AAAAAEEEEIIIIOOOOOUUUUCNY'
        ),
        '[^A-Z0-9]+',
        ' ',
        'g'
      )
    ),
    ''
  );
$$;

-- Verifica se dois nomes representam possivelmente a mesma pessoa
-- (evita vincular CPFs digitados errados pertencentes a pessoas distintas).
CREATE OR REPLACE FUNCTION public.nomes_identidade_compativel(p_nome_a TEXT, p_nome_b TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_a TEXT := public.normalizar_nome_comparacao(p_nome_a);
  v_b TEXT := public.normalizar_nome_comparacao(p_nome_b);
  v_tokens_a TEXT[];
  v_tokens_b TEXT[];
  v_sig_a TEXT[] := ARRAY[]::TEXT[];
  v_sig_b TEXT[] := ARRAY[]::TEXT[];
  v_tok TEXT;
  v_matches INT := 0;
  v_min_len INT;
BEGIN
  IF v_a IS NULL OR v_b IS NULL THEN
    RETURN TRUE;
  END IF;
  IF v_a = v_b THEN
    RETURN TRUE;
  END IF;

  v_tokens_a := string_to_array(v_a, ' ');
  v_tokens_b := string_to_array(v_b, ' ');

  FOREACH v_tok IN ARRAY v_tokens_a LOOP
    IF length(v_tok) >= 2 AND v_tok NOT IN ('DA', 'DE', 'DO', 'DAS', 'DOS', 'E') THEN
      v_sig_a := array_append(v_sig_a, v_tok);
    END IF;
  END LOOP;

  FOREACH v_tok IN ARRAY v_tokens_b LOOP
    IF length(v_tok) >= 2 AND v_tok NOT IN ('DA', 'DE', 'DO', 'DAS', 'DOS', 'E') THEN
      v_sig_b := array_append(v_sig_b, v_tok);
    END IF;
  END LOOP;

  IF COALESCE(array_length(v_sig_a, 1), 0) = 0 OR COALESCE(array_length(v_sig_b, 1), 0) = 0 THEN
    RETURN TRUE;
  END IF;

  -- Primeiro nome deve coincidir (ou haver ao menos 2 tokens significativos em comum)
  FOREACH v_tok IN ARRAY v_sig_a LOOP
    IF v_tok = ANY(v_sig_b) THEN
      v_matches := v_matches + 1;
    END IF;
  END LOOP;

  v_min_len := LEAST(array_length(v_sig_a, 1), array_length(v_sig_b, 1));
  IF v_min_len = 1 THEN
    RETURN v_matches = 1;
  END IF;

  RETURN (v_sig_a[1] = v_sig_b[1] AND v_matches >= 2)
      OR (v_matches * 2 >= v_min_len AND v_matches >= 2);
END;
$$;

-- ------------------------------------------------------------------------------
-- 3. Índices não-únicos de alta performance (100% retrocompatíveis)
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_members_cpf_digits
  ON public.members (public.normalizar_cpf_digitos(cpf))
  WHERE cpf IS NOT NULL AND btrim(cpf) <> '';

CREATE INDEX IF NOT EXISTS idx_consagracao_registros_cpf_digits
  ON public.consagracao_registros (public.normalizar_cpf_digitos(cpf))
  WHERE cpf IS NOT NULL AND btrim(cpf) <> '';

CREATE INDEX IF NOT EXISTS idx_members_consagracao_processo_id
  ON public.members ((custom_fields->>'consagracao_processo_id'))
  WHERE custom_fields ? 'consagracao_processo_id';

CREATE INDEX IF NOT EXISTS idx_members_matricula_trimmed
  ON public.members (btrim(matricula))
  WHERE matricula IS NOT NULL AND btrim(matricula) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_member_history_dedup
  ON public.member_history (member_id, origem, referencia_id)
  WHERE referencia_id IS NOT NULL AND origem IS NOT NULL;

CREATE OR REPLACE FUNCTION public.cargo_ministerial_rank(p_cargo TEXT)
RETURNS INT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE upper(btrim(COALESCE(p_cargo, '')))
    WHEN 'PASTOR'                 THEN 4
    WHEN 'PASTOR ORDENADO'        THEN 4
    WHEN 'PR. PRESIDENTE'         THEN 4
    WHEN 'PRESIDENTE'             THEN 4
    WHEN 'VICE-PRESIDENTE'        THEN 4
    WHEN 'EVANGELISTA CONSAGRADO' THEN 3
    WHEN 'EVANGELISTA AUTORIZADO' THEN 2
    WHEN 'EVANGELISTA'            THEN 1
    ELSE 0
  END;
$$;

-- ------------------------------------------------------------------------------
-- 4. Geração atômica de matrícula ministerial (serializada via advisory lock)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gerar_proxima_matricula_ministro()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_next BIGINT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('public.members.matricula_seq_lock'));

  SELECT COALESCE(MAX(btrim(matricula)::bigint), 0) + 1
    INTO v_next
  FROM public.members
  WHERE matricula IS NOT NULL
    AND btrim(matricula) ~ '^[0-9]+$';

  IF v_next < 100 THEN
    RETURN lpad(v_next::text, 3, '0');
  END IF;

  RETURN v_next::text;
END;
$$;

-- ------------------------------------------------------------------------------
-- 5. Trigger em public.members para:
--    - Normalizar CPF (11 dígitos) e bloquear duplicidade concorrente em INSERT/UPDATE
--    - Gerar matrícula atômica quando ausente ou quando colidir em INSERT concorrente
--    - Preencher unique_id e registro_comieadepa automaticamente
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_members_defaults_and_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cpf_norm TEXT;
  v_old_cpf_norm TEXT;
  v_conflito_id UUID;
  v_conflito_nome TEXT;
  v_conflito_mat TEXT;
  v_mat_clean TEXT;
  v_mat_exists BOOLEAN;
BEGIN
  -- 5.1 Garantir ID e unique_id canônico (mesma fórmula de 20260604100000_fill_members_unique_id.sql)
  IF NEW.id IS NULL THEN
    NEW.id := gen_random_uuid();
  END IF;

  IF NEW.unique_id IS NULL OR btrim(NEW.unique_id) = '' THEN
    NEW.unique_id := UPPER(LEFT(REPLACE(NEW.id::text, '-', ''), 16));
  END IF;

  -- 5.2 Normalização e proteção contra duplicidade de CPF
  IF TG_OP = 'INSERT' THEN
    IF NEW.cpf IS NOT NULL AND btrim(NEW.cpf) <> '' THEN
      v_cpf_norm := public.normalizar_cpf_digitos(NEW.cpf);
      NEW.cpf := v_cpf_norm;

      IF v_cpf_norm IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtext('public.members.cpf:' || v_cpf_norm));

        SELECT id, name, matricula
          INTO v_conflito_id, v_conflito_nome, v_conflito_mat
        FROM public.members
        WHERE public.normalizar_cpf_digitos(cpf) = v_cpf_norm
        LIMIT 1;

        IF v_conflito_id IS NOT NULL THEN
          RAISE EXCEPTION USING
            ERRCODE = '23505',
            MESSAGE = format(
              'Já existe outro ministro cadastrado com este CPF (%s, Matrícula: %s).',
              COALESCE(v_conflito_nome, 'sem nome'),
              COALESCE(v_conflito_mat, '-')
            );
        END IF;
      END IF;
    ELSE
      NEW.cpf := NULL;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    v_old_cpf_norm := public.normalizar_cpf_digitos(OLD.cpf);
    v_cpf_norm := public.normalizar_cpf_digitos(NEW.cpf);

    -- Só valida/normaliza se o CPF efetivamente mudou (preserva registros legados)
    IF NEW.cpf IS DISTINCT FROM OLD.cpf THEN
      NEW.cpf := v_cpf_norm;
      IF v_cpf_norm IS NOT NULL AND v_cpf_norm IS DISTINCT FROM v_old_cpf_norm THEN
        PERFORM pg_advisory_xact_lock(hashtext('public.members.cpf:' || v_cpf_norm));

        SELECT id, name, matricula
          INTO v_conflito_id, v_conflito_nome, v_conflito_mat
        FROM public.members
        WHERE id <> NEW.id
          AND public.normalizar_cpf_digitos(cpf) = v_cpf_norm
        LIMIT 1;

        IF v_conflito_id IS NOT NULL THEN
          RAISE EXCEPTION USING
            ERRCODE = '23505',
            MESSAGE = format(
              'Já existe outro ministro cadastrado com este CPF (%s, Matrícula: %s).',
              COALESCE(v_conflito_nome, 'sem nome'),
              COALESCE(v_conflito_mat, '-')
            );
        END IF;
      END IF;
    END IF;
  END IF;

  -- 5.3 Geração atômica de matrícula em INSERT
  IF TG_OP = 'INSERT' THEN
    v_mat_clean := NULLIF(btrim(COALESCE(NEW.matricula, '')), '');

    IF v_mat_clean IS NULL THEN
      NEW.matricula := public.gerar_proxima_matricula_ministro();
    ELSIF current_setting('app.allow_explicit_matricula_collision', true) IS DISTINCT FROM 'true' THEN
      -- Protege contra corrida quando dois operadores abrem "Novo Ministro" ao mesmo tempo
      PERFORM pg_advisory_xact_lock(hashtext('public.members.matricula_seq_lock'));
      SELECT EXISTS (
        SELECT 1
        FROM public.members
        WHERE matricula IS NOT NULL
          AND btrim(matricula) = v_mat_clean
      ) INTO v_mat_exists;

      IF v_mat_exists THEN
        NEW.matricula := public.gerar_proxima_matricula_ministro();
        -- Mantém registro_comieadepa sincronizado com a nova matrícula em caso de colisão concorrente
        IF NEW.registro_comieadepa IS NULL
           OR btrim(NEW.registro_comieadepa) = ''
           OR btrim(NEW.registro_comieadepa) = v_mat_clean THEN
          NEW.registro_comieadepa := NEW.matricula;
        END IF;
      ELSE
        NEW.matricula := v_mat_clean;
      END IF;
    ELSE
      NEW.matricula := v_mat_clean;
    END IF;

    IF NEW.registro_comieadepa IS NULL OR btrim(NEW.registro_comieadepa) = '' THEN
      NEW.registro_comieadepa := NEW.matricula;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    -- Nunca apagar matrícula já existente por engano
    IF (NEW.matricula IS NULL OR btrim(NEW.matricula) = '')
       AND OLD.matricula IS NOT NULL AND btrim(OLD.matricula) <> '' THEN
      NEW.matricula := OLD.matricula;
    END IF;

    IF (NEW.registro_comieadepa IS NULL OR btrim(NEW.registro_comieadepa) = '')
       AND NEW.matricula IS NOT NULL AND btrim(NEW.matricula) <> '' THEN
      NEW.registro_comieadepa := NEW.matricula;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_members_defaults_and_integrity ON public.members;
CREATE TRIGGER trg_members_defaults_and_integrity
  BEFORE INSERT OR UPDATE ON public.members
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_members_defaults_and_integrity();

-- ------------------------------------------------------------------------------
-- 6. RPC Atômica Unificada: public.homologar_consagracao_atomica
--    Utilizada tanto pela homologação normal quanto pela regularização legada.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.homologar_consagracao_atomica(
  p_processo_id UUID,
  p_usuario_id UUID,
  p_usuario_email TEXT DEFAULT NULL,
  p_modo TEXT DEFAULT 'homologacao'  -- 'homologacao' | 'regularizacao'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_proc RECORD;
  v_tipo TEXT;
  v_cpf_norm TEXT;
  v_nome_norm TEXT;

  v_member RECORD;
  v_member_found BOOLEAN := FALSE;
  v_member_by_id RECORD;
  v_member_by_cpf RECORD;
  v_member_by_cf RECORD;
  v_member_by_name RECORD;
  v_cpf_count INT := 0;
  v_name_count INT := 0;
  v_member_cpf_norm TEXT;

  v_supervisao_nome TEXT;
  v_campo_nome TEXT;
  v_congregacao_nome TEXT;

  v_cargo_pretendido TEXT;
  v_data_consagracao DATE;
  v_local_consagracao TEXT;
  v_ev_aut_data DATE;
  v_ev_aut_local TEXT;
  v_ev_cons_data DATE;
  v_ev_cons_local TEXT;
  v_ord_pastor_data DATE;
  v_ord_pastor_local TEXT;

  v_procedencia TEXT;
  v_procedencia_local TEXT;
  v_data_filiacao DATE;

  v_new_id UUID;
  v_member_id UUID;
  v_matricula TEXT;
  v_unique_id TEXT;
  v_member_name TEXT;
  v_acao_membro TEXT;

  v_existing_cf JSONB;
  v_processos_ids JSONB;
  v_new_cf JSONB;

  v_now TIMESTAMPTZ := NOW();
  v_operador TEXT := COALESCE(NULLIF(btrim(COALESCE(p_usuario_email, '')), ''), p_usuario_id::text, 'sistema');
  v_hist_tipo TEXT;
  v_hist_titulo TEXT;
  v_hist_desc TEXT;
  v_reg_desc TEXT;
  v_modo_norm TEXT := CASE WHEN lower(COALESCE(p_modo, '')) = 'regularizacao' THEN 'regularizacao' ELSE 'homologacao' END;
BEGIN
  -- 1. Bloqueio pessimista no processo de consagração (serializa cliques duplos e concorrência)
  SELECT * INTO v_proc
  FROM public.consagracao_registros
  WHERE id = p_processo_id
  FOR UPDATE;

  IF v_proc.id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'http_status', 404,
      'code', 'PROCESSO_NAO_ENCONTRADO',
      'error', 'Processo de consagração não encontrado.'
    );
  END IF;

  -- 2. Regras de transição por modo
  IF v_modo_norm = 'homologacao' THEN
    IF v_proc.status_processo = 'homologar' THEN
      RETURN jsonb_build_object(
        'ok', false,
        'http_status', 409,
        'code', 'JA_HOMOLOGADO',
        'already_homologated', true,
        'member_id', v_proc.member_id,
        'matricula', v_proc.matricula,
        'error', 'Processo já homologado. Nenhuma alteração é permitida.'
      );
    END IF;

    IF v_proc.status_processo = 'indeferir' THEN
      RETURN jsonb_build_object(
        'ok', false,
        'http_status', 400,
        'code', 'PROCESSO_INDEFERIDO',
        'error', 'Processo indeferido não pode ser homologado. Retorne o status para Em Processo antes de homologar.'
      );
    END IF;
  ELSE
    -- Modo regularizacao: apenas processos já marcados como homologar
    IF v_proc.status_processo IS DISTINCT FROM 'homologar' THEN
      RETURN jsonb_build_object(
        'ok', false,
        'http_status', 400,
        'code', 'NAO_ELEGIVEL_REGULARIZACAO',
        'error', 'Apenas processos com status Homologado podem ser regularizados.'
      );
    END IF;

    IF v_proc.member_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'ok', true,
        'http_status', 200,
        'idempotente', true,
        'ja_regularizado', true,
        'acao_membro', 'nenhuma',
        'processo_id', v_proc.id,
        'member_id', v_proc.member_id,
        'matricula', v_proc.matricula,
        'member_name', v_proc.nome
      );
    END IF;
  END IF;

  -- 3. Normalização dos dados de identidade e tipo de registro
  v_cpf_norm := public.normalizar_cpf_digitos(v_proc.cpf);
  v_nome_norm := public.normalizar_nome_comparacao(v_proc.nome);

  v_tipo := CASE
    WHEN lower(COALESCE(v_proc.tipo_registro, '')) IN ('progressao', 'existente', 'ministro') THEN 'progressao'
    WHEN lower(COALESCE(v_proc.tipo_registro, '')) = 'filiacao' THEN 'filiacao'
    ELSE 'chegada'
  END;

  IF v_nome_norm IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'http_status', 400,
      'code', 'NOME_OBRIGATORIO',
      'error', 'O processo não possui nome do candidato preenchido.'
    );
  END IF;

  -- Serializa operações simultâneas para o mesmo CPF (evita corrida entre 2 processos distintos com o mesmo CPF)
  IF v_cpf_norm IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('public.members.cpf:' || v_cpf_norm));
  END IF;

  -- 4. Busca priorizada de vínculo existente + bloqueio de divergências de identidade
  -- Prioridade 1: member_id já vinculado no processo
  IF v_proc.member_id IS NOT NULL THEN
    SELECT * INTO v_member_by_id
    FROM public.members
    WHERE id = v_proc.member_id
    FOR UPDATE;

    IF v_member_by_id.id IS NULL THEN
      RETURN jsonb_build_object(
        'ok', false,
        'http_status', 409,
        'code', 'CONFLITO_MEMBER_ID_INEXISTENTE',
        'error', 'O member_id vinculado ao processo não existe na tabela de ministros.'
      );
    END IF;

    v_member_cpf_norm := public.normalizar_cpf_digitos(v_member_by_id.cpf);
    IF v_cpf_norm IS NOT NULL AND v_member_cpf_norm IS NOT NULL AND v_cpf_norm <> v_member_cpf_norm THEN
      RETURN jsonb_build_object(
        'ok', false,
        'http_status', 409,
        'code', 'CONFLITO_IDENTIDADE_CPF',
        'error', format(
          'Divergência de identidade: o CPF do processo (%s) difere do CPF do ministro vinculado (%s, Matrícula: %s).',
          v_cpf_norm, v_member_cpf_norm, COALESCE(v_member_by_id.matricula, '-')
        )
      );
    END IF;

    IF NOT public.nomes_identidade_compativel(v_proc.nome, v_member_by_id.name) THEN
      RETURN jsonb_build_object(
        'ok', false,
        'http_status', 409,
        'code', 'CONFLITO_IDENTIDADE_NOME',
        'error', format(
          'Divergência de identidade: o nome do processo ("%s") diverge do ministro vinculado ("%s", Matrícula: %s).',
          v_proc.nome, v_member_by_id.name, COALESCE(v_member_by_id.matricula, '-')
        )
      );
    END IF;

    v_member := v_member_by_id;
    v_member_found := TRUE;
  END IF;

  -- Prioridade 2: CPF normalizado (sempre verifica para impedir vínculo cruzado ou duplicidade)
  IF v_cpf_norm IS NOT NULL THEN
    SELECT COUNT(*) INTO v_cpf_count
    FROM public.members
    WHERE public.normalizar_cpf_digitos(cpf) = v_cpf_norm;

    IF v_cpf_count > 1 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'http_status', 409,
        'code', 'CONFLITO_CPF_MULTIPLOS_CADASTROS',
        'error', format(
          'Foram encontrados %s cadastros em ministros com o mesmo CPF (%s). Resolva a duplicidade cadastral antes de homologar.',
          v_cpf_count, v_cpf_norm
        )
      );
    END IF;

    IF v_cpf_count = 1 THEN
      SELECT * INTO v_member_by_cpf
      FROM public.members
      WHERE public.normalizar_cpf_digitos(cpf) = v_cpf_norm
      FOR UPDATE;

      IF v_member_found THEN
        IF v_member_by_cpf.id <> v_member.id THEN
          RETURN jsonb_build_object(
            'ok', false,
            'http_status', 409,
            'code', 'CONFLITO_IDENTIDADE_VINCULO_CRUZADO',
            'error', format(
              'Divergência de identidade: o CPF %s pertence ao ministro "%s" (Matrícula: %s), diferente do ministro vinculado ao processo.',
              v_cpf_norm, v_member_by_cpf.name, COALESCE(v_member_by_cpf.matricula, '-')
            )
          );
        END IF;
      END IF;

      IF NOT v_member_found THEN
        -- Valida consistência de identidade antes de vincular automaticamente por CPF
        IF NOT public.nomes_identidade_compativel(v_proc.nome, v_member_by_cpf.name) THEN
          RETURN jsonb_build_object(
            'ok', false,
            'http_status', 409,
            'code', 'CONFLITO_IDENTIDADE_CPF_NOME',
            'error', format(
              'Divergência de identidade: o CPF %s já está cadastrado para "%s" (Matrícula: %s), incompatível com "%s".',
              v_cpf_norm, v_member_by_cpf.name, COALESCE(v_member_by_cpf.matricula, '-'), v_proc.nome
            )
          );
        END IF;

        IF v_proc.data_nascimento IS NOT NULL
           AND v_member_by_cpf.data_nascimento IS NOT NULL
           AND v_proc.data_nascimento <> v_member_by_cpf.data_nascimento THEN
          RETURN jsonb_build_object(
            'ok', false,
            'http_status', 409,
            'code', 'CONFLITO_IDENTIDADE_NASCIMENTO',
            'error', format(
              'Divergência de identidade: o CPF %s corresponde ao ministro "%s" (Matrícula: %s), porém a data de nascimento diverge (%s no processo vs %s no cadastro). Corrija a divergência antes de homologar.',
              v_cpf_norm, v_member_by_cpf.name, COALESCE(v_member_by_cpf.matricula, '-'),
              to_char(v_proc.data_nascimento, 'DD/MM/YYYY'),
              to_char(v_member_by_cpf.data_nascimento, 'DD/MM/YYYY')
            )
          );
        END IF;

        v_member := v_member_by_cpf;
        v_member_found := TRUE;
      END IF;
    END IF;
  END IF;

  -- Prioridade 3: Referência em custom_fields->>'consagracao_processo_id'
  IF NOT v_member_found THEN
    SELECT * INTO v_member_by_cf
    FROM public.members
    WHERE custom_fields->>'consagracao_processo_id' = p_processo_id::text
    LIMIT 1
    FOR UPDATE;

    IF v_member_by_cf.id IS NOT NULL THEN
      v_member_cpf_norm := public.normalizar_cpf_digitos(v_member_by_cf.cpf);
      IF v_cpf_norm IS NOT NULL AND v_member_cpf_norm IS NOT NULL AND v_cpf_norm <> v_member_cpf_norm THEN
        RETURN jsonb_build_object(
          'ok', false,
          'http_status', 409,
          'code', 'CONFLITO_IDENTIDADE_PROCESSO_CPF',
          'error', format(
            'Divergência de identidade: o ministro já referenciado pelo processo (%s) possui CPF divergente.',
            COALESCE(v_member_by_cf.name, v_member_by_cf.id::text)
          )
        );
      END IF;

      v_member := v_member_by_cf;
      v_member_found := TRUE;
    END IF;
  END IF;

  -- Prioridade 4: Nome normalizado + data de nascimento
  IF NOT v_member_found AND v_nome_norm IS NOT NULL AND v_proc.data_nascimento IS NOT NULL THEN
    SELECT COUNT(*) INTO v_name_count
    FROM public.members
    WHERE public.normalizar_nome_comparacao(name) = v_nome_norm
      AND data_nascimento = v_proc.data_nascimento;

    IF v_name_count > 1 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'http_status', 409,
        'code', 'CONFLITO_IDENTIDADE_HOMONIMO',
        'error', format(
          'Foram encontrados %s ministros com o mesmo nome ("%s") e data de nascimento. Vincule manualmente o cadastro antes de homologar.',
          v_name_count, v_proc.nome
        )
      );
    END IF;

    IF v_name_count = 1 THEN
      SELECT * INTO v_member_by_name
      FROM public.members
      WHERE public.normalizar_nome_comparacao(name) = v_nome_norm
        AND data_nascimento = v_proc.data_nascimento
      FOR UPDATE;

      v_member_cpf_norm := public.normalizar_cpf_digitos(v_member_by_name.cpf);
      IF v_cpf_norm IS NOT NULL AND v_member_cpf_norm IS NOT NULL AND v_cpf_norm <> v_member_cpf_norm THEN
        RETURN jsonb_build_object(
          'ok', false,
          'http_status', 409,
          'code', 'CONFLITO_IDENTIDADE_NOME_CPF',
          'error', format(
            'Divergência de identidade: já existe ministro "%s" (Matrícula: %s) com mesma data de nascimento, mas CPF diferente (%s no cadastro vs %s no processo).',
            v_member_by_name.name, COALESCE(v_member_by_name.matricula, '-'), v_member_cpf_norm, v_cpf_norm
          )
        );
      END IF;

      v_member := v_member_by_name;
      v_member_found := TRUE;
    END IF;
  END IF;

  -- Regra de Progressão: exige ministro previamente cadastrado
  IF v_tipo = 'progressao' AND NOT v_member_found THEN
    RETURN jsonb_build_object(
      'ok', false,
      'http_status', 400,
      'code', 'PROGRESSAO_SEM_MINISTRO',
      'error', 'Processo de progressão exige um ministro previamente cadastrado na Secretaria.'
    );
  END IF;

  -- Proteção contra vínculo acidental a ministro falecido
  IF v_member_found THEN
    IF lower(COALESCE(v_member.status, '')) IN ('deceased', 'falecido') THEN
      RETURN jsonb_build_object(
        'ok', false,
        'http_status', 409,
        'code', 'CONFLITO_MINISTRO_FALECIDO',
        'error', format(
          'O cadastro localizado (%s, Matrícula: %s) consta como falecido. Verifique a identidade antes de prosseguir.',
          COALESCE(v_member.name, '-'), COALESCE(v_member.matricula, '-')
        )
      );
    END IF;
  END IF;

  -- 5. Resolver nomes da estrutura hierárquica (members não possui coluna campo_id)
  IF v_proc.supervisao_id IS NOT NULL THEN
    SELECT nome INTO v_supervisao_nome FROM public.supervisoes WHERE id = v_proc.supervisao_id;
  END IF;
  IF v_proc.campo_id IS NOT NULL THEN
    SELECT nome INTO v_campo_nome FROM public.campos WHERE id = v_proc.campo_id;
  END IF;
  IF v_proc.congregacao_id IS NOT NULL THEN
    SELECT nome INTO v_congregacao_nome FROM public.congregacoes WHERE id = v_proc.congregacao_id;
  END IF;

  -- 6. Cargo e datas ministeriais — NUNCA inventar data ou categoria ausente
  v_cargo_pretendido := NULLIF(upper(btrim(COALESCE(v_proc.cargo_pretendido, ''))), '');
  v_data_consagracao := v_proc.data_consagracao;  -- NULL se não informado; não substitui por CURRENT_DATE
  v_local_consagracao := NULLIF(btrim(COALESCE(v_proc.local, '')), '');

  IF v_cargo_pretendido = 'EVANGELISTA AUTORIZADO' THEN
    v_ev_aut_data := v_data_consagracao;
    v_ev_aut_local := v_local_consagracao;
  ELSIF v_cargo_pretendido = 'EVANGELISTA CONSAGRADO' THEN
    v_ev_cons_data := v_data_consagracao;
    v_ev_cons_local := v_local_consagracao;
  ELSIF v_cargo_pretendido IN ('PASTOR', 'PASTOR ORDENADO') THEN
    v_ord_pastor_data := v_data_consagracao;
    v_ord_pastor_local := v_local_consagracao;
  END IF;

  -- Regras de Filiação (consagrado em outra instituição)
  IF v_tipo = 'filiacao' THEN
    v_procedencia := NULLIF(btrim(COALESCE(v_proc.origem_instituicao, '')), '');
    v_procedencia_local := NULLIF(
      btrim(
        concat_ws(
          ' / ',
          NULLIF(btrim(COALESCE(v_proc.origem_cidade, '')), ''),
          NULLIF(btrim(COALESCE(v_proc.origem_uf, '')), '')
        )
      ),
      ''
    );
    v_data_filiacao := v_proc.origem_data_consagracao;  -- NULL se ausente
  END IF;

  -- 7. Criar ou Atualizar ministro em public.members (dentro da mesma transação)
  IF v_member_found THEN
    v_acao_membro := 'atualizado';
    v_existing_cf := COALESCE(v_member.custom_fields, '{}'::jsonb);

    -- Acumular histórico de processos no custom_fields sem perder anteriores
    v_processos_ids := CASE
      WHEN jsonb_typeof(v_existing_cf->'consagracao_processos_ids') = 'array'
        THEN v_existing_cf->'consagracao_processos_ids'
      ELSE '[]'::jsonb
    END;
    IF NOT (v_processos_ids @> jsonb_build_array(p_processo_id::text)) THEN
      v_processos_ids := v_processos_ids || jsonb_build_array(p_processo_id::text);
    END IF;

    v_new_cf := v_existing_cf
      || jsonb_build_object(
           'consagracao_processo_id', p_processo_id::text,
           'consagracao_processos_ids', v_processos_ids,
           'consagracaoStatus', NULL,
           'consagracaoAtualizadoEm', to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
         );

    IF v_supervisao_nome IS NOT NULL AND NULLIF(btrim(COALESCE(v_existing_cf->>'supervisao', '')), '') IS NULL THEN
      v_new_cf := v_new_cf || jsonb_build_object('supervisao', v_supervisao_nome);
    END IF;
    IF v_campo_nome IS NOT NULL AND NULLIF(btrim(COALESCE(v_existing_cf->>'campo', '')), '') IS NULL THEN
      v_new_cf := v_new_cf || jsonb_build_object('campo', v_campo_nome);
    END IF;
    IF v_congregacao_nome IS NOT NULL AND NULLIF(btrim(COALESCE(v_existing_cf->>'congregacao', '')), '') IS NULL THEN
      v_new_cf := v_new_cf || jsonb_build_object('congregacao', v_congregacao_nome);
    END IF;

    -- Preservar matrícula existente; só gera se estiver ausente no cadastro antigo
    v_matricula := NULLIF(btrim(COALESCE(v_member.matricula, '')), '');
    IF v_matricula IS NULL THEN
      v_matricula := public.gerar_proxima_matricula_ministro();
    END IF;

    UPDATE public.members
    SET
      matricula            = v_matricula,
      registro_comieadepa  = COALESCE(NULLIF(btrim(COALESCE(registro_comieadepa, '')), ''), v_matricula),
      unique_id            = COALESCE(NULLIF(btrim(COALESCE(unique_id, '')), ''), UPPER(LEFT(REPLACE(id::text, '-', ''), 16))),
      tipo_cadastro        = COALESCE(NULLIF(btrim(COALESCE(tipo_cadastro, '')), ''), 'MINISTRO'),
      role                 = COALESCE(NULLIF(btrim(COALESCE(role, '')), ''), 'ministro'),
      cpf                  = COALESCE(public.normalizar_cpf_digitos(cpf), v_cpf_norm),
      -- Atualiza cargo somente se informado no processo e sem rebaixar cargo ministerial já consolidado
      cargo_ministerial    = CASE
        WHEN v_cargo_pretendido IS NULL THEN cargo_ministerial
        WHEN NULLIF(btrim(COALESCE(cargo_ministerial, '')), '') IS NULL THEN v_cargo_pretendido
        WHEN public.cargo_ministerial_rank(v_cargo_pretendido) >= public.cargo_ministerial_rank(cargo_ministerial)
          THEN v_cargo_pretendido
        ELSE cargo_ministerial
      END,
      -- Preserva datas/locais já preenchidos no ministro; só preenche se estiverem vazios
      ev_autorizado_data   = COALESCE(ev_autorizado_data, v_ev_aut_data),
      ev_autorizado_local  = COALESCE(NULLIF(btrim(COALESCE(ev_autorizado_local, '')), ''), v_ev_aut_local),
      ev_consagrado_data   = COALESCE(ev_consagrado_data, v_ev_cons_data),
      ev_consagrado_local  = COALESCE(NULLIF(btrim(COALESCE(ev_consagrado_local, '')), ''), v_ev_cons_local),
      orden_pastor_data    = COALESCE(orden_pastor_data, v_ord_pastor_data),
      orden_pastor_local   = COALESCE(NULLIF(btrim(COALESCE(orden_pastor_local, '')), ''), v_ord_pastor_local),
      -- Filiação: preenche se ausente
      procedencia          = COALESCE(NULLIF(btrim(COALESCE(procedencia, '')), ''), v_procedencia),
      procedencia_local    = COALESCE(NULLIF(btrim(COALESCE(procedencia_local, '')), ''), v_procedencia_local),
      data_filiacao        = COALESCE(data_filiacao, v_data_filiacao),
      -- Estrutura: preenche se ausente
      supervisao_id        = COALESCE(supervisao_id, v_proc.supervisao_id),
      congregacao_id       = COALESCE(congregacao_id, v_proc.congregacao_id),
      homologado           = TRUE,
      custom_fields        = v_new_cf,
      updated_at           = v_now
    WHERE id = v_member.id
    RETURNING id, matricula, unique_id, name
      INTO v_member_id, v_matricula, v_unique_id, v_member_name;

  ELSE
    v_acao_membro := 'criado';
    v_new_id := gen_random_uuid();
    v_unique_id := UPPER(LEFT(REPLACE(v_new_id::text, '-', ''), 16));
    v_matricula := public.gerar_proxima_matricula_ministro();

    v_new_cf := jsonb_strip_nulls(jsonb_build_object(
      'consagracao_processo_id', p_processo_id::text,
      'consagracao_processos_ids', jsonb_build_array(p_processo_id::text),
      'supervisao', v_supervisao_nome,
      'campo', v_campo_nome,
      'congregacao', v_congregacao_nome,
      'tipoCadastro', 'MINISTRO',
      'matricula', v_matricula,
      'uniqueId', v_unique_id
    ));

    INSERT INTO public.members (
      id,
      unique_id,
      matricula,
      registro_comieadepa,
      tipo_cadastro,
      role,
      status,
      homologado,
      member_since,
      name,
      cpf,
      rg,
      orgao_emissor,
      estado_civil,
      nacionalidade,
      naturalidade,
      uf_naturalidade,
      email,
      sexo,
      data_nascimento,
      escolaridade,
      nome_pai,
      nome_mae,
      nome_conjuge,
      cep,
      logradouro,
      numero,
      bairro,
      complemento,
      cidade,
      estado,
      phone,
      celular,
      whatsapp,
      supervisao_id,
      congregacao_id,
      cargo_ministerial,
      curso_teologico,
      foto_url,
      procedencia,
      procedencia_local,
      data_filiacao,
      ev_autorizado_data,
      ev_autorizado_local,
      ev_consagrado_data,
      ev_consagrado_local,
      orden_pastor_data,
      orden_pastor_local,
      custom_fields
    )
    VALUES (
      v_new_id,
      v_unique_id,
      v_matricula,
      v_matricula,
      'MINISTRO',
      'ministro',
      'active',
      TRUE,
      CURRENT_DATE,
      upper(btrim(v_proc.nome)),
      v_cpf_norm,
      NULLIF(btrim(COALESCE(v_proc.rg, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.orgao_emissor, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.estado_civil, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.nacionalidade, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.naturalidade, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.uf, '')), ''),
      NULLIF(lower(btrim(COALESCE(v_proc.email, ''))), ''),
      NULLIF(btrim(COALESCE(v_proc.sexo, '')), ''),
      v_proc.data_nascimento,
      NULLIF(btrim(COALESCE(v_proc.escolaridade, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.nome_pai, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.nome_mae, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.nome_conjuge, '')), ''),
      NULLIF(regexp_replace(COALESCE(v_proc.cep, ''), '\D', '', 'g'), ''),
      NULLIF(btrim(COALESCE(v_proc.endereco, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.numero_endereco, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.bairro, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.complemento, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.cidade, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.uf_endereco, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.telefone, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.telefone, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.telefone, '')), ''),
      v_proc.supervisao_id,
      v_proc.congregacao_id,
      v_cargo_pretendido,
      NULLIF(btrim(COALESCE(v_proc.curso_teologico, '')), ''),
      NULLIF(btrim(COALESCE(v_proc.foto_url, '')), ''),
      v_procedencia,
      v_procedencia_local,
      v_data_filiacao,
      v_ev_aut_data,
      v_ev_aut_local,
      v_ev_cons_data,
      v_ev_cons_local,
      v_ord_pastor_data,
      v_ord_pastor_local,
      v_new_cf
    )
    RETURNING id, matricula, unique_id, name
      INTO v_member_id, v_matricula, v_unique_id, v_member_name;
  END IF;

  -- 8. Encerrar e vincular o processo de consagração (mesma transação)
  UPDATE public.consagracao_registros
  SET
    status_processo = 'homologar',
    member_id       = v_member_id,
    matricula       = v_matricula,
    homologado_em   = COALESCE(homologado_em, v_now),
    homologado_por  = COALESCE(homologado_por, p_usuario_id),
    updated_at      = v_now
  WHERE id = p_processo_id;

  -- 9. Histórico ministerial idempotente (usa índice único uq_member_history_dedup)
  v_hist_tipo := CASE
    WHEN v_tipo = 'progressao' THEN 'progressao_ministerial'
    ELSE 'consagracao'
  END;

  v_hist_titulo := CASE
    WHEN v_tipo = 'progressao' THEN 'Progressão Ministerial Homologada'
    WHEN v_tipo = 'filiacao'   THEN 'Filiação Ministerial Homologada'
    ELSE 'Homologação Ministerial'
  END;

  v_hist_desc := format(
    E'%s através do Processo de Consagração.\n• Número do Processo: %s\n• Tipo: %s\n• Registro COMIEADEPA: %s\n• Cargo: %s\n• Data da homologação: %s\n• Operador responsável: %s',
    CASE
      WHEN v_acao_membro = 'criado' THEN 'Ministro incorporado ao Cadastro Oficial da COMIEADEPA'
      ELSE 'Cadastro oficial do Ministro atualizado'
    END,
    COALESCE(v_proc.numero_processo, '—'),
    CASE
      WHEN v_tipo = 'progressao' THEN 'Progressão'
      WHEN v_tipo = 'filiacao'   THEN 'Filiação'
      ELSE 'Chegada (Novo Cadastro)'
    END,
    COALESCE(v_matricula, '—'),
    COALESCE(v_cargo_pretendido, 'Não informado'),
    to_char(v_now AT TIME ZONE 'America/Belem', 'DD/MM/YYYY HH24:MI'),
    v_operador
  );

  IF v_tipo = 'filiacao' AND v_procedencia IS NOT NULL THEN
    v_hist_desc := v_hist_desc || format(E'\n• Instituição de origem: %s', v_procedencia);
  END IF;

  INSERT INTO public.member_history (
    member_id,
    tipo,
    titulo,
    descricao,
    origem,
    referencia_id,
    usuario_id,
    usuario_nome,
    ocorrencia
  )
  VALUES (
    v_member_id,
    v_hist_tipo,
    v_hist_titulo,
    v_hist_desc,
    'consagracao',
    'consagracao:' || p_processo_id::text || ':homologacao',
    p_usuario_id,
    v_operador,
    CURRENT_DATE
  )
  ON CONFLICT (member_id, origem, referencia_id)
  WHERE referencia_id IS NOT NULL AND origem IS NOT NULL
  DO NOTHING;

  -- Registro adicional de auditoria quando executado via rotina de regularização
  IF v_modo_norm = 'regularizacao' THEN
    v_reg_desc := format(
      E'Cadastro ministerial regularizado através da rotina unificada de homologação.\n• Número do Processo: %s\n• Registro COMIEADEPA: %s\n• Operador: %s\n• Data de Execução: %s',
      COALESCE(v_proc.numero_processo, '—'),
      COALESCE(v_matricula, '—'),
      v_operador,
      to_char(v_now AT TIME ZONE 'America/Belem', 'DD/MM/YYYY HH24:MI')
    );

    INSERT INTO public.member_history (
      member_id,
      tipo,
      titulo,
      descricao,
      origem,
      referencia_id,
      usuario_id,
      usuario_nome,
      ocorrencia
    )
    VALUES (
      v_member_id,
      'consagracao',
      'Regularização de Homologação',
      v_reg_desc,
      'consagracao',
      'consagracao:' || p_processo_id::text || ':regularizacao',
      p_usuario_id,
      v_operador,
      CURRENT_DATE
    )
    ON CONFLICT (member_id, origem, referencia_id)
    WHERE referencia_id IS NOT NULL AND origem IS NOT NULL
    DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'http_status', 200,
    'idempotente', false,
    'acao_membro', v_acao_membro,
    'processo_id', p_processo_id,
    'tipo_registro', v_tipo,
    'member_id', v_member_id,
    'matricula', v_matricula,
    'unique_id', v_unique_id,
    'member_name', v_member_name,
    'cargo_ministerial', v_cargo_pretendido
  );
END;
$$;

REVOKE ALL ON FUNCTION public.gerar_proxima_matricula_ministro() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gerar_proxima_matricula_ministro() TO service_role;

REVOKE ALL ON FUNCTION public.homologar_consagracao_atomica(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.homologar_consagracao_atomica(UUID, UUID, TEXT, TEXT) TO service_role;

COMMIT;
