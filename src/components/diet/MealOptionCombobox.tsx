import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Check, ChevronsUpDown, Loader2, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { useCreateDietOption, type DietOption } from '@/hooks/useDietOptions';
import { type MealRecipeSummary } from '@/hooks/useMealRecipes';

interface Props {
  mealType: string;
  placeholder?: string;
  value: string;
  onChange: (optionId: string) => void;
  options: DietOption[];
  recipes: MealRecipeSummary[];
}

const normalize = (s: string) => (s || '').toLowerCase().trim();

export const MealOptionCombobox = ({ mealType, placeholder, value, onChange, options, recipes }: Props) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const createOption = useCreateDietOption();

  const selected = options.find((o) => o.id === value);

  // Recipe-bank meals not already present as a diet option (by name) are
  // offered as a second group of suggestions; picking one turns it into a
  // real diet_options row the first time it's used.
  const existingNames = new Set(options.map((o) => normalize(o.name)));
  const recipeSuggestions = recipes.filter((r) => !existingNames.has(normalize(r.Meal_name)));

  const searchNorm = normalize(search);
  const hasExactMatch =
    options.some((o) => normalize(o.name) === searchNorm) ||
    recipeSuggestions.some((r) => normalize(r.Meal_name) === searchNorm);

  const handleSelectOption = (option: DietOption) => {
    onChange(option.id);
    setOpen(false);
    setSearch('');
  };

  const handleSelectRecipe = async (recipe: MealRecipeSummary) => {
    try {
      const created = await createOption.mutateAsync({
        meal_type: mealType,
        name: recipe.Meal_name,
        calories: recipe.Calories ?? 0,
        category: 'Recipe Bank',
      });
      onChange(created.id);
      setOpen(false);
      setSearch('');
    } catch (e: any) {
      toast.error('Failed to add recipe as an option', { description: e.message });
    }
  };

  const handleCreateCustom = async () => {
    const name = search.trim();
    if (!name) return;
    try {
      const created = await createOption.mutateAsync({
        meal_type: mealType,
        name,
        calories: 0,
        category: 'Custom',
      });
      onChange(created.id);
      setOpen(false);
      setSearch('');
      toast.success(`Added "${name}" as a new option`);
    } catch (e: any) {
      toast.error('Failed to create option', { description: e.message });
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal">
          <span className={cn('truncate', !selected && 'text-muted-foreground')}>
            {selected ? `${selected.name} (${selected.calories} kcal)` : placeholder || 'Select option'}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0 bg-popover z-50">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search or type a new meal..." value={search} onValueChange={setSearch} />
          <CommandList>
            {(() => {
              const filteredOptions = options.filter((o) => normalize(o.name).includes(searchNorm));
              const filteredRecipes = recipeSuggestions.filter((r) => normalize(r.Meal_name).includes(searchNorm));

              if (filteredOptions.length === 0 && filteredRecipes.length === 0 && !search.trim()) {
                return <CommandEmpty>No options yet — type to create one.</CommandEmpty>;
              }

              return (
                <>
                  {filteredOptions.length > 0 && (
                    <CommandGroup heading="Diet Options">
                      {filteredOptions.map((option) => (
                        <CommandItem key={option.id} value={option.id} onSelect={() => handleSelectOption(option)}>
                          <Check className={cn('mr-2 h-4 w-4', value === option.id ? 'opacity-100' : 'opacity-0')} />
                          {option.name} ({option.calories} kcal) {!option.is_vegetarian && '🍗'}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}
                  {filteredRecipes.length > 0 && (
                    <CommandGroup heading="Recipe Bank">
                      {filteredRecipes.map((recipe) => (
                        <CommandItem key={`recipe-${recipe.id}`} value={`recipe-${recipe.id}`} onSelect={() => handleSelectRecipe(recipe)}>
                          {createOption.isPending ? (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          ) : (
                            <Check className="mr-2 h-4 w-4 opacity-0" />
                          )}
                          {recipe.Meal_name}
                          {recipe.Calories ? ` (${recipe.Calories} kcal)` : ''}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}
                  {search.trim() && !hasExactMatch && (
                    <CommandGroup heading="Create New">
                      <CommandItem value={`create-${search}`} onSelect={handleCreateCustom}>
                        {createOption.isPending ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <Plus className="mr-2 h-4 w-4" />
                        )}
                        Create "{search.trim()}"
                      </CommandItem>
                    </CommandGroup>
                  )}
                </>
              );
            })()}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};
