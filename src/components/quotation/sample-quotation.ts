import { COMPANY_CONTACT, QUOTATION_PREPARED_BY } from "@/lib/company-links";
import type { Quotation, QuotationHospital, QuotationLanguage } from "@/lib/quotation";

/**
 * Made-up data for the quotation preview. The patient, hospitals, doctors and
 * prices do not exist. Never replace them with real ones: this file is in git.
 */

const COMMON_EXCLUSIONS = [
  { en: "Flights and visa fees", ar: "تذاكر الطيران ورسوم التأشيرة" },
  { en: "Hotel stay outside the hospital", ar: "الإقامة الفندقية خارج المستشفى" },
  { en: "Treatment of unrelated conditions", ar: "علاج أي حالات أخرى غير مرتبطة" },
  { en: "Extra days beyond the planned stay", ar: "الأيام الإضافية بعد المدة المقررة" },
];

const TENTATIVE_NOTE = {
  en: "This plan is tentative and may vary after clinical evaluation.",
  ar: "هذه الخطة مبدئية وقد تتغير بعد التقييم السريري.",
};

const HOSPITALS: QuotationHospital[] = [
  {
    id: "sample-1",
    pageUrl: "https://www.riayahcare.com/en/hospitals",
    name: { en: "Palm Harbour Specialty Hospital", ar: "مستشفى بالم هاربر التخصصي" },
    city: { en: "Kochi, Kerala", ar: "كوتشي، كيرالا" },
    accreditations: ["JCI", "NABH", "NABL"],
    about: {
      en: "A 420-bed multi-specialty hospital with a dedicated joint replacement unit, in-house rehabilitation and an international patient desk open every day.",
      ar: "مستشفى متعدد التخصصات يضم 420 سريرًا، وبه وحدة متخصصة لتبديل المفاصل وقسم للتأهيل ومكتب للمرضى الدوليين يعمل يوميًا.",
    },
    centresOfExcellence: [
      { en: "Joint replacement", ar: "تبديل المفاصل" },
      { en: "Sports medicine", ar: "الطب الرياضي" },
      { en: "Cardiac sciences", ar: "علوم القلب" },
      { en: "Rehabilitation", ar: "التأهيل الطبي" },
    ],
    halalFood: true,
    prayerRoom: true,
    doctor: {
      name: { en: "Dr. Arun Palmweaver", ar: "د. أرون بالمويفر" },
      specialty: { en: "Orthopaedic surgeon, knee and hip", ar: "جراح عظام، الركبة والورك" },
      yearsOfExperience: 22,
      languages: { en: "English, Hindi, Malayalam", ar: "الإنجليزية، الهندية، المالايالامية" },
      bio: {
        en: "Leads the joint replacement unit and focuses on minimally invasive knee surgery with early walking after the operation.",
        ar: "يرأس وحدة تبديل المفاصل، ويركز على جراحات الركبة محدودة التدخل مع المشي المبكر بعد العملية.",
      },
    },
    treatmentPlan: {
      en: "Total knee replacement, right knee, with physiotherapy",
      ar: "تبديل كامل لمفصل الركبة اليمنى مع العلاج الطبيعي",
    },
    stayInHospital: { low: 4, high: 5 },
    stayInIndia: { low: 14, high: 18 },
    evaluationCost: { kind: "range", low: 60, high: 80 },
    treatmentCost: { kind: "range", low: 2400, high: 2750 },
    inclusions: [
      {
        en: "Surgeon, anaesthesia and theatre charges",
        ar: "أتعاب الجراح والتخدير وغرفة العمليات",
      },
      { en: "Standard knee implant", ar: "مفصل صناعي قياسي للركبة" },
      { en: "Private room for the planned stay", ar: "غرفة خاصة طوال المدة المقررة" },
      { en: "Medicines and tests during admission", ar: "الأدوية والفحوصات أثناء التنويم" },
      { en: "Physiotherapy in the hospital", ar: "العلاج الطبيعي داخل المستشفى" },
    ],
    exclusions: COMMON_EXCLUSIONS,
    extraStay: {
      en: "USD 50–500 per day, depending on the room",
      ar: "من 50 إلى 500 دولار أمريكي في اليوم حسب نوع الغرفة",
    },
    paymentPolicy: {
      en: "30% deposit on admission, the balance before discharge",
      ar: "عربون 30% عند الدخول، والباقي قبل الخروج من المستشفى",
    },
    notes: [
      TENTATIVE_NOTE,
      {
        en: "Please bring recent knee X-rays, not older than three months.",
        ar: "يرجى إحضار صور أشعة حديثة للركبة لا يزيد عمرها على ثلاثة أشهر.",
      },
    ],
  },
  {
    id: "sample-2",
    pageUrl: "https://www.riayahcare.com/en/hospitals",
    name: { en: "Silver Lagoon Medical Centre", ar: "مركز سيلفر لاغون الطبي" },
    city: { en: "Kozhikode, Kerala", ar: "كاليكوت، كيرالا" },
    accreditations: ["NABH", "NABL"],
    about: {
      en: "A 260-bed medical centre known for orthopaedics and robotic-assisted surgery, 40 minutes from the international airport.",
      ar: "مركز طبي يضم 260 سريرًا، يُعرف بجراحة العظام والجراحة بمساعدة الروبوت، ويبعد 40 دقيقة عن المطار الدولي.",
    },
    centresOfExcellence: [
      { en: "Robotic joint surgery", ar: "جراحة المفاصل الروبوتية" },
      { en: "Spine care", ar: "علاج العمود الفقري" },
      { en: "Pain management", ar: "علاج الألم" },
    ],
    halalFood: true,
    doctor: {
      name: { en: "Dr. Leena Rivermoor", ar: "د. لينا ريفرمور" },
      specialty: { en: "Orthopaedic and robotic surgeon", ar: "جراحة العظام والجراحة الروبوتية" },
      yearsOfExperience: 17,
      languages: {
        en: "English, Arabic (basic), Malayalam",
        ar: "الإنجليزية، العربية (أساسية)، المالايالامية",
      },
      bio: {
        en: "Performs robotic-assisted partial and total knee replacement, and plans each case from a CT scan of the joint.",
        ar: "خبرة في التبديل الجزئي والكامل للركبة بمساعدة الروبوت، مع التخطيط لكل حالة بناءً على أشعة مقطعية للمفصل.",
      },
    },
    treatmentPlan: {
      en: "Robotic-assisted knee replacement, partial or total after CT scan",
      ar: "تبديل الركبة بمساعدة الروبوت، جزئي أو كامل بعد الأشعة المقطعية",
    },
    stayInHospital: { low: 3, high: 4 },
    stayInIndia: { low: 12, high: 15 },
    evaluationCost: { kind: "fixed", amount: 95 },
    treatmentCost: { kind: "after_evaluation" },
    inclusions: [
      { en: "Specialist consultation", ar: "استشارة الطبيب المختص" },
      { en: "CT scan of the knee", ar: "أشعة مقطعية للركبة" },
      { en: "Blood tests and heart check", ar: "تحاليل الدم وفحص القلب" },
      { en: "Written treatment plan with final cost", ar: "خطة علاج مكتوبة مع التكلفة النهائية" },
    ],
    exclusions: [
      {
        en: "Surgery and hospital stay, quoted after evaluation",
        ar: "الجراحة والتنويم، تُحدد تكلفتهما بعد التقييم",
      },
      ...COMMON_EXCLUSIONS.slice(0, 3),
    ],
    extraStay: {
      en: "USD 60–350 per day, depending on the room",
      ar: "من 60 إلى 350 دولارًا أمريكيًا في اليوم حسب نوع الغرفة",
    },
    paymentPolicy: {
      en: "Evaluation paid on arrival, no deposit before the final cost",
      ar: "يُدفع التقييم عند الوصول، ولا عربون قبل تحديد التكلفة النهائية",
    },
    notes: [
      TENTATIVE_NOTE,
      {
        en: "The final cost is shared within two working days of the evaluation.",
        ar: "تُرسل التكلفة النهائية خلال يومي عمل من التقييم.",
      },
    ],
  },
  {
    id: "sample-3",
    pageUrl: "https://www.riayahcare.com/en/hospitals",
    name: { en: "Green Cape Institute of Orthopaedics", ar: "معهد غرين كيب لجراحة العظام" },
    city: { en: "Thiruvananthapuram, Kerala", ar: "تريفاندروم، كيرالا" },
    accreditations: ["JCI", "NABH"],
    about: {
      en: "A focused orthopaedic institute with 150 beds that offers fixed packages for planned joint surgery.",
      ar: "معهد متخصص في جراحة العظام يضم 150 سريرًا، ويقدم باقات ثابتة السعر لجراحات المفاصل المجدولة.",
    },
    centresOfExcellence: [
      { en: "Knee and hip surgery", ar: "جراحة الركبة والورك" },
      { en: "Fracture care", ar: "علاج الكسور" },
      { en: "Physiotherapy", ar: "العلاج الطبيعي" },
    ],
    doctor: {
      name: { en: "Dr. Thomas Fernhill", ar: "د. توماس فيرنهيل" },
      specialty: { en: "Joint replacement surgeon", ar: "جراح تبديل المفاصل" },
      yearsOfExperience: 26,
      languages: { en: "English, Tamil, Malayalam", ar: "الإنجليزية، التاميلية، المالايالامية" },
      bio: {
        en: "Specialises in total knee replacement for older patients, with a home exercise plan for the first three months.",
        ar: "متخصص في التبديل الكامل للركبة لكبار السن، مع برنامج تمارين منزلية للأشهر الثلاثة الأولى.",
      },
    },
    treatmentPlan: {
      en: "Total knee replacement, right knee, fixed package",
      ar: "تبديل كامل لمفصل الركبة اليمنى، باقة ثابتة",
    },
    stayInHospital: { low: 5 },
    stayInIndia: { low: 16 },
    evaluationCost: { kind: "fixed", amount: 70 },
    treatmentCost: { kind: "fixed", amount: 2600 },
    inclusions: [
      { en: "Surgery, anaesthesia and implant", ar: "الجراحة والتخدير والمفصل الصناعي" },
      { en: "Five nights in a private room", ar: "خمس ليالٍ في غرفة خاصة" },
      { en: "Medicines during admission", ar: "الأدوية أثناء التنويم" },
      { en: "Six physiotherapy sessions", ar: "ست جلسات علاج طبيعي" },
    ],
    exclusions: COMMON_EXCLUSIONS,
    notes: [TENTATIVE_NOTE],
  },
];

export function sampleQuotation(
  hospitalCount: number,
  primaryLanguage: QuotationLanguage,
): Quotation {
  return {
    number: "Q-RC-2026-0001",
    primaryLanguage,
    preparedBy: { name: QUOTATION_PREPARED_BY },
    issuedOn: "2026-12-27",
    validUntil: "2027-01-26",
    patient: {
      name: { en: "Salim Al Namudhaji", ar: "سالم النموذجي" },
      country: { en: "Oman", ar: "سلطنة عُمان" },
      condition: {
        en: "Advanced osteoarthritis of the right knee",
        ar: "خشونة متقدمة في مفصل الركبة اليمنى",
      },
    },
    currency: "OMR",
    exchangeRate: { usdPerUnit: 2.6, asOf: "2026-12-24" },
    hospitals: HOSPITALS.slice(0, hospitalCount),
    contact: COMPANY_CONTACT,
    isSample: true,
  };
}
