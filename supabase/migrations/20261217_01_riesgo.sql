-- ════════════════════════════════════════════════════════════════════
-- Evaluación de riesgo automatizada (fase 3)
-- Cada evaluación es un registro inmutable (EV-000001...) con el método,
-- los parámetros, las fuentes, el GeoJSON evaluado y su SHA-256, el
-- resultado por finca, el agregado y la respuesta original de Whisp.
-- La crea solo la Edge Function evaluar-riesgo (service_role).
-- Requiere 20261215_01_exportaciones.sql y 20261216_01_paquetes.sql.
-- ════════════════════════════════════════════════════════════════════
begin;

create sequence if not exists public.evaluaciones_riesgo_seq;

create table if not exists public.evaluaciones_riesgo (
  id               uuid primary key default gen_random_uuid(),
  codigo           text not null unique default ('EV-' || lpad(nextval('public.evaluaciones_riesgo_seq')::text, 6, '0')),
  tipo             text not null default 'exportacion' check (tipo in ('exportacion','calibracion')),
  exportacion_id   uuid references public.exportaciones(id) on delete cascade,
  org_id           uuid references public.empresas(id),
  metodo_version   text not null,
  parametros       jsonb not null,
  fuentes          jsonb not null,
  geojson          jsonb not null,
  geojson_sha256   text not null check (geojson_sha256 ~ '^[0-9a-f]{64}$'),
  puntaje          numeric not null check (puntaje between 0 and 100),
  nivel            text not null check (nivel in ('despreciable','revisar','bloqueado')),
  fincas           jsonb not null,
  calibracion      jsonb,
  respuesta_fuente jsonb,
  creado_por       uuid,                 -- eudr_usuarios.id
  created_at       timestamptz not null default now(),
  -- Revisión humana (lo único que cambia después de crearla)
  estado           text not null default 'calculada' check (estado in ('calculada','aprobada','rechazada')),
  decisiones       jsonb not null default '{}'::jsonb,   -- parcela_id -> {decision, justificacion, revisor, fecha}
  aprobada_por     uuid,
  aprobada_en      timestamptz,
  check (tipo = 'calibracion' or exportacion_id is not null)
);
create index if not exists evaluaciones_riesgo_exp_idx on public.evaluaciones_riesgo (exportacion_id, created_at desc);

-- Inmutabilidad: solo cambian estado, decisiones y aprobación
create or replace function private.evaluaciones_inmutables()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - array['estado','decisiones','aprobada_por','aprobada_en'])
     is distinct from (to_jsonb(old) - array['estado','decisiones','aprobada_por','aprobada_en']) then
    raise exception 'Una evaluación de riesgo no se modifica: cree una nueva';
  end if;
  return new;
end $$;
drop trigger if exists evaluaciones_inmutables on public.evaluaciones_riesgo;
create trigger evaluaciones_inmutables before update on public.evaluaciones_riesgo
  for each row execute function private.evaluaciones_inmutables();

alter table public.evaluaciones_riesgo enable row level security;
drop policy if exists evaluaciones_select on public.evaluaciones_riesgo;
create policy evaluaciones_select on public.evaluaciones_riesgo
  for select to authenticated
  using (case when tipo = 'calibracion' then private.mi_rol() = 'super' else private.puede_gestionar_org(org_id) end);
-- Sin insert/update/delete para usuarios: inserta la Edge Function; la revisión va por funciones.

