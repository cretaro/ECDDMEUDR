-- ════════════════════════════════════════════════════════════════════
-- Módulo de Calidad (QC), aparte del módulo EUDR y activable por empresa
--
-- empresa_modulos   suscripción de cada empresa a un módulo (solo super la cambia)
-- qc_muestras       una fila por muestra, con código único e inmutable:
--                   QC-CSU-2612-0042-d  (sigla, AAMM, consecutivo anual, dígito de control)
-- qc_mesas          mesa de cata: agrupa las muestras que se evalúan a la vez (MC-CSU-2612-0007-d)
-- qc_mesa_muestras  muestras de cada mesa, con su posición
-- qc_cataciones     una fila por mesa, muestra y catador. Se guarda a medida que se llena:
--                   los atributos pueden faltar y solo puntúan las cataciones completas.
--                   El puntaje de la muestra es el promedio
-- qc_config         logo, firma y datos del firmante para el reporte de cada empresa
--
-- Una muestra aprobada o rechazada queda cerrada: no cambian sus análisis ni sus
-- cataciones hasta que se reabra. Sí se puede vincular después a un lote ICO.
-- Si la suscripción se desactiva o vence, los datos se conservan pero no se ven.
-- Requiere 20261215_01_exportaciones.sql. Se puede ejecutar más de una vez.
-- ════════════════════════════════════════════════════════════════════
begin;

-- 1. Suscripción a módulos ----------------------------------------------
create table if not exists public.empresa_modulos (
  org_id     uuid not null references public.empresas(id) on delete cascade,
  modulo     text not null check (modulo in ('qc')),
  activo     boolean not null default false,
  vence_en   date,                       -- último día de la suscripción; null = sin vencimiento
  updated_at timestamptz not null default now(),
  primary key (org_id, modulo)
);

create or replace function private.modulo_activo(p_org uuid, p_modulo text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.empresa_modulos m
     where m.org_id = p_org and m.modulo = p_modulo and m.activo
       and (m.vence_en is null or m.vence_en >= (now() at time zone 'America/Bogota')::date));
$$;

