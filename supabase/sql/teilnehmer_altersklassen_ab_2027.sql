-- Development migration; applies only to German league participant rows from 2027.
alter table public.verein_teilnehmer add column if not exists geburtsjahr integer,
  add column if not exists geschlecht text;

create or replace function public.rtliga_derive_participant_class()
returns trigger language plpgsql set search_path = '' as $$
declare sportalter integer;
begin
  if new.saison is null or new.saison !~ '^[0-9]{4}$' or new.saison::integer < 2027 then
    return new;
  end if;
  -- Legacy season preparation copies participants without demographics.
  -- These rows are marked incomplete in the UI until the club supplies both values.
  if new.geburtsjahr is null and new.geschlecht is null then
    if tg_op = 'UPDATE' then
      if old.geburtsjahr is not null or old.geschlecht is not null then
        raise exception 'Geburtsjahr und Geschlecht dürfen nicht entfernt werden' using errcode = '23514';
      end if;
    end if;
    return new;
  end if;
  sportalter := new.saison::integer - new.geburtsjahr;
  if sportalter is null or sportalter not between 0 and 120
     or new.geschlecht is null or new.geschlecht not in ('m','w') then
    raise exception 'Geburtsjahr oder Geschlecht ungültig' using errcode = '23514';
  end if;
  new.altersklasse := case
    when sportalter <= 14 then 'Schüler' when sportalter <= 16 then 'Jugend'
    when sportalter <= 20 then 'Junioren' when sportalter >= 51 then 'Altersklasse'
    when new.geschlecht = 'w' then 'Damen' else 'Herren' end;
  return new;
end;
$$;
drop trigger if exists rtliga_derive_participant_class on public.verein_teilnehmer;
create trigger rtliga_derive_participant_class before insert or update on public.verein_teilnehmer
for each row execute function public.rtliga_derive_participant_class();

-- Preserve demographic inputs when preparing the next season.
CREATE OR REPLACE FUNCTION public.prepare_next_season(p_current_season text, p_next_season text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now_year int := extract(year from now())::int;
  v_next_year int;
  v_participants_copied int := 0;
  v_timeframes_created int := 0;
  v_pdf_layouts_copied int := 0;
begin
  if auth.uid() is null then
    raise exception 'Nicht authentifiziert';
  end if;

  if not public.is_admin() then
    raise exception 'Keine Berechtigung';
  end if;

  if p_current_season is null or btrim(p_current_season) = '' then
    raise exception 'Aktuelle Saison fehlt';
  end if;

  if p_next_season is null or btrim(p_next_season) = '' then
    raise exception 'Naechste Saison fehlt';
  end if;

  if p_current_season = p_next_season then
    raise exception 'Aktuelle und naechste Saison duerfen nicht identisch sein';
  end if;

  begin
    v_next_year := p_next_season::int;
  exception
    when others then
      raise exception 'Naechste Saison muss numerisch sein';
  end;

  if v_next_year > v_now_year + 1 then
    raise exception 'Naechste Saison ist ungueltig';
  end if;

  -- aktuelle Saison sicher anlegen
  if not exists (
    select 1 from public.saisons where season = p_current_season
  ) then
    insert into public.saisons (season, is_active, is_archived)
    values (p_current_season, true, false)
    on conflict (season) do nothing;
  end if;

  -- naechste Saison anlegen
  insert into public.saisons (season, is_active, is_archived)
  values (p_next_season, false, false)
  on conflict (season) do nothing;

  -- Teilnehmer in neue Saison kopieren
  insert into public.verein_teilnehmer (
    verein_id,
    vorname,
    name,
    altersklasse,
    geburtsjahr,
    geschlecht,
    saison
  )
  select
    vt.verein_id,
    vt.vorname,
    vt.name,
    vt.altersklasse,
    vt.geburtsjahr,
    vt.geschlecht,
    p_next_season
  from public.verein_teilnehmer vt
  where vt.saison = p_current_season
    and not exists (
      select 1
      from public.verein_teilnehmer x
      where x.verein_id = vt.verein_id
        and coalesce(x.vorname, '') = coalesce(vt.vorname, '')
        and coalesce(x.name, '') = coalesce(vt.name, '')
        and x.saison = p_next_season
    );

  get diagnostics v_participants_copied = row_count;

  -- leere Zeitfenster fuer WK1-WK9 anlegen
  insert into public.zeitfenster (
    start,
    ende,
    wettkampf,
    saison
  )
  select
    null::text as start,
    null::text as ende,
    gs as wettkampf,
    p_next_season as saison
  from generate_series(1, 9) gs
  where not exists (
    select 1
    from public.zeitfenster z
    where z.saison = p_next_season
      and z.wettkampf = gs
  );

  get diagnostics v_timeframes_created = row_count;

  -- PDF-Layouts in neue Saison kopieren
  insert into public.pdf_layout_settings (
    season,
    layout_key,
    settings_json,
    updated_by
  )
  select
    p_next_season,
    pls.layout_key,
    pls.settings_json,
    auth.uid()
  from public.pdf_layout_settings pls
  where pls.season = p_current_season
    and not exists (
      select 1
      from public.pdf_layout_settings x
      where x.season = p_next_season
        and x.layout_key = pls.layout_key
    );

  get diagnostics v_pdf_layouts_copied = row_count;

  -- Saisonstatus umschalten
  update public.saisons
  set is_active = false,
      is_archived = case when season = p_current_season then true else is_archived end
  where season <> p_next_season;

  update public.saisons
  set is_active = true,
      is_archived = false
  where season = p_next_season;

  return jsonb_build_object(
    'success', true,
    'currentSeason', p_current_season,
    'nextSeason', p_next_season,
    'participantsCopied', v_participants_copied,
    'timeframesCreated', v_timeframes_created,
    'pdfLayoutsCopied', v_pdf_layouts_copied
  );
end;
$function$
;
