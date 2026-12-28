/** The conversion funnel and the ad costs. Only for admins. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  CURRENCIES,
  NO_COORDINATOR,
  buildFunnel,
  withAdInfo,
  type AdCurrency,
  type AdInfo,
  type Funnel,
  type Spend,
} from "./funnel";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDate } from "./india-week";
import { NEEDS_GROWTH_MIGRATION } from "./lead-origin";
import { requireAdmin } from "./require-admin";

type Row = Record<string, unknown>;
type Done = { message: string };
export type Choice = { value: string; label: string };

async function admin(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  throw new Error(
    isMissingSchemaError(error) ? NEEDS_GROWTH_MIGRATION : "That did not work. Try again.",
  );
}

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => !Number.isNaN(Date.parse(d)), "Not a date.");
const MAX_DAYS = 366;
const period = z
  .object({ from: day, to: day })
  .refine((p) => p.from <= p.to && addDays(p.from, MAX_DAYS) > p.to, "Choose at most one year.");

export type FunnelPage = {
  funnel: Funnel;
  currency: AdCurrency;
  hasSpendTable: boolean;
  countries: string[];
  ads: Choice[];
  coordinators: Choice[];
};

export const getFunnel = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        period,
        country: z.string().max(100).nullable(),
        ad: z.string().max(220).nullable(),
        coordinator: z.string().max(40).nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<FunnelPage> => {
    await requireAdmin(context);
    const db = await admin();
    const { loadAdMoney, loadFunnelLeads } = await import("./funnel.server");
    const [leads, money, staff] = await Promise.all([
      loadFunnelLeads(db, data.period),
      loadAdMoney(db, data.period),
      db.from("users").select("id, full_name").order("full_name"),
    ]);
    if (staff.error) fail(staff.error);
    const named = leads.map((lead) => withAdInfo(lead, money.ads));
    const adNames = new Map<string, string>();
    for (const lead of named) {
      if (lead.adId) adNames.set(`ad:${lead.adId}`, lead.adName ?? `Ad ${lead.adId}`);
    }
    const campaigns = new Set([
      ...named.flatMap((lead) => lead.campaign ?? []),
      ...money.spend.flatMap((s) => (s.target === "campaign" ? s.key : [])),
    ]);
    const used = new Set(leads.map((lead) => lead.coordinatorId));
    return {
      funnel: buildFunnel({
        leads,
        spend: money.spend,
        ads: money.ads,
        filter: { ...data.period, ...data },
      }),
      currency: money.currency,
      hasSpendTable: money.isReady,
      countries: [...new Set(leads.map((lead) => lead.country))].sort(),
      ads: [
        ...[...campaigns].sort().map((name) => ({
          value: `campaign:${name}`,
          label: `Campaign: ${name}`,
        })),
        ...[...adNames].map(([value, label]) => ({ value, label })),
      ],
      coordinators: [
        ...((staff.data ?? []) as Row[])
          .filter((s) => used.has(s.id as string))
          .map((s) => ({ value: s.id as string, label: s.full_name as string })),
        ...(used.has(null) ? [{ value: NO_COORDINATOR, label: "No coordinator" }] : []),
      ],
    };
  });

export const sendFunnelEmailNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Done> => {
    await requireAdmin(context);
    const { sendWeeklyFunnel } = await import("./funnel.server");
    return { message: await sendWeeklyFunnel(await admin()) };
  });

/* ---------- ads and what they cost ---------- */

export type SpendEntry = Spend & { id: string };
export type AdSettings = {
  isReady: boolean;
  currency: AdCurrency;
  /** Every ad that brought a lead, and those with a name or a cost. */
  ads: Array<AdInfo & { leads: number }>;
  campaigns: string[];
  spend: SpendEntry[];
};
const SHOWN_DAYS = 60;

