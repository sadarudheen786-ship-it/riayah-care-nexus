/**
 * Hospital profiles: staff can read them, only the admin can change them.
 * Reads use the signed-in user's client (RLS applies); writes check the admin
 * role first and then use the service-role client.
 *
 * Works before migration 0014 is applied: the new columns read as empty, the
 * contacts list is empty, and saving profile-only fields asks for 0014.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NEEDS_CARE_MIGRATION } from "./arrival";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { hasAdminRole } from "./auth-access";
import { NEEDS_SALES_MIGRATION } from "./first-reply";
import {
  CONTACT_PURPOSES,
  HOSPITAL_PHOTO_TYPES,
  MAX_HOSPITAL_PHOTO_BYTES,
  cleanChips,
  hospitalPhotoPath,
  sniffImageType,
  isMissingSchemaError,
  pickOpinionEmail,
  safeHttpUrl,
} from "./hospital-profile";
import {
  hospitalWordingSchema,
  parseHospitalWording,
  type HospitalWording,
} from "./quotation-draft";

export const HOSPITAL_PHOTO_BUCKET = "hospital-photos";
export const MAX_EXTRA_PHOTOS = 2;
const NEEDS_MIGRATION = "Apply migration 0014 (hospital profiles) in Supabase first.";

type Context = { supabase: SupabaseClient<Database>; userId: string };

async function requireAdmin(context: Context) {
  const { data } = await context.supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", context.userId);
  if (!hasAdminRole((data ?? []).map((r) => r.role as string))) {
    throw new Error("Only the admin can change hospital profiles.");
  }
}

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export type HospitalEmailContact = {
  id: string;
  email: string;
  purpose: string;
  label: string | null;
  isDefault: boolean;
};

export type HospitalProfile = {
  id: string;
  name: string;
  city: string | null;
  country: string;
  address: string | null;
  website: string | null;
  email: string | null;
  phone: string | null;
  contactPerson: string | null;
  internationalDesk: boolean;
  internationalDeskContact: string | null;
  /** For an emergency at night (migration 0027). */
  emergencyPhone: string | null;
  googleMapsUrl: string | null;
  accreditation: string | null;
  accreditations: string[];
  specialties: string[];
  notes: string | null;
  isActive: boolean;
  photoPath: string | null;
  photoUrl: string | null;
  /** Up to two more photos, for the trust pack. Null before migration 0023. */
  extraPhotos: { path: string; url: string | null }[] | null;
  photoCredit: string | null;
  photoSourceUrl: string | null;
  profileCheckedAt: string | null;
  contacts: HospitalEmailContact[];
  /** Where Send to hospital emails go. */
  opinionEmail: string | null;
  /** False until migration 0014 is applied. */
  profileReady: boolean;
  /** Arabic name, "about" text and website page used in patient quotations. */
  wording: HospitalWording;
  /** False until migration 0016 is applied. */
  wordingReady: boolean;
};

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
const list = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

// The finance field (commission_percentage) is deliberately never returned.
function toProfile(
  row: Row,
  contacts: HospitalEmailContact[],
  photoUrl: string | null,
  extraPhotos: HospitalProfile["extraPhotos"],
): HospitalProfile {
  return {
    id: row.id as string,
    name: row.name as string,
    city: text(row.city),
    country: (text(row.country) ?? "India") as string,
    address: text(row.address),
    website: text(row.website),
    email: text(row.email),
    phone: text(row.phone),
    contactPerson: text(row.contact_person),
    internationalDesk: Boolean(row.international_desk),
    internationalDeskContact: text(row.international_desk_contact),
    emergencyPhone: text(row.emergency_phone),
    googleMapsUrl: text(row.google_maps_url),
    accreditation: text(row.accreditation),
    accreditations: list(row.accreditations),
    specialties: list(row.specialties),
    notes: text(row.notes),
    isActive: Boolean(row.is_active),
    photoPath: text(row.photo_path),
    photoUrl,
    extraPhotos,
    photoCredit: text(row.photo_credit),
    photoSourceUrl: text(row.photo_source_url),
    profileCheckedAt: text(row.profile_checked_at),
    contacts,
    opinionEmail: pickOpinionEmail(contacts, text(row.email)),
    profileReady: "photo_path" in row,
    wording: parseHospitalWording(row.quotation_details),
    wordingReady: "quotation_details" in row,
  };
}

