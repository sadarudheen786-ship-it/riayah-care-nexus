import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildReport,
  commissionInvoiceEmail,
  commissionReminder,
  commissionState,
  expectedCommission,
  formatMoney,
  inr,
  invoiceMessage,
  invoiceNumber,
  invoiceSettingsSchema,
  invoiceState,
  rateOf,
  readInvoiceSettings,
  readRates,
  reportCsv,
  sumUp,
  type MoneyItem,
  type ReportCase,
} from "./finance";

/* Made-up data only. */
const lead = (n: number, more: Partial<ReportCase> = {}): ReportCase => ({
  caseId: `c${n}`,
  leadId: `RC-TEST000${n}`,
  name: "Test",
  treatment: "Knee",
  hospital: "Hospital A",
  country: "Oman",
  source: "Ad",
  ...more,
});
const item = (
  caseId: string,
  kind: MoneyItem["kind"],
  amount: number,
  date = "2027-01-05",
  hospital?: string,
): MoneyItem => ({ caseId, kind, inr: amount, date, hospital });

describe("money", () => {
  it("writes amounts with their currency", () => {
    assert.equal(formatMoney(1234567, "INR"), "INR 12,34,567");
    assert.equal(formatMoney(1234.5, "OMR"), "OMR 1,234.50");
    assert.equal(inr(-1500.4), "−INR 1,500");
    assert.equal(formatMoney(-0.001, "INR"), "INR 0");
  });

  it("reads rates, and knows none for a currency that was not entered", () => {
    const rates = readRates({ rates: { OMR: 230 } });
    assert.equal(rateOf(rates, "OMR"), 230);
    assert.equal(rateOf(rates, "INR"), 1);
    assert.equal(rateOf(rates, "AED"), null);
    assert.deepEqual(readRates({ rates: { OMR: -1 } }), {});
    assert.deepEqual(readRates(null), {});
  });

  it("calculates the commission from the hospital's rule", () => {
    const bill = { amount: 333333, currency: "INR" } as const;
    assert.deepEqual(expectedCommission(bill, { kind: "percent", percent: 12.5 }), {
      amount: 41666.63,
      currency: "INR",
    });
    assert.deepEqual(expectedCommission(bill, { kind: "fixed", amount: 300, currency: "USD" }), {
      amount: 300,
      currency: "USD",
    });
  });

  it("calls a commission overdue 30 days after the invoice", () => {
    const state = (invoicedOn: string | null, isSettled = false) =>
      commissionState({ invoicedOn, isSettled }, "2027-02-01");
    assert.equal(state(null), "expected");
    assert.equal(state("2027-01-03"), "invoiced");
    assert.equal(state("2027-01-02"), "overdue");
    assert.equal(state("2026-01-01", true), "received");
  });

  it("knows the state of an invoice", () => {
    const state = (status: string, paid: number, isSettled = false) =>
      invoiceState({ status, paid, total: 100, isSettled });
    assert.equal(state("draft", 0), "draft");
    assert.equal(state("sent", 0), "unpaid");
    assert.equal(state("sent", 40), "part_paid");
    assert.equal(state("sent", 40, true), "paid");
    assert.equal(state("sent", 100), "paid");
    assert.equal(state("cancelled", 0), "cancelled");
  });
});

describe("the texts about money", () => {
  it("reminds politely, with the invoice and what is open", () => {
    const input = {
      hospital: "Hospital A",
      patient: "Test",
      leadId: "RC-TEST0001",
      invoiceNumber: "RC-INV-2027-0001",
      invoicedOn: "2027-01-02",
      open: { amount: 50000, currency: "INR" as const },
      isPartPaid: false,
      senderName: "Owner",
    };
    const { subject, body } = commissionReminder(input);
    assert.match(subject, /RC-INV-2027-0001/);
    assert.match(body, /INR 50,000/);
    assert.match(body, /friendly reminder/);
    assert.doesNotMatch(body, /Thank you for the part/);
    assert.match(commissionReminder({ ...input, isPartPaid: true }).body, /Thank you for the part/);
    const noNumber = commissionReminder({ ...input, invoiceNumber: null });
    assert.doesNotMatch(`${noNumber.subject}${noNumber.body}`, /null|undefined/);
  });

  it("never writes an amount in the patient's chat, which staff read too", () => {
    const { ar, en } = invoiceMessage({ number: "RC-INV-2027-0001", name: "Test" });
    for (const text of [ar, en]) {
      assert.ok(text.includes("RC-INV-2027-0001"));
      assert.doesNotMatch(text.replace("RC-INV-2027-0001", ""), /\d|OMR|INR/);
    }
    assert.doesNotMatch(invoiceMessage({ number: "1", name: null }).ar, /null/);
  });

  it("tells the hospital the total", () => {
    const { body } = commissionInvoiceEmail({
      number: "RC-INV-2027-0002",
      hospital: "Hospital A",
      patient: "Test",
      leadId: "RC-TEST0001",
      total: { amount: 41666.63, currency: "INR" },
      senderName: "Owner",
    });
    assert.match(body, /INR 41,666\.63/);
  });
});

