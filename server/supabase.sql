-- =====================================================================
-- SV Lau-Brechte: Speicher für Mitgliederverwaltung und Schriftführer
-- Einmal im Supabase SQL Editor des Vereinsprojekts ausführen.
-- Darf mehrfach laufen (legt nichts doppelt an, löscht keine Daten).
--
-- Aufbau
--   svlb.stand      der aktuelle Stand: eine Zeile "mitglieder", eine "protokolle"
--   svlb.sicherung  Stände VOR jeder Änderung (snap-…) und je Tag (day-…)
--
-- Sicherheit
--   Das Schema svlb ist NICHT über die Supabase-Schnittstelle freigegeben.
--   Die Funktionen svlb_* sind nur für den geheimen Server-Schlüssel
--   (service_role) aufrufbar, nicht mit dem öffentlichen Schlüssel.
--   Zugriff hat damit nur die Vercel-Funktion der Mitgliederverwaltung.
-- =====================================================================

create schema if not exists svlb;
revoke all on schema svlb from public, anon, authenticated;
grant usage on schema svlb to service_role;

create table if not exists svlb.stand (
  art       text primary key check (art in ('mitglieder', 'protokolle')),
  daten     jsonb not null,
  geaendert timestamptz not null default now()
);

create table if not exists svlb.sicherung (
  art      text not null check (art in ('mitglieder', 'protokolle')),
  typ      text not null check (typ in ('snap', 'day')),
  name     text not null,
  daten    jsonb not null,
  angelegt timestamptz not null default now(),
  primary key (art, name)
);

-- Zugang zum Vereins-OneDrive (verschlüsselt) und Stand der wöchentlichen
-- Sicherung. Seit 14.12.2026.
create table if not exists svlb.zugang (
  name      text primary key check (name in ('onedrive', 'sicherung')),
  wert      text not null,
  geaendert timestamptz not null default now()
);

alter table svlb.stand     enable row level security;
alter table svlb.sicherung enable row level security;
alter table svlb.zugang    enable row level security;
-- Nur der Server-Schlüssel (service_role) darf lesen und schreiben. In Supabase
-- übergeht service_role die Zeilensperre ohnehin; die Regeln machen das
-- ausdrücklich, damit es nicht an dieser Sonderrolle hängt.
drop policy if exists svlb_server on svlb.stand;
drop policy if exists svlb_server on svlb.sicherung;
drop policy if exists svlb_server on svlb.zugang;
create policy svlb_server on svlb.stand     for all to service_role using (true) with check (true);
create policy svlb_server on svlb.sicherung for all to service_role using (true) with check (true);
create policy svlb_server on svlb.zugang    for all to service_role using (true) with check (true);
revoke all on all tables in schema svlb from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema svlb to service_role;

-- ---------------------------------------------------------------------
-- Hilfen
-- ---------------------------------------------------------------------

-- Zeitstempel wie bisher in api.php: 2026-12-12T10:15:00Z
create or replace function svlb._utc(t timestamptz) returns text
language sql immutable as $$
  select to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;

-- Anzahl Einträge eines gespeicherten Stands (Mitglieder bzw. Protokolle)
create or replace function svlb._anzahl(p_art text, d jsonb) returns int
language sql immutable as $$
  select case
    when p_art = 'mitglieder' and jsonb_typeof(d->'members') = 'array' then jsonb_array_length(d->'members')
    when p_art = 'mitglieder' and jsonb_typeof(d->'count') = 'number' then (d->>'count')::int
    when p_art = 'protokolle' and jsonb_typeof(d->'eintraege') = 'object' then (select count(*)::int from jsonb_object_keys(d->'eintraege'))
    else null end
$$;

-- Nur die jüngsten p_max Sicherungen eines Typs behalten
create or replace function svlb._rotieren(p_art text, p_typ text, p_max int) returns void
language sql as $$
  delete from svlb.sicherung s
   where s.art = p_art and s.typ = p_typ
     and s.name not in (select x.name from svlb.sicherung x
                         where x.art = p_art and x.typ = p_typ
                         order by x.name desc limit p_max)
