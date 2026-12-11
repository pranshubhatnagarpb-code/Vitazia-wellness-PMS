import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

interface ClientDetails {
  name: string;
  // The program name the client is enrolled in (e.g. "Weight loss program",
  // "Disease Management with weight management program") — a free-form
  // string from the PMS client form, not a fixed category.
  goal: string;
  height: number;
  weight: number;
  age: number;
  gender: 'male' | 'female' | 'other';
  skinType: string;
  hairType: string;
  healthConditions: string[];
  dietPreference: 'vegetarian' | 'non-vegetarian' | 'both';
}

type DayGroupMode = 'none' | 'pairs' | 'alternate';

const getDayGroupings = (numberOfDays: number, startDate: string, mode: DayGroupMode = 'pairs') => {
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const start = new Date(startDate);
  const dayGroups: Array<{ dayName: string; date: string; fullDate: string }> = [];

  for (let i = 0; i < numberOfDays; i++) {
    const currentDate = new Date(start);
    currentDate.setDate(start.getDate() + i);
    const dayName = days[currentDate.getDay()];
    const dateStr = currentDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

    dayGroups.push({
      dayName,
      date: dateStr,
      fullDate: currentDate.toISOString().split('T')[0]
    });
  }

  if (mode === 'none') {
    // One group per calendar day, each getting its own unique meals.
    return dayGroups.map((d) => ({
      label: `${d.dayName} (${d.date})`,
      dates: d.date,
      days: [d],
    }));
  }

  if (mode === 'alternate') {
    // Two alternating sets share a plan each — Mon/Wed/Fri and
    // Tue/Thu/Sat — with Sunday (outside both sets) always standalone,
    // same as Sunday's treatment in the 'pairs' mode below.
    const altSetA = new Set(['Monday', 'Wednesday', 'Friday']);
    const altSetB = new Set(['Tuesday', 'Thursday', 'Saturday']);
    const alternateGroups: Array<{ label: string; dates: string; days: typeof dayGroups }> = [];
    const usedAlt = new Set<number>();

    for (let i = 0; i < dayGroups.length; i++) {
      if (usedAlt.has(i)) continue;
      const current = dayGroups[i];
      const setForCurrent = altSetA.has(current.dayName) ? altSetA : altSetB.has(current.dayName) ? altSetB : null;

      if (!setForCurrent) {
        alternateGroups.push({ label: current.dayName, dates: current.date, days: [current] });
        usedAlt.add(i);
        continue;
      }

      const members: typeof dayGroups = [];
      for (let j = i; j < dayGroups.length; j++) {
        if (!usedAlt.has(j) && setForCurrent.has(dayGroups[j].dayName)) {
          members.push(dayGroups[j]);
          usedAlt.add(j);
        }
      }
      alternateGroups.push({
        label: members.map((d) => d.dayName).join(' & '),
        dates: members.map((d) => d.date).join(' & '),
        days: members,
      });
    }

    return alternateGroups;
  }

  // mode === 'pairs' — pair days for common diet plans
  const pairedGroups: Array<{ label: string; dates: string; days: typeof dayGroups }> = [];
  const used = new Set<number>();
  
  for (let i = 0; i < dayGroups.length; i++) {
    if (used.has(i)) continue;
    
    const current = dayGroups[i];
    let pair: typeof dayGroups[0] | null = null;
    
    for (let j = i + 1; j < dayGroups.length; j++) {
      if (used.has(j)) continue;
      
      const nextDay = dayGroups[j];
      if ((current.dayName === 'Monday' && nextDay.dayName === 'Thursday') ||
          (current.dayName === 'Tuesday' && nextDay.dayName === 'Friday') ||
          (current.dayName === 'Wednesday' && nextDay.dayName === 'Saturday') ||
          (current.dayName === 'Thursday' && nextDay.dayName === 'Monday') ||
          (current.dayName === 'Friday' && nextDay.dayName === 'Tuesday') ||
          (current.dayName === 'Saturday' && nextDay.dayName === 'Wednesday')) {
        pair = nextDay;
        used.add(j);
        break;
      }
    }
    
    if (pair) {
      pairedGroups.push({
        label: `${current.dayName} & ${pair.dayName}`,
        dates: `${current.date} & ${pair.date}`,
        days: [current, pair]
      });
    } else {
      pairedGroups.push({
        label: current.dayName,
        dates: current.date,
        days: [current]
      });
    }
    used.add(i);
  }
  
  return pairedGroups;
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { clientDetails, customPrompt, numberOfDays = 7, startDate, clientId, dayGroupMode, groupDays }: { clientDetails: ClientDetails; customPrompt?: string; numberOfDays?: number; startDate?: string; clientId?: string; dayGroupMode?: DayGroupMode; groupDays?: boolean } = await req.json();
    // dayGroupMode is the current param; groupDays (boolean) is kept as a
    // fallback for any client still sending the old shape.
    const effectiveDayGroupMode: DayGroupMode = dayGroupMode ?? (groupDays === false ? 'none' : 'pairs');

    if (clientId) {
      const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
      // Resolve the secret (service-role-equivalent) key, preferring
      // Supabase's own auto-injected SUPABASE_SECRET_KEYS (a JSON object,
      // e.g. {"default": "sb_secret_..."}) over the hand-set SERVICE_SECRET_KEY
      // custom secret — see enable-portal-access for why that fallback order
      // matters (legacy API keys are disabled on this project, so a stale
      // SUPABASE_SERVICE_ROLE_KEY JWT silently fails every admin lookup here,
      // which is what was producing "Client not found" for every client).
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
      const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      const { data: client, error: clientErr } = await admin
        .from("clients")
        .select("is_active, service_end_date")
        .eq("id", clientId)
        .single();

      if (clientErr || !client) {
        return new Response(JSON.stringify({ error: "Client not found" }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const isExpired = client.service_end_date && new Date(client.service_end_date) < new Date(new Date().toDateString());
      if (!client.is_active || isExpired) {
        // Self-heal: make sure the flag matches reality for this client too.
        if (client.is_active) {
          await admin.from("clients").update({ is_active: false, portal_access_enabled: false }).eq("id", clientId);
          await admin.from("client_portal_users").update({ is_active: false }).eq("client_id", clientId);
        }
        return new Response(
          JSON.stringify({ error: "This client's service period has ended. Diet chart generation is disabled until their service is renewed." }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");
    if (!OPENAI_API_KEY) {
      throw new Error("OPENAI_API_KEY is not configured");
    }

    // clientDetails.goal is now the client's enrolled program name directly
    // (e.g. "Weight loss program", "Diet plan for lactating mother") rather
    // than a fixed weight_loss/weight_gain/maintain category, so it's
    // already descriptive enough to pass straight into the prompt.
    const goalText = clientDetails.goal || "general wellness";

    const effectiveStartDate = startDate || new Date().toISOString().split('T')[0];
    const dayGroups = getDayGroupings(numberOfDays, effectiveStartDate, effectiveDayGroupMode);
    const groupDescriptions = dayGroups.map((g, i) => `- Group ${i + 1}: ${g.label} (${g.dates})`).join('\n');
    const groupJsonExamples = dayGroups.map((g, i) => {
      return `    {
      "label": "${g.label}",
      "dates": "${g.dates}",
      "editable": true,
      "meals": [
        { "period": "Upon waking up", "time": "7:00 AM", "foodPlan": "Specific food with quantities", "alternative": "Alternative option with quantities", "notes": "Preparation notes" },
        { "period": "Mid Morning", "time": "9:00 AM", "foodPlan": "...", "alternative": "...", "notes": "..." },
        { "period": "Breakfast", "time": "10:30 AM", "foodPlan": "...", "alternative": "...", "notes": "..." },
        { "period": "Lunch", "time": "1:00 PM", "foodPlan": "...", "alternative": "...", "notes": "..." },
        { "period": "Evening Snack", "time": "5:00 PM", "foodPlan": "...", "alternative": "...", "notes": "..." },
        { "period": "Dinner", "time": "7:30 PM", "foodPlan": "...", "alternative": "...", "notes": "..." },
        { "period": "Bedtime", "time": "9:30 PM", "foodPlan": "...", "alternative": "...", "notes": "" }
      ]
    }`;
    }).join(',\n');

    const systemPrompt = `You are an expert Indian nutritionist and dietitian specializing in holistic nutrition. Create a detailed, time-based food plan with authentic Indian meals.

CRITICAL STRUCTURE: The plan must be organized with these day-groups:
${groupDescriptions}

Each day-group should have DIFFERENT meals from the others to provide variety. Do NOT use "OR" options - give ONE specific meal per period per day-group. For EVERY meal period, also provide ONE alternative option that the client can swap in if they don't like the primary option.

Your response must be a valid JSON object with exactly this structure:
{
  "planName": "Food Plan for [Client Name]",
  "affirmations": ["3 positive health affirmations"],
  "startDate": "${effectiveStartDate}",
  "editable": true,
  "dayGroups": [
${groupJsonExamples}
  ],
  "servingSize": "1 bowl is 250ml, 1 cup 150ml, 1 katori 100ml",
  "oilGuidelines": {
    "cooking": {
      "groupA": ["oil names - 2 tsp each"],
      "groupB": ["oil names - 1-2 tsp each"]
    },
    "raw": ["oils for topping/salads - 1 tsp each"],
    "deepFrying": ["high smoke point oils for occasional use"],
    "note": "All oils must be unrefined/cold pressed. Total should not exceed 4-5 tsp a day."
  },
  "importantNotes": ["List of 3-5 important dietary notes"],
  "skinCareTips": "Tips based on skin type",
  "hairCareTips": "Tips based on hair type",
  "healthNotes": "Notes for health conditions",
  "weeklyGroceryList": [
    { "category": "Vegetables", "items": ["Spinach - 500g", "Tomatoes - 1kg", "Onions - 1kg"] },
    { "category": "Fruits", "items": ["Banana - 6 pcs", "Apple - 4 pcs"] },
    { "category": "Grains & Pulses", "items": ["Brown rice - 1kg", "Moong dal - 500g"] },
    { "category": "Dairy", "items": ["Curd - 1kg", "Paneer - 200g"] },
    { "category": "Spices & Condiments", "items": ["Haldi powder", "Jeera"] },
    { "category": "Others", "items": ["Jaggery - 200g", "Honey - 1 bottle"] }
  ]
}

Focus on:
- Authentic Indian cuisine with variety (North & South Indian)
- Practical, easily available ingredients with exact quantities
- Include traditional superfoods (haldi, methi, amla, moringa, ashwagandha etc.)
- ONE specific meal per period (no OR options) with ONE alternative option for each meal
- The alternative should be a completely different dish (not a variation) that serves the same nutritional purpose
- Different meals across day-groups for variety
- Detailed preparation notes
- Post-meal instructions (like Vajrasan, walking)
- Proper hydration guidance
- Keep the plan concise enough to fit in 2 pages when printed
- Weekly grocery list with items easily available in Indian markets (local sabzi mandi, kirana stores)
- Categorize grocery items (Vegetables, Fruits, Grains & Pulses, Dairy, Spices & Condiments, Others)
- Include approximate quantities needed for the week`;

    const groupLabels = dayGroups.map(g => g.label).join(', ');

    const userPrompt = `Create a personalized detailed food plan for:

**Client Profile:**
- Name: ${clientDetails.name}
- Goal: ${goalText}
- Height: ${clientDetails.height} cm
- Weight: ${clientDetails.weight} kg
- Age: ${clientDetails.age} years
- Gender: ${clientDetails.gender}
- Diet Preference: ${clientDetails.dietPreference}

**Skin & Hair:**
- Skin Type: ${clientDetails.skinType}
- Hair Type: ${clientDetails.hairType}

**Health Conditions/Concerns:**
${clientDetails.healthConditions.length > 0 ? clientDetails.healthConditions.join(', ') : 'None specified'}
${customPrompt ? `\n**Additional Instructions from Nutritionist:**\n${customPrompt}` : ''}

Create a comprehensive food plan covering ${numberOfDays} days starting from ${effectiveStartDate} with day-groups (${groupLabels}), each having unique meals. Include oil guidelines and important dietary notes.`;

    const fetchResponse = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt + "\nReturn only valid JSON." },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.7,
      }),
    });

    const openaiData = await fetchResponse.json();
    const content = openaiData.choices?.[0]?.message?.content;

    if (!content) {
      throw new Error("No content in AI response");
    }

    let dietPlan;
    try {
      const jsonMatch = content.match(/```json\s*([\s\S]*?)\s*```/) || content.match(/```\s*([\s\S]*?)\s*```/);
      const jsonString = jsonMatch ? jsonMatch[1] : content;
      dietPlan = JSON.parse(jsonString.trim());
    } catch (parseError) {
      console.error("Failed to parse AI response:", content);
      throw new Error("Failed to parse diet plan from AI response");
    }

    // No longer part of the requested schema, but strip them defensively in
    // case the model still includes them anyway.
    delete dietPlan.introMessage;
    delete dietPlan.disclaimer;

    return new Response(
      JSON.stringify({ dietPlan }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error generating diet plan:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
