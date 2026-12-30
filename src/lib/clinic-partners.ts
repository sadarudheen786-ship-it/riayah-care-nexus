/**
 * The clinics and doctors in the Gulf where our patients were before they came to us, and the
 * first message to each. Only names of clinics and doctors, places and numbers of patients:
 * nothing about a patient. Pure code.
 */

import { textProblem } from "./agents";
import type { Brand } from "./brand";
import { countryName } from "./funnel";
import { normalizeText } from "./urgent-words";

export const NEEDS_PARTNERS_MIGRATION =
  "Contacts, status and sending start once migration 0031 (0031_brand_team_partners.sql) is applied in Supabase.";

export const PARTNER_STATUS = {
  new: "New",
  contacted: "Contacted",
  replied: "Replied",
  meeting: "Meeting",
  partner: "Partner",
  not_interested: "Not interested",
} as const;
export type PartnerStatus = keyof typeof PARTNER_STATUS;
export const PARTNER_STATUS_KEYS = Object.keys(PARTNER_STATUS) as [
  PartnerStatus,
  ...PartnerStatus[],
];

/* ---------- the place ---------- */

export const GULF = ["UAE", "Saudi Arabia", "Oman", "Kuwait", "Qatar", "Bahrain"] as const;
type Gulf = (typeof GULF)[number];
const PLACES: [Gulf, RegExp][] = [
  [
    "UAE",
    /\b(uae|u\.a\.e|emirates|dubai|abu ?dhabi|sharjah|ajman|al ain|fujairah|ras al ?khaimah|umm al ?quwain)\b|الامارات|دبي|ابوظبي|ابو ظبي|الشارقه|عجمان|مدينه العين|الفجيره|راس الخيمه/,
  ],
  [
    "Saudi Arabia",
    /\b(saudi|ksa|riyadh|jeddah|jiddah|dammam|khobar|makkah|mecca|madinah|medina|taif|abha|tabuk)\b|السعوديه|الرياض|جده|الدمام|الخبر|مكه|المدينه المنوره|الطايف|الطائف|ابها|تبوك/,
  ],
  [
    "Oman",
    /\b(oman|muscat|salalah|sohar|nizwa|sur|ibri|barka|rustaq|seeb|buraimi)\b|عمان|مسقط|صلاله|صحار|نزوي|عبري|بركاء|الرستاق|السيب|البريمي/,
  ],
  [
    "Kuwait",
    /\b(kuwait|hawalli|salmiya|farwaniya|jahra|ahmadi)\b|الكويت|حولي|السالميه|الفروانيه|الجهراء|الاحمدي/,
  ],
  ["Qatar", /\b(qatar|doha|al rayyan|al wakra|al khor)\b|قطر|الدوحه|الريان|الوكره/],
  ["Bahrain", /\b(bahrain|manama|muharraq|riffa)\b|البحرين|المنامه|المحرق|الرفاع/],
];
const ELSEWHERE =
  /\b(india|kerala|kochi|cochin|ernakulam|calicut|kozhikode|trivandrum|thiruvananthapuram|thrissur|chennai|bangalore|bengaluru|mumbai|delhi|hyderabad|thailand|bangkok|turkey|istanbul|jordan|amman|egypt|cairo|germany|iran|pakistan)\b|الهند|كيرلا|كوتشي|تركيا|تايلند|تايلاند|الاردن|مصر|المانيا|ايران/;

/** The Gulf country a text is about, or null. */
export function gulfCountry(...texts: (string | null | undefined)[]): Gulf | null {
  for (const value of texts) {
    if (!value) continue;
    const named = countryName(value);
    if ((GULF as readonly string[]).includes(named)) return named as Gulf;
    const plain = normalizeText(value);
    const found = PLACES.find(([, pattern]) => pattern.test(plain));
    if (found) return found[0];
  }
  return null;
}

/* ---------- from the reports of one patient ---------- */

export type Kind = "clinic" | "doctor";
export type Mention = {
  kind: Kind;
  name: string;
  /** The clinic a doctor was named with. */
  clinic: string | null;
  country: Gulf;
  city: string | null;
  specialty: string | null;
};
export type PatientReports = {
  /** One person counts once, with however many cases. */
  person: string;
  /** To leave out a patient whom a reader mistook for the doctor. */
  names: string[];
  country: string | null;
  reports: { type: string; extraction: unknown }[];
};

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null;
const EMPTY =
  /^(n\/?a|none|null|nil|unknown|not (known|mentioned|stated|specified|available)|-+)\.?$/i;
