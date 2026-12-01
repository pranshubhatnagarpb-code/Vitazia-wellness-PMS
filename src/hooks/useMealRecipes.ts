import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

export interface MealRecipeSummary {
  id: string;
  Meal_name: string;
  Calories: number | null;
}

// Lightweight read of the meal recipe bank (name + calories only) — used to
// surface recipe-bank meals as selectable options wherever a diet plan is
// built manually, alongside the dedicated diet_options list.
export const useMealRecipeSummaries = () => {
  return useQuery({
    queryKey: ['meal_recipes', 'summary'],
    queryFn: async () => {
      const allData: MealRecipeSummary[] = [];
      const batchSize = 1000;
      let from = 0;
      while (true) {
        const { data, error } = await supabase
          .from('meal_recipes')
          .select('id, Meal_name, Calories')
          .order('Meal_name', { ascending: true })
          .range(from, from + batchSize - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        allData.push(...(data as MealRecipeSummary[]));
        if (data.length < batchSize) break;
        from += batchSize;
      }
      return allData;
    },
  });
};
