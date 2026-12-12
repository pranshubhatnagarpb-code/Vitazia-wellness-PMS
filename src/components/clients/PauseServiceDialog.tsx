import { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { useAddClientPause, useEditClientPause, type ServicePause } from '@/hooks/useServicePauses';
import type { Client } from '@/hooks/useClients';

interface Props {
  client: Client;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When provided, the dialog edits this existing pause instead of adding a new one. */
  pause?: ServicePause;
}

const todayStr = () => new Date().toISOString().slice(0, 10);

const fmt = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export const PauseServiceDialog = ({ client, open, onOpenChange, pause }: Props) => {
  const { user } = useAuth();
  const addPause = useAddClientPause();
  const editPause = useEditClientPause();
  const isEdit = !!pause;

  const [pauseStartDate, setPauseStartDate] = useState(todayStr());
  const [durationDays, setDurationDays] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!open) return;
    if (pause) {
      setPauseStartDate(pause.pause_start_date);
      setDurationDays(String(pause.pause_duration_days));
      setNotes(pause.notes || '');
    } else {
      setPauseStartDate(todayStr());
      setDurationDays('');
      setNotes('');
    }
  }, [open, pause]);

  const days = parseInt(durationDays || '0');
  const previewPauseEnd = (() => {
    if (!pauseStartDate || !days) return null;
    const d = new Date(pauseStartDate);
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  })();

  const delta = isEdit && pause ? days - pause.pause_duration_days : days;
  const previewTotalPausedDays = (client.service_paused_days ?? 0) + (delta || 0);
  const previewNewServiceEnd = (() => {
    if (!client.service_end_date || !delta) return null;
    const d = new Date(client.service_end_date);
    d.setDate(d.getDate() + delta);
    return d.toISOString().slice(0, 10);
  })();

  const isPending = addPause.isPending || editPause.isPending;

  const handleSubmit = async () => {
    if (!pauseStartDate || !days) return;

    if (isEdit && pause) {
      await editPause.mutateAsync({
        pauseId: pause.id,
        clientId: client.id,
        pauseStartDate,
        pauseDurationDays: days,
        notes: notes.trim() || null,
      });
      onOpenChange(false);
      return;
    }

    await addPause.mutateAsync({
      clientId: client.id,
      pauseStartDate,
      pauseDurationDays: days,
      notes: notes.trim() || null,
      addedByEmail: user?.email ?? null,
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit Pause' : 'Add Pause'}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-md border bg-muted/40 p-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Current service end date:</span>
              <span className="font-medium">{fmt(client.service_end_date)}</span>
            </div>
            <div className="flex justify-between mt-1">
              <span className="text-muted-foreground">Total paused days so far:</span>
              <span className="font-medium">{client.service_paused_days ?? 0}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="pause_start_date">Pause Start Date</Label>
              <Input
                id="pause_start_date"
                type="date"
                value={pauseStartDate}
                onChange={(e) => setPauseStartDate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pause_duration_days">Duration (Days)</Label>
              <Input
                id="pause_duration_days"
                type="number"
                min="1"
                value={durationDays}
                onChange={(e) => setDurationDays(e.target.value)}
                placeholder="e.g., 7"
              />
            </div>
          </div>

          {previewPauseEnd && (
            <div className="rounded-md border bg-primary/5 p-3 text-sm space-y-1">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Pause ends:</span>
                <span className="font-semibold text-primary">{fmt(previewPauseEnd)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">New total paused days:</span>
                <span className="font-semibold text-primary">{previewTotalPausedDays}</span>
              </div>
              {previewNewServiceEnd && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">New service end date:</span>
                  <span className="font-semibold text-primary">{fmt(previewNewServiceEnd)}</span>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="pause_notes">Notes (optional)</Label>
            <Textarea
              id="pause_notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Reason for this pause"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={!pauseStartDate || !days || isPending}>
            {isPending ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Pause'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