async function contactsFor(db: SupabaseClient, hospitalId: string) {
  const { loadHospitalContacts } = await import("./hospital-contacts.server");
  const map = await loadHospitalContacts(db, [hospitalId]);
  return (map.get(hospitalId) ?? []).map((c): HospitalEmailContact => ({
    id: c.id,
    email: c.email,
    purpose: c.purpose,
    label: c.label,
    isDefault: c.isDefault,
  }));
}

export const getHospitalProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<HospitalProfile> => {
    const db = context.supabase as unknown as SupabaseClient;
    const { data: row, error } = await db
      .from("hospitals")
      .select("*")
      .eq("id", data.id)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) throw error;
    if (!row) throw new Error("Hospital not found.");
    const contacts = await contactsFor(db, data.id);
    let photoUrl: string | null = null;
    const photoPath = text((row as Row).photo_path);
    if (photoPath) {
      // Signed with the user's own client, so the bucket's staff-read policy applies.
      const { data: signed } = await context.supabase.storage
        .from(HOSPITAL_PHOTO_BUCKET)
        .createSignedUrl(photoPath, 60 * 60);
      photoUrl = signed?.signedUrl ?? null;
    }
    const extraPhotos =
      "extra_photos" in row
        ? await Promise.all(
            list((row as Row).extra_photos).map(async (path) => {
              const { data: signed } = await context.supabase.storage
                .from(HOSPITAL_PHOTO_BUCKET)
                .createSignedUrl(path, 60 * 60);
              return { path, url: signed?.signedUrl ?? null };
            }),
          )
        : null;
    return toProfile(row as Row, contacts, photoUrl, extraPhotos);
  });

export type HospitalSummary = {
  id: string;
  name: string;
  city: string | null;
  country: string;
  specialties: string[];
  accreditations: string[];
  opinionEmail: string | null;
  hasPhoto: boolean;
};

export const listHospitalProfiles = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<HospitalSummary[]> => {
    const db = context.supabase as unknown as SupabaseClient;
    const { data, error } = await db
      .from("hospitals")
      .select("*")
      .is("deleted_at", null)
      .eq("is_active", true)
      .order("name");
    if (error) throw error;
    const rows = (data ?? []) as Row[];
    const { resolveOpinionEmails } = await import("./hospital-contacts.server");
    const emails = await resolveOpinionEmails(
      db,
      rows.map((r) => ({ id: r.id as string, email: text(r.email) })),
    );
    return rows.map((r) => ({
      id: r.id as string,
      name: r.name as string,
      city: text(r.city),
      country: (text(r.country) ?? "India") as string,
      specialties: list(r.specialties),
      accreditations: list(r.accreditations),
      opinionEmail: emails.get(r.id as string) ?? null,
      hasPhoto: Boolean(text(r.photo_path)),
    }));
  });

const optionalText = (max: number) => z.string().trim().max(max).optional().default("");
const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .optional()
  .default("")
  .refine((v) => !v || safeHttpUrl(v) !== null, "Use a full web address starting with https://");

const profileInput = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(2).max(160),
  city: optionalText(80),
  country: z.string().trim().min(2).max(80),
  address: optionalText(400),
  website: optionalUrl,
  email: z.string().trim().toLowerCase().email().max(200).or(z.literal("")),
  phone: optionalText(60),
  contactPerson: optionalText(120),
  internationalDesk: z.boolean(),
  internationalDeskContact: optionalText(200),
  emergencyPhone: optionalText(40),
  googleMapsUrl: optionalUrl,
  accreditation: optionalText(200),
  accreditations: z.array(z.string().max(120)).max(60),
  specialties: z.array(z.string().max(120)).max(60),
  notes: z.string().max(20000).optional().default(""),
  photoCredit: optionalText(300),
  photoSourceUrl: optionalUrl,
  profileCheckedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .or(z.literal(""))
    .optional()
    .default(""),
});

