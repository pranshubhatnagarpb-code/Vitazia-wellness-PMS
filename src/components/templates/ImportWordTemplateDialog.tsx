import { useState } from 'react';
import * as mammoth from 'mammoth';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useCreateTemplate } from '@/hooks/useDietChartTemplates';

const CATEGORIES = ['Weight Loss', 'PCOD/PCOS', 'Diabetes', 'Thyroid', 'Muscle Gain', 'General Wellness', 'Pregnancy', 'Post Surgery'];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const ImportWordTemplateDialog = ({ open, onOpenChange }: Props) => {
  const createTemplate = useCreateTemplate();

  const [fileName, setFileName] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('General Wellness');
  const [description, setDescription] = useState('');
  const [notesText, setNotesText] = useState('');
  const [isReading, setIsReading] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const reset = () => {
    setFileName('');
    setName('');
    setCategory('General Wellness');
    setDescription('');
    setNotesText('');
  };

  const handleFile = async (file: File) => {
    reset();
    setFileName(file.name);
    setName(file.name.replace(/\.docx?$/i, ''));
    setIsReading(true);
    try {
      const buf = await file.arrayBuffer();
      const result = await mammoth.extractRawText({ arrayBuffer: buf });
      setNotesText(result.value.trim());
      if (result.messages.length > 0) {
        toast.warning('Some formatting may not have come through cleanly — review the text below before importing.');
      }
    } catch (e: any) {
      toast.error(`Failed to read Word document: ${e?.message || 'unknown error'}`);
    } finally {
      setIsReading(false);
    }
  };

  const handleImport = async () => {
    if (!name.trim() || !notesText.trim()) return;
    setIsImporting(true);
    try {
      await createTemplate.mutateAsync({
        name: name.trim(),
        category,
        description: description.trim() || `Imported from "${fileName}"`,
        template_data: [],
        instructions: notesText.trim(),
      });
      handleOpenChange(false);
    } catch {
      // useCreateTemplate already toasts the error
    } finally {
      setIsImporting(false);
    }
  };

  const handleOpenChange = (o: boolean) => {
    if (!o) reset();
    onOpenChange(o);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import Template from Word</DialogTitle>
          <DialogDescription>
            For text-based diet notes rather than a day/meal grid. The document's text is saved as this
            template's instructions — review and edit it below before importing. Only .docx is supported;
            if your file is an older .doc, save it as .docx from Word first.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label htmlFor="template-word-file">Word file (.docx)</Label>
            <Input
              id="template-word-file"
              type="file"
              accept=".docx"
              className="mt-2"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
              }}
            />
          </div>

          {isReading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Reading document…
            </div>
          )}

          {!isReading && fileName && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Template Name *</Label>
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., PCOS Diet Notes" />
                </div>
                <div className="space-y-2">
                  <Label>Category</Label>
                  <Select value={category} onValueChange={setCategory}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <Label>Description</Label>
                <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Brief description (optional)" />
              </div>

              <div className="space-y-2">
                <Label>Diet Notes (editable)</Label>
                <Textarea
                  value={notesText}
                  onChange={(e) => setNotesText(e.target.value)}
                  rows={14}
                  className="font-mono text-sm"
                />
              </div>
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => handleOpenChange(false)}>Close</Button>
          <Button onClick={handleImport} disabled={!fileName || isReading || isImporting || !name.trim() || !notesText.trim()}>
            {isImporting ? (
              <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Importing…</>
            ) : (
              'Import Template'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
