import type { Bilingual, Quotation } from "@/lib/quotation";

/** The fixed wording of the quotation, in English and Arabic. */

export const LABELS = {
  title: { en: "Treatment quotation", ar: "عرض سعر العلاج" },
  sample: { en: "Sample", ar: "نموذج" },
  quotationNumber: { en: "Quotation no.", ar: "رقم العرض" },
  validUntil: { en: "Valid until", ar: "صالح حتى" },
  exchangeRate: { en: "Exchange rate", ar: "سعر الصرف" },
  patient: { en: "Patient", ar: "المريض" },
  country: { en: "Country", ar: "البلد" },
  condition: { en: "Condition", ar: "الحالة" },
  doctor: { en: "Doctor", ar: "الطبيب" },
  treatmentPlan: { en: "Treatment plan", ar: "خطة العلاج" },
  stayInHospital: { en: "Stay in hospital", ar: "الإقامة في المستشفى" },
  stayInIndia: { en: "Stay in India", ar: "الإقامة في الهند" },
  evaluationCost: { en: "Evaluation cost", ar: "تكلفة التقييم" },
  treatmentCost: { en: "Treatment cost", ar: "تكلفة العلاج" },
  fixedPackage: { en: "Fixed package", ar: "باقة ثابتة" },
  afterEvaluation: { en: "Final cost after evaluation", ar: "التكلفة النهائية بعد التقييم" },
  preparedBy: { en: "Prepared for you by", ar: "أعدّه لك" },
  planAndCost: { en: "Your plan and cost", ar: "خطتك والتكلفة" },
  inHospital: { en: "in hospital", ar: "في المستشفى" },
  inIndia: { en: "in India", ar: "في الهند" },
  extraStay: { en: "Extra stay", ar: "الإقامة الإضافية" },
  paymentPolicy: { en: "Deposit and payment", ar: "العربون والدفع" },
  fullDetails: { en: "Full details", ar: "التفاصيل الكاملة" },
  confirmOnWhatsapp: { en: "Confirm on WhatsApp", ar: "أكّد عبر واتساب" },
  about: { en: "About the hospital", ar: "عن المستشفى" },
  centresOfExcellence: { en: "Centres of excellence", ar: "مراكز التميز" },
  yourDoctor: { en: "Your doctor", ar: "طبيبك المعالج" },
  experience: { en: "Experience", ar: "الخبرة" },
  languages: { en: "Languages", ar: "اللغات" },
  included: { en: "Included", ar: "يشمل" },
  notIncluded: { en: "Not included", ar: "لا يشمل" },
  hospitalNotes: { en: "Notes from the hospital", ar: "ملاحظات المستشفى" },
  photoPlaceholder: { en: "Hospital photo", ar: "صورة المستشفى" },
  services: { en: "How RiayahCare helps you", ar: "كيف تساعدك «رعاية»" },
  onRequest: { en: "On request", ar: "عند الطلب" },
  halalFood: { en: "Halal food in the hospital", ar: "طعام حلال في المستشفى" },
  prayerRoom: { en: "Prayer room in the hospital", ar: "مصلى في المستشفى" },
  nextSteps: { en: "Next steps", ar: "الخطوات التالية" },
  documentsToBring: { en: "Documents to bring", ar: "المستندات المطلوبة" },
  payment: { en: "Payment", ar: "الدفع" },
  hospitalPage: { en: "See this hospital on our website", ar: "شاهد هذا المستشفى على موقعنا" },
  aboutUs: { en: "About us", ar: "من نحن" },
  readMore: { en: "Read more about us", ar: "اقرأ المزيد عنا" },
  instagram: { en: "Instagram", ar: "إنستغرام" },
  facebook: { en: "Facebook", ar: "فيسبوك" },
  googleBusiness: { en: "Google reviews", ar: "تقييمات Google" },
  contact: { en: "Contact us", ar: "تواصل معنا" },
  whatsapp: { en: "WhatsApp", ar: "واتساب" },
  email: { en: "Email", ar: "البريد الإلكتروني" },
  website: { en: "Website", ar: "الموقع الإلكتروني" },
} satisfies Record<string, Bilingual>;

export const DISCLAIMER: Bilingual = {
  en: "Estimates are provided by the hospital and may change after clinical evaluation.",
  ar: "التقديرات مقدمة من المستشفى وقد تتغير بعد التقييم السريري.",
};

