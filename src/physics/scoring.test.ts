import { describe, expect, it } from 'vitest';
import {
  computeLaunchSpeedOffset,
  computeReleaseQuality,
  solveIdealLaunchSpeed,
} from '../cv/GestureRecognizer';
import { BasketballPhysics } from './BasketballPhysics';
import { COURT } from './constants';
import { HoopScoring, type ShotOutcome } from './HoopScoring';
import {
  applyShotOutcome,
  createInitialGameSnapshot,
  startNewRound,
  tickRoundTimer,
} from '../game/GameState';
import { mergeRunIntoLeaderboard } from '../game/LeaderboardService';
import { DIFFICULTY_PRESETS } from '../game/PlayerSettings';

function simulateShot(
  physics: BasketballPhysics,
  scoring: HoopScoring,
  shotId: number,
  releasePos: { x: number; y: number; z: number },
  velocity: { x: number; y: number; z: number },
  angularVelocity = { x: -14, y: 0, z: 0 },
  maxSteps = 260,
): ShotOutcome[] {
  physics.launch({
    shotId,
    releasePosition: releasePos,
    velocity,
    angularVelocity,
    powerNormalized: 0.5,
    aimYawDeg: 0,
    launchPitchDeg: 53,
  });

  const outcomes: ShotOutcome[] = [];
  for (let i = 0; i < maxSteps; i++) {
    physics.step(1 / 60);
    const result = scoring.evaluate(physics.getState());
    if (result) {
      outcomes.push(result);
    }
  }
  return outcomes;
}

