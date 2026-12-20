import { describe, expect, it } from "vitest";
import type { NightSchedule } from "../calendar/night-schedule.js";
import type { RecipeCandidate } from "../recipe-mcp/schema.js";
import {
  buildPlannerInput,
  buildSelectionPrompt,
  type PlannerInput,
} from "./input.js";

function night(
  date: string,
  weekday: string,
  capacity: NightSchedule[number]["capacity"] = "FULL",
  blocking_events: NightSchedule[number]["blocking_events"] = [],
): NightSchedule[number] {
  return { date, weekday, capacity, blocking_events };
}

const BASE_SCHEDULE: NightSchedule = [
  night("2026-07-19", "Sunday"),
  night("2026-07-20", "Monday"),
  night("2026-07-21", "Tuesday", "QUICK", [
    {
      calendar: "Jonathan",
      role: "logistics",
      title: "Soccer practice",
      start: "2026-07-21T23:00:00.000Z",
      end: "2026-07-22T00:30:00.000Z",
      allDay: false,
      effect: "pulls-cook-away",
    },
  ]),
  night("2026-07-22", "Wednesday"),
  night("2026-07-23", "Thursday"),
  night("2026-07-24", "Friday"),
  night("2026-07-25", "Saturday"),
];

function candidate(
  id: string,
  overrides: Partial<RecipeCandidate> = {},
): RecipeCandidate {
  return {
    id,
    title: `Recipe ${id}`,
    time: { active: 20, total: 30, prep: 10, confidence: 0.9 },
    effort_tags: [],
    season_tags: [],
    veg_status: "contains_meat",
    ...overrides,
  };
}

const HOUSEHOLD_PROSE =
  "Vegetarian daughter (hard, every night). Picky youngest likes pasta " +
  "and plain proteins, dislikes strong spices. Smaller appetites overall. " +
  "Cook 5-6 nights/week.";

describe("buildPlannerInput", () => {
  const baseArgs = {
    weekKey: "2026-W29",
    slots: { constrained: 4, relaxed: 2 },
    nightSchedule: BASE_SCHEDULE,
    household: HOUSEHOLD_PROSE,
  };

  it("assembles week_key, slots, pools, and household verbatim", () => {
    const pools = {
      weeknight: [candidate("wn-1")],
      weekend: [candidate("we-1")],
    };

    const input = buildPlannerInput({ ...baseArgs, pools });

    expect(input.week_key).toBe("2026-W29");
    expect(input.slots).toEqual({ constrained: 4, relaxed: 2 });
    expect(input.pools).toBe(pools);
    expect(input.household).toBe(HOUSEHOLD_PROSE);
    expect(input.night_schedule).toBe(BASE_SCHEDULE);
  });

  it("computes untested_present true when a pool has an untested candidate", () => {
    const pools = {
      weeknight: [candidate("wn-1", { quality: "untested" })],
      weekend: [candidate("we-1")],
    };

    const input = buildPlannerInput({ ...baseArgs, pools });

    expect(input.untested_present).toBe(true);
  });

  it("computes untested_present true when only the weekend pool has an untested candidate", () => {
    const pools = {
      weeknight: [candidate("wn-1")],
      weekend: [candidate("we-1", { quality: "untested" })],
    };

    const input = buildPlannerInput({ ...baseArgs, pools });

    expect(input.untested_present).toBe(true);
  });

  it("computes untested_present false when no candidate is untested", () => {
    const pools = {
      weeknight: [candidate("wn-1", { quality: 4 })],
      weekend: [candidate("we-1", { quality: 5 })],
    };

    const input = buildPlannerInput({ ...baseArgs, pools });

    expect(input.untested_present).toBe(false);
  });

  it("carries maxPairedSides through as max_paired_sides when provided, and omits it when not (8zs.8)", () => {
    const pools = {
      weeknight: [candidate("wn-1")],
      weekend: [candidate("we-1")],
    };

    const withCeiling = buildPlannerInput({
      ...baseArgs,
      pools,
      maxPairedSides: 2,
    });
    expect(withCeiling.max_paired_sides).toBe(2);

    const withoutCeiling = buildPlannerInput({ ...baseArgs, pools });
    expect(withoutCeiling.max_paired_sides).toBeUndefined();
  });

  it("carries current_season through when provided, and omits it when not", () => {
    const pools = {
      weeknight: [candidate("wn-1")],
      weekend: [candidate("we-1")],
    };

    const withSeason = buildPlannerInput({
      ...baseArgs,
      pools,
      currentSeason: "summer",
    });
    expect(withSeason.current_season).toBe("summer");

    const withoutSeason = buildPlannerInput({ ...baseArgs, pools });
    expect(withoutSeason.current_season).toBeUndefined();
  });

  it("carries temperature_band through when provided, and omits it when not (ADR-0003 A1)", () => {
    const pools = {
      weeknight: [candidate("wn-1")],
      weekend: [candidate("we-1")],
    };

    const withBand = buildPlannerInput({
      ...baseArgs,
      pools,
      temperatureBand: "hot",
    });
    expect(withBand.temperature_band).toBe("hot");

    const withoutBand = buildPlannerInput({ ...baseArgs, pools });
    expect(withoutBand.temperature_band).toBeUndefined();
  });
});

