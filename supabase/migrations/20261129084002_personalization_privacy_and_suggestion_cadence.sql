-- Personalization privacy + suggestion cadence.
--
-- This migration is intentionally separate from the client playback fixes.
-- Apply it only after review: it changes live recommendation RPCs.
--
-- Goals:
--   1. Private Whispers are never used for personalization by default.
--   2. Global trends are built from content the viewer may actually see,
--      not from private circles/connections posts or raw search logs.
--   3. Suggestion rows carry a score and are capped server-side, so the client
--      can show a chip only when there is a real trend behind it.

create table if not exists public.personalization_preferences (
  user_id      bigint primary key references public.profiles(id) on delete cascade,
  chat_opt_in  boolean not null default false,
  updated_at   bigint not null default public.now_ms()
);

alter table public.personalization_preferences enable row level security;

drop policy if exists personalization_preferences_owner_select on public.personalization_preferences;
create policy personalization_preferences_owner_select
  on public.personalization_preferences for select
  using (user_id = public.me_id());

drop policy if exists personalization_preferences_owner_write on public.personalization_preferences;
create policy personalization_preferences_owner_write
  on public.personalization_preferences for all
  using (user_id = public.me_id())
  with check (user_id = public.me_id());

create or replace function public.personalization_preferences()
returns jsonb
language sql stable security definer set search_path = public as $function$
  select jsonb_build_object(
    'chatOptIn', coalesce((
      select pp.chat_opt_in from public.personalization_preferences pp
       where pp.user_id = public.me_id()
    ), false)
  );
$function$;

create or replace function public.set_personalization_chat_opt_in(p_opt_in boolean)
returns jsonb
language plpgsql volatile security definer set search_path = public as $function$
declare
  me bigint := public.me_id();
  v  boolean := coalesce(p_opt_in, false);
begin
  if me is null then
    perform public.crushly_fail(401, 'unauthorized', 'Please sign in again.');
  end if;
  insert into public.personalization_preferences (user_id, chat_opt_in, updated_at)
  values (me, v, public.now_ms())
  on conflict (user_id) do update
    set chat_opt_in = excluded.chat_opt_in,
        updated_at = excluded.updated_at;
  return jsonb_build_object('chatOptIn', v);
end $function$;

grant execute on function public.personalization_preferences() to authenticated;
grant execute on function public.set_personalization_chat_opt_in(boolean) to authenticated;

-- Global trends: public, visible content only. Raw search queries are not a
-- public trend source; they remain an owner-only personalization signal.
create or replace function public.holupp_trends(p_limit integer default 12)
returns jsonb
language sql stable security definer set search_path = public as $function$
  with visible_posts as (
    select p.*
      from posts p
     where p.created_at > public.now_ms() - 3 * 86400000::bigint
       and p.circle_id is null
       and p.audience = 'everyone'
       and public.can_view_post(p, public.me_id())
  ),
  evts as (
    select lower(coalesce(p.body, '')) as b, 3.0::numeric as wt
      from visible_posts p
    union all
    select lower(coalesce(c.body, '')), 2.0
      from post_comments c join visible_posts p on p.id = c.post_id
     where c.created_at > public.now_ms() - 3 * 86400000::bigint and not c.hidden
    union all
    select lower(coalesce(x.value->>'text', '')), 3.5
      from visible_posts p2, lateral jsonb_array_elements(coalesce(p2.edit->'captions', '[]'::jsonb)) x(value)
  ),
  words as (
    select tok.w as term, evts.wt as wt
      from evts, lateral regexp_split_to_table(evts.b, '[^a-z0-9]+') as tok(w)
     where length(tok.w) between 4 and 18
  ),
  stops(term) as (values
    ('about'),('after'),('again'),('also'),('been'),('being'),('because'),('before'),
    ('between'),('could'),('didnt'),('doesnt'),('dont'),('every'),('from'),('going'),
    ('have'),('here'),('just'),('know'),('like'),('more'),('never'),('only'),('other'),
    ('over'),('really'),('said'),('should'),('some'),('still'),('such'),('take'),
    ('than'),('that'),('their'),('them'),('then'),('there'),('these'),('they'),
    ('this'),('those'),('through'),('very'),('want'),('wasnt'),('well'),('were'),
    ('what'),('when'),('where'),('which'),('while'),('with'),('would'),('your')
  ),
  filtered as (
    select words.term, words.wt from words
     where words.term not in (select stops.term from stops)
  ),
  scored as (
    select f.term as term, sum(f.wt) as score, count(*) as mentions
      from filtered f group by f.term
  ),
  limited as (
    select s.term, s.score, s.mentions
      from scored s
     where s.score >= 6 and s.mentions >= 2
     order by s.score desc, s.mentions desc, s.term
     limit least(greatest(coalesce(p_limit, 12), 1), 24)
  )
  select coalesce(jsonb_agg(jsonb_build_object('term', l.term, 'score', l.score, 'mentions', l.mentions) order by l.score desc, l.mentions desc, l.term), '[]'::jsonb)
    from limited l;
