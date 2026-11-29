"use client";

import { useEffect, useState } from "react";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type Props = { sessionId?: string };

export default function SessionRealtimeRefresh({ sessionId }: Props) {
  const router = useRouter();
  const [deleted, setDeleted] = useState(false);

  useEffect(() => {
    let active = true;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let channel: ReturnType<ReturnType<typeof createClient>["channel"]> | null = null;
    let authListener: { unsubscribe: () => void } | null = null;
    const supabase = createClient();

    const refresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        if (active) router.refresh();
      }, 100);
    };

    const subscribe = async () => {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !active || !sessionData.session?.user.id) return;

      let session = sessionData.session;
      const expiresAt = Number(session.expires_at ?? 0);
      if (expiresAt > 0 && expiresAt * 1000 <= Date.now() + 60_000) {
        const { data, error } = await supabase.auth.refreshSession();
        if (error || !data.session) return;
        session = data.session;
      }

      await supabase.realtime.setAuth(session.access_token);
      if (!active) return;

      authListener = supabase.auth.onAuthStateChange((_event, nextSession) => {
        if (nextSession?.access_token) {
          void supabase.realtime.setAuth(nextSession.access_token);
        } else {
          void supabase.realtime.setAuth();
        }
      }).data.subscription;

      let next = supabase.channel(
        sessionId
          ? `session-page-updates-${sessionId}`
          : `user-gathering-updates-${session.user.id}`,
        { config: { private: true } }
      );

      const handleBroadcast = (message: { payload?: {
        schema?: string;
        table?: string;
        operation?: string;
        record?: Record<string, unknown> | null;
        old_record?: Record<string, unknown> | null;
      } }) => {
        const payload = message.payload;
        if (payload?.schema !== "public") return;

        if (sessionId) {
          if (payload.table === "sessions") {
            const row = payload.operation === "DELETE"
              ? payload.old_record ?? {}
              : payload.record ?? {};
            if (String(row.id ?? "") !== sessionId) return;

            if (payload.operation === "DELETE") {
              setDeleted(true);
              return;
            }
            if (
              payload.operation === "UPDATE" &&
              ["ended", "cancelled"].includes(String(row.status ?? ""))
            ) {
              window.dispatchEvent(new CustomEvent("vaani:session-lifecycle", {
                detail: { sessionId, status: row.status },
              }));
            }
            refresh();
            return;
          }

          if (
            payload.table === "session_invite_links" ||
            (payload.table === "profiles" &&
              String(payload.record?.session_id ?? "") === sessionId)
          ) refresh();
          return;
        }

        if (payload.table === "sessions" && payload.operation === "DELETE") {
          setDeleted(true);
          return;
        }
        if (["sessions", "profiles"].includes(payload.table ?? "")) refresh();
      };

      next = next.on("broadcast", { event: "*" }, handleBroadcast);

      if (sessionId) {
        next = next
          .on("postgres_changes", {
            event: "*", schema: "public", table: "sessions", filter: `id=eq.${sessionId}`,
          }, (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
            if (payload.eventType === "DELETE") setDeleted(true);
            else refresh();
          })
          .on("postgres_changes", {
            event: "*", schema: "public", table: "session_members", filter: `session_id=eq.${sessionId}`,
          }, (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
            window.dispatchEvent(new CustomEvent("vaani:conference-realtime", {
              detail: {
                sessionId,
                table: "session_members",
                event: payload.eventType,
                new: payload.new,
                old: payload.old,
              },
            }));
            refresh();
          })
          .on("postgres_changes", {
            event: "*", schema: "public", table: "session_join_requests", filter: `session_id=eq.${sessionId}`,
          }, refresh)
          .on("postgres_changes", {
            event: "*", schema: "public", table: "session_notifications", filter: `session_id=eq.${sessionId}`,
          }, refresh);
      } else {
        next = next
          .on("postgres_changes", {
            event: "*", schema: "public", table: "sessions", filter: `created_by=eq.${session.user.id}`,
          }, refresh)
          .on("postgres_changes", {
            event: "*", schema: "public", table: "session_members", filter: `user_id=eq.${session.user.id}`,
          }, refresh)
          .on("postgres_changes", {
            event: "*", schema: "public", table: "session_notifications", filter: `user_id=eq.${session.user.id}`,
          }, refresh);
      }

      channel = next;
      next.subscribe((status, error) => {
        if (error) console.error("Session Realtime subscription error:", error);
        if (status === "SUBSCRIBED" && active) refresh();
      });
    };

    void subscribe();

    return () => {
      active = false;
      authListener?.unsubscribe();
      if (refreshTimer) clearTimeout(refreshTimer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [router, sessionId]);

  useEffect(() => {
    if (!deleted) return;
    const timeout = window.setTimeout(() => router.replace("/sessions"), 1800);
    return () => window.clearTimeout(timeout);
  }, [deleted, router]);

  if (deleted) {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[var(--background)] px-5 text-center">
        <div className="max-w-sm">
          <h1 className="text-xl font-semibold text-[var(--ink)]">This gathering has been deleted</h1>
          <p className="mt-2 text-sm text-[var(--muted)]">Returning to your gatherings…</p>
        </div>
      </div>
    );
  }

  return null;
}