describe("buildSelectionPrompt", () => {
  function makeInput(overrides: Partial<PlannerInput> = {}): PlannerInput {
    return {
      week_key: "2026-W29",
      slots: { constrained: 4, relaxed: 2 },
      pools: {
        weeknight: [
          candidate("wn-1", {
            title: "Weeknight Chili",
            quality: 4,
            season_tags: ["fall", "winter"],
            veg_status: "contains_meat",
          }),
          candidate("wn-2", {
            title: "Veggie Stir Fry",
            quality: "untested",
            veg_status: "vegetarian",
          }),
        ],
        weekend: [
          candidate("we-1", {
            title: "Slow Roast",
            quality: 5,
            veg_status: "contains_meat",
          }),
        ],
      },
      night_schedule: BASE_SCHEDULE,
      household: HOUSEHOLD_PROSE,
      untested_present: false,
      ...overrides,
    };
  }

  it("contains the household prose verbatim and states the veg constraint is hard/every-night", () => {
    const prompt = buildSelectionPrompt(makeInput());

    expect(prompt).toContain(HOUSEHOLD_PROSE);
    expect(prompt.toLowerCase()).toMatch(/hard/);
    expect(prompt.toLowerCase()).toMatch(/every night/);
  });

  it("states the exact slot counts, tagged by slot_type, and instructs ISO-date day assignment", () => {
    const prompt = buildSelectionPrompt(makeInput());

    expect(prompt).toContain("4");
    expect(prompt).toContain("2");
    expect(prompt.toLowerCase()).toContain("slot_type");
    expect(prompt.toLowerCase()).toMatch(/assign each meal a specific/);
    expect(prompt.toLowerCase()).not.toMatch(
      /do not assign days|don't assign days/,
    );
  });

  it("renders the NightSchedule with per-night date, weekday, and capacity (ADR-0005 D1)", () => {
    const prompt = buildSelectionPrompt(makeInput());

    expect(prompt).toContain("SCHEDULE");
    for (const n of BASE_SCHEDULE) {
      expect(prompt).toContain(n.date);
      expect(prompt).toContain(n.weekday);
      expect(prompt).toContain(n.capacity);
    }
    // The blocking event's reason surfaces for the QUICK Tuesday night.
    expect(prompt).toContain("Soccer practice");
  });

  it("instructs the model to assign each meal an ISO-date day consistent with slot_type/night capacity", () => {
    const prompt = buildSelectionPrompt(makeInput());

    expect(prompt.toLowerCase()).toMatch(/weeknight/);
    expect(prompt.toLowerCase()).toMatch(/weekend/);
    expect(prompt.toLowerCase()).toMatch(/none/);
    expect(prompt.toLowerCase()).toMatch(/quick/);
  });

  it("states the quick-night rule that validation enforces, with the configured ceiling", () => {
    expect(buildSelectionPrompt(makeInput())).toContain(
      "known active time of 30 minutes or less",
    );

    const prompt = buildSelectionPrompt(makeInput({ quick_active_max: 20 }));
    expect(prompt).toContain("known active time of 20 minutes or less");
    expect(prompt).toContain("active=unknown does NOT count as quick");
  });

  it("specifies the exact WeekPlan output shape with schema field names (bd 8zs.7)", () => {
    const prompt = buildSelectionPrompt(makeInput());

    // Root + per-meal field names from WeekPlanSchema / SelectedMealSchema.
    expect(prompt).toContain("week_key");
    expect(prompt).toContain("meals");
    expect(prompt).toContain("recipe_id");
    expect(prompt).toContain("rationale");
    expect(prompt).toContain("flags");
    // slot_type VALUES must be the schema enum, not day-category words.
    expect(prompt).toContain('"constrained"');
    expect(prompt).toContain('"relaxed"');
    // veg discriminated-union kinds.
    expect(prompt).toContain("inherent");
    expect(prompt).toContain("separable");
    expect(prompt).toContain("second_dish");
    // day is an ISO-date string assigned from the SCHEDULE (ADR-0005 D1/D2).
    expect(prompt).toMatch(/"day":\s*"/);
    expect(prompt.toLowerCase()).toMatch(/iso date/);
  });

  it("renders the actual week_key value so the model can echo it (bd 8zs.7)", () => {
    const prompt = buildSelectionPrompt(makeInput());

    // makeInput's default week_key.
    expect(prompt).toContain("2026-W29");
  });

  it("includes every candidate id from both pools", () => {
    const input = makeInput();
    const prompt = buildSelectionPrompt(input);

    for (const c of [...input.pools.weeknight, ...input.pools.weekend]) {
      expect(prompt).toContain(c.id);
    }
  });

  it("renders soft-signal fields (time, quality, veg_status) per candidate", () => {
    const prompt = buildSelectionPrompt(makeInput());

    expect(prompt).toContain("wn-1");
    expect(prompt).toContain("Weeknight Chili");
    // active/total time
    expect(prompt).toMatch(/20/);
    expect(prompt).toMatch(/30/);
    expect(prompt).toContain("fall");
    expect(prompt).toContain("winter");
    expect(prompt).toContain("contains_meat");
    expect(prompt).toContain("vegetarian");
    expect(prompt).toContain("untested");
  });

  it("does not include an ingredient block for candidates", () => {
    const prompt = buildSelectionPrompt(makeInput());

    expect(prompt.toLowerCase()).not.toContain("ingredient");
  });

  it("includes the HARD veg-satisfiable and no-repeat rules", () => {
    const prompt = buildSelectionPrompt(makeInput());

    expect(prompt.toLowerCase()).toMatch(
      /veg[- ]satisfiable|vegetarian.{0,20}path/,
    );
    expect(prompt.toLowerCase()).toMatch(/second_dish/);
    expect(prompt.toLowerCase()).toMatch(
      /no[\s\S]{0,40}repeat|not[\s\S]{0,40}repeat/,
    );
  });

  it("includes the untested POOL clause only when untested_present is true", () => {
    // Use pools with no `quality: "untested"` candidates so the clause's
    // presence/absence is what's under test, not incidental candidate data.
    const ratedPools = {
      weeknight: [candidate("wn-1", { quality: 4 })],
      weekend: [candidate("we-1", { quality: 5 })],
    };

    const withUntested = buildSelectionPrompt(
      makeInput({ pools: ratedPools, untested_present: true }),
    );
    expect(withUntested.toLowerCase()).toMatch(/untested|try this/);

    const withoutUntested = buildSelectionPrompt(
      makeInput({ pools: ratedPools, untested_present: false }),
    );
    expect(withoutUntested.toLowerCase()).not.toMatch(/untested|try this/);
  });

  it("includes the season SOFT clause only when current_season is set", () => {
    const withSeason = buildSelectionPrompt(
      makeInput({ current_season: "summer" }),
    );
    expect(withSeason).toContain("summer");
    expect(withSeason.toLowerCase()).toMatch(/season/);

    const withoutSeason = buildSelectionPrompt(
      makeInput({ current_season: undefined }),
    );
    expect(withoutSeason.toLowerCase()).not.toMatch(
      /current.season|respect.*season/,
    );
  });

  it("includes the temperature_band SOFT clause + no-double-count instruction only when set (ADR-0003 A1)", () => {
    const withBand = buildSelectionPrompt(
      makeInput({ current_season: "summer", temperature_band: "hot" }),
    );
    expect(withBand).toContain('"hot"');
    // The no-double-count instruction against the season signal.
    expect(withBand.toLowerCase()).toMatch(/double.count/);
    expect(withBand.toLowerCase()).toMatch(/refine/);

    const withoutBand = buildSelectionPrompt(
      makeInput({ current_season: "summer", temperature_band: undefined }),
    );
    expect(withoutBand.toLowerCase()).not.toMatch(/temperature_band|"hot"/);
    expect(withoutBand.toLowerCase()).not.toMatch(/double.count/);
  });

  it("renders a Sides candidate sub-section, an optional-side RULES clause, and the side output field when pools.sides is non-empty (8zs.8)", () => {
    const prompt = buildSelectionPrompt(
      makeInput({
        pools: {
          weeknight: [candidate("wn-1", { veg_status: "vegetarian" })],
          weekend: [candidate("we-1", { veg_status: "vegetarian" })],
          sides: [
            candidate("side-1", {
              title: "Garlic Green Beans",
              veg_status: "vegetarian",
              is_side: true,
            }),
          ],
        },
        max_paired_sides: 2,
      }),
    );

    // Candidate sub-section with the side id/title.
    expect(prompt).toContain("Sides");
    expect(prompt).toContain("side-1");
    expect(prompt).toContain("Garlic Green Beans");
    // RULES: optional, at most the ceiling, vegetarian, from the Sides pool.
    expect(prompt.toLowerCase()).toMatch(/optional/);
    expect(prompt).toContain("2");
    expect(prompt.toLowerCase()).toMatch(/vegetarian/);
    // OUTPUT shape names the `side` field.
    expect(prompt).toContain('"side"');
  });

  it("omits all side wording when pools.sides is empty/absent (token-lean)", () => {
    const prompt = buildSelectionPrompt(
      makeInput({
        pools: {
          weeknight: [candidate("wn-1", { veg_status: "vegetarian" })],
          weekend: [candidate("we-1", { veg_status: "vegetarian" })],
          sides: [],
        },
      }),
    );

    expect(prompt).not.toContain('"side"');
    expect(prompt).not.toMatch(/Sides pool/);
  });

  it("uses the max_paired_sides ceiling in the side rule when provided (8zs.8)", () => {
    const prompt = buildSelectionPrompt(
      makeInput({
        pools: {
          weeknight: [candidate("wn-1", { veg_status: "vegetarian" })],
          weekend: [candidate("we-1", { veg_status: "vegetarian" })],
          sides: [
            candidate("side-1", { veg_status: "vegetarian", is_side: true }),
          ],
        },
        max_paired_sides: 3,
      }),
    );

    expect(prompt).toMatch(/NEVER more than 3|more than 3/);
  });

  it("instructs a single JSON object as output with no outer envelope", () => {
    const prompt = buildSelectionPrompt(makeInput());

    expect(prompt.toLowerCase()).toMatch(/single json object/);
    // Explicitly forbid the "week_plan" envelope the model otherwise adds.
    expect(prompt.toLowerCase()).toContain("week_plan");
    expect(prompt.toLowerCase()).toMatch(/no.{0,20}envelope|do not wrap/);
  });

  it("pins the exact do-ahead flag token (bd meal-planner-600)", () => {
    const prompt = buildSelectionPrompt(makeInput());

    expect(prompt).toContain('"do-ahead"');
  });
});
