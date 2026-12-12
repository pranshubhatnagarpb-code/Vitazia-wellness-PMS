import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { supabase } from '@/integrations/supabase/client';

// ---------------------------------------------------------------------------
// Recipe matching helpers (mirrors AIDietPlanGenerator logic)
// ---------------------------------------------------------------------------

function normalizeMealName(s: string): string {
  return (s || '').replace(/['"]/g, '').toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function toWordSet(normalized: string): Set<string> {
  return new Set(normalized.split(' ').filter(w => w.length >= 2));
}

async function fetchRecipesForAIPlan(
  aiData: any,
): Promise<Array<{ Meal_name: string; Ingredients: string; Instructions: string; Remarks: string; Calories: number | null }>> {
  const raw: string[] = [];
  ((aiData.dayGroups ?? []) as any[]).forEach((dg: any) => {
    ((dg.meals ?? []) as any[]).forEach((m: any) => {
      [m.foodPlan, m.alternative].forEach((text: string) => {
        if (!text) return;
        text.split(/\n|,|;|\/|\+|\bor\b|\band\b|\bwith\b/i).forEach((piece: string) => {
          const cleaned = piece
            .replace(/\(.*?\)/g, '')
            .replace(/\d+\s*(g|ml|gm|kg|tsp|tbsp|cup|cups|pcs|piece|pieces|bowl|glass)\b/gi, '')
            .trim();
          if (cleaned.length >= 3) raw.push(cleaned);
        });
      });
    });
  });

  const seen = new Set<string>();
  const candidates: string[] = [];
  raw.forEach(r => {
    const n = normalizeMealName(r);
    if (n && !seen.has(n)) { seen.add(n); candidates.push(n); }
  });

  if (candidates.length === 0) return [];

  // Paginate because Supabase caps responses at 1000 rows per request
  type RecipeRow = { Meal_name: string; Ingredients: string; Instructions: string; Remarks: string; Calories: number | null };
  const allData: RecipeRow[] = [];
  const batchSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('meal_recipes')
      .select('Meal_name, Ingredients, Instructions, Remarks, Calories')
      .range(from, from + batchSize - 1);
    if (error || !data || data.length === 0) break;
    allData.push(...(data as RecipeRow[]));
    if (data.length < batchSize) break;
    from += batchSize;
  }
  if (allData.length === 0) return [];

  const matched = new Set<string>();
  const out: RecipeRow[] = [];
  candidates.forEach(candidate => {
    const candidateWords = toWordSet(candidate);
    const match = allData.find(r => {
      const recipeWords = toWordSet(normalizeMealName(r.Meal_name));
      if (recipeWords.size === 0) return false;
      return [...recipeWords].every(w => candidateWords.has(w)) ||
             [...candidateWords].every(w => recipeWords.has(w));
    });
    if (match && !matched.has(match.Meal_name)) {
      matched.add(match.Meal_name);
      out.push({
        Meal_name: match.Meal_name,
        Ingredients: match.Ingredients || '',
        Instructions: match.Instructions || '',
        Remarks: match.Remarks || '',
        Calories: match.Calories ?? null,
      });
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// Affiliate product matching — grocery list + meal items, word-based fuzzy
// ---------------------------------------------------------------------------

const AFFILIATE_STOP_WORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'for', 'with', 'and', 'or', 'to', 'is',
  'at', 'by', 'on', 'as', 'up', 'it', 'its',
]);

function getSignificantWords(s: string): Set<string> {
  return new Set(
    (s || '').toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(w => w.length >= 3 && !AFFILIATE_STOP_WORDS.has(w)),
  );
}

function cleanIngredientText(s: string): string {
  return s
    .replace(/\(.*?\)/g, '')
    .replace(/\d+\s*(g|ml|gm|kg|l|tsp|tbsp|cup|cups|pcs|piece|pieces|jar|jars|bottle|bottles|pack|packs|sachet|sachets|bowl|glass)\b/gi, '')
    .trim();
}

export async function fetchAffiliateProductsForPlan(
  aiData: any,
): Promise<Array<{ product_name: string; link: string }>> {
  // Collect candidate strings from BOTH grocery list and meal items
  const candidates: string[] = [];

  // 1. Weekly grocery list items
  ((aiData.weeklyGroceryList ?? []) as any[]).forEach((cat: any) => {
    ((cat.items ?? []) as string[]).forEach((item) => {
      const cleaned = cleanIngredientText(item);
      if (cleaned.length >= 2) candidates.push(cleaned);
    });
  });

  // 2. Meal food items (foodPlan + alternative) — same splitting as recipe matching
  ((aiData.dayGroups ?? []) as any[]).forEach((dg: any) => {
    ((dg.meals ?? []) as any[]).forEach((m: any) => {
      [m.foodPlan, m.alternative].forEach((text: string) => {
        if (!text) return;
        text.split(/\n|,|;|\/|\+|\bor\b|\band\b|\bwith\b/i).forEach((piece: string) => {
          const cleaned = cleanIngredientText(piece);
          if (cleaned.length >= 3) candidates.push(cleaned);
        });
      });
    });
  });

  if (candidates.length === 0) return [];

  type ProductRow = { product_name: string; link: string; product_name_normalized: string };
  const allData: ProductRow[] = [];
  const batchSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('affiliate_products')
      .select('product_name, link, product_name_normalized')
      .range(from, from + batchSize - 1);
    if (error || !data || data.length === 0) break;
    allData.push(...(data as ProductRow[]));
    if (data.length < batchSize) break;
    from += batchSize;
  }
  if (allData.length === 0) return [];

  const normStr = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

  const matched: Array<{ product_name: string; link: string }> = [];
  const seen = new Set<string>();

  allData.forEach((p) => {
    if (seen.has(p.product_name_normalized)) return;
    const productWords = getSignificantWords(p.product_name);
    const productNorm = p.product_name_normalized;

    const isMatch = candidates.some((candidate) => {
      const candidateNorm = normStr(candidate);
      // Exact / substring match (fast path)
      if (candidateNorm === productNorm || candidateNorm.includes(productNorm) || productNorm.includes(candidateNorm)) {
        return true;
      }
      // Word-based: ALL significant words from the candidate appear in the product name.
      // e.g. "Pahari turmeric" words ["pahari","turmeric"] all found in
      // "Pahari Roots Lakadong Gold Turmeric" words → match.
      const candidateWords = getSignificantWords(candidate);
      if (candidateWords.size >= 1) {
        return [...candidateWords].every(w => productWords.has(w));
      }
      return false;
    });

    if (isMatch) {
      seen.add(productNorm);
      matched.push({ product_name: p.product_name, link: p.link });
    }
  });

  return matched;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function calculateAge(dateOfBirth: string): number | string {
  const birthDate = new Date(dateOfBirth);
  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const monthDiff = today.getMonth() - birthDate.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) age--;
  return age;
}

// ---------------------------------------------------------------------------
// Meal-time grid — pivots a plan's dayGroups (one table per day, meal
// periods as rows) into a single table with meal periods as columns and one
// row per individual calendar date. Shared by every place that renders a
// day-group table (both PDF builders here, the live generator's own PDF
// export, and the saved-plan view dialog) so the layout stays identical
// everywhere rather than being reimplemented per call site.
// ---------------------------------------------------------------------------

export interface MealGridColumn {
  period: string;
  time: string;
}

export interface MealGridRow {
  dateLabel: string;
  dayName: string;
  cells: string[]; // plain text, one per column; alternative/notes merged in as extra lines
}

// Merges a meal's food plan with its alternative/notes into one block of
// plain-text lines (no HTML in here — callers that need HTML escape/convert
// it themselves, so this stays reusable for plain React rendering too).
function mergeMealCell(m: any): string {
  const lines = [m?.foodPlan || ''];
  if (m?.alternative) lines.push(`Alt: ${m.alternative}`);
  if (m?.notes) lines.push(`Note: ${m.notes}`);
  return lines.filter(Boolean).join('\n');
}

export function buildMealTimeGrid(dayGroups: any[]): { columns: MealGridColumn[]; rows: MealGridRow[] } {
  if (!dayGroups || dayGroups.length === 0) return { columns: [], rows: [] };

  // Columns: the meal periods, taken from the first group — every group is
  // expected to share the same ordered set of periods.
  const columns: MealGridColumn[] = ((dayGroups[0]?.meals ?? []) as any[]).map((m: any) => ({
    period: m.period || '',
    time: m.time || '',
  }));
  if (columns.length === 0) return { columns: [], rows: [] };

  const rows: MealGridRow[] = [];

  dayGroups.forEach((group: any) => {
    const cells = ((group.meals ?? []) as any[]).map(mergeMealCell);
    const dayNames = String(group.label || '').split(/\s*&\s*/).map((s) => s.trim()).filter(Boolean);
    const dateStrs = String(group.dates || '').split(/\s*&\s*/).map((s) => s.trim()).filter(Boolean);

    if (dateStrs.length > 0 && dateStrs.length === dayNames.length) {
      // Dates have been assigned per day — expand into one row per date.
      dateStrs.forEach((dateStr, i) => {
        rows.push({ dateLabel: dateStr, dayName: dayNames[i] ?? '', cells });
      });
    } else {
      // No (or mismatched) per-day dates on file — fall back to a single
      // row for the whole group rather than guessing at calendar dates.
      rows.push({ dateLabel: group.dates || '', dayName: group.label || '', cells });
    }
  });

  return { columns, rows };
}

// ---------------------------------------------------------------------------
// Modified Diet Plan — a simpler, non-day-based format: a flat list of meal
// time-slots (label + time range + free-text description) followed by a
// numbered "Points to remember" list, with no per-day grid at all. Stored
// in the same `diet_plans.ai_plan_data` jsonb column as the regular format,
// distinguished by `planFormat: 'modified'` so both formats coexist without
// any schema change or migration.
// ---------------------------------------------------------------------------

export interface ModifiedMealSlot {
  label: string;
  time: string;
  description: string;
}

const MODIFIED_HEADER_RE = /^([A-Za-z][A-Za-z0-9 /&.'-]*?)\s*\(([^)]*\d[^)]*)\)\s*$/;
const MODIFIED_POINTS_HEADER_RE = /^points\s+to\s+remember\s*:?$/i;
const MODIFIED_POINT_LINE_RE = /^\d+[.)]\s*-?\s*(.*)$/;
const MODIFIED_NOTES_HEADER_RE = /^notes\s*:?$/i;

// Parses raw pasted text (copied straight out of a Word doc / PDF like the
// sample "MODIFIED DIET PLAN" chart) into meal slots + points. Paragraphs
// are separated by blank lines; a paragraph whose first line reads as
// "<Label> (<time range>)" starts a new slot, a paragraph that's just
// "Points to remember" switches into numbered-points mode, and anything
// else is appended to whichever slot is currently open.
export function parseModifiedDietPlanText(raw: string): { title: string; mealSlots: ModifiedMealSlot[]; points: string[]; notes: string } {
  const blocks = (raw || '')
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  let title = '';
  const mealSlots: ModifiedMealSlot[] = [];
  const points: string[] = [];
  const notesLines: string[] = [];
  let mode: 'title' | 'slots' | 'points' | 'notes' = 'title';
  let current: ModifiedMealSlot | null = null;

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    const firstLine = lines[0];

    // "Notes:" usually sits right after the title, before the meal slots —
    // unlike points mode (always the final section, so sticky below), a
    // later meal-slot or points header still ends it.
    if (MODIFIED_NOTES_HEADER_RE.test(firstLine) && mode !== 'points') {
      mode = 'notes';
      current = null;
      const rest = lines.slice(1).join('\n');
      if (rest) notesLines.push(rest);
      continue;
    }

    if (MODIFIED_POINTS_HEADER_RE.test(firstLine)) {
      mode = 'points';
      current = null;
      lines.slice(1).forEach((l) => {
        const m = l.match(MODIFIED_POINT_LINE_RE);
        points.push((m ? m[1] : l).trim());
      });
      continue;
    }

    if (mode === 'points') {
      lines.forEach((l) => {
        const m = l.match(MODIFIED_POINT_LINE_RE);
        points.push((m ? m[1] : l).trim());
      });
      continue;
    }

    const headerMatch = firstLine.match(MODIFIED_HEADER_RE);
    if (headerMatch) {
      mode = 'slots';
      current = { label: headerMatch[1].trim(), time: headerMatch[2].trim(), description: lines.slice(1).join('\n') };
      mealSlots.push(current);
      continue;
    }

    if (mode === 'notes') {
      notesLines.push(block);
      continue;
    }

    if (mode === 'title' && mealSlots.length === 0) {
      if (!title) title = firstLine;
      continue;
    }

    if (current) {
      current.description = current.description ? `${current.description}\n${block}` : block;
    }
  }

  return { title: title || 'MODIFIED DIET PLAN', mealSlots, points, notes: notesLines.join('\n\n') };
}

// Inverse of parseModifiedDietPlanText — turns an edited {title, mealSlots,
// points} back into the same raw-text shape the parser expects, so a
// Modified-format template can store it in diet_chart_templates.instructions
// (same convention as a Word-imported template) and still be re-parsed
// losslessly later, without any schema change.
export function serializeModifiedPlanText(data: { title: string; mealSlots: ModifiedMealSlot[]; points: string[]; notes?: string }): string {
  const parts: string[] = [];
  if (data.title) parts.push(data.title);
  if (data.notes) parts.push(['Notes:', data.notes].join('\n'));
  data.mealSlots.forEach((slot) => {
    const header = slot.time ? `${slot.label} (${slot.time})` : slot.label;
    parts.push([header, slot.description].filter(Boolean).join('\n'));
  });
  if (data.points.length > 0) {
    parts.push(['Points to remember :', ...data.points.map((p, i) => `${i + 1}. ${p}`)].join('\n'));
  }
  return parts.join('\n\n');
}

// Renders the body (title + slots + points) for a saved modified-format
// plan's `ai_plan_data`. Shared by both PDF HTML builders below so the
// header/footer theme differs but the content layout stays identical.
export function buildModifiedPlanBodyHtml(aiData: any): string {
  const slots: ModifiedMealSlot[] = aiData?.modifiedMealSlots ?? [];
  const points: string[] = aiData?.modifiedPoints ?? [];
  const notes: string = (aiData?.modifiedNotes ?? '').trim();
  // A plan can be notes-only (no meal slots written yet) — still render the
  // KYC/logo header plus this notes block, just with no meal data, instead
  // of printing a blank body.
  if (slots.length === 0 && points.length === 0 && !notes) return '';

  const esc = (s: string) => (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  return `
    ${notes ? `
      <div style="margin-bottom:22px;">
        <h3 style="font-size:12px;margin-bottom:6px;">Diet Notes</h3>
        <p style="font-size:11px;line-height:1.6;white-space:pre-wrap;margin:0;">${esc(notes)}</p>
      </div>` : ''}
    ${slots.map((slot) => `
      <div style="margin-bottom:16px;">
        <h3 style="font-size:12px;margin-bottom:4px;">${esc(slot.label)}${slot.time ? ` (${esc(slot.time)})` : ''}</h3>
        <p style="font-size:11px;line-height:1.6;white-space:pre-wrap;margin:0;">${esc(slot.description)}</p>
      </div>
    `).join('')}
    ${points.length > 0 ? `
      <div style="margin-top:22px;">
        <h3 style="font-size:12px;margin-bottom:8px;">Points to remember :</h3>
        <ol style="padding-left:18px;font-size:11px;line-height:1.7;margin:0;">
          ${points.map((p) => `<li>${esc(p)}</li>`).join('')}
        </ol>
      </div>` : ''}
  `;
}

function escapeForGrid(s: string): string {
  return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function buildMealTimeGridHtml(dayGroups: any[]): string {
  const { columns, rows } = buildMealTimeGrid(dayGroups);
  if (columns.length === 0) return '';

  const escCell = (s: string) => escapeForGrid(s).replace(/\n/g, '<br/>');

  return `
    <table>
      <thead>
        <tr>
          <th>Date - Day</th>
          ${columns.map((c) => {
            // A meal missing a real period (e.g. from a template saved
            // before period/time were stored separately) has the same
            // string duplicated into both fields — show it once instead of
            // rendering "06:00 AM - 06:00 AM".
            const label = !c.time || c.time === c.period ? (c.period || c.time) : `${c.period} - ${c.time}`;
            return `<th>${escapeForGrid(label)}</th>`;
          }).join('')}
        </tr>
      </thead>
      <tbody>
        ${rows.map((row) => `
          <tr>
            <td>
              <strong>${escapeForGrid(row.dateLabel)}</strong>
              ${row.dayName ? `<br/><span style="font-size:9px;color:#666;text-transform:uppercase;">${escapeForGrid(row.dayName)}</span>` : ''}
            </td>
            ${row.cells.map((cell) => `<td style="white-space:pre-wrap;">${escCell(cell)}</td>`).join('')}
          </tr>
        `).join('')}
      </tbody>
    </table>`;
}

// ---------------------------------------------------------------------------
// HTML builder — shared by both download and auto-publish PDF flows
// ---------------------------------------------------------------------------

export function buildDietPlanHtml(
  plan: any,
  recipes: Array<{ Meal_name: string; Ingredients: string; Instructions: string; Remarks: string; Calories?: number | null }> = [],
  affiliateProducts: Array<{ product_name: string; link: string }> = [],
  logoDataUrl: string = '',
): string {
  const isAI = plan.is_ai_generated && plan.ai_plan_data;
  const clientDetails = {
    name: plan.clients?.name || 'Client',
    age: plan.clients?.date_of_birth ? calculateAge(plan.clients.date_of_birth) : '--',
    gender: plan.clients?.gender || 'Not specified',
    height: plan.clients?.height || '--',
    weight: plan.clients?.weight || '--',
    skinType: plan.clients?.skin_type || 'Not specified',
    hairType: plan.clients?.hair_type || 'Not specified',
    goal: plan.clients?.goal || 'Not specified',
    dietPreference: plan.clients?.diet_preference || 'Not specified',
    healthConditions: (plan.clients?.health_conditions as string[]) || [],
    notes: plan.clients?.notes || '',
  };

  if (isAI) {
    const aiData = plan.ai_plan_data as any;

    return `<!DOCTYPE html>
<html>
<head>
  <title>${aiData.planName}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 25px 35px; color: #334155; font-size: 11px; line-height: 1.4; }
    .header { text-align: center; margin-bottom: 25px; border-bottom: 2px solid #00a896; padding-bottom: 15px; }
    .header img { width: 105px; height: auto; margin-bottom: 8px; }
    .header h1 { color: #00a896; font-size: 20px; margin-bottom: 5px; }
    .header p { color: #64748b; font-size: 12px; }
    .client-details { background: #f0fdff; border: 1px solid #b3e5e0; border-radius: 8px; padding: 15px; margin-bottom: 20px; }
    .client-details h3 { color: #0d7477; font-size: 14px; margin-bottom: 10px; }
    .client-details-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 12px; }
    .client-details-grid span { font-weight: bold; color: #475569; }
    .health-conditions { margin-top: 10px; }
    .health-conditions h4 { font-size: 10px; margin-bottom: 5px; color: #475569; }
    .condition-badge { display: inline-block; background: #e3f2fd; color: #1976d2; padding: 2px 6px; border-radius: 10px; font-size: 9px; margin-right: 4px; margin-bottom: 4px; }
    .client-notes { margin-top: 10px; }
    .client-notes h4 { font-size: 10px; margin-bottom: 5px; color: #475569; }
    .section-title { color: #00a896; font-size: 16px; font-weight: bold; margin: 25px 0 15px 0; border-bottom: 1px solid #b3e5e0; padding-bottom: 5px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 10px; }
    th { background: #00a896; color: white; padding: 8px; text-align: left; font-weight: bold; }
    td { padding: 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    tr:nth-child(even) { background: #f8fafc; }
    .affirmations { background: #f0fdf4; padding: 15px; border-radius: 8px; margin-bottom: 20px; border-left: 4px solid #00a896; }
    .affirmations h3 { color: #00a896; font-size: 14px; margin-bottom: 10px; }
    .affirmations ul { margin-left: 20px; }
    .affirmations li { margin-bottom: 5px; }
    .important-notes { background: #fefce8; border: 1px solid #fde047; border-radius: 5px; padding: 15px; margin-bottom: 20px; }
    .important-notes h4 { color: #a16207; font-size: 12px; margin-bottom: 10px; }
    .important-notes ul { margin-left: 15px; }
    .important-notes li { margin-bottom: 5px; font-size: 10px; }
    .tips-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 20px; }
    .tip-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 5px; padding: 10px; }
    .tip-card h4 { font-size: 11px; margin-bottom: 5px; color: #334155; }
    .tip-card p { font-size: 9px; margin: 0; }
    .footer { text-align: center; margin-top: 30px; padding-top: 15px; border-top: 1px solid #e2e8f0; font-size: 9px; color: #64748b; }
    @media print { body { padding: 15px; } .header { margin-bottom: 15px; } .section-title { margin: 20px 0 10px 0; } }
  </style>
</head>
<body>
  <div class="header">
    ${logoDataUrl ? `<img src="${logoDataUrl}" alt="Vitazia Wellness Logo"/>` : ''}
    <h1>Diet Plan for ${clientDetails.name}</h1>
    <p>Personalized Diet Plan for ${clientDetails.name}</p>
  </div>

  ${aiData.planFormat === 'modified' ? '' : `
  <div class="client-details">
    <h3>📋 Client Details</h3>
    <div class="client-details-grid">
      <div><span>Name:</span> ${clientDetails.name}</div>
      <div><span>Age:</span> ${clientDetails.age} years</div>
      <div><span>Gender:</span> ${clientDetails.gender}</div>
      <div><span>Height/Weight:</span> ${clientDetails.height}cm / ${clientDetails.weight}kg</div>
      <div><span>Skin Type:</span> ${clientDetails.skinType}</div>
      <div><span>Hair Type:</span> ${clientDetails.hairType}</div>
      <div><span>Goal:</span> ${clientDetails.goal}</div>
      <div><span>Diet Preference:</span> ${clientDetails.dietPreference}</div>
    </div>
  </div>`}

  ${(aiData.affirmations?.length ?? 0) > 0 ? `
  <div class="affirmations">
    <h3>Positive Affirmations for ${clientDetails.name}:</h3>
    <ul>
      ${(aiData.affirmations as string[]).map((a) => `<li>${a}</li>`).join('')}
    </ul>
  </div>` : ''}

  ${aiData.planFormat === 'modified' ? buildModifiedPlanBodyHtml(aiData) : buildMealTimeGridHtml(aiData.dayGroups ?? [])}

  ${(aiData.importantNotes?.length ?? 0) > 0 ? `
  <div class="important-notes">
    <h4>⚠️ Important Notes:</h4>
    <ul>
      ${(aiData.importantNotes as string[]).map((n) => `<li>${n}</li>`).join('')}
    </ul>
  </div>` : ''}

  ${(aiData.skinCareTips || aiData.hairCareTips || aiData.healthNotes || aiData.supplements) ? `
  <div class="tips-grid">
    ${aiData.skinCareTips ? `<div class="tip-card"><h4>🌸 Skin Care Tips</h4><p>${aiData.skinCareTips}</p></div>` : ''}
    ${aiData.hairCareTips ? `<div class="tip-card"><h4>💇 Hair Care Tips</h4><p>${aiData.hairCareTips}</p></div>` : ''}
    ${aiData.healthNotes ? `<div class="tip-card"><h4>🏥 Health Notes</h4><p>${aiData.healthNotes}</p></div>` : ''}
    ${aiData.supplements ? `<div class="tip-card"><h4>💊 Recommended Supplements</h4><p>${aiData.supplements}</p></div>` : ''}
  </div>` : ''}

  ${(aiData.weeklyGroceryList?.length ?? 0) > 0 ? `
  <div class="important-notes" style="background:#f0f7ff;border:1px solid #b3d1ff;border-radius:8px;padding:15px;margin-bottom:20px;">
    <h4 style="color:#1a5fb4;font-size:14px;margin-bottom:10px;">🛍️ Weekly Grocery List</h4>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;">
      ${(aiData.weeklyGroceryList as any[]).map((cat) => `
        <div style="background:white;border:1px solid #dee2e6;border-radius:5px;padding:10px;">
          <h4 style="font-size:11px;margin-bottom:5px;color:#1a5fb4;">${cat.category}</h4>
          <ul style="margin:0;padding-left:15px;font-size:9px;">
            ${(cat.items as string[]).map((item) => `<li>${item}</li>`).join('')}
          </ul>
        </div>
      `).join('')}
    </div>
  </div>` : ''}

  ${recipes.length > 0 ? `
  <div style="page-break-before: always; margin-top: 24px;">
    <h2 style="color: #5a7a32; font-size: 18px; border-bottom: 2px solid #5a7a32; padding-bottom: 6px; margin-bottom: 14px;">Recipes for mentioned meals</h2>
    ${recipes.map(r => `
      <div style="margin-bottom: 16px; page-break-inside: avoid;">
        <h3 style="color: #1a5fb4; font-size: 13px; margin-bottom: 6px;">${r.Meal_name}${r.Calories ? ` <span style="color: #5a7a32; font-weight: normal; font-size: 11px;">(${r.Calories} kcal)</span>` : ''}</h3>
        ${r.Ingredients ? `<div style="font-size: 11px; line-height: 1.5; color: #333; margin-bottom: 6px;"><strong>Ingredients:</strong><br/><span style="white-space: pre-wrap;">${r.Ingredients}</span></div>` : ''}
        <div style="font-size: 11px; line-height: 1.5; color: #333; margin-bottom: 6px;"><strong>Instructions:</strong><br/><span style="white-space: pre-wrap;">${r.Instructions}</span></div>
        ${r.Remarks ? `<div style="font-size: 11px; line-height: 1.5; color: #555;"><strong>Remarks:</strong><br/><span style="white-space: pre-wrap;">${r.Remarks}</span></div>` : ''}
      </div>
    `).join('')}
  </div>` : ''}

  ${affiliateProducts.length > 0 ? `
  <div style="margin-top: 24px; page-break-inside: avoid;">
    <h2 style="color: #b45309; font-size: 16px; border-bottom: 2px solid #f59e0b; padding-bottom: 6px; margin-bottom: 12px;">🛒 Shop Recommended Products</h2>
    <table style="width:100%;border-collapse:collapse;font-size:11px;">
      <thead>
        <tr>
          <th style="background:#f59e0b;color:white;padding:7px 10px;text-align:left;width:40%;">Product</th>
          <th style="background:#f59e0b;color:white;padding:7px 10px;text-align:left;">Buy Link</th>
        </tr>
      </thead>
      <tbody>
        ${affiliateProducts.map((p, i) => `
          <tr style="background:${i % 2 === 0 ? '#fffbeb' : '#ffffff'};">
            <td style="padding:7px 10px;border-bottom:1px solid #fde68a;font-weight:500;">${p.product_name}</td>
            <td style="padding:7px 10px;border-bottom:1px solid #fde68a;">
              <a href="${p.link}" style="color:#b45309;text-decoration:underline;word-break:break-all;">${p.link}</a>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  </div>` : ''}

  <div class="footer">
    <p>© ${new Date().getFullYear()} Vitazia Wellness - Personalized Nutrition Plan</p>
  </div>
</body>
</html>`;
  }

  // Structured plan (diet_plan_days)
  const days = ((plan.diet_plan_days ?? []) as any[]).sort(
    (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
  );

  return `<!DOCTYPE html>
<html>
<head>
  <title>${plan.plan_name || 'Diet Plan'}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Segoe UI', sans-serif; padding: 25px 35px; color: #334155; font-size: 11px; }
    .header { text-align: center; margin-bottom: 20px; border-bottom: 2px solid #00a896; padding-bottom: 15px; }
    .header h1 { color: #00a896; font-size: 18px; }
    .header p { color: #64748b; font-size: 12px; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 10px; }
    th { background: #00a896; color: white; padding: 8px; text-align: left; }
    td { padding: 8px; border-bottom: 1px solid #e2e8f0; }
    tr:nth-child(even) { background: #f8fafc; }
    .footer { text-align: center; margin-top: 25px; font-size: 9px; color: #64748b; }
  </style>
</head>
<body>
  <div class="header">
    <h1>${plan.plan_name || 'Diet Plan'}</h1>
    <p>Client: ${clientDetails.name}</p>
    ${plan.instructions ? `<p style="margin-top:6px;font-style:italic;">${plan.instructions}</p>` : ''}
  </div>
  <table>
    <thead>
      <tr>
        <th>Day</th><th>Breakfast</th><th>Lunch</th><th>Snacks</th><th>Dinner</th><th>Calories</th>
      </tr>
    </thead>
    <tbody>
      ${days.map((d: any) => `
        <tr>
          <td>${d.day_label}</td>
          <td>${d.breakfast_option?.name || '-'}</td>
          <td>${d.lunch_option?.name || '-'}</td>
          <td>${d.snacks_option?.name || '-'}</td>
          <td>${d.dinner_option?.name || '-'}</td>
          <td>${d.total_calories || 0} kcal</td>
        </tr>
      `).join('')}
    </tbody>
  </table>
  <div class="footer">© ${new Date().getFullYear()} Vitazia Wellness - Personalized Nutrition Plan</div>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Rich HTML builder — matches the AIDietPlanGenerator "Download PDF" format
// (green #116735 theme, Vitazia logo, full client details grid)
// ---------------------------------------------------------------------------

function buildRichAIPlanHtml(
  aiData: any,
  client: any,
  planMeta: { planName: string; weekLabel: string; weekNumber: number | string; dateRange: string; duration: string },
  recipes: Array<{ Meal_name: string; Ingredients: string; Instructions: string; Remarks: string; Calories: number | null }>,
  affiliateProducts: Array<{ product_name: string; link: string }>,
  logoDataUrl: string,
): string {
  const escapePlain = (s: string) =>
    (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const age = (() => {
    if (!client?.date_of_birth) return '--';
    const dob = new Date(client.date_of_birth);
    const today = new Date();
    let a = today.getFullYear() - dob.getFullYear();
    const m = today.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) a--;
    return a;
  })();

  const dayGroupTables = aiData.planFormat === 'modified'
    ? buildModifiedPlanBodyHtml(aiData)
    : buildMealTimeGridHtml(aiData.dayGroups ?? []);

  const recipesHtml = recipes.length === 0 ? '' : `
    <div style="page-break-before:always;margin-top:24px">
      <h2 style="color:#5a7a32;font-size:18px;border-bottom:2px solid #5a7a32;padding-bottom:6px;margin-bottom:14px">Recipes for mentioned meals</h2>
      ${recipes.map(r => `
        <div style="margin-bottom:16px;page-break-inside:avoid">
          <h3 style="color:#1a5fb4;font-size:13px;margin-bottom:6px">${escapePlain(r.Meal_name)}${r.Calories ? ` <span style="color:#5a7a32;font-weight:normal;font-size:11px">(${r.Calories} kcal)</span>` : ''}</h3>
          ${r.Ingredients ? `<div style="font-size:11px;line-height:1.5;color:#333;margin-bottom:6px"><strong>Ingredients:</strong><br/><span style="white-space:pre-wrap">${escapePlain(r.Ingredients)}</span></div>` : ''}
          <div style="font-size:11px;line-height:1.5;color:#333;margin-bottom:6px"><strong>Instructions:</strong><br/><span style="white-space:pre-wrap">${escapePlain(r.Instructions)}</span></div>
          ${r.Remarks ? `<div style="font-size:11px;line-height:1.5;color:#555"><strong>Remarks:</strong><br/><span style="white-space:pre-wrap">${escapePlain(r.Remarks)}</span></div>` : ''}
        </div>`).join('')}
    </div>`;

  const affiliateHtml = affiliateProducts.length === 0 ? '' : `
    <div style="margin-top:24px;page-break-inside:avoid">
      <h2 style="color:#b45309;font-size:16px;border-bottom:2px solid #f59e0b;padding-bottom:6px;margin-bottom:12px">🛒 Shop Recommended Products</h2>
      <table style="width:100%;border-collapse:collapse;font-size:11px">
        <thead><tr>
          <th style="background:#f59e0b;color:white;padding:7px 10px;text-align:left;width:40%">Product</th>
          <th style="background:#f59e0b;color:white;padding:7px 10px;text-align:left">Buy Link</th>
        </tr></thead>
        <tbody>
          ${affiliateProducts.map((p, i) => `
            <tr style="background:${i % 2 === 0 ? '#fffbeb' : '#ffffff'}">
              <td style="padding:7px 10px;border-bottom:1px solid #fde68a;font-weight:500">${p.product_name}</td>
              <td style="padding:7px 10px;border-bottom:1px solid #fde68a">
                <a href="${p.link}" style="color:#b45309;text-decoration:underline;word-break:break-all">${p.link}</a>
              </td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <title>${planMeta.planName}</title>
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;padding:25px 35px;color:#333;font-size:11px;line-height:1.4}
    .header{text-align:center;margin-bottom:25px;border-bottom:2px solid #5a7a32;padding-bottom:15px}
    .header img{width:105px;height:auto;margin-bottom:10px}
    .header h1{color:#5a7a32;font-size:20px;margin-bottom:5px}
    .header p{color:#666;font-size:12px}
    .client-details{background:#f0f7ff;border:1px solid #b3d1ff;border-radius:8px;padding:15px;margin-bottom:20px}
    .client-details h3{color:#1a5fb4;font-size:14px;margin-bottom:10px}
    .client-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;font-size:10px}
    .client-grid div{margin-bottom:5px}
    .client-grid span{font-weight:bold;color:#555}
    .condition-badge{display:inline-block;background:#e3f2fd;color:#1976d2;padding:2px 6px;border-radius:10px;font-size:9px;margin-right:4px;margin-bottom:4px}
    .affirmations{background:#fef9e7;padding:15px;border-radius:8px;margin-bottom:20px;border-left:4px solid #f39c12}
    .affirmations h3{color:#f39c12;font-size:14px;margin-bottom:10px}
    .affirmations ul{margin-left:20px}
    .affirmations li{margin-bottom:5px}
    table{width:100%;border-collapse:collapse;margin-bottom:20px;font-size:10px}
    th{background:#5a7a32;color:white;padding:8px;text-align:left;font-weight:bold}
    td{padding:8px;border-bottom:1px solid #ddd;vertical-align:top}
    tr:nth-child(even){background:#f9f9f9}
    .serving{background:#e8f5e8;padding:10px;border-radius:5px;margin-bottom:15px;font-size:10px}
    .oil-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin-bottom:15px}
    .oil-card{background:#f8f9fa;border:1px solid #dee2e6;border-radius:5px;padding:10px}
    .oil-card h4{font-size:11px;margin-bottom:5px;color:#495057}
    .oil-card ul{list-style:none;padding:0;margin:0}
    .oil-card li{font-size:9px;margin-bottom:2px}
    .notes-box{background:#fff3cd;border:1px solid #ffeaa7;border-radius:5px;padding:15px;margin-bottom:20px}
    .notes-box h4{color:#856404;font-size:12px;margin-bottom:10px}
    .notes-box ul{margin-left:15px}
    .notes-box li{margin-bottom:5px;font-size:10px}
    .grocery-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:20px}
    .grocery-card{background:#f8f9fa;border:1px solid #dee2e6;border-radius:5px;padding:10px}
    .grocery-card h4{font-size:11px;margin-bottom:5px;color:#495057}
    .grocery-card ul{list-style:none;padding:0;margin:0}
    .grocery-card li{font-size:9px;margin-bottom:2px}
    .tips-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:20px}
    .tip-card{background:#f8f9fa;border:1px solid #dee2e6;border-radius:5px;padding:10px}
    .tip-card h4{font-size:11px;margin-bottom:5px;color:#495057}
    .tip-card p{font-size:9px;margin:0}
    .section-title{color:#5a7a32;font-size:16px;font-weight:bold;margin:25px 0 15px;border-bottom:1px solid #d4e4bc;padding-bottom:5px}
    .footer{text-align:center;margin-top:30px;padding-top:15px;border-top:1px solid #ddd;font-size:9px;color:#999}
    @media print{body{padding:15px}}
  </style>
</head>
<body>
  <div class="header">
    ${logoDataUrl ? `<img src="${logoDataUrl}" alt="Vitazia Wellness Logo"/>` : ''}
    <h1>Diet Plan for ${client?.name ?? 'Client'}</h1>
    <p>Personalized Diet Plan for ${client?.name ?? 'Client'}</p>
  </div>

  ${aiData.planFormat === 'modified' ? '' : `
  <div class="client-details">
    <h3>📋 Client Details</h3>
    <div class="client-grid">
      <div><span>Name:</span> ${client?.name ?? '--'}</div>
      <div><span>Age:</span> ${age} years</div>
      <div><span>Gender:</span> ${client?.gender ?? 'Not specified'}</div>
      <div><span>Height/Weight:</span> ${client?.height ?? '--'}cm / ${client?.weight ?? '--'}kg</div>
      <div><span>Skin Type:</span> ${client?.skin_type ?? 'Not specified'}</div>
      <div><span>Hair Type:</span> ${client?.hair_type ?? 'Not specified'}</div>
      <div><span>Goal:</span> ${client?.goal ?? 'Not specified'}</div>
      <div><span>Diet Preference:</span> ${client?.diet_preference ?? 'Not specified'}</div>
      <div><span>Date:</span> ${planMeta.dateRange}</div>
      <div><span>Duration:</span> ${planMeta.duration} days</div>
    </div>
  </div>`}

  ${(aiData.affirmations?.length ?? 0) > 0 ? `
  <div class="affirmations">
    <h3>Positive Affirmations for ${client?.name ?? 'Client'}:</h3>
    <ul>${(aiData.affirmations as string[]).map(a => `<li>${a}</li>`).join('')}</ul>
  </div>` : ''}

  ${dayGroupTables}

  ${(aiData.importantNotes?.length ?? 0) > 0 ? `
  <div class="notes-box">
    <h4>⚠️ Important Notes:</h4>
    <ul style="padding-left:15px">${(aiData.importantNotes as string[]).map(n => `<li>${n}</li>`).join('')}</ul>
  </div>` : ''}

  ${(aiData.weeklyGroceryList?.length ?? 0) > 0 ? `
  <h3 class="section-title">🛒 Weekly Grocery List</h3>
  <div class="grocery-grid">
    ${(aiData.weeklyGroceryList as any[]).map((cat: any) => `
      <div class="grocery-card">
        <h4>${cat.category}</h4>
        <ul>${(cat.items as string[]).map(item => `<li>${item}</li>`).join('')}</ul>
      </div>`).join('')}
  </div>` : ''}

  ${(aiData.skinCareTips || aiData.hairCareTips || aiData.healthNotes || aiData.supplements) ? `
  <div class="tips-grid">
    ${aiData.skinCareTips ? `<div class="tip-card"><h4>✨ Skin Care Tips</h4><p>${aiData.skinCareTips}</p></div>` : ''}
    ${aiData.hairCareTips ? `<div class="tip-card"><h4>💇 Hair Care Tips</h4><p>${aiData.hairCareTips}</p></div>` : ''}
    ${aiData.healthNotes ? `<div class="tip-card"><h4>🏥 Health Notes</h4><p>${aiData.healthNotes}</p></div>` : ''}
    ${aiData.supplements ? `<div class="tip-card"><h4>💊 Recommended Supplements</h4><p>${aiData.supplements}</p></div>` : ''}
  </div>` : ''}

  ${recipesHtml}
  ${affiliateHtml}

  <div class="footer">© ${new Date().getFullYear()} Vitazia Wellness. This nutrition plan is personalized and should be followed as advised.</div>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Builds the exact same HTML used for download/print, as a plain string —
// shared by openDietPlanForPrint (download) and the Saved Diet Plans "View"
// dialog (preview), so the two can never drift apart again.
// ---------------------------------------------------------------------------

export async function buildDietPlanPreviewHtml(plan: any): Promise<string | null> {
  const isAI = plan.is_ai_generated && plan.ai_plan_data;

  if (!isAI) {
    // Non-AI structured plan — use the simple table layout
    return buildDietPlanHtml(plan) || null;
  }

  // Fetch logo, recipes and affiliate products in parallel
  const [logoDataUrl, recipes, affiliateProducts] = await Promise.all([
    (async () => {
      try {
        const res = await fetch('/vitazia-logo.jpg');
        const blob = await res.blob();
        return await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result as string);
          reader.readAsDataURL(blob);
        });
      } catch { return ''; }
    })(),
    fetchRecipesForAIPlan(plan.ai_plan_data),
    fetchAffiliateProductsForPlan(plan.ai_plan_data),
  ]);

  // Compute date range from plan metadata
  const aiData = plan.ai_plan_data;
  const startDateStr = aiData.editableStartDate ?? plan.start_date ?? aiData.startDate ?? '';
  const dayCount = parseInt(aiData.editableDayCount ?? '7') || 7;
  let dateRange = 'Not specified';
  if (startDateStr) {
    try {
      const start = new Date(startDateStr);
      const end = new Date(start);
      end.setDate(start.getDate() + dayCount - 1);
      const fmt = (d: Date) =>
        `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
      dateRange = `${fmt(start)} to ${fmt(end)}`;
    } catch { /* leave as Not specified */ }
  }

  const client = plan.clients ?? {};
  const planMeta = {
    planName: aiData.planName ?? plan.plan_name ?? 'Diet Plan',
    weekLabel: plan.plan_name ?? aiData.planName ?? 'Diet Plan',
    weekNumber: plan.week_number ?? '--',
    dateRange,
    duration: String(dayCount),
  };

  return buildRichAIPlanHtml(aiData, client, planMeta, recipes, affiliateProducts, logoDataUrl);
}

// ---------------------------------------------------------------------------
// Opens the plan in a new tab for browser print / Save as PDF
// ---------------------------------------------------------------------------

export async function openDietPlanForPrint(plan: any): Promise<void> {
  const html = await buildDietPlanPreviewHtml(plan);
  if (!html) return;
  const w = window.open('', '_blank');
  if (w) { w.document.write(html); w.document.close(); w.print(); }
}

// ---------------------------------------------------------------------------
// Renders the plan HTML off-screen, captures it with html2canvas, and
// returns a jsPDF Blob ready for Supabase storage upload.
// ---------------------------------------------------------------------------

export async function generateDietPlanPdfBlob(plan: any): Promise<Blob | null> {
  // Reuses the exact same HTML the "View" dialog previews (including the
  // richer themed layout + recipes/affiliate products for AI/modified
  // plans), so the file actually stored for the client is pixel-identical
  // to what staff reviewed before publishing.
  const html = await buildDietPlanPreviewHtml(plan);
  if (!html) return null;

  const container = document.createElement('div');
  container.style.cssText =
    'position:fixed;left:-9999px;top:0;width:794px;background:white;z-index:-1;';
  container.innerHTML = html;
  document.body.appendChild(container);

  try {
    const canvas = await html2canvas(container, {
      scale: 2,
      useCORS: true,
      logging: false,
      width: 794,
    });

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const ratio = canvas.width / pageW;
    const totalPdfH = canvas.height / ratio;

    let yOffset = 0;
    let firstPage = true;
    while (yOffset < totalPdfH) {
      if (!firstPage) pdf.addPage();
      firstPage = false;

      const sliceH = Math.min(pageH, totalPdfH - yOffset) * ratio;
      const sliceCanvas = document.createElement('canvas');
      sliceCanvas.width = canvas.width;
      sliceCanvas.height = sliceH;
      const ctx = sliceCanvas.getContext('2d')!;
      ctx.drawImage(
        canvas,
        0, yOffset * ratio,
        canvas.width, sliceH,
        0, 0,
        canvas.width, sliceH,
      );
      pdf.addImage(
        sliceCanvas.toDataURL('image/jpeg', 0.92),
        'JPEG',
        0, 0,
        pageW, sliceH / ratio,
      );
      yOffset += pageH;
    }

    return pdf.output('blob');
  } finally {
    document.body.removeChild(container);
  }
}
