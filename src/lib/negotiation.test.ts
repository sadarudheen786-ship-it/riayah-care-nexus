import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPack, hoursText, sumText, type PackInput } from "./negotiation";
import { treatingHospital } from "./case-hospital.server";

const empty: PackInput = {
  hospital: "Test Hospital",
  from: "2026-01-01",
  to: "2026-12-31",
  requests: [],
  treated: [],
  bills: [],
  complaints: 0,
  ratings: [],
  market: null,
};
const usd = (amount: number) => ({ amount, currency: "USD" as const });

describe("negotiation pack", () => {
  it("counts patients once and works out the averages", () => {
    const pack = buildPack({
      ...empty,
      requests: [
        { caseId: "a", sentAt: "2026-02-01T00:00:00Z", repliedAt: "2026-02-03T00:00:00Z" },
        { caseId: "a", sentAt: "2026-02-05T00:00:00Z", repliedAt: "2026-02-09T00:00:00Z" },
        { caseId: "b", sentAt: "2026-03-01T00:00:00Z", repliedAt: null },
      ],
      treated: ["a", "a"],
      bills: [
        {
          bill: usd(5000),
          expected: usd(500),
          received: 500,
          overdue: 0,
          invoicedOn: "2026-04-01",
          paidOn: "2026-05-11",
        },
        {
          bill: usd(3000),
          expected: usd(300),
          received: 0,
          overdue: 300,
          invoicedOn: "2026-05-01",
          paidOn: null,
        },
      ],
      complaints: 1,
      ratings: [5, 4],
      market: { patientsPerYear: 50, source: null },
    });
    assert.equal(pack.sent, 2);
    assert.equal(pack.treated, 1);
    assert.equal(pack.replyHours, 72);
    assert.deepEqual([pack.answered, pack.asked], [2, 3]);
    assert.deepEqual(pack.daysToPay, { days: 40, count: 1 });
    assert.deepEqual(pack.bills, [usd(8000)]);
    assert.deepEqual(
      [pack.expected, pack.received, pack.overdue],
      [[usd(800)], [usd(500)], [usd(300)]],
    );
    assert.deepEqual(pack.rating, { average: 4.5, count: 2 });
    assert.equal(pack.share!.percent, 2);
    assert.equal(pack.points.length, 3);
    assert.match(pack.points[0], /300.* overdue/);
    assert.match(pack.points[1], /40 days/);
    for (const point of pack.points) assert.match(point, /\d/);
  });
  it("keeps currencies apart and says when there is nothing", () => {
    const pack = buildPack(empty);
    assert.deepEqual(pack.points, []);
    assert.equal(sumText(pack.bills), "None");
    assert.equal(pack.share, null);
    assert.match(sumText([usd(10), { amount: 5, currency: "INR" }]), / \+ /);
    assert.equal(hoursText(0.2), "less than 1 hour");
    assert.equal(hoursText(1), "1 hour");
    assert.equal(hoursText(84), "3.5 days");
  });
  it("still has three points for a hospital where all is well", () => {
    const pack = buildPack({
      ...empty,
      requests: [
        { caseId: "a", sentAt: "2026-02-01T00:00:00Z", repliedAt: "2026-02-01T05:00:00Z" },
      ],
      ratings: [5],
    });
    assert.equal(pack.points.length, 3);
  });
  it("never guesses whose patient it is", () => {
    const [a, b] = [{ hospital_id: "a" }, { hospital_id: "b" }];
    assert.equal(treatingHospital("c", [a], []), "c");
    assert.equal(treatingHospital(null, [a, b], []), "a");
    assert.equal(
      treatingHospital(
        null,
        [],
        [
          { ...a, status: "sent" },
          { ...b, status: "replied" },
        ],
      ),
      "b",
    );
    assert.equal(
      treatingHospital(
        null,
        [],
        [
          { ...a, status: "sent" },
          { ...b, status: "sent" },
        ],
      ),
      null,
    );
    assert.equal(treatingHospital(null, [], [{ ...a, status: "sent" }]), "a");
    assert.equal(treatingHospital(null, [], []), null);
  });
});