$function$;

-- Owner-only interest profile from account signals. No private chat body is
-- read here. This is the default personalization source for the client.
create or replace function public.user_interest_profile_public(p_limit integer default 12)
returns jsonb
language sql stable security definer set search_path = public as $function$
  with me as (select public.me_id() as id),
  evts as (
    select lower(coalesce(p.body, '')) as b, 4.0::numeric as wt
      from posts p, me
     where p.author_id = me.id and p.created_at > public.now_ms() - 60 * 86400000::bigint
    union all
    select lower(coalesce(c.body, '')), 3.0
      from post_comments c, me
     where c.author_id = me.id and not c.hidden and c.created_at > public.now_ms() - 60 * 86400000::bigint
    union all
    select lower(coalesce(s.query, '')), 5.0
      from holupp_search_log s, me
     where s.profile_id = me.id and s.query is not null and s.created_at > public.now_ms() - 60 * 86400000::bigint
    union all
    select lower(coalesce(p2.body, '')), 2.0
      from post_reactions r, me, posts p2
     where r.user_id = me.id and p2.id = r.post_id and r.created_at > public.now_ms() - 60 * 86400000::bigint
    union all
    select lower(coalesce(p3.body, '')), 1.5
      from post_feedback f, me, posts p3
     where f.viewer_id = me.id and p3.id = f.post_id
       and f.kind = 'view' and coalesce(f.dwell_ms, 0) >= 1500
       and f.created_at > public.now_ms() - 60 * 86400000::bigint
  ),
  words as (
    select tok.w as term, evts.wt as wt
      from evts, lateral regexp_split_to_table(evts.b, '[^a-z0-9]+') as tok(w)
     where length(tok.w) between 4 and 18
  ),
  stops(term) as (values
    ('about'),('after'),('again'),('also'),('been'),('being'),('because'),('before'),
    ('between'),('could'),('didnt'),('doesnt'),('dont'),('every'),('from'),('going'),
    ('have'),('here'),('just'),('know'),('like'),('more'),('never'),('only'),('other'),
    ('over'),('really'),('said'),('should'),('some'),('still'),('such'),('take'),
    ('than'),('that'),('their'),('them'),('then'),('there'),('these'),('they'),
    ('this'),('those'),('through'),('very'),('want'),('wasnt'),('well'),('were'),
    ('what'),('when'),('where'),('which'),('while'),('with'),('would'),('your')
  ),
  filtered as (
    select words.term, words.wt from words
     where words.term not in (select stops.term from stops)
  ),
  scored as (
    select f.term as term, sum(f.wt) as score, count(*) as mentions
      from filtered f group by f.term
  ),
  limited as (
    select s.term, s.score, s.mentions
      from scored s
     where s.score >= 3 and s.mentions >= 1
     order by s.score desc, s.mentions desc, s.term
     limit least(greatest(coalesce(p_limit, 12), 1), 24)
  )
  select coalesce(jsonb_agg(jsonb_build_object('term', l.term, 'score', l.score, 'mentions', l.mentions) order by l.score desc, l.mentions desc, l.term), '[]'::jsonb)
    from limited l;
