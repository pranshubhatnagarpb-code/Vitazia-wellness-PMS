import { useState } from 'react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Home, ChevronRight, Download, Mail, Plus, Trash2, ClipboardList, FilePlus } from 'lucide-react';
import { useDietOptions, DietOption } from '@/hooks/useDietOptions';
import { useMealRecipeSummaries } from '@/hooks/useMealRecipes';
import { useActiveClients } from '@/hooks/useClients';
import { useCreateDietPlan, useCreateModifiedDietPlan } from '@/hooks/useDietPlans';
import { useDietChartTemplates } from '@/hooks/useDietChartTemplates';
import { toast } from 'sonner';
import { AIDietPlanGenerator } from '@/components/diet/AIDietPlanGenerator';
import { UseTemplateDialog } from '@/components/diet/UseTemplateDialog';
import { ReusePlanDialog } from '@/components/diet/ReusePlanDialog';
import { ImportDietPlanDialog } from '@/components/diet/ImportDietPlanDialog';
import { MealOptionCombobox } from '@/components/diet/MealOptionCombobox';
import { ModifiedDietPlanEditor, EMPTY_MODIFIED_PLAN_VALUE, type ModifiedPlanValue } from '@/components/diet/ModifiedDietPlanEditor';
import { parseModifiedDietPlanText } from '@/lib/dietPlanPdf';
import SavedDietPlans from '@/components/diet/SavedDietPlans';

interface DayPlan {
  id: string;
  day: string;
  week: string;
  breakfast: string;
  lunch: string;
  snacks: string;
  dinner: string;
  instructions: string;
}

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const weeks = ['Week 1', 'Week 2', 'Week 3', 'Week 4'];

