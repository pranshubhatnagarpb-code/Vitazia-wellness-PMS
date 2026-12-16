import { useState, useEffect } from 'react';
import React from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Sparkles, Download, Loader2, Pencil, Check, X, CheckCircle2, Plus, Trash2, Save, CalendarIcon, BookTemplate, RefreshCw, Copy, Calendar as CalendarDays, Hash, Clock, ChevronsUpDown, Undo2, Search } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { fetchAffiliateProductsForPlan, buildMealTimeGridHtml, parseModifiedDietPlanText } from '@/lib/dietPlanPdf';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { Client } from '@/hooks/useClients';
import { cn } from '@/lib/utils';
import { useDietChartTemplates, useCreateTemplate, type DietChartTemplate, type TemplateDay, type TemplateMeal } from '@/hooks/useDietChartTemplates';
import { format, addDays, startOfWeek } from 'date-fns';
import { EditModifiedDietPlanDialog, type ModifiedEditPlanData } from './EditModifiedDietPlanDialog';

// Formats a meal column's period + time for display, without repeating the
// same value twice — a meal missing a real `period` (e.g. a plan built from
// a template saved before templates captured period separately from time)
// ends up with period and time holding an identical string; showing both
// would render as "06:00 AM - 06:00 AM" instead of just "06:00 AM".
const formatMealPeriodTime = (period: string, time: string): string => {
  if (!time || time === period) return period || time;
  if (!period) return time;
  return `${period} - ${time}`;
};

interface MealItem {
  period: string;
  time: string;
  foodPlan: string;
  alternative: string;
  notes: string;
  isManuallyAdded?: boolean; // Track if this row was manually added
}

interface DayGroup {
  label: string;
  dates?: string;
  editable?: boolean;
  meals: MealItem[];
}

interface OilGuidelines {
  cooking: { groupA: string[]; groupB: string[] };
  raw: string[];
  deepFrying: string[];
  note: string;
}

interface GroceryCategory {
  category: string;
  items: string[];
}

interface MealTimeRow {
  period: string;
  time: string;
  mealKey: string; // Unique key for this meal time across all days
  dayMeals: {
    [dayIndex: number]: MealItem;
  };
}

interface DietPlan {
  id?: string;
  planName: string;
  introMessage: string;
  affirmations: string[];
  dayGroups: DayGroup[];
  servingSize: string;
  oilGuidelines: OilGuidelines;
  importantNotes: string[];
  disclaimer: string;
  skinCareTips: string;
  hairCareTips: string;
  healthNotes: string;
  supplements: string;
  weeklyGroceryList: GroceryCategory[];
  startDate?: string;
  editableStartDate?: string;
  editableWeekNumber?: string;
  editableDayCount?: string;
}

interface Props {
  clients: Client[];
  editModeData?: { id: string; data: DietPlan & { clientId?: string }; source: 'draft' | 'reuse' | 'template' | 'edit'; clientId?: string } | null;
  onClose?: () => void;
}

