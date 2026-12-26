-- Paid providers and real inboxes stay disabled on the public demo.
-- NULL marks a normal workspace or an independently hosted non-public demo.
alter table whos.plans add column if not exists demo_ends bigint
  check (demo_ends is null or demo);
create index if not exists demo_expiration on whos.plans(demo_ends) where demo_ends is not null;
create index if not exists session_owner_lookup on whos.sessions(owner_id);
create index if not exists request_plan_lookup on whos.requests(plan_id);
create index if not exists challenge_plan_lookup on whos.challenges(plan_id);
create table if not exists whos.request_budget(
  bucket text primary key,
  window_end bigint not null,
  hits integer not null check(hits>0)
);
create index if not exists budget_expiration on whos.request_budget(window_end);
revoke all on table whos.request_budget from public;
