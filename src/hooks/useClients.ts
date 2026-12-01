import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

export interface Client {
  id: string;
  client_code: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  date_of_birth: string | null;
  anniversary_date: string | null;
  weight: number | null;
  height: number | null;
  health_conditions: string[];
  chief_complaints: string[] | null;
  family_history: string[] | null;
  supplements: string | null;
  total_receivables: number | null;
  total_fees: number | null;
  is_active: boolean | null;
  notes: string | null;
  gender: string | null;
  skin_type: string | null;
  hair_type: string | null;
  goal: string | null;
  diet_preference: string | null;
  service_start_date: string | null;
  service_duration_months: number | null;
  service_end_date: string | null;
  number_of_diet_charts: number | null;
  employee_id: string | null;
  portal_access_enabled: boolean;
  pause_start_date: string | null;
  pause_end_date: string | null;
  service_paused_days: number | null;
  created_at: string;
  updated_at: string;
}

export type ClientInput = Omit<Client, 'id' | 'created_at' | 'updated_at'>;

// Self-heals clients whose service duration has ended: flips is_active /
// portal_access_enabled off (DB-side, see _db/service-duration-expiry.sql).
// Best-effort — a failure here shouldn't block the clients list from loading.
const expireEndedClients = async () => {
  const { error } = await supabase.rpc('expire_ended_clients');
  if (error) console.error('expire_ended_clients failed:', error.message);
};

export const useClients = () => {
  return useQuery({
    queryKey: ['clients'],
    queryFn: async () => {
      await expireEndedClients();
      const { data, error } = await supabase
        .from('clients')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      return data as Client[];
    },
  });
};

// Enhanced hook with diet plan data
export const useClientsWithDietData = () => {
  return useQuery({
    queryKey: ['clients-with-diet-data'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('clients')
        .select(`
          *,
          diet_plans (
            id,
            status,
            start_date,
            end_date,
            created_at,
            is_ai_generated,
            ai_plan_data,
            diet_plan_days (
              id
            )
          )
        `)
        .order('created_at', { ascending: false });
      
      if (error) throw error;
      return data as (Client & { diet_plans: DietPlan[] })[];
    },
  });
};

export interface DietPlan {
  id: string;
  client_id: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  is_ai_generated?: boolean;
  ai_plan_data?: any;
  diet_plan_days?: { id: string }[];
}

export interface ClientWithDietData extends Client {
  diet_plans: DietPlan[];
}

export const useActiveClients = () => {
  return useQuery({
    queryKey: ['clients', 'active'],
    queryFn: async () => {
      await expireEndedClients();
      const { data, error } = await supabase
        .from('clients')
        .select('*')
        .eq('is_active', true)
        .order('name');

      if (error) throw error;
      return data as Client[];
    },
  });
};

export const useTodaysBirthdays = () => {
  return useQuery({
    queryKey: ['clients', 'birthdays'],
    queryFn: async () => {
      const today = new Date();
      const month = String(today.getMonth() + 1).padStart(2, '0');
      const day = String(today.getDate()).padStart(2, '0');
      
      const { data, error } = await supabase
        .from('clients')
        .select('id, name, date_of_birth, anniversary_date');
      
      if (error) throw error;
      
      // Filter in JavaScript since date columns can't use ilike
      return (data || []).filter(client => {
        const dobMatch = client.date_of_birth?.endsWith(`-${month}-${day}`);
        const annMatch = client.anniversary_date?.endsWith(`-${month}-${day}`);
        return dobMatch || annMatch;
      });
    },
  });
};

export const useCreateClient = () => {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async (client: ClientInput) => {
      // Generate client_code if not provided
      const clientWithCode = {
        ...client,
        client_code: client.client_code || `CL-${Date.now().toString(36).toUpperCase()}`,
      };
      
      const { data, error } = await supabase
        .from('clients')
        .insert(clientWithCode as any)
        .select()
        .single();
      
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['clients'] });
    },
    onError: (error) => {
      toast.error('Failed to create client', { description: error.message });
    },
  });
};

export const useUpdateClient = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, ...client }: Partial<ClientInput> & { id: string }) => {
      const { data, error } = await supabase
        .from('clients')
        .update(client as any)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      // If this edit touched email/phone and the client already has portal
      // access, sync those onto their actual login credentials too — the
      // clients table and the Supabase auth user are separate records, so
      // e.g. adding an email that was missing when portal access was first
      // enabled would otherwise update the client's profile but silently
      // leave them unable to log in with it. No password is sent, so this
      // never touches/resets what they already log in with.
      if ((client.email !== undefined || client.phone !== undefined) && data?.portal_access_enabled) {
        supabase.functions
          .invoke('enable-portal-access', {
            body: { client_id: id, email: data.email, phone: data.phone },
          })
          .catch(() => {
            // Best-effort sync — the client record update itself already
            // succeeded, so a sync failure here shouldn't block the save.
          });
      }

      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['clients'] });
    },
    onError: (error) => {
      toast.error('Failed to update client', { description: error.message });
    },
  });
};

export const useDeleteClient = () => {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('clients')
        .delete()
        .eq('id', id);
      
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['clients'] });
    },
    onError: (error) => {
      toast.error('Failed to delete client', { description: error.message });
    },
  });
};
