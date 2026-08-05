import { describe, it, expect } from "vitest";
import { formatTime } from "@/components/game/formatTime";

describe("formatTime", () => {
  it("formats zero with full padding", () => {
    expect(formatTime(0)).toBe("0:00.000");
  });

  it("pads seconds and milliseconds", () => {
    expect(formatTime(1.5)).toBe("0:01.500");
    expect(formatTime(9.25)).toBe("0:09.250");
    expect(formatTime(63.125)).toBe("1:03.125");
  });

  it("handles the sub-minute boundary without rolling over early", () => {
    expect(formatTime(59.999)).toBe("0:59.999");
    expect(formatTime(60)).toBe("1:00.000");
  });

  it("formats times past ten minutes", () => {
    expect(formatTime(605.25)).toBe("10:05.250");
  });

  it("truncates rather than rounds sub-millisecond precision", () => {
    // Lap times arrive as raw float seconds; truncation keeps the displayed
    // value from ever exceeding the recorded one.
    expect(formatTime(11.8999999)).toBe("0:11.899");
  });

  it("can lose the last millisecond to float representation", () => {
    // 1.005 is not exactly representable: 1.005 % 1 is 0.004999999999999893, so
    // truncation yields 004, not 005. Display-only, and truncating never
    // overstates a lap time — recorded here so the behaviour is not mistaken
    // for a regression.
    expect(formatTime(1.005)).toBe("0:01.004");
  });

  it("renders a placeholder when no lap was completed", () => {
    // Math.min of an empty lapTimes array yields Infinity.
    expect(formatTime(Infinity)).toBe("--:--.---");
    expect(formatTime(NaN)).toBe("--:--.---");
    expect(formatTime(-1)).toBe("--:--.---");
  });
});