$function$;

-- Chat-aware profile. The messages branch is gated by the owner's explicit
-- opt-in; without it, this returns the same account-only signals as the public
-- profile. No chat text is returned, only weighted terms.
create or replace function public.user_interest_profile(p_limit integer default 12)
returns jsonb
language sql stable security definer set search_path = public as $function$
  with me as (select public.me_id() as id),
  chat as (
    select coalesce((
      select pp.chat_opt_in from public.personalization_preferences pp, me
       where pp.user_id = me.id
    ), false) as opt_in
  ),
  evts as (
    select lower(coalesce(p.body, '')) as b, 4.0::numeric as wt
      from posts p, me
     where p.author_id = me.id and p.created_at > public.now_ms() - 60 * 86400000::bigint
    union all
    select lower(coalesce(c.body, '')), 3.0
      from post_comments c, me
     where c.author_id = me.id and not c.hidden and c.created_at > public.now_ms() - 60 * 86400000::bigint
    union all
    select lower(coalesce(m.body, '')), 2.0
      from messages m, me, chat
     where chat.opt_in
       and m.sender_id = me.id and m.kind = 'text'
       and m.created_at > public.now_ms() - 60 * 86400000::bigint
    union all
    select lower(coalesce(s.query, '')), 5.0
      from holupp_search_log s, me
     where s.profile_id = me.id and s.query is not null and s.created_at > public.now_ms() - 60 * 86400000::bigint
    union all
    select lower(coalesce(p2.body, '')), 2.0
      from post_reactions r, me, posts p2
     where r.user_id = me.id and p2.id = r.post_id and r.created_at > public.now_ms() - 60 * 86400000::bigint
    union all
    select lower(coalesce(p3.body, '')), 1.5
      from post_feedback f, me, posts p3
     where f.viewer_id = me.id and p3.id = f.post_id
       and f.kind = 'view' and coalesce(f.dwell_ms, 0) >= 1500
       and f.created_at > public.now_ms() - 60 * 86400000::bigint
  ),
  words as (
    select tok.w as term, evts.wt as wt
      from evts, lateral regexp_split_to_table(evts.b, '[^a-z0-9]+') as tok(w)
     where length(tok.w) between 4 and 18
  ),
  stops(term) as (values
    ('about'),('after'),('again'),('also'),('been'),('being'),('because'),('before'),
    ('between'),('could'),('didnt'),('doesnt'),('dont'),('every'),('from'),('going'),
    ('have'),('here'),('just'),('know'),('like'),('more'),('never'),('only'),('other'),
    ('over'),('really'),('said'),('should'),('some'),('still'),('such'),('take'),
    ('than'),('that'),('their'),('them'),('then'),('there'),('these'),('they'),
    ('this'),('those'),('through'),('very'),('want'),('wasnt'),('well'),('were'),
    ('what'),('when'),('where'),('which'),('while'),('with'),('would'),('your')
  ),
  filtered as (
    select words.term, words.wt from words
     where words.term not in (select stops.term from stops)
  ),
  scored as (
    select f.term as term, sum(f.wt) as score, count(*) as mentions
      from filtered f group by f.term
  ),
  limited as (
    select s.term, s.score, s.mentions
      from scored s
     where s.score >= 3 and s.mentions >= 1
     order by s.score desc, s.mentions desc, s.term
     limit least(greatest(coalesce(p_limit, 12), 1), 24)
  )
  select coalesce(jsonb_agg(jsonb_build_object('term', l.term, 'score', l.score, 'mentions', l.mentions) order by l.score desc, l.mentions desc, l.term), '[]'::jsonb)
    from limited l;
$function$;

