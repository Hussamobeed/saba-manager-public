-- Align the persisted RouterOS mode with the exact values emitted by SABA RouterOS detection.
-- Safe on existing installations: it only replaces the check constraint.

alter table public.router_connections
  drop constraint if exists router_connections_user_manager_mode_check;

alter table public.router_connections
  add constraint router_connections_user_manager_mode_check
  check (user_manager_mode in ('legacy-v6', 'v7', 'probe') or user_manager_mode is null);
