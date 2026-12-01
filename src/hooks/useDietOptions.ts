import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

export interface DietOption {
  id: string;
  meal_type: string;
  name: string;
  calories: number;
  category: string;
  is_vegetarian: boolean;
  description: string | null;
  created_at: string;
}

export const useDietOptions = () => {
  return useQuery({
    queryKey: ['diet_options'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('diet_options')
        .select('*')
        .order('name');
      
      if (error) throw error;
      return data as DietOption[];
    },
  });
};

// Creates a brand-new diet option on the fly — used both when a staffer
// picks a meal-bank recipe that hasn't been added as an option yet, and
// when they type a completely custom meal name that doesn't match any
// existing option. Either way, it becomes a real, reusable diet_options
// row (not a one-off piece of free text), so it's selectable again later.
export const useCreateDietOption = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (option: { meal_type: string; name: string; calories?: number; category?: string; is_vegetarian?: boolean }) => {
      const { data, error } = await supabase
        .from('diet_options')
        .insert(option)
        .select()
        .single();

      if (error) throw error;
      return data as DietOption;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['diet_options'] });
    },
  });
};

export const useDietOptionsByMealType = (mealType: string) => {
  return useQuery({
    queryKey: ['diet_options', mealType],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('diet_options')
        .select('*')
        .eq('meal_type', mealType)
        .order('name');
      
      if (error) throw error;
      return data as DietOption[];
    },
  });
};