-- Decisión del analista sobre una finca en "revisar" o "bloqueado"
create or replace function public.revisar_finca_evaluacion(p_evaluacion uuid, p_parcela uuid,
  p_decision text, p_justificacion text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ev  public.evaluaciones_riesgo;
  v_f   jsonb;
  v_yo  uuid;
begin
  select * into v_ev from public.evaluaciones_riesgo where id = p_evaluacion for update;
  if not found then raise exception 'Evaluación no encontrada'; end if;
  if v_ev.tipo <> 'exportacion' or not private.puede_gestionar_org(v_ev.org_id) then raise exception 'Sin permiso'; end if;
  if v_ev.estado <> 'calculada' then raise exception 'La evaluación % ya está %', v_ev.codigo, v_ev.estado; end if;
  if p_decision not in ('aceptar','excluir') then raise exception 'Decisión no válida'; end if;
  if char_length(coalesce(trim(p_justificacion),'')) < 10 then raise exception 'Escriba una justificación (mínimo 10 caracteres)'; end if;
  select f into v_f from jsonb_array_elements(v_ev.fincas) as t(f) where f->>'parcela_id' = p_parcela::text;
  if v_f is null then raise exception 'La finca no está en la evaluación'; end if;
  if v_f->>'nivel' = 'despreciable' then raise exception 'La finca no requiere revisión'; end if;
  if v_f->>'nivel' = 'bloqueado' and p_decision = 'aceptar' then
    raise exception 'Una finca bloqueada no se puede aceptar: corrija la geometría o quite el lote y vuelva a evaluar';
  end if;
  select id into v_yo from public.eudr_usuarios where auth_id = auth.uid();
  update public.evaluaciones_riesgo
     set decisiones = decisiones || jsonb_build_object(p_parcela::text, jsonb_build_object(
           'decision', p_decision, 'justificacion', trim(p_justificacion), 'revisor', v_yo, 'fecha', now()))
   where id = p_evaluacion;
end $$;

-- Aprobar: sin fincas bloqueadas y con todas las fincas "revisar" aceptadas
create or replace function public.aprobar_evaluacion(p_evaluacion uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ev  public.evaluaciones_riesgo;
  v_pend int;
  v_bloq int;
  v_yo  uuid;
begin
  select * into v_ev from public.evaluaciones_riesgo where id = p_evaluacion for update;
  if not found then raise exception 'Evaluación no encontrada'; end if;
  if v_ev.tipo <> 'exportacion' or not private.puede_gestionar_org(v_ev.org_id) then raise exception 'Sin permiso'; end if;
  if v_ev.estado <> 'calculada' then raise exception 'La evaluación % ya está %', v_ev.codigo, v_ev.estado; end if;
  select count(*) filter (where f->>'nivel' = 'bloqueado'),
         count(*) filter (where f->>'nivel' = 'revisar' and coalesce(v_ev.decisiones->(f->>'parcela_id')->>'decision','') <> 'aceptar')
    into v_bloq, v_pend
    from jsonb_array_elements(v_ev.fincas) as t(f);
  if v_bloq > 0 then raise exception 'Hay % finca(s) bloqueada(s): no se puede aprobar', v_bloq; end if;
  if v_pend > 0 then raise exception 'Faltan % finca(s) en revisión por aceptar con justificación', v_pend; end if;
  select id into v_yo from public.eudr_usuarios where auth_id = auth.uid();
  update public.evaluaciones_riesgo set estado = 'aprobada', aprobada_por = v_yo, aprobada_en = now() where id = p_evaluacion;
end $$;

-- El paquete queda ligado a la evaluación con la que se generó
alter table public.paquetes add column if not exists evaluacion_id uuid references public.evaluaciones_riesgo(id);

create or replace function public.registrar_paquete(p_exportacion uuid, p_version int,
  p_sha256 text, p_manifiesto jsonb, p_archivo_path text, p_bytes bigint default null, p_evaluacion uuid default null)
returns public.paquetes
language plpgsql security definer set search_path = '' as $$
declare
  v_exp  public.exportaciones;
  v_ev   public.evaluaciones_riesgo;
  v_max  int;
  v_paq  public.paquetes;
begin
  select * into v_exp from public.exportaciones where id = p_exportacion for update;
  if not found then raise exception 'Exportación no encontrada'; end if;
  if not private.puede_gestionar_org(v_exp.org_id) then raise exception 'Sin permiso sobre la exportación %', v_exp.codigo; end if;
  if v_exp.estado = 'anulada' then raise exception 'La exportación % está anulada', v_exp.codigo; end if;
  if not exists (select 1 from public.exportacion_lotes where exportacion_id = v_exp.id) then
    raise exception 'La exportación % no tiene lotes ICO', v_exp.codigo;
  end if;
  -- Debe usar la última evaluación aprobada de la exportación
  select * into v_ev from public.evaluaciones_riesgo
   where exportacion_id = v_exp.id and estado = 'aprobada' order by created_at desc limit 1;
  if v_ev.id is null then raise exception 'La exportación % no tiene una evaluación de riesgo aprobada', v_exp.codigo; end if;
  if p_evaluacion is distinct from v_ev.id then raise exception 'El paquete debe usar la última evaluación aprobada (%)', v_ev.codigo; end if;
  if p_archivo_path not like v_exp.org_id::text || '/paquetes/%' then raise exception 'Ruta de archivo no válida'; end if;
  select coalesce(max(version), 0) into v_max from public.paquetes where exportacion_id = v_exp.id;
  if p_version <> v_max + 1 then raise exception 'La versión del paquete debe ser % (recargue la exportación)', v_max + 1; end if;
  insert into public.paquetes (exportacion_id, org_id, version, sha256, manifiesto, archivo_path, archivo_bytes, evaluacion_id)
  values (v_exp.id, v_exp.org_id, p_version, lower(p_sha256), p_manifiesto, p_archivo_path, p_bytes, v_ev.id)
  returning * into v_paq;
  return v_paq;
end $$;
drop function if exists public.registrar_paquete(uuid, int, text, jsonb, text, bigint);

revoke all on function public.revisar_finca_evaluacion(uuid, uuid, text, text) from public, anon;
revoke all on function public.aprobar_evaluacion(uuid) from public, anon;
revoke all on function public.registrar_paquete(uuid, int, text, jsonb, text, bigint, uuid) from public, anon;
grant execute on function public.revisar_finca_evaluacion(uuid, uuid, text, text) to authenticated;
grant execute on function public.aprobar_evaluacion(uuid) to authenticated;
grant execute on function public.registrar_paquete(uuid, int, text, jsonb, text, bigint, uuid) to authenticated;

commit;