$$;

-- Stand vor der Änderung und Tagesstand ablegen, dann aufräumen
create or replace function svlb._sichern(p_art text, p_alt jsonb, p_neu jsonb, p_jetzt timestamptz, p_snap_max int, p_tag_max int) returns void
language plpgsql as $$
begin
  if p_alt is not null then
    -- Mehrere Änderungen in derselben Sekunde: der älteste Stand bleibt
    insert into svlb.sicherung(art, typ, name, daten)
    values (p_art, 'snap', 'snap-' || to_char(p_jetzt at time zone 'UTC', 'YYYYMMDD-HH24MISS') || '.json', p_alt)
    on conflict (art, name) do nothing;
    perform svlb._rotieren(p_art, 'snap', p_snap_max);
  end if;
  -- Tagesstand (deutsche Zeit): spätere Änderungen am selben Tag überschreiben ihn
  insert into svlb.sicherung(art, typ, name, daten)
  values (p_art, 'day', 'day-' || to_char(p_jetzt at time zone 'Europe/Berlin', 'YYYYMMDD') || '.json', p_neu)
  on conflict (art, name) do update set daten = excluded.daten, angelegt = excluded.angelegt;
  perform svlb._rotieren(p_art, 'day', p_tag_max);
end $$;

-- ---------------------------------------------------------------------
-- Lesen
-- ---------------------------------------------------------------------

create or replace function public.svlb_lesen(p_art text) returns jsonb
language sql stable as $$
  select daten from svlb.stand where art = p_art
$$;

create or replace function public.svlb_sicherungen(p_art text) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', name, 'typ', typ,
           'server_ts', daten->>'server_ts',
           'count', svlb._anzahl(p_art, daten),
           'size', octet_length(daten::text)
         ) order by name desc), '[]'::jsonb)
    from svlb.sicherung where art = p_art
$$;

create or replace function public.svlb_sicherung_lesen(p_art text, p_name text) returns jsonb
language sql stable as $$
  select daten from svlb.sicherung where art = p_art and name = p_name
$$;

-- ---------------------------------------------------------------------
-- Mitglieder speichern (wie POST an api.php)
-- ---------------------------------------------------------------------

create or replace function public.svlb_mitglieder_speichern(p jsonb) returns jsonb
language plpgsql as $$
declare
  alt      jsonb;
  neu      jsonb;
  cur_rev  int;
  erzwingen boolean;
  hat_basis boolean;
  jetzt    timestamptz := clock_timestamp();
  ts       text;
begin
  if jsonb_typeof(p->'members') is distinct from 'array' then
    raise exception 'Feld "members" fehlt oder ist kein Array.' using errcode = '22023';
  end if;

  -- Sperre: Prüfen und Schreiben zweier Geräte dürfen sich nicht überschneiden
  perform pg_advisory_xact_lock(hashtext('svlb.mitglieder'));

  select daten into alt from svlb.stand where art = 'mitglieder';
  cur_rev  := coalesce((alt->>'rev')::numeric::int, 0);
  erzwingen := coalesce(p->>'force', '') not in ('', 'false', '0', 'null');
  hat_basis := (p ? 'base_rev') and jsonb_typeof(p->'base_rev') <> 'null';

  if alt is not null and hat_basis and not erzwingen and (p->>'base_rev')::numeric::int <> cur_rev then
    return jsonb_build_object(
      'conflict', true,
      'error', 'Auf dem Server liegt inzwischen ein neuerer Stand.',
      'rev', cur_rev,
      'server_ts', alt->'server_ts',
      'count', svlb._anzahl('mitglieder', alt));
  end if;

  neu := p - 'base_rev' - 'force';
  -- Felder, die eine ältere App-Version gar nicht mitschickt, vom bisherigen
  -- Stand übernehmen (wie in api.php), damit sie nicht verloren gehen.
  if alt is not null then
    neu := (alt - 'rev' - 'server_ts' - 'count' - 'client_ts' - 'base_rev' - 'force') || neu;
  end if;

  ts  := svlb._utc(jetzt);
  neu := neu || jsonb_build_object('rev', cur_rev + 1, 'server_ts', ts,
                                   'count', jsonb_array_length(neu->'members'));

  insert into svlb.stand(art, daten, geaendert) values ('mitglieder', neu, jetzt)
  on conflict (art) do update set daten = excluded.daten, geaendert = excluded.geaendert;

  perform svlb._sichern('mitglieder', alt, neu, jetzt, 10, 30);

  return jsonb_build_object('ok', true, 'rev', cur_rev + 1, 'server_ts', ts,
                            'count', jsonb_array_length(neu->'members'),
                            'bytes', octet_length(neu::text));
