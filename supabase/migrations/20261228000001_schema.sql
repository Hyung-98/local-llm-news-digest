create table public.stories (
  id bigint generated always as identity primary key,
  title_ko text not null,
  lines text[] not null,
  basis text not null check (basis in ('body', 'excerpt', 'failed')),
  model text not null,
  collected_on date not null,
  created_at timestamptz not null default now(),
  -- CHECK는 NULL이면 통과한다. 다차원 배열에서 array_position은 오류라서 case로 순서를 정한다.
  check (basis = 'failed' or case when array_ndims(lines) = 1 then
    cardinality(lines) = 3
    and array_position(lines, null) is null
    and array_position(lines, '') is null
  else false end)
);

create table public.articles (
  id bigint generated always as identity primary key,
  source text not null check (source in ('techcrunch', 'mit', 'openai')),
  url text not null unique check (url ~ '^https?://'),
  title_original text not null,
  feed_text text not null default '',
  published_at timestamptz not null,
  has_time boolean not null,
  collected_on date not null,
  status text not null default 'pending'
    check (status in ('pending', 'done', 'skipped', 'failed')),
  attempts int not null default 0,
  story_id bigint references public.stories (id),
  check (status = 'pending' or feed_text = '')
);

create table public.app_status (
  id int primary key default 1 check (id = 1),
  last_collected_at timestamptz,
  failed_feeds text[] not null default '{}',
  worker_last_seen_at timestamptz
);
insert into public.app_status (id) values (1);

create index on public.stories (collected_on);
create index on public.articles (story_id);
create index on public.articles (status, collected_on);

alter table public.stories enable row level security;
alter table public.articles enable row level security;
alter table public.app_status enable row level security;
create policy "public read" on public.stories for select to anon using (true);
create policy "public read" on public.articles for select to anon using (true);
create policy "public read" on public.app_status for select to anon using (true);

revoke all on public.stories, public.articles, public.app_status from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on public.stories, public.app_status to anon;
grant select (id, source, url, title_original, published_at, has_time,
              collected_on, status, story_id) on public.articles to anon;
grant all on public.stories, public.articles, public.app_status to service_role;

create function public.save_story(
  p_article_id bigint, p_title_ko text, p_lines text[], p_basis text, p_model text
) returns bigint language plpgsql set search_path = '' as $$
declare v_day date; v_story bigint;
begin
  select collected_on into v_day from public.articles
    where id = p_article_id and status = 'pending' for update;
  if not found then raise exception 'article % is not pending', p_article_id; end if;
  insert into public.stories (title_ko, lines, basis, model, collected_on)
    values (p_title_ko, p_lines, p_basis, p_model, v_day) returning id into v_story;
  update public.articles
    set status = case when p_basis = 'failed' then 'failed' else 'done' end,
        story_id = v_story, feed_text = ''
    where id = p_article_id;
  return v_story;
end $$;
revoke execute on function public.save_story from public, anon, authenticated;
grant execute on function public.save_story to service_role;
