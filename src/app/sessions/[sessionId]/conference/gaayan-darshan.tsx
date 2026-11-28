"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useConferenceRealtime } from "./conference-realtime-provider";

type DarshanRecord = {
  id: string;
  title: string;
  image_url: string | null;
  alt_text: string;
};

type Props = {
  sessionId: string;
};

export default function GaayanDarshan({ sessionId }: Props) {
  const { event } = useConferenceRealtime();
  const [active, setActive] = useState(false);
  const [darshan, setDarshan] = useState<DarshanRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [imageReady, setImageReady] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const loadGeneration = useRef(0);

  const loadState = useCallback(async () => {
    const generation = ++loadGeneration.current;
    const supabase = createClient();
    const { data: state, error } = await supabase
      .from("session_darshan_state")
      .select("is_active, darshan_id")
      .eq("session_id", sessionId)
      .maybeSingle();

    if (generation !== loadGeneration.current) return;
    if (error) {
      console.error("Darshan state could not be loaded:", error);
      return;
    }

    const isActive = state?.is_active === true;
    setActive(isActive);
    setImageReady(false);
    setImageFailed(false);

    if (!isActive || !state?.darshan_id) {
      setDarshan(null);
      return;
    }

    const { data: image, error: imageError } = await supabase
      .from("darshan_library")
      .select("id, title, image_url, alt_text")
      .eq("id", state.darshan_id)
      .maybeSingle();

    if (generation !== loadGeneration.current) return;
    if (imageError) {
      console.error("Darshan artwork could not be loaded:", imageError);
      return;
    }

    setDarshan(image);
  }, [sessionId]);

  useEffect(() => () => {
    loadGeneration.current += 1;
  }, []);

  useEffect(() => {
    const initialLoadTimer = window.setTimeout(() => {
      void loadState();
    }, 0);
    return () => window.clearTimeout(initialLoadTimer);
  }, [loadState]);

  useEffect(() => {
    if (
      event?.sessionId !== sessionId ||
      event.table !== "session_darshan_state"
    ) {
      return;
    }

    const refreshTimer = window.setTimeout(() => {
      void loadState();
    }, 0);
    return () => window.clearTimeout(refreshTimer);
  }, [event, loadState, sessionId]);

  const enterDarshan = useCallback(async () => {
    if (busy || active) return;
    setBusy(true);

    try {
      const supabase = createClient();
      const { error } = await supabase.rpc("enter_session_darshan", {
        p_session_id: sessionId,
      });

      if (error) throw error;
      await loadState();
    } catch (error) {
      console.error("Could not enter Darshan:", error);
    } finally {
      setBusy(false);
    }
  }, [active, busy, loadState, sessionId]);

  const exitDarshan = useCallback(async () => {
    if (busy || !active || exiting) return;
    setExiting(true);

    try {
      const supabase = createClient();
      const { error } = await supabase.rpc("exit_session_darshan", {
        p_session_id: sessionId,
      });

      if (error) throw error;
      await loadState();
    } catch (error) {
      console.error("Could not leave Darshan:", error);
    } finally {
      setExiting(false);
    }
  }, [active, busy, exiting, loadState, sessionId]);

  const ornament = useMemo(
    () => (
      <svg viewBox="0 0 120 48" aria-hidden="true" className="h-10 w-24 text-[#d8bd9a]/60">
        <path d="M3 24h34c8 0 12-9 23-9s15 9 23 9 15-9 23-9 14 9 11 9" fill="none" stroke="currentColor" strokeWidth="1" />
        <path d="M48 24c4-13 20-13 24 0-4 13-20 13-24 0Z" fill="none" stroke="currentColor" strokeWidth="1" />
        <circle cx="60" cy="24" r="2.2" fill="currentColor" />
      </svg>
    ),
    []
  );

  if (!active) {
    return (
      <button
        type="button"
        onClick={() => void enterDarshan()}
        disabled={busy}
        aria-label="Enter Gaayan Darshan"
        title="Gaayan — Shree Hit Harivansh Mahaprabhu ke charan kamal mein"
        className="group absolute left-1/2 top-1/2 z-20 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-2 rounded-full p-3 text-center text-white/70 transition hover:scale-[1.03] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#d8bd9a] disabled:cursor-wait disabled:opacity-60"
      >
        <span className="relative flex h-20 w-20 items-center justify-center rounded-full bg-[#211d24]/70 shadow-[0_0_70px_rgba(216,189,154,.12)] backdrop-blur-sm transition group-hover:shadow-[0_0_90px_rgba(216,189,154,.18)] sm:h-24 sm:w-24">
          <svg viewBox="0 0 100 100" aria-hidden="true" className="h-14 w-14 text-[#d8bd9a]/80 transition group-hover:text-[#ead8c0] sm:h-16 sm:w-16">
            <path d="M12 43c10 5 20 7 38 7s28-2 38-7c-4 18-16 35-38 43C28 78 16 61 12 43Z" fill="none" stroke="currentColor" strokeWidth="1.25" />
            <path d="M20 45c11 4 21 5 30 5s19-1 30-5" fill="none" stroke="currentColor" strokeWidth="1" />
            <path d="M31 53c5 3 10 4 19 4s14-1 19-4" fill="none" stroke="currentColor" strokeWidth="1" />
          </svg>
          {busy && <span className="absolute inset-0 animate-pulse rounded-full border border-[#d8bd9a]/40" />}
        </span>
        <span className="font-display text-[13px] tracking-[.08em] text-white/55 transition group-hover:text-white/80">
          Gaayan
        </span>
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-[80] overflow-hidden bg-[#171318] text-white">
      {darshan?.image_url && (
        <div
          aria-hidden="true"
          className="absolute inset-0 scale-110 bg-cover bg-center opacity-30 blur-3xl"
          style={{ backgroundImage: `url("${darshan.image_url}")` }}
        />
      )}
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(35,24,31,.72)_0%,rgba(23,19,24,.9)_58%,rgba(17,14,18,.96)_100%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_38%,rgba(174,126,139,.14),transparent_48%)]" />

      <div className="relative flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center justify-between px-4 py-4 sm:px-8 sm:py-6">
          <div className="min-w-0">
            <p className="font-display text-sm text-white/55">Gaayan</p>
            <p className="mt-1 truncate font-display text-base text-white/85 sm:text-lg">
              Shree Hit Harivansh Mahaprabhu ke charan kamal mein
            </p>
          </div>

          <button
            type="button"
            onClick={() => void exitDarshan()}
            disabled={exiting}
            aria-label="Leave Gaayan Darshan"
            className="shrink-0 rounded-full border border-white/10 bg-white/[0.05] px-3 py-2 text-[11px] text-white/55 transition hover:bg-white/[0.09] hover:text-white/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d8bd9a] disabled:opacity-50"
          >
            {exiting ? "Returning…" : "Return"}
          </button>
        </div>

        <main className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 sm:px-8">
          <div className="mx-auto flex min-h-full w-full max-w-6xl flex-col items-center justify-center py-8 sm:py-12">
            {darshan?.image_url ? (
              <div className="relative flex max-h-[78svh] w-full max-w-6xl items-center justify-center overflow-hidden rounded-[2rem] border border-[#d8bd9a]/18 bg-black/10 px-2 py-2 shadow-[0_30px_120px_rgba(0,0,0,.35)] sm:px-4 sm:py-4">
                {/* External Darshan artwork is stored as arbitrary user-managed URLs; keep its original source and dimensions. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={darshan.image_url}
                  alt={darshan.alt_text}
                  className={`mx-auto block max-h-[74svh] max-w-full object-contain transition-opacity duration-500 ${imageReady ? "opacity-100" : "opacity-0"}`}
                  draggable={false}
                  loading="eager"
                  decoding="async"
                  fetchPriority="high"
                  onLoad={() => { setImageReady(true); setImageFailed(false); }}
                  onError={() => { setImageReady(false); setImageFailed(true); }}
                />
                {!imageReady && !imageFailed && (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="h-7 w-7 animate-pulse rounded-full border border-[#d8bd9a]/30 border-t-[#ead8c0]/80" />
                  </div>
                )}
                {imageFailed && (
                  <div className="absolute inset-0 flex items-center justify-center bg-[#171318]/80 px-6 text-center">
                    <p className="max-w-sm font-display text-sm leading-7 text-white/60">
                      This Darshan artwork could not be loaded. Please try again later.
                    </p>
                  </div>
                )}
                <div className="pointer-events-none absolute inset-0 rounded-[2rem] ring-1 ring-inset ring-white/[0.08]" />
              </div>
            ) : (
              <div className="flex min-h-[46svh] w-full max-w-4xl flex-col items-center justify-center rounded-[2rem] border border-[#d8bd9a]/15 bg-white/[0.025] px-6 text-center shadow-[0_30px_120px_rgba(0,0,0,.25)]">
                {ornament}
                <p className="font-display text-2xl text-[#ead8c0] sm:text-4xl">
                  Darshan
                </p>
                <p className="mt-3 max-w-md font-display text-sm leading-7 text-white/45 sm:text-base">
                  Darshan artwork is not available for this selection yet.
                </p>

                {ornament}
              </div>
            )}

            <div className="mt-6 flex flex-col items-center text-center">
              {ornament}
              <p className="font-display text-sm text-white/55 sm:text-base">
                {darshan?.title || "Gaayan"}
              </p>
              <p className="mt-2 max-w-xl font-display text-lg leading-8 text-white/85 sm:text-2xl">
                Gaayan — Shree Hit Harivansh Mahaprabhu ke charan kamal mein
              </p>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
