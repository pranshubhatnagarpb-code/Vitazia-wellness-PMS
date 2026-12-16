import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { parseModifiedDietPlanText, type ModifiedMealSlot } from '@/lib/dietPlanPdf';

export interface ModifiedPlanValue {
  title: string;
  mealSlots: ModifiedMealSlot[];
  points: string[];
  notes: string;
}

export const EMPTY_MODIFIED_PLAN_VALUE: ModifiedPlanValue = { title: '', mealSlots: [], points: [], notes: '' };

interface Props {
  value: ModifiedPlanValue;
  onChange: (value: ModifiedPlanValue) => void;
}

// Shared "Modified Diet Plan" authoring UI — a flat list of meal time-slots
// (label + time range + free-text description) plus a "Points to remember"
// list, with no day-by-day grid. Used both to type a plan/template from
// scratch and to review/edit text parsed from a pasted Word/PDF chart, so
// both paths produce the exact same shape (ai_plan_data.modifiedMealSlots /
// modifiedPoints, matching dietPlanPdf.ts and the PWA's own renderer).
export const ModifiedDietPlanEditor = ({ value, onChange }: Props) => {
  const [showPaste, setShowPaste] = useState(value.mealSlots.length === 0);
  const [rawText, setRawText] = useState('');
  // Kept as a local draft string, separate from value.points (an array) —
  // splitting on every keystroke would eat a blank line the instant it's
  // typed (Enter -> empty string -> filtered out), making it impossible to
  // start a new point. Only synced back into value.points on blur.
  const [pointsDraft, setPointsDraft] = useState(value.points.join('\n'));

  const handleParse = () => {
    const result = parseModifiedDietPlanText(rawText);
    if (result.mealSlots.length === 0 && result.points.length === 0 && !result.notes.trim()) {
      toast.error('Could not find any meal time-slots (e.g. "Breakfast (8:00-8:30)"), points, or notes in this text.');
      return;
    }
    onChange({ title: result.title, mealSlots: result.mealSlots, points: result.points, notes: result.notes });
    setPointsDraft(result.points.join('\n'));
    setShowPaste(false);
  };

  const updateSlot = (index: number, patch: Partial<ModifiedMealSlot>) => {
    onChange({ ...value, mealSlots: value.mealSlots.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  };

  const removeSlot = (index: number) => {
    onChange({ ...value, mealSlots: value.mealSlots.filter((_, i) => i !== index) });
  };

  const addSlot = () => {
    onChange({ ...value, mealSlots: [...value.mealSlots, { label: '', time: '', description: '' }] });
  };

  return (
    <div className="space-y-4">
      <Button type="button" variant="outline" size="sm" onClick={() => setShowPaste((s) => !s)}>
        {showPaste ? 'Hide paste box' : 'Paste from Word/PDF to auto-fill'}
      </Button>

      {showPaste && (
        <div className="space-y-2">
          <Label>Paste chart text</Label>
          <Textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            className="min-h-[220px] font-mono text-xs"
            placeholder={'MODIFIED DIET PLAN\n\nEarly morning (6:00-6:30)\n\nLuke warm water...\n\nBreak fast (8:00-8:30)\n\n...\n\nPoints to remember :\n1. - this diet is to be followed only for a week.'}
          />
          <Button type="button" variant="outline" onClick={handleParse} disabled={!rawText.trim()}>
            Parse Text
          </Button>
        </div>
      )}

      <div className="space-y-2">
        <Label>Plan Title</Label>
        <Input
          value={value.title}
          onChange={(e) => onChange({ ...value, title: e.target.value })}
          placeholder="MODIFIED DIET PLAN"
        />
      </div>

      <div className="space-y-2">
        <Label>Notes</Label>
        <Textarea
          value={value.notes}
          onChange={(e) => onChange({ ...value, notes: e.target.value })}
          className="min-h-[90px] text-sm"
          placeholder="General notes shown above the meal plan (e.g. instructions, dietary cautions) — prints even if no meal time-slots are added yet."
        />
      </div>

      <div className="space-y-2">
        <Label>Meal time-slots</Label>
        <ScrollArea className="h-72 rounded-md border p-3">
          <div className="space-y-4">
            {value.mealSlots.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-4">
                No meal time-slots yet — add one below or paste text above.
              </p>
            )}
            {value.mealSlots.map((slot, i) => (
              <div key={i} className="space-y-1 border-b pb-3 last:border-b-0">
                <div className="flex gap-2">
                  <Input
                    value={slot.label}
                    onChange={(e) => updateSlot(i, { label: e.target.value })}
                    className="flex-1"
                    placeholder="Meal label"
                  />
                  <Input
                    value={slot.time}
                    onChange={(e) => updateSlot(i, { time: e.target.value })}
                    className="w-40"
                    placeholder="Time range"
                  />
                  <Button type="button" variant="ghost" size="sm" onClick={() => removeSlot(i)}>
                    Remove
                  </Button>
                </div>
                <Textarea
                  value={slot.description}
                  onChange={(e) => updateSlot(i, { description: e.target.value })}
                  className="min-h-[60px] text-sm"
                  placeholder="Description"
                />
              </div>
            ))}
          </div>
        </ScrollArea>
        <Button type="button" variant="outline" size="sm" onClick={addSlot}>
          <Plus className="h-4 w-4 mr-1" /> Add meal time-slot
        </Button>
      </div>

      <div className="space-y-2">
        <Label>Points to remember (one per line)</Label>
        <Textarea
          value={pointsDraft}
          onChange={(e) => setPointsDraft(e.target.value)}
          onBlur={() => onChange({ ...value, points: pointsDraft.split('\n').map((p) => p.trim()).filter(Boolean) })}
          className="min-h-[120px] text-sm"
        />
      </div>
    </div>
  );
};
