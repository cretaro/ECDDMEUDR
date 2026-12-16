-- La app lee exportaciones, lotes, paquetes y evaluaciones con el rol authenticated.
-- En este proyecto las tablas nuevas no reciben GRANT automático, así que PostgREST
-- respondía "permission denied for table exportaciones". RLS sigue decidiendo qué filas
-- ve cada usuario; los cambios siguen pasando por las funciones (crear_exportacion, etc.).
grant usage on schema public to authenticated;
grant select, update, delete on public.exportaciones to authenticated;
grant select on public.exportacion_lotes to authenticated;
grant select on public.paquetes to authenticated;
grant select on public.evaluaciones_riesgo to authenticated;
notify pgrst, 'reload schema';
