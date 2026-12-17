import type { DietChartTemplate, TemplateMeal } from '@/hooks/useDietChartTemplates';

// Converts a saved template into the same plain DietPlan shape
// AIDietPlanGenerator's tabular editor works with (dayGroups of MealItem),
// so a template can be loaded straight into that editor via its
// editModeData prop. Shared between UseTemplateDialog and (previously)
// AIDietPlanGenerator itself — kept here, not in that component, since it
// has no dependency on any of that component's internal state.
export const convertTemplateToDietPlan = (template: DietChartTemplate) => {
  const dayGroups = template.template_data.map((templateDay) => {
    const meals = templateDay.meals.map((templateMeal: TemplateMeal) => ({
      // Templates saved before `period` existed have only `time` — fall
      // back to showing that once (period = time, time cleared) rather
      // than duplicating it into both fields, which rendered as
      // "06:00 AM - 06:00 AM" wherever period/time get concatenated.
      period: templateMeal.period || templateMeal.time || '',
      time: templateMeal.period ? (templateMeal.time || '') : '',
      foodPlan: templateMeal.meal || '',
      alternative: templateMeal.alternatives || '',
      notes: templateMeal.notes || '',
      isManuallyAdded: false,
    }));

    return {
      label: templateDay.day,
      dates: '', // Will be populated when dates are selected
      meals,
    };
  });

  return {
    planName: template.name,
    // Deliberately not template.description here — that field holds the
    // template's own metadata (e.g. "Imported from ... (tab: ...)"),
    // which isn't something a client should see on their diet plan.
    introMessage: '',
    affirmations: [] as string[],
    dayGroups,
    servingSize: '',
    oilGuidelines: {
      cooking: { groupA: [] as string[], groupB: [] as string[] },
      raw: [] as string[],
      deepFrying: [] as string[],
      note: '',
    },
    importantNotes: [] as string[],
    disclaimer: '',
    skinCareTips: '',
    hairCareTips: '',
    // Text-based (Word-imported) templates have no day/meal grid — their
    // content lives in template.instructions instead, so surface it here
    // rather than silently dropping it when the template is applied.
    healthNotes: template.instructions || '',
    supplements: '',
    weeklyGroceryList: [] as any[],
  };
};
