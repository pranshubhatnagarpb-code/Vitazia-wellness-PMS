import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import type { Client } from './useClients';

export interface ServicePause {
  id: string;
  client_id: string;
  added_by: string | null;
  added_by_email: string | null;
  added_at: string;
  pause_start_date: string;
  pause_duration_days: number;
  pause_end_date: string;
  previous_service_paused_days: number | null;
  new_service_paused_days: number | null;
  new_service_end_date: string | null;
  notes: string | null;
  created_at: string;
}

export const useClientPauses = (clientId: string | undefined) => {
  return useQuery({
    queryKey: ['client-pauses', clientId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('client_service_pauses' as any)
        .select('*')
        .eq('client_id', clientId)
        .order('pause_start_date', { ascending: false });

      if (error) throw error;
      return data as unknown as ServicePause[];
    },
    enabled: !!clientId,
  });
};

export interface AddClientPauseInput {
  clientId: string;
  pauseStartDate: string;
  pauseDurationDays: number;
  notes?: string | null;
  addedByEmail?: string | null;
}

export const useAddClientPause = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: AddClientPauseInput) => {
      const { data, error } = await supabase.rpc('add_client_service_pause' as any, {
        p_client_id: input.clientId,
        p_pause_start_date: input.pauseStartDate,
        p_pause_duration_days: input.pauseDurationDays,
        p_notes: input.notes ?? null,
        p_added_by_email: input.addedByEmail ?? null,
      });

      if (error) throw error;
      return data as unknown as Client;
    },
    onSuccess: (_data, input) => {
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['clients', 'active'] });
      queryClient.invalidateQueries({ queryKey: ['client', input.clientId] });
      queryClient.invalidateQueries({ queryKey: ['client-pauses', input.clientId] });
      toast.success('Pause added');
    },
    onError: (error: Error) => {
      toast.error('Failed to add pause', { description: error.message });
    },
  });
};

export interface EditClientPauseInput {
  pauseId: string;
  clientId: string;
  pauseStartDate: string;
  pauseDurationDays: number;
  notes?: string | null;
}

export const useEditClientPause = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: EditClientPauseInput) => {
      const { data, error } = await supabase.rpc('edit_client_service_pause' as any, {
        p_pause_id: input.pauseId,
        p_pause_start_date: input.pauseStartDate,
        p_pause_duration_days: input.pauseDurationDays,
        p_notes: input.notes ?? null,
      });

      if (error) throw error;
      return data as unknown as ServicePause;
    },
    onSuccess: (_data, input) => {
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['clients', 'active'] });
      queryClient.invalidateQueries({ queryKey: ['client', input.clientId] });
      queryClient.invalidateQueries({ queryKey: ['client-pauses', input.clientId] });
      toast.success('Pause updated');
    },
    onError: (error: Error) => {
      toast.error('Failed to update pause', { description: error.message });
    },
  });
};
