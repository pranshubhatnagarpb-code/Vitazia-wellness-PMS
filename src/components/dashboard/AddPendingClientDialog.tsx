import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useActiveClients } from '@/hooks/useClients';
import { useAddPendingClient } from '@/hooks/useDashboardData';

// Lets staff manually flag a client in the Dashboard's Pending List for a
// reason the automatic rule (diet plan due soon / meeting today) doesn't
// capture — e.g. "waiting on a callback", "blood report follow-up".
export const AddPendingClientDialog = () => {
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [note, setNote] = useState('');

  const { data: clients = [] } = useActiveClients();
  const addPendingClient = useAddPendingClient();

  useEffect(() => {
    if (!open) return;
    setClientId('');
    setNote('');
  }, [open]);

  const handleSubmit = () => {
    if (!clientId) return;
    addPendingClient.mutate(
      { clientId, note: note.trim() || undefined },
      { onSuccess: () => setOpen(false) }
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 text-xs text-primary hover:text-primary/80 hover:bg-primary/5 px-2">
          <Plus className="h-3.5 w-3.5 mr-1" /> Add
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add to Pending List</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 mt-2">
          <div className="space-y-2">
            <Label>Client *</Label>
            <Select value={clientId} onValueChange={setClientId}>
              <SelectTrigger>
                <SelectValue placeholder="Select client" />
              </SelectTrigger>
              <SelectContent>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Reason (optional)</Label>
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g., Waiting on callback"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={!clientId || addPendingClient.isPending}>
            {addPendingClient.isPending ? 'Adding...' : 'Add'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