export const getAdSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdSettings> => {
    await requireAdmin(context);
    const db = await admin();
    const to = indiaDate(new Date());
    const { loadAdMoney } = await import("./funnel.server");
    const { allRows } = await import("./all-rows");
    const money = await loadAdMoney(db, { from: addDays(to, -SHOWN_DAYS), to: addDays(to, 31) });
    if (!money.isReady) {
      return { isReady: false, currency: money.currency, ads: [], campaigns: [], spend: [] };
    }
    const [clicks, entries] = await Promise.all([
      allRows((from, end) =>
        db
          .from("lead_attribution")
          .select("ad_id, ad_name, campaign_name")
          .not("ad_id", "is", null)
          .eq("is_first_touch", true)
          .order("created_at")
          .range(from, end),
      ),
      db
        .from("ad_spend")
        .select("id, spent_on, target, target_key, amount")
        .gte("spent_on", addDays(to, -SHOWN_DAYS))
        .order("spent_on", { ascending: false })
        .limit(500),
    ]);
    if (entries.error) fail(entries.error);
    const ads = new Map<string, AdInfo & { leads: number }>(
      money.ads.map((ad) => [ad.adId, { ...ad, leads: 0 }]),
    );
    for (const click of clicks) {
      const adId = click.ad_id as string;
      const ad = ads.get(adId) ?? { adId, name: null, campaign: null, leads: 0 };
      ads.set(adId, {
        ...ad,
        name: ad.name ?? (click.ad_name as string | null),
        campaign: ad.campaign ?? (click.campaign_name as string | null),
        leads: ad.leads + 1,
      });
    }
    const spend = ((entries.data ?? []) as Row[]).map((s) => ({
      id: s.id as string,
      date: s.spent_on as string,
      target: s.target as Spend["target"],
      key: s.target_key as string,
      amount: Number(s.amount),
    }));
    return {
      isReady: true,
      currency: money.currency,
      ads: [...ads.values()].sort((a, b) => b.leads - a.leads),
      campaigns: [
        ...new Set([
          ...[...ads.values()].flatMap((ad) => ad.campaign ?? []),
          ...spend.flatMap((s) => (s.target === "campaign" ? s.key : [])),
        ]),
      ].sort(),
      spend,
    };
  });

const name = z.string().trim().max(200);

export const saveAd = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ adId: z.string().trim().min(1, "Enter the ad ID.").max(100), name, campaign: name })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { error } = await (await admin()).from("ads").upsert(
      {
        ad_id: data.adId,
        name: data.name || null,
        campaign: data.campaign || null,
        updated_by: staffId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "ad_id" },
    );
    if (error) fail(error);
    return { message: "Ad saved." };
  });

const MAX_SPEND_DAYS = 92;

/** The cost of a day, or the same cost for each day of a period. A day entered again is replaced. */
export const saveSpend = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        period: period.refine(
          (p) => addDays(p.from, MAX_SPEND_DAYS) > p.to,
          `Enter at most ${MAX_SPEND_DAYS} days at once.`,
        ),
        target: z.enum(["ad", "campaign"]),
        key: name.min(1, "Choose an ad or a campaign."),
        amount: z.number().min(0).max(100_000_000),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const db = await admin();
    const settings = await db.from("ads").select("ad_id, campaign");
    if (settings.error) fail(settings.error);
    const { data: clicks } = await db
      .from("lead_attribution")
      .select("ad_id, campaign_name")
      .not("campaign_name", "is", null)
      .not("ad_id", "is", null)
      .limit(1000);
    const campaigns = new Map<string, string>();
    for (const c of (clicks ?? []) as Row[]) {
      campaigns.set(c.ad_id as string, c.campaign_name as string);
    }
    for (const a of (settings.data ?? []) as Row[]) {
      if (a.campaign) campaigns.set(a.ad_id as string, a.campaign as string);
    }
    // The same money may not count for the ad and for its campaign.
    const others =
      data.target === "ad"
        ? [campaigns.get(data.key) ?? ""].filter(Boolean)
        : [...campaigns].filter(([, campaign]) => campaign === data.key).map(([adId]) => adId);
    if (others.length) {
      const { data: double, error } = await db
        .from("ad_spend")
        .select("id")
        .eq("target", data.target === "ad" ? "campaign" : "ad")
        .in("target_key", others)
        .gte("spent_on", data.period.from)
        .lte("spent_on", data.period.to)
        .limit(1);
      if (error) fail(error);
      if (double?.length) {
        throw new Error(
          data.target === "ad"
            ? "These days already have a cost for this ad's campaign. Enter each cost once."
            : "These days already have a cost for an ad of this campaign. Enter each cost once.",
        );
      }
    }
    const rows: Row[] = [];
    for (let date = data.period.from; date <= data.period.to; date = addDays(date, 1)) {
      rows.push({
        spent_on: date,
        target: data.target,
        target_key: data.key,
        amount: data.amount,
        entered_by: staffId,
        updated_at: new Date().toISOString(),
      });
    }
    const { error } = await db
      .from("ad_spend")
      .upsert(rows, { onConflict: "spent_on,target,target_key" });
    if (error) fail(error);
    return { message: rows.length === 1 ? "Cost saved." : `Cost saved for ${rows.length} days.` };
  });

export const deleteSpend = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    await requireAdmin(context);
    const { error } = await (await admin()).from("ad_spend").delete().eq("id", data.id);
    if (error) fail(error);
    return { message: "Cost deleted." };
  });

export const saveAdCurrency = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ currency: z.enum(CURRENCIES) }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { error } = await (await admin()).from("app_settings").upsert(
      {
        key: "ads",
        value: { currency: data.currency },
        updated_by: staffId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" },
    );
    if (error) fail(error);
    return { message: "Currency saved. Amounts are not converted." };
  });
