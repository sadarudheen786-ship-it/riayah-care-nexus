/**
 * Ad texts for the free second opinion, for the owner to copy into Meta. Fixed drafts;
 * RiayahOS posts nothing. They speak of the service and never of the reader's illness,
 * which Meta does not allow in ads.
 */

import type { TwoLanguages } from "./agents";

export type AdDraft = {
  name: string;
  headline: TwoLanguages;
  text: TwoLanguages;
  /** The button as Meta calls it. */
  button: TwoLanguages;
};

export const AD_DRAFTS: AdDraft[] = [
  {
    name: "The offer",
    headline: {
      ar: "رأي طبي مجاني من كيرالا",
      en: "A free medical opinion from Kerala",
    },
    text: {
      ar: "أرسلوا التقرير الطبي، ودكتور من مستشفى كبير في كيرالا يراجعه. بعدها نوصل لكم رأيه وتقدير التكلفة مجانًا، عادةً خلال 2-3 أيام عمل.\n\nفريق رعاية يتكلم عربي ومعكم في كل خطوة.",
      en: "Send the medical report, and a doctor from a leading hospital in Kerala reviews it. Then we bring you the opinion and the cost estimate for free, usually within 2-3 working days.\n\nThe RiayahCare team speaks Arabic and is with you at every step.",
    },
    button: { ar: "معرفة المزيد", en: "Learn more" },
  },
  {
    name: "Before the family decides",
    headline: {
      ar: "رأي ثاني قبل ما تقررون",
      en: "A second opinion before you decide",
    },
    text: {
      ar: "قرار العلاج قرار العائلة كلها، والرأي الثاني يساعدكم تشوفون الصورة أوضح.\n\nأرسلوا التقرير وأنتم في بيتكم، ونرجع لكم برأي دكتور المستشفى وتقدير التكلفة. الخدمة مجانية، والقرار لكم.",
      en: "The decision about treatment belongs to the whole family, and a second opinion helps you see the picture more clearly.\n\nSend the report from home, and we come back to you with the hospital doctor's opinion and a cost estimate. The service is free, and the decision is yours.",
    },
    button: { ar: "إرسال الطلب", en: "Apply now" },
  },
  {
    name: "Feeling at home",
    headline: {
      ar: "علاجكم في كيرالا وكل شي بالعربي",
      en: "Treatment in Kerala, everything in Arabic",
    },
    text: {
      ar: "مترجم عربي، وأكل حلال، ومسجد قريب من المستشفى، وخطابات دعوة للتأشيرة لكم وللمرافقين.\n\nابدأوا بخطوة بسيطة: أرسلوا التقرير، ونجيب لكم رأي طبي مجاني وتقدير للتكلفة من مستشفى كبير في كيرالا.",
      en: "An Arabic translator, halal food, a masjid near the hospital, and visa invitation letters for you and your companions.\n\nBegin with a simple step: send the report, and we bring you a free medical opinion and a cost estimate from a leading hospital in Kerala.",
    },
    button: { ar: "تواصل معنا", en: "Contact us" },
  },
];
