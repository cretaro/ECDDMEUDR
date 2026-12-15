-- ════════════════════════════════════════════════════════════════════
-- Código de Exportación (fase 1)
-- Modelo: un registro CDDM se reparte en uno o varios lotes ICO, y cada lote
-- ICO va en una sola exportación. La exportación tiene un código único e
-- inmutable:  OV-CSU-2612-0042-7
--   OV   prefijo Origen Verde
--   CSU  sigla de 3 letras de la empresa (empresas.sigla)
--   2612 año y mes de creación (AAMM)
--   0042 consecutivo por empresa y año
--   7    dígito de control (Luhn, módulo 10)
--
-- Verificado contra el esquema de producción (15/12/2026): empresas.id uuid,
-- eudr_registros.org_id uuid -> empresas, permisos vía private.mi_rol()/private.mi_org().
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

-- 3. Lotes ICO: parte de un registro CDDM que viaja en una exportación ----
create table if not exists public.exportacion_lotes (
  id             uuid primary key default gen_random_uuid(),
  exportacion_id uuid not null references public.exportaciones(id) on delete cascade,
  registro_id    uuid not null references public.eudr_registros(id),
  org_id         uuid not null references public.empresas(id),
  marca_ico      text not null,             -- p. ej. 3-0042-0123
  kg             numeric not null check (kg > 0),
  sacos          int check (sacos is null or sacos > 0),
  creado_por     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (org_id, marca_ico)
);
create index if not exists exportacion_lotes_exp_idx on public.exportacion_lotes (exportacion_id);
create index if not exists exportacion_lotes_reg_idx on public.exportacion_lotes (registro_id);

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

