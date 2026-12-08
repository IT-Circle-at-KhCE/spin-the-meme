create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table if not exists public.memes (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 160),
  description text not null default '',
  image_path text not null unique,
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.memes
  drop column if exists category,
  drop column if exists how_to,
  drop column if exists people,
  drop column if exists props,
  drop column if exists difficulty;

create table if not exists public.booth_sessions (
  id uuid primary key default gen_random_uuid(),
  meme_id uuid not null references public.memes(id),
  token_hash text not null,
  status text not null default 'active' check (status in ('active', 'completed', 'expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  completed_at timestamptz
);

create table if not exists public.recreations (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null unique references public.booth_sessions(id),
  meme_id uuid not null references public.memes(id),
  title text not null,
  image_path text not null unique,
  thumbnail_path text not null unique,
  consent boolean not null default false,
  is_published boolean not null default false,
  moderation_status text not null default 'pending' check (moderation_status in ('pending', 'approved', 'hidden')),
  created_at timestamptz not null default now(),
  constraint publication_requires_consent_and_approval check (not is_published or (consent and moderation_status = 'approved'))
);

create table if not exists public.camera_pairings (
  id uuid primary key,
  host_token_hash text not null,
  phone_token_hash text not null,
  offer text check (char_length(offer) <= 65536),
  answer text check (char_length(answer) <= 65536),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists recreations_gallery on public.recreations (created_at desc, id desc) where consent and is_published and moderation_status = 'approved';
create index if not exists sessions_expiry on public.booth_sessions (expires_at);
create index if not exists sessions_meme on public.booth_sessions (meme_id);
create index if not exists recreations_meme on public.recreations (meme_id);
create index if not exists camera_pairings_expiry on public.camera_pairings (expires_at);

alter table public.admin_users enable row level security;
alter table public.memes enable row level security;
alter table public.booth_sessions enable row level security;
alter table public.recreations enable row level security;
alter table public.camera_pairings enable row level security;
revoke all on public.admin_users, public.memes, public.booth_sessions, public.recreations, public.camera_pairings from anon, authenticated;
grant all on public.admin_users, public.memes, public.booth_sessions, public.recreations, public.camera_pairings to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('meme-templates', 'meme-templates', false, 8388608, array['image/jpeg']),
       ('recreations', 'recreations', false, 8388608, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.complete_recreation(
  p_id uuid,
  p_session_id uuid,
  p_token_hash text,
  p_title text,
  p_image_path text,
  p_thumbnail_path text,
  p_consent boolean
) returns uuid
language plpgsql
set search_path = public
as $$
declare
  booth public.booth_sessions;
  existing_id uuid;
begin
  select * into booth from public.booth_sessions where id = p_session_id for update;
  if not found or booth.token_hash <> p_token_hash or booth.expires_at < now() then
    raise exception 'Invalid or expired session';
  end if;
  select id into existing_id from public.recreations where session_id = p_session_id;
  if found then
    return existing_id;
  end if;
  if booth.status <> 'active' then
    raise exception 'Session is not active';
  end if;
  insert into public.recreations (id, session_id, meme_id, title, image_path, thumbnail_path, consent)
  values (p_id, p_session_id, booth.meme_id, p_title, p_image_path, p_thumbnail_path, p_consent);
  update public.booth_sessions set status = 'completed', completed_at = now() where id = p_session_id;
  return p_id;
end;
$$;

revoke all on function public.complete_recreation(uuid, uuid, text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.complete_recreation(uuid, uuid, text, text, text, text, boolean) to service_role;
