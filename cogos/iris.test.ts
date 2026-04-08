import { describe, expect, it } from "vitest";
import { IrisTracker } from "./iris.js";

describe("IrisTracker", () => {
  it("initial signals", () => {
    const tracker = new IrisTracker(200000);
    const signals = tracker.getSignals();

    expect(signals.size).toBe(200000);
    expect(signals.used).toBe(0);
    expect(signals.available).toBe(200000);
    expect(signals.pressure).toBe(0);
    expect(signals.turnNumber).toBe(0);
    expect(signals.compactionCount).toBe(0);
  });

  it("updateFromMessages increases pressure", () => {
    const tracker = new IrisTracker(200000);
    tracker.updateFromMessages([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const signals = tracker.getSignals();

    expect(signals.used).toBe(2500);
    expect(signals.pressure).toBe(2500 / 200000);
  });

  it("updateFromUsage sets precise tokens", () => {
    const tracker = new IrisTracker(200000);
    tracker.updateFromUsage(100000);
    const signals = tracker.getSignals();

    expect(signals.used).toBe(100000);
    expect(signals.pressure).toBe(0.5);
  });

  it("recordCompaction opens iris", () => {
    const tracker = new IrisTracker(200000);
    tracker.updateFromUsage(180000);
    tracker.recordCompaction(180000, 50000);
    const signals = tracker.getSignals();

    expect(signals.used).toBe(50000);
    expect(signals.compactionCount).toBe(1);
  });

  it("turnNumber increments", () => {
    const tracker = new IrisTracker(200000);

    tracker.updateFromMessages([1]);
    expect(tracker.getSignals().turnNumber).toBe(1);

    tracker.updateFromMessages([1, 2]);
    expect(tracker.getSignals().turnNumber).toBe(2);

    tracker.updateFromMessages([1, 2, 3]);
    expect(tracker.getSignals().turnNumber).toBe(3);
  });

  it("setContextWindow updates size", () => {
    const tracker = new IrisTracker(200000);
    tracker.setContextWindow(100000);
    const signals = tracker.getSignals();

    expect(signals.size).toBe(100000);
  });

  it("high pressure scenario", () => {
    const tracker = new IrisTracker(200000);
    tracker.updateFromUsage(190000);
    const signals = tracker.getSignals();

    expect(signals.pressure).toBe(0.95);
    expect(signals.available).toBe(10000);
  });

  it("zero context window", () => {
    const tracker = new IrisTracker(0);
    const signals = tracker.getSignals();

    expect(signals.pressure).toBe(0);
    expect(Number.isNaN(signals.pressure)).toBe(false);
    expect(Number.isFinite(signals.pressure)).toBe(true);
  });
});