-- 6. Permisos: reutiliza private.mi_rol() y private.mi_org(), igual que las políticas actuales
create or replace function private.puede_gestionar_org(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.mi_rol() = 'super'
      or (private.mi_rol() = 'admin' and p_org is not null and p_org = private.mi_org());
$$;
revoke all on function private.puede_gestionar_org(uuid) from public, anon;
grant execute on function private.puede_gestionar_org(uuid) to authenticated;

-- 7. Crear exportación (genera el código) ------------------------------
create or replace function public.crear_exportacion(p_org uuid, p_datos jsonb default '{}'::jsonb)
returns public.exportaciones
language plpgsql security definer set search_path = '' as $$
declare
  v_sigla text;
  v_anio  int := extract(year from (now() at time zone 'America/Bogota'))::int;
  v_n     int;
  v_base  text;
  v_exp   public.exportaciones;
begin
  if not private.puede_gestionar_org(p_org) then
    raise exception 'No tiene permiso para crear exportaciones de esta empresa';
  end if;
  select sigla into v_sigla from public.empresas where id = p_org;
  if v_sigla is null then
    raise exception 'La empresa no tiene sigla. Asígnela en Config antes de crear exportaciones';
  end if;

  insert into public.exportacion_consecutivos as c (org_id, anio, ultimo) values (p_org, v_anio, 1)
  on conflict (org_id, anio) do update set ultimo = c.ultimo + 1
  returning ultimo into v_n;
  if v_n > 9999 then raise exception 'Se agotó el consecutivo anual de la empresa'; end if;

  v_base := 'OV-' || v_sigla || '-' || to_char(pg_catalog.now() at time zone 'America/Bogota', 'YYMM') || '-' || lpad(v_n::text, 4, '0');

  insert into public.exportaciones (codigo, org_id, importador_nombre, importador_pais, importador_eori,
    importador_contacto, contrato, puerto_embarque, fecha_embarque,
    pais_despacho_ue, codigo_hs, descripcion, notas)
  values (v_base || '-' || public.ov_digito_control(v_base), p_org,
    nullif(p_datos->>'importador_nombre',''), nullif(upper(p_datos->>'importador_pais'),''),
    nullif(p_datos->>'importador_eori',''), nullif(p_datos->>'importador_contacto',''),
    nullif(p_datos->>'contrato',''),
    nullif(p_datos->>'puerto_embarque',''), nullif(p_datos->>'fecha_embarque','')::date,
    nullif(upper(p_datos->>'pais_despacho_ue'),''), coalesce(nullif(p_datos->>'codigo_hs',''),'090111'),
    nullif(p_datos->>'descripcion',''), nullif(p_datos->>'notas',''))
  returning * into v_exp;
  return v_exp;
end $$;

-- 8. Agregar y quitar lotes ICO -----------------------------------------
create or replace function public.agregar_lote_ico(p_exportacion uuid, p_ref_code text,
  p_marca_ico text, p_kg numeric, p_sacos int default null)
returns public.exportacion_lotes
language plpgsql security definer set search_path = '' as $$
declare
  v_reg   public.eudr_registros;
  v_exp   public.exportaciones;
  v_usado numeric;
  v_lote  public.exportacion_lotes;
begin
  select * into v_exp from public.exportaciones where id = p_exportacion;
  if not found then raise exception 'Exportación no encontrada'; end if;
  if not private.puede_gestionar_org(v_exp.org_id) then raise exception 'Sin permiso sobre la exportación %', v_exp.codigo; end if;
  if v_exp.estado in ('paquete_entregado','dds_presentada','anulada') then
    raise exception 'La exportación % está %: no admite lotes nuevos', v_exp.codigo, v_exp.estado;
  end if;

  select * into v_reg from public.eudr_registros where ref_code = p_ref_code for update;
  if not found then raise exception 'Registro % no encontrado', p_ref_code; end if;
  if v_reg.org_id is distinct from v_exp.org_id then raise exception 'El registro y la exportación son de empresas distintas'; end if;
  if v_reg.status = 'rejected' then raise exception 'El registro % está rechazado', p_ref_code; end if;
  if coalesce(trim(p_marca_ico),'') = '' then raise exception 'Indique la marca ICO del lote'; end if;
  if p_kg is null or p_kg <= 0 then raise exception 'Los kg del lote deben ser mayores que 0'; end if;

  select coalesce(sum(kg),0) into v_usado from public.exportacion_lotes where registro_id = v_reg.id;
  if v_reg.total_kg is not null and v_usado + p_kg > v_reg.total_kg then
    raise exception 'El registro % tiene % kg y ya hay % kg en lotes: quedan % kg',
      p_ref_code, v_reg.total_kg, v_usado, v_reg.total_kg - v_usado;
  end if;

  insert into public.exportacion_lotes (exportacion_id, registro_id, org_id, marca_ico, kg, sacos)
  values (v_exp.id, v_reg.id, v_exp.org_id, upper(trim(p_marca_ico)), p_kg, p_sacos)
  returning * into v_lote;
  return v_lote;
exception when unique_violation then
  raise exception 'La marca ICO % ya está registrada en otro lote', upper(trim(p_marca_ico));
end $$;

create or replace function public.quitar_lote_ico(p_lote uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_lote public.exportacion_lotes;
  v_exp  public.exportaciones;
begin
  select * into v_lote from public.exportacion_lotes where id = p_lote;
  if not found then raise exception 'Lote no encontrado'; end if;
  select * into v_exp from public.exportaciones where id = v_lote.exportacion_id;
  if not private.puede_gestionar_org(v_exp.org_id) then raise exception 'Sin permiso'; end if;
  if v_exp.estado in ('paquete_entregado','dds_presentada') then
    raise exception 'La exportación % ya entregó su paquete: no se pueden quitar lotes', v_exp.codigo;
  end if;
  delete from public.exportacion_lotes where id = p_lote;
end $$;

-- 9. RLS de exportaciones ----------------------------------------------
alter table public.exportaciones enable row level security;

drop policy if exists exportaciones_select on public.exportaciones;
create policy exportaciones_select on public.exportaciones
  for select to authenticated using (private.puede_gestionar_org(org_id));

drop policy if exists exportaciones_update on public.exportaciones;
create policy exportaciones_update on public.exportaciones
  for update to authenticated using (private.puede_gestionar_org(org_id)) with check (private.puede_gestionar_org(org_id));

drop policy if exists exportaciones_delete on public.exportaciones;
create policy exportaciones_delete on public.exportaciones
  for delete to authenticated using (private.mi_rol() = 'super' and estado = 'borrador');
-- Sin política de insert: solo se crean con crear_exportacion().

alter table public.exportacion_lotes enable row level security;
drop policy if exists exportacion_lotes_select on public.exportacion_lotes;
create policy exportacion_lotes_select on public.exportacion_lotes
  for select to authenticated using (private.puede_gestionar_org(org_id));
-- Sin insert/update/delete directos: solo con agregar_lote_ico() y quitar_lote_ico().

revoke all on function public.crear_exportacion(uuid, jsonb) from public, anon;
revoke all on function public.agregar_lote_ico(uuid, text, text, numeric, int) from public, anon;
revoke all on function public.quitar_lote_ico(uuid) from public, anon;
grant execute on function public.crear_exportacion(uuid, jsonb) to authenticated;
grant execute on function public.agregar_lote_ico(uuid, text, text, numeric, int) to authenticated;
grant execute on function public.quitar_lote_ico(uuid) to authenticated;
grant execute on function public.ov_digito_control(text) to authenticated, anon;

-- 10. Corrección: eliminar_usuario recibía bigint, pero eudr_usuarios.id es uuid
drop function if exists public.eliminar_usuario(bigint);
create or replace function public.eliminar_usuario(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare u public.eudr_usuarios;
begin
  select * into u from public.eudr_usuarios where id = p_id;
  if not found then raise exception 'Usuario no existe'; end if;
  if u.auth_id = auth.uid() then raise exception 'No puede eliminarse a sí mismo'; end if;
  if private.mi_rol() = 'super'
     or (private.mi_rol() = 'admin' and u.org_id = private.mi_org() and u.rol = 'proveedor') then
    delete from public.eudr_usuarios where id = p_id;
    delete from auth.users where id = u.auth_id;
  else
    raise exception 'Sin permiso';
  end if;
end $$;
revoke all on function public.eliminar_usuario(uuid) from public, anon;
grant execute on function public.eliminar_usuario(uuid) to authenticated;

commit;
