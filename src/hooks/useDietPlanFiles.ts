import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { generateDietPlanPdfBlob, calculateAge } from '@/lib/dietPlanPdf';
import { stampDietPlanPdfHeader } from '@/lib/pdfStamp';
import type { Client } from '@/hooks/useClients';

export interface DietPlanFile {
  id: string;
  client_id: string;
  diet_plan_id: string | null;
  file_name: string;
  file_path: string;
  mime_type: string | null;
  file_size: number | null;
  uploaded_by: string | null;
  created_at: string;
  is_published?: boolean;
  published_at?: string | null;
  published_by?: string | null;
}

const BUCKET = 'diet-plan-pdfs';

export const useClientDietPlanFiles = (clientId: string | undefined) => {
  return useQuery({
    queryKey: ['client_diet_plan_files', clientId],
    queryFn: async () => {
      if (!clientId) return [];
      const { data, error } = await supabase
        .from('client_diet_plan_files')
        .select('*')
        .eq('client_id', clientId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as DietPlanFile[];
    },
    enabled: !!clientId,
  });
};

export const usePlanDietPlanFiles = (planId: string | undefined) => {
  return useQuery({
    queryKey: ['client_diet_plan_files', 'plan', planId],
    queryFn: async () => {
      if (!planId) return [];
      const { data, error } = await supabase
        .from('client_diet_plan_files')
        .select('*')
        .eq('diet_plan_id', planId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as DietPlanFile[];
    },
    enabled: !!planId,
  });
};

export const useUploadDietPlanFile = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      clientId,
      dietPlanId,
      file,
      clientName,
      client,
      date,
    }: {
      clientId: string;
      dietPlanId?: string | null;
      file: File;
      clientName?: string;
      // Full client row + an optional date label — when provided, these
      // populate a "Client Details" (KYC) box on page 1, matching the one
      // shown on AI-generated diet plans. Omit to stamp logo/title only.
      client?: Client;
      date?: string | null;
    }) => {
      // Raw PDF uploads are otherwise stored and served byte-for-byte with
      // no parsing, so they'd never pick up the clinic logo/title the other
      // (regenerated) diet-plan PDFs get — stamp a branded header band onto
      // page 1 here, once, at upload time, so every later view/download of
      // this stored file already has it.
      let uploadBlob: Blob = file;
      const isPdf = (file.type || '').includes('pdf') || file.name.toLowerCase().endsWith('.pdf');
      if (isPdf) {
        try {
          const stamped = await stampDietPlanPdfHeader(await file.arrayBuffer(), {
            name: clientName || client?.name || 'Client',
            age: client?.date_of_birth ? calculateAge(client.date_of_birth) : null,
            gender: client?.gender ?? null,
            height: client?.height ?? null,
            weight: client?.weight ?? null,
            skinType: client?.skin_type ?? null,
            hairType: client?.hair_type ?? null,
            goal: client?.goal ?? null,
            dietPreference: client?.diet_preference ?? null,
            date: date ?? null,
          });
          uploadBlob = new Blob([new Uint8Array(stamped)], { type: 'application/pdf' });
        } catch {
          // Stamping can fail for unusual PDFs (encrypted, malformed, etc.)
          // — fall back to uploading the original file rather than blocking
          // the import.
        }
      }

      const safeName = file.name.replace(/[^\w.\-]+/g, '_');
      const path = `${clientId}/${Date.now()}_${safeName}`;
      const { error: upErr } = await supabase.storage
        .from(BUCKET)
        .upload(path, uploadBlob, { upsert: false, contentType: file.type || 'application/pdf' });
      if (upErr) throw upErr;

      const { data: userData } = await supabase.auth.getUser();
      const { data, error } = await supabase
        .from('client_diet_plan_files')
        .insert({
          client_id: clientId,
          diet_plan_id: dietPlanId ?? null,
          file_name: file.name,
          file_path: path,
          mime_type: file.type || 'application/pdf',
          file_size: uploadBlob.size,
          uploaded_by: userData.user?.id ?? null,
        })
        .select()
        .single();
      if (error) {
        await supabase.storage.from(BUCKET).remove([path]);
        throw error;
      }
      return data;
    },
    onSuccess: (row) => {
      qc.invalidateQueries({ queryKey: ['client_diet_plan_files', row.client_id] });
      if (row.diet_plan_id) qc.invalidateQueries({ queryKey: ['client_diet_plan_files', 'plan', row.diet_plan_id] });
      toast.success('PDF uploaded');
    },
    onError: (e: any) => toast.error('Upload failed', { description: e.message }),
  });
};

