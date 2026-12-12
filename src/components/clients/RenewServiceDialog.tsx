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
import { useRenewClientService, useEditClientRenewal, type ServiceRenewal } from '@/hooks/useServiceRenewals';
import { useCreateBill } from '@/hooks/useBills';
import type { Client } from '@/hooks/useClients';

interface Props {
  client: Client;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When provided, the dialog edits this existing renewal instead of creating a new one. */
  renewal?: ServiceRenewal;
  /** Whether `renewal` is the most recent renewal for this client — editing only syncs the live client dates when true. */
  isLatestRenewal?: boolean;
}

const todayStr = () => new Date().toISOString().slice(0, 10);

const fmt = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export const RenewServiceDialog = ({ client, open, onOpenChange, renewal, isLatestRenewal }: Props) => {
  const { user } = useAuth();
  const renewService = useRenewClientService();
  const editRenewal = useEditClientRenewal();
  const createBill = useCreateBill();
  const isEdit = !!renewal;

  const [startDate, setStartDate] = useState(todayStr());
  const [durationMonths, setDurationMonths] = useState(
    client.service_duration_months ? String(client.service_duration_months) : ''
  );
  const [totalAmount, setTotalAmount] = useState('');
  const [amountPaid, setAmountPaid] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!open) return;
    if (renewal) {
      setStartDate(renewal.new_service_start_date);
      setDurationMonths(String(renewal.new_service_duration_months));
      setAmountPaid(renewal.amount_paid != null ? String(renewal.amount_paid) : '');
      setNotes(renewal.notes || '');
    } else {
      setStartDate(todayStr());
      setDurationMonths(client.service_duration_months ? String(client.service_duration_months) : '');
      setAmountPaid('');
      setNotes('');
    }
    setTotalAmount('');
  }, [open, renewal, client.service_duration_months]);

  const months = parseInt(durationMonths || '0');
  const previewEnd = (() => {
    if (!startDate || !months) return null;
    const d = new Date(startDate);
    d.setMonth(d.getMonth() + months);
    return d.toISOString().slice(0, 10);
  })();

  const amount = totalAmount ? parseFloat(totalAmount) : 0;
  const paid = amountPaid ? parseFloat(amountPaid) : 0;
  const balanceDue = amount > 0 ? Math.max(amount - paid, 0) : 0;

  const isPending = renewService.isPending || editRenewal.isPending || createBill.isPending;

  const handleSubmit = async () => {
    if (!startDate || !months) return;

    if (isEdit && renewal) {
      await editRenewal.mutateAsync({
        renewalId: renewal.id,
        clientId: client.id,
        newStartDate: startDate,
        newDurationMonths: months,
        amountPaid: amountPaid ? parseFloat(amountPaid) : null,
        notes: notes.trim() || null,
      });
      onOpenChange(false);
      return;
    }

    await renewService.mutateAsync({
      clientId: client.id,
      newStartDate: startDate,
      newDurationMonths: months,
      amountPaid: amountPaid ? parseFloat(amountPaid) : null,
      notes: notes.trim() || null,
      renewedByEmail: user?.email ?? null,
    });

    if (amount > 0) {
      await createBill.mutateAsync({
        client_id: client.id,
        amount,
        due_date: startDate,
        service_name: 'Service Renewal - Dietitian Services',
        status: paid >= amount ? 'paid' : 'pending',
        paid_amount: paid,
        notes: 'Automatically generated bill during service renewal',
      });
    }

    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit Renewal' : 'Renew Service'}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {!isEdit && (
            <div className="rounded-md border bg-muted/40 p-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Current status:</span>
                <span className="font-medium">{client.is_active ? 'Active' : 'Inactive'}</span>
              </div>
              <div className="flex justify-between mt-1">
                <span className="text-muted-foreground">Current end date:</span>
                <span className="font-medium">{fmt(client.service_end_date)}</span>
              </div>
            </div>
          )}

          {isEdit && !isLatestRenewal && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
              This is a past renewal, superseded by a later one. Editing it only corrects this history record — it won't change the client's current service dates.
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="new_start_date">{isEdit ? 'Start Date' : 'New Start Date'}</Label>
              <Input
                id="new_start_date"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new_duration_months">Duration (Months)</Label>
              <Input
                id="new_duration_months"
                type="number"
                min="1"
                value={durationMonths}
                onChange={(e) => setDurationMonths(e.target.value)}
                placeholder="e.g., 3"
              />
            </div>
          </div>

          {previewEnd && (
            <div className="rounded-md border bg-primary/5 p-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">{isEdit ? 'End date:' : 'New end date:'}</span>
                <span className="font-semibold text-primary">{fmt(previewEnd)}</span>
              </div>
            </div>
          )}

          {isEdit ? (
            <div className="space-y-2">
              <Label htmlFor="amount_paid">Amount Collected (₹, optional)</Label>
              <Input
                id="amount_paid"
                type="number"
                min="0"
                step="0.01"
                value={amountPaid}
                onChange={(e) => setAmountPaid(e.target.value)}
                placeholder="e.g., 15000"
              />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="total_amount">Total Amount (₹, optional)</Label>
                  <Input
                    id="total_amount"
                    type="number"
                    min="0"
                    step="0.01"
                    value={totalAmount}
                    onChange={(e) => setTotalAmount(e.target.value)}
                    placeholder="e.g., 15000"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="amount_paid">Amount Collected (₹)</Label>
                  <Input
                    id="amount_paid"
                    type="number"
                    min="0"
                    step="0.01"
                    value={amountPaid}
                    onChange={(e) => setAmountPaid(e.target.value)}
                    placeholder="e.g., 15000"
                  />
                </div>
              </div>

              {amount > 0 && (
                <div className="rounded-md border bg-muted/40 p-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Balance due:</span>
                    <span className={`font-medium ${balanceDue > 0 ? 'text-destructive' : 'text-green-600'}`}>
                      ₹{balanceDue.toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    A bill will be created in Bills Collection for ₹{amount.toLocaleString()}.
                  </p>
                </div>
              )}
            </>
          )}

          <div className="space-y-2">
            <Label htmlFor="renewal_notes">Notes (optional)</Label>
            <Textarea
              id="renewal_notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Anything worth noting about this renewal"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={!startDate || !months || isPending}>
            {isPending ? 'Saving…' : isEdit ? 'Save Changes' : 'Renew Service'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
