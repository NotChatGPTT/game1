import { useEffect, useRef, useState } from 'react';
import { Eye, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { SandAndSignalEngine } from './game/engine';
import {
  HudSnapshot,
  INITIAL_HUD_SNAPSHOT,
  INTRO_CARDS,
} from './game/types';

function formatTimecode(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SandAndSignalEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD_SNAPSHOT);
  const [initError, setInitError] = useState<string | null>(null);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    let engine: SandAndSignalEngine | null = null;
    try {
      engine = new SandAndSignalEngine(el, (snapshot) => {
        setHud(snapshot);
      });
      engineRef.current = engine;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to start 3D renderer.';
      setInitError(message);
    }

    return () => {
      engine?.dispose();
      engineRef.current = null;
    };
  }, []);

  const isDroneFeed = hud.phase === 'drone_play' || hud.phase === 'disembark';

  // Mild real-world analog grain during flight, spiking sharply as the link degrades on breach
  const staticOpacity =
    hud.phase === 'drone_play'
      ? Math.max(0.035, (1 - hud.signalQuality) * 0.42)
      : hud.phase === 'disembark'
        ? Math.max(0.12, Math.min(0.68, (1 - hud.signalQuality) * 0.78))
        : hud.phase === 'vr_removing'
          ? Math.max(0, 0.78 * (1 - hud.vrProgress * 1.45))
          : 0;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0e0b08] text-[#f2eadf] select-none">
      {/* Dedicated isolated WebGL canvas container */}
      <div
        ref={mountRef}
        className="absolute inset-0 h-full w-full"
      />

      {/* Camera sensor auto-exposure flare on detonation */}
      {isDroneFeed && hud.flashExposure > 0.02 && (
        <div
          className="pointer-events-none absolute inset-0 bg-[#f6efe2]"
          style={{ opacity: Math.min(0.52, hud.flashExposure * 0.55) }}
        />
      )}

      {/* Subtle FPV optics scanlines, rolling interference bar, and barrel vignette */}
      {(isDroneFeed || hud.phase === 'vr_removing') && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute inset-0 drone-scanlines" />
          <div className="analog-roll-bar" />
          {isDroneFeed && <div className="absolute inset-0 fpv-vignette" />}
        </div>
      )}

      {staticOpacity > 0.01 && (
        <div
          className="pointer-events-none absolute inset-0 signal-static"
          style={{ opacity: staticOpacity }}
        />
      )}

      {/* Cinematic Title Screen */}
      {hud.phase === 'title' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-[#08090a]/92 via-[#08090a]/35 to-transparent p-8 md:p-14">
          <div className="pointer-events-auto max-w-xl space-y-5">
            <div className="font-mono text-[11px] tracking-[0.18em] text-[#a6a9ad]">
              PROLOGUE · SECTOR SOUTH
            </div>
            <h1
              className="font-bold leading-[0.94] text-[#ecebe6]"
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: 'clamp(3.4rem, 7vw, 5.75rem)',
                textWrap: 'balance',
              }}
            >
              Sand &amp; Signal
            </h1>
            <p className="max-w-lg text-[15px] leading-relaxed text-[#c6c8ca]">
              Two Moroccan brothers. One faces closed doors in Casablanca as a
              cybersecurity engineer. The other watches the Southern Wall through
              a first-person drone feed before the attack that ends his service.
            </p>
            <div className="flex flex-wrap items-center gap-6 pt-2">
              {initError ? (
                <div className="max-w-lg border border-red-400/40 bg-[#1a0d0d]/90 px-5 py-3 text-sm text-red-200">
                  {initError}
                </div>
              ) : !hud.mapLoaded ? (
                <>
                  <div className="flex min-h-[44px] items-center gap-3 border border-white/20 bg-[#0b0c0d]/85 px-6 py-2.5 font-mono text-xs tracking-[0.14em] text-[#d5d7da]">
                    <span>LOADING SECTOR MAP...</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.explorePrologue()}
                    className="cursor-pointer whitespace-nowrap border-b border-white/40 pb-1 text-sm font-medium text-[#d8d9db] transition-colors hover:border-white hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
                  >
                    Explore Prologue
                  </button>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.exploreBank()}
                    className="cursor-pointer whitespace-nowrap border-b border-white/40 pb-1 text-sm font-medium text-[#d8d9db] transition-colors hover:border-white hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
                  >
                    Explore Bank
                  </button>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.skipToAct1()}
                    className="cursor-pointer whitespace-nowrap border-b border-white/40 pb-1 text-sm font-medium text-[#d8d9db] transition-colors hover:border-white hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
                  >
                    Skip to Act 1
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.startIntro()}
                    className="min-h-[44px] cursor-pointer whitespace-nowrap bg-[#e7e6e1] px-7 py-2.5 text-sm font-semibold text-[#0b0c0d] transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  >
                    Begin Prologue
                  </button>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.skipToDrone()}
                    className="cursor-pointer whitespace-nowrap border-b border-white/40 pb-1 text-sm font-medium text-[#d8d9db] transition-colors hover:border-white hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
                  >
                    Skip to Drone Feed
                  </button>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.explorePrologue()}
                    className="cursor-pointer whitespace-nowrap border-b border-white/40 pb-1 text-sm font-medium text-[#d8d9db] transition-colors hover:border-white hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
                  >
                    Explore Prologue
                  </button>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.exploreBank()}
                    className="cursor-pointer whitespace-nowrap border-b border-white/40 pb-1 text-sm font-medium text-[#d8d9db] transition-colors hover:border-white hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
                  >
                    Explore Bank
                  </button>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.skipToAct1()}
                    className="cursor-pointer whitespace-nowrap border-b border-white/40 pb-1 text-sm font-medium text-[#d8d9db] transition-colors hover:border-white hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
                  >
                    Skip to Act 1
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Character Intro Beats (Brother A: Youssef, Brother B: Tariq) */}
      {(hud.phase === 'intro_brother_a' || hud.phase === 'intro_brother_b') && (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-[#0c0805]/92 via-[#0c0805]/42 to-transparent p-8 md:p-14">
          {(() => {
            const card =
              hud.phase === 'intro_brother_a'
                ? INTRO_CARDS.brotherA
                : INTRO_CARDS.brotherB;
            const stepIndex = hud.phase === 'intro_brother_a' ? '1 / 2' : '2 / 2';
            const btnLabel =
              hud.phase === 'intro_brother_a'
                ? 'Continue'
                : 'Put On VR Headset';
            return (
              <div className="pointer-events-auto flex w-full max-w-2xl flex-col gap-4 border border-white/15 bg-[#0b0c0d]/88 p-6 md:p-8">
                <div className="flex items-center justify-between gap-4 font-mono text-[11px] text-[#9ea2a6]">
                  <span>{card.kicker}</span>
                  <span className="tabular-nums text-[#83878c]">
                    {stepIndex}
                  </span>
                </div>
                <div className="space-y-1">
                  <h2
                    className="text-3xl font-bold tracking-tight text-[#ecebe6] md:text-4xl"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    {card.name}
                  </h2>
                  <div className="text-sm text-[#c4c6c8]">{card.role}</div>
                </div>
                <p className="text-[15px] leading-relaxed text-[#cfd1d3]">
                  {card.body}
                </p>
                <div className="flex items-center gap-6 pt-2">
                  <button
                    type="button"
                    onClick={() => engineRef.current?.advanceIntro()}
                    className="min-h-[42px] cursor-pointer whitespace-nowrap bg-[#e7e6e1] px-6 py-2 text-sm font-semibold text-[#0b0c0d] transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  >
                    {btnLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.skipToDrone()}
                    className="cursor-pointer whitespace-nowrap text-xs font-medium text-[#9ea2a6] transition-colors hover:text-white"
                  >
                    Skip Intro
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Authentic High-Altitude Loiter Drone & MW2-Style Guided Predator Missile OSD */}
      {isDroneFeed && (
        <div
          className={`pointer-events-none absolute inset-0 font-mono text-white/90 ${
            hud.phase === 'drone_play' ? 'cursor-crosshair' : ''
          }`}
          style={{ textShadow: '0 1px 2px rgba(0,0,0,0.92)' }}
        >
          {/* Brief static burst when cutting into missile nose camera or back to loiter drone */}
          {hud.missileStaticBurst > 0.03 && (
            <div
              className="pointer-events-none absolute inset-0 signal-static"
              style={{ opacity: Math.min(0.62, hud.missileStaticBurst * 0.65) }}
            />
          )}

          {/* Heavy MW2 corner framing brackets while riding a guided Predator missile */}
          {hud.missileActive && (
            <div className="pointer-events-none absolute inset-8 md:inset-14">
              <div className="absolute left-0 top-0 h-8 w-8 border-l-2 border-t-2 border-white/85" />
              <div className="absolute right-0 top-0 h-8 w-8 border-r-2 border-t-2 border-white/85" />
              <div className="absolute bottom-0 left-0 h-8 w-8 border-b-2 border-l-2 border-white/85" />
              <div className="absolute bottom-0 right-0 h-8 w-8 border-b-2 border-r-2 border-white/85" />
            </div>
          )}

          {/* Minimal stark white top OSD corners */}
          <div className="flex items-start justify-between px-5 pt-4 text-[11px] leading-tight tabular-nums md:px-7 md:pt-5">
            <div className="space-y-1">
              <div className="flex items-center gap-4">
                <span>
                  {hud.missileActive
                    ? 'PREDATOR CAM'
                    : hud.missileImpactHold
                      ? 'BDA HOLD'
                      : hud.cameraMode === 'fpv'
                        ? 'LOITER · WIDE'
                        : 'EO-ZOOM 2.4x'}
                </span>
                <span>{hud.thermal ? 'IR-WHOT' : 'DAY'}</span>
                <span>{formatTimecode(hud.elapsed)}</span>
              </div>
              <div className="text-[10px] text-white/75">
                {hud.droneLat.toFixed(5)}N  {Math.abs(hud.droneLon).toFixed(5)}W
              </div>
              <div className="text-[10px] text-white/75">
                {hud.missileActive
                  ? `GUIDANCE LIVE · TTI ${hud.missileTti.toFixed(1)}S`
                  : `LINK ${hud.linkDbm}dBm  ${hud.signalQuality < 0.45 ? 'DEGRADED' : 'AUTO ORBIT'}`}
              </div>
            </div>

            <div className="space-y-1 text-right">
              <div className="flex items-center justify-end gap-4">
                <span>
                  {hud.missileActive
                    ? hud.missileBoosting
                      ? 'BOOST'
                      : 'CRUISE'
                    : `${hud.batteryVolts.toFixed(1)}V`}
                </span>
                <span>HDG {String(hud.heading).padStart(3, '0')}</span>
                <span>{hud.missileActive ? 'IN FLIGHT' : hud.ammo > 0 ? 'ARMED' : 'EMPTY'}</span>
              </div>
              <div className="text-[10px] text-white/80">
                MISSILES {hud.ammo}/{hud.maxAmmo} · HIT {hud.destroyedCount}/{hud.totalTargets}
              </div>
              <div className="text-[10px] text-white/70">
                ALT {hud.altitude}M  SPD {Math.round(hud.speed * 1.85)}KMH
              </div>
            </div>
          </div>

          {/* Subtle center artificial horizon ticks (loiter) or MW2 predator guidance crosshair (missile) */}
          {hud.missileActive ? (
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              <svg width="112" height="112" viewBox="0 0 112 112" fill="none">
                <rect x="34" y="34" width="44" height="44" stroke="white" strokeOpacity="0.65" strokeWidth="1.2" />
                <line x1="0" y1="56" x2="30" y2="56" stroke="white" strokeOpacity="0.85" strokeWidth="1.2" />
                <line x1="82" y1="56" x2="112" y2="56" stroke="white" strokeOpacity="0.85" strokeWidth="1.2" />
                <line x1="56" y1="0" x2="56" y2="30" stroke="white" strokeOpacity="0.85" strokeWidth="1.2" />
                <line x1="56" y1="82" x2="56" y2="112" stroke="white" strokeOpacity="0.85" strokeWidth="1.2" />
                <circle cx="56" cy="56" r="2.2" fill="white" />
              </svg>
              <div className="mt-1 text-center text-[10px] tabular-nums tracking-[0.14em] text-white/85">
                {hud.missileBoosting ? 'BOOST ACTIVE' : `TTI ${hud.missileTti.toFixed(1)}S`}
              </div>
            </div>
          ) : (
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 opacity-30">
              <div className="flex items-center gap-24">
                <div className="h-[1px] w-9 bg-white" />
                <div className="h-[1px] w-9 bg-white" />
              </div>
            </div>
          )}

          {/* Subtle thin monochrome tracking brackets on vehicles */}
          {hud.targets.map((t) => {
            if (!t.inFront || t.x < -0.05 || t.x > 1.05 || t.y < -0.05 || t.y > 1.05) {
              return null;
            }
            const left = `${t.x * 100}%`;
            const top = `${t.y * 100}%`;
            if (t.destroyed) {
              return (
                <div
                  key={t.id}
                  className="absolute -translate-x-1/2 -translate-y-1/2 text-[9px] tabular-nums text-white/55"
                  style={{ left, top }}
                >
                  × {t.distance}m
                </div>
              );
            }
            return (
              <div
                key={t.id}
                className="absolute -translate-x-1/2 -translate-y-1/2"
                style={{ left, top }}
              >
                <div
                  className={`relative ${
                    hud.missileActive
                      ? 'h-9 w-9 border border-white/85'
                      : t.locked
                        ? 'h-11 w-11 border border-white'
                        : t.disembarked
                          ? 'h-9 w-9 border border-dashed border-white/85'
                          : 'h-8 w-8 border border-white/45'
                  }`}
                >
                  <div className="absolute -top-4 left-1/2 -translate-x-1/2 whitespace-nowrap text-[9px] tabular-nums text-white/90">
                    {t.locked && !hud.missileActive
                      ? `${t.distance}m LOCK`
                      : t.disembarked
                        ? `${t.distance}m INF`
                        : `${t.distance}m`}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Plain white aiming crosshair following mouse cursor during loiter gimbal mode */}
          {hud.phase === 'drone_play' && !hud.missileActive && !hud.missileImpactHold && (
            <div
              className="absolute -translate-x-1/2 -translate-y-1/2"
              style={{
                left: `${hud.reticle.x * 100}%`,
                top: `${hud.reticle.y * 100}%`,
              }}
            >
              <svg
                width={hud.reticle.lockedTargetId !== null ? 36 : 30}
                height={hud.reticle.lockedTargetId !== null ? 36 : 30}
                viewBox="0 0 36 36"
                fill="none"
              >
                <line x1="18" y1="3" x2="18" y2="12" stroke="white" strokeWidth="1.2" />
                <line x1="18" y1="24" x2="18" y2="33" stroke="white" strokeWidth="1.2" />
                <line x1="3" y1="18" x2="12" y2="18" stroke="white" strokeWidth="1.2" />
                <line x1="24" y1="18" x2="33" y2="18" stroke="white" strokeWidth="1.2" />
                <circle
                  cx="18"
                  cy="18"
                  r={hud.reticle.lockedTargetId !== null ? 2.6 : 1.3}
                  fill="white"
                />
              </svg>
            </div>
          )}

          {/* Disembark prompt to pull off VR goggles */}
          {hud.phase === 'disembark' && hud.promptRemoveVr && (
            <div className="pointer-events-auto absolute inset-x-0 bottom-28 flex justify-center px-4 font-sans">
              <button
                type="button"
                onClick={() => engineRef.current?.triggerRemoveVr()}
                className="min-h-[46px] cursor-pointer whitespace-nowrap border border-white/85 bg-[#0f0c09]/92 px-8 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white hover:text-[#110e0b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                Remove VR Headset (F)
              </button>
            </div>
          )}

          {/* Bottom compact OSD control bar & subtitle */}
          <div className="pointer-events-auto absolute inset-x-0 bottom-4 flex flex-col items-center gap-2 px-4 font-sans">
            {hud.subtitleText && (
              <div className="pointer-events-none max-w-2xl bg-[#0a0806]/78 px-5 py-2 text-center text-sm leading-snug text-[#f2ece2]">
                {hud.subtitleSpeaker && (
                  <span className="mr-2 font-semibold text-[#e6c496]">
                    {hud.subtitleSpeaker}:
                  </span>
                )}
                {hud.subtitleText}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-3 border border-white/15 bg-[#0a0806]/75 px-4 py-1.5 font-mono text-[11px] text-white/80">
              <span className="hidden whitespace-nowrap md:inline">
                {hud.missileActive
                  ? 'Mouse / WASD steer missile · Hold Click/Space boost'
                  : 'WASD / edges pan camera · Click / Space launch guided missile'}
              </span>
              <span className="hidden text-white/25 md:inline" aria-hidden="true">
                |
              </span>
              <button
                type="button"
                onClick={() => engineRef.current?.toggleThermal()}
                className={`flex cursor-pointer items-center gap-1.5 whitespace-nowrap px-2 py-1 transition-colors ${
                  hud.thermal
                    ? 'bg-white text-[#11100e] font-semibold'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                <Eye size={13} />
                <span>{hud.thermal ? 'IR ON' : 'IR (V)'}</span>
              </button>
              {!hud.missileActive && (
                <button
                  type="button"
                  onClick={() => engineRef.current?.toggleCameraMode()}
                  className="cursor-pointer whitespace-nowrap px-2 py-1 text-white/85 transition-colors hover:text-white"
                >
                  {hud.cameraMode === 'fpv' ? 'ZOOM (C)' : 'WIDE (C)'}
                </button>
              )}
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMute()}
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                className="flex cursor-pointer items-center gap-1 whitespace-nowrap px-2 py-1 text-white/85 transition-colors hover:text-white"
              >
                {hud.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                <span className="sr-only">{hud.muted ? 'Unmute' : 'Mute'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* First-person VR visor physically sliding upward off Tariq's eyes */}
      {hud.phase === 'vr_removing' && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="absolute inset-x-0 -top-24 h-[120vh]"
            style={{
              transform: `translateY(${-hud.vrProgress * 108}%)`,
            }}
          >
            <div className="h-[88%] w-full bg-[#090706]">
              <div className="flex h-full w-full items-end justify-center pb-8">
                <div className="flex w-full max-w-4xl items-end justify-between px-10">
                  <div className="h-24 w-48 rotate-6 rounded-t-3xl border-t border-[#3b342c] bg-[#191612]" />
                  <div className="h-24 w-48 -rotate-6 rounded-t-3xl border-t border-[#3b342c] bg-[#191612]" />
                </div>
              </div>
            </div>
            <div className="h-[12%] w-full bg-gradient-to-b from-[#090706] via-[#1c1814]/85 to-transparent" />
          </div>

          {hud.subtitleText && (
            <div className="absolute inset-x-0 bottom-10 flex justify-center px-4">
              <div className="border border-white/15 bg-[#0e0b08]/88 px-6 py-2.5 text-sm text-[#f2eadf]">
                <span className="mr-2 font-semibold text-[#e6c496]">
                  {hud.subtitleSpeaker}:
                </span>
                {hud.subtitleText}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Command Room & On-Foot Berm Combat HUD (Modern Warfare monochrome style) */}
      {(hud.phase === 'command_room' || hud.phase === 'berm_combat') && (
        <div
          className="pointer-events-none absolute inset-0 font-mono text-[#ecebe6]"
          style={{ textShadow: '0 1px 2px rgba(0,0,0,0.92)' }}
        >
          {/* Damage hit flash + low-HP edge vignette */}
          {(hud.damageFlash > 0.01 || hud.playerHp <= 50) && (
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(ellipse at center, transparent 48%, rgba(155, 28, 22, 0.85) 100%)',
                opacity: Math.min(
                  0.82,
                  hud.damageFlash * 0.72 +
                    (hud.playerHp <= 25 ? 0.32 : hud.playerHp <= 50 ? 0.14 : 0)
                ),
              }}
            />
          )}

          {/* Top-left objective & enemy counter */}
          <div className="flex items-start justify-between px-5 pt-4 md:px-7 md:pt-5">
            <div className="space-y-1">
              <div className="text-[10px] tracking-[0.16em] text-[#b4b7bb]">
                {hud.phase === 'command_room' ? 'COMMAND / SERVER ROOM' : 'SOUTHERN WALL'}
              </div>
              <div className="font-sans text-sm font-medium text-[#ecebe6]">
                {hud.objectiveText}
              </div>
              {hud.enemiesTotal > 0 && (
                <div className="text-[11px] tabular-nums tracking-[0.1em] text-[#d5d7da]">
                  HOSTILES {hud.enemiesAlive} / {hud.enemiesTotal} · {hud.enemyWeaponName}
                </div>
              )}
            </div>

            {/* Top-right drone rearm countdown & mute */}
            <div className="flex items-center gap-4 text-[11px] tabular-nums">
              <div className="text-right">
                <div className="text-[10px] tracking-[0.14em] text-[#a6a9ad]">
                  DRONE REARMING
                </div>
                <div className="text-sm text-[#ecebe6]">
                  {formatTimecode(hud.droneRearmSec)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMute()}
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                className="pointer-events-auto flex min-h-[34px] min-w-[34px] cursor-pointer items-center justify-center border border-white/20 bg-[#0b0c0d]/70 text-white/85 transition-colors hover:border-white/50 hover:text-white"
              >
                {hud.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            </div>
          </div>

          {/* Minimal diegetic floating waypoint */}
          {hud.waypoint.visible && (
            <div
              className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-0.5 text-[10px] tabular-nums tracking-[0.12em] text-white/90"
              style={{
                left: `${hud.waypoint.x * 100}%`,
                top: `${hud.waypoint.y * 100}%`,
              }}
            >
              <div className="h-2.5 w-2.5 rotate-45 border border-white/90 bg-white/15" />
              <span className="mt-1 whitespace-nowrap bg-[#0b0c0d]/65 px-1.5 py-0.5">
                {hud.waypoint.label} {hud.waypoint.distance}M
              </span>
            </div>
          )}

          {/* Center crisp crosshair + transient hitmarker */}
          {hud.hasGear && (
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              {hud.ads ? (
                <div className="h-1 w-1 rounded-full bg-white/90" />
              ) : (
                <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
                  <line x1="13" y1="2" x2="13" y2="8" stroke="white" strokeOpacity="0.85" strokeWidth="1.2" />
                  <line x1="13" y1="18" x2="13" y2="24" stroke="white" strokeOpacity="0.85" strokeWidth="1.2" />
                  <line x1="2" y1="13" x2="8" y2="13" stroke="white" strokeOpacity="0.85" strokeWidth="1.2" />
                  <line x1="18" y1="13" x2="24" y2="13" stroke="white" strokeOpacity="0.85" strokeWidth="1.2" />
                  <circle cx="13" cy="13" r="1" fill="white" />
                </svg>
              )}

              {hud.hitMarker !== 'none' && (
                <svg
                  width="32"
                  height="32"
                  viewBox="0 0 32 32"
                  fill="none"
                  className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
                >
                  <line
                    x1="6"
                    y1="6"
                    x2="12"
                    y2="12"
                    stroke={hud.hitMarker === 'head' ? '#d94d3b' : '#ffffff'}
                    strokeWidth={hud.hitMarker === 'head' ? '2' : '1.5'}
                  />
                  <line
                    x1="26"
                    y1="6"
                    x2="20"
                    y2="12"
                    stroke={hud.hitMarker === 'head' ? '#d94d3b' : '#ffffff'}
                    strokeWidth={hud.hitMarker === 'head' ? '2' : '1.5'}
                  />
                  <line
                    x1="6"
                    y1="26"
                    x2="12"
                    y2="20"
                    stroke={hud.hitMarker === 'head' ? '#d94d3b' : '#ffffff'}
                    strokeWidth={hud.hitMarker === 'head' ? '2' : '1.5'}
                  />
                  <line
                    x1="26"
                    y1="26"
                    x2="20"
                    y2="20"
                    stroke={hud.hitMarker === 'head' ? '#d94d3b' : '#ffffff'}
                    strokeWidth={hud.hitMarker === 'head' ? '2' : '1.5'}
                  />
                </svg>
              )}
            </div>
          )}

          {/* Desk pickup prompt */}
          {hud.interactPrompt && (
            <div className="pointer-events-auto absolute inset-x-0 bottom-28 flex justify-center px-4 font-sans">
              <button
                type="button"
                onClick={() => engineRef.current?.pickupGear()}
                className="min-h-[44px] cursor-pointer whitespace-nowrap border border-white/85 bg-[#0b0c0d]/92 px-7 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white hover:text-[#0b0c0d]"
              >
                [E] {hud.interactPrompt}
              </button>
            </div>
          )}

          {/* Subtitle & bottom HP / control / ammo strip */}
          <div className="absolute inset-x-0 bottom-4 flex flex-col items-center gap-2 px-5 md:px-7">
            {hud.subtitleText && (
              <div className="max-w-2xl bg-[#0a0806]/82 px-5 py-2 text-center font-sans text-sm leading-snug text-[#f2ece2]">
                {hud.subtitleSpeaker && (
                  <span className="mr-2 font-semibold text-[#e6c496]">
                    {hud.subtitleSpeaker}:
                  </span>
                )}
                {hud.subtitleText}
              </div>
            )}

            <div className="flex w-full items-end justify-between gap-4">
              <div className="flex items-end gap-3">
                {/* Minimal monochrome HP bar (4 KA hits = dead) */}
                <div className="min-w-[132px] border border-white/20 bg-[#0b0c0d]/82 px-3.5 py-2 tabular-nums">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[9px] tracking-[0.14em] text-[#9ea2a6]">
                      HP
                    </span>
                    <span
                      className={`text-lg font-semibold leading-none ${
                        hud.playerHp <= 25
                          ? 'text-[#d94d3b]'
                          : hud.playerHp <= 50
                            ? 'text-[#e0a25e]'
                            : 'text-white'
                      }`}
                    >
                      {hud.playerHp}
                    </span>
                  </div>
                  <div className="mt-1.5 h-[3px] w-full bg-white/15">
                    <div
                      className={`h-full transition-all duration-150 ${
                        hud.playerHp <= 25
                          ? 'bg-[#d94d3b]'
                          : hud.playerHp <= 50
                            ? 'bg-[#e0a25e]'
                            : 'bg-[#e7e6e1]'
                      }`}
                      style={{
                        width: `${Math.max(0, Math.min(100, (hud.playerHp / hud.playerMaxHp) * 100))}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="hidden bg-[#0b0c0d]/72 px-3 py-1.5 text-[10px] tracking-[0.08em] text-[#c4c6c8] md:block">
                  {hud.hasGear
                    ? 'WASD move · Space jump · C crouch · Shift sprint · Click fire · RMB ADS/peek · R reload'
                    : 'WASD move · Space jump · C crouch · E pick up gear'}
                </div>
              </div>

              {hud.hasGear && (
                <div className="min-w-[108px] border border-white/20 bg-[#0b0c0d]/82 px-4 py-2 text-right tabular-nums">
                  {hud.reloading ? (
                    <div className="text-xs tracking-[0.14em] text-[#d5d7da]">
                      RELOADING
                    </div>
                  ) : (
                    <div className="flex items-baseline justify-end gap-1.5">
                      <span className="text-xl font-semibold leading-none text-white">
                        {hud.rifleAmmo}
                      </span>
                      <span className="text-xs text-[#9ea2a6]">
                        / {hud.rifleMagSize}
                      </span>
                    </div>
                  )}
                  <div className="mt-0.5 text-[9px] tracking-[0.14em] text-[#9ea2a6]">
                    5.56MM · R RELOAD
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Player KIA Overlay — Killed by enemy KA fire */}
      {hud.phase === 'player_dead' && (
        <div
          className="pointer-events-none absolute inset-0 flex flex-col justify-end p-6 md:p-10"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(18, 8, 8, 0.35) 0%, rgba(12, 4, 4, 0.88) 100%)',
          }}
        >
          <div className="pointer-events-auto flex flex-col justify-between gap-6 border border-[#d94d3b]/40 bg-[#0b0c0d]/92 p-6 md:flex-row md:items-end md:p-8">
            <div className="max-w-2xl space-y-2.5">
              <div className="font-mono text-[11px] tracking-[0.16em] text-[#d94d3b]">
                KIA · HIT BY {hud.lastHitWeapon || hud.enemyWeaponName} FIRE
              </div>
              <h2
                className="text-3xl font-bold leading-none text-[#ecebe6] md:text-4xl"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Down on the Approach.
              </h2>
              <p className="text-sm leading-relaxed text-[#c6c8ca]">
                Four hits from enemy {hud.enemyWeaponName} fire took you out.
                Use the main building walls for cover and clear the Berm ridge.
              </p>
              <div className="flex flex-wrap gap-6 pt-1 font-mono text-[11px] tabular-nums tracking-[0.08em] text-[#d5d7da]">
                <span>CLEARED {hud.enemiesTotal - hud.enemiesAlive}/{hud.enemiesTotal}</span>
                <span>HEADSHOTS {hud.headshots}</span>
                <span>VEHICLES {hud.destroyedCount}/{hud.totalTargets}</span>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => engineRef.current?.retryAssault()}
                className="flex min-h-[42px] cursor-pointer items-center gap-2 whitespace-nowrap bg-[#e7e6e1] px-5 py-2 text-sm font-semibold text-[#0b0c0d] transition-colors hover:bg-white"
              >
                <RotateCcw size={15} />
                <span>Retry Assault</span>
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.replayPrologue()}
                className="min-h-[42px] cursor-pointer whitespace-nowrap border border-white/25 px-4 py-2 text-sm text-[#e0e1e2] transition-colors hover:border-white hover:text-white"
              >
                Replay Prologue
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.returnToTitle()}
                className="min-h-[42px] cursor-pointer whitespace-nowrap border border-white/15 px-4 py-2 text-sm text-[#b9bcbf] transition-colors hover:border-white/50 hover:text-white"
              >
                Title
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Prologue Complete — Clean stop when all Berm hostiles are cleared */}
      {hud.phase === 'prologue_cleared' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-[#08090a]/90 via-[#08090a]/25 to-transparent p-6 md:p-10">
          <div className="pointer-events-auto flex flex-col justify-between gap-6 border border-white/15 bg-[#0b0c0d]/90 p-6 md:flex-row md:items-end md:p-8">
            <div className="max-w-2xl space-y-2.5">
              <div className="font-mono text-[11px] tracking-[0.16em] text-[#9ea2a6]">
                END OF PROLOGUE
              </div>
              <h2
                className="text-3xl font-bold leading-none text-[#ecebe6] md:text-4xl"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Berm Cleared.
              </h2>
              <p className="text-sm leading-relaxed text-[#c6c8ca]">
                All hostiles on the sand wall are down while the drone finishes
                rearming.
              </p>
              <div className="flex flex-wrap gap-6 pt-1 font-mono text-[11px] tabular-nums tracking-[0.08em] text-[#d5d7da]">
                <span>CLEARED {hud.enemiesTotal}/{hud.enemiesTotal}</span>
                <span>HEADSHOTS {hud.headshots}</span>
                <span>VEHICLES {hud.destroyedCount}/{hud.totalTargets}</span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-4">
              <button
                type="button"
                onClick={() => engineRef.current?.replayPrologue()}
                className="flex min-h-[42px] cursor-pointer items-center gap-2 whitespace-nowrap bg-[#e7e6e1] px-5 py-2 text-sm font-semibold text-[#0b0c0d] transition-colors hover:bg-white"
              >
                <RotateCcw size={15} />
                <span>Replay Prologue</span>
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.returnToTitle()}
                className="min-h-[42px] cursor-pointer whitespace-nowrap border border-white/25 px-4 py-2 text-sm text-[#e0e1e2] transition-colors hover:border-white hover:text-white"
              >
                Title
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Act 1 — Downtown Fes Exploration HUD (simple walking mode) */}
      {hud.phase === 'act1_fes' && (
        <div
          className="pointer-events-none absolute inset-0 font-mono text-[#ecebe6]"
          style={{ textShadow: '0 1px 2px rgba(0,0,0,0.9)' }}
        >
          <div className="flex items-start justify-between px-5 pt-4 md:px-7 md:pt-5">
            <div className="space-y-0.5">
              <div className="text-[10px] tracking-[0.16em] text-[#c4c6c8]">
                ACT 1 · DOWNTOWN FES
              </div>
              <div className="font-sans text-sm font-medium text-[#ecebe6]">
                Ville Nouvelle — Place Florence
              </div>
            </div>

            <div className="pointer-events-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => engineRef.current?.toggleAct1TopView()}
                className={`min-h-[34px] cursor-pointer whitespace-nowrap border px-3.5 text-[11px] tracking-[0.1em] transition-colors ${
                  hud.act1TopView
                    ? 'border-white bg-white font-semibold text-[#0b0c0d]'
                    : 'border-white/20 bg-[#0b0c0d]/70 text-[#e0e1e2] hover:border-white/60 hover:text-white'
                }`}
              >
                {hud.act1TopView ? 'WALK (T)' : 'TOP VIEW (T)'}
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMute()}
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                className="flex min-h-[34px] min-w-[34px] cursor-pointer items-center justify-center border border-white/20 bg-[#0b0c0d]/70 text-white/85 transition-colors hover:border-white/50 hover:text-white"
              >
                {hud.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.returnToTitle()}
                className="min-h-[34px] cursor-pointer whitespace-nowrap border border-white/20 bg-[#0b0c0d]/70 px-3.5 text-[11px] tracking-[0.1em] text-[#e0e1e2] transition-colors hover:border-white/60 hover:text-white"
              >
                TITLE
              </button>
            </div>
          </div>

          {hud.act1Loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0b0c0d]/75">
              <div className="border border-white/20 bg-[#0b0c0d]/92 px-6 py-3 text-xs tracking-[0.16em] text-[#e7e6e1]">
                LOADING DOWNTOWN FES...
              </div>
            </div>
          )}

          {hud.act1Error && !hud.act1Loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0b0c0d]/75 px-4">
              <div className="pointer-events-auto max-w-md border border-red-400/40 bg-[#1a0d0d]/95 p-5 text-sm text-red-200">
                <div>{hud.act1Error}</div>
                <button
                  type="button"
                  onClick={() => engineRef.current?.returnToTitle()}
                  className="mt-4 cursor-pointer border border-white/30 px-4 py-1.5 text-xs text-white hover:border-white"
                >
                  Back to Title
                </button>
              </div>
            </div>
          )}

          {!hud.act1Loading && !hud.act1Error && !hud.act1TopView && !hud.onMotorcycle && (
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              <div className="h-1 w-1 rounded-full bg-white/70" />
            </div>
          )}

          {/* Mount motorcycle prompt */}
          {!hud.act1Loading && !hud.act1Error && !hud.act1TopView && hud.nearMotorcycle && !hud.onMotorcycle && (
            <div className="pointer-events-auto absolute inset-x-0 bottom-20 flex justify-center px-4 font-sans">
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMotorcycle()}
                className="min-h-[42px] cursor-pointer whitespace-nowrap border border-white/85 bg-[#0b0c0d]/92 px-6 py-2 text-sm font-semibold text-white transition-colors hover:bg-white hover:text-[#0b0c0d]"
              >
                [F] Ride Motorcycle
              </button>
            </div>
          )}

          {/* Bottom strip: speedometer when riding + control hints */}
          <div className="absolute inset-x-0 bottom-4 flex items-end justify-between gap-4 px-5 md:px-7">
            {hud.onMotorcycle && !hud.act1TopView ? (
              <div className="min-w-[110px] border border-white/20 bg-[#0b0c0d]/82 px-3.5 py-2 tabular-nums">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-semibold leading-none text-white">
                    {hud.bikeSpeedKmh}
                  </span>
                  <span className="text-[10px] tracking-[0.12em] text-[#a6a9ad]">
                    KM/H
                  </span>
                </div>
              </div>
            ) : (
              <div />
            )}

            <div className="bg-[#0b0c0d]/72 px-4 py-1.5 text-[10px] tracking-[0.1em] text-[#d0d2d4]">
              {hud.act1TopView
                ? 'WASD pan · Wheel / Q / E zoom · T return'
                : hud.onMotorcycle
                  ? 'W/S throttle & brake · A/D steer · Shift boost · F dismount · T top view'
                  : hud.pointerLocked
                    ? 'WASD move · Shift sprint · Space jump · C crouch · F ride bike · T top view'
                    : 'Click to look · WASD move · Shift sprint · F ride bike · T top view'}
            </div>
          </div>
        </div>
      )}
      {/* Explore Prologue — desert_map.glb preview with normal movement & ghost mode */}
      {hud.phase === 'explore_prologue' && (
        <div
          className="pointer-events-none absolute inset-0 font-mono text-[#ecebe6]"
          style={{ textShadow: '0 1px 2px rgba(0,0,0,0.9)' }}
        >
          <div className="flex items-start justify-between px-5 pt-4 md:px-7 md:pt-5">
            <div className="space-y-0.5">
              <div className="text-[10px] tracking-[0.16em] text-[#c4c6c8]">
                EXPLORE PROLOGUE · DESERT MAP
              </div>
              <div className="font-sans text-sm font-medium text-[#ecebe6]">
                {hud.ghostMode ? 'Ghost Mode (Free Fly)' : 'Walk Mode'}
              </div>
            </div>

            <div className="pointer-events-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => engineRef.current?.toggleGhostMode()}
                className={`min-h-[34px] cursor-pointer whitespace-nowrap border px-3.5 text-[11px] tracking-[0.1em] transition-colors ${
                  hud.ghostMode
                    ? 'border-white bg-white font-semibold text-[#0b0c0d]'
                    : 'border-white/20 bg-[#0b0c0d]/70 text-[#e0e1e2] hover:border-white/60 hover:text-white'
                }`}
              >
                {hud.ghostMode ? 'GHOST ON (K)' : 'GHOST (K)'}
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMute()}
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                className="flex min-h-[34px] min-w-[34px] cursor-pointer items-center justify-center border border-white/20 bg-[#0b0c0d]/70 text-white/85 transition-colors hover:border-white/50 hover:text-white"
              >
                {hud.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.returnToTitle()}
                className="min-h-[34px] cursor-pointer whitespace-nowrap border border-white/20 bg-[#0b0c0d]/70 px-3.5 text-[11px] tracking-[0.1em] text-[#e0e1e2] transition-colors hover:border-white/60 hover:text-white"
              >
                TITLE
              </button>
            </div>
          </div>

          {hud.exploreLoading && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0b0c0d]/75">
              <div className="border border-white/20 bg-[#0b0c0d]/92 px-6 py-3 text-xs tracking-[0.16em] text-[#e7e6e1]">
                LOADING DESERT_MAP.GLB...
              </div>
            </div>
          )}

          {hud.exploreError && !hud.exploreLoading && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0b0c0d]/75 px-4">
              <div className="pointer-events-auto max-w-md border border-red-400/40 bg-[#1a0d0d]/95 p-5 text-sm text-red-200">
                <div>{hud.exploreError}</div>
                <button
                  type="button"
                  onClick={() => engineRef.current?.returnToTitle()}
                  className="mt-4 cursor-pointer border border-white/30 px-4 py-1.5 text-xs text-white hover:border-white"
                >
                  Back to Title
                </button>
              </div>
            </div>
          )}

          {!hud.exploreLoading && !hud.exploreError && (
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              <div className="h-1 w-1 rounded-full bg-white/70" />
            </div>
          )}

          <div className="absolute inset-x-0 bottom-4 flex justify-end px-5 md:px-7">
            <div className="bg-[#0b0c0d]/72 px-4 py-1.5 text-[10px] tracking-[0.1em] text-[#d0d2d4]">
              {hud.ghostMode
                ? 'WASD fly · Space up · C down · Shift fast · K walk mode'
                : hud.pointerLocked
                  ? 'WASD move · Shift sprint · Space jump · C crouch · K ghost mode'
                  : 'Click to look · WASD move · Shift sprint · Space jump · C crouch · K ghost mode'}
            </div>
          </div>
        </div>
      )}
      {/* Explore Bank — Moorish Bank multi-floor greybox (B2 / B1 / GF / F1 / Roof) */}
      {hud.phase === 'explore_bank' && (
        <div
          className="pointer-events-none absolute inset-0 font-mono text-[#ecebe6]"
          style={{ textShadow: '0 1px 2px rgba(0,0,0,0.9)' }}
        >
          <div className="flex items-start justify-between px-5 pt-4 md:px-7 md:pt-5">
            <div className="space-y-0.5">
              <div className="text-[10px] tracking-[0.16em] text-[#c4c6c8]">
                MOORISH BANK · {hud.ghostMode ? 'GHOST FLY' : 'WALK MODE'}
              </div>
              <div className="font-sans text-sm font-medium text-[#ecebe6]">
                {hud.bankFloorLabel}
              </div>
            </div>

            <div className="pointer-events-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => engineRef.current?.toggleGhostMode()}
                className={`min-h-[34px] cursor-pointer whitespace-nowrap border px-3.5 text-[11px] tracking-[0.1em] transition-colors ${
                  hud.ghostMode
                    ? 'border-white bg-white font-semibold text-[#0b0c0d]'
                    : 'border-white/20 bg-[#0b0c0d]/70 text-[#e0e1e2] hover:border-white/60 hover:text-white'
                }`}
              >
                {hud.ghostMode ? 'GHOST ON (K)' : 'GHOST (K)'}
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMute()}
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                className="flex min-h-[34px] min-w-[34px] cursor-pointer items-center justify-center border border-white/20 bg-[#0b0c0d]/70 text-white/85 transition-colors hover:border-white/50 hover:text-white"
              >
                {hud.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.returnToTitle()}
                className="min-h-[34px] cursor-pointer whitespace-nowrap border border-white/20 bg-[#0b0c0d]/70 px-3.5 text-[11px] tracking-[0.1em] text-[#e0e1e2] transition-colors hover:border-white/60 hover:text-white"
              >
                TITLE
              </button>
            </div>
          </div>

          {hud.bankLoading && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0b0c0d]/75">
              <div className="border border-white/20 bg-[#0b0c0d]/92 px-6 py-3 text-xs tracking-[0.16em] text-[#e7e6e1]">
                LOADING MOORISH BANK...
              </div>
            </div>
          )}

          {hud.bankError && !hud.bankLoading && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0b0c0d]/75 px-4">
              <div className="pointer-events-auto max-w-md border border-red-400/40 bg-[#1a0d0d]/95 p-5 text-sm text-red-200">
                <div>{hud.bankError}</div>
                <button
                  type="button"
                  onClick={() => engineRef.current?.returnToTitle()}
                  className="mt-4 cursor-pointer border border-white/30 px-4 py-1.5 text-xs text-white hover:border-white"
                >
                  Back to Title
                </button>
              </div>
            </div>
          )}

          {!hud.bankLoading && !hud.bankError && (
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              <div className="h-1 w-1 rounded-full bg-white/70" />
            </div>
          )}

          <div className="absolute inset-x-0 bottom-4 flex justify-end px-5 md:px-7">
            <div className="bg-[#0b0c0d]/72 px-4 py-1.5 text-[10px] tracking-[0.1em] text-[#d0d2d4]">
              {hud.ghostMode
                ? 'WASD fly · Space up · C down · Shift fast · K walk mode'
                : hud.pointerLocked
                  ? 'WASD move · Shift sprint · Space jump · C crouch · K ghost mode'
                  : 'Click to look · WASD move · Shift sprint · Space jump · C crouch · K ghost mode'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