create or replace function private.qc_acceso(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.puede_gestionar_org(p_org) and private.modulo_activo(p_org, 'qc');
$$;
revoke all on function private.modulo_activo(uuid, text) from public, anon;
revoke all on function private.qc_acceso(uuid) from public, anon;
grant execute on function private.modulo_activo(uuid, text) to authenticated;
grant execute on function private.qc_acceso(uuid) to authenticated;

-- 2. Muestras -----------------------------------------------------------
create table if not exists public.qc_muestras (
  id                 uuid primary key default gen_random_uuid(),
  codigo             text not null unique,
  org_id             uuid not null references public.empresas(id),
  estado             text not null default 'recibida'
                     check (estado in ('recibida','en_analisis','aprobada','rechazada')),
  tipo               text not null default 'oferta'
                     check (tipo in ('oferta','preembarque','embarque','llegada','interna')),
  ref_externa        text,               -- código propio del cliente, p. ej. CDDM0091
  fecha_recepcion    date,
  fecha_analisis     date,
  -- Origen
  proveedor          text not null check (trim(proveedor) <> ''),
  productor          text,
  pais               text not null default 'Colombia',
  departamento       text,
  municipio          text,
  finca              text,
  altitud_msnm       int     check (altitud_msnm between 0 and 4000),
  variedad           text,
  proceso            text,
  -- Oferta
  kg_cps             numeric check (kg_cps >= 0),
  kg_exc             numeric check (kg_exc >= 0),
  precio_kg          numeric check (precio_kg >= 0),   -- interno: no sale en el reporte
  moneda             text not null default 'COP' check (moneda in ('COP','USD','EUR')),
  concepto           text check (concepto in ('ofertable','comprado','vendido','no_comprado','vencido')),
  -- Análisis físico
  humedad_pct        numeric check (humedad_pct between 0 and 100),
  peso_muestra_g     numeric check (peso_muestra_g > 0),       -- pergamino trillado
  almendra_total_g   numeric check (almendra_total_g > 0),
  almendra_sana_g    numeric check (almendra_sana_g > 0),
  merma_pct          numeric check (merma_pct between 0 and 100),
  factor_rendimiento numeric check (factor_rendimiento > 0),
  broca_pct          numeric check (broca_pct between 0 and 100),
  pasilla_pct        numeric check (pasilla_pct between 0 and 100),
  grupo1_pct         numeric check (grupo1_pct between 0 and 100),
  malla_0            numeric check (malla_0  between 0 and 100),
  malla_12           numeric check (malla_12 between 0 and 100),
  malla_13           numeric check (malla_13 between 0 and 100),
  malla_14           numeric check (malla_14 between 0 and 100),
  malla_15           numeric check (malla_15 between 0 and 100),
  malla_16           numeric check (malla_16 between 0 and 100),
  malla_17           numeric check (malla_17 between 0 and 100),
  malla_18           numeric check (malla_18 between 0 and 100),
  notas              text,               -- internas: no salen en el reporte
  -- Resultado
  puntaje            numeric,            -- promedio de qc_cataciones; lo mantiene un trigger
  cierre_nota        text,
  cerrada_por        uuid,
  cerrada_en         timestamptz,
  -- Trazabilidad
  registro_id        uuid references public.eudr_registros(id) on delete set null,
  lote_id            uuid references public.exportacion_lotes(id) on delete set null,
  creado_por         uuid default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint qc_almendra_total_max check (almendra_total_g <= peso_muestra_g),
  constraint qc_almendra_sana_max  check (almendra_sana_g <= coalesce(almendra_total_g, peso_muestra_g))
);
create index if not exists qc_muestras_org_idx  on public.qc_muestras (org_id, created_at desc);
create index if not exists qc_muestras_reg_idx  on public.qc_muestras (registro_id);
create index if not exists qc_muestras_lote_idx on public.qc_muestras (lote_id);

create table if not exists public.qc_consecutivos (
  org_id uuid not null references public.empresas(id),
  tipo   text not null check (tipo in ('QC','MC')),
  anio   int  not null,
  ultimo int  not null default 0,
  primary key (org_id, tipo, anio)
);
alter table public.qc_consecutivos enable row level security;   -- solo vía private.qc_codigo()

-- Calcula merma y factor, valida los vínculos y protege el código y las muestras cerradas
create or replace function private.qc_muestras_biu()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
  v_reg uuid;
  v_libres text[] := array['registro_id','lote_id','concepto','updated_at'];
begin
  if tg_op = 'UPDATE' then
    if new.codigo is distinct from old.codigo or new.org_id is distinct from old.org_id then
      raise exception 'El código y la empresa de una muestra no se pueden cambiar';
    end if;
    if old.estado in ('aprobada','rechazada') and new.estado = old.estado
       and (to_jsonb(new) - v_libres) is distinct from (to_jsonb(old) - v_libres) then
      raise exception 'La muestra % está %: reábrala para modificarla', old.codigo, old.estado;
    end if;
    new.updated_at := now();
  end if;

  -- El lote manda sobre el registro CDDM: el lote ya pertenece a uno
  if new.lote_id is not null then
    select l.org_id, l.registro_id into v_org, v_reg from public.exportacion_lotes l where l.id = new.lote_id;
    if v_org is distinct from new.org_id then raise exception 'El lote ICO no es de la empresa de la muestra'; end if;
    new.registro_id := v_reg;
  elsif new.registro_id is not null then
    select r.org_id into v_org from public.eudr_registros r where r.id = new.registro_id;
    if v_org is distinct from new.org_id then raise exception 'El registro CDDM no es de la empresa de la muestra'; end if;
  end if;

  -- Con los pesos, merma y factor se calculan; sin ellos se acepta el valor escrito.
  -- Factor de rendimiento: kg de pergamino para obtener un saco de 70 kg de excelso.
  if new.peso_muestra_g is not null and new.almendra_total_g is not null then
    new.merma_pct := round((new.peso_muestra_g - new.almendra_total_g) * 100 / new.peso_muestra_g, 2);
  end if;
  if new.peso_muestra_g is not null and new.almendra_sana_g is not null then
    new.factor_rendimiento := round(70 * new.peso_muestra_g / new.almendra_sana_g, 2);
  end if;
  return new;
end $$;
drop trigger if exists qc_muestras_biu on public.qc_muestras;
create trigger qc_muestras_biu before insert or update on public.qc_muestras
  for each row execute function private.qc_muestras_biu();

-- 3. Mesas de cata ----------------------------------------------------------
create table if not exists public.qc_mesas (
  id         uuid primary key default gen_random_uuid(),
  codigo     text not null unique,
  org_id     uuid not null references public.empresas(id),
  nombre     text not null check (trim(nombre) <> ''),
  fecha      date not null default (now() at time zone 'America/Bogota')::date,
  estado     text not null default 'abierta' check (estado in ('abierta','cerrada')),
  cerrada_en timestamptz,
  creado_por uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists qc_mesas_org_idx on public.qc_mesas (org_id, created_at desc);

create table if not exists public.qc_mesa_muestras (
  mesa_id    uuid not null references public.qc_mesas(id) on delete cascade,
  muestra_id uuid not null references public.qc_muestras(id) on delete cascade,
  posicion   int  not null,
  primary key (mesa_id, muestra_id)
);
create index if not exists qc_mesa_muestras_muestra_idx on public.qc_mesa_muestras (muestra_id);

-- 3b. Cataciones (escala SCA de 100 puntos) --------------------------------
create table if not exists public.qc_cataciones (
  id             uuid primary key default gen_random_uuid(),
  mesa_id        uuid not null,
  muestra_id     uuid not null references public.qc_muestras(id) on delete cascade,
  org_id         uuid not null references public.empresas(id),   -- la pone el trigger
  catador        text not null check (trim(catador) <> ''),
  fecha          date not null default (now() at time zone 'America/Bogota')::date,
  fragancia      numeric,
  sabor          numeric,
  residual       numeric,
  acidez         numeric,
  cuerpo         numeric,
  uniformidad    numeric,
  balance        numeric,
  dulzor         numeric,
  taza_limpia    numeric,
  general        numeric,
  descuento      numeric not null default 0 check (descuento between 0 and 40),  -- tazas × intensidad
  puntaje        numeric generated always as (fragancia + sabor + residual + acidez + cuerpo
                   + uniformidad + balance + dulzor + taza_limpia + general - descuento) stored,  -- null si falta algún atributo
  taza           text not null default 'Limpia',   -- Limpia, Reposo, Fenol, Moho...
  perfil         text,
  descriptores   text[] not null default '{}' check (cardinality(descriptores) <= 6),
  creado_por     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (mesa_id, muestra_id, catador),
  foreign key (mesa_id, muestra_id) references public.qc_mesa_muestras (mesa_id, muestra_id) on delete cascade,
  constraint qc_cataciones_escala check (
    0 <= all (array[fragancia,sabor,residual,acidez,cuerpo,uniformidad,balance,dulzor,taza_limpia,general])
    and 10 >= all (array[fragancia,sabor,residual,acidez,cuerpo,uniformidad,balance,dulzor,taza_limpia,general])
    and mod(fragancia,0.25)=0 and mod(sabor,0.25)=0 and mod(residual,0.25)=0 and mod(acidez,0.25)=0
    and mod(cuerpo,0.25)=0 and mod(uniformidad,0.25)=0 and mod(balance,0.25)=0 and mod(dulzor,0.25)=0
    and mod(taza_limpia,0.25)=0 and mod(general,0.25)=0)
);
create index if not exists qc_cataciones_muestra_idx on public.qc_cataciones (muestra_id, created_at);
create index if not exists qc_cataciones_org_idx on public.qc_cataciones (org_id);

create or replace function private.qc_cataciones_antes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_m public.qc_muestras;
  v_mesa text;
begin
  if tg_op = 'UPDATE' and new.muestra_id is distinct from old.muestra_id then
    raise exception 'Una catación no se puede pasar a otra muestra';
  end if;
  select * into v_m from public.qc_muestras
   where id = case when tg_op = 'DELETE' then old.muestra_id else new.muestra_id end for update;
  if tg_op = 'DELETE' then
    -- sin muestra: se está borrando en cascada
    if v_m.id is not null and v_m.estado in ('aprobada','rechazada') then
      raise exception 'La muestra % está %: reábrala para modificarla', v_m.codigo, v_m.estado;
    end if;
    return old;
  end if;
  if v_m.id is null then raise exception 'Muestra no encontrada'; end if;
  if v_m.estado in ('aprobada','rechazada') then
    raise exception 'La muestra % está %: reábrala para modificarla', v_m.codigo, v_m.estado;
  end if;
  select estado into v_mesa from public.qc_mesas where id = new.mesa_id;
  if v_mesa = 'cerrada' then raise exception 'La mesa de cata está cerrada: reábrala para modificarla'; end if;
  new.org_id := v_m.org_id;
  return new;
end $$;
drop trigger if exists qc_cataciones_antes on public.qc_cataciones;
create trigger qc_cataciones_antes before insert or update or delete on public.qc_cataciones
  for each row execute function private.qc_cataciones_antes();

create or replace function private.qc_cataciones_despues()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := case when tg_op = 'DELETE' then old.muestra_id else new.muestra_id end;
  v_prom numeric;
begin
  select round(avg(puntaje), 2) into v_prom from public.qc_cataciones where muestra_id = v_id;
  update public.qc_muestras
     set puntaje = v_prom,
         estado = case when exists (select 1 from public.qc_cataciones where muestra_id = v_id)
                       then 'en_analisis' else 'recibida' end,
         fecha_analisis = coalesce(fecha_analisis, case when tg_op <> 'DELETE' then new.fecha end)
   where id = v_id;
  return null;
end $$;
drop trigger if exists qc_cataciones_despues on public.qc_cataciones;
create trigger qc_cataciones_despues after insert or update or delete on public.qc_cataciones
  for each row execute function private.qc_cataciones_despues();

-- 4. Datos del reporte por empresa ----------------------------------------
create table if not exists public.qc_config (
  org_id         uuid primary key references public.empresas(id) on delete cascade,
  firmante       text,
  credenciales   text,
  logo           text check (logo  is null or (logo  ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' and char_length(logo)  <= 400000)),
  firma          text check (firma is null or (firma ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' and char_length(firma) <= 400000)),
  updated_at     timestamptz not null default now()
);

-- 5. Crear mesas y muestras (generan el código) ---------------------------------
create or replace function private.qc_codigo(p_org uuid, p_tipo text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_sigla text;
  v_anio  int := extract(year from (now() at time zone 'America/Bogota'))::int;
  v_n     int;
  v_base  text;
begin
  select sigla into v_sigla from public.empresas where id = p_org;
  if v_sigla is null then
    raise exception 'La empresa no tiene sigla. El superadministrador debe asignarla en Config antes de crear mesas de cata';
  end if;
  insert into public.qc_consecutivos as c (org_id, tipo, anio, ultimo) values (p_org, p_tipo, v_anio, 1)
  on conflict (org_id, tipo, anio) do update set ultimo = c.ultimo + 1
  returning ultimo into v_n;
  if v_n > 9999 then raise exception 'Se agotó el consecutivo anual de la empresa'; end if;
  v_base := p_tipo || '-' || v_sigla || '-' || to_char(now() at time zone 'America/Bogota', 'YYMM') || '-' || lpad(v_n::text, 4, '0');
  return v_base || '-' || public.ov_digito_control(v_base);
end $$;
revoke all on function private.qc_codigo(uuid, text) from public, anon, authenticated;

create or replace function public.crear_mesa_qc(p_org uuid, p_nombre text, p_fecha date default null)
returns public.qc_mesas
language plpgsql security definer set search_path = '' as $$
declare
  v_mesa public.qc_mesas;
begin
  if not private.puede_gestionar_org(p_org) then raise exception 'No tiene permiso sobre esta empresa'; end if;
  if not private.modulo_activo(p_org, 'qc') then raise exception 'La empresa no tiene activo el módulo de Calidad'; end if;
  if coalesce(trim(p_nombre),'') = '' then raise exception 'Escriba el nombre de la mesa'; end if;
  insert into public.qc_mesas (codigo, org_id, nombre, fecha)
  values (private.qc_codigo(p_org, 'MC'), p_org, trim(p_nombre), coalesce(p_fecha, (now() at time zone 'America/Bogota')::date))
  returning * into v_mesa;
  return v_mesa;
end $$;

-- Mesa abierta y con permiso; la bloquea para numerar las muestras en orden
create or replace function private.qc_mesa_abierta(p_mesa uuid)
returns public.qc_mesas language plpgsql security definer set search_path = '' as $$
declare
  v_mesa public.qc_mesas;
begin
  select * into v_mesa from public.qc_mesas where id = p_mesa for update;
  if v_mesa.id is null or not private.qc_acceso(v_mesa.org_id) then raise exception 'Mesa de cata no encontrada'; end if;
  if v_mesa.estado = 'cerrada' then raise exception 'La mesa % está cerrada: reábrala para modificarla', v_mesa.codigo; end if;
  return v_mesa;
end $$;
revoke all on function private.qc_mesa_abierta(uuid) from public, anon, authenticated;

-- Crea una o varias muestras en la mesa. Todo o nada: si una fila falla, no se crea ninguna.
create or replace function public.crear_muestras_mesa_qc(p_mesa uuid, p_muestras jsonb)
returns setof public.qc_muestras
language plpgsql security definer set search_path = '' as $$
declare
  v_mesa  public.qc_mesas := private.qc_mesa_abierta(p_mesa);
  v_datos jsonb;
  v_pos   int;
  v_m     public.qc_muestras;
begin
  if jsonb_typeof(p_muestras) is distinct from 'array' or jsonb_array_length(p_muestras) not between 1 and 50 then
    raise exception 'Agregue entre 1 y 50 muestras';
  end if;
  select coalesce(max(posicion), 0) into v_pos from public.qc_mesa_muestras where mesa_id = p_mesa;
  for v_datos in select d from jsonb_array_elements(p_muestras) with ordinality t(d, n) order by n loop
    v_m := jsonb_populate_record(null::public.qc_muestras, v_datos);
    -- Lo que decide el servidor, aunque venga en los datos
    v_m.id          := gen_random_uuid();
    v_m.codigo      := private.qc_codigo(v_mesa.org_id, 'QC');
    v_m.org_id      := v_mesa.org_id;
    v_m.estado      := 'recibida';
    v_m.puntaje     := null;
    v_m.cierre_nota := null;
    v_m.cerrada_por := null;
    v_m.cerrada_en  := null;
    v_m.creado_por  := auth.uid();
    v_m.created_at  := now();
    v_m.updated_at  := now();
    v_m.tipo        := coalesce(v_m.tipo, 'oferta');
    v_m.pais        := coalesce(v_m.pais, 'Colombia');
    v_m.moneda      := coalesce(v_m.moneda, 'COP');
    insert into public.qc_muestras select v_m.* returning * into v_m;
    v_pos := v_pos + 1;
    insert into public.qc_mesa_muestras (mesa_id, muestra_id, posicion) values (p_mesa, v_m.id, v_pos);
    return next v_m;
  end loop;
end $$;

-- Volver a catar una muestra que ya existe
create or replace function public.agregar_muestra_mesa_qc(p_mesa uuid, p_muestra uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_mesa public.qc_mesas := private.qc_mesa_abierta(p_mesa);
  v_m    public.qc_muestras;
begin
  select * into v_m from public.qc_muestras where id = p_muestra;
  if v_m.id is null or v_m.org_id <> v_mesa.org_id then raise exception 'La muestra no es de la empresa de la mesa'; end if;
  if v_m.estado in ('aprobada','rechazada') then raise exception 'La muestra % está %: reábrala para catarla de nuevo', v_m.codigo, v_m.estado; end if;
  insert into public.qc_mesa_muestras (mesa_id, muestra_id, posicion)
  select p_mesa, p_muestra, coalesce(max(posicion), 0) + 1 from public.qc_mesa_muestras where mesa_id = p_mesa
  on conflict do nothing;
end $$;

create or replace function public.cambiar_estado_mesa_qc(p_mesa uuid, p_estado text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_estado is null or p_estado not in ('abierta','cerrada') then raise exception 'Estado no válido'; end if;
  update public.qc_mesas set estado = p_estado, cerrada_en = case when p_estado = 'cerrada' then now() end
   where id = p_mesa and private.qc_acceso(org_id);
  if not found then raise exception 'Mesa de cata no encontrada'; end if;
end $$;

-- 6. Aprobar, rechazar o reabrir ----------------------------------------------
create or replace function public.cambiar_estado_muestra_qc(p_muestra uuid, p_estado text, p_nota text default null)
returns public.qc_muestras
language plpgsql security definer set search_path = '' as $$
declare
  v_m public.qc_muestras;
begin
  select * into v_m from public.qc_muestras where id = p_muestra for update;
  if not found then raise exception 'Muestra no encontrada'; end if;
  if not private.qc_acceso(v_m.org_id) then raise exception 'Sin permiso sobre la muestra'; end if;
  if p_estado in ('aprobada','rechazada') then
    if v_m.estado in ('aprobada','rechazada') then raise exception 'La muestra % ya está %', v_m.codigo, v_m.estado; end if;
    if p_estado = 'aprobada' and v_m.puntaje is null then raise exception 'Complete al menos una catación antes de aprobar'; end if;
    if p_estado = 'rechazada' and coalesce(trim(p_nota),'') = '' then raise exception 'Escriba el motivo del rechazo'; end if;
    update public.qc_muestras
       set estado = p_estado, cierre_nota = nullif(trim(p_nota),''), cerrada_por = auth.uid(), cerrada_en = now()
     where id = p_muestra returning * into v_m;
  elsif p_estado = 'reabrir' then
    if v_m.estado not in ('aprobada','rechazada') then raise exception 'La muestra % ya está abierta', v_m.codigo; end if;
    update public.qc_muestras
       set estado = case when exists (select 1 from public.qc_cataciones where muestra_id = p_muestra)
                         then 'en_analisis' else 'recibida' end,
           cierre_nota = null, cerrada_por = null, cerrada_en = null
     where id = p_muestra returning * into v_m;
  else
    raise exception 'Estado no válido';
  end if;
  return v_m;
end $$;

revoke all on function public.crear_mesa_qc(uuid, text, date) from public, anon;
revoke all on function public.crear_muestras_mesa_qc(uuid, jsonb) from public, anon;
revoke all on function public.agregar_muestra_mesa_qc(uuid, uuid) from public, anon;
revoke all on function public.cambiar_estado_mesa_qc(uuid, text) from public, anon;
revoke all on function public.cambiar_estado_muestra_qc(uuid, text, text) from public, anon;
grant execute on function public.crear_mesa_qc(uuid, text, date) to authenticated;
grant execute on function public.crear_muestras_mesa_qc(uuid, jsonb) to authenticated;
grant execute on function public.agregar_muestra_mesa_qc(uuid, uuid) to authenticated;
grant execute on function public.cambiar_estado_mesa_qc(uuid, text) to authenticated;
grant execute on function public.cambiar_estado_muestra_qc(uuid, text, text) to authenticated;

-- 7. RLS -------------------------------------------------------------------------
alter table public.empresa_modulos enable row level security;
drop policy if exists empresa_modulos_select on public.empresa_modulos;
create policy empresa_modulos_select on public.empresa_modulos
  for select to authenticated using (private.puede_gestionar_org(org_id));
drop policy if exists empresa_modulos_insert on public.empresa_modulos;
create policy empresa_modulos_insert on public.empresa_modulos
  for insert to authenticated with check (private.mi_rol() = 'super');
drop policy if exists empresa_modulos_update on public.empresa_modulos;
create policy empresa_modulos_update on public.empresa_modulos
  for update to authenticated using (private.mi_rol() = 'super') with check (private.mi_rol() = 'super');

alter table public.qc_muestras enable row level security;
drop policy if exists qc_muestras_select on public.qc_muestras;
create policy qc_muestras_select on public.qc_muestras
  for select to authenticated using (private.qc_acceso(org_id));
drop policy if exists qc_muestras_update on public.qc_muestras;
create policy qc_muestras_update on public.qc_muestras
  for update to authenticated using (private.qc_acceso(org_id)) with check (private.qc_acceso(org_id));
drop policy if exists qc_muestras_delete on public.qc_muestras;
create policy qc_muestras_delete on public.qc_muestras
  for delete to authenticated using (private.qc_acceso(org_id) and estado in ('recibida','en_analisis'));
-- Sin política de insert: solo se crean con crear_muestras_mesa_qc().

alter table public.qc_mesas enable row level security;
drop policy if exists qc_mesas_select on public.qc_mesas;
create policy qc_mesas_select on public.qc_mesas
  for select to authenticated using (private.qc_acceso(org_id));
drop policy if exists qc_mesas_delete on public.qc_mesas;
create policy qc_mesas_delete on public.qc_mesas
  for delete to authenticated using (private.qc_acceso(org_id) and estado = 'abierta');

-- La subconsulta pasa por la RLS de qc_mesas
alter table public.qc_mesa_muestras enable row level security;
drop policy if exists qc_mesa_muestras_select on public.qc_mesa_muestras;
create policy qc_mesa_muestras_select on public.qc_mesa_muestras
  for select to authenticated using (exists (select 1 from public.qc_mesas m where m.id = mesa_id));
drop policy if exists qc_mesa_muestras_delete on public.qc_mesa_muestras;
create policy qc_mesa_muestras_delete on public.qc_mesa_muestras
  for delete to authenticated using (exists (select 1 from public.qc_mesas m where m.id = mesa_id and m.estado = 'abierta'));

alter table public.qc_cataciones enable row level security;
drop policy if exists qc_cataciones_todo on public.qc_cataciones;
create policy qc_cataciones_todo on public.qc_cataciones
  for all to authenticated using (private.qc_acceso(org_id)) with check (private.qc_acceso(org_id));

alter table public.qc_config enable row level security;
drop policy if exists qc_config_todo on public.qc_config;
create policy qc_config_todo on public.qc_config
  for all to authenticated using (private.qc_acceso(org_id)) with check (private.qc_acceso(org_id));

-- 8. Permisos (en este proyecto las tablas nuevas no reciben GRANT automático) ------
revoke all on public.empresa_modulos, public.qc_muestras, public.qc_consecutivos,
  public.qc_mesas, public.qc_mesa_muestras, public.qc_cataciones, public.qc_config from anon, authenticated;
grant select, insert, update on public.empresa_modulos to authenticated;
grant select, delete on public.qc_muestras, public.qc_mesas, public.qc_mesa_muestras to authenticated;
-- Código, empresa, estado, puntaje y cierre no se editan directamente
grant update (tipo, ref_externa, fecha_recepcion, fecha_analisis, proveedor, productor, pais, departamento,
  municipio, finca, altitud_msnm, variedad, proceso, kg_cps, kg_exc, precio_kg, moneda, concepto,
  humedad_pct, peso_muestra_g, almendra_total_g, almendra_sana_g, merma_pct, factor_rendimiento,
  broca_pct, pasilla_pct, grupo1_pct, malla_0, malla_12, malla_13, malla_14, malla_15, malla_16,
  malla_17, malla_18, notas, registro_id, lote_id) on public.qc_muestras to authenticated;
grant select, insert, update on public.qc_cataciones to authenticated;   -- se borran al quitar la muestra de la mesa
grant select, insert, update on public.qc_config to authenticated;
grant select, insert, update, delete on public.empresa_modulos, public.qc_muestras, public.qc_consecutivos,
  public.qc_mesas, public.qc_mesa_muestras, public.qc_cataciones, public.qc_config to service_role;

commit;
notify pgrst, 'reload schema';