/** Under the hospitals on the cover. */
export const ESTIMATES_NOTE: Bilingual = {
  en: "Estimates from the hospitals; may change after clinical evaluation.",
  ar: "تقديرات من المستشفيات، وقد تتغير بعد التقييم السريري.",
};

export function greeting(name: Bilingual): Bilingual {
  return {
    en: `Hello ${name.en}, here are your treatment options.`,
    ar: `مرحبًا ${name.ar}، إليك خيارات علاجك.`,
  };
}

/** The message a patient sends with the button of the phone version. */
export function confirmMessage({ number, hospitals, primaryLanguage }: Quotation): string {
  const isChoice = hospitals.length > 1;
  return primaryLanguage === "ar"
    ? `مرحبًا، أود تأكيد عرض السعر رقم ${number}.${isChoice ? "\nالمستشفى الذي اخترته: " : ""}`
    : `Hello, I would like to confirm quotation ${number}.${isChoice ? "\nMy chosen hospital: " : ""}`;
}

export type ServiceIcon =
  | "translator"
  | "support"
  | "opinion"
  | "appointments"
  | "visa"
  | "documents"
  | "airport"
  | "accommodation"
  | "family"
  | "followUp"
  | "halalFood"
  | "mosque"
  | "secondOpinion"
  | "flights"
  | "transport"
  | "translation"
  | "simCard"
  | "nurse"
  | "recovery";

/** Each with its icon; the last one has two and takes the full width. */
export const SERVICES: { icons: ServiceIcon[]; text: Bilingual }[] = [
  { icons: ["translator"], text: { en: "Arabic translator", ar: "مترجم عربي" } },
  {
    icons: ["support"],
    text: {
      en: "Arabic support 24/7 by phone and WhatsApp, including emergencies",
      ar: "دعم باللغة العربية على مدار الساعة عبر الهاتف وواتساب، بما في ذلك حالات الطوارئ",
    },
  },
  {
    icons: ["opinion"],
    text: {
      en: "Free medical opinion and cost estimate from the hospital",
      ar: "رأي طبي وتقدير للتكاليف من المستشفى مجانًا",
    },
  },
  {
    icons: ["appointments"],
    text: { en: "Hospital and doctor appointments", ar: "حجز مواعيد المستشفى والطبيب" },
  },
  {
    icons: ["visa"],
    text: {
      en: "Visa invitation letters for the patient and up to 3 companions",
      ar: "خطابات دعوة التأشيرة للمريض وحتى 3 مرافقين",
    },
  },
  {
    icons: ["documents"],
    text: {
      en: "Documentation support: medical leave certificate, companion leave letter, medical reports, fit-to-fly certificate (issued by the hospital, arranged by us)",
      ar: "المساعدة في المستندات: شهادة الإجازة المرضية، خطاب إجازة المرافق، التقارير الطبية، شهادة اللياقة للسفر (تصدر من المستشفى ونتولى ترتيبها)",
    },
  },
  {
    icons: ["airport"],
    text: { en: "Airport pickup and drop", ar: "الاستقبال والتوصيل من وإلى المطار" },
  },
  {
    icons: ["accommodation"],
    text: {
      en: "Help with accommodation before and after the hospital stay",
      ar: "المساعدة في السكن قبل الإقامة في المستشفى وبعدها",
    },
  },
  {
    icons: ["family"],
    text: {
      en: "Updates to your family in Arabic during your stay",
      ar: "إطلاع عائلتك على حالتك باللغة العربية أثناء إقامتك",
    },
  },
  {
    icons: ["followUp"],
    text: { en: "Follow-up after you return home", ar: "المتابعة بعد عودتك إلى بلدك" },
  },
  {
    icons: ["halalFood", "mosque"],
    text: {
      en: "Halal food and a nearby masjid: we make sure you have halal meals and guide you to a mosque close to the hospital",
      ar: "طعام حلال ومسجد قريب: نحرص على توفير وجبات حلال ونرشدك إلى مسجد قريب من المستشفى",
    },
  },
];

/** Under the services: arranged by RiayahCare, but not paid through it. */
export const ON_REQUEST_NOTE: Bilingual = {
  en: "Arranged by us, paid directly to the provider",
  ar: "نتولى الترتيب، والدفع مباشرة لمقدّم الخدمة",
};