export const AIDietPlanGenerator = ({ clients, editModeData, onClose }: Props) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [generatedPlan, setGeneratedPlan] = useState<DietPlan | null>(null);
  // Undo history for edits made to generatedPlan (cell edits, add/remove
  // meal or day, syncing, field edits, etc.) — tracked generically via the
  // effect below so every one of the many setGeneratedPlan call sites gets
  // undo support without each needing to manage history itself.
  const [planHistory, setPlanHistory] = useState<DietPlan[]>([]);
  const [hasGeneratedPlan, setHasGeneratedPlan] = useState(false);
  const [isRestoring, setIsRestoring] = useState(true); // Add loading state for restoration
  const [selectedClientId, setSelectedClientId] = useState('');
  const [clientPopoverOpen, setClientPopoverOpen] = useState(false);
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [customPrompt, setCustomPrompt] = useState('');
  const [numberOfDays, setNumberOfDays] = useState('7');
  // 'none' = every day gets unique meals; 'pairs' = Mon-Thu, Tue-Fri, Wed-Sat
  // share meals; 'alternate' = Mon/Wed/Fri share one plan and Tue/Thu/Sat
  // share another (Sunday always stands alone in every mode).
  const [dayGroupMode, setDayGroupMode] = useState<'none' | 'pairs' | 'alternate'>('pairs');
  
  // Debug wrapper for setNumberOfDays to track all calls
  const debugSetNumberOfDays = (value: string) => {
    console.log('🔍 DEBUG: setNumberOfDays called with:', value, 'at:', new Date().toISOString());
    console.trace('🔍 DEBUG: Call stack for setNumberOfDays');
    setNumberOfDays(value);
  };
  const [nextDietChartNumber, setNextDietChartNumber] = useState(1);
  const [editingCell, setEditingCell] = useState<{ mealTimeIdx: number; dayIdx: number; field: 'foodPlan' | 'notes' | 'alternative' } | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editingField, setEditingField] = useState<string | null>(null);
  const [editFieldValue, setEditFieldValue] = useState('');
  const [editingGroceryCategory, setEditingGroceryCategory] = useState<{ catIdx: number; field: 'category' | 'items' } | null>(null);
  const [groceryEditValue, setGroceryEditValue] = useState('');
  const [showClearConfirmation, setShowClearConfirmation] = useState(false);
  const [editingImportantNotes, setEditingImportantNotes] = useState(false);
  const [importantNotesValue, setImportantNotesValue] = useState('');
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [showDraftOptions, setShowDraftOptions] = useState(false);
  const [editSource, setEditSource] = useState<'draft' | 'reuse' | 'template' | 'new' | 'edit' | null>(null);
  const [originalPlanData, setOriginalPlanData] = useState<DietPlan | null>(null);
  const [startDate, setStartDate] = useState<Date | undefined>(new Date());
  const [showStartCalendar, setShowStartCalendar] = useState(false);

  // Extract the lowest date from the diet plan data
  const getLowestDateFromPlan = (plan: DietPlan | null): string | null => {
    console.log('=== GET LOWEST DATE DEBUG ===');
    console.log('Plan data:', plan);
    
    if (!plan || !plan.dayGroups) {
      console.log('No plan or dayGroups found');
      return null;
    }
    
    console.log('DayGroups:', plan.dayGroups);
    
    const allDates: string[] = [];
    
    plan.dayGroups.forEach(group => {
      if (group.dates) {
        if (Array.isArray(group.dates)) {
          allDates.push(...group.dates);
        } else if (typeof group.dates === 'string') {
          // Handle different separators: comma and & (but preserve spaces within dates)
          const dates = group.dates.split(/,|\s*&\s*/).map(d => d.trim()).filter(d => d);
          allDates.push(...dates);
        }
      }
    });
    
    if (allDates.length === 0) return null;
    
    console.log('All extracted dates:', allDates);
    
    // Parse dates and find the earliest one
    const currentYear = new Date().getFullYear();
    const parsedDates = allDates
      .map(dateStr => {
        // Try to parse various date formats
        // Handle "Apr 17", "17 Apr", "17/04", "04-17", etc.
        let date = new Date(dateStr);
        
        // If parsing fails or year is wrong, try some common formats
        if (isNaN(date.getTime()) || date.getFullYear() < 2020) {
          // Try "Apr 17" format
          const monthDayMatch = dateStr.match(/^(\w+)\s+(\d+)$/i);
          if (monthDayMatch) {
            const month = new Date(Date.parse(monthDayMatch[1] + " 1, 2000")).getMonth();
            const day = parseInt(monthDayMatch[2]);
            date = new Date(currentYear, month, day);
          } else {
            // Try just day number (like "17")
            const dayMatch = dateStr.match(/^(\d+)$/);
            if (dayMatch) {
              const day = parseInt(dayMatch[1]);
              // Use current month and year
              date = new Date(currentYear, new Date().getMonth(), day);
            }
          }
        }
        
        return isNaN(date.getTime()) ? null : date;
      })
      .filter(date => date !== null) as Date[];
    
    if (parsedDates.length === 0) return null;
    
    console.log('Parsed dates:', parsedDates);
    
    // Find the earliest date
    const earliestDate = new Date(Math.min(...parsedDates.map(d => d.getTime())));
    
    // Return in YYYY-MM-DD format
    const result = earliestDate.getFullYear() + '-' + 
      String(earliestDate.getMonth() + 1).padStart(2, '0') + '-' + 
      String(earliestDate.getDate()).padStart(2, '0');
    
    console.log('Lowest date detected:', result);
    return result;
  };

  // Count total number of selected dates from all day groups
  const getTotalSelectedDates = (plan: DietPlan | null): number => {
    if (!plan || !plan.dayGroups) return 0;
    
    let totalDates = 0;
    
    plan.dayGroups.forEach(group => {
      if (group.dates) {
        // Handle different separators: comma and & (but preserve spaces within dates)
        // Example: "May 3 & May 6" becomes ["May 3", "May 6"] = 2 dates
        // Example: "May 4" becomes ["May 4"] = 1 date
        // Example: "May 5" becomes ["May 5"] = 1 date
        // Total: 2 + 1 + 1 = 4 dates
        const dates = group.dates.split(/,|\s*&\s*/).map(d => d.trim()).filter(d => d);
        totalDates += dates.length;
        console.log(`Group "${group.label}" has dates: "${group.dates}" -> split into:`, dates, `(${dates.length} dates)`);
      }
    });
    
    console.log('=== getTotalSelectedDates FINAL RESULT:', totalDates, '===');
    return totalDates;
  };

  // Dynamically update editable start date and duration fields based on diet chart dates
  const updateEditableFieldsFromDietChart = (plan: DietPlan | null) => {
    if (!plan) return;
    
    console.log('=== UPDATING EDITABLE FIELDS FROM DIET CHART ===');
    
    // Get the lowest date for start date
    const lowestDate = getLowestDateFromPlan(plan);
    if (lowestDate && !userManuallySetStartDate) {
      // Only update if user hasn't manually set the start date
      setEditableStartDate(lowestDate);
      console.log('Updated editableStartDate to:', lowestDate);
    }
    
    // Get total number of selected dates for duration
    const totalDates = getTotalSelectedDates(plan);
    if (totalDates > 0 && !userManuallySetDayCount) {
      // Only update if user hasn't manually set the day count
      console.log('updateEditableFieldsFromDietChart: Setting editableDayCount to:', totalDates);
      debugSetEditableDayCount(totalDates.toString());
      console.log('Updated editableDayCount to:', totalDates);
    }
    
    // Clear fields if no dates are selected and user hasn't manually set them
    if (totalDates === 0 && !userManuallySetStartDate) {
      setEditableStartDate('');
      console.log('Cleared editableStartDate - no dates in diet chart');
    }
    
    if (totalDates === 0 && !userManuallySetDayCount) {
      debugSetEditableDayCount('');
      console.log('Cleared editableDayCount - no dates in diet chart');
    }
  };
  const [showReuseOptions, setShowReuseOptions] = useState(false);
  const [reuseSourceClientId, setReuseSourceClientId] = useState('');
  const [availablePlans, setAvailablePlans] = useState<any[]>([]);
  const [selectedReusePlan, setSelectedReusePlan] = useState<any>(null);
  const [loadingPlans, setLoadingPlans] = useState(false);
  // Modified-format plans have no dayGroups, so reusing one can't go through
  // this component's tabular editing flow below — it's routed into the same
  // EditModifiedDietPlanDialog used for Edit & Reuse from Saved Diet Plans,
  // targeted at the currently selected client instead of the source plan's.
  const [reuseModifiedPlanData, setReuseModifiedPlanData] = useState<ModifiedEditPlanData | null>(null);
  const [supplements, setSupplements] = useState('');
  const [showTemplateOptions, setShowTemplateOptions] = useState(false);
  const [templateSearch, setTemplateSearch] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState<DietChartTemplate | null>(null);
  const [customTitle, setCustomTitle] = useState(''); // Add custom title state
  const [editableStartDate, setEditableStartDate] = useState<string>('');
  const [editableWeekNumber, setEditableWeekNumber] = useState<string>('');
  const [editableDayCount, setEditableDayCount] = useState<string>('');
  
  // Debug wrapper for setEditableDayCount to track all calls
  const debugSetEditableDayCount = (value: string) => {
    console.log('🔍 DEBUG: setEditableDayCount called with:', value, 'at:', new Date().toISOString());
    console.trace('🔍 DEBUG: Call stack for setEditableDayCount');
    setEditableDayCount(value);
  };
  const [hasInitializedEditableStates, setHasInitializedEditableStates] = useState(false);
  const [userManuallySetStartDate, setUserManuallySetStartDate] = useState(false);
  const [userManuallySetDayCount, setUserManuallySetDayCount] = useState(false);
  const { data: allTemplates = [], isLoading: loadingTemplates } = useDietChartTemplates();
  // This editor only ever builds a day/meal grid (dayGroups always assumed
  // non-empty below), so a "Modified" template (template_data: []) can't be
  // loaded into it directly — useTemplate() below routes those into the same
  // EditModifiedDietPlanDialog used for Edit & Reuse instead of crashing.
  const templates = allTemplates;
  const [showDaySyncDialog, setShowDaySyncDialog] = useState(false);
  const [sourceDayIndex, setSourceDayIndex] = useState<number | null>(null);
  const [targetDayIndex, setTargetDayIndex] = useState<string>('all');
  // 'whole' copies every meal (original behavior); 'specific' copies only
  // the meal row indices in syncMealIndices from the source day.
  const [syncMode, setSyncMode] = useState<'whole' | 'specific'>('whole');
  const [syncMealIndices, setSyncMealIndices] = useState<Set<number>>(new Set());
  const [showTemplateDialog, setShowTemplateDialog] = useState(false);
  const [editingMealTime, setEditingMealTime] = useState<number | null>(null);
  const [mealTimeEditValue, setMealTimeEditValue] = useState('');
  const [mealPeriodEditValue, setMealPeriodEditValue] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [templateCategory, setTemplateCategory] = useState('General Wellness');
  const [templateDescription, setTemplateDescription] = useState('');
  const createTemplate = useCreateTemplate();

  // Session storage key for diet plan
  const DIET_PLAN_STORAGE_KEY = 'ai_diet_plan_generator_plan';
  const DIET_PLAN_CLIENT_KEY = 'ai_diet_plan_generator_client';

  // Utility function to calculate age from date of birth
  const calculateAge = (dateOfBirth: string) => {
    const birthDate = new Date(dateOfBirth);
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return age;
  };

  // Generate day labels based on selected start date and number of days
  const generateDayLabels = () => {
    if (!startDate) {
      // Fallback to default Monday-Sunday if no date selected
      console.log('No start date selected, using default Monday-Sunday');
      return ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    }
    
    const labels = [];
    const currentDate = new Date(startDate);
    const days = parseInt(numberOfDays);
    
    console.log('Generating day labels from:', { startDate, numberOfDays: days });
    
    for (let i = 0; i < days; i++) {
      const dayName = format(currentDate, 'EEEE');
      const dateStr = format(currentDate, 'MMM dd');
      const label = `${dayName} (${dateStr})`;
      labels.push(label);
      console.log(`Day ${i + 1}: ${label}`);
      currentDate.setDate(currentDate.getDate() + 1);
    }
    
    console.log('Final day labels:', labels);
    return labels;
  };

  // The week number actually used for naming/saving: whatever the staff
  // typed into the "Week Number" field, falling back to the auto-calculated
  // next number only when that field is empty/invalid. Previously the save
  // calls and getDietChartLabel() used nextDietChartNumber directly and
  // ignored editableWeekNumber entirely, so editing the week number before
  // saving had no effect on the saved plan name/number.
  const getEffectiveWeekNumber = () => {
    const parsed = parseInt(editableWeekNumber, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : nextDietChartNumber;
  };

  // Generate diet chart label - simplified format
  const getDietChartLabel = () => {
    return `Diet Chart ${getEffectiveWeekNumber()}`;
  };

  // Generate full plan name with custom title if provided
  const getFullPlanName = () => {
    const baseName = getDietChartLabel();
    if (customTitle.trim()) {
      return `${baseName} - ${customTitle.trim()}`;
    }
    return baseName;
  };

  // Undo support: every mutator below calls pushHistory() with the plan as
  // it was *before* that specific edit, right before computing/saving the
  // new version — called directly from event handlers (not from a render,
  // reducer, or effect), so it only ever runs exactly once per real user
  // action.
  const pushHistory = () => {
    if (generatedPlan) {
      setPlanHistory((h) => [...h.slice(-19), generatedPlan]);
    }
  };

  const handleUndo = () => {
    if (planHistory.length === 0) return;
    const previous = planHistory[planHistory.length - 1];
    setPlanHistory((h) => h.slice(0, -1));
    setGeneratedPlan(previous);
    toast.success('Undid last change');
  };

  // Restore plan from session storage on mount
  useEffect(() => {
    const savedPlan = sessionStorage.getItem(DIET_PLAN_STORAGE_KEY);
    const savedClientId = sessionStorage.getItem(DIET_PLAN_CLIENT_KEY);
    
    if (savedPlan) {
      try {
        const plan = JSON.parse(savedPlan);
        console.log('Restoring plan from session storage:', plan);
        setGeneratedPlan(plan);
        setHasGeneratedPlan(true);
      } catch (error) {
        console.error('Error parsing saved plan:', error);
        sessionStorage.removeItem(DIET_PLAN_STORAGE_KEY);
      }
    }
    
    // Restore client selection
    if (savedClientId && clients.length > 0) {
      const client = clients.find(c => c.id === savedClientId);
      if (client) {
        console.log('Restoring client from session storage:', client);
        setSelectedClientId(savedClientId);
        setSelectedClient(client);
      }
    }
    
    // Restoration complete
    setIsRestoring(false);
  }, [clients]); // Add clients dependency so it re-runs when clients are loaded

  // Save to session storage when plan changes
  useEffect(() => {
    if (generatedPlan) {
      console.log('Saving plan to session storage:', generatedPlan);
      sessionStorage.setItem(DIET_PLAN_STORAGE_KEY, JSON.stringify(generatedPlan));
    } else if (!generatedPlan && hasGeneratedPlan) {
      // Plan was cleared, remove from storage
      console.log('Removing plan and client from session storage');
      sessionStorage.removeItem(DIET_PLAN_STORAGE_KEY);
      sessionStorage.removeItem(DIET_PLAN_CLIENT_KEY);
    }
  }, [generatedPlan, hasGeneratedPlan]);

  // Save client to session storage when client changes
  useEffect(() => {
    if (selectedClientId) {
      console.log('Saving client to session storage:', selectedClientId);
      sessionStorage.setItem(DIET_PLAN_CLIENT_KEY, selectedClientId);
    } else {
      console.log('Removing client from session storage');
      sessionStorage.removeItem(DIET_PLAN_CLIENT_KEY);
    }
  }, [selectedClientId]);

  // Auto-populate supplements when client is selected
  useEffect(() => {
    if (selectedClient && selectedClient.supplements) {
      setSupplements(selectedClient.supplements);
    } else if (selectedClient && !selectedClient.supplements) {
      setSupplements('');
    }
  }, [selectedClient]);

  // Handle edit mode initialization
  useEffect(() => {
    if (editModeData) {
      console.log('🔍 DEBUG: Initializing edit mode:', editModeData);
      setEditingPlanId(editModeData.id);
      setGeneratedPlan({ ...editModeData.data });
      setPlanHistory([]);
      setOriginalPlanData(editModeData.data);
      setHasGeneratedPlan(true);
      setIsEditMode(true);
      setEditSource(editModeData.source);
      setIsOpen(true);
      
      // Set the client using the clientId from editModeData
      const clientId = editModeData.clientId || editModeData.data.clientId;
      if (clientId) {
        const client = clients.find(c => c.id === clientId);
        if (client) {
          setSelectedClientId(clientId);
          setSelectedClient(client);
          console.log('Set client for edit mode:', client.name);
        } else {
          console.warn('Client not found for ID:', clientId);
          // Fallback to first client
          if (clients.length > 0) {
            setSelectedClientId(clients[0].id);
            setSelectedClient(clients[0]);
          }
        }
      } else {
        console.warn('No client ID found in editModeData');
        // Fallback to first client
        if (clients.length > 0) {
          setSelectedClientId(clients[0].id);
          setSelectedClient(clients[0]);
        }
      }
      
      // Load editable values from the plan data
      const planData = editModeData.data;
      console.log('🔍 DEBUG: Loading editable values from editModeData:', {
        editableStartDate: planData.editableStartDate,
        editableWeekNumber: planData.editableWeekNumber,
        editableDayCount: planData.editableDayCount
      });
      
      if (planData.editableStartDate) {
        setEditableStartDate(planData.editableStartDate);
      }
      if (planData.editableWeekNumber) {
        console.log('🔍 DEBUG: Setting editableWeekNumber from editModeData:', planData.editableWeekNumber);
        setEditableWeekNumber(planData.editableWeekNumber);
      }
      if (planData.editableDayCount) {
        debugSetEditableDayCount(planData.editableDayCount);
      }
    }
  }, [editModeData, clients]);

  // Update day labels when start date or number of days changes
  useEffect(() => {
    // This effect will trigger regeneration of day labels when needed
    if (startDate && numberOfDays) {
      console.log('Day labels will be generated based on:', { startDate, numberOfDays });
    }
  }, [numberOfDays, startDate]);

  // Update generatedPlan.startDate when startDate state changes
  useEffect(() => {
    if (generatedPlan && startDate) {
      const startDateString = startDate.getFullYear() + '-' + 
        String(startDate.getMonth() + 1).padStart(2, '0') + '-' + 
        String(startDate.getDate()).padStart(2, '0');
      setGeneratedPlan(prev => prev ? { ...prev, startDate: startDateString } : null);
    }
  }, [startDate]);

  // Calculate week number based on client's diet chart count (same as SavedDietPlans)
  const getWeekNumber = (clientId: string, planId: string) => {
    // For now, we'll use a simple approach since we don't have all plans here
    // This will be overridden by actual data when editing existing plans
    return nextDietChartNumber;
  };

  // Reset editable states
  const resetEditableStates = () => {
    setEditableStartDate('');
    setEditableWeekNumber('');
    debugSetEditableDayCount('');
    setHasInitializedEditableStates(false);
    setUserManuallySetStartDate(false);
    setUserManuallySetDayCount(false);
  };

  // Initialize editable states with calculated values
  useEffect(() => {
    console.log('🔍 DEBUG: Initialization useEffect running:', {
      hasGeneratedPlan: !!generatedPlan,
      hasSelectedClient: !!selectedClient,
      hasInitializedEditableStates,
      isEditMode,
      currentEditableWeekNumber: editableWeekNumber
    });
    
    if (generatedPlan && selectedClient && !hasInitializedEditableStates) {
      // In edit mode, values should already be loaded from editModeData
      if (isEditMode) {
        console.log('🔍 DEBUG: Skipping initialization in edit mode - values should be loaded from editModeData');
        setHasInitializedEditableStates(true);
        return;
      }
      
      // Calculate start date using the same logic as the app
      const lowestDate = getLowestDateFromPlan(generatedPlan);
      const calculatedStartDate = lowestDate || generatedPlan.startDate || '';

      // Calculate week number
      const calculatedWeekNumber = getWeekNumber(selectedClient.id, generatedPlan.id || '');

      // Calculate day count using the same logic as dynamic updates
      const calculatedDayCount = getTotalSelectedDates(generatedPlan);
      console.log('Initial calculatedDayCount from getTotalSelectedDates:', calculatedDayCount);

      // Set editable states only if they haven't been already set (preserve manual edits)
      // Use more precise checks to distinguish between empty string and unset values
      if (editableStartDate === '') {
        setEditableStartDate(calculatedStartDate);
      }
      if (editableWeekNumber === '') {
        console.log('🔍 DEBUG: Setting editableWeekNumber to calculated value:', calculatedWeekNumber);
        setEditableWeekNumber(calculatedWeekNumber.toString());
      } else {
        console.log('🔍 DEBUG: Preserving existing editableWeekNumber:', editableWeekNumber);
      }
      if (editableDayCount === '') {
        debugSetEditableDayCount(calculatedDayCount.toString());
      }
      setHasInitializedEditableStates(true);
    }
  }, [generatedPlan, selectedClient, hasInitializedEditableStates, editableStartDate, editableWeekNumber, editableDayCount, isEditMode]);

  // Monitor generatedPlan changes and update editable fields dynamically
  useEffect(() => {
    console.log('🔍 VALUE TRACKER: numberOfDays =', numberOfDays, 'editableDayCount =', editableDayCount);
    
    if (generatedPlan && hasInitializedEditableStates) {
      // Only update if user hasn't manually entered values
      const lowestDate = getLowestDateFromPlan(generatedPlan);
      const totalDates = getTotalSelectedDates(generatedPlan);
      
      // Update start date if user hasn't manually set it and we have dates in the diet chart
      if (lowestDate && !userManuallySetStartDate) {
        setEditableStartDate(lowestDate);
        console.log('Auto-updated editableStartDate from diet chart:', lowestDate);
      }
      
      // Note: editableDayCount is handled by updateEditableFieldsFromDietChart 
      // which is called from calendar event handlers to avoid double updates
      
      // Clear fields if no dates are selected and user hasn't manually set them
      if (totalDates === 0 && !userManuallySetStartDate) {
        setEditableStartDate('');
        console.log('Cleared editableStartDate - no dates in diet chart');
      }
      
      if (totalDates === 0 && !userManuallySetDayCount) {
        debugSetEditableDayCount('');
        console.log('Cleared editableDayCount - no dates in diet chart');
      }
    }
  }, [generatedPlan, hasInitializedEditableStates]);

  const handleClientSelect = async (clientId: string) => {
    console.log('handleClientSelect called with clientId:', clientId);
    setSelectedClientId(clientId);
    const client = clients.find(c => c.id === clientId) || null;
    console.log('Found client:', client);
    setSelectedClient(client);
    
    // Auto-populate additional instructions with health conditions and notes
    if (client) {
      // Health conditions should always be an array now
      const healthConditions = client.health_conditions || [];
      
      const healthConditionsText = healthConditions.length > 0 
        ? `Health Conditions: ${healthConditions.join(', ')}`
        : '';
      
      const notesText = client.notes ? `Client Notes: ${client.notes}` : '';
      
      const autoGeneratedText = [healthConditionsText, notesText]
        .filter(Boolean)
        .join('\n');
      
      // Always update client-specific information while preserving additional instructions
      if (customPrompt.trim()) {
        // Check if current prompt has existing client info that needs to be replaced
        const lines = customPrompt.split('\n');
        const filteredLines = lines.filter(line => 
          !line.startsWith('Health Conditions:') && 
          !line.startsWith('Client Notes:') &&
          !line.startsWith('Notes:')
        );
        
        // Combine existing instructions with new client info
        const existingInstructions = filteredLines.join('\n').trim();
        const newPrompt = existingInstructions 
          ? `${autoGeneratedText}\n\n${existingInstructions}`
          : autoGeneratedText;
        
        setCustomPrompt(newPrompt);
      } else {
        // If prompt is empty, just set the auto-generated text
        setCustomPrompt(autoGeneratedText);
      }
    } else {
      setCustomPrompt('');
    }
    
    // Fetch the latest diet chart number for this client
    const { data, error } = await supabase
      .from('diet_plans')
      .select('week_number') // We'll repurpose this field for diet chart numbering
      .eq('client_id', clientId)
      .eq('is_ai_generated', true)
      .eq('status', 'approved')
      .order('week_number', { ascending: false })
      .limit(1);
    
    if (!error && data && data.length > 0) {
      setNextDietChartNumber((data[0].week_number || 0) + 1);
    } else {
      setNextDietChartNumber(1);
    }
  };

  const getClientDetails = () => {
    if (!selectedClient) return null;
    if (!selectedClient.is_active) { toast.error("This client's service period has ended", { description: 'Diet chart generation is disabled until their service is renewed.' }); return null; }
    if (!selectedClient.height || !selectedClient.weight) { toast.error('Client must have height and weight set'); return null; }
    if (!selectedClient.gender) { toast.error('Client must have gender set'); return null; }
    if (!selectedClient.goal) { toast.error('Client must have health goal set'); return null; }

    return {
      name: selectedClient.name,
      goal: selectedClient.goal,
      height: selectedClient.height,
      weight: selectedClient.weight,
      age: calculateAge(selectedClient.date_of_birth),
      gender: selectedClient.gender as 'male' | 'female' | 'other',
      skinType: selectedClient.skin_type || 'Not specified',
      hairType: selectedClient.hair_type || 'Not specified',
      healthConditions: selectedClient.health_conditions || [],
      dietPreference: (selectedClient.diet_preference === 'non-vegetarian' ? 'non-vegetarian' :
        selectedClient.diet_preference === 'vegetarian' ? 'vegetarian' : 'both') as 'vegetarian' | 'non-vegetarian' | 'both',
      notes: selectedClient.notes || '',
      supplements: supplements || '',
    };
  };

  const generatePlan = async () => {
    const clientDetails = getClientDetails();
    if (!clientDetails) return;
    
    // Reset reuse state when generating new plan
    setEditSource('new');
    setSelectedReusePlan(null);
    
    // Show confirmation if there's already a generated plan
    if (generatedPlan) {
      setShowClearConfirmation(true);
      return;
    }
    
    setIsGenerating(true);
    try {
      const dayLabels = generateDayLabels();
      console.log('Sending to AI:', { 
        startDate, 
        numberOfDays, 
        dayLabels,
        clientName: clientDetails.name 
      });
      
      // Fix timezone issue: use local date instead of UTC conversion
      const startDateString = startDate.getFullYear() + '-' + 
        String(startDate.getMonth() + 1).padStart(2, '0') + '-' + 
        String(startDate.getDate()).padStart(2, '0');
      console.log('Sending to backend:', { 
        startDate: startDateString,
        startDateObj: startDate,
        numberOfDays: parseInt(numberOfDays)
      });
      
      const { data, error: fnError } = await supabase.functions.invoke('generate-diet-plan', {
        body: {
          clientDetails,
          customPrompt: customPrompt.trim() || undefined,
          numberOfDays: parseInt(numberOfDays),
          startDate: startDateString,
          clientId: selectedClientId,
          dayGroupMode,
        },
      });

      if (fnError) {
        let message = fnError.message;
        if (fnError instanceof FunctionsHttpError) {
          const body = await fnError.context.json().catch(() => null);
          if (body?.error) message = body.error;
        }
        throw new Error(message);
      }
      if (!data?.dietPlan) throw new Error('No plan generated');
      
      console.log('AI Response:', data.dietPlan);
      
      // Add startDate to the plan data
      const planWithStartDate = {
        ...data.dietPlan,
        startDate: startDateString
      };
      
      setGeneratedPlan(planWithStartDate);
      setPlanHistory([]);
      setHasGeneratedPlan(true);
      toast.success('Diet plan generated successfully!');
    } catch (error: any) {
      console.error('Error generating plan:', error);
      toast.error('Failed to generate diet plan', { description: error.message });
    } finally {
      setIsGenerating(false);
    }
  };

  // Convert template data to diet plan format
  const convertTemplateToDietPlan = (template: DietChartTemplate): DietPlan => {
    const dayGroups = template.template_data.map((templateDay, index) => {
      // Convert template meals to diet plan meals
      const meals: MealItem[] = templateDay.meals.map((templateMeal: TemplateMeal) => ({
        // Templates saved before `period` existed have only `time` — fall
        // back to showing that once (period = time, time cleared) rather
        // than duplicating it into both fields, which rendered as
        // "06:00 AM - 06:00 AM" wherever period/time get concatenated.
        period: templateMeal.period || templateMeal.time || '',
        time: templateMeal.period ? (templateMeal.time || '') : '',
        foodPlan: templateMeal.meal || '',
        alternative: templateMeal.alternatives || '',
        notes: templateMeal.notes || '',
        isManuallyAdded: false
      }));

      return {
        label: templateDay.day,
        dates: '', // Will be populated when dates are selected
        meals
      };
    });

    return {
      planName: template.name,
      // Deliberately not template.description here — that field holds the
      // template's own metadata (e.g. "Imported from ... (tab: ...)"),
      // which isn't something a client should see on their diet plan.
      introMessage: '',
      affirmations: [],
      dayGroups,
      servingSize: '',
      oilGuidelines: { 
        cooking: { groupA: [], groupB: [] }, 
        raw: [],
        deepFrying: [],
        note: ''
      },
      importantNotes: [],
      disclaimer: '',
      skinCareTips: '',
      hairCareTips: '',
      // Text-based (Word-imported) templates have no day/meal grid — their
      // content lives in template.instructions instead, so surface it here
      // rather than silently dropping it when the template is applied.
      healthNotes: template.instructions || '',
      supplements: '',
      weeklyGroceryList: []
    };
  };

  // Convert diet plan to template format
  const convertDietPlanToTemplate = (plan: DietPlan): { name: string; category: string; description: string; template_data: TemplateDay[] } => {
    const templateData: TemplateDay[] = plan.dayGroups.map((dayGroup) => ({
      day: dayGroup.label,
      meals: dayGroup.meals.map((meal) => ({
        period: meal.period,
        time: meal.time,
        meal: meal.foodPlan,
        alternatives: meal.alternative,
        notes: meal.notes
      }))
    }));

    return {
      name: templateName || `${plan.planName} Template`,
      category: templateCategory,
      description: templateDescription || plan.introMessage,
      template_data: templateData
    };
  };

  // Save current diet plan as template
  const saveAsTemplate = async () => {
    if (!generatedPlan || !templateName.trim()) {
      toast.error('Please enter a template name');
      return;
    }

    try {
      const templateData = convertDietPlanToTemplate(generatedPlan);
      await createTemplate.mutateAsync(templateData);
      
      toast.success('Template saved successfully!');
      setShowTemplateDialog(false);
      setTemplateName('');
      setTemplateCategory('General Wellness');
      setTemplateDescription('');
    } catch (error) {
      console.error('Error saving template:', error);
      toast.error('Failed to save template');
    }
  };

  // Use template function
  const useTemplate = (template: DietChartTemplate) => {
    if (template.template_data.length === 0) {
      if (!selectedClientId || !selectedClient) {
        toast.error('Select a client to use this template for first.');
        return;
      }
      const parsed = parseModifiedDietPlanText(template.instructions || '');
      setReuseModifiedPlanData({
        id: template.id,
        client_id: selectedClientId,
        clientName: selectedClient.name,
        source: 'reuse',
        title: parsed.title,
        mealSlots: parsed.mealSlots,
        points: parsed.points,
        notes: parsed.notes,
        startDate: new Date().toISOString().slice(0, 10),
        weekNumber: undefined,
      });
      setShowTemplateOptions(false);
      setTemplateSearch('');
      return;
    }

    const dietPlan = convertTemplateToDietPlan(template);
    setGeneratedPlan(dietPlan);
    setPlanHistory([]);
    setHasGeneratedPlan(true);
    setShowTemplateOptions(false);
    setTemplateSearch('');
    toast.success('Template loaded successfully!');
  };

  // Approve and save the plan
  const approvePlan = async () => {
    if (!generatedPlan || !selectedClient) return;

    try {
      setIsApproving(true);

      // Use editable start date if provided, otherwise auto-detect
      const finalStartDate = editableStartDate || getLowestDateFromPlan(generatedPlan) || startDate?.toISOString().split('T')[0] || generatedPlan.startDate;

      const updatedPlanData = {
        ...generatedPlan,
        startDate: finalStartDate,
        editableStartDate: editableStartDate,
        editableWeekNumber: editableWeekNumber,
        editableDayCount: editableDayCount,
      };

      console.log('🔍 DEBUG: Approving plan with editable values:', { 
      finalStartDate, 
      editableWeekNumber, 
      editableDayCount,
      editableWeekNumberType: typeof editableWeekNumber,
      nextDietChartNumber
    });

      const insertData: any = {
        client_id: selectedClientId,
        plan_name: getFullPlanName(),
        instructions: generatedPlan.introMessage,
        status: 'approved',
        is_ai_generated: true,
        week_number: getEffectiveWeekNumber(), // Keep for numbering but not display
        custom_title: customTitle.trim() || null,
        ai_plan_data: updatedPlanData as any,
        start_date: finalStartDate,
      };

      // Note: Reuse source tracking columns removed as they don't exist in database schema

      const { error } = await supabase
        .from('diet_plans')
        .insert(insertData);

      if (error) throw error;

      const successMessage = editSource === 'reuse'
        ? `Plan reused and saved as ${getFullPlanName()}!`
        : `Plan approved & saved as ${getFullPlanName()}!`;

      toast.success(successMessage);
      setNextDietChartNumber(prev => prev + 1);
    } catch (error: any) {
      console.error('Error approving plan:', error);
      toast.error('Failed to approve plan', { description: error.message });
    } finally {
      setIsApproving(false);
    }
  };

  // Editing helpers for tabular layout
  const startEditCell = (mealTimeIdx: number, dayIdx: number, field: 'foodPlan' | 'notes' | 'alternative') => {
    if (!generatedPlan) return;
    const meal = generatedPlan.dayGroups[dayIdx]?.meals[mealTimeIdx];
    if (!meal) return;
    setEditingCell({ mealTimeIdx, dayIdx, field });
    setEditValue(meal[field] || '');
  };

  const saveEditCell = () => {
    if (!generatedPlan || !editingCell) return;
    pushHistory();
    const updated = { ...generatedPlan };

    // Update specific meal in specific day
    updated.dayGroups = updated.dayGroups.map((dayGroup, dayIndex) =>
      dayIndex === editingCell.dayIdx
        ? {
            ...dayGroup,
            meals: dayGroup.meals.map((meal, mealIndex) =>
              mealIndex === editingCell.mealTimeIdx
                ? { ...meal, [editingCell.field]: editValue }
                : meal
            )
          }
        : dayGroup
    );
    
    setGeneratedPlan(updated);
    setEditingCell(null);
  };

  // Grocery list editing helpers
  const startEditGroceryCategory = (catIdx: number, field: 'category' | 'items', value: string) => {
    if (!generatedPlan) return;
    setEditingGroceryCategory({ catIdx, field });
    setGroceryEditValue(value);
  };

  const saveEditGroceryCategory = () => {
    if (!generatedPlan || !editingGroceryCategory) return;
    pushHistory();
    const updated = { ...generatedPlan };
    
    if (editingGroceryCategory.field === 'category') {
      updated.weeklyGroceryList = updated.weeklyGroceryList?.map((cat, ci) =>
        ci === editingGroceryCategory.catIdx ? { ...cat, category: groceryEditValue } : cat
      );
    } else if (editingGroceryCategory.field === 'items') {
      updated.weeklyGroceryList = updated.weeklyGroceryList?.map((cat, ci) =>
        ci === editingGroceryCategory.catIdx ? { ...cat, items: groceryEditValue.split('\n').filter(item => item.trim()) } : cat
      );
    }
    
    setGeneratedPlan(updated);
    setEditingGroceryCategory(null);
    setGroceryEditValue('');
  };

  // Meal row management helpers for tabular layout
  const addMealRow = (position?: number) => {
    if (!generatedPlan) return;
    pushHistory();
    const updated = { ...generatedPlan };
    const newMeal: MealItem = {
      period: 'New Meal',
      time: '12:00 PM',
      foodPlan: 'Click to add food plan',
      alternative: '',
      notes: ''
    };
    
    // Add meal to all day groups
    updated.dayGroups = updated.dayGroups.map((g) => {
      if (position !== undefined) {
        // Insert at specific position
        const newMeals = [...g.meals];
        newMeals.splice(position, 0, newMeal);
        return { ...g, meals: newMeals };
      } else {
        // Add to end
        return { ...g, meals: [...g.meals, newMeal] };
      }
    });
    
    setGeneratedPlan(updated);
  };

  const removeMealRow = (mealIdx: number) => {
    if (!generatedPlan) return;
    pushHistory();
    const updated = { ...generatedPlan };

    // Remove meal from all day groups
    updated.dayGroups = updated.dayGroups.map((g) =>
      ({ ...g, meals: g.meals.filter((_, mi) => mi !== mealIdx) })
    );

    setGeneratedPlan(updated);
  };

  // Add a new day (column) to the plan, e.g. to extend a template beyond its original length
  const addDayGroup = () => {
    if (!generatedPlan) return;
    pushHistory();
    const updated = { ...generatedPlan };
    const sourceMeals = updated.dayGroups[0]?.meals || [];
    const newDay: DayGroup = {
      label: `Day ${updated.dayGroups.length + 1}`,
      dates: '',
      meals: sourceMeals.map((m) => ({
        period: m.period,
        time: m.time,
        foodPlan: '',
        alternative: '',
        notes: '',
        isManuallyAdded: false,
      })),
    };
    updated.dayGroups = [...updated.dayGroups, newDay];
    setGeneratedPlan(updated);

    // Keep the Duration summary in sync unless the user already overrode it
    if (!userManuallySetDayCount) {
      debugSetEditableDayCount(String(updated.dayGroups.length));
    }
    toast.success(`${newDay.label} added`);
  };

  // Remove an entire day (column) from the plan
  const removeDayGroup = (dayIdx: number) => {
    if (!generatedPlan) return;
    if (generatedPlan.dayGroups.length <= 1) {
      toast.error('A diet plan needs at least one day');
      return;
    }
    const removedLabel = generatedPlan.dayGroups[dayIdx]?.label || 'Day';
    pushHistory();
    const updated = { ...generatedPlan };
    updated.dayGroups = updated.dayGroups.filter((_, i) => i !== dayIdx);
    setGeneratedPlan(updated);

    // Keep the Duration summary in sync unless the user already overrode it
    if (!userManuallySetDayCount) {
      debugSetEditableDayCount(String(updated.dayGroups.length));
    }
    toast.success(`${removedLabel} removed`);
  };

  // Sync individual meal content across all day groups
  const syncMealAcrossGroups = (mealIdx: number) => {
    if (!generatedPlan) return;
    pushHistory();
    const updated = { ...generatedPlan };
    const sourceMeal = generatedPlan.dayGroups[0].meals[mealIdx]; // Use first day as source
    
    // Update the same meal position in all other day groups
    updated.dayGroups = updated.dayGroups.map((g, gi) => {
      if (gi !== 0 && mealIdx < g.meals.length) {
        const newMeals = [...g.meals];
        newMeals[mealIdx] = { ...sourceMeal, isManuallyAdded: false }; // Keep as AI-generated
        return { ...g, meals: newMeals };
      }
      return g;
    });
    
    setGeneratedPlan(updated);
    toast.success('Meal synced across all days');
  };

  // Day-wise sync function — mealIndices empty/undefined syncs the whole
  // day (original behavior); otherwise only those specific meal rows are
  // copied from the source day, leaving the target's other meals untouched.
  const syncDayToAnother = (sourceIdx: number, targetIdx: string, mealIndices?: Set<number>) => {
    if (!generatedPlan || sourceIdx === null) return;

    pushHistory();
    const updated = { ...generatedPlan };
    const sourceDay = updated.dayGroups[sourceIdx];
    const syncWholeDay = !mealIndices || mealIndices.size === 0;

    const applyToTarget = (day: typeof sourceDay) => {
      if (syncWholeDay) return { ...day, meals: [...sourceDay.meals] };
      const newMeals = day.meals.map((meal, mi) =>
        mealIndices!.has(mi) && sourceDay.meals[mi] ? { ...sourceDay.meals[mi] } : meal
      );
      return { ...day, meals: newMeals };
    };

    const mealCountLabel = !syncWholeDay ? `${mealIndices!.size} meal${mealIndices!.size === 1 ? '' : 's'}` : null;

    if (targetIdx === 'all') {
      // Sync to all other days
      updated.dayGroups = updated.dayGroups.map((day, idx) => (idx !== sourceIdx ? applyToTarget(day) : day));
      toast.success(
        syncWholeDay
          ? `Day ${sourceDay.label} synced to all other days`
          : `${mealCountLabel} from ${sourceDay.label} synced to all other days`
      );
    } else {
      // Sync to specific day
      const targetIdxNum = parseInt(targetIdx);
      if (targetIdxNum !== sourceIdx && targetIdxNum < updated.dayGroups.length) {
        updated.dayGroups[targetIdxNum] = applyToTarget(updated.dayGroups[targetIdxNum]);
        toast.success(
          syncWholeDay
            ? `Day ${sourceDay.label} synced to ${updated.dayGroups[targetIdxNum].label}`
            : `${mealCountLabel} from ${sourceDay.label} synced to ${updated.dayGroups[targetIdxNum].label}`
        );
      }
    }

    setGeneratedPlan(updated);
    setShowDaySyncDialog(false);
    setSourceDayIndex(null);
    setTargetDayIndex('all');
    setSyncMealIndices(new Set());
  };

  const startEditField = (field: string, value: string) => {
    setEditingField(field);
    setEditFieldValue(value);
  };

  const saveEditField = () => {
    if (!generatedPlan || !editingField) return;
    pushHistory();
    setGeneratedPlan({ ...generatedPlan, [editingField]: editFieldValue });
    setEditingField(null);
  };

  // Important notes editing helpers
  const startEditImportantNotes = () => {
    if (!generatedPlan?.importantNotes) return;
    setEditingImportantNotes(true);
    setImportantNotesValue(generatedPlan.importantNotes.join('\n'));
  };

  const saveImportantNotes = () => {
    if (!generatedPlan) return;
    pushHistory();
    const updated = { ...generatedPlan };
    updated.importantNotes = importantNotesValue.split('\n').filter(note => note.trim());
    setGeneratedPlan(updated);
    setEditingImportantNotes(false);
    setImportantNotesValue('');
  };

  // Fetch available diet plans from other clients for reuse
  const fetchAvailablePlans = async (sourceClientId: string) => {
    if (!sourceClientId) {
      setAvailablePlans([]);
      return;
    }

    setLoadingPlans(true);
    try {
      // 'approved' only covers a plan in the brief window after approval
      // and before publishing — usePublishDietPlan flips status to 'active'
      // on publish, which is the normal end state for any real, finished
      // plan. Filtering on 'approved' alone meant this list came back empty
      // for virtually every client once their plans were actually published.
      // loadPlanForReuse() below only knows how to work with the structured
      // ai_plan_data shape, so exclude raw-file-import/manual-grid plans
      // (is_ai_generated: false, no ai_plan_data) — picking one of those
      // here would crash on planData.planName being undefined.
      const { data, error } = await supabase
        .from('diet_plans')
        .select('*')
        .eq('client_id', sourceClientId)
        .in('status', ['approved', 'active'])
        .not('ai_plan_data', 'is', null)
        .order('created_at', { ascending: false });

      if (error) throw error;
      setAvailablePlans(data || []);
    } catch (error: any) {
      console.error('Error fetching plans:', error);
      toast.error('Failed to fetch diet plans');
      setAvailablePlans([]);
    } finally {
      setLoadingPlans(false);
    }
  };

  // Handle reuse source client change
  const handleReuseSourceClientChange = (clientId: string) => {
    setReuseSourceClientId(clientId);
    setSelectedReusePlan(null);
    fetchAvailablePlans(clientId);
  };

  // Load selected diet plan for reuse
  const loadPlanForReuse = (plan: any) => {
    const planData = plan.ai_plan_data;

    if (planData?.planFormat === 'modified') {
      if (!selectedClientId || !selectedClient) {
        toast.error('Select a client to reuse this plan for first.');
        return;
      }
      setReuseModifiedPlanData({
        id: plan.id,
        client_id: selectedClientId,
        clientName: selectedClient.name,
        source: 'reuse',
        title: planData.modifiedTitle || 'MODIFIED DIET PLAN',
        mealSlots: planData.modifiedMealSlots || [],
        points: planData.modifiedPoints || [],
        notes: planData.modifiedNotes || '',
        startDate: planData.startDate || new Date().toISOString().slice(0, 10),
        weekNumber: undefined,
      });
      setShowReuseOptions(false);
      return;
    }

    setSelectedReusePlan(plan);

    // Update plan name to reflect new client
    const sourcePlanName = planData.planName || plan.plan_name || 'Diet Plan';
    const updatedPlan = {
      ...planData,
      planName: sourcePlanName.replace(/for\s+.+$/, `for ${selectedClient?.name || 'Client'}`),
    };

    setGeneratedPlan(updatedPlan);
    setPlanHistory([]);
    setHasGeneratedPlan(true);
    setShowReuseOptions(false);
    setEditSource('reuse');
    toast.success(`Loaded plan from ${plan.plan_name} for editing`);
  };

  // Save plan as draft
  const saveAsDraft = async () => {
    if (!generatedPlan || !selectedClient) return;
    
    try {
      // Use editable start date if provided, otherwise auto-detect
      const finalStartDate = editableStartDate || getLowestDateFromPlan(generatedPlan) || startDate?.toISOString().split('T')[0] || generatedPlan.startDate;
      
      const updatedPlanData = {
        ...generatedPlan,
        startDate: finalStartDate,
        editableStartDate: editableStartDate,
        editableWeekNumber: editableWeekNumber,
        editableDayCount: editableDayCount,
      };

      console.log('🔍 DEBUG: Saving draft with editable values:', { 
      finalStartDate, 
      editableWeekNumber, 
      editableDayCount,
      editableWeekNumberType: typeof editableWeekNumber,
      nextDietChartNumber
    });

      const { error } = await supabase
        .from('diet_plans')
        .insert({
          client_id: selectedClient.id,
          week_number: getEffectiveWeekNumber(),
          plan_name: `${getFullPlanName()} (Draft)`,
          custom_title: customTitle.trim() || null,
          ai_plan_data: updatedPlanData as any,
          status: 'draft',
          is_ai_generated: true,
          created_at: new Date().toISOString(),
          start_date: finalStartDate,
        });
      
      if (error) {
        console.error('Database insert error:', error);
        throw error;
      }
      
      toast.success('Plan saved as draft!');
      setShowDraftOptions(false);
    } catch (error: any) {
      console.error('Error saving draft:', error);
      toast.error('Failed to save draft');
    }
  };

  // Start editing a saved plan (draft or approved)
  const startEditPlan = (planId: string, planData: DietPlan & { ai_plan_data?: DietPlan }, source: 'draft' | 'reuse') => {
    setEditingPlanId(planId);
    setGeneratedPlan({ ...planData }); // Create a copy to avoid mutating original
    setOriginalPlanData(planData); // Store original for comparison
    setHasGeneratedPlan(true);
    setIsEditMode(true);
    setEditSource(source);
    setIsOpen(true);
    
    // Set startDate from plan data if available
    if (planData.startDate) {
      setStartDate(new Date(planData.startDate));
    } else {
      setStartDate(new Date());
    }
    
    // Load saved editable values if they exist
    // Check both direct properties and AI plan data structure
    const editableValues = planData.ai_plan_data || planData;
    
    console.log('🔍 DEBUG: Loading editable values from:', {
      planDataEditable: {
        editableStartDate: planData.editableStartDate,
        editableWeekNumber: planData.editableWeekNumber,
        editableDayCount: planData.editableDayCount
      },
      aiPlanData: {
        editableStartDate: editableValues.editableStartDate,
        editableWeekNumber: editableValues.editableWeekNumber,
        editableDayCount: editableValues.editableDayCount
      }
    });
    
    if (editableValues.editableStartDate) {
      setEditableStartDate(editableValues.editableStartDate);
    }
    if (editableValues.editableWeekNumber) {
      console.log('🔍 DEBUG: Loading editableWeekNumber:', editableValues.editableWeekNumber);
      setEditableWeekNumber(editableValues.editableWeekNumber);
      console.log('🔍 DEBUG: editableWeekNumber state after loading:', editableValues.editableWeekNumber);
    } else {
      console.log('🔍 DEBUG: No editableWeekNumber found in plan data');
    }
    if (editableValues.editableDayCount) {
      debugSetEditableDayCount(editableValues.editableDayCount);
    }
  };

  // Save draft as approved plan
  const approveDraft = async () => {
    if (!generatedPlan || !editingPlanId || !selectedClient) {
      toast.error('Missing required data for approval');
      return;
    }
    
    try {
      // Use editable start date if provided, otherwise auto-detect
      const finalStartDate = editableStartDate || getLowestDateFromPlan(generatedPlan) || startDate?.toISOString().split('T')[0] || generatedPlan.startDate;
      
      const updatedPlanData = {
        ...generatedPlan,
        startDate: finalStartDate,
        editableStartDate: editableStartDate,
        editableWeekNumber: editableWeekNumber,
        editableDayCount: editableDayCount,
      };

      console.log('Saving with editable values:', { finalStartDate, editableWeekNumber, editableDayCount });

      const { error } = await supabase
        .from('diet_plans')
        .update({
          plan_name: getFullPlanName(),
          custom_title: customTitle.trim() || null,
          ai_plan_data: updatedPlanData as any,
          status: 'approved',
          updated_at: new Date().toISOString(),
          start_date: finalStartDate,
        })
        .eq('id', editingPlanId);
      
      if (error) {
        console.error('Database update error:', error);
        throw error;
      }
      
      toast.success(`Draft approved and saved as ${getFullPlanName()}!`);
      resetEditMode();
    } catch (error: any) {
      console.error('Error approving draft:', error);
      toast.error('Failed to approve draft');
    }
  };

  // Save reused plan as new approved plan
  const saveReusedPlan = async () => {
    if (!generatedPlan || !selectedClient) {
      toast.error('Missing required data for saving');
      return;
    }
    
    try {
      // Use editable start date if provided, otherwise auto-detect
      const finalStartDate = editableStartDate || getLowestDateFromPlan(generatedPlan) || startDate?.toISOString().split('T')[0] || generatedPlan.startDate;
      
      const updatedPlanData = {
        ...generatedPlan,
        startDate: finalStartDate,
        editableStartDate: editableStartDate,
        editableWeekNumber: editableWeekNumber,
        editableDayCount: editableDayCount,
      };

      console.log('Saving reused plan with editable values:', { finalStartDate, editableWeekNumber, editableDayCount });

      const { error } = await supabase
        .from('diet_plans')
        .insert({
          client_id: selectedClient.id,
          week_number: getEffectiveWeekNumber(),
          plan_name: getFullPlanName(),
          custom_title: customTitle.trim() || null,
          ai_plan_data: updatedPlanData as any,
          status: 'approved',
          is_ai_generated: true,
          created_at: new Date().toISOString(),
          start_date: finalStartDate,
        });

      if (error) {
        console.error('Database insert error:', error);
        throw error;
      }

      toast.success(`Reused plan saved as ${getFullPlanName()}!`);
      resetEditMode();
    } catch (error: any) {
      console.error('Error saving reused plan:', error);
      toast.error('Failed to save reused plan');
    }
  };

  // Meal time editing functions
  const startEditMealTime = (mealTimeIdx: number) => {
    const meal = generatedPlan?.dayGroups[0]?.meals[mealTimeIdx];
    if (meal) {
      setMealPeriodEditValue(meal.period || '');
      setMealTimeEditValue(meal.time || '');
      setEditingMealTime(mealTimeIdx);
    }
  };

  const saveMealTime = () => {
    if (!generatedPlan || editingMealTime === null) return;

    pushHistory();
    // Update all day groups with the new period and time
    const updatedPlan = { ...generatedPlan };
    updatedPlan.dayGroups = updatedPlan.dayGroups.map(dayGroup => ({
      ...dayGroup,
      meals: dayGroup.meals.map((meal, idx) =>
        idx === editingMealTime
          ? { ...meal, period: mealPeriodEditValue, time: mealTimeEditValue }
          : meal
      )
    }));

    setGeneratedPlan(updatedPlan);
    setEditingMealTime(null);
    setMealTimeEditValue('');
    setMealPeriodEditValue('');
    toast.success('Meal time updated successfully!');
  };

  const cancelEditMealTime = () => {
    setEditingMealTime(null);
    setMealTimeEditValue('');
    setMealPeriodEditValue('');
  };

  // Reset edit mode
  const resetEditMode = () => {
    setIsEditMode(false);
    setEditingPlanId(null);
    setEditSource(null);
    setOriginalPlanData(null);
    setGeneratedPlan(null);
    setPlanHistory([]);
    setHasGeneratedPlan(false);
    setCustomTitle('');
    setEditingField(null);
    setEditFieldValue('');
    setEditingGroceryCategory(null);
    setGroceryEditValue('');
    setEditingImportantNotes(false);
    setImportantNotesValue('');
    setEditingMealTime(null);
    setMealTimeEditValue('');
    resetEditableStates();
    if (onClose) {
      onClose();
    }
  };

  // Update edited plan (for drafts)
  const updateEditedPlan = async () => {
    if (!generatedPlan || !editingPlanId || !selectedClient) return;
    
    try {
      const { error } = await supabase
        .from('diet_plans')
        .update({
          ai_plan_data: generatedPlan as any,
          updated_at: new Date().toISOString(),
        })
        .eq('id', editingPlanId);
      
      if (error) throw error;
      
      toast.success('Plan updated successfully!');
      resetEditMode();
    } catch (error: any) {
      console.error('Error updating plan:', error);
      toast.error('Failed to update plan');
    }
  };

  // Save changes to an already-approved plan in place — unlike "Edit & Reuse"
  // (saveReusedPlan), this updates the existing row rather than inserting a
  // new one, and unlike updateEditedPlan (drafts) it also keeps plan_name /
  // custom_title / week_number / start_date in sync with whatever was edited.
  const updateExistingPlan = async () => {
    if (!generatedPlan || !editingPlanId || !selectedClient) return;

    try {
      const finalStartDate = editableStartDate || getLowestDateFromPlan(generatedPlan) || startDate?.toISOString().split('T')[0] || generatedPlan.startDate;

      const updatedPlanData = {
        ...generatedPlan,
        startDate: finalStartDate,
        editableStartDate: editableStartDate,
        editableWeekNumber: editableWeekNumber,
        editableDayCount: editableDayCount,
      };

      const { error } = await supabase
        .from('diet_plans')
        .update({
          plan_name: getFullPlanName(),
          week_number: getEffectiveWeekNumber(),
          custom_title: customTitle.trim() || null,
          ai_plan_data: updatedPlanData as any,
          updated_at: new Date().toISOString(),
          start_date: finalStartDate,
        })
        .eq('id', editingPlanId);

      if (error) throw error;

      toast.success('Plan updated successfully!');
      resetEditMode();
    } catch (error: any) {
      console.error('Error updating plan:', error);
      toast.error('Failed to update plan', { description: error.message });
    }
  };

  // Cancel edit mode
  const cancelEdit = () => {
    resetEditMode();
  };

  // Data transformation functions for tabular layout
  const transformToTabularFormat = (): MealTimeRow[] => {
    if (!generatedPlan || generatedPlan.dayGroups.length === 0) return [];
    
    // Get all unique meal times from the first day (as base)
    const firstDayMeals = generatedPlan.dayGroups[0].meals;
    const mealTimeRows: MealTimeRow[] = [];
    
    firstDayMeals.forEach((meal, mealIndex) => {
      const mealKey = `${meal.period}-${meal.time}`;
      const dayMeals: { [dayIndex: number]: MealItem } = {};
      
      // Collect this meal time from all days
      generatedPlan.dayGroups.forEach((dayGroup, dayIndex) => {
        if (dayGroup.meals[mealIndex]) {
          dayMeals[dayIndex] = dayGroup.meals[mealIndex];
        } else {
          // Create empty meal if this day doesn't have this meal time
          dayMeals[dayIndex] = {
            period: meal.period,
            time: meal.time,
            foodPlan: '',
            alternative: '',
            notes: ''
          };
        }
      });
      
      mealTimeRows.push({
        period: meal.period,
        time: meal.time,
        mealKey,
        dayMeals
      });
    });
    
    return mealTimeRows;
  };

  const getMealTimeDisplay = (period: string, time: string): string => {
    return time && time !== period ? `${period} (${time})` : period;
  };

  // Normalize to space-separated lowercase words (strips quotes and other punctuation)
  const normalizeMealName = (s: string): string =>
    (s || '').replace(/['"]/g, '')   // strip literal quote chars stored in DB
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  // Returns set of words for a normalized string, filtering stop-words too short to be meaningful
  const toWordSet = (normalized: string): Set<string> =>
    new Set(normalized.split(' ').filter(w => w.length >= 2));

  const extractMealCandidates = (plan?: typeof generatedPlan): string[] => {
    const activePlan = plan ?? generatedPlan;
    if (!activePlan) return [];
    const raw: string[] = [];
    activePlan.dayGroups.forEach(dg => {
      dg.meals.forEach(m => {
        [m.foodPlan, m.alternative].forEach(text => {
          if (!text) return;
          text.split(/\n|,|;|\/|\+|\bor\b|\band\b|\bwith\b/i).forEach(piece => {
            const cleaned = piece
              .replace(/\(.*?\)/g, '')
              .replace(/\d+\s*(g|ml|gm|kg|tsp|tbsp|cup|cups|pcs|piece|pieces|bowl|glass)\b/gi, '')
              .trim();
            if (cleaned.length >= 3) raw.push(cleaned);
          });
        });
      });
    });
    const seen = new Set<string>();
    const result: string[] = [];
    raw.forEach(r => {
      const n = normalizeMealName(r);
      if (n && !seen.has(n)) { seen.add(n); result.push(n); }
    });
    return result;
  };

  const fetchMatchedRecipes = async (plan?: typeof generatedPlan): Promise<Array<{ Meal_name: string; Ingredients: string; Instructions: string; Remarks: string; Calories: number | null }>> => {
    const candidates = extractMealCandidates(plan);
    if (candidates.length === 0) return [];

    // Paginate because Supabase caps responses at 1000 rows per request
    type RecipeRow = { Meal_name: string; Ingredients: string; Instructions: string; Remarks: string; Calories: number | null };
    const allData: RecipeRow[] = [];
    const batchSize = 1000;
    let from = 0;
    while (true) {
      const { data, error } = await supabase
        .from('meal_recipes')
        .select('Meal_name, Ingredients, Instructions, Remarks, Calories')
        .range(from, from + batchSize - 1);
      if (error || !data || data.length === 0) break;
      allData.push(...(data as RecipeRow[]));
      if (data.length < batchSize) break;
      from += batchSize;
    }
    if (allData.length === 0) return [];

    const seen = new Set<string>();
    const out: RecipeRow[] = [];

    candidates.forEach(candidate => {
      const candidateWords = toWordSet(candidate);
      const match = allData.find(r => {
        const recipeWords = toWordSet(normalizeMealName(r.Meal_name));
        if (recipeWords.size === 0) return false;
        // Match if candidate words contain all recipe words, OR recipe words contain all candidate words
        return [...recipeWords].every(w => candidateWords.has(w)) ||
               [...candidateWords].every(w => recipeWords.has(w));
      });
      if (match && !seen.has(match.Meal_name)) {
        seen.add(match.Meal_name);
        out.push({
          Meal_name: match.Meal_name,
          Ingredients: match.Ingredients || '',
          Instructions: match.Instructions || '',
          Remarks: match.Remarks || '',
          Calories: match.Calories ?? null,
        });
      }
    });
    return out;
  };

  const generatePDF = async () => {
    console.log('generatePDF called', { generatedPlan, selectedClient, editableWeekNumber, editableStartDate, editableDayCount });
    if (!generatedPlan || !selectedClient) {
      toast.error('Missing plan or client data for PDF generation');
      return;
    }
    const clientDetails = getClientDetails();
    if (!clientDetails) {
      toast.error('Unable to get client details for PDF');
      return;
    }
    console.log('Generating PDF with client details:', clientDetails);

    let logoDataUrl = '';
    try {
      const response = await fetch('/vitazia-logo.jpg');
      const blob = await response.blob();
      const reader = new FileReader();
      logoDataUrl = await new Promise((resolve) => {
        reader.onloadend = () => resolve(reader.result as string);
        reader.readAsDataURL(blob);
      });
    } catch (e) {
      console.error('Failed to load logo:', e);
    }

    const escapePlainText = (str: string) => (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    // Format date from yyyy-mm-dd to dd-mm-yyyy
    const formatDate = (dateString: string) => {
      if (!dateString) return 'Not specified';
      try {
        const date = new Date(dateString);
        if (isNaN(date.getTime())) return dateString; // Return as-is if invalid
        
        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const year = date.getFullYear();
        
        return `${day}-${month}-${year}`;
      } catch (error) {
        return dateString; // Return as-is if error
      }
    };

    // Calculate end date by adding days to start date
    const getDateRange = () => {
      const startDateStr = editableStartDate || generatedPlan.startDate || '';
      if (!startDateStr) return 'Not specified';
      
      try {
        const startDate = new Date(startDateStr);
        if (isNaN(startDate.getTime())) return startDateStr;
        
        const daysToAdd = parseInt(editableDayCount || '7');
        const endDate = new Date(startDate);
        endDate.setDate(startDate.getDate() + daysToAdd - 1); // -1 because start date counts as day 1
        
        const formattedStart = formatDate(startDateStr);
        const formattedEnd = formatDate(endDate.toISOString().split('T')[0]);
        
        return `${formattedStart} to ${formattedEnd}`;
      } catch (error) {
        return startDateStr;
      }
    };

    // Apply any pending cell edit so the PDF reflects what the user typed even if they didn't click ✓
    const effectivePlan = editingCell && editValue.trim()
      ? {
          ...generatedPlan,
          dayGroups: generatedPlan.dayGroups.map((dg, dayIdx) =>
            dayIdx === editingCell.dayIdx
              ? {
                  ...dg,
                  meals: dg.meals.map((m, mealIdx) =>
                    mealIdx === editingCell.mealTimeIdx
                      ? { ...m, [editingCell.field]: editValue.trim() }
                      : m
                  ),
                }
              : dg
          ),
        }
      : generatedPlan;

    const dayGroupTables = buildMealTimeGridHtml(effectivePlan.dayGroups);

    const content = `<!DOCTYPE html>
<html>
<head>
  <title>${generatedPlan.planName}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 25px 35px; color: #333; font-size: 11px; line-height: 1.4; }
    .header { text-align: center; margin-bottom: 25px; border-bottom: 2px solid #5a7a32; padding-bottom: 15px; }
    .header-logo { width: 80px; height: auto; margin-bottom: 10px; }
    .header h1 { color: #5a7a32; font-size: 20px; margin-bottom: 5px; }
    .header p { color: #666; font-size: 12px; }
    .client-details { background: #f0f7ff; border: 1px solid #b3d1ff; border-radius: 8px; padding: 15px; margin-bottom: 20px; }
    .client-details h3 { color: #1a5fb4; font-size: 14px; margin-bottom: 10px; }
    .client-details-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; font-size: 10px; }
    .client-details-grid div { margin-bottom: 5px; }
    .client-details-grid span { font-weight: bold; color: #555; }
    .health-conditions { margin-top: 10px; }
    .health-conditions h4 { font-size: 10px; margin-bottom: 5px; color: #555; }
    .condition-badge { display: inline-block; background: #e3f2fd; color: #1976d2; padding: 2px 6px; border-radius: 10px; font-size: 9px; margin-right: 4px; margin-bottom: 4px; }
    .client-notes { margin-top: 10px; }
    .client-notes h4 { font-size: 10px; margin-bottom: 5px; color: #555; }
    .section-title { color: #5a7a32; font-size: 16px; font-weight: bold; margin: 25px 0 15px 0; border-bottom: 1px solid #d4e4bc; padding-bottom: 5px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 10px; }
    th { background: #5a7a32; color: white; padding: 8px; text-align: left; font-weight: bold; }
    td { padding: 8px; border-bottom: 1px solid #ddd; vertical-align: top; }
    tr:nth-child(even) { background: #f9f9f9; }
    .affirmations { background: #fef9e7; padding: 15px; border-radius: 8px; margin-bottom: 20px; border-left: 4px solid #f39c12; }
    .affirmations h3 { color: #f39c12; font-size: 14px; margin-bottom: 10px; }
    .affirmations ul { margin-left: 20px; }
    .affirmations li { margin-bottom: 5px; }
    .serving-size { background: #e8f5e8; padding: 10px; border-radius: 5px; margin-bottom: 15px; font-size: 10px; }
    .oil-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin-bottom: 15px; }
    .oil-card { background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 5px; padding: 10px; }
    .oil-card h4 { font-size: 11px; margin-bottom: 5px; color: #495057; }
    .oil-card ul { list-style: none; padding: 0; margin: 0; }
    .oil-card li { font-size: 9px; margin-bottom: 2px; }
    .oil-note { font-style: italic; font-size: 9px; color: #6c757d; margin-top: 5px; }
    .important-notes { background: #fff3cd; border: 1px solid #ffeaa7; border-radius: 5px; padding: 15px; margin-bottom: 20px; }
    .important-notes h4 { color: #856404; font-size: 12px; margin-bottom: 10px; }
    .important-notes ul { margin-left: 15px; }
    .important-notes li { margin-bottom: 5px; font-size: 10px; }
    .grocery-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 20px; }
    .grocery-card { background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 5px; padding: 10px; }
    .grocery-card h4 { font-size: 11px; margin-bottom: 5px; color: #495057; }
    .grocery-card ul { list-style: none; padding: 0; margin: 0; }
    .grocery-card li { font-size: 9px; margin-bottom: 2px; }
    .tips-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 20px; }
    .tip-card { background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 5px; padding: 10px; }
    .tip-card h4 { font-size: 11px; margin-bottom: 5px; color: #495057; }
    .tip-card p { font-size: 9px; margin: 0; }
    .footer { text-align: center; margin-top: 30px; padding-top: 15px; border-top: 1px solid #ddd; font-size: 9px; color: #999; }
    @media print {
      body { padding: 15px; }
      .header { margin-bottom: 15px; }
      .section-title { margin: 20px 0 10px 0; }
    }
  </style>
</head>
<body>
  <div class="header">
    <img src="${logoDataUrl}" alt="Vitazia Wellness Logo" class="header-logo" />
    <h1>Diet Plan for ${clientDetails.name}</h1>
    <p>Personalized Diet Plan for ${clientDetails.name}</p>
  </div>

  <!-- Client KYC Details -->
  <div class="client-details">
    <h3>📋 Client Details</h3>
    <div class="client-details-grid">
      <div><span>Name:</span> ${clientDetails.name}</div>
      <div><span>Age:</span> ${clientDetails.age} years</div>
      <div><span>Gender:</span> ${clientDetails.gender || 'Not specified'}</div>
      <div><span>Height/Weight:</span> ${clientDetails.height || '--'}cm / ${clientDetails.weight || '--'}kg</div>
      <div><span>Skin Type:</span> ${clientDetails.skinType || 'Not specified'}</div>
      <div><span>Hair Type:</span> ${clientDetails.hairType || 'Not specified'}</div>
      <div><span>Goal:</span> ${clientDetails.goal || 'Not specified'}</div>
      <div><span>Diet Preference:</span> ${clientDetails.dietPreference || 'Not specified'}</div>
      <div><span>Date:</span> ${getDateRange()}</div>
      <div><span>Duration:</span> ${editableDayCount || '7'} days</div>
    </div>
  </div>


  ${generatedPlan.affirmations?.length ? `
  <div class="affirmations">
    <h3>Positive Affirmations for ${clientDetails.name}:</h3>
    <ul>
      ${generatedPlan.affirmations.map(a => `<li>${a}</li>`).join('')}
    </ul>
  </div>` : ''}

  ${dayGroupTables}

  ${generatedPlan.importantNotes?.length ? `
  <div class="important-notes">
    <h4>⚠️ Important Notes:</h4>
    <ul style="padding-left: 15px;">
      ${generatedPlan.importantNotes.map(n => `<li>${n}</li>`).join('')}
    </ul>
  </div>` : ''}

  ${generatedPlan.weeklyGroceryList?.length ? `
  <h3 class="section-title">🛒 Weekly Grocery List</h3>
  <div class="grocery-grid">
    ${generatedPlan.weeklyGroceryList.map(cat => `
      <div class="grocery-card">
        <h4>${cat.category}</h4>
        <ul>${cat.items.map(item => `<li>${item}</li>`).join('')}</ul>
      </div>
    `).join('')}
  </div>` : ''}

  <div class="tips-grid">
    <div class="tip-card">
      <h4>✨ Skin Care Tips</h4>
      <p>${generatedPlan.skinCareTips || ''}</p>
    </div>
    <div class="tip-card">
      <h4>💇 Hair Care Tips</h4>
      <p>${generatedPlan.hairCareTips || ''}</p>
    </div>
    <div class="tip-card">
      <h4>🏥 Health Notes</h4>
      <p>${generatedPlan.healthNotes || ''}</p>
    </div>
    <div class="tip-card">
      <h4>💊 Recommended Supplements</h4>
      <p>${generatedPlan.supplements || 'No supplements specified'}</p>
    </div>
  </div>

  ${(await (async () => {
    const [recipes, affiliates] = await Promise.all([
      fetchMatchedRecipes(effectivePlan),
      fetchAffiliateProductsForPlan(effectivePlan),
    ]);
    const recipesHtml = recipes.length === 0 ? '' : `
  <div class="page-break" style="page-break-before: always;"></div>
  <div style="margin-top: 24px;">
    <h2 style="color: #5a7a32; font-size: 18px; border-bottom: 2px solid #5a7a32; padding-bottom: 6px; margin-bottom: 14px;">Recipes for mentioned meals</h2>
    ${recipes.map(r => `
      <div style="margin-bottom: 16px; page-break-inside: avoid;">
        <h3 style="color: #1a5fb4; font-size: 13px; margin-bottom: 6px;">${escapePlainText(r.Meal_name)}${r.Calories ? ` <span style="color: #5a7a32; font-weight: normal; font-size: 11px;">(${r.Calories} kcal)</span>` : ''}</h3>
        ${r.Ingredients ? `<div style="font-size: 11px; line-height: 1.5; color: #333; margin-bottom: 6px;"><strong>Ingredients:</strong><br/><span style="white-space: pre-wrap;">${escapePlainText(r.Ingredients)}</span></div>` : ''}
        <div style="font-size: 11px; line-height: 1.5; color: #333; margin-bottom: 6px;"><strong>Instructions:</strong><br/><span style="white-space: pre-wrap;">${escapePlainText(r.Instructions)}</span></div>
        ${r.Remarks ? `<div style="font-size: 11px; line-height: 1.5; color: #555;"><strong>Remarks:</strong><br/><span style="white-space: pre-wrap;">${escapePlainText(r.Remarks)}</span></div>` : ''}
      </div>
    `).join('')}
  </div>`;
    const affiliatesHtml = affiliates.length === 0 ? '' : `
  <div style="margin-top: 24px; page-break-inside: avoid;">
    <h2 style="color: #b45309; font-size: 16px; border-bottom: 2px solid #f59e0b; padding-bottom: 6px; margin-bottom: 12px;">🛒 Shop Recommended Products</h2>
    <table style="width:100%;border-collapse:collapse;font-size:11px;">
      <thead><tr>
        <th style="background:#f59e0b;color:white;padding:7px 10px;text-align:left;width:40%;">Product</th>
        <th style="background:#f59e0b;color:white;padding:7px 10px;text-align:left;">Buy Link</th>
      </tr></thead>
      <tbody>
        ${affiliates.map((p, i) => `
          <tr style="background:${i % 2 === 0 ? '#fffbeb' : '#ffffff'};">
            <td style="padding:7px 10px;border-bottom:1px solid #fde68a;font-weight:500;">${p.product_name}</td>
            <td style="padding:7px 10px;border-bottom:1px solid #fde68a;">
              <a href="${p.link}" style="color:#b45309;text-decoration:underline;word-break:break-all;">${p.link}</a>
            </td>
          </tr>`).join('')}
      </tbody>
    </table>
  </div>`;
    return recipesHtml + affiliatesHtml;
  })())}

  <div class="footer">
    © ${new Date().getFullYear()} Vitazia Wellness. This nutrition plan is personalized and should be followed as advised.
  </div>
</body>
</html>`;

    const printWindow = window.open('', '_blank');
    if (printWindow) {
      printWindow.document.write(content);
      printWindow.document.close();
      setTimeout(() => {
        printWindow.print();
      }, 500);
    }
  };

  if (!isOpen) {
    return (
      <Card className="p-6 mb-6 bg-gradient-to-r from-secondary to-accent border-primary/20">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-semibold text-secondary-foreground">AI Diet Plan Generator</h3>
            <p className="text-sm text-muted-foreground">Generate personalized weekly food plans for clients using AI</p>
          </div>
          <Button onClick={() => setIsOpen(true)} className="gradient-primary text-primary-foreground">
            <Sparkles className="h-4 w-4 mr-2" />
            Generate AI Diet Plan
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <>
      {/* Confirmation Dialog */}
      {showClearConfirmation && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 max-w-md mx-4">
            <h3 className="text-lg font-semibold mb-4">Clear Current Diet Plan?</h3>
            <p className="text-sm text-muted-foreground mb-6">
              You have a generated diet plan that will be lost if you generate a new one. Do you want to continue?
            </p>
            <div className="flex gap-3 justify-end">
              <Button 
                variant="outline" 
                onClick={() => setShowClearConfirmation(false)}
              >
                Cancel
              </Button>
              <Button 
                variant="destructive"
                onClick={() => {
                  setShowClearConfirmation(false);
                  setGeneratedPlan(null);
                  setPlanHistory([]);
                  setHasGeneratedPlan(false);
                  sessionStorage.removeItem(DIET_PLAN_STORAGE_KEY);
                  sessionStorage.removeItem(DIET_PLAN_CLIENT_KEY);
                  // Then proceed with generation
                  setTimeout(() => generatePlan(), 100);
                }}
              >
                Clear and Generate New
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Reuse Diet Plan Dialog */}
      {showReuseOptions && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 max-w-2xl mx-4 max-h-[80vh] overflow-y-auto">
            <h3 className="text-lg font-semibold mb-4">Reuse Diet Plan from Another Client</h3>
            
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>Select Source Client *</Label>
                <Select value={reuseSourceClientId} onValueChange={handleReuseSourceClientChange}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a client to copy diet plan from" />
                  </SelectTrigger>
                  <SelectContent className="bg-popover z-50">
                    {clients.length === 0 ? (
                      <div className="px-4 py-3 text-sm text-muted-foreground">No clients available</div>
                    ) : (
                      clients.map((client) => (
                        <SelectItem key={client.id} value={client.id}>{client.name}</SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>

              {loadingPlans && (
                <div className="flex items-center justify-center py-4">
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Loading diet plans...
                </div>
              )}

              {!loadingPlans && availablePlans.length > 0 && (
                <div className="space-y-2">
                  <Label>Available Diet Plans</Label>
                  <div className="border rounded-lg max-h-60 overflow-y-auto">
                    {availablePlans.map((plan) => (
                      <div
                        key={plan.id}
                        className="p-3 border-b hover:bg-muted/50 cursor-pointer last:border-b-0"
                        onClick={() => loadPlanForReuse(plan)}
                      >
                        <div className="flex items-center justify-between">
                          <div>
                            <h4 className="font-medium text-sm">{plan.plan_name}</h4>
                            <p className="text-xs text-muted-foreground">
                              Created: {new Date(plan.created_at).toLocaleDateString()}
                            </p>
                          </div>
                          <Button size="sm" variant="outline">
                            <Plus className="h-3 w-3 mr-1" />
                            Use This Plan
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!loadingPlans && reuseSourceClientId && availablePlans.length === 0 && (
                <div className="text-center py-4 text-muted-foreground">
                  No approved diet plans found for this client
                </div>
              )}
            </div>

            <div className="flex gap-3 justify-end mt-6">
              <Button 
                variant="outline" 
                onClick={() => {
                  setShowReuseOptions(false);
                  setReuseSourceClientId('');
                  setAvailablePlans([]);
                  setSelectedReusePlan(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Template Selection Dialog */}
      {showTemplateOptions && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 max-w-2xl mx-4 max-h-[80vh] overflow-y-auto">
            <h3 className="text-lg font-semibold mb-4">Choose Diet Chart Template</h3>

            <div className="space-y-4">
              {!loadingTemplates && templates.length > 0 && (
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Search templates by name, category, or description..."
                    value={templateSearch}
                    onChange={(e) => setTemplateSearch(e.target.value)}
                    className="pl-9"
                    autoFocus
                  />
                </div>
              )}

              {loadingTemplates && (
                <div className="flex items-center justify-center py-4">
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Loading templates...
                </div>
              )}

              {!loadingTemplates && templates.length === 0 && (
                <div className="text-center py-4 text-muted-foreground">
                  No diet chart templates found. Create templates first to use them here.
                </div>
              )}

              {!loadingTemplates && templates.length > 0 && (() => {
                const filteredTemplates = templates.filter((t) => {
                  if (!templateSearch.trim()) return true;
                  const q = templateSearch.toLowerCase();
                  return t.name.toLowerCase().includes(q)
                    || t.category.toLowerCase().includes(q)
                    || (t.description?.toLowerCase().includes(q) ?? false);
                });
                return (
                <div className="space-y-2">
                  <Label>
                    Available Templates
                    {templateSearch.trim() && ` (${filteredTemplates.length} match${filteredTemplates.length === 1 ? '' : 'es'})`}
                  </Label>
                  <div className="border rounded-lg max-h-60 overflow-y-auto">
                    {filteredTemplates.length === 0 && (
                      <div className="p-3 text-sm text-muted-foreground text-center">
                        No templates match "{templateSearch}"
                      </div>
                    )}
                    {filteredTemplates.map((template) => (
                      <div
                        key={template.id}
                        className="p-3 border-b hover:bg-muted/50 cursor-pointer last:border-b-0"
                        onClick={() => useTemplate(template)}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex-1">
                            <h4 className="font-medium text-sm">{template.name}</h4>
                            <p className="text-xs text-muted-foreground mb-1">
                              Category: {template.category}
                            </p>
                            {template.description && (
                              <p className="text-xs text-muted-foreground line-clamp-2">
                                {template.description}
                              </p>
                            )}
                            <p className="text-xs text-muted-foreground mt-1">
                              {template.template_data.length === 0 ? 'Modified Diet Plan' : `${template.template_data.length} day(s)`} • Updated: {new Date(template.updated_at).toLocaleDateString()}
                            </p>
                          </div>
                          <Button size="sm" variant="outline" className="ml-3">
                            <BookTemplate className="h-3 w-3 mr-1" />
                            Use Template
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                );
              })()}
            </div>

            <div className="flex gap-3 justify-end mt-6">
              <Button
                variant="outline"
                onClick={() => {
                  setShowTemplateOptions(false);
                  setSelectedTemplate(null);
                  setTemplateSearch('');
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Day Sync Dialog — a real Radix Dialog rather than a hand-rolled
          "fixed" div. Radix dialogs compose correctly when nested (this
          component itself is sometimes opened inside another Dialog, e.g.
          from Saved Plans' "Edit" flow): the inner dialog's own focus trap
          and outside-click handling correctly take over while it's open,
          so it centers on the real viewport AND stays fully interactive,
          without needing a manual portal + outside-click workaround. */}
      <Dialog
        open={showDaySyncDialog}
        onOpenChange={(open) => {
          if (!open) {
            setShowDaySyncDialog(false);
            setSourceDayIndex(null);
            setTargetDayIndex('all');
            setSyncMode('whole');
            setSyncMealIndices(new Set());
          }
        }}
      >
        <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Sync Day Meal Plan</DialogTitle>
          </DialogHeader>

            <div className="space-y-4">
              <div>
                <Label className="text-sm font-medium">Source Day</Label>
                <p className="text-sm text-muted-foreground mt-1">
                  {sourceDayIndex !== null && generatedPlan?.dayGroups[sourceDayIndex]?.label}
                </p>
              </div>

              <div>
                <Label htmlFor="target-day" className="text-sm font-medium">Sync To</Label>
                <Select value={targetDayIndex} onValueChange={setTargetDayIndex}>
                  <SelectTrigger id="target-day" className="mt-1">
                    <SelectValue placeholder="Select target day" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Other Days</SelectItem>
                    {generatedPlan?.dayGroups.map((day, idx) => (
                      idx !== sourceDayIndex && (
                        <SelectItem key={idx} value={idx.toString()}>
                          {day.label}
                        </SelectItem>
                      )
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-sm font-medium">What to Sync</Label>
                <RadioGroup
                  value={syncMode}
                  onValueChange={(v) => setSyncMode(v as 'whole' | 'specific')}
                  className="mt-2"
                >
                  <div className="flex items-center gap-2">
                    <RadioGroupItem value="whole" id="sync-whole" />
                    <Label htmlFor="sync-whole" className="font-normal cursor-pointer">Entire day (every meal)</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <RadioGroupItem value="specific" id="sync-specific" />
                    <Label htmlFor="sync-specific" className="font-normal cursor-pointer">Specific meal(s) only</Label>
                  </div>
                </RadioGroup>
              </div>

              {syncMode === 'specific' && sourceDayIndex !== null && (
                <div className="border rounded-lg p-2 space-y-1 max-h-40 overflow-y-auto">
                  {generatedPlan?.dayGroups[sourceDayIndex]?.meals.map((meal, mi) => (
                    <div key={mi} className="flex items-center gap-2 py-0.5">
                      <Checkbox
                        id={`sync-meal-${mi}`}
                        checked={syncMealIndices.has(mi)}
                        onCheckedChange={(checked) => {
                          setSyncMealIndices((prev) => {
                            const next = new Set(prev);
                            if (checked) next.add(mi); else next.delete(mi);
                            return next;
                          });
                        }}
                      />
                      <Label htmlFor={`sync-meal-${mi}`} className="font-normal cursor-pointer text-sm">
                        {formatMealPeriodTime(meal.period, meal.time)}
                      </Label>
                    </div>
                  ))}
                </div>
              )}

              <div className="bg-blue-50 p-3 rounded-lg">
                <p className="text-xs text-blue-700">
                  {syncMode === 'whole'
                    ? (targetIdx => targetIdx === 'all'
                        ? "This will copy the entire meal plan from this day to all other days, replacing their current meals."
                        : "This will copy the entire meal plan from this day to the selected day, replacing its current meals.")(targetDayIndex)
                    : syncMealIndices.size === 0
                      ? 'Select at least one meal above to sync.'
                      : (targetIdx => targetIdx === 'all'
                          ? `This will copy the selected ${syncMealIndices.size} meal(s) from this day to all other days, leaving their other meals unchanged.`
                          : `This will copy the selected ${syncMealIndices.size} meal(s) from this day to the selected day, leaving its other meals unchanged.`)(targetDayIndex)
                  }
                </p>
              </div>
            </div>

            <div className="flex gap-3 justify-end mt-6">
              <Button
                variant="outline"
                onClick={() => {
                  setShowDaySyncDialog(false);
                  setSourceDayIndex(null);
                  setTargetDayIndex('all');
                  setSyncMode('whole');
                  setSyncMealIndices(new Set());
                }}
              >
                Cancel
              </Button>
              <Button
                onClick={() => sourceDayIndex !== null && syncDayToAnother(sourceDayIndex, targetDayIndex, syncMode === 'specific' ? syncMealIndices : undefined)}
                className="bg-blue-600 hover:bg-blue-700"
                disabled={syncMode === 'specific' && syncMealIndices.size === 0}
              >
                <Copy className="h-4 w-4 mr-2" />
                {syncMode === 'whole' ? 'Sync Day' : 'Sync Selected Meals'}
              </Button>
            </div>
        </DialogContent>
      </Dialog>

      <Card className="p-6 mb-6 border-primary/20">
      <div className="flex items-center justify-between mb-6">
        <h3 className="text-lg font-semibold text-secondary-foreground">Generate AI Diet Plan</h3>
        <Button variant="ghost" onClick={() => {
          setIsOpen(false);
          setGeneratedPlan(null);
          setPlanHistory([]);
          setHasGeneratedPlan(false);
          sessionStorage.removeItem(DIET_PLAN_STORAGE_KEY);
          sessionStorage.removeItem(DIET_PLAN_CLIENT_KEY);
          setSelectedClientId('');
          setSelectedClient(null);
          setCustomPrompt(''); 
          debugSetNumberOfDays('7');
        }}>
          Close
        </Button>
      </div>

      {isRestoring ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <span className="ml-2 text-muted-foreground">Loading...</span>
        </div>
      ) : !generatedPlan ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Select Client *</Label>
              <Popover open={clientPopoverOpen} onOpenChange={setClientPopoverOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={clientPopoverOpen}
                    className="w-full justify-between font-normal"
                  >
                    <span className={cn(!selectedClient && 'text-muted-foreground')}>
                      {selectedClient ? selectedClient.name : 'Choose a client'}
                    </span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[--radix-popover-trigger-width] p-0 bg-popover z-50">
                  <Command>
                    <CommandInput placeholder="Search clients..." />
                    <CommandList>
                      <CommandEmpty>
                        {clients.length === 0 ? 'No clients yet. Add clients first.' : 'No clients found.'}
                      </CommandEmpty>
                      <CommandGroup>
                        {clients.map((client) => (
                          <CommandItem
                            key={client.id}
                            value={client.name}
                            onSelect={() => {
                              handleClientSelect(client.id);
                              setClientPopoverOpen(false);
                            }}
                          >
                            <Check className={cn('mr-2 h-4 w-4', selectedClientId === client.id ? 'opacity-100' : 'opacity-0')} />
                            {client.name}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>

            <div className="space-y-2">
              <Label>Number of Days *</Label>
              <Select value={numberOfDays} onValueChange={debugSetNumberOfDays}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-popover z-50">
                  {[1, 2, 3, 4, 5, 6, 7].map(d => (
                    <SelectItem key={d} value={d.toString()}>
                      {d} {d === 1 ? 'Day' : 'Days'} {d === 7 ? '(Full Week)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {dayGroupMode === 'pairs' && (parseInt(numberOfDays) >= 4 ? 'Days will be paired: Mon-Thu, Tue-Fri, Wed-Sat' : 'Each day will have unique meals')}
                {dayGroupMode === 'alternate' && 'Mon/Wed/Fri share one plan, Tue/Thu/Sat share another, Sunday is unique'}
                {dayGroupMode === 'none' && 'Every day will have its own unique meals, no grouping'}
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="day-grouping-mode">Day Grouping</Label>
              <Select value={dayGroupMode} onValueChange={(v) => setDayGroupMode(v as 'none' | 'pairs' | 'alternate')}>
                <SelectTrigger id="day-grouping-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-popover z-50">
                  <SelectItem value="none">No grouping — unique meals every day</SelectItem>
                  <SelectItem value="pairs">Paired days — Mon-Thu, Tue-Fri, Wed-Sat</SelectItem>
                  <SelectItem value="alternate">Alternate days — Mon/Wed/Fri, Tue/Thu/Sat</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Sunday always gets its own unique meals, in every mode.
              </p>
            </div>

            <div className="space-y-2">
              <Label>Start Date *</Label>
              <Popover open={showStartCalendar} onOpenChange={setShowStartCalendar}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className="w-full justify-start text-left font-normal"
                  >
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {startDate ? format(startDate, 'PPP') : 'Pick a date'}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={startDate}
                    onSelect={(date) => {
                      setStartDate(date);
                      setShowStartCalendar(false);
                    }}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>
              <p className="text-xs text-muted-foreground">
                📅 The diet chart will start from this date and show actual weekdays (e.g., if you select Friday, the plan will start from Friday)
              </p>
            </div>
          </div>

          {selectedClient && (
            <div className="space-y-4 p-4 bg-muted/50 rounded-lg">
              <div className="flex items-center justify-between">
                <h4 className="font-medium">Client Profile</h4>
                <Badge variant="outline" className="text-primary border-primary">
                  Next: Diet Chart {nextDietChartNumber}
                </Badge>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                <div><span className="text-muted-foreground">Height:</span> <span className="font-medium">{selectedClient.height ? `${selectedClient.height} cm` : <span className="text-destructive">Not set</span>}</span></div>
                <div><span className="text-muted-foreground">Weight:</span> <span className="font-medium">{selectedClient.weight ? `${selectedClient.weight} kg` : <span className="text-destructive">Not set</span>}</span></div>
                <div><span className="text-muted-foreground">Gender:</span> <span className="font-medium capitalize">{selectedClient.gender || <span className="text-destructive">Not set</span>}</span></div>
                <div><span className="text-muted-foreground">Goal:</span> <span className="font-medium capitalize">{selectedClient.goal?.replace('_', ' ') || <span className="text-destructive">Not set</span>}</span></div>
                <div><span className="text-muted-foreground">Skin:</span> <span className="font-medium">{selectedClient.skin_type || 'Normal'}</span></div>
                <div><span className="text-muted-foreground">Hair:</span> <span className="font-medium">{selectedClient.hair_type || 'Normal'}</span></div>
                <div><span className="text-muted-foreground">Diet:</span> <span className="font-medium capitalize">{selectedClient.diet_preference || 'Not set'}</span></div>
                <div><span className="text-muted-foreground">Age:</span> <span className="font-medium">{calculateAge(selectedClient.date_of_birth)} years</span></div>
              </div>
              {selectedClient.health_conditions && selectedClient.health_conditions.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  <span className="text-sm text-muted-foreground">Health Conditions:</span>
                  {selectedClient.health_conditions.map((condition) => (
                    <Badge key={condition} variant="outline">{condition}</Badge>
                  ))}
                </div>
              )}
              {(!selectedClient.height || !selectedClient.weight || !selectedClient.gender || !selectedClient.goal) && (
                <p className="text-sm text-destructive">⚠️ Please update the client's profile with missing required fields (height, weight, gender, goal) before generating a diet plan.</p>
              )}
            </div>
          )}

          {/* Supplements Section */}
          <div className="space-y-2">
            <Label>Supplements (Optional)</Label>
            <Textarea
              value={supplements}
              onChange={(e) => setSupplements(e.target.value)}
              placeholder="Enter supplements for this client (e.g., Vitamin D 1000 IU daily, Omega-3 1000mg twice daily, Probiotics 1 capsule daily)"
              rows={3}
              className="resize-none"
            />
            <p className="text-xs text-muted-foreground">
              {selectedClient?.supplements ? 
                "Supplements from client profile are loaded above. You can modify them as needed." :
                "Add any recommended supplements with dosage instructions. These will be included in the diet plan."
              }
            </p>
          </div>

          {/* Enhanced Custom Prompt */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-base font-medium">📝 Detailed Nutritionist Instructions</Label>
              <span className="text-xs text-muted-foreground">
                {customPrompt.length}/2000 characters
              </span>
            </div>
            <Textarea
              value={customPrompt}
              onChange={(e) => {
                if (e.target.value.length <= 2000) {
                  setCustomPrompt(e.target.value);
                }
              }}
              placeholder="Provide detailed instructions for the diet plan. Examples:
• Client prefers South Indian cuisine, especially Kerala and Tamil Nadu dishes
• No wheat, rice, or refined sugar - use millets, quinoa, and natural sweeteners
• High protein requirement (80g+ daily) for muscle building
• Avoid nightshade vegetables (tomatoes, potatoes, eggplant, peppers)
• Include traditional superfoods: ashwagandha, moringa, amla, triphala
• Focus on anti-inflammatory foods for joint health
• Client works night shifts - meal timing should accommodate schedule
• Prefer quick meals (<20 min prep) for busy lifestyle
• Include post-workout nutrition guidance
• Emphasize gut healing foods and probiotics
• Client travels frequently - include portable meal options
• Food allergies: nuts, soy, shellfish
• Religious dietary requirements: Jain vegetarian (no root vegetables)
• Budget-conscious meal planning using local seasonal ingredients
• Prefer traditional cooking methods over processed foods
• Include meal prep suggestions for batch cooking on weekends"
              rows={8}
              className="resize-none text-sm"
              maxLength={2000}
            />
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">
                🎯 <strong>Highest Priority:</strong> These instructions will be followed precisely after dietary restrictions
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCustomPrompt("");
                }}
                className="text-xs"
              >
                Clear
              </Button>
            </div>
          </div>

          {/* Quick Dietary Restriction Templates */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">⚡ Quick Restriction Templates</Label>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const wheatFree = "ABSOLUTELY NO wheat products including wheat flour, maida, sooji, rava, semolina. Use creative alternatives: ragi, jowar, bajra, quinoa, brown rice, oats, buckwheat, amaranth. All breads, rotis, parathas must be made from alternative flours.";
                  setCustomPrompt(prev => prev ? `${prev}\n\n${wheatFree}` : wheatFree);
                }}
                className="text-xs"
              >
                🌾 No Wheat
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const dairyFree = "ABSOLUTELY NO dairy products including milk, curd, paneer, ghee, cheese, butter, cream. Use alternatives: almond milk, coconut milk, soy milk, oat milk, tofu, nut-based curd, plant-based ghee, vegan cheese.";
                  setCustomPrompt(prev => prev ? `${prev}\n\n${dairyFree}` : dairyFree);
                }}
                className="text-xs"
              >
                🥛 No Dairy
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const vegan = "STRICTLY VEGAN - No animal products including meat, poultry, fish, eggs, dairy, honey, gelatin. Use plant-based protein sources: lentils, beans, chickpeas, tofu, tempeh, seitan, nuts, seeds.";
                  setCustomPrompt(prev => prev ? `${prev}\n\n${vegan}` : vegan);
                }}
                className="text-xs"
              >
                🌱 Vegan
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const glutenFree = "ABSOLUTELY NO gluten including wheat, barley, rye, oats (unless certified gluten-free), bulgur, couscous. Use gluten-free alternatives: rice, quinoa, millets, buckwheat, corn, certified gluten-free oats.";
                  setCustomPrompt(prev => prev ? `${prev}\n\n${glutenFree}` : glutenFree);
                }}
                className="text-xs"
              >
                🌾 Gluten-Free
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const noSugar = "ABSOLUTELY NO added sugars including white sugar, brown sugar, jaggery, honey, maple syrup, agave, high-fructose corn syrup. Use natural sweeteners: stevia, monk fruit, erythritol, or whole fruits for sweetness.";
                  setCustomPrompt(prev => prev ? `${prev}\n\n${noSugar}` : noSugar);
                }}
                className="text-xs"
              >
                🍯 No Sugar
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const jain = "JAIN DIETARY REQUIREMENTS - No root vegetables including potatoes, onions, garlic, carrots, beets, radishes, ginger, turmeric. No meat, eggs, or alcohol. Use above-ground vegetables and Jain-friendly spices.";
                  setCustomPrompt(prev => prev ? `${prev}\n\n${jain}` : jain);
                }}
                className="text-xs"
              >
              🕉️ Jain
              </Button>
            </div>
          </div>

          {/* Reuse Diet Plan Option */}
          <div className="space-y-2">
            <Button
              onClick={() => setShowReuseOptions(true)}
              disabled={!selectedClientId}
              variant="outline"
              className="w-full"
            >
              <Plus className="h-4 w-4 mr-2" />
              Reuse Diet Plan from Another Client
            </Button>
          </div>

          {/* Use Template Option */}
          <div className="space-y-2">
            <Button
              onClick={() => setShowTemplateOptions(true)}
              disabled={!selectedClientId}
              variant="outline"
              className="w-full"
            >
              <BookTemplate className="h-4 w-4 mr-2" />
              Use Diet Chart Template
            </Button>
          </div>

          <Button
            onClick={generatePlan}
            disabled={isGenerating || !selectedClientId || !selectedClient?.height || !selectedClient?.weight || !selectedClient?.gender || !selectedClient?.goal}
            className="w-full gradient-primary text-primary-foreground"
          >
            {isGenerating ? (
              <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Generating {numberOfDays}-Day Plan...</>
            ) : (
              <><Sparkles className="h-4 w-4 mr-2" />Generate {numberOfDays}-Day Food Plan</>
            )}
          </Button>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Editable Plan Name & Intro */}
          <div className="p-4 bg-secondary border border-primary/20 rounded-lg space-y-2">
            <div className="flex items-center justify-between">
              {editingField === 'planName' ? (
                <div className="flex items-center gap-2 flex-1">
                  <Input value={editFieldValue} onChange={e => setEditFieldValue(e.target.value)} className="text-sm" />
                  <Button size="icon" variant="ghost" onClick={saveEditField}><Check className="h-4 w-4 text-green-600" /></Button>
                  <Button size="icon" variant="ghost" onClick={() => setEditingField(null)}><X className="h-4 w-4" /></Button>
                </div>
              ) : (
                <h4 className="font-semibold text-secondary-foreground cursor-pointer hover:text-primary" onClick={() => startEditField('planName', generatedPlan.planName)}>
                  {generatedPlan.planName} <Pencil className="h-3 w-3 inline ml-1 text-muted-foreground" />
                </h4>
              )}
              <div className="flex items-center gap-2">
                {isEditMode && (
                  <>
                    {editSource === 'draft' && (
                      <Badge variant="outline" className="border-blue-500 text-blue-600">
                        Editing Draft
                      </Badge>
                    )}
                    {editSource === 'edit' && (
                      <Badge variant="outline" className="border-amber-500 text-amber-600">
                        Editing Plan
                      </Badge>
                    )}
                    {editSource === 'reuse' && (
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="border-green-500 text-green-600">
                          Reusing Plan
                        </Badge>
                        {selectedReusePlan && (
                          <Badge variant="secondary" className="text-xs">
                            From: {clients.find(c => c.id === selectedReusePlan.client_id)?.name || 'Unknown Client'}
                          </Badge>
                        )}
                      </div>
                    )}
                  </>
                )}
                <Badge className="bg-primary text-primary-foreground">{getFullPlanName()}</Badge>
              </div>
            </div>
            {editingField === 'introMessage' ? (
              <div className="flex items-start gap-2">
                <Textarea value={editFieldValue} onChange={e => setEditFieldValue(e.target.value)} rows={2} className="text-sm" />
                <div className="flex flex-col gap-1">
                  <Button size="icon" variant="ghost" onClick={saveEditField}><Check className="h-4 w-4 text-green-600" /></Button>
                  <Button size="icon" variant="ghost" onClick={() => setEditingField(null)}><X className="h-4 w-4" /></Button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground cursor-pointer hover:text-foreground" onClick={() => startEditField('introMessage', generatedPlan.introMessage)}>
                {generatedPlan.introMessage} <Pencil className="h-3 w-3 inline ml-1" />
              </p>
            )}
          </div>

          {/* Editable Serving Size */}
          <div className="p-4 bg-secondary border border-primary/20 rounded-lg">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold text-secondary-foreground">Serving Size Guidelines</h4>
            </div>
            {editingField === 'servingSize' ? (
              <div className="flex items-start gap-2 mt-2">
                <Textarea 
                  value={editFieldValue} 
                  onChange={e => setEditFieldValue(e.target.value)} 
                  rows={2} 
                  className="text-sm flex-1"
                  placeholder="e.g., 1 bowl is 250ml, 1 cup 150ml, 1 katori 100ml"
                />
                <div className="flex flex-col gap-1">
                  <Button size="icon" variant="ghost" onClick={saveEditField}>
                    <Check className="h-4 w-4 text-green-600" />
                  </Button>
                  <Button size="icon" variant="ghost" onClick={() => setEditingField(null)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground cursor-pointer hover:text-foreground mt-2" onClick={() => startEditField('servingSize', generatedPlan.servingSize || '1 bowl is 250ml, 1 cup 150ml, 1 katori 100ml')}>
                {generatedPlan.servingSize || '1 bowl is 250ml, 1 cup 150ml, 1 katori 100ml'} <Pencil className="h-3 w-3 inline ml-1" />
              </p>
            )}
          </div>

          {/* Client KYC Details */}
          {selectedClient && (
            <>
              {console.log('Rendering client details for:', selectedClient.name)}
              <Card className="p-4 bg-blue-50 dark:bg-blue-950/20 border-blue-200">
                <h4 className="font-semibold text-blue-700 dark:text-blue-300 text-sm mb-3">📋 Client Details</h4>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                <div>
                  <span className="font-medium text-gray-600">Name:</span>
                  <p className="text-gray-900">{selectedClient.name}</p>
                </div>
                <div>
                  <span className="font-medium text-gray-600">Age:</span>
                  <p className="text-gray-900">{calculateAge(selectedClient.date_of_birth)} years</p>
                </div>
                <div>
                  <span className="font-medium text-gray-600">Gender:</span>
                  <p className="text-gray-900">{selectedClient.gender || 'Not specified'}</p>
                </div>
                <div>
                  <span className="font-medium text-gray-600">Height/Weight:</span>
                  <p className="text-gray-900">{selectedClient.height || '--'}cm / {selectedClient.weight || '--'}kg</p>
                </div>
                <div>
                  <span className="font-medium text-gray-600">Skin Type:</span>
                  <p className="text-gray-900">{selectedClient.skin_type || 'Not specified'}</p>
                </div>
                <div>
                  <span className="font-medium text-gray-600">Hair Type:</span>
                  <p className="text-gray-900">{selectedClient.hair_type || 'Not specified'}</p>
                </div>
                <div>
                  <span className="font-medium text-gray-600">Goal:</span>
                  <p className="text-gray-900">{selectedClient.goal || 'Not specified'}</p>
                </div>
                <div>
                  <span className="font-medium text-gray-600">Diet Preference:</span>
                  <p className="text-gray-900">{selectedClient.diet_preference || 'Not specified'}</p>
                </div>
              </div>
              {selectedClient.health_conditions && selectedClient.health_conditions.length > 0 && (
                <div className="mt-3">
                  <span className="font-medium text-gray-600">Health Conditions:</span>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {selectedClient.health_conditions.map((condition, idx) => (
                      <Badge key={idx} variant="secondary" className="text-xs">
                        {condition}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
              {selectedClient.notes && (
                <div className="mt-3">
                  <span className="font-medium text-gray-600">Notes:</span>
                  <p className="text-gray-900 text-sm mt-1">{selectedClient.notes}</p>
                </div>
              )}
            </Card>
            </>
          )}

          {/* Tabular Diet Chart Layout */}
          {hasGeneratedPlan && (
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <h4 className="font-semibold text-primary text-sm">Diet Chart</h4>
                </div>
              </div>

              {/* Diet Plan Details Summary */}
              <div className="mb-4 p-3 bg-gradient-to-r from-blue-50 to-green-50 dark:from-blue-950/20 dark:to-green-950/20 border border-blue-200 dark:border-blue-800 rounded-lg">
                <div className="grid grid-cols-3 gap-4 text-sm">
                  <div className="flex items-center gap-2">
                    <CalendarDays className="h-4 w-4 text-blue-600" />
                    <div>
                      <span className="font-medium text-blue-700 dark:text-blue-300">Start Date:</span>
                      <span className="ml-1 text-gray-700 dark:text-gray-300">
                        {editableStartDate || getLowestDateFromPlan(generatedPlan) || 'Not set'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Hash className="h-4 w-4 text-green-600" />
                    <div>
                      <span className="font-medium text-green-700 dark:text-green-300">Week:</span>
                      <span className="ml-1 text-gray-700 dark:text-gray-300">
                        Week {getEffectiveWeekNumber()}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-purple-600" />
                    <div>
                      <span className="font-medium text-purple-700 dark:text-purple-300">Duration:</span>
                      <span className="ml-1 text-gray-700 dark:text-gray-300">
                        {editableDayCount || '7'} days
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end mb-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleUndo}
                  disabled={planHistory.length === 0}
                  title={planHistory.length === 0 ? 'Nothing to undo' : 'Undo last change'}
                >
                  <Undo2 className="h-3.5 w-3.5 mr-1" />
                  Undo
                </Button>
              </div>

              <div className="border rounded-lg overflow-x-auto">
                <table className="w-full text-sm min-w-[800px]">
                  <thead>
                    <tr className="bg-warning text-warning-foreground">
                      <th className="text-left p-2 font-semibold text-xs w-[20%] sticky left-0 bg-warning">Meal Time</th>
                      {generatedPlan.dayGroups.map((group, dayIdx) => (
                        <th key={dayIdx} className="text-left p-2 font-semibold text-xs min-w-[150px]">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-1">
                              <span>{group.label}</span>
                              {generatedPlan.dayGroups.length > 1 && (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-5 w-5 shrink-0 text-warning-foreground hover:bg-destructive hover:text-destructive-foreground"
                                  onClick={() => removeDayGroup(dayIdx)}
                                  title={`Remove ${group.label}`}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </Button>
                              )}
                            </div>
                            {generatedPlan.dayGroups.length > 1 && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-5 px-1 text-xs text-warning-foreground hover:bg-warning-foreground/10"
                                onClick={() => {
                                  setSourceDayIndex(dayIdx);
                                  setTargetDayIndex('all');
                                  setSyncMode('whole');
                                  setSyncMealIndices(new Set());
                                  setShowDaySyncDialog(true);
                                }}
                                title={`Sync ${group.label} to other days`}
                              >
                                <Copy className="h-3 w-3 mr-1" />
                                Sync
                              </Button>
                            )}
                            <Popover>
                              <PopoverTrigger asChild>
                                <div className="text-xs font-normal text-warning-foreground/80 cursor-pointer hover:text-warning-foreground hover:bg-warning-foreground/10 px-1 py-0.5 rounded transition-colors">
                                  {group.dates || 'Click to add dates'}
                                  <CalendarIcon className="h-2.5 w-2.5 inline ml-1" />
                                </div>
                              </PopoverTrigger>
                              <PopoverContent className="w-auto p-0" align="start">
                                <div className="p-3">
                                  <div className="text-sm font-medium mb-2">Select Dates</div>
                                  <Calendar
                                    mode="multiple"
                                    selected={(() => {
                                      // Parse existing dates to set as selected
                                      if (!group.dates) return undefined;
                                      
                                      const dateParts = group.dates.split(' & ');
                                      const dates: Date[] = [];
                                      
                                      dateParts.forEach(dateStr => {
                                        const date = new Date(dateStr);
                                        if (!isNaN(date.getTime())) {
                                          dates.push(date);
                                        }
                                      });
                                      
                                      return dates.length > 0 ? dates : undefined;
                                    })()}
                                    onSelect={(selectedDates) => {
                                      pushHistory();
                                      // Debug: Log raw selectedDates first
                                      console.log('Raw selectedDates:', selectedDates);
                                      console.log('Raw selectedDates type:', typeof selectedDates);
                                      console.log('Raw selectedDates length:', selectedDates?.length);
                                      
                                      // Always replace with new selection
                                      if (selectedDates && selectedDates.length > 0) {
                                        // Create a copy of the dates array to avoid reference issues
                                        const datesCopy = [...selectedDates];
                                        
                                        console.log('Dates copy:', datesCopy);
                                        
                                        // Sort dates chronologically
                                        const sortedDates = datesCopy.sort((a, b) => a.getTime() - b.getTime());
                                        
                                        // Debug: Log the selected dates with more detail
                                        console.log('Sorted dates:', sortedDates.map((d, i) => `Index ${i}: ${d.toLocaleDateString('en-US', { weekday: 'long' })} ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} (getDay: ${d.getDay()})`));
                                        
                                        // Process each date individually to ensure correct mapping
                                        const processedDates = sortedDates.map((date, index) => {
                                          // Fix incorrect year issue
                                          let correctedDate = date;
                                          const currentYear = new Date().getFullYear();
                                          
                                          // Check if the year is incorrect (like 2001 instead of 2026)
                                          if (date.getFullYear() !== currentYear) {
                                            console.log(`Correcting date year from ${date.getFullYear()} to ${currentYear}`);
                                            correctedDate = new Date(currentYear, date.getMonth(), date.getDate());
                                          }
                                          
                                          const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
                                          const dayName = dayNames[correctedDate.getDay()];
                                          const formattedDate = correctedDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                                          
                                          console.log(`Processing date ${index}: ${correctedDate} -> Day: ${dayName} (${correctedDate.getDay()}) -> Formatted: ${formattedDate}`);
                                          
                                          return {
                                            dayName,
                                            formattedDate,
                                            originalDate: correctedDate
                                          };
                                        });
                                        
                                        // Debug: Log the processed results
                                        console.log('Processed dates:', processedDates);
                                        
                                        // Extract day names and formatted dates separately
                                        const dayNames = processedDates.map(d => d.dayName);
                                        const formattedDates = processedDates.map(d => d.formattedDate);
                                        
                                        console.log('Extracted dayNames:', dayNames);
                                        console.log('Extracted formattedDates:', formattedDates);
                                        
                                        // Create new label and dates
                                        const newLabel = dayNames.length > 1 ? dayNames.join(' & ') : dayNames[0];
                                        const newDates = formattedDates.join(' & ');
                                        
                                        console.log('Final label:', newLabel);
                                        console.log('Final dates:', newDates);
                                        
                                        // Update the state
                                        const updated = { ...generatedPlan };
                                        updated.dayGroups = updated.dayGroups.map((g, i) => 
                                          i === dayIdx ? { ...g, label: newLabel, dates: newDates } : g
                                        );
                                        setGeneratedPlan(updated);
                                        
                                        // Dynamically update editable fields based on new dates
                                        setTimeout(() => updateEditableFieldsFromDietChart(updated), 100);
                                      } else {
                                        console.log('Empty selection or invalid dates');
                                        // Handle empty selection
                                        const updated = { ...generatedPlan };
                                        updated.dayGroups = updated.dayGroups.map((g, i) => 
                                          i === dayIdx ? { ...g, dates: '' } : g
                                        );
                                        setGeneratedPlan(updated);
                                        
                                        // Dynamically update editable fields based on new dates
                                        setTimeout(() => updateEditableFieldsFromDietChart(updated), 100);
                                      }
                                    }}
                                    initialFocus
                                  />
                                  
                                  {/* Selected Dates Bar */}
                                  {group.dates && (
                                    <div className="mt-3 pt-3 border-t">
                                      <div className="text-xs font-medium text-muted-foreground mb-2">Selected Dates:</div>
                                      <div className="flex flex-wrap gap-1">
                                        {(() => {
                                          const dateParts = group.dates.split(' & ');
                                          const dates: { date: Date; formatted: string; dayName: string }[] = [];
                                          
                                          console.log('Parsing dates from string:', group.dates);
                                          console.log('Date parts:', dateParts);
                                          
                                          dateParts.forEach((dateStr, index) => {
                                            console.log(`Parsing date part ${index}: "${dateStr}"`);
                                            
                                            // Always use custom parsing to avoid year 2001 default issue
                                            let date: Date | null = null;
                                            const currentYear = new Date().getFullYear();
                                            
                                            console.log('Using custom parsing for:', dateStr, 'with current year:', currentYear);
                                            
                                            // Handle "Apr 16" format
                                            const monthDayMatch = dateStr.match(/^(\w{3})\s+(\d+)$/);
                                            if (monthDayMatch) {
                                              const monthNames: { [key: string]: number } = {
                                                'Jan': 0, 'Feb': 1, 'Mar': 2, 'Apr': 3, 'May': 4, 'Jun': 5,
                                                'Jul': 6, 'Aug': 7, 'Sep': 8, 'Oct': 9, 'Nov': 10, 'Dec': 11
                                              };
                                              const month = monthNames[monthDayMatch[1]];
                                              const day = parseInt(monthDayMatch[2]);
                                              if (month !== undefined && !isNaN(day)) {
                                                // Create date at noon to avoid timezone issues, using current year
                                                date = new Date(currentYear, month, day, 12, 0, 0);
                                                console.log(`Custom parsed date: ${date}`);
                                              }
                                            } else {
                                              console.log('Date format not recognized, trying basic parsing as fallback');
                                              // Try basic parsing as fallback, but force current year if it defaults to 2001
                                              const fallbackDate = new Date(dateStr);
                                              if (!isNaN(fallbackDate.getTime())) {
                                                const year = fallbackDate.getFullYear();
                                                if (year === 2001) {
                                                  // Force current year
                                                  date = new Date(currentYear, fallbackDate.getMonth(), fallbackDate.getDate(), 12, 0, 0);
                                                  console.log(`Corrected 2001 date to current year: ${date}`);
                                                } else {
                                                  // Use the parsed date but set to noon
                                                  date = new Date(year, fallbackDate.getMonth(), fallbackDate.getDate(), 12, 0, 0);
                                                  console.log(`Using fallback date with noon adjustment: ${date}`);
                                                }
                                              }
                                            }
                                            
                                            if (date && !isNaN(date.getTime())) {
                                              const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
                                              const dayName = days[date.getDay()];
                                              const formatted = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                                              
                                              console.log(`Successfully parsed: ${dateStr} -> ${date} (${dayName}) -> ${formatted}`);
                                              
                                              dates.push({
                                                date,
                                                formatted,
                                                dayName
                                              });
                                            } else {
                                              console.error(`Failed to parse date: "${dateStr}"`);
                                            }
                                          });
                                          
                                          console.log('Final parsed dates:', dates);
                                          
                                          return dates.map((dateInfo, index) => (
                                            <div 
                                              key={index}
                                              className="flex items-center gap-1 bg-primary/10 text-primary px-2 py-1 rounded text-xs"
                                            >
                                              <span>{dateInfo.formatted}</span>
                                              <button
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  pushHistory();
                                                  // Remove this date
                                                  console.log(`Removing date at index ${index}:`, dates[index]);
                                                  const remainingDates = dates.filter((_, i) => i !== index);
                                                  console.log('Remaining dates after removal:', remainingDates);
                                                  
                                                  if (remainingDates.length > 0) {
                                                    const sortedRemaining = remainingDates.sort((a, b) => a.date.getTime() - b.date.getTime());
                                                    const formattedDates = sortedRemaining.map(d => d.formatted);
                                                    const dayNames = sortedRemaining.map(d => d.dayName);
                                                    
                                                    console.log('Sorted remaining dates:', sortedRemaining);
                                                    console.log('Formatted dates:', formattedDates);
                                                    console.log('Day names:', dayNames);
                                                    
                                                    const newLabel = dayNames.length > 1 ? dayNames.join(' & ') : dayNames[0];
                                                    const newDates = formattedDates.join(' & ');
                                                    
                                                    console.log('New label:', newLabel);
                                                    console.log('New dates:', newDates);
                                                    
                                                    const updated = { ...generatedPlan };
                                                    updated.dayGroups = updated.dayGroups.map((g, i) => 
                                                      i === dayIdx ? { ...g, label: newLabel, dates: newDates } : g
                                                    );
                                                    setGeneratedPlan(updated);
                                                    
                                                    // Dynamically update editable fields based on new dates
                                                    setTimeout(() => updateEditableFieldsFromDietChart(updated), 100);
                                                  } else {
                                                    // Remove all dates if this was the last one
                                                    const updated = { ...generatedPlan };
                                                    updated.dayGroups = updated.dayGroups.map((g, i) => 
                                                      i === dayIdx ? { ...g, dates: '' } : g
                                                    );
                                                    setGeneratedPlan(updated);
                                                    
                                                    // Dynamically update editable fields based on new dates
                                                    setTimeout(() => updateEditableFieldsFromDietChart(updated), 100);
                                                  }
                                                }}
                                                className="text-primary/60 hover:text-primary ml-1"
                                              >
                                                <X className="h-3 w-3" />
                                              </button>
                                            </div>
                                          ));
                                        })()}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              </PopoverContent>
                            </Popover>
                          </div>
                        </th>
                      ))}
                      <th className="text-center p-2 font-semibold text-xs w-[6%]">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-6 w-6 text-warning-foreground hover:bg-warning-foreground/10"
                          onClick={addDayGroup}
                          title="Add another day"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                      </th>
                      <th className="text-left p-2 font-semibold text-xs w-[8%] sticky right-0 bg-warning">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* Add meal row before the first meal time */}
                    <tr className="bg-primary/5">
                      <td colSpan={generatedPlan.dayGroups.length + 3} className="p-1 text-center">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-xs text-primary hover:bg-primary/10 h-6 px-2"
                          onClick={() => addMealRow(0)}
                        >
                          <Plus className="h-3 w-3 mr-1" />
                          Add Meal Time Here
                        </Button>
                      </td>
                    </tr>
                    {generatedPlan.dayGroups[0]?.meals.map((_, mealTimeIdx) => (
                      <React.Fragment key={mealTimeIdx}>
                        <tr className={mealTimeIdx % 2 === 0 ? 'bg-card' : 'bg-muted/30'}>
                          <td className="p-2 font-medium text-foreground text-xs sticky left-0 bg-card">
                            {editingMealTime === mealTimeIdx ? (
                              <div className="flex flex-col gap-1">
                                <Input
                                  value={mealPeriodEditValue}
                                  onChange={e => setMealPeriodEditValue(e.target.value)}
                                  className="text-xs h-7 px-2 py-1 min-w-[90px]"
                                  placeholder="Meal name"
                                  autoFocus
                                />
                                <div className="flex items-center gap-1">
                                  <Input
                                    value={mealTimeEditValue}
                                    onChange={e => setMealTimeEditValue(e.target.value)}
                                    className="text-xs h-7 px-2 py-1 min-w-[80px]"
                                    placeholder="Time"
                                  />
                                  <Button size="icon" variant="ghost" className="h-6 w-6" onClick={saveMealTime}>
                                    <Check className="h-3 w-3 text-green-600" />
                                  </Button>
                                  <Button size="icon" variant="ghost" className="h-6 w-6" onClick={cancelEditMealTime}>
                                    <X className="h-3 w-3" />
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <div
                                className="cursor-pointer hover:text-primary hover:bg-muted/30 px-1 py-0.5 rounded transition-colors flex items-center gap-1 group"
                                onClick={() => startEditMealTime(mealTimeIdx)}
                              >
                                {formatMealPeriodTime(generatedPlan.dayGroups[0]?.meals[mealTimeIdx]?.period, generatedPlan.dayGroups[0]?.meals[mealTimeIdx]?.time)}
                                <Pencil className="h-2.5 w-2.5 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                              </div>
                            )}
                          </td>
                          {generatedPlan.dayGroups.map((group, dayIdx) => {
                            const meal = group.meals[mealTimeIdx] || { period: '', time: '', foodPlan: '', alternative: '', notes: '' };
                            const isEditingFoodPlan = editingCell?.mealTimeIdx === mealTimeIdx && editingCell?.dayIdx === dayIdx && editingCell?.field === 'foodPlan';
                            const isEditingAlternative = editingCell?.mealTimeIdx === mealTimeIdx && editingCell?.dayIdx === dayIdx && editingCell?.field === 'alternative';
                            const isEditingNotes = editingCell?.mealTimeIdx === mealTimeIdx && editingCell?.dayIdx === dayIdx && editingCell?.field === 'notes';
                            
                            return (
                              <td key={dayIdx} className="p-2 border-l">
                                <div className="space-y-1">
                                  {isEditingFoodPlan ? (
                                    <div className="flex flex-col gap-1">
                                      <Textarea
                                        value={editValue}
                                        onChange={e => setEditValue(e.target.value)}
                                        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEditCell(); } if (e.key === 'Escape') setEditingCell(null); }}
                                        className="text-sm min-h-[90px] px-3 py-2 min-w-[300px]"
                                        autoFocus
                                      />
                                      <div className="flex gap-1">
                                        <Button size="sm" variant="ghost" className="h-7 px-2 shrink-0" onClick={saveEditCell}><Check className="h-3 w-3 text-green-600" /></Button>
                                        <Button size="sm" variant="ghost" className="h-7 px-2 shrink-0" onClick={() => setEditingCell(null)}><X className="h-3 w-3" /></Button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div
                                      className="cursor-pointer hover:text-primary hover:bg-muted/30 px-1 py-0.5 rounded transition-colors"
                                      onClick={() => startEditCell(mealTimeIdx, dayIdx, 'foodPlan')}
                                    >
                                      {meal.foodPlan || '-'} <Pencil className="h-2.5 w-2.5 inline ml-0.5 text-muted-foreground" />
                                    </div>
                                  )}
                                  
                                  {isEditingAlternative ? (
                                    <div className="flex flex-col gap-1">
                                      <Textarea
                                        value={editValue}
                                        onChange={e => setEditValue(e.target.value)}
                                        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEditCell(); } if (e.key === 'Escape') setEditingCell(null); }}
                                        className="text-sm min-h-[70px] px-3 py-2 min-w-[300px]"
                                        autoFocus
                                      />
                                      <div className="flex gap-1">
                                        <Button size="sm" variant="ghost" className="h-7 px-2 shrink-0" onClick={saveEditCell}><Check className="h-3 w-3 text-green-600" /></Button>
                                        <Button size="sm" variant="ghost" className="h-7 px-2 shrink-0" onClick={() => setEditingCell(null)}><X className="h-3 w-3" /></Button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div
                                      className="cursor-pointer hover:text-primary hover:bg-muted/30 px-1 py-0.5 rounded transition-colors text-muted-foreground text-xs"
                                      onClick={() => startEditCell(mealTimeIdx, dayIdx, 'alternative')}
                                    >
                                      {meal.alternative || '-'} <Pencil className="h-2.5 w-2.5 inline ml-0.5 text-muted-foreground" />
                                    </div>
                                  )}
                                  
                                  {isEditingNotes ? (
                                    <div className="flex flex-col gap-1">
                                      <Textarea
                                        value={editValue}
                                        onChange={e => setEditValue(e.target.value)}
                                        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEditCell(); } if (e.key === 'Escape') setEditingCell(null); }}
                                        className="text-sm min-h-[70px] px-3 py-2 min-w-[300px]"
                                        autoFocus
                                      />
                                      <div className="flex gap-1">
                                        <Button size="sm" variant="ghost" className="h-7 px-2 shrink-0" onClick={saveEditCell}><Check className="h-3 w-3 text-green-600" /></Button>
                                        <Button size="sm" variant="ghost" className="h-7 px-2 shrink-0" onClick={() => setEditingCell(null)}><X className="h-3 w-3" /></Button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div
                                      className="cursor-pointer hover:text-primary hover:bg-muted/30 px-1 py-0.5 rounded transition-colors text-xs"
                                      onClick={() => startEditCell(mealTimeIdx, dayIdx, 'notes')}
                                    >
                                      {meal.notes || '-'} <Pencil className="h-2.5 w-2.5 inline ml-0.5 text-muted-foreground" />
                                    </div>
                                  )}
                                </div>
                              </td>
                            );
                          })}
                          <td className="p-2" />
                          <td className="p-2 sticky right-0 bg-card">
                            <div className="flex gap-1">
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-6 w-6 text-red-600 hover:text-red-700 hover:bg-red-100"
                                onClick={() => removeMealRow(mealTimeIdx)}
                                title="Remove meal time"
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                              <Button 
                                size="icon" 
                                variant="ghost" 
                                className="h-6 w-6 text-blue-600 hover:text-blue-700 hover:bg-blue-100"
                                onClick={() => syncMealAcrossGroups(mealTimeIdx)}
                                title="Sync this meal time to all days"
                              >
                                <RefreshCw className="h-3 w-3" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                        {/* Add meal row between existing meals */}
                        <tr className="bg-primary/5">
                          <td colSpan={generatedPlan.dayGroups.length + 3} className="p-1 text-center">
                            <Button 
                              size="sm" 
                              variant="ghost" 
                              className="text-xs text-primary hover:bg-primary/10 h-6 px-2"
                              onClick={() => addMealRow(mealTimeIdx + 1)}
                            >
                              <Plus className="h-3 w-3 mr-1" />
                              Add Meal Time Here
                            </Button>
                          </td>
                        </tr>
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-2 flex justify-center">
                <Button 
                  size="sm" 
                  variant="outline" 
                  className="text-xs border-primary/20 text-primary hover:bg-primary/10"
                  onClick={() => addMealRow()}
                >
                  <Plus className="h-3 w-3 mr-1" />
                  Add Meal Time
                </Button>
              </div>
            </div>
          )}

          {/* Weekly Grocery List */}
          {generatedPlan.weeklyGroceryList?.length > 0 && (
            <div>
              <h4 className="font-semibold text-primary text-sm mb-2">🛒 Weekly Grocery List</h4>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {generatedPlan.weeklyGroceryList.map((cat, catIdx) => (
                  <Card key={catIdx} className="p-3 bg-green-50 dark:bg-green-950/20 border-green-200">
                    <div className="mb-2">
                      {editingGroceryCategory?.catIdx === catIdx && editingGroceryCategory?.field === 'category' ? (
                        <div className="flex items-center gap-1">
                          <Input value={groceryEditValue} onChange={e => setGroceryEditValue(e.target.value)} className="text-sm h-7" />
                          <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" onClick={saveEditGroceryCategory}><Check className="h-3 w-3 text-green-600" /></Button>
                          <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" onClick={() => setEditingGroceryCategory(null)}><X className="h-3 w-3" /></Button>
                        </div>
                      ) : (
                        <h5 
                          className="font-semibold text-sm text-green-800 dark:text-green-300 cursor-pointer hover:text-green-600" 
                          onClick={() => startEditGroceryCategory(catIdx, 'category', cat.category)}
                        >
                          {cat.category} <Pencil className="h-2.5 w-2.5 inline ml-1" />
                        </h5>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {editingGroceryCategory?.catIdx === catIdx && editingGroceryCategory?.field === 'items' ? (
                        <div className="space-y-1">
                          <Textarea 
                            value={groceryEditValue} 
                            onChange={e => setGroceryEditValue(e.target.value)} 
                            rows={Math.max(3, cat.items.length)} 
                            className="text-xs min-h-0" 
                            placeholder="Enter items (one per line)"
                          />
                          <div className="flex gap-1">
                            <Button size="sm" variant="ghost" onClick={saveEditGroceryCategory}><Check className="h-3 w-3 text-green-600" /></Button>
                            <Button size="sm" variant="ghost" onClick={() => setEditingGroceryCategory(null)}><X className="h-3 w-3" /></Button>
                          </div>
                        </div>
                      ) : (
                        <ul className="space-y-0.5">
                          {cat.items.map((item, i) => (
                            <li key={i}>• {item}</li>
                          ))}
                        </ul>
                      )}
                      {editingGroceryCategory?.catIdx !== catIdx && (
                        <button
                          className="text-xs text-green-600 hover:text-green-700 mt-1 cursor-pointer"
                          onClick={() => startEditGroceryCategory(catIdx, 'items', cat.items.join('\n'))}
                        >
                          <Pencil className="h-2.5 w-2.5 inline mr-1" />Edit Items
                        </button>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* Important Notes */}
          {generatedPlan.importantNotes?.length > 0 && (
            <div>
              <h4 className="font-semibold text-primary text-sm mb-2">⚠️ Important Notes</h4>
              <Card className="p-4 bg-yellow-50 dark:bg-yellow-950/20 border-yellow-200">
                {editingImportantNotes ? (
                  <div className="space-y-2">
                    <Textarea 
                      value={importantNotesValue} 
                      onChange={e => setImportantNotesValue(e.target.value)} 
                      rows={4} 
                      className="text-sm" 
                      placeholder="Enter important notes (one per line)"
                    />
                    <div className="flex gap-2">
                      <Button size="sm" onClick={saveImportantNotes}>
                        <Check className="h-3 w-3 mr-1" />Save
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setEditingImportantNotes(false)}>
                        <X className="h-3 w-3 mr-1" />Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <ul className="text-sm space-y-1 mb-2">
                      {generatedPlan.importantNotes.map((note, idx) => (
                        <li key={idx} className="flex items-start">
                          <span className="text-yellow-600 mr-2">•</span>
                          <span>{note}</span>
                        </li>
                      ))}
                    </ul>
                    <button 
                      className="text-xs text-primary hover:text-primary/80 flex items-center gap-1"
                      onClick={startEditImportantNotes}
                    >
                      <Pencil className="h-2.5 w-2.5" />Edit Notes
                    </button>
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* Tips */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card className="p-4 bg-secondary">
              <h5 className="font-semibold text-secondary-foreground text-sm">✨ Skin Care</h5>
              {editingField === 'skinCareTips' ? (
                <div className="flex items-start gap-1 mt-1">
                  <Textarea value={editFieldValue} onChange={e => setEditFieldValue(e.target.value)} rows={2} className="text-xs" />
                  <Button size="icon" variant="ghost" onClick={saveEditField}><Check className="h-3 w-3 text-green-600" /></Button>
                  <Button size="icon" variant="ghost" onClick={() => setEditingField(null)}><X className="h-3 w-3" /></Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground mt-1 cursor-pointer hover:text-foreground" onClick={() => startEditField('skinCareTips', generatedPlan.skinCareTips)}>
                  {generatedPlan.skinCareTips} <Pencil className="h-2.5 w-2.5 inline ml-0.5" />
                </p>
              )}
            </Card>
            <Card className="p-4 bg-secondary">
              <h5 className="font-semibold text-secondary-foreground text-sm">💇 Hair Care</h5>
              {editingField === 'hairCareTips' ? (
                <div className="flex items-start gap-1 mt-1">
                  <Textarea value={editFieldValue} onChange={e => setEditFieldValue(e.target.value)} rows={2} className="text-xs" />
                  <Button size="icon" variant="ghost" onClick={saveEditField}><Check className="h-3 w-3 text-green-600" /></Button>
                  <Button size="icon" variant="ghost" onClick={() => setEditingField(null)}><X className="h-3 w-3" /></Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground mt-1 cursor-pointer hover:text-foreground" onClick={() => startEditField('hairCareTips', generatedPlan.hairCareTips)}>
                  {generatedPlan.hairCareTips} <Pencil className="h-2.5 w-2.5 inline ml-0.5" />
                </p>
              )}
            </Card>
            <Card className="p-4 bg-secondary">
              <h5 className="font-semibold text-secondary-foreground text-sm">🏥 Health Notes</h5>
              {editingField === 'healthNotes' ? (
                <div className="flex items-start gap-1 mt-1">
                  <Textarea value={editFieldValue} onChange={e => setEditFieldValue(e.target.value)} rows={2} className="text-xs" />
                  <Button size="icon" variant="ghost" onClick={saveEditField}><Check className="h-3 w-3 text-green-600" /></Button>
                  <Button size="icon" variant="ghost" onClick={() => setEditingField(null)}><X className="h-3 w-3" /></Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground mt-1 cursor-pointer hover:text-foreground" onClick={() => startEditField('healthNotes', generatedPlan.healthNotes)}>
                  {generatedPlan.healthNotes} <Pencil className="h-2.5 w-2.5 inline ml-0.5" />
                </p>
              )}
            </Card>
            <Card className="p-4 bg-secondary">
              <h5 className="font-semibold text-secondary-foreground text-sm">💊 Supplements</h5>
              {editingField === 'supplements' ? (
                <div className="flex items-start gap-1 mt-1">
                  <Textarea value={editFieldValue} onChange={e => setEditFieldValue(e.target.value)} rows={2} className="text-xs" />
                  <Button size="icon" variant="ghost" onClick={saveEditField}><Check className="h-3 w-3 text-green-600" /></Button>
                  <Button size="icon" variant="ghost" onClick={() => setEditingField(null)}><X className="h-3 w-3" /></Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground mt-1 cursor-pointer hover:text-foreground" onClick={() => startEditField('supplements', generatedPlan.supplements || 'No supplements specified')}>
                  {generatedPlan.supplements || 'No supplements specified'} <Pencil className="h-2.5 w-2.5 inline ml-0.5" />
                </p>
              )}
            </Card>
          </div>

          <p className="text-xs text-muted-foreground">💡 Click on any text with a ✏️ icon to edit it before downloading.</p>

          {/* Custom Title Input */}
          <Card className="p-4 bg-blue-50 dark:bg-blue-950/20 border-blue-200">
            <div className="space-y-2">
              <Label className="text-sm font-medium text-blue-800 dark:text-blue-300">
                📝 Custom Title (Optional)
              </Label>
              <Input
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="Add a custom title to easily find this plan (e.g., 'Weight Loss Focus', 'Muscle Gain Plan')"
                className="text-sm"
                maxLength={100}
              />
              <p className="text-xs text-muted-foreground">
                This will be added to the diet chart name: {getFullPlanName()}
              </p>
            </div>
          </Card>

          {/* Diet Plan Details */}
          <Card className="p-4 bg-green-50 dark:bg-green-950/20 border-green-200">
            <div className="space-y-4">
              <Label className="text-sm font-medium text-green-800 dark:text-green-300">
                📅 Diet Plan Details (Editable)
              </Label>
              
              {/* Start Date */}
              <div className="space-y-2">
                <Label className="text-xs font-medium text-green-700">Start Date</Label>
                <Input
                  type="date"
                  value={editableStartDate}
                  onChange={(e) => {
                    setEditableStartDate(e.target.value);
                    setUserManuallySetStartDate(true);
                    console.log('User manually set start date:', e.target.value);
                  }}
                  className="text-sm"
                  placeholder={startDate ? startDate.toISOString().split('T')[0] : ''}
                />
              </div>

              {/* Week Number and Day Count */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs font-medium text-green-700">Week Number</Label>
                  <Input
                    type="number"
                    min="1"
                    value={editableWeekNumber}
                    title={`Current value: ${editableWeekNumber}, Placeholder: ${nextDietChartNumber}`}
                    onChange={(e) => {
                    console.log('🔍 DEBUG: User changed week number to:', e.target.value);
                    setEditableWeekNumber(e.target.value);
                  }}
                    className="text-sm"
                    placeholder={nextDietChartNumber.toString()}
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs font-medium text-green-700">Duration (Days)</Label>
                  <Input
                    type="number"
                    min="1"
                    value={editableDayCount}
                    onChange={(e) => {
                      debugSetEditableDayCount(e.target.value);
                      setUserManuallySetDayCount(true);
                      console.log('User manually set day count:', e.target.value);
                    }}
                    className="text-sm"
                    placeholder={numberOfDays}
                  />
                </div>
              </div>
              
              <p className="text-xs text-muted-foreground">
                These details will be included in the PDF and can be customized as needed
              </p>
            </div>
          </Card>

          <div className="flex flex-wrap gap-2 justify-between items-center">
            <div className="flex gap-2">
              {isEditMode ? (
                <>
                  {editSource === 'draft' ? (
                    <>
                      <Button onClick={updateEditedPlan} variant="outline">
                        <Save className="h-4 w-4 mr-2" />
                        Save Draft
                      </Button>
                      <Button onClick={approveDraft} className="gradient-primary text-primary-foreground">
                        <CheckCircle2 className="h-4 w-4 mr-2" />
                        Approve as {getFullPlanName()}
                      </Button>
                    </>
                  ) : editSource === 'edit' ? (
                    <>
                      <Button onClick={updateExistingPlan} className="gradient-primary text-primary-foreground">
                        <Save className="h-4 w-4 mr-2" />
                        Save Changes
                      </Button>
                    </>
                  ) : editSource === 'reuse' ? (
                    <>
                      <Button onClick={saveReusedPlan} className="gradient-primary text-primary-foreground">
                        <CheckCircle2 className="h-4 w-4 mr-2" />
                        Save as {getFullPlanName()}
                      </Button>
                    </>
                  ) : editSource === 'template' ? (
                    <>
                      <Button onClick={saveReusedPlan} className="gradient-primary text-primary-foreground">
                        <CheckCircle2 className="h-4 w-4 mr-2" />
                        Save as {getFullPlanName()}
                      </Button>
                    </>
                  ) : (
                    <Button onClick={approvePlan} disabled={isApproving} className="gradient-primary text-primary-foreground">
                      {isApproving ? (
                        <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Approving...</>
                      ) : (
                        <><CheckCircle2 className="h-4 w-4 mr-2" />Approve & Save as {getFullPlanName()}</>
                      )}
                    </Button>
                  )}
                  <Button variant="outline" onClick={cancelEdit}>
                    <X className="h-4 w-4 mr-2" />
                    Cancel
                  </Button>
                </>
              ) : (
                <Button onClick={approvePlan} disabled={isApproving} className="gradient-primary text-primary-foreground">
                  {isApproving ? (
                    <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Approving...</>
                  ) : (
                    <><CheckCircle2 className="h-4 w-4 mr-2" />Approve & Save as {getFullPlanName()}</>
                  )}
                </Button>
              )}
            </div>
            
            <div className="flex gap-2">
              <Button onClick={generatePDF} className="gradient-primary text-primary-foreground">
                <Download className="h-4 w-4 mr-2" />
                Download PDF
              </Button>
              
              <Button 
                variant="outline" 
                onClick={() => {
                  if (!generatedPlan) {
                    toast.error('No diet plan to save as template');
                    return;
                  }
                  setShowTemplateDialog(true);
                  setTemplateName(`${generatedPlan.planName} Template`);
                  setTemplateDescription(generatedPlan.introMessage);
                }}
              >
                <BookTemplate className="h-4 w-4 mr-2" />
                Save as Template
              </Button>
              
              {!isEditMode && editSource !== 'draft' && editSource !== 'reuse' && (
                <>
                  <Button variant="outline" onClick={() => setShowDraftOptions(!showDraftOptions)}>
                    <Save className="h-4 w-4 mr-2" />
                    Save as Draft
                  </Button>
                  
                  {showDraftOptions && (
                    <div className="absolute right-0 mt-2 w-48 bg-white border rounded-lg shadow-lg z-10">
                      <div className="p-2">
                        <Button 
                          size="sm" 
                          onClick={saveAsDraft}
                          className="w-full justify-start"
                        >
                          <Save className="h-3 w-3 mr-2" />
                          Save as Draft
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
              
              <Button variant="outline" onClick={() => {
                setGeneratedPlan(null);
                setPlanHistory([]);
                setHasGeneratedPlan(false);
                sessionStorage.removeItem(DIET_PLAN_STORAGE_KEY);
                sessionStorage.removeItem(DIET_PLAN_CLIENT_KEY);
              }}>
                Generate New Plan
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Save as Template Dialog */}
      {showTemplateDialog && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <Card className="w-full max-w-md mx-4 p-6">
            <h3 className="text-lg font-semibold mb-4">Save as Template</h3>
            
            <div className="space-y-4">
              <div>
                <Label className="text-sm font-medium">Template Name *</Label>
                <Input 
                  value={templateName} 
                  onChange={e => setTemplateName(e.target.value)} 
                  placeholder="Enter template name"
                  className="mt-1"
                />
              </div>

              <div>
                <Label className="text-sm font-medium">Category</Label>
                <Select value={templateCategory} onValueChange={setTemplateCategory}>
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="General Wellness">General Wellness</SelectItem>
                    <SelectItem value="Weight Loss">Weight Loss</SelectItem>
                    <SelectItem value="Weight Gain">Weight Gain</SelectItem>
                    <SelectItem value="Muscle Building">Muscle Building</SelectItem>
                    <SelectItem value="Diabetes">Diabetes</SelectItem>
                    <SelectItem value="Heart Health">Heart Health</SelectItem>
                    <SelectItem value="Pregnancy">Pregnancy</SelectItem>
                    <SelectItem value="Kids">Kids</SelectItem>
                    <SelectItem value="Elderly">Elderly</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-sm font-medium">Description</Label>
                <Textarea 
                  value={templateDescription} 
                  onChange={e => setTemplateDescription(e.target.value)} 
                  placeholder="Brief description of this template"
                  rows={3}
                  className="mt-1"
                />
              </div>
            </div>

            <div className="flex gap-2 mt-6">
              <Button 
                variant="outline" 
                onClick={() => {
                  setShowTemplateDialog(false);
                  setTemplateName('');
                  setTemplateCategory('General Wellness');
                  setTemplateDescription('');
                }}
              >
                Cancel
              </Button>
              <Button 
                onClick={saveAsTemplate}
                disabled={!templateName.trim() || createTemplate.isPending}
                className="gradient-primary text-primary-foreground"
              >
                {createTemplate.isPending ? (
                  <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving...</>
                ) : (
                  <><BookTemplate className="h-4 w-4 mr-2" />Save Template</>
                )}
              </Button>
            </div>
          </Card>
        </div>
      )}
      {reuseModifiedPlanData && (
        <EditModifiedDietPlanDialog
          data={reuseModifiedPlanData}
          onClose={() => setReuseModifiedPlanData(null)}
        />
      )}
    </Card>
  </>
  );
};
