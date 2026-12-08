import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { DataTable } from '@/components/dashboard/DataTable';
import { Home, ChevronRight, Plus, Pencil, Trash2, Search, X, KeyRound, ShieldCheck, Eye } from 'lucide-react';
import { EnablePortalAccessDialog } from '@/components/clients/EnablePortalAccessDialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { useClients, useCreateClient, useUpdateClient, useDeleteClient, useClientsWithDietData, Client, ClientWithDietData } from '@/hooks/useClients';
import { calculateDietProgress, calculateExpiryStatus, getExpiryColorClasses } from '@/lib/clientDietUtils';
import { StatusDot } from '@/components/ui/StatusDot';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCreateBill } from '@/hooks/useBills';
import { useQueryClient } from '@tanstack/react-query';
import { ClientFormDialog } from '@/components/clients/ClientFormDialog';
import type { ClientFormSubmission } from '@/components/clients/ClientFormDialog';
import { useCreateBodyMeasurement } from '@/hooks/useBodyMeasurements';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

const Clients = () => {
  const navigate = useNavigate();
  const { data: clients = [], isLoading } = useClientsWithDietData();
  const createClient = useCreateClient();
  const updateClient = useUpdateClient();
  const deleteClient = useDeleteClient();
  const createBill = useCreateBill();
  const createBodyMeasurement = useCreateBodyMeasurement();
  const queryClient = useQueryClient();
  
  const [formOpen, setFormOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [clientToDelete, setClientToDelete] = useState<Client | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [expiryFilter, setExpiryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [portalDialogOpen, setPortalDialogOpen] = useState(false);
  const [portalClient, setPortalClient] = useState<Client | null>(null);

  const openPortalDialog = (client: Client) => {
    setPortalClient(client);
    setPortalDialogOpen(true);
  };

  const handleCreate = async ({ client, initialMeasurement }: ClientFormSubmission) => {
    try {
      // Create the client first
      const newClient = await createClient.mutateAsync(client as any);

      if (initialMeasurement) {
        await createBodyMeasurement.mutateAsync({
          client_id: newClient.id,
          measurement_date: initialMeasurement.measurement_date || newClient.created_at.split('T')[0],
          weight: initialMeasurement.weight ?? null,
          bmi: initialMeasurement.bmi ?? null,
          body_fat_percent: initialMeasurement.body_fat_percent ?? null,
          waist: initialMeasurement.waist ?? null,
          hip: initialMeasurement.hip ?? null,
          chest: initialMeasurement.chest ?? null,
          thigh: initialMeasurement.thigh ?? null,
          arm: initialMeasurement.arm ?? null,
          neck: initialMeasurement.neck ?? null,
          notes: initialMeasurement.notes ?? null,
        });
      }
      
      // Automatically create a bill if total fees > 0
      if (client.total_fees && client.total_fees > 0) {
        const billData = {
          client_id: newClient.id,
          amount: client.total_fees,
          due_date: client.service_start_date || new Date().toISOString().split('T')[0],
          service_name: 'Client Onboarding - Dietitian Services',
          status: client.total_receivables && client.total_receivables > 0 ? 'pending' : 'paid',
          paid_amount: client.total_fees - (client.total_receivables || 0),
          notes: 'Automatically generated bill during client onboarding',
        };
        
        await createBill.mutateAsync(billData);
        toast.success('Client and initial bill created successfully!');
      } else {
        toast.success('Client added successfully!');
      }
      
      setFormOpen(false);
    } catch (error) {
      // Error handled in hook
    }
  };

  const handleUpdate = async ({ client }: ClientFormSubmission) => {
    if (!editingClient) return;
    try {
      await updateClient.mutateAsync({ id: editingClient.id, ...(client as any) });
      
      // Check if billing information changed and create a new bill if needed
      const feesChanged = client.total_fees !== editingClient.total_fees;
      const receivablesChanged = client.total_receivables !== editingClient.total_receivables;
      
      if (feesChanged || receivablesChanged) {
        // Create a new bill entry if total fees > 0
        if (client.total_fees && client.total_fees > 0) {
          const billData = {
            client_id: editingClient.id,
            amount: client.total_fees,
            due_date: client.service_start_date || new Date().toISOString().split('T')[0],
            service_name: 'Updated Billing - Dietitian Services',
            status: client.total_receivables && client.total_receivables > 0 ? 'pending' : 'paid',
            paid_amount: client.total_fees - (client.total_receivables || 0),
            notes: 'Bill generated due to client billing information update',
          };
          
          await createBill.mutateAsync(billData);
          toast.success('Client updated and new bill created successfully!');
        } else {
          toast.success('Client updated successfully!');
        }
      } else {
        toast.success('Client updated successfully!');
      }
      
      setEditingClient(null);
      setFormOpen(false);
    } catch (error) {
      // Error handled in hook
    }
  };

  const handleDelete = async () => {
    if (!clientToDelete) return;
    try {
      await deleteClient.mutateAsync(clientToDelete.id);
      
      // Invalidate bills query to remove bills for deleted client
      queryClient.invalidateQueries({ queryKey: ['bills'] });
      
      toast.success('Client deleted successfully!');
      setClientToDelete(null);
      setDeleteDialogOpen(false);
    } catch (error) {
      // Error handled in hook
    }
  };

  const openEditDialog = (client: Client) => {
    setEditingClient(client);
    setFormOpen(true);
  };

  const openDeleteDialog = (client: Client) => {
    setClientToDelete(client);
    setDeleteDialogOpen(true);
  };

  // Filter clients based on search term, active/inactive status, and expiry status
  const filteredClients = useMemo(() => {
    const lowerSearchTerm = searchTerm.toLowerCase();
    return clients.filter(client => {
      const matchesSearch =
        client.name.toLowerCase().includes(lowerSearchTerm) ||
        client.client_code?.toLowerCase().includes(lowerSearchTerm) ||
        client.phone?.includes(searchTerm) ||
        client.email?.toLowerCase().includes(lowerSearchTerm) ||
        client.goal?.toLowerCase().includes(lowerSearchTerm) ||
        (client.is_active ? 'active' : 'inactive').includes(lowerSearchTerm);

      const matchesStatus =
        statusFilter === 'all' ||
        (statusFilter === 'active' && client.is_active) ||
        (statusFilter === 'inactive' && !client.is_active);

      return matchesSearch && matchesStatus;
    });
  }, [clients, searchTerm, statusFilter]);

  // Clear search function
  const clearSearch = () => {
    setSearchTerm('');
  };

  const columns = [
    {
      key: 'client_code',
      header: 'Client ID',
      render: (item: Client) => (
        <span className="font-mono text-xs text-muted-foreground">{item.client_code || '-'}</span>
      ),
    },
    {
      key: 'name',
      header: 'Name',
      render: (item: Client) => (
        <span 
          className="text-primary font-medium cursor-pointer hover:underline"
          onClick={() => openEditDialog(item)}
        >
          {item.name}
        </span>
      ),
    },
    { key: 'phone', header: 'Phone' },
    { 
      key: 'email', 
      header: 'Email',
      render: (item: Client) => (
        <div className="max-w-40 break-words">
          {item.email || '-'}
        </div>
      ),
    },
    {
      key: 'goal',
      header: 'Goal',
      render: (item: Client) => (
        <span className="capitalize">{item.goal?.replace('_', ' ') || '-'}</span>
      ),
    },
    {
      key: 'charts_progress',
      header: 'Charts Progress',
      render: (item: ClientWithDietData) => {
        const progress = calculateDietProgress(item);
        return (
          <span className="font-medium text-sm">
            {progress.display}
          </span>
        );
      },
    },
    {
      key: 'expiry_status',
      header: 'Expiry Status',
      render: (item: ClientWithDietData) => {
        const expiryStatus = calculateExpiryStatus(item);
        return (
          <div className="flex items-center gap-2">
            <StatusDot color={expiryStatus.color} size="lg" />
            <span className="text-xs text-muted-foreground">
              {expiryStatus.display}
            </span>
          </div>
        );
      },
    },
    {
      key: 'total_fees',
      header: 'Total Fees',
      render: (item: Client) => (
        <span className="font-medium">₹{(item.total_fees || 0).toLocaleString()}</span>
      ),
    },
    {
      key: 'total_receivables',
      header: 'Balance',
      render: (item: Client) => (
        <span className={`font-medium ${(item.total_receivables || 0) > 0 ? 'text-destructive' : 'text-green-600'}`}>
          ₹{(item.total_receivables || 0).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'is_active',
      header: 'Status',
      render: (item: Client) => (
        <Badge variant={item.is_active ? 'default' : 'secondary'}>
          {item.is_active ? 'active' : 'inactive'}
        </Badge>
      ),
    },
    {
      key: 'portal',
      header: 'Portal',
      render: (item: Client) => (
        <Button
          variant={item.portal_access_enabled ? 'outline' : 'secondary'}
          size="sm"
          onClick={() => openPortalDialog(item)}
          title={item.portal_access_enabled ? 'Reset portal password' : 'Enable portal access & set password'}
        >
          {item.portal_access_enabled ? (
            <><ShieldCheck className="h-3.5 w-3.5 mr-1 text-primary" /> Reset</>
          ) : (
            <><KeyRound className="h-3.5 w-3.5 mr-1" /> Enable</>
          )}
        </Button>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (item: Client) => (
        <div className="flex gap-2">
          <Button variant="ghost" size="icon" title="View details" onClick={() => navigate(`/clients/${item.id}`)}>
            <Eye className="h-4 w-4 text-primary" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => openEditDialog(item)}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => openDeleteDialog(item)}>
            <Trash2 className="h-4 w-4 text-destructive" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <DashboardLayout>
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-muted-foreground mb-6">
        <Home className="h-4 w-4" />
        <ChevronRight className="h-4 w-4" />
        <span className="text-foreground font-medium">Clients</span>
      </div>

      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-foreground">Clients</h1>
        <Button 
          className="gradient-primary text-primary-foreground"
          onClick={() => { setEditingClient(null); setFormOpen(true); }}
        >
          <Plus className="h-4 w-4 mr-2" />
          Add Client
        </Button>
      </div>

      {/* Search and Filter Bar */}
      <div className="mb-6 flex flex-col sm:flex-row gap-4">
        <div className="relative max-w-md flex-1">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            type="text"
            placeholder="Search clients by name, phone, email, goal, or status..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10 pr-10"
          />
          {searchTerm && (
            <Button
              variant="ghost"
              size="icon"
              onClick={clearSearch}
              className="absolute right-1 top-1/2 transform -translate-y-1/2 h-8 w-8"
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
        
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">Status:</span>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-28">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="inactive">Inactive</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">Plan expiry Filter:</span>
          <Select value={expiryFilter} onValueChange={setExpiryFilter}>
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="green">Green (&gt;2 days)</SelectItem>
              <SelectItem value="yellow">Yellow (2 days)</SelectItem>
              <SelectItem value="red">Red (1 day)</SelectItem>
              <SelectItem value="black">Black (expired)</SelectItem>
              <SelectItem value="grey">Grey (no plan)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-foreground">
            {searchTerm ? "Search Results" : "All Clients"}
          </h2>
          <p className="text-sm text-muted-foreground">
            {searchTerm ? "Clients matching your search criteria" : "List of all registered clients"} •
            Showing <span className="font-medium text-foreground">{filteredClients.length}</span>
            {filteredClients.length === 1 ? ' client' : ' clients'}
            {statusFilter !== 'all' && ` (${statusFilter})`}
            {expiryFilter !== 'all' && ` with ${expiryFilter} expiry status`}
          </p>
        </div>
      </div>

      <DataTable
        title=""
        tooltip=""
        columns={columns}
        data={filteredClients}
        emptyMessage={isLoading ? "Loading clients..." : searchTerm ? "No clients found matching your search" : "No clients found"}
      />

      <ClientFormDialog
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) setEditingClient(null); }}
        client={editingClient}
        onSubmit={editingClient ? handleUpdate : handleCreate}
         isLoading={createClient.isPending || updateClient.isPending || createBill.isPending || createBodyMeasurement.isPending}
      />

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Client</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete {clientToDelete?.name}? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <EnablePortalAccessDialog
        open={portalDialogOpen}
        onOpenChange={(open) => { setPortalDialogOpen(open); if (!open) setPortalClient(null); }}
        client={portalClient}
        onSuccess={() => queryClient.invalidateQueries({ queryKey: ['clients'] })}
      />
    </DashboardLayout>
  );
};

export default Clients;