describe("invoice settings", () => {
  const form = {
    name: "Test Company",
    address: "Test Street 1",
    taxNumber: "",
    bank: "Test Bank 000",
    prefix: "RC-INV",
    taxRate: null,
  };
  it("has a tax rate only if one was entered", () => {
    assert.equal(readInvoiceSettings(form)?.taxRate, null);
    assert.equal(readInvoiceSettings({ ...form, taxRate: 18 })?.taxRate, 18);
    assert.equal(invoiceSettingsSchema.safeParse({ ...form, taxRate: 0 }).success, false);
  });
  it("refuses a number format with other signs, and missing bank details", () => {
    assert.equal(readInvoiceSettings({ ...form, prefix: "RC INV%" }), null);
    assert.equal(readInvoiceSettings({ ...form, bank: "" }), null);
    assert.equal(readInvoiceSettings(null), null);
  });
  it("numbers as in the example", () => {
    assert.equal(invoiceNumber("RC-INV", 2027, 1), "RC-INV-2027-0001");
    assert.equal(invoiceNumber("RC-INV", 2027, 12345), "RC-INV-2027-12345");
  });
});

describe("the profit report", () => {
  const cases = [lead(1), lead(2, { country: "UAE", source: "Website", hospital: "Hospital B" })];
  const items = [
    item("c1", "fee", 46000),
    item("c1", "expected", 50000),
    item("c1", "received", 45000, "2027-02-10", "Hospital A"),
    item("c1", "expense", 3000),
    item("c2", "fee", 20000),
    item("c2", "received", 1000, "2027-01-20", "Hospital C"),
  ];
  const ads = [
    { date: "2027-01-01", inr: 10000 },
    { date: "2026-12-31", inr: 500 },
  ];
  const report = (
    group: Parameters<typeof buildReport>[0]["group"],
    own = ads as typeof ads | null,
  ) => buildReport({ items, cases, ads: own, adSource: "Ad", group });

  it("is the fee plus the commission received, minus the expenses", () => {
    const sums = sumUp(items.filter((i) => i.caseId === "c1"));
    assert.equal(sums.profit, 88000);
    assert.equal(sums.expectedProfit, 93000);
  });

  it("counts by month, newest first, also a month with ads only", () => {
    const { rows, total } = report("month");
    assert.deepEqual(
      rows.map((r) => [r.key, r.profit, r.adSpend, r.afterAds]),
      [
        ["2027-02", 45000, 0, 45000],
        ["2027-01", 64000, 10000, 54000],
        ["2026-12", 0, 500, -500],
      ],
    );
    assert.deepEqual([total.profit, total.adSpend, total.afterAds], [109000, 10500, 98500]);
  });

  it("gives ad spend to the lead source of the ads", () => {
    const { rows } = report("source");
    assert.deepEqual(
      rows.map((r) => [r.key, r.adSpend]),
      [
        ["Ad", 10500],
        ["Website", 0],
      ],
    );
  });

  it("does not split ad spend by treatment, and takes the hospital that paid", () => {
    const { rows, total } = report("hospital");
    assert.deepEqual(rows.map((r) => r.key).sort(), ["Hospital A", "Hospital B", "Hospital C"]);
    assert.ok(rows.every((r) => r.adSpend === null && r.afterAds === null));
    assert.equal(total.afterAds, 98500);
  });

  it("says nothing about ads when the spend is not known", () => {
    const { rows, total } = report("month", null);
    assert.equal(total.afterAds, null);
    assert.ok(rows.every((r) => r.adSpend === null));
  });

  it("adds up to the same total in every grouping", () => {
    for (const group of ["month", "treatment", "hospital", "country", "source", "case"] as const) {
      const { rows, total } = report(group);
      assert.equal(
        rows.reduce((sum, r) => sum + r.profit, 0),
        total.profit,
        group,
      );
    }
  });

  it("exports a file that a spreadsheet reads as text and numbers", () => {
    const csv = reportCsv(
      buildReport({
        items: [item("c1", "fee", 1000)],
        cases: [lead(1, { treatment: '=HYPERLINK("x"), "knee"' })],
        ads: null,
        adSource: "Ad",
        group: "treatment",
      }),
      "treatment",
    );
    assert.ok(csv.startsWith("\ufeffTreatment,"));
    assert.ok(csv.includes(`"'=HYPERLINK(""x""), ""knee""",1,1000,`));
    assert.equal(csv.trim().split("\r\n").length, 3);
  });
});
