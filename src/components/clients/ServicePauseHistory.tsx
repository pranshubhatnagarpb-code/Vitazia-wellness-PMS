import { useState } from 'react';
import { PauseCircle, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useClientPauses, type ServicePause } from '@/hooks/useServicePauses';
import { PauseServiceDialog } from './PauseServiceDialog';
import type { Client } from '@/hooks/useClients';

const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const fmtDateTime = (d: string) =>
  new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export const ServicePauseHistory = ({ client }: { client: Client }) => {
  const { data: pauses = [], isLoading } = useClientPauses(client.id);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [editingPause, setEditingPause] = useState<ServicePause | null>(null);

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4 space-y-4">
          <div className="flex items-center justify-between">
            <CardHeader className="p-0"><CardTitle className="text-sm">Pauses</CardTitle></CardHeader>
            <Button size="sm" variant="outline" onClick={() => setPauseOpen(true)}>
              <PauseCircle className="h-4 w-4 mr-1" />
              Add Pause
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <div>
              <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Total Paused Days</p>
              <p className="text-sm font-medium">{client.service_paused_days ?? 0}</p>
            </div>
            <div>
              <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Last Pause Start</p>
              <p className="text-sm">{fmtDate(client.pause_start_date)}</p>
            </div>
            <div>
              <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Last Pause End</p>
              <p className="text-sm">{fmtDate(client.pause_end_date)}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4">
          <CardHeader className="p-0 pb-3"><CardTitle className="text-sm">Pause History</CardTitle></CardHeader>

          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : pauses.length === 0 ? (
            <p className="text-sm text-muted-foreground">No pauses recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {pauses.map((p) => (
                <div key={p.id} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-medium">
                      {fmtDate(p.pause_start_date)} → {fmtDate(p.pause_end_date)}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">{fmtDateTime(p.added_at)}</span>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6"
                        onClick={() => setEditingPause(p)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {p.pause_duration_days} day(s)
                    {p.added_by_email && <> · Added by {p.added_by_email}</>}
                    {p.new_service_paused_days != null && <> · Total paused days after: {p.new_service_paused_days}</>}
                  </div>
                  {p.notes && <p className="mt-1.5 text-xs text-foreground">{p.notes}</p>}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <PauseServiceDialog client={client} open={pauseOpen} onOpenChange={setPauseOpen} />

      {editingPause && (
        <PauseServiceDialog
          client={client}
          open={!!editingPause}
          onOpenChange={(open) => { if (!open) setEditingPause(null); }}
          pause={editingPause}
        />
      )}
    </div>
  );
};
