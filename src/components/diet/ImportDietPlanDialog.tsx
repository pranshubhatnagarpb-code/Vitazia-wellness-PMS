import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import Papa from 'papaparse';
import { format } from 'date-fns';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Checkbox } from '@/components/ui/checkbox';
import { FileUp, Loader2, FileText } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { useActiveClients } from '@/hooks/useClients';
import { useUploadDietPlanFile } from '@/hooks/useDietPlanFiles';
import { parseModifiedDietPlanText, type ModifiedMealSlot } from '@/lib/dietPlanPdf';

// ---------------------------------------------------------------------------
// Parsing — same "column A = day label, every other header = meal period"
// layout as the diet-chart template importer, except column A here holds a
// combined "<date> - <day name>" cell per row (e.g. "2nd Nov - Monday")
// rather than a generic day label, since this imports one specific client's
// already-finalized chart rather than a reusable template.
// ---------------------------------------------------------------------------

interface ParsedMeal {
  period: string;
  time: string;
  foodPlan: string;
  notes: string;
}

interface ParsedRow {
  dateLabel: string;
  dayName: string;
  meals: ParsedMeal[];
}

// A trailing "Note: ..." in a cell (on its own line or inline) is split out,
// matching the existing template importer's convention.
const NOTE_RE = /\s*\n?\s*note\s*:\s*/i;
function splitMealCell(raw: unknown): { meal: string; notes: string } {
  if (raw === null || raw === undefined || raw === '') return { meal: '', notes: '' };
  const text = String(raw).trim();
  const match = text.match(NOTE_RE);
  if (match && match.index !== undefined) {
    return { meal: text.slice(0, match.index).trim(), notes: text.slice(match.index + match[0].length).trim() };
  }
  return { meal: text, notes: '' };
}

// A header like "Breakfast - 08:00 AM" splits into period "Breakfast" and
// time "08:00 AM"; no dash keeps the whole thing as the period with no time.
function headerToPeriodAndTime(header: string): { period: string; time: string } {
  const h = header.trim();
  const idx = h.lastIndexOf('-');
  if (idx > 0) return { period: h.slice(0, idx).trim(), time: h.slice(idx + 1).trim() };
  return { period: h, time: '' };
}

// A date-day cell like "2nd Nov - Monday" (or the date and day on two lines
// within the same cell) splits into the date text and the weekday name.
function parseDateDayCell(raw: unknown): { dateLabel: string; dayName: string } {
  const text = String(raw ?? '').trim().replace(/\n/g, ' - ');
  if (!text) return { dateLabel: '', dayName: '' };
  const idx = text.lastIndexOf('-');
  if (idx > 0) {
    const dateLabel = text.slice(0, idx).trim();
    const dayRaw = text.slice(idx + 1).trim();
    const dayName = dayRaw ? dayRaw[0].toUpperCase() + dayRaw.slice(1).toLowerCase() : '';
    return { dateLabel, dayName };
  }
  return { dateLabel: text, dayName: '' };
}

function parseRows2D(raw: unknown[][]): { periods: { period: string; time: string }[]; rows: ParsedRow[] } {
  if (raw.length === 0) return { periods: [], rows: [] };
  const header = raw[0] as unknown[];
  const periodCols: { col: number; period: string; time: string }[] = [];
  for (let col = 1; col < header.length; col++) {
    const h = header[col];
    if (h !== null && h !== undefined && String(h).trim() !== '') {
      periodCols.push({ col, ...headerToPeriodAndTime(String(h)) });
    }
  }
  if (periodCols.length === 0) return { periods: [], rows: [] };

  const rows: ParsedRow[] = [];
  for (let r = 1; r < raw.length; r++) {
    const row = (raw[r] ?? []) as unknown[];
    const dateDayVal = row[0];
    if (dateDayVal === null || dateDayVal === undefined || String(dateDayVal).trim() === '') break;
    const { dateLabel, dayName } = parseDateDayCell(dateDayVal);
    const meals: ParsedMeal[] = periodCols.map(({ col, period, time }) => {
      const { meal, notes } = splitMealCell(row[col]);
      return { period, time, foodPlan: meal, notes };
    });
    rows.push({ dateLabel, dayName, meals });
  }

  return { periods: periodCols.map(({ period, time }) => ({ period, time })), rows };
}