function text(v: unknown): string | null {
  const own = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return own && !EMPTY.test(own) ? own : null;
}

const TITLE =
  /^(dr|doctor|prof|professor|consultant|mr|mrs|ms|د|دكتور|دكتوره|الدكتور|الدكتوره|طبيب)[.\s/]+/i;
const plain = (name: string) => {
  let own = normalizeText(name).trim();
  while (TITLE.test(own)) own = own.replace(TITLE, "");
  return own
    .replace(/\b(l\.?l\.?c|w\.?l\.?l|co|ltd|est)\b\.?/g, " ")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\b(al|el) /g, "al")
    .replace(/\bcent(er|re)\b/g, "center")
    .replace(/\bthe\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
};
export const partnerKey = (kind: Kind, name: string) => `${kind}:${plain(name).slice(0, 200)}`;

const OWN = /riayah|رعايه كير/;
const NOT_A_NAME = /[@\d]{4,}|https?:|\b(department|ward|emergency room|self|patient)\b/i;

/** The clinics and doctors in the Gulf that one patient's reports name. */
export function mentionsOf(patient: PatientReports, notThese: ReadonlySet<string>): Mention[] {
  const found = new Map<string, Mention>();
  const names = new Set(patient.names.map(plain).filter((n) => n.includes(" ")));
  const add = (
    kind: Kind,
    raw: unknown,
    more: {
      clinic: string | null;
      country: Gulf | null;
      city: string | null;
      specialty: string | null;
    },
  ) => {
    const name = text(raw);
    if (!name || !more.country || name.length > 150 || NOT_A_NAME.test(name)) return;
    const own = plain(name);
    if (own.length < 4 || names.has(own)) return;
    // Partner hospitals in India, other countries, and we ourselves are no clinics in the Gulf.
    const all = normalizeText(`${name} ${kind === "doctor" ? (more.clinic ?? "") : ""}`);
    if (ELSEWHERE.test(all) || OWN.test(all)) return;
    if (notThese.has(own) || (more.clinic && notThese.has(plain(more.clinic)))) return;
    const key = partnerKey(kind, name);
    const before = found.get(key);
    found.set(key, {
      kind,
      name: before?.name ?? name,
      clinic: before?.clinic ?? (kind === "doctor" ? more.clinic : null),
      country: before?.country ?? more.country,
      city: before?.city ?? more.city,
      specialty: before?.specialty ?? more.specialty,
    });
  };
  for (const { extraction } of patient.reports) {
    if (!isObject(extraction)) continue;
    const part = (name: string): Json => (isObject(extraction[name]) ? extraction[name] : {});
    const care = part("current_care");
    const document = part("document");
    const discharge = part("discharge");
    const prescription = part("prescription");
    const investigation = part("investigation");
    const specialty = text(extraction.specialty) ?? text(part("clinical").specialty);
    const city = text(care.city);
    const pairs: [clinic: unknown, doctor: unknown, city: string | null][] = [
      [care.hospital ?? care.institution, care.doctor, city],
      [document.hospital, document.doctor, null],
      [discharge.hospital, discharge.treating_doctor, null],
      [prescription.hospital, prescription.doctor, null],
      [investigation.facility, investigation.doctor, null],
      [extraction.hospital_or_lab, null, null],
    ];
    for (const [clinicRaw, doctor, ownCity] of pairs) {
      const clinic = text(clinicRaw);
      const elsewhere = [clinic, ownCity].some((t) => t && ELSEWHERE.test(normalizeText(t)));
      if (elsewhere) continue;
      const country = gulfCountry(
        ownCity,
        clinic,
        text(extraction.country_of_residence),
        text(part("patient").location),
        patient.country,
      );
      const more = { clinic, country, city: ownCity, specialty };
      add("clinic", clinic, more);
      add("doctor", doctor, more);
    }
  }
  return [...found.values()];
}

/* ---------- the list ---------- */

export type Found = Omit<Mention, "country"> & {
  key: string;
  country: string | null;
  patients: number;
};

