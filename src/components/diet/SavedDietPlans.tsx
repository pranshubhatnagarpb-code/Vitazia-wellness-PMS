import React, { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Eye, Trash2, Download, Search, Calendar, User, Copy, Loader2, Edit, Globe, EyeOff, Pencil } from 'lucide-react';
import { openDietPlanForPrint, buildDietPlanPreviewHtml } from '@/lib/dietPlanPdf';
import { useSavedDietPlans, useDeleteDietPlan, useRenameDietPlan } from '@/hooks/useDietPlans';
import { usePublishDietPlan, useUnpublishDietPlan, getDietPlanFileSignedUrl } from '@/hooks/useDietPlanFiles';
import { supabase } from '@/integrations/supabase/client';
import { format } from 'date-fns';
import { toast } from 'sonner';

// Import the AIDietPlanGenerator component
import { AIDietPlanGenerator } from './AIDietPlanGenerator';
import { EditModifiedDietPlanDialog, type ModifiedEditPlanData } from './EditModifiedDietPlanDialog';
import { EditUploadedDietPlanDialog } from './EditUploadedDietPlanDialog';

const SavedDietPlans = () => {
  const { data: plans = [], isLoading, refetch } = useSavedDietPlans();
  const deletePlan = useDeleteDietPlan();
  const renamePlan = useRenameDietPlan();
  const publishPlan = usePublishDietPlan();
  const unpublishPlan = useUnpublishDietPlan();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedPlan, setSelectedPlan] = useState<any>(null);
  const [isReusing, setIsReusing] = useState<string | null>(null);
  const [showAIGenerator, setShowAIGenerator] = useState(false);
  const [editPlanData, setEditPlanData] = useState<{ id: string; data: any; source: 'draft' | 'reuse' | 'edit'; clientId?: string } | null>(null);
  const [editModifiedPlan, setEditModifiedPlan] = useState<ModifiedEditPlanData | null>(null);
  const [editUploadedPlan, setEditUploadedPlan] = useState<{ plan: any; source: 'edit' | 'reuse' } | null>(null);
  const [renamingPlan, setRenamingPlan] = useState<{ id: string; name: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const handleStartRename = (plan: any) => {
    setRenamingPlan({ id: plan.id, name: plan.plan_name || '' });
    setRenameValue(plan.plan_name || '');
  };

  const handleConfirmRename = async () => {
    if (!renamingPlan) return;
    const trimmed = renameValue.trim();
    if (!trimmed) {
      toast.error('Plan name cannot be empty');
      return;
    }
    await renamePlan.mutateAsync({ planId: renamingPlan.id, planName: trimmed });
    setRenamingPlan(null);
  };

  // Fallback week numbers (for plans with no editableWeekNumber of their
  // own), keyed by plan id. Computed once per `plans` change rather than
  // per rendered card — the old getWeekNumber() re-filtered + re-sorted the
  // *entire* plans array from scratch for every single card, which is
  // O(n^2) over all 560+ plans and was slow enough to freeze the tab
  // (worse on weaker hardware, e.g. reported only on a Windows laptop,
  // never on a faster Mac) every time this list re-rendered.
  const fallbackWeekByPlanId = React.useMemo(() => {
    const byClient = new Map<string, any[]>();
    for (const p of plans) {
      const arr = byClient.get(p.client_id);
      if (arr) arr.push(p); else byClient.set(p.client_id, [p]);
    }
    const map = new Map<string, number>();
    for (const clientPlans of byClient.values()) {
      const sorted = [...clientPlans].sort((a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );
      sorted.forEach((p, idx) => map.set(p.id, idx + 1));
    }
    return map;
  }, [plans]);

  // Calculate week number based on client's diet chart count
  const getWeekNumber = (clientId: string, planId: string, plan: any) => {
    // First check if there's an edited week number in ai_plan_data
    if (plan.is_ai_generated && plan.ai_plan_data && plan.ai_plan_data.editableWeekNumber) {
      return parseInt(plan.ai_plan_data.editableWeekNumber);
    }
    // Fall back to calculated week number based on plan position
    return fallbackWeekByPlanId.get(planId) ?? 1;
  };

  // Get start date from AI plan data, database, or fall back to created_at
  const getStartDate = (plan: any) => {
    // First check if there's an edited start date in ai_plan_data
    if (plan.is_ai_generated && plan.ai_plan_data && plan.ai_plan_data.editableStartDate) {
      return new Date(plan.ai_plan_data.editableStartDate);
    }
    // Then check AI plan data startDate
    if (plan.is_ai_generated && plan.ai_plan_data && plan.ai_plan_data.startDate) {
      return new Date(plan.ai_plan_data.startDate);
    }
    // Then check if there's a start_date field in the database
    if (plan.start_date) {
      return new Date(plan.start_date);
    }
    // Fall back to created_at
    return new Date(plan.created_at);
  };

  // Get actual number of days from plan data
  const getDayCount = (plan: any) => {
    // First check if there's an edited day count in ai_plan_data — not
    // gated on is_ai_generated, since an "Upload PDF" plan (is_ai_generated:
    // false) still carries editableDayCount as its only source of a real
    // duration, having no dayGroups/diet_plan_days of its own.
    if (plan.ai_plan_data && plan.ai_plan_data.editableDayCount) {
      return parseInt(plan.ai_plan_data.editableDayCount);
    }
    
    // Then check diet_plan_days
    if (plan.diet_plan_days && plan.diet_plan_days.length > 0) {
      return plan.diet_plan_days.length;
    }
    
    // Then check AI plan data dayGroups
    if (plan.is_ai_generated && plan.ai_plan_data && plan.ai_plan_data.dayGroups) {
      // Count actual days from dayGroups labels
      // Labels like "Monday & Thursday" contain 2 days, "Wednesday" contains 1 day, etc.
      let totalDays = 0;
      
      plan.ai_plan_data.dayGroups.forEach((group: any) => {
        if (group.label) {
          // Count days in the label (split by " & ", " & ", ", ")
          const daysInLabel = group.label.split(/ & |, | &/).length;
          totalDays += daysInLabel;
        } else {
          totalDays += 1; // Default to 1 if no label
        }
      });
      
      return totalDays;
    }
    
    return 0;
  };

  // Get clients for AI generator
  const [clients, setClients] = useState<any[]>([]);
  
  React.useEffect(() => {
    const fetchClients = async () => {
      const { data } = await supabase.from('clients').select('*');
      setClients(data || []);
    };
    fetchClients();
  }, []);

  // Modified-format plans have no day grid, so AIDietPlanGenerator can't
  // edit them — route those into EditModifiedDietPlanDialog instead, using
  // the same ModifiedDietPlanEditor authoring UI they were created with.
  const openModifiedEditDialog = (plan: any, source: 'edit' | 'reuse') => {
    const ai = plan.ai_plan_data || {};
    setEditModifiedPlan({
      id: plan.id,
      client_id: plan.client_id,
      clientName: plan.clients?.name || 'Unknown',
      source,
      planName: plan.plan_name || '',
      title: ai.modifiedTitle || '',
      mealSlots: ai.modifiedMealSlots || [],
      points: ai.modifiedPoints || [],
      notes: ai.modifiedNotes || '',
      startDate: ai.editableStartDate || ai.startDate || plan.start_date || new Date().toISOString(),
      weekNumber: ai.editableWeekNumber ? parseInt(ai.editableWeekNumber, 10) : (plan.week_number || undefined),
      dayCount: ai.editableDayCount ? parseInt(ai.editableDayCount, 10) : undefined,
    });
  };

  const handleEditUploadedPlan = (plan: any, source: 'edit' | 'reuse') => {
    setEditUploadedPlan({ plan, source });
  };

  const handleEditPlan = (plan: any) => {
    if (!plan.is_ai_generated || !plan.ai_plan_data) {
      toast.error('Only AI-generated plans can be edited');
      return;
    }
    if (plan.ai_plan_data.planFormat === 'modified') {
      openModifiedEditDialog(plan, 'edit');
      return;
    }
    setEditPlanData({
      id: plan.id,
      data: {
        ...plan.ai_plan_data,
        clientId: plan.client_id, // Add client ID to the plan data
        dbPlanName: plan.plan_name, // Current saved name, so the Plan Name field restores correctly
      },
      // Drafts get the draft save/approve flow; an already-approved plan
      // gets edited and saved in place rather than being duplicated.
      source: plan.status === 'draft' ? 'draft' : 'edit',
      clientId: plan.client_id, // Add client ID at the top level
    });
    setShowAIGenerator(true);
  };

  const handleReusePlan = (plan: any) => {
    if (!plan.is_ai_generated || !plan.ai_plan_data) {
      toast.error('Only AI-generated plans can be reused');
      return;
    }
    if (plan.ai_plan_data.planFormat === 'modified') {
      openModifiedEditDialog(plan, 'reuse');
      return;
    }
    setEditPlanData({
      id: plan.id,
      data: {
        ...plan.ai_plan_data,
        clientId: plan.client_id, // Add client ID to the plan data
      },
      source: 'reuse',
      clientId: plan.client_id, // Add client ID at the top level
    });
    setShowAIGenerator(true);
  };

  const filtered = plans.filter((plan: any) => {
    const matchesSearch =
      plan.plan_name?.toLowerCase().includes(search.toLowerCase()) ||
      plan.clients?.name?.toLowerCase().includes(search.toLowerCase());
    const matchesStatus =
      statusFilter === 'all' ||
      (statusFilter === 'completed' && plan.status === 'approved') ||
      (statusFilter === 'draft' && plan.status === 'draft') ||
      (statusFilter === 'published' && plan.is_published === true) ||
      (statusFilter === 'unpublished' && !plan.is_published);
    return matchesSearch && matchesStatus;
  });

  const handleDelete = (id: string) => {
    if (confirm('Are you sure you want to delete this diet plan?')) {
      deletePlan.mutate(id);
    }
  };

  const handleDownloadPDF = async (plan: any) => {
    // Plans created from the "Upload PDF" import path (is_ai_generated:
    // false, no ai_plan_data) have an original file attached
    // (client_diet_plan_files) rather than structured data to regenerate a
    // PDF from — prefer opening that file as-is. AI-generated/modified
    // plans can ALSO pick up an attached file the moment they're published
    // (auto-generated by usePublishDietPlan), but that one must NOT be
    // preferred here — it uses an older, logo-less template, so those
    // plans should always regenerate fresh via openDietPlanForPrint below.
    const attachedFile = !plan.is_ai_generated
      ? (plan.client_diet_plan_files as any[] | undefined)?.[0]
      : undefined;
    if (attachedFile?.file_path) {
      try {
        const signedUrl = await getDietPlanFileSignedUrl(attachedFile.file_path);
        window.open(signedUrl, '_blank', 'noopener,noreferrer');
        return;
      } catch (e: any) {
        toast.error('Failed to open uploaded PDF', { description: e.message });
        return;
      }
    }
    await openDietPlanForPrint(plan);
    toast.success('PDF opened — use browser print / Save as PDF');
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Filters */}
      <Card className="p-4 shadow-card">
        <div className="flex flex-col md:flex-row gap-4">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search by plan name or client..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-10"
            />
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[180px]">
              <SelectValue placeholder="Filter by status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="published">Published (visible to client)</SelectItem>
              <SelectItem value="unpublished">Unpublished</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </Card>

      {/* Results Count */}
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Diet Plans</h2>
          <p className="text-sm text-muted-foreground">
            Showing <span className="font-medium text-foreground">{filtered.length}</span> 
            {filtered.length === 1 ? ' diet plan' : ' diet plans'}
            {statusFilter !== 'all' && ` with ${statusFilter} status`}
            {search && ` matching "${search}"`}
          </p>
        </div>
      </div>

      {/* Plans List */}
      {filtered.length === 0 ? (
        <Card className="p-12 text-center shadow-card">
          <p className="text-muted-foreground">No saved diet plans found.</p>
        </Card>
      ) : (
        <div className="grid gap-4">
          {filtered.map((plan: any) => (
            <Card key={plan.id} className="p-5 shadow-card hover:shadow-md transition-shadow">
              <div className="flex items-start justify-between">
                <div className="space-y-1">
                  <div className="flex items-center gap-3 flex-wrap">
                    <h3 className="font-semibold text-foreground text-lg">{plan.plan_name}</h3>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6 text-muted-foreground hover:text-primary"
                      onClick={() => handleStartRename(plan)}
                      title="Rename plan"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Badge variant={plan.status === 'approved' ? 'default' : 'secondary'}>
                      {plan.status === 'approved' ? 'Completed' : plan.status}
                    </Badge>
                    {plan.is_published ? (
                      <Badge className="bg-success hover:bg-success text-success-foreground gap-1">
                        <Globe className="h-3 w-3" /> Published
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="gap-1 text-muted-foreground">
                        <EyeOff className="h-3 w-3" /> Not published
                      </Badge>
                    )}
                    {/* is_ai_generated just means "has a structured ai_plan_data blob" — it's
                        true for manually-built, templated, and Modified plans too, not only
                        ones actually produced by the AI generator. ai_plan_data.aiGenerated is
                        the real marker, set only when content came back from generate-diet-plan. */}
                    {plan.is_ai_generated && plan.ai_plan_data?.aiGenerated && (
                      <Badge variant="outline" className="border-primary text-primary">AI Generated</Badge>
                    )}
                    {plan.ai_plan_data?.planFormat === 'modified' && (
                      <Badge variant="outline" className="border-amber-500 text-amber-600">Modified Diet Plan</Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-4 text-sm text-muted-foreground flex-wrap">
                    <span className="flex items-center gap-1"><User className="h-3.5 w-3.5" /> {plan.clients?.name || 'Unknown'}</span>
                    <span className="flex items-center gap-1"><Calendar className="h-3.5 w-3.5" /> Start: {format(getStartDate(plan), 'dd MMM yyyy')}</span>
                    <span>{getDayCount(plan)} days</span>
                    <span>Week {getWeekNumber(plan.client_id, plan.id, plan)}</span>
                    <span className="flex items-center gap-1 text-xs">Created: {format(new Date(plan.created_at), 'dd MMM yyyy')}</span>
                  </div>
                  {plan.instructions && (
                    <p className="text-sm text-muted-foreground mt-1 line-clamp-1">{plan.instructions}</p>
                  )}
                </div>
                <div className="flex flex-col gap-2 items-end">
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => setSelectedPlan(plan)}>
                      <Eye className="h-4 w-4 mr-1" /> View
                    </Button>
                  {plan.is_ai_generated && plan.ai_plan_data && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleEditPlan(plan)}
                        title={plan.status === 'draft' ? 'Edit this draft' : 'Edit this plan in place'}
                      >
                        <Edit className="h-4 w-4 mr-1" />
                        Edit
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleReusePlan(plan)}
                        title="Edit and reuse this plan"
                      >
                        <Copy className="h-4 w-4 mr-1" />
                        Edit & Reuse
                      </Button>
                    </>
                  )}
                  {!plan.is_ai_generated && (plan.client_diet_plan_files?.length ?? 0) > 0 && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleEditUploadedPlan(plan, 'edit')}
                        title="Edit this uploaded PDF plan in place"
                      >
                        <Edit className="h-4 w-4 mr-1" />
                        Edit
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleEditUploadedPlan(plan, 'reuse')}
                        title="Edit and reuse this uploaded PDF plan"
                      >
                        <Copy className="h-4 w-4 mr-1" />
                        Edit & Reuse
                      </Button>
                    </>
                  )}
                  {plan.is_published ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        if (confirm('Unpublish this diet chart? The client will no longer see it in the app.')) {
                          unpublishPlan.mutate({ planId: plan.id });
                        }
                      }}
                      disabled={unpublishPlan.isPending}
                      title="Hide from client app"
                    >
                      {unpublishPlan.isPending ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <EyeOff className="h-4 w-4 mr-1" />}
                      Unpublish
                    </Button>
                  ) : (
                    <Button
                      variant="default"
                      size="sm"
                      onClick={() => publishPlan.mutate({ planId: plan.id, plan })}
                      disabled={publishPlan.isPending}
                      title="Make visible in client app"
                    >
                      {publishPlan.isPending ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Globe className="h-4 w-4 mr-1" />}
                      Publish
                    </Button>
                  )}
                  <Button variant="outline" size="sm" onClick={() => handleDownloadPDF(plan)}>
                    <Download className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => handleDelete(plan.id)} className="text-destructive hover:text-destructive">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* View Plan Dialog — renders the exact same document Download produces,
          so reviewing here and downloading never show different content. */}
      <Dialog open={!!selectedPlan} onOpenChange={() => setSelectedPlan(null)}>
        <DialogContent className="max-w-5xl h-[90vh] flex flex-col p-0 gap-0">
          <DialogHeader className="px-6 py-4 border-b shrink-0">
            <DialogTitle>{selectedPlan?.plan_name}</DialogTitle>
          </DialogHeader>
          {selectedPlan && <PlanPreviewFrame plan={selectedPlan} />}
        </DialogContent>
      </Dialog>

      {/* AI Diet Plan Generator Dialog */}
      <Dialog open={showAIGenerator} onOpenChange={(open) => {
        setShowAIGenerator(open);
        if (!open) {
          setEditPlanData(null);
        }
      }}>
        <DialogContent className="max-w-7xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editPlanData?.source === 'draft' ? 'Edit Draft' :
               editPlanData?.source === 'edit' ? 'Edit Diet Plan' :
               editPlanData?.source === 'reuse' ? 'Reuse & Edit Plan' :
               'AI Diet Plan Generator'}
            </DialogTitle>
          </DialogHeader>
          {editPlanData && (
            <AIDietPlanGenerator 
              clients={clients}
              editModeData={editPlanData}
              onClose={() => {
                setShowAIGenerator(false);
                setEditPlanData(null);
                refetch(); // Refresh the plans list after editing
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Edit / Edit & Reuse dialog for Modified-format plans */}
      {editModifiedPlan && (
        <EditModifiedDietPlanDialog
          data={editModifiedPlan}
          onClose={() => {
            setEditModifiedPlan(null);
            refetch();
          }}
        />
      )}

      {/* Edit / Edit & Reuse dialog for raw-PDF-import plans */}
      {editUploadedPlan && (
        <EditUploadedDietPlanDialog
          plan={editUploadedPlan.plan}
          source={editUploadedPlan.source}
          onClose={() => {
            setEditUploadedPlan(null);
            refetch();
          }}
        />
      )}

      {/* Rename dialog — works the same for every plan type, since plan_name
          is a plain column shared by all of them. */}
      <Dialog open={!!renamingPlan} onOpenChange={(open) => { if (!open) setRenamingPlan(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Rename Plan</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            placeholder="Plan name"
            autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') handleConfirmRename(); }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenamingPlan(null)}>Cancel</Button>
            <Button onClick={handleConfirmRename} disabled={renamePlan.isPending}>
              {renamePlan.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

// Renders the plan exactly as Download would produce it — a raw-uploaded
// PDF is embedded as-is (same file Download opens); everything else is
// built through the same buildDietPlanPreviewHtml used by openDietPlanForPrint,
// so View and Download can never show different content again.
const PlanPreviewFrame = ({ plan }: { plan: any }) => {
  const [state, setState] = useState<{ kind: 'loading' } | { kind: 'pdf'; url: string } | { kind: 'html'; html: string } | { kind: 'error'; message: string }>({ kind: 'loading' });

  React.useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });

    const attachedFile = !plan.is_ai_generated
      ? (plan.client_diet_plan_files as any[] | undefined)?.[0]
      : undefined;

    (async () => {
      try {
        if (attachedFile?.file_path) {
          const signedUrl = await getDietPlanFileSignedUrl(attachedFile.file_path);
          if (!cancelled) setState({ kind: 'pdf', url: signedUrl });
          return;
        }
        const html = await buildDietPlanPreviewHtml(plan);
        if (cancelled) return;
        if (!html) {
          setState({ kind: 'error', message: 'This plan has no content to preview yet.' });
          return;
        }
        setState({ kind: 'html', html });
      } catch (e: any) {
        if (!cancelled) setState({ kind: 'error', message: e?.message || 'Failed to load preview' });
      }
    })();

    return () => { cancelled = true; };
  }, [plan.id]);

  if (state.kind === 'loading') {
    return (
      <div className="flex-1 flex items-center justify-center text-muted-foreground">
        <Loader2 className="h-5 w-5 mr-2 animate-spin" /> Loading preview...
      </div>
    );
  }

  if (state.kind === 'error') {
    return (
      <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm p-6 text-center">
        {state.message}
      </div>
    );
  }

  return (
    <iframe
      title="Diet plan preview"
      className="flex-1 w-full border-0"
      src={state.kind === 'pdf' ? state.url : undefined}
      srcDoc={state.kind === 'html' ? state.html : undefined}
    />
  );
};

export default SavedDietPlans;
