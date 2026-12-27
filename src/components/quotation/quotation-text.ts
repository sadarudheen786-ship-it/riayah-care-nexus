import type { Bilingual } from "@/lib/quotation";

/** The fixed wording of the quotation, in English and Arabic. */

export const LABELS = {
  title: { en: "Treatment quotation", ar: "عرض سعر العلاج" },
  sample: { en: "Sample", ar: "نموذج" },
  quotationNumber: { en: "Quotation no.", ar: "رقم العرض" },
  date: { en: "Date", ar: "التاريخ" },
  validUntil: { en: "Valid until", ar: "صالح حتى" },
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
  contact: { en: "Contact us", ar: "تواصل معنا" },
  whatsapp: { en: "WhatsApp", ar: "واتساب" },
  email: { en: "Email", ar: "البريد الإلكتروني" },
  website: { en: "Website", ar: "الموقع الإلكتروني" },
} satisfies Record<string, Bilingual>;

export const DISCLAIMER: Bilingual = {
  en: "Estimates are provided by the hospital and may change after clinical evaluation.",
  ar: "التقديرات مقدمة من المستشفى وقد تتغير بعد التقييم السريري.",
};

export type ServiceIcon =
  | "coordinator"
  | "appointments"
  | "airport"
  | "visa"
  | "accommodation"
  | "interpreter"
  | "followUp";

export const SERVICES: { icon: ServiceIcon; title: Bilingual }[] = [
  { icon: "coordinator", title: { en: "Arabic-speaking coordinator", ar: "منسق يتحدث العربية" } },
  { icon: "appointments", title: { en: "Hospital appointments", ar: "حجز مواعيد المستشفى" } },
  { icon: "airport", title: { en: "Airport pickup", ar: "الاستقبال من المطار" } },
  { icon: "visa", title: { en: "Visa invitation letter", ar: "خطاب دعوة للتأشيرة" } },
  { icon: "accommodation", title: { en: "Accommodation help", ar: "المساعدة في ترتيب السكن" } },
  { icon: "interpreter", title: { en: "Interpreter", ar: "مترجم" } },
  { icon: "followUp", title: { en: "Follow-up after return", ar: "المتابعة بعد العودة" } },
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

export const PAYMENT_NOTE: Bilingual = {
  en: "You pay the hospital directly. We share the payment details when you confirm.",
  ar: "يتم الدفع مباشرة إلى المستشفى، ونشارك معك تفاصيل الدفع عند التأكيد.",
};
