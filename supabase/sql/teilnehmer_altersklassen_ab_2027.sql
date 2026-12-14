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
