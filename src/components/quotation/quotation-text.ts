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
  | "coordinator"
  | "appointments"
  | "airport"
  | "visa"
  | "accommodation"
  | "interpreter"
  | "followUp";

export const SERVICES: { icon: ServiceIcon; text: Bilingual }[] = [
  { icon: "coordinator", text: { en: "Arabic-speaking coordinator", ar: "منسق يتحدث العربية" } },
  { icon: "appointments", text: { en: "Hospital appointments", ar: "حجز مواعيد المستشفى" } },
  { icon: "airport", text: { en: "Airport pickup", ar: "الاستقبال من المطار" } },
  { icon: "visa", text: { en: "Visa invitation letter", ar: "خطاب دعوة للتأشيرة" } },
  { icon: "accommodation", text: { en: "Accommodation help", ar: "المساعدة في ترتيب السكن" } },
  { icon: "interpreter", text: { en: "Interpreter", ar: "مترجم" } },
  { icon: "followUp", text: { en: "Follow-up after return", ar: "المتابعة بعد العودة" } },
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
