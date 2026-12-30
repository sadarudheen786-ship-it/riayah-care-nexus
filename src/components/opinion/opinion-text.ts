import type { Bilingual } from "@/lib/quotation";

/** The words of the public second opinion page, in Gulf Arabic and English. */

export const PAGE = {
  title: {
    ar: "رأي طبي مجاني من كيرالا | رعاية",
    en: "Free medical opinion from Kerala | Riayahcare",
  },
  description: {
    ar: "أرسل تقريرك، ودكتور من مستشفى كبير في كيرالا يراجعه، ونوصل لك رأيه وتقدير التكلفة مجانًا وبالعربي.",
    en: "Send your report. A doctor from a top Kerala hospital reviews it, and we bring you the opinion and the cost estimate for free.",
  },
  headline: {
    ar: "رأي طبي مجاني وتقدير للتكلفة من مستشفى كبير في كيرالا",
    en: "Free medical opinion and cost estimate from a top Kerala hospital",
  },
  lead: {
    ar: "فريق يتكلم عربي معك في كل خطوة، من أول رسالة إلى رجوعك لبيتك.",
    en: "Arabic support at every step, from your first message until you are back home.",
  },
  whatsapp: { ar: "أرسل تقريرك على واتساب", en: "Send your report on WhatsApp" },
  toForm: { ar: "أو أرسله من النموذج", en: "Or send it with the form" },
  stepsTitle: { ar: "كيف تتم الخدمة؟", en: "How it works" },
  time: {
    ar: "عادةً خلال 2 إلى 3 أيام عمل. إذا احتاج الدكتور تقارير زيادة، نخبرك.",
    en: "Usually within 2-3 working days. If the doctor needs more reports, we tell you.",
  },
  hospitalsTitle: { ar: "المستشفيات اللي نتعاون معها", en: "Our partner hospitals" },
  comfortTitle: { ar: "عشان تكون مرتاح أنت وأهلك", en: "So that you and your family feel at ease" },
  servicesTitle: { ar: "وش نسوي لك؟", en: "What we do for you" },
  formTitle: { ar: "أرسل طلبك من هنا", en: "Send your request here" },
  formNote: {
    ar: "ملفاتك محفوظة بشكل خاص، ويشوفها فريقنا والمستشفيات اللي بتراجع حالتك فقط.",
    en: "Your files are kept private. Only our team and the hospitals that review your case see them.",
  },
  name: { ar: "الاسم", en: "Name" },
  country: { ar: "الدولة", en: "Country" },
  phone: { ar: "رقم الواتساب", en: "WhatsApp number" },
  phoneHint: {
    ar: "لدولة أخرى، اكتب الرقم مع مفتاح الدولة.",
    en: "For another country, write the number with its country code.",
  },
  condition: { ar: "الحالة بكلمات بسيطة", en: "The condition in a few words" },
  files: { ar: "التقارير الطبية", en: "Medical reports" },
  filesHint: {
    ar: "PDF أو JPG أو PNG، حتى 5 ملفات، وكل ملف حتى 10 ميجابايت. ما عندك التقرير الحين؟ أرسله لنا بعدين على واتساب.",
    en: "PDF, JPG or PNG, up to 5 files of 10 MB each. No report at hand? Send it later on WhatsApp.",
  },
  addFiles: { ar: "اختر الملفات", en: "Choose files" },
  send: { ar: "أرسل الطلب", en: "Send the request" },
  doneTitle: { ar: "وصلنا طلبك، شكرًا لك", en: "We have your request, thank you" },
  doneText: {
    ar: "فريقنا بيتواصل معك على واتساب. وعشان نقدر نرد عليك أسرع، افتح المحادثة وأرسل لنا الرسالة الجاهزة.",
    en: "Our team will contact you on WhatsApp. To let us answer sooner, open the chat and send the message that is ready there.",
  },
  doneButton: { ar: "افتح المحادثة في واتساب", en: "Open the chat in WhatsApp" },
  notHospital: {
    ar: "رعاية تنسّق رحلة العلاج وليست مستشفى. الرأي الطبي يصدر من دكتور المستشفى. في الحالات الطارئة، توجّه لأقرب مستشفى فورًا.",
    en: "Riayahcare coordinates the treatment journey and is not a hospital. The medical opinion comes from the hospital's doctor. In an emergency, go to the nearest hospital at once.",
  },
  otherLanguage: { ar: "English", en: "العربية" },
} satisfies Record<string, Bilingual>;

