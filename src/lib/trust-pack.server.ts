/** The trust pack on the server: drafted from saved data, sent only after approval. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCaseDoctors, loadQuotationDraft, withQuotationWords } from "./case-doctor.server";
import { sendPatientWhatsApp } from "./case-journey.server";
import { claim, isClosed, release } from "./doctor-calls.server";
import { isMissingSchemaError } from "./hospital-profile";
import { HOSPITAL_PHOTO_BUCKET } from "./hospitals.functions";
import { parseHospitalWording } from "./quotation-draft";
import {
  MAX_REVIEW_LENGTH,
  TRUST_PACK_ACTION,
  buildTrustPack,
  reviewsFor,
  type TrustHospital,
  type TrustPhoto,
} from "./trust-pack";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;
const list = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : [];

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

/** Makes a new draft from what is saved now. An older draft goes; a sent one stays. */
export async function draftTrustPack(
  admin: SupabaseClient,
  input: { caseId: string; quotationId?: string; staffId: string | null },
): Promise<string> {
  const quotation = await loadQuotationDraft(admin, input.caseId, input.quotationId);
  if (!quotation?.draft.hospitals.length) {
    throw new Error("Make a quotation with a hospital first.");
  }
  const { hospitals: written, patient } = quotation.draft;
  const [doctors, saved, [lead], reviews] = await Promise.all([
    loadCaseDoctors(admin, input.caseId),
    rows(
      admin
        .from("hospitals")
        .select("*")
        .in(
          "id",
          written.map((h) => h.id),
        ),
    ),
    rows(admin.from("cases").select("disease, diagnosis").eq("id", input.caseId)),
    rows(
      admin
        .from("patient_reviews")
        // Everything, because migration 0026 adds the kind and the case of a review.
        .select("*, case_feedback ( case_id )")
        .not("approved_at", "is", null)
        .not("text_ar", "is", null)
        .order("approved_at", { ascending: false })
        .limit(300),
    ),
  ]);
  const hospitals = written.map((h): TrustHospital => {
    const row = saved.find((r) => r.id === h.id) ?? {};
    const wording = parseHospitalWording(row.quotation_details);
    const centres = wording.centres.length ? wording.centres : h.centresOfExcellence;
    const accreditations = list(row.accreditations);
    return {
      name: { ar: text(wording.nameAr) ?? text(h.name.ar), en: text(row.name) ?? h.name.en },
      city: { ar: text(wording.cityAr) ?? text(h.city.ar), en: text(row.city) ?? text(h.city.en) },
      accreditations: accreditations.length ? accreditations : h.accreditations,
      specialties: {
        ar: centres.flatMap((c) => text(c.ar) ?? []),
        en: list(row.specialties).length
          ? list(row.specialties)
          : centres.flatMap((c) => text(c.en) ?? []),
      },
      doctor: withQuotationWords(doctors.get(h.id), h),
      photoPaths: [...list([row.photo_path]), ...list(row.extra_photos)],
    };
  });
  const condition = [text(patient.condition.en), text(lead?.diagnosis), text(lead?.disease)]
    .filter(Boolean)
    .join(" ");
  const pack = buildTrustPack({
    hospitals,
    reviews: reviewsFor(
      condition,
      reviews
        .filter(
          (r) =>
            r.kind !== "video" &&
            (r.case_id ?? one(r.case_feedback)?.case_id) !== input.caseId &&
            (r.text_ar as string).length <= MAX_REVIEW_LENGTH,
        )
        .map((r) => ({
          treatment: r.treatment as string,
          countryAr: (r.country_ar as string) ?? "",
          textAr: r.text_ar as string,
        })),
    ),
  });
  const { error: clearing } = await admin
    .from("trust_packs")
    .delete()
    .eq("case_id", input.caseId)
    .eq("status", "draft")
    .is("busy_since", null);
  if (clearing) throw clearing;
  const { error } = await admin.from("trust_packs").insert({
    case_id: input.caseId,
    quotation_id: quotation.id,
    text_ar: pack.text,
    photos: pack.photos,
    missing: pack.missing,
    created_by: input.staffId,
  });
  if ((error as { code?: string } | null)?.code === "23505") {
    throw new Error("A trust pack for this patient is on its way. Wait a moment.");
  }
  if (error) throw error;
  return "The trust pack is ready. Check it, then approve it.";
}

/** After a quotation was sent. Once for each lead; later ones are made with the button. */
export async function draftAfterQuotation(
  admin: SupabaseClient,
  input: { quotationId: string },
): Promise<void> {
  const [quotation] = await rows(
    admin.from("patient_quotations").select("case_id").eq("id", input.quotationId),
  );
  if (!quotation) return;
  const caseId = quotation.case_id as string;
  const earlier = await rows(
    admin.from("trust_packs").select("status, quotation_id").eq("case_id", caseId),
  );
  // Sent or skipped before, or the draft of this quotation waits already.
  if (earlier.some((p) => p.status !== "draft" || p.quotation_id === input.quotationId)) return;
  await draftTrustPack(admin, { caseId, quotationId: input.quotationId, staffId: null });
}