end $$;

-- ---------------------------------------------------------------------
-- Ein Protokoll speichern (wie POST an protokolle.php)
-- ---------------------------------------------------------------------

create or replace function public.svlb_protokoll_speichern(
  p_id text, p_base_v int, p_daten jsonb, p_geloescht boolean, p_geraet text, p_force boolean
) returns jsonb
language plpgsql as $$
declare
  alt   jsonb;
  d     jsonb;
  e     jsonb;
  v     int;
  rev   int;
  jetzt timestamptz := clock_timestamp();
  ts    text;
begin
  if p_id !~ '^[A-Za-z0-9_-]{1,64}$' then
    raise exception 'Ungueltige id.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('svlb.protokolle'));

  select daten into alt from svlb.stand where art = 'protokolle';
  d := coalesce(alt, '{}'::jsonb);
  if jsonb_typeof(d->'eintraege') is distinct from 'object' then
    d := d || '{"eintraege": {}}'::jsonb;
  end if;
  rev := coalesce((d->>'rev')::numeric::int, 0);
  e   := d->'eintraege'->p_id;
  v   := coalesce((e->>'v')::numeric::int, 0);

  if e is not null and not coalesce(p_force, false) and coalesce(p_base_v, 0) <> v then
    return jsonb_build_object('conflict', true,
      'error', 'Auf dem Server liegt eine neuere Fassung.', 'eintrag', e);
  end if;

  ts := svlb._utc(jetzt);
  d := jsonb_set(d, array['eintraege', p_id], jsonb_build_object(
         'v', v + 1,
         'daten', case when coalesce(p_geloescht, false) then 'null'::jsonb else coalesce(p_daten, 'null'::jsonb) end,
         'geloescht', coalesce(p_geloescht, false),
         'geraet', coalesce(p_geraet, ''),
         'geaendert', ts), true);
  d := d || jsonb_build_object('rev', rev + 1, 'server_ts', ts);

  insert into svlb.stand(art, daten, geaendert) values ('protokolle', d, jetzt)
  on conflict (art) do update set daten = excluded.daten, geaendert = excluded.geaendert;

  perform svlb._sichern('protokolle', alt, d, jetzt, 20, 60);

  return jsonb_build_object('ok', true, 'v', v + 1, 'rev', rev + 1);
end $$;

-- ---------------------------------------------------------------------
-- Übernahme der Daten von raw-bert.de (einmalig, werkzeuge/uebernahme.mjs)
-- Bestehendes wird nur mit p_ersetzen überschrieben.
-- ---------------------------------------------------------------------