export const useDeleteDietPlanFile = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: DietPlanFile) => {
      await supabase.storage.from(BUCKET).remove([file.file_path]);
      const { error } = await supabase.from('client_diet_plan_files').delete().eq('id', file.id);
      if (error) throw error;
      return file;
    },
    onSuccess: (file) => {
      qc.invalidateQueries({ queryKey: ['client_diet_plan_files', file.client_id] });
      if (file.diet_plan_id) qc.invalidateQueries({ queryKey: ['client_diet_plan_files', 'plan', file.diet_plan_id] });
      toast.success('PDF removed');
    },
    onError: (e: any) => toast.error('Delete failed', { description: e.message }),
  });
};

export const useReplaceDietPlanFile = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ existing, newFile }: { existing: DietPlanFile; newFile: File }) => {
      const safeName = newFile.name.replace(/[^\w.\-]+/g, '_');
      const path = `${existing.client_id}/${Date.now()}_${safeName}`;
      const { error: upErr } = await supabase.storage
        .from(BUCKET)
        .upload(path, newFile, { upsert: false, contentType: newFile.type || 'application/pdf' });
      if (upErr) throw upErr;

      const { error } = await supabase
        .from('client_diet_plan_files')
        .update({
          file_name: newFile.name,
          file_path: path,
          mime_type: newFile.type || 'application/pdf',
          file_size: newFile.size,
        })
        .eq('id', existing.id);
      if (error) {
        await supabase.storage.from(BUCKET).remove([path]);
        throw error;
      }
      // remove old object
      await supabase.storage.from(BUCKET).remove([existing.file_path]);
      return { ...existing, file_path: path, file_name: newFile.name };
    },
    onSuccess: (row) => {
      qc.invalidateQueries({ queryKey: ['client_diet_plan_files', row.client_id] });
      if (row.diet_plan_id) qc.invalidateQueries({ queryKey: ['client_diet_plan_files', 'plan', row.diet_plan_id] });
      toast.success('PDF replaced');
    },
    onError: (e: any) => toast.error('Replace failed', { description: e.message }),
  });
};

// Duplicates an attached PDF onto a brand-new diet_plans row (a real storage
// copy, not a shared file_path) — used by "Edit & Reuse" on raw-PDF-import
// plans, so later replacing/deleting one plan's file can never affect the
// other's.
export const useCopyDietPlanFileToPlan = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ existing, newDietPlanId }: { existing: DietPlanFile; newDietPlanId: string }) => {
      const safeName = existing.file_name.replace(/[^\w.\-]+/g, '_');
      const newPath = `${existing.client_id}/${Date.now()}_${safeName}`;
      const { error: copyErr } = await supabase.storage.from(BUCKET).copy(existing.file_path, newPath);
      if (copyErr) throw copyErr;

      const { data, error } = await supabase
        .from('client_diet_plan_files')
        .insert({
          client_id: existing.client_id,
          diet_plan_id: newDietPlanId,
          file_name: existing.file_name,
          file_path: newPath,
          mime_type: existing.mime_type,
          file_size: existing.file_size,
        })
        .select()
        .single();
      if (error) {
        await supabase.storage.from(BUCKET).remove([newPath]);
        throw error;
      }
      return data as DietPlanFile;
    },
    onSuccess: (row) => {
      qc.invalidateQueries({ queryKey: ['client_diet_plan_files', row.client_id] });
      if (row.diet_plan_id) qc.invalidateQueries({ queryKey: ['client_diet_plan_files', 'plan', row.diet_plan_id] });
    },
    onError: (e: any) => toast.error('Failed to copy PDF to new plan', { description: e.message }),
  });
};