const most = (values: (string | null)[]): string | null => {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

/** Every clinic and doctor with the number of our patients, the most frequent first. */
export function countPartners(
  patients: readonly PatientReports[],
  notThese: readonly string[],
): Found[] {
  const skip = new Set(notThese.map(plain).filter(Boolean));
  const all = new Map<string, { people: Set<string>; mentions: Mention[] }>();
  for (const patient of patients) {
    for (const mention of mentionsOf(patient, skip)) {
      const key = partnerKey(mention.kind, mention.name);
      const entry = all.get(key) ?? { people: new Set<string>(), mentions: [] };
      entry.people.add(patient.person);
      entry.mentions.push(mention);
      all.set(key, entry);
    }
  }
  return [...all]
    .map(([key, { people, mentions }]) => ({
      key,
      kind: mentions[0].kind,
      name: most(mentions.map((m) => m.name))!,
      clinic: most(mentions.map((m) => m.clinic)),
      country: most(mentions.map((m) => m.country)),
      city: most(mentions.map((m) => m.city)),
      specialty: most(mentions.map((m) => m.specialty)),
      patients: people.size,
    }))
    .sort((a, b) => b.patients - a.patients || a.name.localeCompare(b.name));
}

/* ---------- the first message ---------- */

export type Outreach = { subject: string; email: string; whatsapp: string };
type Company = Pick<Brand, "nameEn" | "nameAr"> | null;

/** English and Gulf Arabic in one message. Staff words only: no AI writes here. */
export function draftOutreach(partner: Pick<Found, "kind" | "name">, company: Company): Outreach {
  const en = company?.nameEn || "Riayahcare";
  const ar = company?.nameAr || "رعاية";
  const isDoctor = partner.kind === "doctor";
  const bare = partner.name.replace(TITLE, "").replace(TITLE, "");
  const greeting = isDoctor
    ? { en: `Dear Dr. ${bare},`, ar: `السلام عليكم ورحمة الله، د. ${bare}` }
    : { en: `Dear team of ${partner.name},`, ar: `السلام عليكم ورحمة الله، فريق ${partner.name}` };
  return {
    subject: `${en}: coordination for patients who travel to India | ${ar}`,
    email: [
      greeting.en,
      `I am writing from ${en}. We are a coordinator for patients from the Gulf who choose treatment at hospitals in Kerala, India. We are not a hospital: the doctors there decide about the treatment, and we take care of everything around it.`,
      "For the patient and the family, we collect the reports, ask the hospitals for their plan, help with the visa and the trip, and stay with them in India. When they are home again, we help their doctor to get the discharge papers, if the patient agrees.",
      "We would like to get to know you and hear how we can work well together for patients who ask you about treatment abroad. Would a short call next week suit you?",
      `Kind regards,\nThe ${en} team`,
      "———",
      greeting.ar,
      `معكم فريق ${ar}. نحن جهة تنسيق للمرضى من دول الخليج اللي يختارون العلاج في مستشفيات كيرلا بالهند. احنا مب مستشفى: قرار العلاج عند الأطباء هناك، واحنا نتابع كل شي حوله.`,
      "نجمع التقارير، ونطلب من المستشفيات خطتها، ونساعد في الفيزا والسفر، ونكون مع المريض وأهله في الهند. وبعد الرجوع نساعد طبيبهم يحصل على أوراق الخروج، إذا وافق المريض.",
      "حابين نتعرف عليكم ونسمع منكم كيف نتعاون زين مع المرضى اللي يسألونكم عن العلاج برا. يناسبكم نتكلم مكالمة قصيرة الأسبوع الجاي؟",
      `مع التحية،\nفريق ${ar}`,
    ].join("\n\n"),
    whatsapp: [
      `${greeting.ar}\nمعكم فريق ${ar}، جهة تنسيق للمرضى من الخليج اللي يختارون العلاج في مستشفيات كيرلا بالهند. حابين نتعرف عليكم ونشوف كيف نتعاون. متى يناسبكم نتكلم؟`,
      `${greeting.en}\nThis is the ${en} team. We coordinate the journey of patients from the Gulf who choose treatment at hospitals in Kerala, India. We would like to get to know you. When would a short call suit you?`,
    ].join("\n\n"),
  };
}

/** Why a message may not go to a clinic, or null. It is about us, never about a patient. */
export function outreachProblem(message: string): string | null {
  if (!message.trim()) return "The message is empty.";
  const problem = textProblem(message);
  if (problem && !problem.includes("medical")) return `This message cannot be sent: ${problem}.`;
  if (/\bRC-[A-Z]*-?\d{3,}/i.test(message)) {
    return "This message cannot be sent: it has the number of a patient's case in it.";
  }
  return null;
}
/** Whether a patient's full name stands in the message. */
export const namesPatient = (message: string, names: readonly string[]): boolean => {
  const own = ` ${plain(message)} `;
  return names.some((n) => plain(n).includes(" ") && own.includes(` ${plain(n)} `));
};
