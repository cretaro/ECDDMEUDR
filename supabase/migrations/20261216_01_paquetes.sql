-- ════════════════════════════════════════════════════════════════════
-- Paquete para el importador (fase 2)
-- Cada vez que se genera el ZIP de una exportación queda un registro
-- inmutable con su versión, el hash SHA-256 del ZIP y el manifiesto.
-- El ZIP se guarda en el bucket documentos-firmados, en <org_id>/paquetes/,
-- que ya cubre la política docs_empresa (super y admin de la empresa).
-- Requiere 20261215_01_exportaciones.sql.
-- ════════════════════════════════════════════════════════════════════
begin;

create table if not exists public.paquetes (
  id              uuid primary key default gen_random_uuid(),
  exportacion_id  uuid not null references public.exportaciones(id) on delete cascade,
  org_id          uuid not null references public.empresas(id),
  version         int  not null check (version > 0),
  sha256          text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  manifiesto      jsonb not null,
  archivo_path    text not null,
  archivo_bytes   bigint,
  generado_por    uuid default auth.uid(),
  created_at      timestamptz not null default now(),
  entregado_a     text,
  entregado_en    timestamptz,
  unique (exportacion_id, version)
);
create index if not exists paquetes_exp_idx on public.paquetes (exportacion_id, version desc);

alter table public.paquetes enable row level security;
drop policy if exists paquetes_select on public.paquetes;
create policy paquetes_select on public.paquetes
  for select to authenticated using (private.puede_gestionar_org(org_id));
-- Sin insert/update/delete directos: solo con las funciones de abajo.

-- Registrar un paquete generado (la versión debe ser la siguiente)
create or replace function public.registrar_paquete(p_exportacion uuid, p_version int,
  p_sha256 text, p_manifiesto jsonb, p_archivo_path text, p_bytes bigint default null)
returns public.paquetes
language plpgsql security definer set search_path = '' as $$
declare
  v_exp  public.exportaciones;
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
  if p_archivo_path not like v_exp.org_id::text || '/paquetes/%' then
    raise exception 'Ruta de archivo no válida';
  end if;
  select coalesce(max(version), 0) into v_max from public.paquetes where exportacion_id = v_exp.id;
  if p_version <> v_max + 1 then
    raise exception 'La versión del paquete debe ser % (recargue la exportación)', v_max + 1;
  end if;
  insert into public.paquetes (exportacion_id, org_id, version, sha256, manifiesto, archivo_path, archivo_bytes)
  values (v_exp.id, v_exp.org_id, p_version, lower(p_sha256), p_manifiesto, p_archivo_path, p_bytes)
  returning * into v_paq;
  return v_paq;
end $$;

-- Marcar un paquete como entregado; la exportación pasa a paquete_entregado
create or replace function public.marcar_paquete_entregado(p_paquete uuid, p_destinatario text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_paq public.paquetes;
begin
  select * into v_paq from public.paquetes where id = p_paquete;
  if not found then raise exception 'Paquete no encontrado'; end if;
  if not private.puede_gestionar_org(v_paq.org_id) then raise exception 'Sin permiso'; end if;
  if coalesce(trim(p_destinatario),'') = '' then raise exception 'Indique a quién se entregó'; end if;
  update public.paquetes set entregado_a = trim(p_destinatario), entregado_en = now() where id = p_paquete;
  update public.exportaciones set estado = 'paquete_entregado'
   where id = v_paq.exportacion_id and estado not in ('dds_presentada','anulada');
end $$;

revoke all on function public.registrar_paquete(uuid, int, text, jsonb, text, bigint) from public, anon;
revoke all on function public.marcar_paquete_entregado(uuid, text) from public, anon;
grant execute on function public.registrar_paquete(uuid, int, text, jsonb, text, bigint) to authenticated;
grant execute on function public.marcar_paquete_entregado(uuid, text) to authenticated;

commit;
