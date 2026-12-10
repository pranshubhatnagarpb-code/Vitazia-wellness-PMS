import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface Body {
  client_id: string;
  password: string;
  email?: string | null;
  phone?: string | null;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    // Resolve the secret (service-role-equivalent) key, preferring
    // Supabase's own auto-injected SUPABASE_SECRET_KEYS (a JSON object,
    // e.g. {"default": "sb_secret_..."}) over the hand-set SERVICE_SECRET_KEY
    // custom secret, which is one manual copy-paste away from being stale
    // or mistyped. Falls back to the legacy SUPABASE_SERVICE_ROLE_KEY JWT
    // last — see intake-to-client for why that legacy key no longer
    // bypasses RLS on this project (legacy API keys were disabled).
    const resolveServiceRoleKey = (): string => {
      const keysJson = Deno.env.get("SUPABASE_SECRET_KEYS");
      if (keysJson) {
        try {
          const parsed = JSON.parse(keysJson);
          if (parsed?.default) return parsed.default as string;
        } catch {
          // malformed — fall through to the other sources below
        }
      }
      return Deno.env.get("SERVICE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    };
    const SERVICE_ROLE = resolveServiceRoleKey();
    // Verify caller is an authenticated staff user (not a portal client).
    // Deliberately keyed with SERVICE_ROLE (not the auto-injected
    // SUPABASE_ANON_KEY) — same legacy-key problem as above means that
    // anon key is stale too, and would make this check fail with
    // "Unauthorized" for every caller regardless of how valid their own
    // session is. The apikey header only identifies the project to the
    // auth server; it doesn't affect whose Authorization token gets
    // validated, so using the already-preferred service-role value here
    // is safe.
    const authHeader = req.headers.get("Authorization") ?? "";
    const userClient = createClient(SUPABASE_URL, SERVICE_ROLE, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = (await req.json()) as Body;
    const { client_id, password } = body;
    let { email, phone } = body;

    if (!client_id) {
      return new Response(
        JSON.stringify({ error: "client_id is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    // A password is only mandatory the first time portal access is created
    // for a client (an existing portal link can be re-synced — e.g. after
    // adding an email that was missing at enable time — without resetting
    // their password). Whenever one IS supplied, it still has to be valid.
    if (password && password.length < 6) {
      return new Response(
        JSON.stringify({ error: "Password must be at least 6 characters" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // 1. Load client
    const { data: client, error: clientErr } = await admin
      .from("clients")
      .select("id, email, phone, name")
      .eq("id", client_id)
      .single();
    if (clientErr || !client) {
      return new Response(JSON.stringify({ error: "Client not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    email = (email ?? client.email ?? "").trim().toLowerCase() || null;
    phone = (phone ?? client.phone ?? "").trim() || null;

    if (!email && !phone) {
      return new Response(
        JSON.stringify({ error: "Client has neither email nor phone. Add one first." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 2. Check existing portal link
    const { data: existingLink } = await admin
      .from("client_portal_users")
      .select("id, user_id")
      .eq("client_id", client_id)
      .maybeSingle();

    let authUserId: string | null = existingLink?.user_id ?? null;

    if (authUserId) {
      // Sync email/phone onto the existing auth user, and the password too
      // if one was supplied (e.g. a deliberate password reset) — but a
      // plain resync (adding an email that was missing when portal access
      // was first enabled) doesn't need to touch the password at all.
      const updates: any = {};
      if (password) updates.password = password;
      if (email) updates.email = email;
      if (phone) updates.phone = phone;
      if (Object.keys(updates).length > 0) {
        const { error: updErr } = await admin.auth.admin.updateUserById(authUserId, updates);
        if (updErr) {
          return new Response(JSON.stringify({ error: `Failed to update auth user: ${updErr.message}` }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }
      // Re-activate link
      await admin
        .from("client_portal_users")
        .update({ is_active: true })
        .eq("id", existingLink!.id);
    } else {
      // Creating portal access for the first time always needs a password.
      if (!password || password.length < 6) {
        return new Response(
          JSON.stringify({ error: "A password (min 6 chars) is required to enable portal access for the first time" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Try to find any existing auth user with same email
      let foundUserId: string | null = null;
      if (email) {
        const { data: list } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
        const match = list?.users?.find(
          (u) => u.email?.toLowerCase() === email
        );
        if (match) foundUserId = match.id;
      }

      if (foundUserId) {
        const updates: any = { password };
        if (phone) updates.phone = phone;
        await admin.auth.admin.updateUserById(foundUserId, updates);
        authUserId = foundUserId;
      } else {
        // Create a new auth user
        const { data: created, error: createErr } = await admin.auth.admin.createUser({
          email: email ?? undefined,
          phone: phone ?? undefined,
          password,
          email_confirm: true,
          phone_confirm: !!phone,
          user_metadata: { client_id, name: client.name, role: "portal_client" },
        });
        if (createErr || !created.user) {
          return new Response(
            JSON.stringify({ error: `Failed to create auth user: ${createErr?.message ?? "unknown"}` }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        authUserId = created.user.id;
      }

      // Insert portal link row
      const { error: linkErr } = await admin
        .from("client_portal_users")
        .insert({ client_id, user_id: authUserId, is_active: true });
      if (linkErr) {
        return new Response(JSON.stringify({ error: `Failed to link portal user: ${linkErr.message}` }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // 3. Flip portal_access_enabled flag on client
    await admin
      .from("clients")
      .update({ portal_access_enabled: true })
      .eq("id", client_id);

    return new Response(
      JSON.stringify({
        success: true,
        user_id: authUserId,
        login: { email, phone },
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e: any) {
    console.error("enable-portal-access error", e);
    return new Response(JSON.stringify({ error: e.message ?? "Server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