export const saveHospitalProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => profileInput.parse(input))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const base = {
      name: data.name,
      city: data.city || null,
      country: data.country,
      address: data.address || null,
      website: data.website ? safeHttpUrl(data.website) : null,
      email: data.email || null,
      phone: data.phone || null,
      contact_person: data.contactPerson || null,
      international_desk: data.internationalDesk,
      international_desk_contact: data.internationalDeskContact || null,
      google_maps_url: data.googleMapsUrl ? safeHttpUrl(data.googleMapsUrl) : null,
      accreditation: data.accreditation || null,
      accreditations: cleanChips(data.accreditations),
      specialties: cleanChips(data.specialties),
      notes: data.notes.trim() ? data.notes : null,
    };
    const profileFields = {
      photo_credit: data.photoCredit || null,
      photo_source_url: data.photoSourceUrl ? safeHttpUrl(data.photoSourceUrl) : null,
      profile_checked_at: data.profileCheckedAt || null,
    };
    const { error } = await db
      .from("hospitals")
      .update({ ...base, ...profileFields })
      .eq("id", data.id)
      .is("deleted_at", null);
    const { error: phoneError } = await db
      .from("hospitals")
      .update({ emergency_phone: data.emergencyPhone || null })
      .eq("id", data.id)
      .is("deleted_at", null);
    if (phoneError && !isMissingSchemaError(phoneError)) throw phoneError;
    if (phoneError && data.emergencyPhone) {
      return {
        message: `${data.name} saved, except the emergency number. ${NEEDS_CARE_MIGRATION}`,
      };
    }
    if (!error) return { message: `${data.name} saved.` };
    if (!isMissingSchemaError(error)) throw error;
    // 0014 not applied yet: save what the table already has, and say what was left out.
    const { error: baseError } = await db.from("hospitals").update(base).eq("id", data.id);
    if (baseError) throw baseError;
    const leftOut = Object.values(profileFields).some(Boolean);
    return {
      message: leftOut
        ? `${data.name} saved, except the photo credit, source and checked date. ${NEEDS_MIGRATION}`
        : `${data.name} saved.`,
    };
  });

export const saveHospitalWording = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ hospitalId: z.string().uuid(), wording: hospitalWordingSchema }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { error } = await db
      .from("hospitals")
      .update({ quotation_details: data.wording })
      .eq("id", data.hospitalId)
      .is("deleted_at", null);
    if (error) {
      if (isMissingSchemaError(error)) {
        throw new Error("Apply migration 0016 (patient quotations) in Supabase first.");
      }
      throw error;
    }
    return { message: "Quotation details saved." };
  });

export const uploadHospitalPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        hospitalId: z.string().uuid(),
        base64: z
          .string()
          .min(10)
          .max(Math.ceil((MAX_HOSPITAL_PHOTO_BYTES * 4) / 3) + 8),
        /** One more photo, next to the main one. */
        isExtra: z.boolean().default(false),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { base64ToBytes } = await import("./intake/bytes");
    const bytes = base64ToBytes(data.base64);
    if (bytes.byteLength > MAX_HOSPITAL_PHOTO_BYTES) throw new Error("The photo is over 5 MB.");
    const mimeType = sniffImageType(bytes);
    if (!mimeType || !HOSPITAL_PHOTO_TYPES.includes(mimeType)) {
      throw new Error("Use a JPEG, PNG or WebP photo.");
    }
    const db = await adminDb();
    const { data: row, error: readError } = await db
      .from("hospitals")
      .select("*")
      .eq("id", data.hospitalId)
      .is("deleted_at", null)
      .maybeSingle();
    if (readError) throw readError;
    if (!row) throw new Error("Hospital not found.");
    if (!("photo_path" in row)) throw new Error(NEEDS_MIGRATION);
    const extra = list((row as Row).extra_photos);
    if (data.isExtra) {
      if (!("extra_photos" in row)) throw new Error(NEEDS_SALES_MIGRATION);
      if (extra.length >= MAX_EXTRA_PHOTOS) throw new Error("Remove one of these photos first.");
      if (mimeType === "image/webp") throw new Error("WhatsApp needs a JPEG or PNG photo.");
    }

    const path = hospitalPhotoPath(data.hospitalId, mimeType);
    const { error: uploadError } = await db.storage
      .from(HOSPITAL_PHOTO_BUCKET)
      .upload(path, bytes, { contentType: mimeType, upsert: false });
    if (uploadError) {
      if (/bucket not found/i.test(uploadError.message)) throw new Error(NEEDS_MIGRATION);
      throw uploadError;
    }
    const { error: updateError } = await db
      .from("hospitals")
      .update(data.isExtra ? { extra_photos: [...extra, path] } : { photo_path: path })
      .eq("id", data.hospitalId);
    if (updateError) {
      await db.storage.from(HOSPITAL_PHOTO_BUCKET).remove([path]);
      throw updateError;
    }
    const previous = text((row as Row).photo_path);
    if (!data.isExtra && previous && previous !== path) {
      await db.storage.from(HOSPITAL_PHOTO_BUCKET).remove([previous]);
    }
    return { message: "Photo uploaded." };
  });

