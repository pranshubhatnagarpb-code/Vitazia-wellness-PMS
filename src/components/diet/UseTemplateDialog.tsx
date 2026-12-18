import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { BookTemplate, Loader2, Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import { useDietChartTemplates, type DietChartTemplate } from '@/hooks/useDietChartTemplates';
import { convertTemplateToDietPlan } from '@/lib/dietTemplateUtils';
import { parseModifiedDietPlanText } from '@/lib/dietPlanPdf';
import { Client } from '@/hooks/useClients';
import { AIDietPlanGenerator } from './AIDietPlanGenerator';
import { EditModifiedDietPlanDialog, type ModifiedEditPlanData } from './EditModifiedDietPlanDialog';

interface Props {
  clients: Client[];
}

// Independent entry point for "start a new plan from a saved template" —
// previously a picker embedded inside AIDietPlanGenerator, pulled out since
// it's a different action from AI generation (per explicit product
// direction: these should be separate, not nested in the generator's box).
export const UseTemplateDialog = ({ clients }: Props) => {
  const queryClient = useQueryClient();
  const { data: templates = [], isLoading: loadingTemplates } = useDietChartTemplates();
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [search, setSearch] = useState('');
  // Stored as the exact, already-built editModeData prop shape (computed
  // once, here) rather than the raw template — AIDietPlanGenerator's restore
  // effect keys off this object's identity, so rebuilding it inline in JSX
  // on every render (e.g. on a react-query window-focus refetch while this
  // dialog is open) would re-fire that effect and silently wipe any edits
  // made since, snapping the plan back to the template's original content.
  const [loadedTemplate, setLoadedTemplate] = useState<{ id: string; data: any; source: 'template'; clientId: string } | null>(null);
  const [modifiedData, setModifiedData] = useState<ModifiedEditPlanData | null>(null);

  const selectedClient = clients.find((c) => c.id === clientId);

  const handlePick = (template: DietChartTemplate) => {
    if (!clientId || !selectedClient) {
      toast.error('Select a client to use this template for first.');
      return;
    }
    if (template.template_data.length === 0) {
      const parsed = parseModifiedDietPlanText(template.instructions || '');
      setModifiedData({
        id: template.id,
        client_id: clientId,
        clientName: selectedClient.name,
        source: 'reuse',
        title: parsed.title,
        mealSlots: parsed.mealSlots,
        points: parsed.points,
        notes: parsed.notes,
        startDate: new Date().toISOString().slice(0, 10),
        weekNumber: undefined,
      });
    } else {
      setLoadedTemplate({
        id: template.id,
        data: { ...convertTemplateToDietPlan(template), clientId },
        source: 'template',
        clientId,
      });
    }
    setOpen(false);
    setSearch('');
  };

  const filteredTemplates = templates.filter((t) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return t.name.toLowerCase().includes(q)
      || t.category.toLowerCase().includes(q)
      || (t.description?.toLowerCase().includes(q) ?? false);
  });

  return (
    <>
      <Card className="p-4 flex items-center justify-between gap-4">
        <div>
          <h3 className="font-semibold">Use Diet Chart Template</h3>
          <p className="text-sm text-muted-foreground">Start a new plan from a saved template.</p>
        </div>
        <Button variant="outline" onClick={() => setOpen(true)}>
          <BookTemplate className="h-4 w-4 mr-2" />
          Browse Templates
        </Button>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Choose Diet Chart Template</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Select Client *</Label>
              <Select value={clientId} onValueChange={setClientId}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose a client to use this template for" />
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

            {!loadingTemplates && templates.length > 0 && (
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search templates by name, category, or description..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-9"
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

            {!loadingTemplates && templates.length > 0 && (
              <div className="space-y-2">
                <Label>
                  Available Templates
                  {search.trim() && ` (${filteredTemplates.length} match${filteredTemplates.length === 1 ? '' : 'es'})`}
                </Label>
                <div className="border rounded-lg max-h-60 overflow-y-auto">
                  {filteredTemplates.length === 0 && (
                    <div className="p-3 text-sm text-muted-foreground text-center">
                      No templates match "{search}"
                    </div>
                  )}
                  {filteredTemplates.map((template) => (
                    <div
                      key={template.id}
                      className="p-3 border-b hover:bg-muted/50 cursor-pointer last:border-b-0"
                      onClick={() => handlePick(template)}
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
                          <Plus className="h-3 w-3 mr-1" />
                          Use Template
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {loadedTemplate && (
        <Dialog open onOpenChange={(isOpen) => { if (!isOpen) setLoadedTemplate(null); }}>
          <DialogContent className="max-w-7xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Use Template</DialogTitle>
            </DialogHeader>
            <AIDietPlanGenerator
              clients={clients}
              editModeData={loadedTemplate}
              onClose={() => {
                setLoadedTemplate(null);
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
