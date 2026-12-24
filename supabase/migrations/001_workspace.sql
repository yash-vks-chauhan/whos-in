-- Use a private schema. The HTTP service is the sole database client.
create schema if not exists whos;
revoke all on schema whos from public;

create table if not exists whos.plans(
 id text primary key, owner_id text not null, demo boolean not null, revision integer not null check(revision>0),
 state jsonb not null check(state->>'id'=id and (state->>'revision')::integer=revision and (state->>'demo')::boolean=demo)
);
create index if not exists plan_owner on whos.plans(owner_id);
create table if not exists whos.decisions(
 plan_id text references whos.plans on delete cascade, revision integer not null, actor text not null,
 action text not null, recorded timestamptz not null default now(), snapshot jsonb not null,
 primary key(plan_id,revision)
);
-- Excerpts never enter a historical snapshot. Erasure also affects historical reads.
create table if not exists whos.excerpts(
 plan_id text references whos.plans on delete cascade, ref text not null, body text not null,
 saved_revision integer not null, primary key(plan_id,ref)
);
create table if not exists whos.contacts(
 plan_id text references whos.plans on delete cascade, person text not null, email text not null,
 primary key(plan_id,person)
);
create table if not exists whos.sessions(
 digest text primary key, owner_id text, plan_id text references whos.plans on delete cascade,
 person text, scope text, expires bigint not null,
 check ((owner_id is not null and person is null and plan_id is null) or
 (owner_id is null and person is not null and plan_id is not null and scope in ('routine','finance','all')))
);
create index if not exists invitation_lookup on whos.sessions(plan_id,person);
create table if not exists whos.challenges(
 binding text primary key, verifier text not null, expires bigint not null, sent bigint not null,
 attempts integer not null default 0, verified bigint, plan_id text references whos.plans on delete cascade
);
create table if not exists whos.requests(
 principal text not null, operation text not null, signature text not null, result jsonb not null,
 plan_id text references whos.plans on delete cascade, primary key(principal,operation)
);
create table if not exists whos.runs(
 plan_id text references whos.plans on delete cascade, id text not null, revision integer not null,
 created timestamptz not null default now(), summary jsonb not null, primary key(plan_id,id)
);

-- The caller holds FOR UPDATE on the plan until both decision and idempotency result commit.
create or replace function whos.save_revision(k text, expected integer, who text, verb text, next_state jsonb)
returns integer language plpgsql as $$
begin
  update whos.plans set state=next_state,revision=expected+1 where id=k and revision=expected;
  if not found then raise exception 'stale_revision'; end if;
  insert into whos.decisions(plan_id,revision,actor,action,snapshot) values(k,expected+1,who,verb,next_state);
  return expected+1;
end;
$$;
revoke all on all tables in schema whos from public;
revoke all on all functions in schema whos from public;