export const ON_REQUEST: { icon: ServiceIcon; text: Bilingual }[] = [
  {
    icon: "secondOpinion",
    text: {
      en: "Detailed written second opinion from a Kerala specialist, without travelling",
      ar: "رأي طبي ثانٍ مكتوب ومفصّل من أخصائي في كيرالا دون الحاجة للسفر",
    },
  },
  { icon: "flights", text: { en: "Flight booking", ar: "حجز الطيران" } },
  {
    icon: "transport",
    text: {
      en: "Local transport between hotel and hospital",
      ar: "التنقل المحلي بين الفندق والمستشفى",
    },
  },
  { icon: "translation", text: { en: "Report translation", ar: "ترجمة التقارير" } },
  {
    icon: "simCard",
    text: { en: "SIM card and a licensed currency exchange", ar: "شريحة اتصال ومكتب صرافة مرخّص" },
  },
  { icon: "nurse", text: { en: "Private nurse", ar: "ممرض خاص" } },
  { icon: "recovery", text: { en: "Kerala recovery stay", ar: "إقامة للنقاهة في كيرالا" } },
];

/** Titles of the hospitals on the cover, in order. */
export const OPTIONS: Bilingual[] = [
  { en: "Option 1", ar: "الخيار الأول" },
  { en: "Option 2", ar: "الخيار الثاني" },
  { en: "Option 3", ar: "الخيار الثالث" },
];

export const NEXT_STEPS: Bilingual[] = [
  { en: "Confirm your choice on WhatsApp", ar: "أكّد اختيارك عبر واتساب" },
  { en: "Send a copy of your passport", ar: "أرسل نسخة من جواز السفر" },
  { en: "Choose your travel dates", ar: "اختر مواعيد السفر" },
];

export const DOCUMENTS_TO_BRING: Bilingual[] = [
  { en: "Passport and medical visa", ar: "جواز السفر والتأشيرة العلاجية" },
  { en: "Medical reports and test results", ar: "التقارير الطبية ونتائج الفحوصات" },
  { en: "X-ray, CT or MRI images", ar: "صور الأشعة العادية والمقطعية والرنين المغناطيسي" },
  { en: "List of current medicines", ar: "قائمة بالأدوية الحالية" },
  { en: "Hospital invitation letter", ar: "خطاب الدعوة من المستشفى" },
];

export const ABOUT_US: Bilingual = {
  en: "RiayahCare connects patients with trusted hospitals and experienced doctors in India. We help you choose the right hospital, arrange your travel and stay, and stay in touch after you return home.",
  ar: "تربط «رعاية» المرضى بمستشفيات موثوقة وأطباء ذوي خبرة في الهند. نساعدك على اختيار المستشفى المناسب وترتيب السفر والإقامة، ونبقى على تواصل معك بعد عودتك إلى بلدك.",
};

export const PAYMENT_NOTE: Bilingual = {
  en: "You pay the hospital directly. We share the payment details when you confirm.",
  ar: "يتم الدفع مباشرة إلى المستشفى، ونشارك معك تفاصيل الدفع عند التأكيد.",
};

/** The page behind a patient's private link, when there is no quotation to show. */
export const LINK_PAGE = {
  loading: { en: "Opening your quotation…", ar: "جارٍ فتح عرض السعر…" },
  failed: {
    en: "The page could not load. Check your internet connection and try again.",
    ar: "تعذّر تحميل الصفحة. تحقق من اتصالك بالإنترنت وحاول مرة أخرى.",
  },
  expired: {
    en: "This quotation is no longer valid. Contact us for a new one.",
    ar: "انتهت صلاحية عرض السعر هذا. تواصل معنا للحصول على عرض جديد.",
  },
  updating: {
    en: "We are updating your quotation. Please try again later or contact us.",
    ar: "نقوم حاليًا بتحديث عرض السعر الخاص بك. حاول لاحقًا أو تواصل معنا.",
  },
  not_found: {
    en: "This link does not work. Contact us and we will send you a new one.",
    ar: "هذا الرابط لا يعمل. تواصل معنا وسنرسل لك رابطًا جديدًا.",
  },
  retry: { en: "Try again", ar: "حاول مرة أخرى" },
  contact: { en: "Contact us", ar: "تواصل معنا" },
} satisfies Record<string, Bilingual>;
