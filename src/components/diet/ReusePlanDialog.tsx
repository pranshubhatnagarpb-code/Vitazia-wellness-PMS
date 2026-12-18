import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Copy, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Client } from '@/hooks/useClients';
import { AIDietPlanGenerator } from './AIDietPlanGenerator';
import { EditModifiedDietPlanDialog, type ModifiedEditPlanData } from './EditModifiedDietPlanDialog';

interface Props {
  clients: Client[];
}

// Independent entry point for "copy a plan from one client onto another" —
// previously embedded inside AIDietPlanGenerator, pulled out since it's a
// different action from AI generation (per explicit product direction:
// these should be separate, not nested in the generator's box).
export const ReusePlanDialog = ({ clients }: Props) => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [targetClientId, setTargetClientId] = useState('');
  const [sourceClientId, setSourceClientId] = useState('');
  const [availablePlans, setAvailablePlans] = useState<any[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(false);
  // Stored as the exact, already-built editModeData prop shape (computed
  // once, here) rather than rebuilt inline in JSX — AIDietPlanGenerator's
  // restore effect keys off this object's identity, so a fresh object
  // literal on every render (e.g. a react-query window-focus refetch while
  // this dialog is open) would re-fire that effect and silently wipe any
  // edits made since, snapping the plan back to its original content.
  const [loadedPlan, setLoadedPlan] = useState<{ id: string; data: any; source: 'reuse'; clientId: string } | null>(null);
  const [modifiedData, setModifiedData] = useState<ModifiedEditPlanData | null>(null);

  const targetClient = clients.find((c) => c.id === targetClientId);

  const fetchAvailablePlans = async (clientId: string) => {
    if (!clientId) {
      setAvailablePlans([]);
      return;
    }
    setLoadingPlans(true);
    try {
      // 'approved' only covers a plan in the brief window after approval
      // and before publishing — usePublishDietPlan flips status to 'active'
      // on publish, which is the normal end state for any real, finished
      // plan. Only structured (ai_plan_data) plans are reusable here — a
      // raw-file-import/manual-grid plan has no planName/dayGroups to copy.
      const { data, error } = await supabase
        .from('diet_plans')
        .select('*')
        .eq('client_id', clientId)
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

  const handleSourceClientChange = (clientId: string) => {
    setSourceClientId(clientId);
    fetchAvailablePlans(clientId);
  };

  const handlePick = (plan: any) => {
    if (!targetClientId || !targetClient) {
      toast.error('Select a client to create this plan for first.');
      return;
    }
    const planData = plan.ai_plan_data;

    if (planData?.planFormat === 'modified') {
      setModifiedData({
        id: plan.id,
        client_id: targetClientId,
        clientName: targetClient.name,
        source: 'reuse',
        title: planData.modifiedTitle || 'MODIFIED DIET PLAN',
        mealSlots: planData.modifiedMealSlots || [],
        points: planData.modifiedPoints || [],
        notes: planData.modifiedNotes || '',
        startDate: planData.startDate || new Date().toISOString().slice(0, 10),
        weekNumber: undefined,
      });
      setOpen(false);
      return;
    }

    const sourcePlanName = planData.planName || plan.plan_name || 'Diet Plan';
    const updatedPlan = {
      ...planData,
      planName: sourcePlanName.replace(/for\s+.+$/, `for ${targetClient.name}`),
    };

    setLoadedPlan({ id: plan.id, data: { ...updatedPlan, clientId: targetClientId }, source: 'reuse', clientId: targetClientId });
    setOpen(false);
  };

  const resetAndClose = (isOpen: boolean) => {
    setOpen(isOpen);
    if (!isOpen) {
      setSourceClientId('');
      setAvailablePlans([]);
    }
  };

  return (
    <>
      <Card className="p-4 flex items-center justify-between gap-4">
        <div>
          <h3 className="font-semibold">Reuse a Previous Plan</h3>
          <p className="text-sm text-muted-foreground">Copy an existing plan from one client onto another.</p>
        </div>
        <Button variant="outline" onClick={() => setOpen(true)}>
          <Copy className="h-4 w-4 mr-2" />
          Reuse Diet Plan
        </Button>
      </Card>

      <Dialog open={open} onOpenChange={resetAndClose}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Reuse Diet Plan from Another Client</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Create Plan For *</Label>
              <Select value={targetClientId} onValueChange={setTargetClientId}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose the client to create the plan for" />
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

            <div className="space-y-2">
              <Label>Copy From Client *</Label>
              <Select value={sourceClientId} onValueChange={handleSourceClientChange}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose a client to copy a diet plan from" />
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
                      onClick={() => handlePick(plan)}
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

            {!loadingPlans && sourceClientId && availablePlans.length === 0 && (
              <div className="text-center py-4 text-muted-foreground">
                No approved diet plans found for this client
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {loadedPlan && (
        <Dialog open onOpenChange={(isOpen) => { if (!isOpen) setLoadedPlan(null); }}>
          <DialogContent className="max-w-7xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Reuse & Edit Plan</DialogTitle>
            </DialogHeader>
            <AIDietPlanGenerator
              clients={clients}
              editModeData={loadedPlan}
              onClose={() => {
                setLoadedPlan(null);
                queryClient.invalidateQueries({ queryKey: ['diet_plans'] });
              }}
            />
          </DialogContent>
        </Dialog>
      )}

      {modifiedData && (
        <EditModifiedDietPlanDialog
          data={modifiedData}
          onClose={() => {
            setModifiedData(null);
            queryClient.invalidateQueries({ queryKey: ['diet_plans'] });
          }}
        />
      )}
    </>
  );
};
