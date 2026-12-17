import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Loader2, FileText } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  useReplaceDietPlanFile,
  useUploadDietPlanFile,
  useCopyDietPlanFileToPlan,
  getDietPlanFileSignedUrl,
  type DietPlanFile,
} from '@/hooks/useDietPlanFiles';

interface Props {
  plan: any;
  source: 'edit' | 'reuse';
  onClose: () => void;
}

// Plans created via the "Upload PDF" import tab have no structured data to
// edit (is_ai_generated: false, no ai_plan_data) — just an attached file.
// "Edit" replaces that file / its metadata in place; "Edit & Reuse" creates
// a new plan row with its own copy of the PDF (or a freshly chosen one),
// mirroring Edit/Edit & Reuse's in-place-vs-new-row split for every other
// diet plan format.
export const EditUploadedDietPlanDialog = ({ plan, source, onClose }: Props) => {
  const attachedFile: DietPlanFile | undefined = (plan.client_diet_plan_files as any[] | undefined)?.[0];

  const [startDate, setStartDate] = useState((plan.start_date || new Date().toISOString()).slice(0, 10));
  const [weekNumber, setWeekNumber] = useState(plan.week_number ? String(plan.week_number) : '');
  const [planName, setPlanName] = useState(source === 'edit' ? (plan.plan_name || '') : '');
  const [dayCount, setDayCount] = useState(plan.ai_plan_data?.editableDayCount ? String(plan.ai_plan_data.editableDayCount) : '');
  const [newFile, setNewFile] = useState<File | null>(null);
  const [publish, setPublish] = useState(source === 'edit' ? !!(attachedFile?.is_published ?? plan.is_published) : true);
  const [isSaving, setIsSaving] = useState(false);

  const replaceFile = useReplaceDietPlanFile();
  const uploadFile = useUploadDietPlanFile();
  const copyFile = useCopyDietPlanFileToPlan();
  const queryClient = useQueryClient();

  const handleViewCurrent = async () => {
    if (!attachedFile) return;
    try {
      const url = await getDietPlanFileSignedUrl(attachedFile.file_path);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (e: any) {
      toast.error('Failed to open PDF', { description: e.message });
    }
  };

  const applyPublishState = async (dietPlanId: string) => {
    const now = new Date().toISOString();
    if (publish) {
      const { data: userData } = await supabase.auth.getUser();
      await supabase
        .from('client_diet_plan_files')
        .update({ is_published: true, published_at: now, published_by: userData.user?.id ?? null })
        .eq('diet_plan_id', dietPlanId);
      await supabase.from('diet_plans').update({ is_published: true, published_at: now, status: 'active' }).eq('id', dietPlanId);
    } else {
      await supabase
        .from('client_diet_plan_files')
        .update({ is_published: false, published_at: null, published_by: null })
        .eq('diet_plan_id', dietPlanId);
      await supabase.from('diet_plans').update({ is_published: false, published_at: null }).eq('id', dietPlanId);
    }
  };

  const handleSave = async () => {
    const resolvedDayCount = parseInt(dayCount, 10);
    if (!Number.isFinite(resolvedDayCount) || resolvedDayCount <= 0) {
      toast.error('Enter how many days this PDF plan covers');
      return;
    }

    setIsSaving(true);
    try {
      if (source === 'edit') {
        const resolvedWeek = weekNumber ? parseInt(weekNumber, 10) : plan.week_number;
        const resolvedPlanName = planName.trim() || `Diet Chart ${resolvedWeek}`;

        const { error } = await supabase
          .from('diet_plans')
          .update({
            plan_name: resolvedPlanName,
            week_number: resolvedWeek,
            start_date: startDate,
            ai_plan_data: { ...(plan.ai_plan_data || {}), editableDayCount: String(resolvedDayCount) },
            updated_at: new Date().toISOString(),
          })
          .eq('id', plan.id);
        if (error) throw error;

        if (newFile) {
          if (attachedFile) {
            await replaceFile.mutateAsync({ existing: attachedFile, newFile });
          } else {
            await uploadFile.mutateAsync({
              clientId: plan.client_id,
              dietPlanId: plan.id,
              file: newFile,
              clientName: plan.clients?.name,
              client: plan.clients,
              date: startDate,
            });
          }
        }

        await applyPublishState(plan.id);
        toast.success('Diet plan updated successfully');
      } else {
        let resolvedWeek = weekNumber ? parseInt(weekNumber, 10) : undefined;
        if (!resolvedWeek || !Number.isFinite(resolvedWeek) || resolvedWeek <= 0) {
          const { count } = await supabase
            .from('diet_plans')
            .select('*', { count: 'exact', head: true })
            .eq('client_id', plan.client_id);
          resolvedWeek = (count || 0) + 1;
        }
        const resolvedPlanName = planName.trim() || `Diet Chart ${resolvedWeek}`;

        const { data: newPlan, error } = await supabase
          .from('diet_plans')
          .insert({
            client_id: plan.client_id,
            plan_name: resolvedPlanName,
            week_number: resolvedWeek,
            status: 'approved',
            is_ai_generated: false,
            ai_plan_data: { editableDayCount: String(resolvedDayCount) },
            start_date: startDate,
          })
          .select()
          .single();
        if (error) throw error;

        if (newFile) {
          await uploadFile.mutateAsync({
            clientId: plan.client_id,
            dietPlanId: newPlan.id,
            file: newFile,
            clientName: plan.clients?.name,
            client: plan.clients,
            date: startDate,
          });
        } else if (attachedFile) {
          await copyFile.mutateAsync({ existing: attachedFile, newDietPlanId: newPlan.id });
        }

        await applyPublishState(newPlan.id);
        toast.success('Diet plan reused and saved as a new plan');
      }

      queryClient.invalidateQueries({ queryKey: ['diet_plans'] });
      queryClient.invalidateQueries({ queryKey: ['clients-with-diet-data'] });
      onClose();
    } catch (e: any) {
      toast.error('Failed to save diet plan', { description: e.message });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{source === 'edit' ? 'Edit Uploaded Diet Plan' : 'Edit & Reuse Uploaded Diet Plan'}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Client: <span className="font-medium text-foreground">{plan.clients?.name || 'Unknown'}</span>
          </p>

          {attachedFile && (
            <div className="flex items-center justify-between rounded-md border p-3 text-sm">
              <span className="flex items-center gap-2 truncate">
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{attachedFile.file_name}</span>
              </span>
              <Button variant="outline" size="sm" onClick={handleViewCurrent}>View current</Button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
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
          </div>
          <div className="grid grid-cols-2 gap-4">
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

          <div className="space-y-2">
            <Label htmlFor="replace-pdf">
              {source === 'edit' ? 'Replace PDF (optional)' : 'PDF for the new plan (optional — reuses the current file if left empty)'}
            </Label>
            <Input
              id="replace-pdf"
              type="file"
              accept="application/pdf"
              onChange={(e) => setNewFile(e.target.files?.[0] ?? null)}
            />
            {newFile && <p className="text-sm text-muted-foreground">Selected: <strong>{newFile.name}</strong></p>}
          </div>

          <div className="flex items-center gap-2">
            <Checkbox id="publish-uploaded" checked={publish} onCheckedChange={(c) => setPublish(!!c)} />
            <Label htmlFor="publish-uploaded" className="font-normal cursor-pointer">
              Published — visible to client in their portal
            </Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={isSaving || !dayCount}>
            {isSaving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            {source === 'edit' ? 'Save Changes' : 'Save as New Plan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
