import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { ModifiedDietPlanEditor, type ModifiedPlanValue } from './ModifiedDietPlanEditor';
import { useCreateModifiedDietPlan, useUpdateModifiedDietPlan } from '@/hooks/useDietPlans';

export interface ModifiedEditPlanData {
  id: string;
  client_id: string;
  clientName: string;
  source: 'edit' | 'reuse';
  planName?: string;
  title: string;
  mealSlots: { label: string; time: string; description: string }[];
  points: string[];
  notes?: string;
  startDate: string;
  weekNumber?: number;
  dayCount?: number;
}

interface Props {
  data: ModifiedEditPlanData;
  onClose: () => void;
}

// Modified-format plans have no day grid, so they can't go through
// AIDietPlanGenerator's tabular editing flow — this is their equivalent of
// updateExistingPlan/saveReusedPlan, built on the same ModifiedDietPlanEditor
// used to author them in Diet Section / Templates.
export const EditModifiedDietPlanDialog = ({ data, onClose }: Props) => {
  const [value, setValue] = useState<ModifiedPlanValue>({ title: data.title, mealSlots: data.mealSlots, points: data.points, notes: data.notes || '' });
  const [startDate, setStartDate] = useState(data.startDate.slice(0, 10));
  const [weekNumber, setWeekNumber] = useState(data.weekNumber ? String(data.weekNumber) : '');
  const [planName, setPlanName] = useState(data.source === 'edit' ? (data.planName || '') : '');
  const [dayCount, setDayCount] = useState(data.dayCount ? String(data.dayCount) : '');

  const updatePlan = useUpdateModifiedDietPlan();
  const createPlan = useCreateModifiedDietPlan();
  const isSaving = updatePlan.isPending || createPlan.isPending;

  const handleSave = async () => {
    // A plan with no meal slots is valid as long as there's something else
    // to show (e.g. notes-only) — print the KYC/logo header with just the
    // notes instead of blocking the save outright.
    if (value.mealSlots.length === 0 && value.points.length === 0 && !value.notes.trim()) {
      toast.error('Add at least a meal time-slot or some notes before saving.');
      return;
    }
    const resolvedDayCount = parseInt(dayCount, 10);
    if (!Number.isFinite(resolvedDayCount) || resolvedDayCount <= 0) {
      toast.error('Enter how many days this plan covers');
      return;
    }
    try {
      if (data.source === 'edit') {
        await updatePlan.mutateAsync({
          plan_id: data.id,
          start_date: startDate,
          week_number: weekNumber ? parseInt(weekNumber, 10) : undefined,
          plan_name: planName,
          day_count: resolvedDayCount,
          title: value.title,
          mealSlots: value.mealSlots,
          points: value.points,
          notes: value.notes,
        });
      } else {
        await createPlan.mutateAsync({
          client_id: data.client_id,
          start_date: startDate,
          week_number: weekNumber ? parseInt(weekNumber, 10) : undefined,
          plan_name: planName,
          day_count: resolvedDayCount,
          title: value.title,
          mealSlots: value.mealSlots,
          points: value.points,
          notes: value.notes,
        });
      }
      onClose();
    } catch {
      // mutation hooks already surface a toast on error
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{data.source === 'edit' ? 'Edit Modified Diet Plan' : 'Edit & Reuse Modified Diet Plan'}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Client: <span className="font-medium text-foreground">{data.clientName}</span>
          </p>
          <div className="grid grid-cols-4 gap-4">
            <div className="space-y-2">
              <Label>Plan Name</Label>
              <Input
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                placeholder="Auto (Diet Chart N)"
              />
            </div>
            <div className="space-y-2">
              <Label>Start Date</Label>
              <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Week Number</Label>
              <Input
                type="number"
                min={1}
                value={weekNumber}
                onChange={(e) => setWeekNumber(e.target.value)}
                placeholder="Auto"
              />
            </div>
            <div className="space-y-2">
              <Label>Number of Days *</Label>
              <Input
                type="number"
                min={1}
                value={dayCount}
                onChange={(e) => setDayCount(e.target.value)}
                placeholder="e.g., 7"
              />
            </div>
          </div>
          <ModifiedDietPlanEditor value={value} onChange={setValue} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={isSaving || !dayCount}>
            {isSaving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            {data.source === 'edit' ? 'Save Changes' : 'Save as New Plan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
