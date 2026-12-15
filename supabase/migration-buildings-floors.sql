-- Buildings and configurable floors for existing installations.
-- Run once in Supabase SQL Editor after backing up the database.

create table buildings (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null
);

create table floors (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references buildings(id) on delete restrict,
  name text not null,
  level int not null default 1 check (level >= 1),
  unique (building_id, name)
);

alter table buildings enable row level security;
alter table floors enable row level security;

insert into buildings (code, name) values
  ('FCM2', 'Main College Building'), ('EXTBldg.', 'Extension Building');

insert into floors (building_id, name, level)
select b.id, f.name, f.level from buildings b
join (values ('Ground',1),('1st',2),('2nd',3),('3rd',4),('4th',5),('5th',6)) as f(name, level)
  on (b.code = 'FCM2' or f.level <= 4);

alter table rooms add column building_id uuid references buildings(id);
alter table programs add column building_id uuid references buildings(id);
update rooms set building_id = (select id from buildings where code = 'FCM2');
update programs set building_id = (select id from buildings where code = 'FCM2');
alter table rooms alter column building_id set not null;
alter table programs alter column building_id set not null;

alter table rooms drop constraint if exists rooms_name_key;
alter table rooms add constraint rooms_building_name_key unique (building_id, name);
alter table rooms drop constraint if exists rooms_floor_check;
alter table programs drop constraint if exists programs_floor_check;
create index on rooms (building_id);
