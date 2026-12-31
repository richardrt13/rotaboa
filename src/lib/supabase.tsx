import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createContext, useContext, type ReactNode } from 'react';

export function normalizeSupabaseUrl(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined;
  try {
    return new URL(raw.trim()).origin;
  } catch {
    return raw.trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
  }
}

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: { id: string; email: string | null; created_at: string };
        Insert: { id: string; email?: string | null; created_at?: string };
        Update: { email?: string | null };
      };
      routes: {
        Row: Record<string, unknown>;
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
      };
      route_stops: {
        Row: Record<string, unknown>;
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
      };
      user_prefs: {
        Row: Record<string, unknown>;
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
      };
      trips: {
        Row: {
          id: string;
          short_code: string;
          title: string;
          snapshot: Record<string, unknown>;
          owner_id: string | null;
          is_public: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          short_code: string;
          title: string;
          snapshot: Record<string, unknown>;
          owner_id?: string | null;
          is_public?: boolean;
        };
        Update: {
          title?: string;
          snapshot?: Record<string, unknown>;
          owner_id?: string | null;
          is_public?: boolean;
        };
      };
    };
    Functions: {
      create_shared_trip: {
        Args: { p_title: string; p_snapshot: Record<string, unknown> };
        Returns: Array<{ id: string; short_code: string; created_at: string }>;
      };
      get_trip_by_short_code: {
        Args: { p_code: string };
        Returns: Array<{
          id: string;
          short_code: string;
          title: string;
          snapshot: Record<string, unknown>;
          created_at: string;
          updated_at: string;
        }>;
      };
    };
  };
}

const supabaseUrl = normalizeSupabaseUrl(import.meta.env.VITE_SUPABASE_URL);
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() || undefined;

export const supabase: SupabaseClient<Database> | null =
  supabaseUrl && supabaseAnonKey ? createClient<Database>(supabaseUrl, supabaseAnonKey) : null;

const SupabaseContext = createContext<SupabaseClient<Database> | null>(null);

export function SupabaseProvider({ children }: { children: ReactNode }) {
  return <SupabaseContext.Provider value={supabase}>{children}</SupabaseContext.Provider>;
}

export function useSupabase() {
  return useContext(SupabaseContext);
}
