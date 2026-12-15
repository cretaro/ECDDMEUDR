-- ════════════════════════════════════════════════════════════════════
-- Código de Exportación (fase 1)
-- Agrupa los registros CDDM de una empresa en una exportación con un
-- código único e inmutable:  OV-CSU-2612-0042-7
--   OV   prefijo Origen Verde
--   CSU  sigla de 3 letras de la empresa (empresas.sigla)
--   2612 año y mes de creación (AAMM)
--   0042 consecutivo por empresa y año
--   7    dígito de control (Luhn, módulo 10)
--
-- Supuestos a confirmar con el esquema real antes de aplicar:
--   * empresas.id es uuid.
--   * eudr_usuarios.id = auth.uid(), con columnas rol ('super'|'admin'|'proveedor'),
--     org_id (uuid -> empresas.id) y activo.
--   * eudr_registros tiene org_id (uuid -> empresas.id).
-- Todo el script corre en una transacción: si algo falla, no cambia nada.
-- ════════════════════════════════════════════════════════════════════
begin;

-- 1. Sigla de la empresa ------------------------------------------------
alter table public.empresas
  add column if not exists sigla text;
alter table public.empresas
  drop constraint if exists empresas_sigla_formato,
  add constraint empresas_sigla_formato check (sigla is null or sigla ~ '^[A-Z]{3}$');
create unique index if not exists empresas_sigla_key on public.empresas (sigla);