grant execute on function public.user_interest_profile_public(integer) to authenticated;
grant execute on function public.user_interest_profile(integer) to authenticated;

-- Per-clip suggestion candidates. A candidate must be backed by a visible
-- trend, carry a score, and survive a real server-side cap. The client applies
-- the final cadence (active clip only, cooldown, dismissals).
create or replace function public.flow_suggestions(p_limit integer default 24)
returns jsonb
language sql stable security definer set search_path = public as $function$
  with trends as (
    select (t.value->>'term')::text as term, (t.value->>'score')::numeric as tscore
      from jsonb_array_elements(public.holupp_trends(16)) t(value)
  ),
  mine as (
    select (u.value->>'term')::text as term, (u.value->>'score')::numeric as iscore
      from jsonb_array_elements(public.user_interest_profile(16)) u(value)
  ),
  src as (
    select p.id as post_id, lower(coalesce(p.body, '')) as b, 1.0::numeric as wt
      from posts p
     where p.created_at > public.now_ms() - 30 * 86400000::bigint
       and p.circle_id is null and public.can_view_post(p, public.me_id())
    union all
    select p2.id, lower(coalesce(x.value->>'text', '')), 1.6
      from posts p2, lateral jsonb_array_elements(coalesce(p2.edit->'captions', '[]'::jsonb)) x(value)
     where p2.created_at > public.now_ms() - 30 * 86400000::bigint
       and p2.circle_id is null and public.can_view_post(p2, public.me_id())
    union all
    select p3.id, lower(coalesce(c.body, '')), 1.3
      from post_comments c join posts p3 on p3.id = c.post_id
     where c.created_at > public.now_ms() - 30 * 86400000::bigint
       and not c.hidden and public.can_view_post(p3, public.me_id())
  ),
  words as (
    select tok.w as term, src.post_id as post_id, src.wt as wt
      from src, lateral regexp_split_to_table(src.b, '[^a-z0-9]+') as tok(w)
     where length(tok.w) between 4 and 18
  ),
  stops(term) as (values
    ('about'),('after'),('again'),('also'),('been'),('being'),('because'),('before'),
    ('between'),('could'),('didnt'),('doesnt'),('dont'),('every'),('from'),('going'),
    ('have'),('here'),('just'),('know'),('like'),('more'),('never'),('only'),('other'),
    ('over'),('really'),('said'),('should'),('some'),('still'),('such'),('take'),
    ('than'),('that'),('their'),('them'),('then'),('there'),('these'),('they'),
    ('this'),('those'),('through'),('very'),('want'),('wasnt'),('well'),('were'),
    ('what'),('when'),('where'),('which'),('while'),('with'),('would'),('your')
  ),
  per_post as (
    select f.post_id as post_id, f.term as term,
           sum(f.wt) as own,
           coalesce(max(t.tscore), 0) as tscore,
           coalesce(max(m.iscore), 0) as iscore
      from (select words.post_id, words.term, words.wt from words where words.term not in (select stops.term from stops)) f
      left join trends t on t.term = f.term
      left join mine m on m.term = f.term
     group by f.post_id, f.term
  ),
  ranked as (
    select p.post_id as post_id, p.term as term,
           (p.tscore * 2 + p.own + p.iscore * 0.8) as score,
           row_number() over (partition by p.post_id order by (p.tscore * 2 + p.own + p.iscore * 0.8) desc, p.own desc, p.term) as rn
      from per_post p
     where p.tscore > 0
  ),
  limited as (
    select r.post_id, r.term, r.score
      from ranked r
     where r.rn <= 1 and r.score >= 8
     order by r.score desc, r.post_id desc
     limit least(greatest(coalesce(p_limit, 24), 1), 60)
  )
  select coalesce(jsonb_agg(jsonb_build_object('postId', l.post_id, 'term', l.term, 'score', l.score) order by l.score desc, l.post_id desc), '[]'::jsonb)
    from limited l;
$function$;

grant execute on function public.flow_suggestions(integer) to authenticated;