export const getDietPlanFileSignedUrl = async (filePath: string, expiresInSeconds = 3600) => {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(filePath, expiresInSeconds);
  if (error) throw error;
  return data.signedUrl;
};

/**
 * Publish a diet plan: marks the plan + all its attached PDF files as
 * client-visible. Portal clients (PWA) can only see published plans/files.
 */
export const usePublishDietPlan = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ planId, plan }: { planId: string; plan?: any }) => {
      const { data: userData } = await supabase.auth.getUser();
      const now = new Date().toISOString();

      // 1. Mark the plan as published + active
      const { error: planErr } = await supabase
        .from('diet_plans')
        .update({ is_published: true, published_at: now, status: 'active' })
        .eq('id', planId);
      if (planErr) throw planErr;

      // 2. Mark any existing file records as published
      const { error: filesErr } = await supabase
        .from('client_diet_plan_files')
        .update({ is_published: true, published_at: now, published_by: userData.user?.id ?? null })
        .eq('diet_plan_id', planId);
      if (filesErr) throw filesErr;

      // 3. Auto-generate a PDF and upload it so the client can download it
      // immediately — but only when the plan has no file attached yet (e.g.
      // a plan created via "Upload PDF" import already has the real file;
      // regenerating here would just add a second, bogus empty-data PDF
      // alongside it).
      const { count: existingFilesCount } = await supabase
        .from('client_diet_plan_files')
        .select('id', { count: 'exact', head: true })
        .eq('diet_plan_id', planId);

      if (plan && !existingFilesCount) {
        try {
          const blob = await generateDietPlanPdfBlob(plan);
          if (blob) {
            const fileName = `${plan.plan_name?.replace(/[^a-z0-9]/gi, '_') ?? 'diet_plan'}_${Date.now()}.pdf`;
            const filePath = `${plan.client_id}/${planId}/${fileName}`;

            const { error: uploadErr } = await supabase.storage
              .from(BUCKET)
              .upload(filePath, blob, { contentType: 'application/pdf', upsert: true });

            if (!uploadErr) {
              // Insert or upsert the file record so the PWA can list it
              await supabase.from('client_diet_plan_files').upsert(
                {
                  client_id: plan.client_id,
                  diet_plan_id: planId,
                  file_name: fileName,
                  file_path: filePath,
                  mime_type: 'application/pdf',
                  is_published: true,
                  published_at: now,
                  published_by: userData.user?.id ?? null,
                },
                { onConflict: 'diet_plan_id,file_path' }
              );
            }
          }
        } catch {
          // PDF generation failure should not block the publish action
        }
      }

      return { planId };
    },
    onSuccess: ({ planId }) => {
      qc.invalidateQueries({ queryKey: ['diet_plans'] });
      qc.invalidateQueries({ queryKey: ['client_diet_plan_files', 'plan', planId] });
      qc.invalidateQueries({ queryKey: ['client_diet_plan_files'] });
      toast.success('Diet plan published — PDF generated and visible in client app');
    },
    onError: (e: any) => toast.error('Publish failed', { description: e.message }),
  });
};

/**
 * Unpublish a diet plan: hides plan + all attached PDF files from the client app.
 */
export const useUnpublishDietPlan = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ planId }: { planId: string }) => {
      const { error: planErr } = await supabase
        .from('diet_plans')
        .update({ is_published: false, published_at: null })
        .eq('id', planId);
      if (planErr) throw planErr;

      const { error: filesErr } = await supabase
        .from('client_diet_plan_files')
        .update({ is_published: false, published_at: null, published_by: null })
        .eq('diet_plan_id', planId);
      if (filesErr) throw filesErr;

      return { planId };
    },
    onSuccess: ({ planId }) => {
      qc.invalidateQueries({ queryKey: ['diet_plans'] });
      qc.invalidateQueries({ queryKey: ['client_diet_plan_files', 'plan', planId] });
      toast.success('Diet plan unpublished — hidden from client app');
    },
    onError: (e: any) => toast.error('Unpublish failed', { description: e.message }),
  });
};