export const STEPS: { title: Bilingual; text: Bilingual }[] = [
  {
    title: { ar: "أرسل تقريرك", en: "Send your report" },
    text: {
      ar: "ملف PDF أو صورة واضحة، على واتساب أو من النموذج.",
      en: "A PDF or a clear photo, on WhatsApp or with the form.",
    },
  },
  {
    title: { ar: "دكتور المستشفى يراجعه", en: "The hospital doctor reviews it" },
    text: {
      ar: "نرسل تقريرك بعد موافقتك للمستشفى المناسب لحالتك.",
      en: "With your consent, we send your report to a hospital that suits your case.",
    },
  },
  {
    title: { ar: "نوصل لك الرأي وتقدير التكلفة", en: "We send you the opinion and estimate" },
    text: {
      ar: "ونشرحه لك بالعربي، والقرار لك.",
      en: "We explain it in Arabic or English, and the decision is yours.",
    },
  },
];

/** What the script says (public/opinion.js). */
export const FORM_MESSAGES = {
  name: { ar: "اكتب الاسم.", en: "Please write the name." },
  country: { ar: "اختر الدولة.", en: "Please choose the country." },
  phone: {
    ar: "الرقم غير مكتمل. تأكد منه مع مفتاح الدولة.",
    en: "This number is not complete. Please check it with the country code.",
  },
  condition: { ar: "اكتب الحالة بكلمات بسيطة.", en: "Please write the condition in a few words." },
  consent: {
    ar: "نحتاج موافقتك عشان نعرض تقريرك على المستشفى.",
    en: "We need your consent to show your report to a hospital.",
  },
  tooMany: { ar: "تقدر ترسل حتى 5 ملفات.", en: "You can send up to 5 files." },
  size: { ar: "{file}: الملف أكبر من 10 ميجابايت.", en: "{file}: the file is larger than 10 MB." },
  type: {
    ar: "{file}: نقبل PDF أو JPG أو PNG فقط.",
    en: "{file}: we can only take PDF, JPG or PNG.",
  },
  check: { ar: "أكمل خطوة التحقق أولًا.", en: "Please finish the security check first." },
  sending: { ar: "جاري الإرسال…", en: "Sending…" },
  sendingFile: { ar: "جاري إرسال الملف {n} من {all}…", en: "Sending file {n} of {all}…" },
  remove: { ar: "إزالة {file}", en: "Remove {file}" },
  filesFailed: {
    ar: "وصلنا طلبك، لكن هذه الملفات ما وصلت: {files}. أرسلها لنا على واتساب.",
    en: "We have your request, but these files did not arrive: {files}. Please send them on WhatsApp.",
  },
  robot: {
    ar: "ما اكتمل التحقق. حاول مرة ثانية.",
    en: "The security check did not work. Please try again.",
  },
  too_often: {
    ar: "وصلتنا طلبات كثيرة. أرسل لنا على واتساب، أو حاول بعد ساعة.",
    en: "We got many requests. Please write to us on WhatsApp, or try again in an hour.",
  },
  outdated: {
    ar: "تغيّر نص الموافقة. حدّث الصفحة وحاول مرة ثانية.",
    en: "The consent text has changed. Please reload the page and try again.",
  },
  failed: {
    ar: "ما انرسل الطلب. حاول مرة ثانية، أو أرسل لنا على واتساب.",
    en: "The request was not sent. Please try again, or write to us on WhatsApp.",
  },
} satisfies Record<string, Bilingual>;