type Staff = { personId: string; person: Row | null | undefined; staffId: string };

export async function decideTrustPack(
  admin: SupabaseClient,
  input: {
    packId: string;
    caseId: string;
    decision: { kind: "send" | "phone"; text: string } | { kind: "skip" };
    staff: Staff;
  },
): Promise<string> {
  const { packId, caseId, decision, staff } = input;
  const [pack] = await rows(
    admin.from("trust_packs").select("photos").eq("id", packId).eq("case_id", caseId),
  );
  if (!pack) throw new Error("This trust pack is not there any more.");
  await claim(admin, "trust_packs", packId, ["draft"]);
  const photos = pack.photos as TrustPhoto[];
  let message = decision.kind === "skip" ? "Skipped." : "Written down as sent.";
  if (decision.kind === "send") {
    try {
      const images = await Promise.all(
        photos.map(async (photo) => {
          const { data } = await admin.storage
            .from(HOSPITAL_PHOTO_BUCKET)
            .createSignedUrl(photo.path, 60 * 60);
          return { url: data?.signedUrl ?? null, label: photo.label };
        }),
      );
      message = await sendPatientWhatsApp(admin, {
        caseId,
        ...staff,
        text: decision.text,
        images,
      });
    } catch (error) {
      await release(admin, "trust_packs", packId);
      throw error;
    }
  }
  const isSent = decision.kind !== "skip";
  const { error } = await admin
    .from("trust_packs")
    .update({
      status: isSent ? "sent" : "skipped",
      busy_since: null,
      decided_by: staff.staffId,
      decided_at: new Date().toISOString(),
      ...(decision.kind === "skip"
        ? {}
        : {
            text_ar: decision.text,
            method: decision.kind === "send" ? "whatsapp" : "phone",
          }),
    })
    .eq("id", packId);
  if (error) console.error("[trust-pack] a sent pack could not be marked.");
  const { error: logError } = await admin.from("ai_intake_audit").insert({
    case_id: caseId,
    action: TRUST_PACK_ACTION,
    human_change: {
      event: isSent ? "sent" : "skipped",
      ...(isSent ? { method: decision.kind === "send" ? "whatsapp" : "phone" } : {}),
      ...(decision.kind === "send" ? { photos: photos.length } : {}),
    },
    changed_by: staff.staffId,
  });
  if (logError) console.error("[trust-pack] a timeline entry could not be saved.");
  return message;
}

/* ---------- for the pages ---------- */

export type TrustPackItem = {
  id: string;
  caseId: string;
  leadId: string;
  name: string;
  status: "draft" | "sent" | "skipped";
  isUnsure: boolean;
  text: string;
  photos: { url: string | null; label: string }[];
  missing: string[];
  decidedAt: string | null;
};

/** The newest pack of one lead, or every draft. Null before migration 0023. */
export async function loadTrustPacks(
  db: SupabaseClient,
  caseId: string | null,
): Promise<TrustPackItem[] | null> {
  const { LEAD_COLUMNS, readLead } = await import("./calls.server");
  let query = db
    .from("trust_packs")
    .select(`*, cases!trust_packs_case_id_fkey ( ${LEAD_COLUMNS}, status )`)
    .order("created_at", { ascending: false })
    .limit(caseId ? 1 : 50);
  query = caseId ? query.eq("case_id", caseId) : query.eq("status", "draft");
  const { data, error } = await query;
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  return Promise.all(
    ((data ?? []) as Row[])
      .filter((row) => one(row.cases) && (caseId || !isClosed(one(row.cases))))
      .map(async (row) => {
        const lead = readLead(one(row.cases) as Row);
        const busy = text(row.busy_since);
        // The list shows no photos, so it needs no links to them.
        const photos = caseId && row.status === "draft" ? (row.photos as TrustPhoto[]) : [];
        return {
          id: row.id as string,
          caseId: lead.caseId,
          leadId: lead.leadId,
          name: lead.name,
          status: row.status as TrustPackItem["status"],
          isUnsure: Boolean(busy && Date.parse(busy) < Date.now() - 3 * 60_000),
          text: row.text_ar as string,
          photos: await Promise.all(
            photos.map(async (photo) => {
              const { data: signed } = await db.storage
                .from(HOSPITAL_PHOTO_BUCKET)
                .createSignedUrl(photo.path, 60 * 60);
              return { url: signed?.signedUrl ?? null, label: photo.label };
            }),
          ),
          missing: list(row.missing),
          decidedAt: text(row.decided_at),
        };
      }),
  );
}
