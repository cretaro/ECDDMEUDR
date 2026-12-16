-- Consulta Whisp individual: una evaluación de riesgo puede referirse a un solo registro CDDM.
begin;
alter table public.evaluaciones_riesgo
  add column if not exists registro_id uuid references public.eudr_registros(id) on delete cascade;
create index if not exists evaluaciones_riesgo_reg_idx on public.evaluaciones_riesgo (registro_id, created_at desc);
alter table public.evaluaciones_riesgo drop constraint if exists evaluaciones_riesgo_tipo_check;
alter table public.evaluaciones_riesgo add constraint evaluaciones_riesgo_tipo_check
  check (tipo in ('exportacion','calibracion','registro'));
alter table public.evaluaciones_riesgo drop constraint if exists evaluaciones_riesgo_check;
alter table public.evaluaciones_riesgo drop constraint if exists evaluaciones_riesgo_destino;
alter table public.evaluaciones_riesgo add constraint evaluaciones_riesgo_destino check (
  tipo = 'calibracion'
  or (tipo = 'exportacion' and exportacion_id is not null)
  or (tipo = 'registro' and registro_id is not null));
grant select on public.evaluaciones_riesgo to authenticated;
commit;
notify pgrst, 'reload schema';
