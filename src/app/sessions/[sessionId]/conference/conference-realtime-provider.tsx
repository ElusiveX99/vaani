"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

export type ConferenceRealtimeStatus =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected";

export type ConferenceRealtimeTable =
  | "session_documents"
  | "session_reader_state"
  | "session_messages"
  | "session_members"
  | "session_notifications"
  | "session_join_requests"
  | "sessions"
  | "profiles";

export type ConferenceRealtimeEvent = {
  sessionId: string;
  table: ConferenceRealtimeTable;
  event: "INSERT" | "UPDATE" | "DELETE";
  new: Record<string, unknown>;
  old: Record<string, unknown>;
};

type ConferenceRealtimeContextValue = {
  status: ConferenceRealtimeStatus;
  event: ConferenceRealtimeEvent | null;
  revision: number;
};

const ConferenceRealtimeContext =
  createContext<ConferenceRealtimeContextValue | null>(null);

export function useConferenceRealtime() {
  const context = useContext(ConferenceRealtimeContext);
  if (!context) {
    throw new Error(
      "useConferenceRealtime must be used inside ConferenceRealtimeProvider."
    );
  }
  return context;
}

type Props = {
  sessionId: string;
  children: ReactNode;
};

// High-value conference surfaces use database-triggered Broadcast so every
// connected member receives one private room event without relying on the
// Postgres Changes subscription pipeline. Membership/lifecycle tables remain
// on Postgres Changes with their table-level SELECT policies.
const REALTIME_TABLES = [
  { table: "session_members", filterColumn: "session_id" },
  { table: "session_notifications", filterColumn: "session_id" },
  { table: "session_join_requests", filterColumn: "session_id" },
  { table: "sessions", filterColumn: "id" },
] as const;

const BROADCAST_TABLES = new Set([
  "session_documents",
  "session_reader_state",
  "session_messages",
  "sessions",
  "profiles",
]);

export default function ConferenceRealtimeProvider({
  sessionId,
  children,
}: Props) {
  const [status, setStatus] =
    useState<ConferenceRealtimeStatus>("connecting");
  const [event, setEvent] =
    useState<ConferenceRealtimeEvent | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    const supabase = createClient();

    // The Vaani project requires private Realtime channels. The access token
    // must be supplied to Realtime before the private channel is joined so the
    // realtime.messages RLS policy can authorize the current Sakhi.
    const channel = supabase.channel(
      `conference-realtime:${sessionId}`,
      { config: { private: true } }
    );

    const publish = (nextEvent?: ConferenceRealtimeEvent) => {
      if (!active) return;
      if (nextEvent) setEvent(nextEvent);
      setRevision((current) => current + 1);
      window.dispatchEvent(
        new CustomEvent("vaani:conference-realtime", {
          detail: nextEvent ?? null,
        })
      );
    };

    const handleBroadcastChange = (message: {
      payload?: {
        schema?: string;
        table?: string;
        operation?: string;
        record?: Record<string, unknown> | null;
        old_record?: Record<string, unknown> | null;
      };
    }) => {
      // supabase-js wraps database Broadcast data in the outer message's
      // "payload" field. The database helper's row fields live one level
      // deeper; reading them from the envelope silently drops every change.
      const payload = message.payload;
      if (!payload) return;

      const table = payload.table;
      const operation = payload.operation;
      if (
        payload.schema !== "public" ||
        !table ||
        !BROADCAST_TABLES.has(table) ||
        (operation !== "INSERT" && operation !== "UPDATE" && operation !== "DELETE")
      ) {
        return;
      }

      const next = payload.record ?? {};
      const previous = payload.old_record ?? {};
      const row = operation === "DELETE" ? previous : next;
      const eventSessionId = table === "sessions"
        ? String(row.id ?? "")
        : String(row.session_id ?? "");
      if (eventSessionId !== sessionId) return;

      publish({
        sessionId,
        table: table as ConferenceRealtimeTable,
        event: operation,
        new: next,
        old: previous,
      });
    };

    for (const operation of ["INSERT", "UPDATE", "DELETE"] as const) {
      channel.on(
        "broadcast",
        { event: operation },
        handleBroadcastChange
      );
    }

    for (const { table, filterColumn } of REALTIME_TABLES) {
      channel.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table,
          filter: `${filterColumn}=eq.${sessionId}`,
        },
        (payload: { eventType: string; new: unknown; old: unknown }) => {
          const nextEvent: ConferenceRealtimeEvent = {
            sessionId,
            table,
            event: payload.eventType as ConferenceRealtimeEvent["event"],
            new: (payload.new ?? {}) as Record<string, unknown>,
            old: (payload.old ?? {}) as Record<string, unknown>,
          };
          publish(nextEvent);
        }
      );
    }

    let authListener: { unsubscribe: () => void } | null = null;

    const subscribe = async () => {
      try {
        const {
          data: { session: currentSession },
          error: sessionError,
        } = await supabase.auth.getSession();

        if (sessionError) throw sessionError;
        if (!active) return;

        let session = currentSession;
        if (!session?.access_token) {
          setStatus("disconnected");
          console.error(
            "Conference Realtime could not start: no authenticated session."
          );
          return;
        }

        // A conference can remain open after the browser has slept or the
        // cached Supabase session has expired. Refresh near-expiry credentials
        // before authorizing the private Realtime channel.
        const expiresAt = Number(session.expires_at ?? 0);
        if (expiresAt > 0 && expiresAt * 1000 <= Date.now() + 60_000) {
          const {
            data: { session: refreshedSession },
            error: refreshError,
          } = await supabase.auth.refreshSession();

          if (refreshError) throw refreshError;
          session = refreshedSession;
        }

        if (!active) return;
        if (!session?.access_token) {
          setStatus("disconnected");
          console.error(
            "Conference Realtime could not start: session refresh returned no access token."
          );
          return;
        }

        await supabase.realtime.setAuth(session.access_token);
        if (!active) return;

        authListener = supabase.auth.onAuthStateChange(
          (_event: AuthChangeEvent, nextSession: Session | null) => {
            if (!active) return;

            if (nextSession?.access_token) {
              void supabase.realtime.setAuth(nextSession.access_token);
              return;
            }

            void supabase.realtime.setAuth();
            setStatus("disconnected");
          }
        ).data.subscription;

        channel.subscribe((channelStatus: string, error?: Error) => {
          if (error) {
            console.error(
              "Conference Realtime subscription error:",
              error
            );
          }

          if (!active) return;

          if (channelStatus === "SUBSCRIBED") {
            setStatus("connected");
            publish();
          } else if (
            channelStatus === "CHANNEL_ERROR" ||
            channelStatus === "TIMED_OUT"
          ) {
            setStatus("reconnecting");
          } else if (channelStatus === "CLOSED") {
            setStatus("disconnected");
          } else if (channelStatus === "JOINING") {
            setStatus("connecting");
          }
        });
      } catch (error) {
        if (!active) return;
        console.error(
          "Unable to initialize Conference Realtime:",
          error
        );
        setStatus("reconnecting");
      }
    };

    void subscribe();

    const handleOffline = () => {
      if (active) setStatus("disconnected");
    };
    const handleOnline = () => {
      if (active) setStatus("reconnecting");
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    return () => {
      active = false;
      authListener?.unsubscribe();
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      void supabase.removeChannel(channel);
    };
  }, [sessionId]);

  const value = useMemo(
    () => ({ status, event, revision }),
    [status, event, revision]
  );

  return (
    <ConferenceRealtimeContext.Provider value={value}>
      {children}
    </ConferenceRealtimeContext.Provider>
  );
}
