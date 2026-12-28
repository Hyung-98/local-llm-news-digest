-- 예전 앱과 worker도 그대로 동작하도록 kind에는 기본값을 둔다.
alter table public.stories
  add column kind text not null default 'news' check (kind in ('news', 'info'));

alter table public.articles drop constraint articles_source_check;
alter table public.articles add constraint articles_source_check check (source in (
  'techcrunch', 'mit', 'openai', 'decoder', 'deepmind', 'mistral', 'marktechpost', 'huggingface', 'simon'
));

-- 인자가 다른 함수를 새로 만들면 옛 함수가 함께 남아 호출이 모호해진다.
drop function public.save_story(bigint, text, text[], text, text);
create function public.save_story(
  p_article_id bigint, p_title_ko text, p_lines text[], p_basis text, p_model text, p_kind text default 'news'
) returns bigint language plpgsql set search_path = '' as $$
declare v_day date; v_story bigint;
begin
  select collected_on into v_day from public.articles
    where id = p_article_id and status = 'pending' for update;
  if not found then raise exception 'article % is not pending', p_article_id; end if;
  insert into public.stories (title_ko, lines, basis, model, kind, collected_on)
    values (p_title_ko, p_lines, p_basis, p_model, p_kind, v_day) returning id into v_story;
  update public.articles
    set status = case when p_basis = 'failed' then 'failed' else 'done' end,
        story_id = v_story, feed_text = ''
    where id = p_article_id;
  return v_story;
end $$;
revoke execute on function public.save_story from public, anon, authenticated;
grant execute on function public.save_story to service_role;
