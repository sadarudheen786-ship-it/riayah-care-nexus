import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  TEMPLATES,
  TEMPLATE_KEYS,
  addMonths,
  anniversariesBetween,
  arabicDate,
  checkFamilyMention,
  checkFollowUps,
  countryOf,
  dueFromWords,
  fillTemplate,
  greetingsFor,
  nameForMessage,
  nextDue,
  readSpecialDays,
  readTemplateStates,
  saysStop,
  specialDaysBetween,
  specialDaysProblem,
  stopsReminder,
  templateMeaning,
  type GreetingPerson,
} from "./retention";

const PAPER = "2027-01-12";
const due = (line: string) => {
  const { dueOn, repeatMonths } = dueFromWords(line, PAPER);
  return [dueOn, repeatMonths];
};

describe("the date in the hospital's words", () => {
  it("counts a time span from the day of the paper", () => {
    assert.deepEqual(due("Review after 6 weeks"), ["2027-02-23", null]);
    assert.deepEqual(due("Review after six weeks in cardiology OPD"), ["2027-02-23", null]);
    assert.deepEqual(due("Follow up in 10 days"), ["2027-01-22", null]);
    assert.deepEqual(due("Review after a month"), ["2027-02-12", null]);
    assert.equal(dueFromWords("Review after 6 weeks", PAPER).note, "6 weeks after 12 Jan");
  });
  it("takes the date that is written, day before month", () => {
    for (const written of ["03/04/2027", "3.4.27", "3rd April 2027", "April 3, 2027", "2027-04-03"])
      assert.deepEqual(due(`Review on ${written}`), ["2027-04-03", null], written);
  });
  it("knows checks that come again", () => {
    assert.deepEqual(due("Yearly cardiac check"), ["2028-01-12", 12]);
    assert.deepEqual(due("ECHO every 6 months"), ["2027-07-12", 6]);
    assert.deepEqual(due("Annual review, next on 01/02/2028"), ["2028-02-01", 12]);
  });
  it("leaves to staff what is not clear", () => {
    for (const line of [
      "Remove stitches day 10",
      "Suture removal on POD 14",
      "Review 6 weeks after surgery",
      "Review after 6 to 8 weeks",
      "Review after 6-8 weeks",
      "Review after 1 week and again after 3 months",
      "Review with the surgeon",
      "Tablets for 5 days",
      "Review on 31/02/2027",
      "On 01/02/2027 and 01/03/2027",
    ]) {
      assert.equal(due(line)[0], null, line);
    }
    assert.deepEqual(due("Tablets for 5 days, review after 2 weeks"), ["2027-01-26", null]);
  });
  it("keeps the end of the month, and finds the next date still to come", () => {
    assert.equal(addMonths("2027-01-31", 1), "2027-02-28");
    assert.equal(addMonths("2028-02-29", 12), "2029-02-28");
    assert.equal(nextDue("2027-01-31", 1, "2027-02-28"), "2027-03-31");
    assert.equal(nextDue("2024-05-01", 12, "2027-01-01"), "2027-05-01");
  });
});

describe("what the AI copied", () => {
  it("drops an Arabic line with other numbers", () => {
    const [good, bad] = checkFollowUps({
      follow_up: [
        { source: "Review after 6 weeks", arabic: "مراجعة بعد 6 أسابيع" },
        { source: "Review after 6 weeks", arabic: "مراجعة بعد 8 أسابيع" },
      ],
    });
    assert.equal(good.ar, "مراجعة بعد 6 أسابيع");
    assert.equal(bad.ar, null);
  });

  const message = "Thank you. My mother Maryam also has knee pain, call 00968 9000 1111.";
  const found = { relation: "mother", first_name: "Maryam", words: "also has knee pain" };
  it("takes a family member only word for word", () => {
    assert.deepEqual(checkFamilyMention(found, message), {
      relation: "mother",
      firstName: "Maryam",
      need: "also has knee pain",
    });
    assert.equal(checkFamilyMention({ ...found, words: "she has arthritis" }, message), null);
    assert.equal(checkFamilyMention({ ...found, relation: "neighbour" }, message), null);
    assert.equal(checkFamilyMention({ ...found, relation: "toString" }, message), null);
    assert.equal(checkFamilyMention(null, message), null);
    assert.equal(checkFamilyMention({ ...found, first_name: "Fatima" }, message)?.firstName, null);
  });
  it("never keeps a phone number, and reads Arabic", () => {
    const long = { ...found, words: "also has knee pain, call 00968 9000 1111" };
    assert.doesNotMatch(checkFamilyMention(long, message)?.need ?? "", /\d/);
    const arabic = checkFamilyMention(
      { relation: "mother", first_name: null, words: "امي بعد عندها الم في الركبة" },
      "شكرا، أمي بعد عندها ألم في الركبة",
    );
    assert.equal(arabic?.relation, "mother");
  });
});

describe("stop", () => {
  it("is heard when it is the whole message", () => {
    for (const said of [
      "stop",
      "STOP!",
      "Please stop",
      "Stop sending messages",
      "don't send me any more messages",
      "إيقاف",
      "ايقاف.",
      "إيقاف الرسائل",
      "لا ترسلوا",
      "لا ترسلوا لي رسائل",
      "لو سمحتوا لا ترسلون شي",
      "أوقفوا الرسائل",
    ]) {
      assert.ok(saysStop(said), said);
    }
  });
  it("is not heard in a question for the doctor", () => {
    for (const said of [
      "Should I stop the medicine?",
      "stop bleeding",
      "إيقاف الدواء؟",
      "لا ترسلوا التقرير للمستشفى الثاني",
      "The pain does not stop",
      "",
      null,
    ]) {
      assert.ok(!saysStop(said), String(said));
    }
  });
});

