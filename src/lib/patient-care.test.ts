/** Step 5: arrival day, night alert, discharge and handover. Made-up data only. */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  EMPTY_PLAN,
  arrivalActionText,
  arrivalChecks,
  arrivalKey,
  hospitalArrivalText,
  isArrivalDue,
  isInformDue,
  patientArrivalText,
} from "./arrival";
import {
  EMPTY_READING,
  checkTranslation,
  dischargeText,
  durationInArabic,
  hasSameNumbers,
  readingRows,
  timesInArabic,
  translationSchema,
} from "./discharge";
import {
  eventLines,
  isQuiet,
  renderHandover,
  sortPatients,
  type HandoverPatient,
} from "./handover";
import {
  SUGGESTED_EMERGENCY_TEXT,
  emergencyTextProblem,
  hospitalLine,
  isInIndia,
  isNight,
  isNightJobTime,
  isRingDue,
  isRungOut,
  nightMessage,
  readEmergencyText,
  spokenAlert,
} from "./night-alert";
import { callOwner, callStatus } from "./phone-call.server";
import { needsActionItems } from "./command-center";

/** A time in India. */
const at = (clock: string, date = "2026-12-28") => new Date(`${date}T${clock}:00+05:30`);

describe("arrival day", () => {
  const plan = {
    ...EMPTY_PLAN,
    driverName: "Test Driver",
    driverPhone: "+91 90000 00000",
    car: "White Innova, KL-00-0000",
    meetingPoint: "باب 3",
  };

  it("starts the day before the flight", () => {
    assert.equal(isArrivalDue("2026-12-30", at("23:59")), false);
    assert.equal(isArrivalDue("2026-12-29", at("00:01")), true);
    assert.equal(isArrivalDue("2026-12-28", at("12:00")), true);
    assert.equal(isArrivalDue("2026-12-27", at("12:00")), false);
  });

  it("names what is missing, and nothing when all is ready", () => {
    const text = (p = EMPTY_PLAN, stay = false) =>
      arrivalActionText("2026-12-29", arrivalChecks(p, stay), at("09:00"));
    assert.equal(
      text(),
      "Arrives tomorrow (29 Dec). Missing: driver, stay, hospital not informed, SIM card",
    );
    assert.match(text({ ...plan, car: null })!, /Missing: driver's car, stay/);
    assert.equal(text({ ...plan, isSimReady: true, informedKey: "x" }, true), null);
  });

  it("puts it on the Command Center, urgent on the day itself", () => {
    const item = (isToday: boolean) =>
      needsActionItems({
        now: at("09:00"),
        cases: [
          {
            caseId: "c1",
            leadId: "RC-TEST1",
            name: "Test Patient",
            condition: null,
            workflowStage: "travel_booking",
            status: "new",
            createdAt: "2026-12-01T00:00:00Z",
            coordinatorId: "s1",
          },
        ],
        messages: [],
        requests: [],
        reports: [],
        arrivals: [{ caseId: "c1", text: "x", since: at("00:00").toISOString(), isToday }],
      })[0];
    assert.deepEqual([item(false).reason, item(false).severity], ["arrival_missing", 1]);
    assert.equal(item(true).severity, 0);
  });

  it("informs the hospital once, and again only after a change", () => {
    const flight = "2026-12-29";
    const full = { ...plan, flightNumber: "XX 100", visitOn: "2026-12-30" };
    assert.equal(isInformDue(flight, full, at("07:59")), false);
    assert.equal(isInformDue(flight, full, at("08:00")), true);
    assert.equal(isInformDue(flight, plan, at("15:59")), false, "details may still come");
    assert.equal(isInformDue(flight, plan, at("16:00")), true, "but not too late");
    const told = { ...full, informedKey: arrivalKey(flight, full) };
    assert.equal(isInformDue(flight, told, at("17:00")), false);
    assert.equal(isInformDue(flight, { ...told, visitOn: "2026-12-31" }, at("17:00")), true);
    assert.equal(isInformDue("2027-01-05", full, at("17:00")), false);
  });

  it("writes to the hospital without inventing a visit day", () => {
    const text = hospitalArrivalText({
      hospitalName: "Test Hospital",
      leadId: "RC-TEST1",
      patientName: "Test Patient",
      flightOn: "2026-12-29",
      plan,
      senderName: "Test",
    });
    assert.match(text, /Test Patient \(RC-TEST1\) arrives in India on Tuesday,? 29 December 2026/);
    assert.match(text, /first visit at your hospital: we will confirm it/);
  });

  it("prepares the patient's message only with every detail", () => {
    assert.equal(patientArrivalText("2026-12-29", { ...plan, meetingPoint: null }), null);
    const text = patientArrivalText("2026-12-29", plan)!;
    for (const part of [plan.driverName, plan.driverPhone, plan.car, plan.meetingPoint]) {
      assert.ok(text.ar.includes(part) && text.en.includes(part), part);
    }
  });
});

describe("night alert", () => {
  it("knows the night in India and who is there", () => {
    assert.deepEqual(
      ["20:59", "21:00", "23:59", "00:00", "07:59", "08:00"].map((t) => isNight(at(t))),
      [false, true, true, true, true, false],
    );
    assert.equal(isNightJobTime(at("08:20")), true, "an alert of 07:59 still rings again");
    assert.equal(isNightJobTime(at("12:00")), false);
    assert.deepEqual(
      ["travel_booking", "arrival", "icu", "discharge", "follow_up"].map(isInIndia),
      [false, true, true, true, false],
    );
  });

  it("rings every 10 minutes, three times at most", () => {
    const last = at("22:00").toISOString();
    assert.equal(isRingDue({ attempts: 0, lastAttemptAt: null }, at("22:00")), true);
    assert.equal(isRingDue({ attempts: 1, lastAttemptAt: last }, at("22:09")), false);
    assert.equal(isRingDue({ attempts: 1, lastAttemptAt: last }, at("22:10")), true);
    assert.equal(isRingDue({ attempts: 3, lastAttemptAt: last }, at("23:00")), false);
    assert.equal(isRungOut({ attempts: 3, lastAttemptAt: last }, at("22:05")), false);
    assert.equal(isRungOut({ attempts: 3, lastAttemptAt: last }, at("22:10")), true);
  });

  it("takes only an Arabic text with 112", () => {
    assert.equal(emergencyTextProblem(SUGGESTED_EMERGENCY_TEXT), null);
    assert.match(emergencyTextProblem("روحوا المستشفى")!, /112/);
    assert.match(emergencyTextProblem("Call 112")!, /Arabic/);
    assert.equal(readEmergencyText({ text: "روحوا المستشفى" }), null);
    assert.equal(readEmergencyText(null), null);
  });

  it("says no name on the phone, and names the hospital's number in writing", () => {
    assert.match(spokenAlert("RC-TEST7"), /Lead T E S T 7/);
    const input = {
      leadId: "RC-TEST7",
      name: "Test Patient",
      phone: "+968 9000 0000",
      words: ["bleeding"],
      hospital: { name: "Test Hospital", emergencyPhone: "+91 484 000 0000", phone: null },
      attempt: 2,
      url: "https://x.test/command-center",
    };
    const { subject, text } = nightMessage(input);
    assert.ok(!subject.includes("Test Patient"));
    assert.match(text, /Test Hospital, emergency: \+91 484 000 0000/);
    assert.match(text, /alert 2 of 3/);
    assert.match(
      hospitalLine({ name: "H", emergencyPhone: null, phone: "+91 1" }),
      /no emergency number is saved/,
    );
  });

  describe("the phone call", () => {
    const realFetch = globalThis.fetch;
    const names = [
      "OWNER_PHONE",
      "TWILIO_ACCOUNT_SID",
      "TWILIO_AUTH_TOKEN",
      "TWILIO_FROM_NUMBER",
      "EXOTEL_SID",
      "EXOTEL_API_KEY",
      "EXOTEL_API_TOKEN",
      "EXOTEL_CALLER_ID",
      "EXOTEL_APP_ID",
      "EXOTEL_SUBDOMAIN",
    ];
    afterEach(() => {
      globalThis.fetch = realFetch;
      for (const name of names) delete process.env[name];
    });
    const answer = (status: number) => {
      const seen: { url: string; body: URLSearchParams }[] = [];
      globalThis.fetch = (async (url: string, init: RequestInit) => {
        seen.push({ url: String(url), body: new URLSearchParams(String(init.body)) });
        return new Response("{}", { status });
      }) as typeof fetch;
      return seen;
    };

    it("needs the owner's phone and a provider", async () => {
      const seen = answer(201);
      process.env.TWILIO_ACCOUNT_SID = "AC-test";
      assert.equal(await callOwner("x"), false);
      assert.deepEqual(callStatus(), { hasPhone: false, hasProvider: false });
      assert.equal(seen.length, 0);
    });

    it("calls through Twilio, and says so when it was refused", async () => {
      Object.assign(process.env, {
        OWNER_PHONE: "+91 90000 00000",
        TWILIO_ACCOUNT_SID: "AC-test",
        TWILIO_AUTH_TOKEN: "test",
        TWILIO_FROM_NUMBER: "+15550000000",
      });
      const [call] = [answer(201)];
      assert.equal(await callOwner("a < b"), true);
      assert.match(call[0].url, /api\.twilio\.com\/2010-04-01\/Accounts\/AC-test\/Calls\.json$/);
      assert.equal(call[0].body.get("To"), "+919000000000");
      assert.match(call[0].body.get("Twiml")!, /<Say>a &lt; b<\/Say>/);
      answer(401);
      assert.equal(await callOwner("x"), false);
    });

    it("calls through Exotel, only at Exotel's own address", async () => {
      Object.assign(process.env, {
        OWNER_PHONE: "+919000000000",
        EXOTEL_SID: "test1",
        EXOTEL_API_KEY: "k",
        EXOTEL_API_TOKEN: "t",
        EXOTEL_CALLER_ID: "0480000000",
        EXOTEL_APP_ID: "42",
        EXOTEL_SUBDOMAIN: "api.in.exotel.com",
      });
      const seen = answer(200);
      assert.equal(await callOwner("x"), true);
      assert.equal(seen[0].url, "https://api.in.exotel.com/v1/Accounts/test1/Calls/connect.json");
      assert.match(seen[0].body.get("Url")!, /test1\/exoml\/start_voice\/42$/);
      process.env.EXOTEL_SUBDOMAIN = "evil.test";
      assert.equal(await callOwner("x"), false);
    });
  });
});

describe("discharge translator", () => {
  it("knows the doctors' short forms, and nothing it is not sure of", () => {
    assert.equal(timesInArabic("1-0-1"), "1 الصبح، 1 بالليل");
    assert.equal(timesInArabic("BD after food"), "مرتين في اليوم، بعد الأكل");
    assert.equal(timesInArabic("TDS (before food)"), "ثلاث مرات في اليوم، قبل الأكل");
    assert.equal(timesInArabic("HS"), "وقت النوم");
    for (const unknown of ["1-0-1-1", "every 36 hours", "BD x", "", "0-0-0"]) {
      assert.equal(timesInArabic(unknown), null, unknown);
    }
    assert.equal(durationInArabic("x 5 days"), "5 أيام");
    assert.equal(durationInArabic("2 weeks"), "2 أسبوع");
    assert.equal(durationInArabic("5/7"), null);
  });

  it("compares the numbers", () => {
    assert.equal(hasSameNumbers("Review on 12/01/2027", "مراجعة يوم ١٢/٠١/٢٠٢٧"), true);
    assert.equal(hasSameNumbers("5 mg", "50 ملغ"), false);
  });

  const line = {
    source: "Tab Testocin 500 mg 1-0-1 after food x 5 days",
    name: "Testocin",
    dose: "500 mg",
    times: "1-0-1 after food",
    times_arabic: "كل ساعة",
    duration: "5 days",
    duration_arabic: "50 يوم",
  };
  const read = (over: object) => checkTranslation(translationSchema.parse(over));
  const medicine = (over: object) => read({ medicines: [{ ...line, ...over }] }).medicines[0];

  it("trusts its own table before the AI's words", () => {
    const m = medicine({});
    assert.equal(m.times.ar, "1 الصبح، 1 بالليل، بعد الأكل");
    assert.equal(m.duration.ar, "5 أيام");
    assert.deepEqual([m.name, m.dose], ["Testocin", "500 mg"]);
  });

  it("asks the hospital when something is not in the document's own line", () => {
    assert.equal(medicine({ dose: "50 mg" }).dose, null);
    assert.equal(medicine({ name: "Otherocin" }).name, null);
    assert.equal(medicine({ times: "BD" }).times.ar, null);
    assert.equal(medicine({ duration: null }).duration.ar, null);
    const free = { source: "Testocin every 36 hours", times: "every 36 hours" };
    assert.equal(medicine({ ...free, times_arabic: "كل 36 ساعة" }).times.ar, "كل 36 ساعة");
    assert.equal(medicine({ ...free, times_arabic: "كل 6 ساعات" }).times.ar, null);
    // "OD" on eye drops is the right eye.
    const drops = { source: "Testo eye drops 1 drop OD", name: "Testo", dose: "1 drop" };
    assert.equal(medicine({ ...drops, times: "OD", times_arabic: "مرة في اليوم" }).times.ar, null);
  });

  it("writes only what is there, and marks the rest", () => {
    const reading = read({
      diagnosis: [{ source: "Test condition grade 2", arabic: "حالة تجريبية درجة 2" }],
      medicines: [{ ...line, duration: null }],
      follow_up: [{ source: "Review after 10 days", arabic: "مراجعة بعد 7 أيام" }],
    });
    const sent = dischargeText(reading);
    assert.ok(sent.includes("الجرعة: \u2066500 mg\u2069"), "the dose keeps its order in Arabic");
    const text = sent.replace(/[\u2066\u2069]/g, "");
    assert.match(text, /حالة تجريبية درجة 2 \(Test condition grade 2\)/);
    assert.match(text, /1\. Testocin\nالجرعة: 500 mg\nالوقت: .*\nالمدة: بنتأكد من المستشفى/);
    assert.match(text, /Review after 10 days \(بنتأكد من المستشفى\)/);
    assert.ok(!text.includes("7 أيام"), "a wrong number never reaches the patient");
    assert.ok(!text.includes("العملية"), "no operation was written");
    assert.match(text, /تنتبهون لها\*\nغير مكتوب/);
    const unsure = readingRows(reading).filter((r) => r.ar === null);
    assert.deepEqual(
      unsure.map((r) => r.group),
      ["Medicine 1: Testocin", "Follow-up", "Warning signs"],
    );
  });

  it("starts an empty text for staff", () => {
    assert.match(dischargeText(EMPTY_READING), /الأدوية/);
  });
});

describe("handover", () => {
  const patient = (over: Partial<HandoverPatient>): HandoverPatient => ({
    caseId: "c",
    leadId: "RC-TEST1",
    name: "مريض <تجربة>",
    stage: "Surgery",
    happened: [],
    pending: [],
    tomorrow: [],
    next: "Support the patient.",
    ...over,
  });

  it("puts urgent patients first and quiet ones last", () => {
    const list = sortPatients([
      patient({ leadId: "RC-A" }),
      patient({ leadId: "RC-B", happened: ["x"] }),
      patient({ leadId: "RC-C", tomorrow: ["x"] }),
    ]);
    assert.deepEqual(
      list.map((p) => p.leadId),
      ["RC-C", "RC-B", "RC-A"],
    );
    assert.equal(isQuiet(list[2]), true);
  });

  it("cuts a busy day short and says it once", () => {
    const events = Array.from({ length: 12 }, (_, i) => ({ title: `Event ${i}`, detail: null }));
    const message = { title: "Message received", detail: null };
    const lines = eventLines([...events, events[0], message]);
    assert.equal(lines.length, 9);
    assert.equal(lines[8], "and 4 more on the timeline");
  });

  it("writes one email with every part", () => {
    const mail = renderHandover({
      forDate: "2026-12-28",
      sections: [
        {
          staffName: "Test Staff",
          patients: [
            patient({ happened: ["OPD note uploaded"], pending: ["Waiting"], tomorrow: ["Call"] }),
            patient({ leadId: "RC-TEST2" }),
          ],
        },
      ],
      appUrl: "https://x.test",
    });
    assert.equal(mail.subject, "Handover 28 Dec: 2 patients, 1 urgent tomorrow");
    for (const part of ["Urgent tomorrow", "OPD note uploaded", "Waiting", "Nothing new today"]) {
      assert.ok(mail.text.includes(part) && mail.html.includes(part), part);
    }
    assert.ok(!mail.html.includes("<تجربة>"));
  });
});