const DietSection = () => {
  const [selectedClient, setSelectedClient] = useState('');
  const [planName, setPlanName] = useState('');
  const [generalInstructions, setGeneralInstructions] = useState('');
  const [dayPlans, setDayPlans] = useState<DayPlan[]>([
    {
      id: '1',
      day: 'Monday',
      week: 'Week 1',
      breakfast: '',
      lunch: '',
      snacks: '',
      dinner: '',
      instructions: '',
    },
  ]);

  const { data: dietOptions = [], isLoading: optionsLoading } = useDietOptions();
  const { data: mealRecipes = [] } = useMealRecipeSummaries();
  const { data: clients = [], isLoading: clientsLoading } = useActiveClients();
  const createDietPlan = useCreateDietPlan();

  // "Modified" diet plan — a flat list of meal time-slots + "Points to
  // remember", no day grid. Kept as a sibling mode to the tabular builder
  // above, rather than its own page, so staff pick the chart format once
  // per plan via the toggle below.
  const [planType, setPlanType] = useState<'tabular' | 'modified'>('tabular');
  const [modifiedClient, setModifiedClient] = useState('');
  const [modifiedPlanName, setModifiedPlanName] = useState('');
  const [modifiedStartDate, setModifiedStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [modifiedWeekNumber, setModifiedWeekNumber] = useState('');
  const [modifiedDayCount, setModifiedDayCount] = useState('');
  const [modifiedTemplateId, setModifiedTemplateId] = useState('');
  const [modifiedValue, setModifiedValue] = useState<ModifiedPlanValue>(EMPTY_MODIFIED_PLAN_VALUE);

  const { data: allTemplates = [] } = useDietChartTemplates();
  const modifiedTemplates = allTemplates.filter((t) => t.template_data.length === 0);
  const createModifiedPlan = useCreateModifiedDietPlan();

  const applyModifiedTemplate = (templateId: string) => {
    setModifiedTemplateId(templateId);
    if (!templateId) {
      setModifiedValue(EMPTY_MODIFIED_PLAN_VALUE);
      return;
    }
    const template = modifiedTemplates.find((t) => t.id === templateId);
    if (!template) return;
    const parsed = parseModifiedDietPlanText(template.instructions || '');
    setModifiedValue({ title: parsed.title, mealSlots: parsed.mealSlots, points: parsed.points, notes: parsed.notes });
  };

  const saveModifiedPlan = async () => {
    if (!modifiedClient) {
      toast.error('Please select a client');
      return;
    }
    // A plan with no meal slots is still valid as long as there's something
    // else to print — e.g. notes-only, which renders with the KYC/logo
    // header and no meal data instead of being blocked outright.
    if (modifiedValue.mealSlots.length === 0 && modifiedValue.points.length === 0 && !modifiedValue.notes.trim()) {
      toast.error('Add at least a meal time-slot or some notes');
      return;
    }
    const dayCount = parseInt(modifiedDayCount, 10);
    if (!Number.isFinite(dayCount) || dayCount <= 0) {
      toast.error('Enter how many days this plan covers');
      return;
    }
    try {
      await createModifiedPlan.mutateAsync({
        client_id: modifiedClient,
        start_date: modifiedStartDate,
        week_number: modifiedWeekNumber ? parseInt(modifiedWeekNumber, 10) : undefined,
        plan_name: modifiedPlanName,
        day_count: dayCount,
        title: modifiedValue.title,
        mealSlots: modifiedValue.mealSlots,
        points: modifiedValue.points,
        notes: modifiedValue.notes,
      });
      setModifiedClient('');
      setModifiedPlanName('');
      setModifiedWeekNumber('');
      setModifiedDayCount('');
      setModifiedTemplateId('');
      setModifiedValue(EMPTY_MODIFIED_PLAN_VALUE);
    } catch {
      // useCreateModifiedDietPlan already toasts the error
    }
  };

  const breakfastOptions = dietOptions.filter(opt => opt.meal_type === 'breakfast');
  const lunchOptions = dietOptions.filter(opt => opt.meal_type === 'lunch');
  const snacksOptions = dietOptions.filter(opt => opt.meal_type === 'snacks');
  const dinnerOptions = dietOptions.filter(opt => opt.meal_type === 'dinner');

  const addDayPlan = () => {
    const newPlan: DayPlan = {
      id: Date.now().toString(),
      day: 'Monday',
      week: 'Week 1',
      breakfast: '',
      lunch: '',
      snacks: '',
      dinner: '',
      instructions: '',
    };
    setDayPlans([...dayPlans, newPlan]);
  };

  const removeDayPlan = (id: string) => {
    if (dayPlans.length > 1) {
      setDayPlans(dayPlans.filter((plan) => plan.id !== id));
    }
  };

  const updateDayPlan = (id: string, field: keyof DayPlan, value: string) => {
    setDayPlans(
      dayPlans.map((plan) =>
        plan.id === id ? { ...plan, [field]: value } : plan
      )
    );
  };

  const calculateTotalCalories = (plan: DayPlan): number => {
    let total = 0;
    
    [plan.breakfast, plan.lunch, plan.snacks, plan.dinner].forEach((mealId) => {
      const meal = dietOptions.find((opt) => opt.id === mealId);
      if (meal) total += meal.calories;
    });
    
    return total;
  };

  const getMealName = (mealId: string, options: DietOption[]): string => {
    return options.find((opt) => opt.id === mealId)?.name || '-';
  };

  const getMealCalories = (mealId: string): number => {
    return dietOptions.find((opt) => opt.id === mealId)?.calories || 0;
  };

  const savePlan = async () => {
    if (!selectedClient || !planName) {
      toast.error('Please select client and enter plan name');
      return;
    }

    const days = dayPlans.map((plan, index) => ({
      day_label: `${plan.day} - ${plan.week}`,
      breakfast_option_id: plan.breakfast || null,
      lunch_option_id: plan.lunch || null,
      snacks_option_id: plan.snacks || null,
      dinner_option_id: plan.dinner || null,
      total_calories: calculateTotalCalories(plan),
      notes: plan.instructions,
      sort_order: index,
    }));

    await createDietPlan.mutateAsync({
      client_id: selectedClient,
      plan_name: planName,
      instructions: generalInstructions,
      days,
    });

    // Reset form
    setPlanName('');
    setGeneralInstructions('');
    setDayPlans([{
      id: '1',
      day: 'Monday',
      week: 'Week 1',
      breakfast: '',
      lunch: '',
      snacks: '',
      dinner: '',
      instructions: '',
    }]);
  };

  const generatePDF = () => {
    if (!selectedClient || !planName || dayPlans.some(p => !p.breakfast || !p.lunch || !p.snacks || !p.dinner)) {
      toast.error('Please fill all required fields');
      return;
    }

    const clientName = clients.find(c => c.id === selectedClient)?.name || '';
    
    let content = `
      <html>
        <head>
          <title>Diet Plan - ${clientName}</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 20px; }
            h1 { color: #00a896; }
            table { width: 100%; border-collapse: collapse; margin-top: 20px; }
            th, td { border: 1px solid #e2e8f0; padding: 12px; text-align: left; }
            th { background-color: #f0fdff; color: #0d7477; }
            .header { margin-bottom: 20px; }
            .instructions { font-style: italic; color: #64748b; }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>VITAZIA WELLNESS</h1>
            <h2>Diet Plan: ${planName}</h2>
            <p><strong>Client:</strong> ${clientName}</p>
            <p><strong>Generated:</strong> ${new Date().toLocaleDateString()}</p>
            ${generalInstructions ? `<p><strong>Instructions:</strong> ${generalInstructions}</p>` : ''}
          </div>
          <table>
            <thead>
              <tr>
                <th>Day/Week</th>
                <th>Breakfast</th>
                <th>Lunch</th>
                <th>Snacks</th>
                <th>Dinner</th>
                <th>Calories</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              ${dayPlans.map(plan => `
                <tr>
                  <td>${plan.day} - ${plan.week}</td>
                  <td>${getMealName(plan.breakfast, breakfastOptions)} (${getMealCalories(plan.breakfast)} kcal)</td>
                  <td>${getMealName(plan.lunch, lunchOptions)} (${getMealCalories(plan.lunch)} kcal)</td>
                  <td>${getMealName(plan.snacks, snacksOptions)} (${getMealCalories(plan.snacks)} kcal)</td>
                  <td>${getMealName(plan.dinner, dinnerOptions)} (${getMealCalories(plan.dinner)} kcal)</td>
                  <td><strong>${calculateTotalCalories(plan)} kcal</strong></td>
                  <td class="instructions">${plan.instructions || '-'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          <p style="margin-top: 30px; color: #64748b;">
            © 2026 Vitazia Wellness. This nutrition plan is personalized and should be followed as advised.
          </p>
        </body>
      </html>
    `;

    const printWindow = window.open('', '_blank');
    if (printWindow) {
      printWindow.document.write(content);
      printWindow.document.close();
      printWindow.print();
    }

    toast.success('PDF generated successfully!');
  };

  const sendEmail = () => {
    if (!selectedClient || !planName) {
      toast.error('Please select client and enter plan name');
      return;
    }

    const client = clients.find(c => c.id === selectedClient);
    const clientEmail = client?.email || '';
    const subject = encodeURIComponent(`Nutrition Plan: ${planName} - Vitazia Wellness`);
    const body = encodeURIComponent(`Dear ${client?.name || 'Client'},\n\nPlease find attached your personalized nutrition plan: ${planName}\n\nBest regards,\nDt. Shweta Nagar\nVitazia Wellness Team`);
    
    window.open(`mailto:${clientEmail}?subject=${subject}&body=${body}`);
    toast.success('Email client opened!');
  };

  if (optionsLoading || clientsLoading) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-muted-foreground mb-6">
        <Home className="h-4 w-4" />
        <ChevronRight className="h-4 w-4" />
        <span className="text-foreground font-medium">Diet Section</span>
      </div>

      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-foreground">Diet Section</h1>
      </div>

      <Tabs defaultValue="create" className="space-y-6">
        <TabsList className="grid w-full max-w-md grid-cols-2">
          <TabsTrigger value="create" className="flex items-center gap-2">
            <FilePlus className="h-4 w-4" /> Create Plan
          </TabsTrigger>
          <TabsTrigger value="saved" className="flex items-center gap-2">
            <ClipboardList className="h-4 w-4" /> Saved Plans
          </TabsTrigger>
        </TabsList>

        <TabsContent value="create">
          <div className="flex items-center justify-between mb-6">
            <Tabs value={planType} onValueChange={(v) => setPlanType(v as 'tabular' | 'modified')}>
              <TabsList>
                <TabsTrigger value="tabular">Tabular</TabsTrigger>
                <TabsTrigger value="modified">Modified</TabsTrigger>
              </TabsList>
            </Tabs>
            <div className="flex gap-2">
              <ImportDietPlanDialog />
              {planType === 'tabular' && (
                <>
                  <Button variant="outline" onClick={generatePDF}>
                    <Download className="h-4 w-4 mr-2" />
                    Download PDF
                  </Button>
                  <Button variant="outline" onClick={sendEmail}>
                    <Mail className="h-4 w-4 mr-2" />
                    Email PDF
                  </Button>
                  <Button onClick={savePlan} disabled={createDietPlan.isPending} className="gradient-primary text-primary-foreground">
                    {createDietPlan.isPending ? 'Saving...' : 'Save Plan'}
                  </Button>
                </>
              )}
            </div>
          </div>

          {planType === 'modified' ? (
            <Card className="p-6 shadow-card space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-5 gap-6">
                <div className="space-y-2">
                  <Label>Select Client</Label>
                  <Select value={modifiedClient} onValueChange={setModifiedClient}>
                    <SelectTrigger>
                      <SelectValue placeholder="Choose a client" />
                    </SelectTrigger>
                    <SelectContent className="bg-popover z-50">
                      {clients.length === 0 ? (
                        <div className="px-4 py-3 text-sm text-muted-foreground">No clients yet. Add clients in Clients section first.</div>
                      ) : (
                        clients.map((client) => (
                          <SelectItem key={client.id} value={client.id}>
                            {client.name}
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Plan Name (optional)</Label>
                  <Input
                    value={modifiedPlanName}
                    onChange={(e) => setModifiedPlanName(e.target.value)}
                    placeholder="Auto (Diet Chart N)"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Start Date</Label>
                  <Input type="date" value={modifiedStartDate} onChange={(e) => setModifiedStartDate(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label>Week Number (optional)</Label>
                  <Input
                    type="number"
                    min="1"
                    value={modifiedWeekNumber}
                    onChange={(e) => setModifiedWeekNumber(e.target.value)}
                    placeholder="Auto"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Number of Days *</Label>
                  <Input
                    type="number"
                    min="1"
                    value={modifiedDayCount}
                    onChange={(e) => setModifiedDayCount(e.target.value)}
                    placeholder="e.g., 7"
                  />
                </div>
              </div>

              {modifiedTemplates.length > 0 && (
                <div className="space-y-2 max-w-md">
                  <Label>Start from Modified Template (optional)</Label>
                  <Select value={modifiedTemplateId} onValueChange={applyModifiedTemplate}>
                    <SelectTrigger>
                      <SelectValue placeholder="None — start blank" />
                    </SelectTrigger>
                    <SelectContent>
                      {modifiedTemplates.map((t) => (
                        <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <ModifiedDietPlanEditor key={modifiedTemplateId || 'blank'} value={modifiedValue} onChange={setModifiedValue} />

              <div className="flex justify-end">
                <Button onClick={saveModifiedPlan} disabled={createModifiedPlan.isPending || !modifiedDayCount} className="gradient-primary text-primary-foreground">
                  {createModifiedPlan.isPending ? 'Saving...' : 'Save Modified Plan'}
                </Button>
              </div>
            </Card>
          ) : (
            <>
          {/* Use Template / Reuse Plan — independent entry points, separate
              from AI generation below. */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
            <UseTemplateDialog clients={clients} />
            <ReusePlanDialog clients={clients} />
          </div>

          {/* AI Diet Plan Generator */}
          <AIDietPlanGenerator clients={clients} />

          {/* Client & Plan Info */}
          <Card className="p-6 mb-6 shadow-card">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-2">
                <Label htmlFor="client">Select Client</Label>
                <Select value={selectedClient} onValueChange={setSelectedClient}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a client" />
                  </SelectTrigger>
                  <SelectContent className="bg-popover z-50">
                    {clients.length === 0 ? (
                      <div className="px-4 py-3 text-sm text-muted-foreground">No clients yet. Add clients in Clients section first.</div>
                    ) : (
                      clients.map((client) => (
                        <SelectItem key={client.id} value={client.id}>
                          {client.name}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="planName">Plan Name</Label>
                <Input
                  id="planName"
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  placeholder="e.g., Weight Loss Plan - January"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="instructions">General Instructions</Label>
                <Input
                  id="instructions"
                  value={generalInstructions}
                  onChange={(e) => setGeneralInstructions(e.target.value)}
                  placeholder="e.g., Drink 8 glasses of water daily"
                />
              </div>
            </div>
          </Card>

          {/* Day Plans */}
          <div className="space-y-4">
            {dayPlans.map((plan, index) => (
              <Card key={plan.id} className="p-6 shadow-card animate-fade-in">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-semibold text-foreground">Day {index + 1}</h3>
                  {dayPlans.length > 1 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => removeDayPlan(plan.id)}
                      className="text-destructive hover:text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
                  <div className="space-y-2">
                    <Label>Day</Label>
                    <Select value={plan.day} onValueChange={(val) => updateDayPlan(plan.id, 'day', val)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {days.map((day) => (
                          <SelectItem key={day} value={day}>{day}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Week</Label>
                    <Select value={plan.week} onValueChange={(val) => updateDayPlan(plan.id, 'week', val)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {weeks.map((week) => (
                          <SelectItem key={week} value={week}>{week}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
                  <div className="space-y-2">
                    <Label>Breakfast</Label>
                    <MealOptionCombobox
                      mealType="breakfast"
                      placeholder="Select breakfast"
                      value={plan.breakfast}
                      onChange={(val) => updateDayPlan(plan.id, 'breakfast', val)}
                      options={breakfastOptions}
                      recipes={mealRecipes}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Lunch</Label>
                    <MealOptionCombobox
                      mealType="lunch"
                      placeholder="Select lunch"
                      value={plan.lunch}
                      onChange={(val) => updateDayPlan(plan.id, 'lunch', val)}
                      options={lunchOptions}
                      recipes={mealRecipes}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Snacks</Label>
                    <MealOptionCombobox
                      mealType="snacks"
                      placeholder="Select snacks"
                      value={plan.snacks}
                      onChange={(val) => updateDayPlan(plan.id, 'snacks', val)}
                      options={snacksOptions}
                      recipes={mealRecipes}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Dinner</Label>
                    <MealOptionCombobox
                      mealType="dinner"
                      placeholder="Select dinner"
                      value={plan.dinner}
                      onChange={(val) => updateDayPlan(plan.id, 'dinner', val)}
                      options={dinnerOptions}
                      recipes={mealRecipes}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <div className="space-y-2 flex-1 mr-4">
                    <Label>Instructions</Label>
                    <Textarea
                      value={plan.instructions}
                      onChange={(e) => updateDayPlan(plan.id, 'instructions', e.target.value)}
                      placeholder="Add any special instructions for this day..."
                      rows={2}
                    />
                  </div>
                  <div className="text-right">
                    <p className="text-sm text-muted-foreground">Total Calories</p>
                    <p className="text-2xl font-bold text-primary">
                      {calculateTotalCalories(plan)} kcal
                    </p>
                  </div>
                </div>
              </Card>
            ))}
          </div>

          <Button onClick={addDayPlan} className="mt-4 gradient-primary text-primary-foreground">
            <Plus className="h-4 w-4 mr-2" />
            Add Another Day
          </Button>
            </>
          )}
        </TabsContent>

        <TabsContent value="saved">
          <SavedDietPlans />
        </TabsContent>
      </Tabs>
    </DashboardLayout>
  );
};

export default DietSection;