-- 2. Exportaciones ------------------------------------------------------
create table if not exists public.exportaciones (
  id                  uuid primary key default gen_random_uuid(),
  codigo              text not null unique,
  org_id              uuid not null references public.empresas(id),
  estado              text not null default 'borrador'
                      check (estado in ('borrador','en_evaluacion','requiere_revision',
                                        'aprobada','paquete_entregado','dds_presentada','anulada')),
  importador_nombre   text,
  importador_pais     text check (importador_pais is null or importador_pais ~ '^[A-Z]{2}$'),
  importador_eori     text,
  importador_contacto text,
  contrato            text,
  marca_ico           text,
  lote                text,
  puerto_embarque     text,
  fecha_embarque      date,
  pais_despacho_ue    text check (pais_despacho_ue is null or pais_despacho_ue ~ '^[A-Z]{2}$'),
  codigo_hs           text not null default '090111',
  descripcion         text check (descripcion is null or char_length(descripcion) <= 150),
  dds_referencia      text,   -- número de referencia TRACES que devuelve el importador
  notas               text,
  creado_por          uuid default auth.uid(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists exportaciones_org_idx on public.exportaciones (org_id, created_at desc);

-- El código no cambia nunca
create or replace function public.exportaciones_proteger()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.codigo is distinct from old.codigo or new.org_id is distinct from old.org_id then
    raise exception 'El código y la empresa de una exportación no se pueden cambiar';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists exportaciones_proteger on public.exportaciones;
create trigger exportaciones_proteger before update on public.exportaciones
  for each row execute function public.exportaciones_proteger();

-- 3. Vínculo registro -> exportación (un registro entra completo en una sola)
alter table public.eudr_registros
  add column if not exists exportacion_id uuid references public.exportaciones(id) on delete set null;
create index if not exists eudr_registros_exportacion_idx on public.eudr_registros (exportacion_id);

-- 4. Consecutivos por empresa y año ------------------------------------
create table if not exists public.exportacion_consecutivos (
  org_id uuid not null references public.empresas(id),
  anio   int  not null,
  ultimo int  not null default 0,
  primary key (org_id, anio)
);
alter table public.exportacion_consecutivos enable row level security;  -- solo vía funciones

-- 5. Dígito de control (Luhn sobre el código sin guiones; letras A=10..Z=35)
create or replace function public.ov_digito_control(p_base text)
returns int language plpgsql immutable set search_path = public as $$
declare
  s text := '';
  ch text;
  i int;
  d int;
  suma int := 0;
  doble boolean := true;
begin
  foreach ch in array regexp_split_to_array(upper(regexp_replace(p_base,'[^A-Za-z0-9]','','g')), '') loop
    if ch ~ '[0-9]' then s := s || ch; else s := s || (ascii(ch) - 55)::text; end if;
  end loop;
  for i in reverse length(s)..1 loop
    d := substr(s, i, 1)::int;
    if doble then d := d * 2; if d > 9 then d := d - 9; end if; end if;
    suma := suma + d;
    doble := not doble;
  end loop;
  return (10 - suma % 10) % 10;
end $$;

-- 6. Permisos de la persona que llama ----------------------------------
create or replace function public.ov_es_super()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from eudr_usuarios u where u.id = auth.uid() and u.rol = 'super' and coalesce(u.activo, true));
$$;
create or replace function public.ov_admin_de(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.ov_es_super() or exists (
    select 1 from eudr_usuarios u
    where u.id = auth.uid() and u.rol = 'admin' and u.org_id = p_org and coalesce(u.activo, true));
$$;

-- 7. Crear exportación (genera el código) ------------------------------
create or replace function public.crear_exportacion(p_org uuid, p_datos jsonb default '{}'::jsonb)
returns public.exportaciones
language plpgsql security definer set search_path = public as $$
declare
  v_sigla text;
  v_anio  int := extract(year from (now() at time zone 'America/Bogota'))::int;
  v_n     int;
  v_base  text;
  v_exp   public.exportaciones;
begin
  if not public.ov_admin_de(p_org) then
    raise exception 'No tiene permiso para crear exportaciones de esta empresa';
  end if;
  select sigla into v_sigla from empresas where id = p_org;
  if v_sigla is null then
    raise exception 'La empresa no tiene sigla. Asígnela en Config antes de crear exportaciones';
  end if;

  insert into exportacion_consecutivos as c (org_id, anio, ultimo) values (p_org, v_anio, 1)
  on conflict (org_id, anio) do update set ultimo = c.ultimo + 1
  returning ultimo into v_n;
  if v_n > 9999 then raise exception 'Se agotó el consecutivo anual de la empresa'; end if;

  v_base := 'OV-' || v_sigla || '-' || to_char(now() at time zone 'America/Bogota', 'YYMM') || '-' || lpad(v_n::text, 4, '0');

  insert into exportaciones (codigo, org_id, importador_nombre, importador_pais, importador_eori,
    importador_contacto, contrato, marca_ico, lote, puerto_embarque, fecha_embarque,
    pais_despacho_ue, codigo_hs, descripcion, notas)
  values (v_base || '-' || public.ov_digito_control(v_base), p_org,
    nullif(p_datos->>'importador_nombre',''), nullif(upper(p_datos->>'importador_pais'),''),
    nullif(p_datos->>'importador_eori',''), nullif(p_datos->>'importador_contacto',''),
    nullif(p_datos->>'contrato',''), nullif(p_datos->>'marca_ico',''), nullif(p_datos->>'lote',''),
    nullif(p_datos->>'puerto_embarque',''), nullif(p_datos->>'fecha_embarque','')::date,
    nullif(upper(p_datos->>'pais_despacho_ue'),''), coalesce(nullif(p_datos->>'codigo_hs',''),'090111'),
    nullif(p_datos->>'descripcion',''), nullif(p_datos->>'notas',''))
  returning * into v_exp;
  return v_exp;
end $$;

-- 8. Asignar o quitar un registro CDDM ---------------------------------
create or replace function public.asignar_registro_exportacion(p_ref_code text, p_exportacion uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_reg  eudr_registros;
  v_exp  exportaciones;
begin
  select * into v_reg from eudr_registros where ref_code = p_ref_code;
  if not found then raise exception 'Registro % no encontrado', p_ref_code; end if;
  if not public.ov_admin_de(v_reg.org_id) then raise exception 'Sin permiso sobre el registro %', p_ref_code; end if;

  -- Quitar
  if p_exportacion is null then
    if v_reg.exportacion_id is not null then
      select * into v_exp from exportaciones where id = v_reg.exportacion_id;
      if v_exp.estado in ('paquete_entregado','dds_presentada') then
        raise exception 'La exportación % ya entregó su paquete: no se pueden quitar registros', v_exp.codigo;
      end if;
    end if;
    update eudr_registros set exportacion_id = null where id = v_reg.id;
    return;
  end if;

  -- Asignar
  select * into v_exp from exportaciones where id = p_exportacion;
  if not found then raise exception 'Exportación no encontrada'; end if;
  if v_exp.org_id <> v_reg.org_id then raise exception 'El registro y la exportación son de empresas distintas'; end if;
  if v_exp.estado in ('paquete_entregado','dds_presentada','anulada') then
    raise exception 'La exportación % está %: no admite registros nuevos', v_exp.codigo, v_exp.estado;
  end if;
  if v_reg.status = 'rejected' then raise exception 'El registro % está rechazado', p_ref_code; end if;
  if v_reg.exportacion_id is not null and v_reg.exportacion_id <> p_exportacion then
    raise exception 'El registro % ya pertenece a otra exportación', p_ref_code;
  end if;
  update eudr_registros set exportacion_id = p_exportacion where id = v_reg.id;
end $$;

-- 9. RLS de exportaciones ----------------------------------------------
alter table public.exportaciones enable row level security;

drop policy if exists exportaciones_select on public.exportaciones;
create policy exportaciones_select on public.exportaciones
  for select to authenticated using (public.ov_admin_de(org_id));

drop policy if exists exportaciones_update on public.exportaciones;
create policy exportaciones_update on public.exportaciones
  for update to authenticated using (public.ov_admin_de(org_id)) with check (public.ov_admin_de(org_id));

drop policy if exists exportaciones_delete on public.exportaciones;
create policy exportaciones_delete on public.exportaciones
  for delete to authenticated using (public.ov_es_super() and estado = 'borrador');
-- Sin política de insert: solo se crean con crear_exportacion().

revoke all on function public.crear_exportacion(uuid, jsonb) from public, anon;
revoke all on function public.asignar_registro_exportacion(text, uuid) from public, anon;
grant execute on function public.crear_exportacion(uuid, jsonb) to authenticated;
grant execute on function public.asignar_registro_exportacion(text, uuid) to authenticated;
grant execute on function public.ov_digito_control(text) to authenticated, anon;

commit;
