-- =====================================================================
-- v0.0.9.6 - Court generator: a singles / doubles preference per player
--
-- WHY
--   generate_court_matches() worked out the singles/doubles split on its own
--   and never asked anyone what they wanted to play. Some people only want
--   doubles (or only singles) on a given night.
--
-- WHAT CHANGES
--   generate_court_matches() takes one more argument, p_preferences: a JSON
--   object of  { "<profile id>": "singles" | "doubles" }. A player who is not
--   listed, or is listed as anything else, has no preference.
--   The old three-argument function is dropped and replaced (two versions
--   side by side would make the app's call ambiguous). Calling the new one
--   with no preferences behaves exactly as v0.0.4.0 did.
--
-- THE RULES (preferences are SOFT: they bend so that everyone keeps playing)
--   1. Who plays is unchanged and ignores preferences: as many players as the
--      courts allow, and the people who have played the fewest matches this
--      season go first. Nobody is benched because of what they prefer.
--   2. Among the ways to put those players on the courts, the generator picks
--      the split (doubles courts / singles courts) that disappoints the fewest
--      people. Only then does it prefer using more courts, then fewer doubles.
--   3. Who is in the doubles group: doubles-preferrers first, then players with
--      no preference, then singles-preferrers. If more people want a format than
--      there are seats, the ones who have played the MOST this season are bent
--      first (a tie goes to the weaker-ranked player, as before).
--   4. Level fairness is untouched: inside the doubles group and inside the
--      singles group, players are ordered by the same blended strength as
--      before (season points rank + round robin Elo rank), pods and pairs are
--      cut from that order, and each doubles pod is strongest + weakest against
--      the middle two.
--
-- RETURNS the old fields plus preferences_bent: the ids of players who were
-- put in the other format from the one they asked for (empty when everyone got
-- what they wanted).
-- =====================================================================

do $$
begin
  if to_regprocedure('public.generate_court_matches(uuid,uuid[],integer)') is null
     and to_regprocedure('public.generate_court_matches(uuid,uuid[],integer,jsonb)') is null then
    raise exception 'Run supabase-migration-v0.0.4.0.sql first (it creates generate_court_matches).';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'tournament_matches' and column_name = 'format') then
    raise exception 'Run supabase-migration-v0.0.4.0.sql first (it adds tournament_matches.format).';
  end if;
  if to_regprocedure('public.is_league_admin(uuid)') is null then
    raise exception 'Run supabase-migration-v0.0.3.0.sql first (it creates is_league_admin).';
  end if;
end $$;

drop function if exists public.generate_court_matches(uuid, uuid[], int);
drop function if exists public.generate_court_matches(uuid, uuid[], int, jsonb);

