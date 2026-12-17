import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

interface DayPlanInput {
  day_label: string;
  breakfast_option_id: string | null;
  lunch_option_id: string | null;
  snacks_option_id: string | null;
  dinner_option_id: string | null;
  total_calories: number;
  notes: string;
  sort_order: number;
}

interface CreateDietPlanInput {
  client_id: string;
  plan_name: string;
  instructions: string;
  days: DayPlanInput[];
}

export const useCreateDietPlan = () => {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async (input: CreateDietPlanInput) => {
      const { data: client, error: clientError } = await supabase
        .from('clients')
        .select('is_active, service_end_date')
        .eq('id', input.client_id)
        .single();
      if (clientError) throw clientError;

      const isExpired = client.service_end_date && new Date(client.service_end_date) < new Date(new Date().toDateString());
      if (!client.is_active || isExpired) {
        throw new Error("This client's service period has ended. Diet chart generation is disabled until their service is renewed.");
      }

      const { data: plan, error: planError } = await supabase
        .from('diet_plans')
        .insert({
          client_id: input.client_id,
          plan_name: input.plan_name,
          instructions: input.instructions,
          status: 'active',
        })
        .select()
        .single();
      
      if (planError) throw planError;

      const dayEntries = input.days.map((day, index) => ({
        diet_plan_id: plan.id,
        day_label: day.day_label,
        breakfast_option_id: day.breakfast_option_id || null,
        lunch_option_id: day.lunch_option_id || null,
        snacks_option_id: day.snacks_option_id || null,
        dinner_option_id: day.dinner_option_id || null,
        total_calories: day.total_calories,
        notes: day.notes,
        sort_order: index,
      }));

      const { error: daysError } = await supabase
        .from('diet_plan_days')
        .insert(dayEntries);
      
      if (daysError) throw daysError;

      return plan;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['diet_plans'] });
      queryClient.invalidateQueries({ queryKey: ['clients-with-diet-data'] });
      toast.success('Diet plan created successfully');
    },
    onError: (error) => {
      toast.error('Failed to create diet plan', { description: error.message });
    },
  });
};

interface CreateModifiedDietPlanInput {
  client_id: string;
  start_date: string;
  week_number?: number;
  plan_name?: string;
  day_count: number;
  title: string;
  mealSlots: { label: string; time: string; description: string }[];
  points: string[];
  notes?: string;
}

// "Modified Diet Plan" format — a flat list of meal time-slots + a "Points
// to remember" list, no day-by-day grid. Stored in the same diet_plans row
// shape as the AI-generated tabular format (ai_plan_data jsonb), just
// distinguished by planFormat: 'modified' — see dietPlanPdf.ts for the
// shared renderer both PMS and the PWA use for this format.
export const useCreateModifiedDietPlan = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: CreateModifiedDietPlanInput) => {
      const { data: client, error: clientError } = await supabase
        .from('clients')
        .select('is_active, service_end_date')
        .eq('id', input.client_id)
        .single();
      if (clientError) throw clientError;

      const isExpired = client.service_end_date && new Date(client.service_end_date) < new Date(new Date().toDateString());
      if (!client.is_active || isExpired) {
        throw new Error("This client's service period has ended. Diet chart generation is disabled until their service is renewed.");
      }

      let resolvedWeekNumber = input.week_number;
      if (!resolvedWeekNumber || !Number.isFinite(resolvedWeekNumber) || resolvedWeekNumber <= 0) {
        const { count } = await supabase
          .from('diet_plans')
          .select('*', { count: 'exact', head: true })
          .eq('client_id', input.client_id);
        resolvedWeekNumber = (count || 0) + 1;
      }

      const planName = input.plan_name?.trim() || `Diet Chart ${resolvedWeekNumber}`;

      const aiPlanData = {
        planFormat: 'modified',
        planName,
        modifiedTitle: input.title || 'MODIFIED DIET PLAN',
        modifiedMealSlots: input.mealSlots,
        modifiedPoints: input.points,
        modifiedNotes: input.notes || '',
        startDate: input.start_date,
        editableStartDate: input.start_date,
        editableWeekNumber: String(resolvedWeekNumber),
        editableDayCount: String(input.day_count),
      };

      const { data: plan, error } = await supabase
        .from('diet_plans')
        .insert({
          client_id: input.client_id,
          plan_name: planName,
          week_number: resolvedWeekNumber,
          status: 'approved',
          is_ai_generated: true,
          ai_plan_data: aiPlanData as any,
          start_date: input.start_date,
        })
        .select()
        .single();
      if (error) throw error;

      return plan;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['diet_plans'] });
      queryClient.invalidateQueries({ queryKey: ['clients-with-diet-data'] });
      toast.success('Modified diet plan created successfully');
    },
    onError: (error: any) => {
      toast.error('Failed to create modified diet plan', { description: error.message });
    },
  });
};

