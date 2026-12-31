import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('002_trips_snapshot migration creates RLS-protected trips table and public RPCs', () => {
  const sql = readFileSync('supabase/migrations/002_trips_snapshot.sql', 'utf8');
  assert.match(sql, /create table if not exists public\.trips/);
  assert.match(sql, /alter table public\.trips enable row level security/);
  assert.match(sql, /create or replace function public\.create_shared_trip/);
  assert.match(sql, /create or replace function public\.get_trip_by_short_code/);
  assert.match(sql, /grant execute on function public\.create_shared_trip/);
  assert.match(sql, /grant execute on function public\.get_trip_by_short_code/);
  // Não deve conceder SELECT público amplo na tabela trips
  assert.doesNotMatch(sql, /for select\s+using\s*\(\s*is_public\s*=\s*true\s*\)/i);
});

test('api/trips handles Supabase URL normalization, validation, and migration fallback cleanly', () => {
  const api = readFileSync('api/trips.ts', 'utf8');
  assert.match(api, /normalizeSupabaseUrl/);
  assert.match(api, /rpc\/create_shared_trip/);
  assert.match(api, /rpc\/get_trip_by_short_code/);
  assert.match(api, /MIGRATION_PENDING/);
  assert.match(api, /SUPABASE_NOT_CONFIGURED/);
  assert.match(api, /isValidCode/);
  assert.match(api, /validateBodySize/);
});

test('supabase client guards missing env vars instead of throwing on import', () => {
  const client = readFileSync('src/lib/supabase.tsx', 'utf8');
  assert.match(client, /normalizeSupabaseUrl/);
  assert.match(client, /supabaseUrl && supabaseAnonKey \? createClient/);
  assert.doesNotMatch(client, /'use client'/);
});