export const removeExtraPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ hospitalId: z.string().uuid(), path: z.string().max(200) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { data: row, error } = await db
      .from("hospitals")
      .select("*")
      .eq("id", data.hospitalId)
      .maybeSingle();
    if (error) throw error;
    const extra = list((row as Row | null)?.extra_photos);
    if (!extra.includes(data.path)) return { message: "This photo is gone already." };
    const { error: updateError } = await db
      .from("hospitals")
      .update({ extra_photos: extra.filter((path) => path !== data.path) })
      .eq("id", data.hospitalId);
    if (updateError) throw updateError;
    await db.storage.from(HOSPITAL_PHOTO_BUCKET).remove([data.path]);
    return { message: "Photo removed." };
  });

export const removeHospitalPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ hospitalId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { data: row, error } = await db
      .from("hospitals")
      .select("*")
      .eq("id", data.hospitalId)
      .maybeSingle();
    if (error) throw error;
    const previous = row ? text((row as Row).photo_path) : null;
    if (!previous) return { message: "No photo to remove." };
    const { error: updateError } = await db
      .from("hospitals")
      .update({ photo_path: null, photo_credit: null, photo_source_url: null })
      .eq("id", data.hospitalId);
    if (updateError) throw updateError;
    await db.storage.from(HOSPITAL_PHOTO_BUCKET).remove([previous]);
    return { message: "Photo removed." };
  });

const purposeValues = CONTACT_PURPOSES.map((p) => p.value) as [string, ...string[]];

export const addHospitalEmailContact = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        hospitalId: z.string().uuid(),
        email: z.string().trim().toLowerCase().email().max(200),
        purpose: z.enum(purposeValues),
        label: z.string().trim().max(120).optional().default(""),
        makeDefault: z.boolean().optional().default(false),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { data: existing, error: readError } = await db
      .from("hospital_contacts")
      .select("id, email, is_default")
      .eq("hospital_id", data.hospitalId)
      .eq("purpose", data.purpose);
    if (readError) {
      if (isMissingSchemaError(readError)) throw new Error(NEEDS_MIGRATION);
      throw readError;
    }
    const rows = (existing ?? []) as Array<{ id: string; email: string; is_default: boolean }>;
    if (rows.some((r) => r.email.toLowerCase() === data.email)) {
      throw new Error("That email is already listed for this purpose.");
    }
    // The first address for a purpose becomes its default.
    const isDefault = data.makeDefault || !rows.some((r) => r.is_default);
    if (isDefault && rows.some((r) => r.is_default)) {
      const { error } = await db
        .from("hospital_contacts")
        .update({ is_default: false })
        .eq("hospital_id", data.hospitalId)
        .eq("purpose", data.purpose);
      if (error) throw error;
    }
    const { error } = await db.from("hospital_contacts").insert({
      hospital_id: data.hospitalId,
      email: data.email,
      purpose: data.purpose,
      label: data.label || null,
      is_default: isDefault,
    });
    if (error) throw error;
    return { message: `${data.email} added.` };
  });

export const deleteHospitalEmailContact = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { data: row, error: readError } = await db
      .from("hospital_contacts")
      .select("id, hospital_id, purpose, is_default")
      .eq("id", data.id)
      .maybeSingle();
    if (readError) throw readError;
    if (!row) return { message: "Already removed." };
    const contact = row as { hospital_id: string; purpose: string; is_default: boolean };
    const { error } = await db.from("hospital_contacts").delete().eq("id", data.id);
    if (error) throw error;
    if (contact.is_default) {
      // Hand the default to the oldest remaining address for that purpose.
      const { data: next } = await db
        .from("hospital_contacts")
        .select("id")
        .eq("hospital_id", contact.hospital_id)
        .eq("purpose", contact.purpose)
        .order("created_at")
        .limit(1)
        .maybeSingle();
      if (next) {
        await db
          .from("hospital_contacts")
          .update({ is_default: true })
          .eq("id", (next as { id: string }).id);
      }
    }
    return { message: "Email removed." };
  });

export const setDefaultHospitalContact = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { data: row, error: readError } = await db
      .from("hospital_contacts")
      .select("id, hospital_id, purpose")
      .eq("id", data.id)
      .maybeSingle();
    if (readError) throw readError;
    if (!row) throw new Error("Email not found.");
    const contact = row as { hospital_id: string; purpose: string };
    const { error: clearError } = await db
      .from("hospital_contacts")
      .update({ is_default: false })
      .eq("hospital_id", contact.hospital_id)
      .eq("purpose", contact.purpose);
    if (clearError) throw clearError;
    const { error } = await db
      .from("hospital_contacts")
      .update({ is_default: true })
      .eq("id", data.id);
    if (error) throw error;
    return { message: "Default email changed." };
  });