describe("templates", () => {
  it("fill every gap, and neither start nor end with one", () => {
    for (const key of TEMPLATE_KEYS) {
      const { ar, en, samples, gaps, name } = TEMPLATES[key];
      const numbers = [...ar.matchAll(/\{\{(\d)\}\}/g)].map((m) => Number(m[1]));
      assert.deepEqual(
        numbers,
        samples.map((_, i) => i + 1),
        key,
      );
      assert.equal(gaps.length, samples.length, key);
      assert.doesNotMatch(ar, /^\{\{|\}\}$/, key);
      assert.match(name, /^[a-z0-9_]+$/);
      assert.doesNotMatch(fillTemplate(key, samples) + templateMeaning(key, samples), /[{}]/, key);
      if (key !== "follow_up" && key !== "family") assert.match(ar, /إيقاف$/, key);
      assert.ok(en.length > 20);
    }
  });
  it("count as approved only under the name of today's text", () => {
    assert.equal(readTemplateStates(null).ramadan, "not_submitted");
    assert.equal(readTemplateStates({ [TEMPLATES.ramadan.name]: "approved" }).ramadan, "approved");
    assert.equal(readTemplateStates({ ramadan_0: "approved" }).ramadan, "not_submitted");
  });
  it("have a name without line breaks", () => {
    assert.equal(nameForMessage(" ahmed\n🌿 "), "Ahmed");
    assert.equal(nameForMessage("Unknown"), nameForMessage(null));
    assert.equal(arabicDate("2027-03-15"), "15 مارس 2027");
  });
});

const person = (id: string, more: Partial<GreetingPerson> = {}): GreetingPerson => ({
  personId: id,
  caseId: `case-${id}`,
  firstName: "Test",
  country: "Oman",
  isPast: true,
  treatedOn: "2026-03-10",
  reasons: [],
  ...more,
});

describe("special days", () => {
  const days = readSpecialDays({
    years: [{ year: 2027, ramadan: "2027-02-08", eid_fitr: "2027-03-10", eid_adha: null }],
    national: [{ country: "Oman", nameAr: "اليوم الوطني العماني", on: "01-02" }],
  });
  it("come only from what the admin entered", () => {
    assert.deepEqual(readSpecialDays(null), { years: [], national: [] });
    assert.deepEqual(specialDaysBetween(readSpecialDays({}), "2027-01-01", "2027-12-31"), []);
    assert.deepEqual(
      specialDaysBetween(days, "2027-02-05", "2027-02-08").map((d) => d.key),
      ["ramadan:2027"],
    );
    assert.deepEqual(specialDaysBetween(days, "2027-02-09", "2027-02-12"), []);
    // A national day just after the new year.
    assert.deepEqual(
      specialDaysBetween(days, "2026-12-31", "2027-01-03").map((d) => d.date),
      ["2027-01-02"],
    );
  });
  it("leave out no year in between", () => {
    assert.deepEqual(
      specialDaysBetween(days, "2025-11-27", "2028-02-05")
        .filter((d) => d.template === "national_day")
        .map((d) => d.date),
      ["2026-01-02", "2027-01-02", "2028-01-02"],
    );
  });
  it("are checked before they are saved", () => {
    assert.equal(specialDaysProblem(days), null);
    const [year] = days.years;
    const wrong = (change: object) =>
      specialDaysProblem({ ...days, years: [{ ...year, ...change }] });
    assert.match(wrong({ ramadan: "2026-02-08" }) ?? "", /another year/);
    assert.match(wrong({ eid_fitr: "2027-04-10" }) ?? "", /29 or 30 days/);
    assert.match(wrong({ eid_adha: "2027-03-01" }) ?? "", /before Eid al-Adha/);
  });
  it("reach each person once, without those who may not get one", () => {
    const [ramadan] = specialDaysBetween(days, "2027-02-08", "2027-02-08");
    const people = [
      person("a"),
      person("a", { caseId: "older" }),
      person("b", { reasons: ["complaint"] }),
      person("c", { isPast: false, country: "UAE" }),
    ];
    assert.deepEqual(
      greetingsFor(ramadan, people)
        .map((g) => g.caseId)
        .sort(),
      ["case-a", "case-c"],
    );
    const [national] = specialDaysBetween(days, "2027-01-02", "2027-01-02");
    const [only, ...others] = greetingsFor(national, people);
    assert.equal(others.length, 0);
    assert.match(only.text, /اليوم الوطني العماني/);
  });
  it("know one year since the treatment", () => {
    const people = [
      person("a"),
      person("b", { treatedOn: "2025-03-10" }),
      person("c", { isPast: false }),
      person("d", { reasons: ["passed_away"] }),
    ];
    const found = anniversariesBetween(people, "2027-03-08", "2027-03-11");
    assert.deepEqual(
      found.map((f) => [f.date, f.greetings.map((g) => g.personId)]),
      [["2027-03-10", ["a"]]],
    );
  });
  it("find the country by nationality first", () => {
    const of = (nationality: string | null, residence: string | null, phone: string | null) =>
      countryOf({ nationality, residence, phone });
    assert.equal(of("Omani", "UAE", null), "Oman");
    assert.equal(of(null, "Kuwait", "+96890000000"), "Kuwait");
    assert.equal(of(null, null, "+97455500000"), "Qatar");
    assert.equal(of("Indian", "Oman", null), null);
    assert.equal(of(null, null, null), null);
  });
  it("a reminder of the hospital goes out also without greetings", () => {
    assert.deepEqual(stopsReminder(["no_greetings", "low_rating"]), []);
    assert.deepEqual(stopsReminder(["passed_away", "no_greetings"]), ["passed_away"]);
  });
});