create or replace function public.svlb_import(p_art text, p_typ text, p_name text, p_daten jsonb, p_ersetzen boolean)
returns text
language plpgsql as $$
declare n int;
begin
  if p_art not in ('mitglieder', 'protokolle') then raise exception 'Ungueltige Art.' using errcode = '22023'; end if;
  if jsonb_typeof(p_daten) is distinct from 'object' then raise exception 'Daten sind kein JSON-Objekt.' using errcode = '22023'; end if;

  if p_typ = 'aktuell' then
    perform pg_advisory_xact_lock(hashtext('svlb.' || p_art));
    if exists (select 1 from svlb.stand where art = p_art) and not coalesce(p_ersetzen, false) then
      return 'vorhanden';
    end if;
    insert into svlb.stand(art, daten) values (p_art, p_daten)
    on conflict (art) do update set daten = excluded.daten, geaendert = now();
    return 'gespeichert';
  end if;

  if (p_typ = 'snap' and p_name ~ '^snap-\d{8}-\d{6}\.json$')
     or (p_typ = 'day' and p_name ~ '^day-\d{8}\.json$') then
    insert into svlb.sicherung(art, typ, name, daten) values (p_art, p_typ, p_name, p_daten)
    on conflict (art, name) do nothing;
    get diagnostics n = row_count;
    return case when n = 1 then 'gespeichert' else 'vorhanden' end;
  end if;

  raise exception 'Ungueltiger Typ oder Name.' using errcode = '22023';
end $$;

-- Lebenszeichen: hält das kostenlose Projekt aktiv (Supabase pausiert
-- Projekte ohne Zugriffe nach einer Woche)
create or replace function public.svlb_ping() returns jsonb
language sql stable as $$
  select jsonb_build_object('ok', true, 'zeit', svlb._utc(now()),
    'mitglieder', (select svlb._anzahl('mitglieder', daten) from svlb.stand where art = 'mitglieder'))
$$;

-- Zugang und Stand der OneDrive-Sicherung (Wert leer = löschen)
create or replace function public.svlb_zugang_lesen(p_name text) returns text
language sql stable as $$
  select wert from svlb.zugang where name = p_name
$$;

create or replace function public.svlb_zugang_setzen(p_name text, p_wert text) returns void
language plpgsql as $$
begin
  if p_wert is null or p_wert = '' then
    delete from svlb.zugang where name = p_name;
  else
    insert into svlb.zugang(name, wert, geaendert) values (p_name, p_wert, now())
    on conflict (name) do update set wert = excluded.wert, geaendert = excluded.geaendert;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Rechte: nur der geheime Server-Schlüssel darf die Funktionen aufrufen
-- ---------------------------------------------------------------------
revoke all on function public.svlb_lesen(text)                                         from public, anon, authenticated;
revoke all on function public.svlb_sicherungen(text)                                   from public, anon, authenticated;
revoke all on function public.svlb_sicherung_lesen(text, text)                         from public, anon, authenticated;
revoke all on function public.svlb_mitglieder_speichern(jsonb)                         from public, anon, authenticated;
revoke all on function public.svlb_protokoll_speichern(text, int, jsonb, boolean, text, boolean) from public, anon, authenticated;
revoke all on function public.svlb_import(text, text, text, jsonb, boolean)            from public, anon, authenticated;
revoke all on function public.svlb_ping()                                              from public, anon, authenticated;
revoke all on function public.svlb_zugang_lesen(text)                                  from public, anon, authenticated;
revoke all on function public.svlb_zugang_setzen(text, text)                           from public, anon, authenticated;
revoke all on all functions in schema svlb                                             from public, anon, authenticated;

grant execute on function public.svlb_lesen(text)                                      to service_role;
grant execute on function public.svlb_sicherungen(text)                                to service_role;
grant execute on function public.svlb_sicherung_lesen(text, text)                      to service_role;
grant execute on function public.svlb_mitglieder_speichern(jsonb)                      to service_role;
grant execute on function public.svlb_protokoll_speichern(text, int, jsonb, boolean, text, boolean) to service_role;
grant execute on function public.svlb_import(text, text, text, jsonb, boolean)         to service_role;
grant execute on function public.svlb_ping()                                           to service_role;
grant execute on function public.svlb_zugang_lesen(text)                               to service_role;
grant execute on function public.svlb_zugang_setzen(text, text)                        to service_role;
grant execute on all functions in schema svlb                                          to service_role;