interface Props {
  trigger?: React.ReactNode;
}

export const ImportDietPlanDialog = ({ trigger }: Props) => {
  const { data: clients = [] } = useActiveClients();
  const uploadPdf = useUploadDietPlanFile();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [startDate, setStartDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [weekNumber, setWeekNumber] = useState('');
  const [fileName, setFileName] = useState('');
  const [periods, setPeriods] = useState<{ period: string; time: string }[]>([]);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [parseError, setParseError] = useState('');
  const [importing, setImporting] = useState(false);

  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [publishPdf, setPublishPdf] = useState(true);
  const [pdfImporting, setPdfImporting] = useState(false);

  const [modifiedRawText, setModifiedRawText] = useState('');
  const [modifiedTitle, setModifiedTitle] = useState('');
  const [modifiedSlots, setModifiedSlots] = useState<ModifiedMealSlot[]>([]);
  const [modifiedPointsText, setModifiedPointsText] = useState('');
  const [modifiedParsed, setModifiedParsed] = useState(false);
  const [importingModified, setImportingModified] = useState(false);

  const reset = () => {
    setClientId('');
    setStartDate(format(new Date(), 'yyyy-MM-dd'));
    setWeekNumber('');
    setFileName('');
    setPeriods([]);
    setRows([]);
    setParseError('');
    setPdfFile(null);
    setPublishPdf(true);
    setModifiedRawText('');
    setModifiedTitle('');
    setModifiedSlots([]);
    setModifiedPointsText('');
    setModifiedParsed(false);
  };

  const handleOpenChange = (o: boolean) => {
    if (!o) reset();
    setOpen(o);
  };

  const applyParsed = (result: { periods: { period: string; time: string }[]; rows: ParsedRow[] }) => {
    if (result.periods.length === 0 || result.rows.length === 0) {
      setPeriods([]);
      setRows([]);
      setParseError('Could not find any day rows / meal-period columns in this file.');
      return;
    }
    setPeriods(result.periods);
    setRows(result.rows);
    setParseError('');
  };

  const handleFile = async (file: File) => {
    setFileName(file.name);
    const ext = file.name.split('.').pop()?.toLowerCase();
    try {
      if (ext === 'csv') {
        Papa.parse(file, {
          header: false,
          skipEmptyLines: true,
          complete: (res) => applyParsed(parseRows2D(res.data as unknown[][])),
          error: (err) => setParseError(`CSV parse error: ${err.message}`),
        });
      } else if (ext === 'xlsx' || ext === 'xls') {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const raw2D = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null });
        applyParsed(parseRows2D(raw2D));
      } else {
        setParseError('Unsupported file type. Use CSV or Excel.');
      }
    } catch (e: any) {
      setParseError(`Failed to read file: ${e.message}`);
    }
  };

  const handleImport = async () => {
    if (!clientId) {
      toast.error('Select a client first');
      return;
    }
    if (rows.length === 0) {
      toast.error('No parsed days to import');
      return;
    }

    setImporting(true);
    try {
      const client = clients.find((c) => c.id === clientId);

      let resolvedWeekNumber = parseInt(weekNumber, 10);
      if (!Number.isFinite(resolvedWeekNumber) || resolvedWeekNumber <= 0) {
        const { count } = await supabase
          .from('diet_plans')
          .select('*', { count: 'exact', head: true })
          .eq('client_id', clientId);
        resolvedWeekNumber = (count || 0) + 1;
      }

      // Each parsed row is already one specific date, so it becomes its own
      // day group (label = that one day name, dates = that one date label)
      // rather than being merged with others — matching how the meal-time
      // grid expects one row per calendar date.
      const dayGroups = rows.map((row) => ({
        label: row.dayName || row.dateLabel,
        dates: row.dateLabel,
        meals: row.meals.map((m) => ({
          period: m.period,
          time: m.time,
          foodPlan: m.foodPlan,
          alternative: '',
          notes: m.notes,
          isManuallyAdded: false,
        })),
      }));

      const planName = `Diet Chart ${resolvedWeekNumber}`;

      const aiPlanData = {
        planName,
        introMessage: '',
        affirmations: [],
        dayGroups,
        servingSize: '',
        oilGuidelines: { cooking: { groupA: [], groupB: [] }, raw: [], deepFrying: [], note: '' },
        importantNotes: [],
        disclaimer: '',
        skinCareTips: '',
        hairCareTips: '',
        healthNotes: '',
        supplements: '',
        weeklyGroceryList: [],
        startDate,
        editableStartDate: startDate,
        editableWeekNumber: String(resolvedWeekNumber),
        editableDayCount: String(rows.length),
      };

      const { error } = await supabase.from('diet_plans').insert({
        client_id: clientId,
        plan_name: planName,
        week_number: resolvedWeekNumber,
        status: 'approved',
        is_ai_generated: true,
        ai_plan_data: aiPlanData as any,
        start_date: startDate,
      });
      if (error) throw error;

      queryClient.invalidateQueries({ queryKey: ['diet_plans'] });
      queryClient.invalidateQueries({ queryKey: ['clients-with-diet-data'] });

      toast.success(`Imported diet plan for ${client?.name || 'client'} (${rows.length} days)`);
      handleOpenChange(false);
    } catch (e: any) {
      toast.error('Failed to import diet plan', { description: e.message });
    } finally {
      setImporting(false);
    }
  };

  const handleParseModified = () => {
    const result = parseModifiedDietPlanText(modifiedRawText);
    if (result.mealSlots.length === 0) {
      toast.error('Could not find any meal time-slots (e.g. "Breakfast (8:00-8:30)") in this text.');
      return;
    }
    setModifiedTitle(result.title);
    setModifiedSlots(result.mealSlots);
    setModifiedPointsText(result.points.join('\n'));
    setModifiedParsed(true);
  };

  const updateModifiedSlot = (index: number, patch: Partial<ModifiedMealSlot>) => {
    setModifiedSlots((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  };

  const removeModifiedSlot = (index: number) => {
    setModifiedSlots((prev) => prev.filter((_, i) => i !== index));
  };

  const handleImportModified = async () => {
    if (!clientId) {
      toast.error('Select a client first');
      return;
    }
    if (modifiedSlots.length === 0) {
      toast.error('No parsed meal time-slots to import');
      return;
    }

    setImportingModified(true);
    try {
      const client = clients.find((c) => c.id === clientId);

      let resolvedWeekNumber = parseInt(weekNumber, 10);
      if (!Number.isFinite(resolvedWeekNumber) || resolvedWeekNumber <= 0) {
        const { count } = await supabase
          .from('diet_plans')
          .select('*', { count: 'exact', head: true })
          .eq('client_id', clientId);
        resolvedWeekNumber = (count || 0) + 1;
      }

      const planName = `Diet Chart ${resolvedWeekNumber}`;
      const points = modifiedPointsText.split('\n').map((p) => p.trim()).filter(Boolean);

      const aiPlanData = {
        planFormat: 'modified',
        planName,
        modifiedTitle: modifiedTitle || 'MODIFIED DIET PLAN',
        modifiedMealSlots: modifiedSlots,
        modifiedPoints: points,
        startDate,
        editableStartDate: startDate,
        editableWeekNumber: String(resolvedWeekNumber),
      };

      const { error } = await supabase.from('diet_plans').insert({
        client_id: clientId,
        plan_name: planName,
        week_number: resolvedWeekNumber,
        status: 'approved',
        is_ai_generated: true,
        ai_plan_data: aiPlanData as any,
        start_date: startDate,
      });
      if (error) throw error;

      queryClient.invalidateQueries({ queryKey: ['diet_plans'] });
      queryClient.invalidateQueries({ queryKey: ['clients-with-diet-data'] });

      toast.success(`Imported modified diet plan for ${client?.name || 'client'}`);
      handleOpenChange(false);
    } catch (e: any) {
      toast.error('Failed to import modified diet plan', { description: e.message });
    } finally {
      setImportingModified(false);
    }
  };

  const handlePdfUpload = async () => {
    if (!clientId) {
      toast.error('Select a client first');
      return;
    }
    if (!pdfFile) {
      toast.error('Choose a PDF file first');
      return;
    }

    setPdfImporting(true);
    try {
      const client = clients.find((c) => c.id === clientId);

      let resolvedWeekNumber = parseInt(weekNumber, 10);
      if (!Number.isFinite(resolvedWeekNumber) || resolvedWeekNumber <= 0) {
        const { count } = await supabase
          .from('diet_plans')
          .select('*', { count: 'exact', head: true })
          .eq('client_id', clientId);
        resolvedWeekNumber = (count || 0) + 1;
      }

      // Create a diet_plans row FIRST so the upload shows up in Saved Diet
      // Plans (which lists from diet_plans, not client_diet_plan_files) —
      // then attach the uploaded file to it via diet_plan_id.
      const { data: planRow, error: planErr } = await supabase
        .from('diet_plans')
        .insert({
          client_id: clientId,
          plan_name: `Diet Chart ${resolvedWeekNumber}`,
          week_number: resolvedWeekNumber,
          status: 'approved',
          is_ai_generated: false,
          start_date: startDate,
        })
        .select()
        .single();
      if (planErr) throw planErr;

      let uploaded;
      try {
        uploaded = await uploadPdf.mutateAsync({
          clientId,
          dietPlanId: planRow.id,
          file: pdfFile,
          clientName: client?.name,
          client,
          date: startDate,
        });
      } catch {
        return; // useUploadDietPlanFile already surfaced an error toast
      }

      if (publishPdf) {
        const now = new Date().toISOString();
        const { data: userData } = await supabase.auth.getUser();
        const { error: fileErr } = await supabase
          .from('client_diet_plan_files')
          .update({ is_published: true, published_at: now, published_by: userData.user?.id ?? null })
          .eq('id', uploaded.id);
        if (fileErr) {
          toast.error('PDF uploaded but could not be published', { description: fileErr.message });
        } else {
          const { error: publishPlanErr } = await supabase
            .from('diet_plans')
            .update({ is_published: true, published_at: now, status: 'active' })
            .eq('id', planRow.id);
          if (publishPlanErr) {
            toast.error('PDF published but plan status could not be updated', { description: publishPlanErr.message });
          }
        }
      }

      queryClient.invalidateQueries({ queryKey: ['diet_plans'] });
      queryClient.invalidateQueries({ queryKey: ['clients-with-diet-data'] });

      toast.success(`Imported PDF diet plan for ${client?.name || 'client'}`);
      handleOpenChange(false);
    } catch (e: any) {
      toast.error('Failed to import PDF diet plan', { description: e.message });
    } finally {
      setPdfImporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {trigger || (
          <Button variant="outline">
            <FileUp className="h-4 w-4 mr-2" /> Import Diet Plan
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import Diet Plan (without AI)</DialogTitle>
          <DialogDescription>
            Bring in an already-built diet chart for one client, no AI generation involved.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label>Client *</Label>
          <Select value={clientId} onValueChange={setClientId}>
            <SelectTrigger className="sm:w-80"><SelectValue placeholder="Select client" /></SelectTrigger>
            <SelectContent>
              {clients.map((c) => (
                <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Tabs defaultValue="sheet" className="mt-2">
          <TabsList>
            <TabsTrigger value="sheet">Excel / CSV</TabsTrigger>
            <TabsTrigger value="modified">Modified Diet Plan</TabsTrigger>
            <TabsTrigger value="pdf">Upload PDF</TabsTrigger>
          </TabsList>

          <TabsContent value="sheet" className="space-y-4 mt-4">
            <p className="text-sm text-muted-foreground">
              Column A holds "&lt;date&gt; - &lt;day&gt;" per row (e.g. "2nd Nov - Monday"), and every other column
              header is a meal period, optionally with a time after a dash (e.g. "Breakfast - 08:00 AM"). This gets
              parsed into the same editable plan format the rest of the app uses.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Start Date</Label>
                <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Week Number (optional)</Label>
                <Input
                  type="number"
                  min="1"
                  value={weekNumber}
                  onChange={(e) => setWeekNumber(e.target.value)}
                  placeholder="Auto"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="diet-plan-file">Excel file (.xlsx / .xls / .csv)</Label>
              <Input
                id="diet-plan-file"
                type="file"
                accept=".csv,.xlsx,.xls"
                className="mt-2"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFile(f);
                }}
              />
              {fileName && <p className="text-sm text-muted-foreground mt-2">Loaded: <strong>{fileName}</strong></p>}
              {parseError && <p className="text-sm text-destructive mt-2">{parseError}</p>}
            </div>

            {rows.length > 0 && (
              <div>
                <p className="text-sm text-muted-foreground mb-2">
                  Parsed <strong>{rows.length}</strong> day{rows.length === 1 ? '' : 's'} × <strong>{periods.length}</strong> meal period{periods.length === 1 ? '' : 's'}
                </p>
                <ScrollArea className="h-80 rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date - Day</TableHead>
                        {periods.map((p, i) => (
                          <TableHead key={i}>{p.period}{p.time ? ` - ${p.time}` : ''}</TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((row, ri) => (
                        <TableRow key={ri}>
                          <TableCell className="font-medium whitespace-nowrap">
                            {row.dateLabel}{row.dayName ? ` - ${row.dayName}` : ''}
                          </TableCell>
                          {row.meals.map((m, mi) => (
                            <TableCell key={mi} className="max-w-xs truncate" title={m.foodPlan}>
                              {m.foodPlan || '-'}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </ScrollArea>
              </div>
            )}

            <DialogFooter>
              <Button variant="ghost" onClick={() => handleOpenChange(false)} disabled={importing}>Cancel</Button>
              <Button onClick={handleImport} disabled={importing || rows.length === 0 || !clientId}>
                {importing ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Importing...</> : 'Import Plan'}
              </Button>
            </DialogFooter>
          </TabsContent>

          <TabsContent value="modified" className="space-y-4 mt-4">
            <p className="text-sm text-muted-foreground">
              Paste the raw text of a "Modified Diet Plan" chart (copied straight out of the Word doc / PDF) — a flat
              list of meal time-slots like <strong>"Breakfast (8:00-8:30)"</strong> followed by a description, ending
              with a numbered <strong>"Points to remember"</strong> list. No day-by-day grid, unlike the regular diet
              plan format — both formats are supported side by side.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Start Date</Label>
                <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Week Number (optional)</Label>
                <Input
                  type="number"
                  min="1"
                  value={weekNumber}
                  onChange={(e) => setWeekNumber(e.target.value)}
                  placeholder="Auto"
                />
              </div>
            </div>

            {!modifiedParsed ? (
              <>
                <div className="space-y-2">
                  <Label>Paste chart text</Label>
                  <Textarea
                    value={modifiedRawText}
                    onChange={(e) => setModifiedRawText(e.target.value)}
                    className="min-h-[220px] font-mono text-xs"
                    placeholder={'MODIFIED DIET PLAN\n\nEarly morning (6:00-6:30)\n\nLuke warm water...\n\nBreak fast (8:00-8:30)\n\n...\n\nPoints to remember :\n1. - this diet is to be followed only for a week.'}
                  />
                </div>
                <Button type="button" variant="outline" onClick={handleParseModified} disabled={!modifiedRawText.trim()}>
                  Parse Text
                </Button>
              </>
            ) : (
              <>
                <div className="space-y-2">
                  <Label>Plan Title</Label>
                  <Input value={modifiedTitle} onChange={(e) => setModifiedTitle(e.target.value)} />
                </div>

                <ScrollArea className="h-72 rounded-md border p-3">
                  <div className="space-y-4">
                    {modifiedSlots.map((slot, i) => (
                      <div key={i} className="space-y-1 border-b pb-3 last:border-b-0">
                        <div className="flex gap-2">
                          <Input
                            value={slot.label}
                            onChange={(e) => updateModifiedSlot(i, { label: e.target.value })}
                            className="flex-1"
                            placeholder="Meal label"
                          />
                          <Input
                            value={slot.time}
                            onChange={(e) => updateModifiedSlot(i, { time: e.target.value })}
                            className="w-40"
                            placeholder="Time range"
                          />
                          <Button type="button" variant="ghost" size="sm" onClick={() => removeModifiedSlot(i)}>
                            Remove
                          </Button>
                        </div>
                        <Textarea
                          value={slot.description}
                          onChange={(e) => updateModifiedSlot(i, { description: e.target.value })}
                          className="min-h-[60px] text-sm"
                        />
                      </div>
                    ))}
                  </div>
                </ScrollArea>

                <div className="space-y-2">
                  <Label>Points to remember (one per line)</Label>
                  <Textarea
                    value={modifiedPointsText}
                    onChange={(e) => setModifiedPointsText(e.target.value)}
                    className="min-h-[120px] text-sm"
                  />
                </div>

                <Button type="button" variant="ghost" size="sm" onClick={() => setModifiedParsed(false)}>
                  ← Re-parse from text
                </Button>
              </>
            )}

            <DialogFooter>
              <Button variant="ghost" onClick={() => handleOpenChange(false)} disabled={importingModified}>Cancel</Button>
              <Button onClick={handleImportModified} disabled={importingModified || !modifiedParsed || modifiedSlots.length === 0 || !clientId}>
                {importingModified ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Importing...</> : 'Import Modified Plan'}
              </Button>
            </DialogFooter>
          </TabsContent>

          <TabsContent value="pdf" className="space-y-4 mt-4">
            <p className="text-sm text-muted-foreground">
              Attach a ready-made PDF as this client's diet chart file — it's stored and served exactly as-is, with no
              parsing, so it works for any layout. This also creates a plan entry in Saved Diet Plans (so it's listed
              there like any other chart) and is what the client's portal app shows under their diet plan.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Start Date</Label>
                <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Week Number (optional)</Label>
                <Input
                  type="number"
                  min="1"
                  value={weekNumber}
                  onChange={(e) => setWeekNumber(e.target.value)}
                  placeholder="Auto"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="diet-plan-pdf">PDF file</Label>
              <Input
                id="diet-plan-pdf"
                type="file"
                accept="application/pdf"
                className="mt-2"
                onChange={(e) => setPdfFile(e.target.files?.[0] ?? null)}
              />
              {pdfFile && <p className="text-sm text-muted-foreground mt-2">Selected: <strong>{pdfFile.name}</strong></p>}
            </div>

            <div className="flex items-center gap-2">
              <Checkbox id="publish-pdf" checked={publishPdf} onCheckedChange={(c) => setPublishPdf(!!c)} />
              <Label htmlFor="publish-pdf" className="font-normal cursor-pointer">
                Publish immediately so the client can see it in their portal
              </Label>
            </div>

            <DialogFooter>
              <Button variant="ghost" onClick={() => handleOpenChange(false)} disabled={pdfImporting}>Cancel</Button>
              <Button onClick={handlePdfUpload} disabled={pdfImporting || !pdfFile || !clientId}>
                {pdfImporting ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Uploading...</> : <><FileText className="h-4 w-4 mr-2" />Upload PDF</>}
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};
