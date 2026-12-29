'use client';

import { createClient } from '@supabase/supabase-js';
import { createContext, useContext, type ReactNode } from 'react';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

const SupabaseContext = createContext<{ [key: string]: any } | null>(null);

export function SupabaseProvider({ children }: { children: ReactNode }) {
  return <SupabaseContext.Provider value={supabase}>{children}</SupabaseContext.Provider>;
}

export function useSupabase() {
  const ctx = useContext(SupabaseContext);
  if (!ctx) throw new Error('useSupabase must be used within a SupabaseProvider');
  return ctx;
}

export interface Database {
  public: {
    Tables: {
      profiles: { Row: any; Insert: any; Update: any };
      routes: { Row: any; Insert: any; Update: any };
      route_stops: { Row: any; Insert: any; Update: any };
      user_prefs: { Row: any; Insert: any; Update: any };
    };
  };
}