create or replace function public.generate_court_matches(
  p_tournament_id uuid,
  p_attendee_ids  uuid[],
  p_court_count   int,
  p_preferences   jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league_id     uuid;
  v_week_id       uuid;
  v_n             int;
  v_prefs         jsonb := coalesce(p_preferences, '{}'::jsonb);
  v_best_d        int := 0;
  v_best_s        int := 0;
  v_best_players  int := -1;
  v_best_courts   int := -1;
  v_best_mismatch int := 0;
  d               int;
  s               int;
  v_players_used  int;
  v_courts_used   int;
  v_remaining     int;
  v_mismatch      int;
  v_want_d        int;   -- players in the playing pool who asked for doubles
  v_want_s        int;   -- ... who asked for singles
  v_pool          uuid[];   -- everyone who plays this round
  v_bench         uuid[];
  v_dpool         uuid[];   -- the doubles group, best first
  v_spool         uuid[];   -- the singles group, best first
  v_bent          uuid[];
  v_pos           int;
  v_p1 uuid; v_p2 uuid; v_p3 uuid; v_p4 uuid;
  v_match_ids     uuid[] := array[]::uuid[];
  v_match_id      uuid;
  i               int;
begin
  select league_id into v_league_id from tournaments where id = p_tournament_id;
  if v_league_id is null then
    raise exception 'Season not found';
  end if;

  if not public.is_league_admin(v_league_id) then
    raise exception 'Only admins of this league can generate court matches';
  end if;

  if jsonb_typeof(v_prefs) <> 'object' then
    raise exception 'Preferences must be an object of player id to singles or doubles';
  end if;

  v_n := coalesce(array_length(p_attendee_ids, 1), 0);
  if v_n < 2 then
    raise exception 'Need at least 2 attendees';
  end if;

  if p_court_count is null or p_court_count < 1 then
    raise exception 'Need at least 1 court';
  end if;

  select id into v_week_id
  from tournament_weeks
  where tournament_id = p_tournament_id
  order by week_number desc
  limit 1;

  if v_week_id is null then
    raise exception 'Start a week before generating court matches';
  end if;

  insert into tournament_participants (tournament_id, profile_id)
  select p_tournament_id, pid from unnest(p_attendee_ids) as pid
  on conflict (tournament_id, profile_id) do nothing;

  -- Step 1: how many players can play (preferences play no part here).
  for d in 0 .. least(p_court_count, v_n / 4) loop
    v_remaining := v_n - 4 * d;
    s := least(v_remaining / 2, p_court_count - d);
    if 4 * d + 2 * s > v_best_players then
      v_best_players := 4 * d + 2 * s;
    end if;
  end loop;

  -- Step 2: who plays. Fewest matches this season first; the rest sit out.
  with prioritized as (
    select tp.profile_id,
           row_number() over (order by (tp.wins + tp.losses) asc, tp.profile_id) as priority
    from tournament_participants tp
    where tp.tournament_id = p_tournament_id
      and tp.profile_id = any(p_attendee_ids)
  )
  select
    array_agg(profile_id) filter (where priority <= v_best_players),
    array_agg(profile_id) filter (where priority > v_best_players)
  into v_pool, v_bench
  from prioritized;

  -- Step 3: of the splits that use exactly those players, take the one that
  -- disappoints the fewest. Ties: more courts in use, then fewer doubles
  -- (with no preferences at all this is the v0.0.4.0 choice).
  select count(*) filter (where v_prefs ->> pid::text = 'doubles'),
         count(*) filter (where v_prefs ->> pid::text = 'singles')
    into v_want_d, v_want_s
  from unnest(v_pool) as pid;

  v_best_courts := -1;
  for d in 0 .. least(p_court_count, v_n / 4) loop
    v_remaining := v_n - 4 * d;
    s := least(v_remaining / 2, p_court_count - d);
    v_players_used := 4 * d + 2 * s;
    if v_players_used <> v_best_players then
      continue;
    end if;
    v_courts_used := d + s;
    -- doubles-preferrers that overflow the doubles seats, plus
    -- singles-preferrers that overflow the singles seats
    v_mismatch := greatest(0, v_want_d - 4 * d) + greatest(0, v_want_s - 2 * s);

    if v_best_courts < 0
       or v_mismatch < v_best_mismatch
       or (v_mismatch = v_best_mismatch and v_courts_used > v_best_courts)
       or (v_mismatch = v_best_mismatch and v_courts_used = v_best_courts and d < v_best_d) then
      v_best_mismatch := v_mismatch;
      v_best_courts   := v_courts_used;
      v_best_d        := d;
      v_best_s        := s;
    end if;
  end loop;

  -- Step 4: who sits in the doubles group, then order each group by blended
  -- strength (points_for, then rr_rating, same metric as before), best first.
  with base as (
    select tp.profile_id,
           (tp.wins + tp.losses) as matches_played,
           case v_prefs ->> tp.profile_id::text
             when 'doubles' then 0
             when 'singles' then 2
             else 1
           end as tier,
           (row_number() over (order by tp.points_for desc, tp.wins desc, tp.profile_id)
            + row_number() over (order by tp.rr_rating desc, tp.profile_id)) / 2.0 as blended_rank
    from tournament_participants tp
    where tp.tournament_id = p_tournament_id
      and tp.profile_id = any(v_pool)
  ),
  doubles_seats as (
    select profile_id
    from base
    order by tier,
             case tier when 0 then matches_played when 2 then -matches_played else 0 end,
             blended_rank, profile_id
    limit 4 * v_best_d
  )
  select
    array_agg(profile_id order by blended_rank, profile_id)
      filter (where profile_id in (select profile_id from doubles_seats)),
    array_agg(profile_id order by blended_rank, profile_id)
      filter (where profile_id not in (select profile_id from doubles_seats))
  into v_dpool, v_spool
  from base;

  v_dpool := coalesce(v_dpool, array[]::uuid[]);
  v_spool := coalesce(v_spool, array[]::uuid[]);

  -- Who got the other format from the one they asked for.
  select coalesce(array_agg(pid), array[]::uuid[]) into v_bent
  from (
    select pid from unnest(v_dpool) as pid where v_prefs ->> pid::text = 'singles'
    union all
    select pid from unnest(v_spool) as pid where v_prefs ->> pid::text = 'doubles'
  ) b;

  v_pos := 1;

  -- Doubles pods: 4 consecutive players from the doubles group, balanced
  -- strongest+weakest vs. the middle two.
  for i in 1 .. v_best_d loop
    v_p1 := v_dpool[v_pos];
    v_p2 := v_dpool[v_pos + 1];
    v_p3 := v_dpool[v_pos + 2];
    v_p4 := v_dpool[v_pos + 3];

    insert into tournament_matches
      (tournament_id, phase, week_id, format, player_a_id, player_a2_id, player_b_id, player_b2_id, status)
    values
      (p_tournament_id, 'round_robin', v_week_id, 'doubles', v_p1, v_p4, v_p2, v_p3, 'pending')
    returning id into v_match_id;

    v_match_ids := array_append(v_match_ids, v_match_id);
    v_pos := v_pos + 4;
  end loop;

  v_pos := 1;

  -- Singles pairs: 2 consecutive players each from the singles group.
  for i in 1 .. v_best_s loop
    insert into tournament_matches
      (tournament_id, phase, week_id, format, player_a_id, player_b_id, status)
    values
      (p_tournament_id, 'round_robin', v_week_id, 'singles', v_spool[v_pos], v_spool[v_pos + 1], 'pending')
    returning id into v_match_id;

    v_match_ids := array_append(v_match_ids, v_match_id);
    v_pos := v_pos + 2;
  end loop;

  return jsonb_build_object(
    'week_id', v_week_id,
    'doubles_count', v_best_d,
    'singles_count', v_best_s,
    'match_ids', to_jsonb(v_match_ids),
    'benched_profile_ids', to_jsonb(coalesce(v_bench, array[]::uuid[])),
    'preferences_bent', to_jsonb(v_bent)
  );
end;
$$;

grant execute on function public.generate_court_matches(uuid, uuid[], int, jsonb) to authenticated;