interface UpdateModifiedDietPlanInput {
  plan_id: string;
  start_date: string;
  week_number?: number;
  plan_name?: string;
  day_count: number;
  title: string;
  mealSlots: { label: string; time: string; description: string }[];
  points: string[];
  notes?: string;
}

// Updates an existing Modified-format plan in place (the "Edit" action in
// SavedDietPlans) — mirrors useCreateModifiedDietPlan's ai_plan_data shape
// but writes to the existing row instead of inserting a new one, matching
// AIDietPlanGenerator's updateExistingPlan pattern for tabular plans.
export const useUpdateModifiedDietPlan = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: UpdateModifiedDietPlanInput) => {
      const { data: existing, error: fetchError } = await supabase
        .from('diet_plans')
        .select('ai_plan_data, plan_name, week_number')
        .eq('id', input.plan_id)
        .single();
      if (fetchError) throw fetchError;

      const prevData = (existing?.ai_plan_data as any) || {};
      const weekNumber = input.week_number && Number.isFinite(input.week_number) && input.week_number > 0
        ? input.week_number
        : existing?.week_number;
      // The edit dialog's Plan Name field is always pre-filled with the
      // current name, so whatever it sends is the intended name — fall back
      // to regenerating from the week number only if it's genuinely empty.
      const planName = input.plan_name?.trim() || (weekNumber ? `Diet Chart ${weekNumber}` : existing?.plan_name);

      const aiPlanData = {
        ...prevData,
        planFormat: 'modified',
        planName,
        modifiedTitle: input.title || 'MODIFIED DIET PLAN',
        modifiedMealSlots: input.mealSlots,
        modifiedPoints: input.points,
        modifiedNotes: input.notes ?? prevData.modifiedNotes ?? '',
        startDate: input.start_date,
        editableStartDate: input.start_date,
        editableWeekNumber: weekNumber ? String(weekNumber) : prevData.editableWeekNumber,
        editableDayCount: String(input.day_count),
      };

      const { data: plan, error } = await supabase
        .from('diet_plans')
        .update({
          plan_name: planName,
          week_number: weekNumber,
          ai_plan_data: aiPlanData as any,
          start_date: input.start_date,
          updated_at: new Date().toISOString(),
        })
        .eq('id', input.plan_id)
        .select()
        .single();
      if (error) throw error;

      return plan;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['diet_plans'] });
      queryClient.invalidateQueries({ queryKey: ['clients-with-diet-data'] });
      toast.success('Modified diet plan updated successfully');
    },
    onError: (error: any) => {
      toast.error('Failed to update modified diet plan', { description: error.message });
    },
  });
};

export const useSavedDietPlans = () => {
  return useQuery({
    queryKey: ['diet_plans'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('diet_plans')
        .select(`
          *,
          clients (id, name, email, phone, date_of_birth, gender, height, weight, skin_type, hair_type, goal, diet_preference, health_conditions, notes),
          client_diet_plan_files (id, client_id, diet_plan_id, file_path, file_name, mime_type, file_size, is_published),
          diet_plan_days (
            *,
            breakfast_option:diet_options!diet_plan_days_breakfast_option_id_fkey (id, name, calories),
            lunch_option:diet_options!diet_plan_days_lunch_option_id_fkey (id, name, calories),
            snacks_option:diet_options!diet_plan_days_snacks_option_id_fkey (id, name, calories),
            dinner_option:diet_options!diet_plan_days_dinner_option_id_fkey (id, name, calories)
          )
        `)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return data;
    },
  });
};

// Direct plan_name override — works the same for every plan type (AI-generated,
// manually built, Modified, or Upload PDF) since they all share this one column.
// Once renamed, the in-place edit flows for each format (updateExistingPlan,
// useUpdateModifiedDietPlan, EditUploadedDietPlanDialog) preserve this name
// instead of regenerating "Diet Chart N" on the next save.
export const useRenameDietPlan = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ planId, planName }: { planId: string; planName: string }) => {
      const { error } = await supabase
        .from('diet_plans')
        .update({ plan_name: planName, updated_at: new Date().toISOString() })
        .eq('id', planId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['diet_plans'] });
      queryClient.invalidateQueries({ queryKey: ['clients-with-diet-data'] });
      toast.success('Plan renamed');
    },
    onError: (error: any) => {
      toast.error('Failed to rename plan', { description: error.message });
    },
  });
};

export const useDeleteDietPlan = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (planId: string) => {
      // Delete days first
      const { error: daysError } = await supabase
        .from('diet_plan_days')
        .delete()
        .eq('diet_plan_id', planId);
      if (daysError) throw daysError;

      const { error } = await supabase
        .from('diet_plans')
        .delete()
        .eq('id', planId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['diet_plans'] });
      queryClient.invalidateQueries({ queryKey: ['clients-with-diet-data'] });
      toast.success('Diet plan deleted');
    },
    onError: (error) => {
      toast.error('Failed to delete plan', { description: error.message });
    },
  });
};