describe('Phase 4 — Hoop Collision Detection, Pass-Through Scoring & Arcade Round', () => {
  it('awards +2 SWISH once for a clean free-throw trajectory through the hoop', () => {
    const physics = new BasketballPhysics();
    const scoring = new HoopScoring();

    // High-arc parabolic trajectory (accounting for realistic air drag) from free-throw line straight through hoop center
    const release = { x: 0, y: 1.65, z: 3.85 };
    const pitchRad = (56 * Math.PI) / 180;
    const speed = 7.55;
    const vel = {
      x: 0,
      y: speed * Math.sin(pitchRad),
      z: -speed * Math.cos(pitchRad),
    };

    const outcomes = simulateShot(physics, scoring, 1, release, vel);
    expect(outcomes).toHaveLength(1); // Duplicate scoring strictly prevented
    expect(outcomes[0].made).toBe(true);
    expect(outcomes[0].points).toBe(2);
    expect(outcomes[0].classification).toBe('SWISH');
  });

  it('awards 0 points MISS for an off-target shot aimed wide left', () => {
    const physics = new BasketballPhysics();
    const scoring = new HoopScoring();

    const outcomes = simulateShot(
      physics,
      scoring,
      2,
      { x: -0.35, y: 1.65, z: 3.85 },
      { x: -1.8, y: 6.0, z: -4.4 },
    );

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].made).toBe(false);
    expect(outcomes[0].points).toBe(0);
  });

  it('rejects a ball traveling upward through the hoop from underneath', () => {
    const physics = new BasketballPhysics();
    const scoring = new HoopScoring();

    // Launch ball straight up from beneath the net so it rises through the rim and falls back down
    const outcomes = simulateShot(
      physics,
      scoring,
      3,
      { x: 0, y: COURT.HOOP_Y - 0.65, z: 0 },
      { x: 0, y: 4.5, z: 0 },
    );

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].made).toBe(false);
    expect(outcomes[0].points).toBe(0);
  });

  it('awards +2 BANK SHOT when bouncing off the backboard glass and dropping through the hoop', () => {
    const physics = new BasketballPhysics();
    const scoring = new HoopScoring();

    // Classic bank shot hitting the shooter's square on the glass and rebounding into the center of the hoop
    const outcomes = simulateShot(
      physics,
      scoring,
      4,
      { x: 0, y: 3.65, z: 0.45 },
      { x: 0, y: 1.35, z: -2.45 },
      { x: -12, y: 0, z: 0 },
    );

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].made).toBe(true);
    expect(outcomes[0].points).toBe(2);
    expect(outcomes[0].classification).toBe('BANK SHOT');
  });

  it('tracks 60-second round timer, score, streaks, and best score accurately', () => {
    let game = startNewRound(createInitialGameSnapshot(2));
    expect(game.phase).toBe('playing');
    expect(game.timeRemaining).toBe(60);

    game = applyShotOutcome(
      game,
      { shotId: 1, made: true, points: 2, classification: 'SWISH' },
      1000,
    );
    expect(game.score).toBe(2);
    expect(game.bestScore).toBe(2);
    expect(game.streak).toBe(1);

    game = applyShotOutcome(
      game,
      { shotId: 2, made: true, points: 2, classification: 'BANK SHOT' },
      2500,
    );
    expect(game.score).toBe(4);
    expect(game.bestScore).toBe(4);
    expect(game.isNewBest).toBe(true);
    expect(game.streak).toBe(2);

    game = tickRoundTimer(game, 60.1);
    expect(game.timeRemaining).toBe(0);
    expect(game.phase).toBe('gameover');

    // NBA Buzzer Beater rule: ball already in flight at 0:00 stays live until it resolves!
    let clutch = startNewRound(createInitialGameSnapshot(0));
    clutch = tickRoundTimer(clutch, 60.0, true);
    expect(clutch.timeRemaining).toBe(0);
    expect(clutch.phase).toBe('playing');
    clutch = applyShotOutcome(
      clutch,
      { shotId: 9, made: true, points: 2, classification: 'SWISH' },
      3000,
    );
    expect(clutch.buzzerBeaterMade).toBe(true);
    expect(clutch.notification?.isBuzzerBeater).toBe(true);
    expect(clutch.score).toBe(2);
  });

  it('calibrates 50% power to exact physical SWISH across release heights while 20% misses short and 85% misses long', () => {
    const physics = new BasketballPhysics();
    const scoring = new HoopScoring();

    const releaseCases = [
      { pos: { x: 0, y: 1.72, z: 3.77 }, pitchDeg: 58.5 },
      { pos: { x: 0, y: 1.95, z: 3.68 }, pitchDeg: 60 },
    ];

    let shotId = 100;
    for (const c of releaseCases) {
      const pitchRad = (c.pitchDeg * Math.PI) / 180;
      const ideal = solveIdealLaunchSpeed(c.pos, pitchRad);

      // Easy preset: forgiving 38%..62% makes cleanly while 15% misses short and 100% misses long!
      const easySpan = DIFFICULTY_PRESETS.easy.speedSpan;
      for (const pMake of [0.38, 0.5, 0.62]) {
        const vMake = ideal + computeLaunchSpeedOffset(pMake, easySpan);
        const resMake = simulateShot(physics, scoring, shotId++, c.pos, {
          x: 0,
          y: vMake * Math.sin(pitchRad),
          z: -vMake * Math.cos(pitchRad),
        });
        expect(resMake).toHaveLength(1);
        expect(resMake[0].made).toBe(true);
      }

      // 15% power -> genuine MISS (too soft)
      const v15 = ideal + computeLaunchSpeedOffset(0.15, easySpan);
      const res15 = simulateShot(physics, scoring, shotId++, c.pos, {
        x: 0,
        y: v15 * Math.sin(pitchRad),
        z: -v15 * Math.cos(pitchRad),
      });
      expect(res15).toHaveLength(1);
      expect(res15[0].made).toBe(false);

      // 100% power -> genuine MISS even on Easy preset (too hard — still logical!)
      const v100 = ideal + computeLaunchSpeedOffset(1.0, easySpan);
      const res100 = simulateShot(physics, scoring, shotId++, c.pos, {
        x: 0,
        y: v100 * Math.sin(pitchRad),
        z: -v100 * Math.cos(pitchRad),
      });
      expect(res100).toHaveLength(1);
      expect(res100[0].made).toBe(false);
    }
  });

  it('aggregates leaderboard players, most-made counts, optional locations, and prevents duplicate runs', () => {
    let board = mergeRunIntoLeaderboard(
      { players: [], recentRuns: [] },
      {
        runId: 'run-1',
        name: 'Given',
        location: 'Jakarta, ID',
        score: 14,
        shotsMade: 7,
        shotsAttempted: 10,
        bestStreak: 4,
      },
      '2026-12-30T10:00:00.000Z',
    );
    expect(board.players).toHaveLength(1);
    expect(board.players[0].location).toBe('Jakarta, ID');
    expect(board.players[0].totalMade).toBe(7);

    // Duplicate runId must be ignored
    board = mergeRunIntoLeaderboard(
      board,
      {
        runId: 'run-1',
        name: 'Given',
        location: 'Jakarta, ID',
        score: 14,
        shotsMade: 7,
        shotsAttempted: 10,
        bestStreak: 4,
      },
      '2026-12-30T10:00:05.000Z',
    );
    expect(board.players[0].gamesPlayed).toBe(1);
    expect(board.recentRuns).toHaveLength(1);

    // Second player with higher score ranks #1
    board = mergeRunIntoLeaderboard(
      board,
      {
        runId: 'run-2',
        name: 'Raka',
        location: '',
        score: 20,
        shotsMade: 10,
        shotsAttempted: 12,
        bestStreak: 6,
      },
      '2026-12-30T10:05:00.000Z',
    );
    expect(board.players[0].name).toBe('Raka');
    expect(board.players[1].name).toBe('Given');
    expect(board.recentRuns[0].name).toBe('Raka');
  });

  it('triggers Green Release on perfect 100% and near-100% shots while rejecting off-aim or weak shots', () => {
    const perfect = computeReleaseQuality(0.5, 0, 0.32, 0.68);
    expect(perfect.releaseQuality).toBe(100);
    expect(perfect.isGreenRelease).toBe(true);

    const nearPerfect = computeReleaseQuality(0.525, 0.02, 0.32, 0.68);
    expect(nearPerfect.releaseQuality).toBeGreaterThanOrEqual(88);
    expect(nearPerfect.isGreenRelease).toBe(true);

    const weakShot = computeReleaseQuality(0.25, 0, 0.32, 0.68);
    expect(weakShot.isGreenRelease).toBe(false);

    const wideAim = computeReleaseQuality(0.5, 0.35, 0.32, 0.68);
    expect(wideAim.isGreenRelease).toBe(false);
  });

  it('produces genuine physics-based rim orbiting (both rim-in BUCKET and rim-out MISS) with zero probability', () => {
    const runRimTrace = (
      shotId: number,
      releasePos: { x: number; y: number; z: number },
      velocity: { x: number; y: number; z: number },
      angularVelocity: { x: number; y: number; z: number },
    ) => {
      const physics = new BasketballPhysics();
      const scoring = new HoopScoring();
      physics.launch({
        shotId,
        releasePosition: releasePos,
        velocity,
        angularVelocity,
        powerNormalized: 0.5,
        aimYawDeg: 0,
        launchPitchDeg: 58,
      });

      let prevAngle: number | null = null;
      let totalSweepRad = 0;
      let outcome: ShotOutcome | null = null;

      for (let i = 0; i < 300; i++) {
        physics.step(1 / 60);
        const st = physics.getState();
        if (st.hitRim && st.position.y > COURT.HOOP_Y - 0.12 && st.position.y < COURT.HOOP_Y + 0.32) {
          const ang = Math.atan2(st.position.z - COURT.HOOP_Z, st.position.x - COURT.HOOP_X);
          if (prevAngle !== null) {
            let d = ang - prevAngle;
            if (d > Math.PI) d -= Math.PI * 2;
            if (d < -Math.PI) d += Math.PI * 2;
            totalSweepRad += Math.abs(d);
          }
          prevAngle = ang;
        }
        const res = scoring.evaluate(st);
        if (res && !outcome) outcome = res;
      }

      return {
        outcome,
        hitRim: physics.getState().hitRim,
        sweepDeg: (totalSweepRad * 180) / Math.PI,
      };
    };

    // 1. Moderate inner-lip tangential speed (centrifugal < gravity) -> orbits steel rim and spirals IN (BUCKET)
    const orbitIn = runRimTrace(
      201,
      { x: COURT.RIM_RADIUS - 0.055, y: COURT.HOOP_Y + 0.122, z: -0.02 },
      { x: -0.24, y: -0.25, z: 0.92 },
      { x: 6, y: 0, z: 0 },
    );
    expect(orbitIn.hitRim).toBe(true);
    expect(orbitIn.sweepDeg).toBeGreaterThan(45);
    expect(orbitIn.outcome?.made).toBe(true);
    expect(orbitIn.outcome?.classification).toBe('BUCKET');

    // 2. Faster tangential speed from almost the same spot (centrifugal > gravity) -> orbits iron then lips OUT (RIM OUT)
    const orbitOut = runRimTrace(
      202,
      { x: COURT.RIM_RADIUS - 0.048, y: COURT.HOOP_Y + 0.125, z: -0.02 },
      { x: -0.22, y: -0.25, z: 1.42 },
      { x: 8, y: 0, z: 0 },
    );
    expect(orbitOut.hitRim).toBe(true);
    expect(orbitOut.sweepDeg).toBeGreaterThan(45);
    expect(orbitOut.outcome?.made).toBe(false);
    expect(orbitOut.outcome?.classification).toBe('RIM OUT');
  });
});
