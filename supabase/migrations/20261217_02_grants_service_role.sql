-- La función evaluar-riesgo lee y escribe con el rol service_role, que en este
-- proyecto no tenía permisos sobre las tablas (error "permission denied for table
-- eudr_registros"). service_role solo se usa en el servidor; RLS no cambia.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
