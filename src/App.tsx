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

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const engine = new SandAndSignalEngine(el, (snapshot) => {
      setHud(snapshot);
    });
    engineRef.current = engine;

    return () => {
      engine.dispose();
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

      {/* Authentic First-Person Drone War-Footage OSD */}
      {isDroneFeed && (
        <div
          className={`pointer-events-none absolute inset-0 font-mono text-white/90 ${
            hud.phase === 'drone_play' ? 'cursor-crosshair' : ''
          }`}
          style={{ textShadow: '0 1px 2px rgba(0,0,0,0.92)' }}
        >
          {/* Minimal stark white top OSD corners */}
          <div className="flex items-start justify-between px-5 pt-4 text-[11px] leading-tight tabular-nums md:px-7 md:pt-5">
            <div className="space-y-1">
              <div className="flex items-center gap-4">
                <span>{hud.cameraMode === 'fpv' ? 'FPV-WIDE' : 'EO-ZOOM 2.4x'}</span>
                <span>{hud.thermal ? 'IR-WHOT' : 'DAY'}</span>
                <span>{formatTimecode(hud.elapsed)}</span>
              </div>
              <div className="text-[10px] text-white/75">
                {hud.droneLat.toFixed(5)}N  {Math.abs(hud.droneLon).toFixed(5)}W
              </div>
              <div className="text-[10px] text-white/75">
                LINK {hud.linkDbm}dBm  {hud.signalQuality < 0.45 ? 'DEGRADED' : 'RX OK'}
              </div>
            </div>

            <div className="space-y-1 text-right">
              <div className="flex items-center justify-end gap-4">
                <span>{hud.batteryVolts.toFixed(1)}V</span>
                <span>HDG {String(hud.heading).padStart(3, '0')}</span>
                <span>{hud.ammo > 0 ? 'ARMED' : 'EMPTY'}</span>
              </div>
              <div className="text-[10px] text-white/80">
                PAYLOAD {hud.ammo}/{hud.maxAmmo} · HIT {hud.destroyedCount}/{hud.totalTargets}
              </div>
              <div className="text-[10px] text-white/70">
                ALT {hud.altitude}M  SPD {Math.round(hud.speed * 1.85)}KMH
              </div>
            </div>
          </div>

          {/* Subtle center artificial horizon ticks (tilts with actual drone bank roll) */}
          <div
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 opacity-35"
            style={{ transform: `translate(-50%, -50%) rotate(${hud.rollDeg}deg)` }}
          >
            <div className="flex items-center gap-24">
              <div className="h-[1px] w-9 bg-white" />
              <div className="h-[1px] w-9 bg-white" />
            </div>
          </div>

          {/* Subtle thin monochrome tracking brackets on vehicles (realistic footage style) */}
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
                    t.locked
                      ? 'h-11 w-11 border border-white'
                      : t.disembarked
                        ? 'h-9 w-9 border border-dashed border-white/85'
                        : 'h-8 w-8 border border-white/45'
                  }`}
                >
                  <div className="absolute -top-4 left-1/2 -translate-x-1/2 whitespace-nowrap text-[9px] tabular-nums text-white/90">
                    {t.locked
                      ? `${t.distance}m LOCK`
                      : t.disembarked
                        ? `${t.distance}m INF`
                        : `${t.distance}m`}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Plain white military-style center crosshair following aim reticle */}
          {hud.phase === 'drone_play' && (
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
                WASD fly · Q/E alt · Click/Space release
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
              <button
                type="button"
                onClick={() => engineRef.current?.toggleCameraMode()}
                className="cursor-pointer whitespace-nowrap px-2 py-1 text-white/85 transition-colors hover:text-white"
              >
                {hud.cameraMode === 'fpv' ? 'ZOOM (C)' : 'WIDE (C)'}
              </button>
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

      {/* Bunker End State — Live slit view of the battlefield outside */}
      {hud.phase === 'bunker_end' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-6 md:p-10">
          <div className="flex items-center justify-between text-xs text-[#e5d5bf]">
            <span className="border border-[#f2eadf]/15 bg-[#0e0b08]/75 px-3.5 py-1.5">
              Southern Wall · Forward Bunker
            </span>
            <span className="border border-[#f2eadf]/15 bg-[#0e0b08]/75 px-3.5 py-1.5 text-[#cbbba6]">
              Drag to look around
            </span>
          </div>

          <div className="pointer-events-auto flex flex-col justify-between gap-5 border border-white/15 bg-[#0b0c0d]/88 p-6 md:flex-row md:items-end">
            <div className="max-w-2xl space-y-2">
              <div className="font-mono text-[11px] tracking-[0.14em] text-[#9ea2a6]">
                END OF PROLOGUE
              </div>
              <h2
                className="text-3xl font-bold leading-none text-[#ecebe6] md:text-4xl"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {hud.destroyedCount} of {hud.totalTargets} Stopped. The Rest Reached the Wall.
              </h2>
              <p className="text-sm leading-relaxed text-[#c6c8ca]">
                Tariq sets the headset down beside the dead link. Outside the
                slit, the battle begins—the fight that will leave him injured
                and discharged, sending him home to his brother Youssef.
              </p>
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
    </div>
  );
}
